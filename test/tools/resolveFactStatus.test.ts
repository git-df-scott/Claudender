import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { supersedeFactTx, type Db } from '../../src/db.js';
import { payloadOf } from '../../src/tools/helpers.js';
import { handleResolveFactStatus } from '../../src/tools/resolveFactStatus.js';
import { createTestDb, seedFact } from '../helpers/testDb.js';

const CTX = { today: '2026-07-10' };

interface StatusPayload {
  as_of: string;
  match_count: number;
  matches: Array<{
    fact_id: number;
    subject: string;
    stored_status: string;
    computed_status: string;
    explanation: string;
  }>;
  note?: string;
}

let db: Db;
beforeEach(() => {
  db = createTestDb();
});

function resolve(args: Record<string, unknown>): StatusPayload {
  const res = handleResolveFactStatus(db, args, CTX);
  assert.equal(res.isError, undefined, res.content[0]!.text);
  return payloadOf(res) as StatusPayload;
}

describe('resolve_fact_status by fact_id', () => {
  it('returns an array of length 1 with computed status and explanation', () => {
    const f = seedFact(db, { start_date: '2026-07-01', end_date: '2026-07-12' });
    const p = resolve({ fact_id: f.id });
    assert.equal(p.match_count, 1);
    assert.equal(p.matches.length, 1);
    assert.equal(p.matches[0]!.computed_status, 'active');
    assert.ok(p.matches[0]!.explanation.length > 0);
  });

  it('errors on an unknown id', () => {
    const res = handleResolveFactStatus(db, { fact_id: 999 }, CTX);
    assert.equal(res.isError, true);
  });

  it('reaches superseded facts directly by id', () => {
    const f1 = seedFact(db, { end_date: '2026-07-12' });
    supersedeFactTx(db, f1.id, {
      subject: f1.subject,
      fact_type: f1.fact_type,
      start_date: f1.start_date,
      end_date: '2026-07-14',
      is_recurring: false,
      recurrence_rule: null,
      raw_statement: 'corrected',
      confidence: 1,
    });
    const p = resolve({ fact_id: f1.id });
    assert.equal(p.matches[0]!.computed_status, 'superseded');
  });
});

describe('resolve_fact_status by subject_contains', () => {
  it('returns a single-entry array for a unique match', () => {
    seedFact(db, { subject: 'Japan trip', end_date: '2026-07-12' });
    seedFact(db, { subject: 'tax deadline', fact_type: 'deadline', start_date: '2026-08-01', end_date: null });
    const p = resolve({ subject_contains: 'japan' });
    assert.equal(p.match_count, 1);
    assert.equal(p.matches[0]!.subject, 'Japan trip');
    assert.equal(p.note, undefined);
  });

  it('returns EVERY match when multiple facts qualify — never a silently-chosen single result', () => {
    seedFact(db, { subject: 'Japan trip', end_date: '2026-07-12' });
    seedFact(db, { subject: 'Japan visa deadline', fact_type: 'deadline', start_date: '2026-06-20', end_date: null });
    const p = resolve({ subject_contains: 'japan' });
    assert.equal(p.match_count, 2);
    assert.equal(p.matches.length, 2);
    assert.ok(p.note && p.note.length > 0, 'multi-match responses carry a disambiguation note');
  });

  it('excludes superseded facts from subject search (corrected history)', () => {
    const f1 = seedFact(db, { subject: 'Japan trip', end_date: '2026-07-12' });
    supersedeFactTx(db, f1.id, {
      subject: 'Japan trip',
      fact_type: 'trip',
      start_date: f1.start_date,
      end_date: '2026-07-14',
      is_recurring: false,
      recurrence_rule: null,
      raw_statement: 'corrected',
      confidence: 1,
    });
    const p = resolve({ subject_contains: 'japan' });
    assert.equal(p.match_count, 1);
    assert.equal(p.matches[0]!.stored_status, 'active');
  });

  it('returns an empty array (not an error) when nothing matches', () => {
    const p = resolve({ subject_contains: 'nonexistent' });
    assert.equal(p.match_count, 0);
    assert.deepEqual(p.matches, []);
  });
});

describe('resolve_fact_status as_of_date override', () => {
  it('computes against the override even when it diverges from persisted status', () => {
    const f = seedFact(db, { start_date: '2026-06-01', end_date: '2026-06-05' }); // sweep -> past
    const p = resolve({ fact_id: f.id, as_of_date: '2026-06-03' });
    assert.equal(p.as_of, '2026-06-03');
    assert.equal(p.matches[0]!.stored_status, 'past');
    assert.equal(p.matches[0]!.computed_status, 'active');
  });

  it('computes future for a reference day before the start', () => {
    const f = seedFact(db, { start_date: '2026-08-01', end_date: '2026-08-05' });
    const p = resolve({ fact_id: f.id, as_of_date: '2026-07-01' });
    assert.equal(p.matches[0]!.computed_status, 'future');
  });
});

describe('resolve_fact_status input validation', () => {
  it('errors when neither fact_id nor subject_contains is given', () => {
    const res = handleResolveFactStatus(db, {}, CTX);
    assert.equal(res.isError, true);
    assert.match(res.content[0]!.text, /fact_id or subject_contains/);
  });
});
