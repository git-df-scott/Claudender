#!/usr/bin/env node
/**
 * End-to-end stdio smoke test against the COMPILED server (run `npm run
 * build` first). Spawns `node dist/index.js` with a fresh temp database and
 * drives the real JSON-RPC channel through all six tools, including a
 * supersession chain and an as_of_date override.
 *
 * Also verifies the critical stdio invariant: stdout must carry ONLY valid
 * JSON-RPC frames — a single stray byte there corrupts the protocol.
 *
 * Usage: node scripts/smoke.mjs
 */

import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claudender-smoke-'));
const dbPath = path.join(tmpDir, 'smoke.db');

// The live server sweeps with the REAL clock, so all seeded facts must sit
// in the future relative to whenever this script runs. d(n) = today + n days.
function d(offsetDays) {
  const t = new Date(Date.now() + offsetDays * 86_400_000);
  return t.toISOString().slice(0, 10);
}

const child = spawn(process.execPath, [path.join('dist', 'index.js')], {
  env: { ...process.env, CLAUDENDER_DB_PATH: dbPath },
  stdio: ['pipe', 'pipe', 'pipe'],
});

const strayStdout = [];
const stderrChunks = [];
const pending = new Map();
let nextId = 1;
let stdoutBuf = '';

child.stderr.on('data', (c) => stderrChunks.push(String(c)));
child.stdout.on('data', (chunk) => {
  stdoutBuf += String(chunk);
  let idx;
  while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
    const line = stdoutBuf.slice(0, idx).trim();
    stdoutBuf = stdoutBuf.slice(idx + 1);
    if (line.length === 0) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      strayStdout.push(line);
      continue;
    }
    if (msg.jsonrpc !== '2.0') {
      strayStdout.push(line);
      continue;
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  }
});

function request(method, params = {}) {
  const id = nextId++;
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  return new Promise((resolve, reject) => {
    pending.set(id, resolve);
    setTimeout(() => reject(new Error(`Timed out waiting for ${method} (id ${id})`)), 15_000).unref();
  });
}

function notify(method, params = {}) {
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
}

async function callTool(name, args) {
  const res = await request('tools/call', { name, arguments: args });
  assert.equal(res.error, undefined, `${name} transport error: ${JSON.stringify(res.error)}`);
  const payload = JSON.parse(res.result.content[0].text);
  return { payload, isError: res.result.isError === true };
}

let passed = 0;
function check(label, fn) {
  fn();
  passed++;
  console.log(`  ok - ${label}`);
}

try {
  // Handshake.
  const init = await request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'claudender-smoke', version: '0.0.0' },
  });
  check('initialize returns server info', () => {
    assert.equal(init.result.serverInfo.name, 'claudender');
  });
  notify('notifications/initialized');

  // Tool discovery.
  const toolsList = await request('tools/list');
  check('all six tools are registered', () => {
    const names = toolsList.result.tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      'list_recent_facts',
      'query_facts',
      'record_fact',
      'resolve_fact_status',
      'supersede_fact',
      'update_fact',
    ]);
  });
  check('update_fact schema exposes no date fields (SDK-level block)', () => {
    const updateTool = toolsList.result.tools.find((t) => t.name === 'update_fact');
    const props = Object.keys(updateTool.inputSchema.properties);
    assert.ok(!props.includes('start_date') && !props.includes('end_date'), `unexpected props: ${props}`);
  });

  // record_fact.
  const trip = await callTool('record_fact', {
    subject: 'Japan trip',
    fact_type: 'trip',
    start_date: d(5),
    end_date: d(13),
    raw_statement: 'I am in Japan from July 1st to July 9th',
  });
  check('record_fact stores a trip', () => {
    assert.equal(trip.isError, false);
    assert.equal(trip.payload.fact.subject, 'Japan trip');
    assert.equal(trip.payload.fact.needs_review, false);
  });
  const tripId = trip.payload.fact.fact_id;

  const guess = await callTool('record_fact', {
    subject: 'possible Berlin conference',
    fact_type: 'trip',
    start_date: '2099-10-01',
    end_date: '2099-10-05',
    raw_statement: 'they mentioned maybe Berlin in October',
    confidence: 0.4,
  });
  check('low-confidence facts are flagged needs_review', () => {
    assert.equal(guess.payload.fact.needs_review, true);
  });

  const overlap = await callTool('record_fact', {
    subject: 'trip to Japan',
    fact_type: 'trip',
    start_date: d(9),
    end_date: d(16),
    raw_statement: 'Japan until the 12th',
  });
  check('overlapping same-subject fact is flagged as a conflict (fail open)', () => {
    assert.equal(overlap.payload.conflict, true);
    assert.equal(overlap.payload.conflict_with, tripId);
  });

  // query_facts.
  const conflicted = await callTool('query_facts', { has_conflict: true });
  check('query_facts surfaces conflicted facts on demand', () => {
    assert.equal(conflicted.payload.count, 1);
    assert.equal(conflicted.payload.facts[0].conflict_with, tripId);
  });
  const review = await callTool('query_facts', { needs_review_only: true });
  check('query_facts surfaces needs-review facts on demand', () => {
    assert.equal(review.payload.count, 1);
    assert.equal(review.payload.facts[0].subject, 'possible Berlin conference');
  });

  // resolve_fact_status with as_of_date overrides (diverging from real today).
  const midTrip = await callTool('resolve_fact_status', { fact_id: tripId, as_of_date: d(13) });
  const afterTrip = await callTool('resolve_fact_status', { fact_id: tripId, as_of_date: d(14) });
  check('boundary day: trip is active ON its end date, past the day after', () => {
    assert.equal(midTrip.payload.matches[0].computed_status, 'active');
    assert.equal(afterTrip.payload.matches[0].computed_status, 'past');
  });

  // update_fact must refuse dates.
  const smuggle = await callTool('update_fact', { fact_id: tripId, end_date: d(20) });
  check('update_fact rejects date edits, pointing at supersede_fact', () => {
    assert.equal(smuggle.isError, true);
    assert.match(smuggle.payload.error, /supersede_fact/);
  });

  // Supersession chain: trip -> v2 -> v3, then superseding v1 fails naming v3.
  const v2 = await callTool('supersede_fact', { old_fact_id: tripId, end_date: d(14), raw_statement: 'back a day later' });
  const v2Id = v2.payload.fact.fact_id;
  const v3 = await callTool('supersede_fact', { old_fact_id: v2Id, end_date: d(16), raw_statement: 'no wait, two more days' });
  const v3Id = v3.payload.fact.fact_id;
  check('supersession chain links v1 -> v2 -> v3', () => {
    assert.equal(v2.payload.superseded.fact_id, tripId);
    assert.equal(v3.payload.superseded.fact_id, v2Id);
    assert.equal(v3.payload.fact.end_date, d(16));
  });
  const stale = await callTool('supersede_fact', { old_fact_id: tripId, end_date: d(20), raw_statement: 'stale' });
  check('superseding a non-head is rejected, naming the chain head', () => {
    assert.equal(stale.isError, true);
    assert.match(stale.payload.error, new RegExp(`id ${v3Id}`));
  });

  const subjectStatus = await callTool('resolve_fact_status', { subject_contains: 'japan', as_of_date: d(10) });
  check('subject search resolves against chain heads only', () => {
    const ids = subjectStatus.payload.matches.map((m) => m.fact_id);
    assert.ok(ids.includes(v3Id) && !ids.includes(tripId) && !ids.includes(v2Id), `got ids ${ids}`);
  });

  // Audit view.
  const audit = await callTool('list_recent_facts', {});
  check('list_recent_facts shows full history including superseded rows', () => {
    assert.equal(audit.payload.count, 5); // trip v1/v2/v3 + berlin guess + overlap fact
  });

  // The invariant everything above depends on.
  check('stdout carried ONLY valid JSON-RPC frames (no stray bytes)', () => {
    assert.deepEqual(strayStdout, []);
  });
  check('startup log went to stderr', () => {
    assert.match(stderrChunks.join(''), /\[claudender\].*ready/);
  });

  console.log(`\nSmoke test passed: ${passed} checks, db at ${dbPath}`);
} catch (err) {
  console.error('\nSMOKE TEST FAILED');
  console.error(err);
  console.error('--- server stderr ---');
  console.error(stderrChunks.join(''));
  process.exitCode = 1;
} finally {
  child.kill('SIGTERM');
  setTimeout(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Windows may still hold the db file briefly; temp dir cleanup is best-effort.
    }
  }, 250).unref();
}
