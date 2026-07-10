import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { supersedeFactTx, type Db } from '../../src/db.js';
import { payloadOf } from '../../src/tools/helpers.js';
import { handleQueryFacts } from '../../src/tools/queryFacts.js';
import type { FactView } from '../../src/tools/helpers.js';
import { createTestDb, seedFact } from '../helpers/testDb.js';

const CTX = { today: '2026-07-10' };

interface QueryPayload {
  as_of: string;
  mode: string;
  count: number;
  total_matching: number;
  facts: FactView[];
}

let db: Db;
beforeEach(() => {
  db = createTestDb();
});

function query(args: Record<string, unknown> = {}): QueryPayload {
  const res = handleQueryFacts(db, args, CTX);
  assert.equal(res.isError, undefined, res.content[0]!.text);
  return payloadOf(res) as QueryPayload;
}

function subjects(p: QueryPayload): string[] {
  return p.facts.map((f) => f.subject);
}

describe('query_facts filters', () => {
  it('matches subject substrings case-insensitively', () => {
    seedFact(db, { subject: 'Japan Trip', end_date: '2026-07-12' });
    seedFact(db, { subject: 'tax deadline', fact_type: 'deadline', start_date: '2026-08-01', end_date: null });
    const p = query({ subject_contains: 'japan' });
    assert.deepEqual(subjects(p), ['Japan Trip']);
  });

  it('filters by fact_type and by stored status', () => {
    seedFact(db, { subject: 'trip', end_date: '2026-07-12' });
    seedFact(db, { subject: 'old trip', start_date: '2026-06-01', end_date: '2026-06-05' }); // sweep -> past
    const past = query({ status: 'past' });
    assert.deepEqual(subjects(past), ['old trip']);
    const trips = query({ fact_type: 'trip' });
    assert.equal(trips.count, 2);
  });

  it('hides superseded facts by default but returns them when explicitly requested', () => {
    const f1 = seedFact(db, { subject: 'Japan trip v1', end_date: '2026-07-12' });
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
    const dflt = query({});
    assert.deepEqual(subjects(dflt), ['Japan trip']);
    const superseded = query({ status: 'superseded' });
    assert.deepEqual(subjects(superseded), ['Japan trip v1']);
  });

  it('applies date_from/date_to as range-overlap semantics', () => {
    seedFact(db, { subject: 'june trip', start_date: '2026-06-01', end_date: '2026-06-05' });
    seedFact(db, { subject: 'july trip', start_date: '2026-07-01', end_date: '2026-07-12' });
    seedFact(db, { subject: 'open-ended stay', start_date: '2026-05-01', end_date: null });

    // Overlapping on/after July 6: june trip ended before, others overlap.
    const from = query({ date_from: '2026-07-06' });
    assert.deepEqual(new Set(subjects(from)), new Set(['july trip', 'open-ended stay']));

    // Overlapping on/before June 10: everything that started by then.
    const to = query({ date_to: '2026-06-10' });
    assert.deepEqual(new Set(subjects(to)), new Set(['june trip', 'open-ended stay']));
  });

  it('filters by max_confidence and needs_review_only', () => {
    seedFact(db, { subject: 'sure thing', end_date: '2026-07-12', confidence: 1.0 });
    seedFact(db, { subject: 'probably', end_date: '2026-07-12', confidence: 0.75 });
    seedFact(db, { subject: 'wild guess', end_date: '2026-07-12', confidence: 0.4 });

    const lowish = query({ max_confidence: 0.8 });
    assert.deepEqual(new Set(subjects(lowish)), new Set(['probably', 'wild guess']));

    const review = query({ needs_review_only: true });
    assert.deepEqual(subjects(review), ['wild guess']);
    assert.equal(review.facts[0]!.needs_review, true);
  });

  it('filters by has_conflict in both directions', () => {
    const a = seedFact(db, { subject: 'clean fact', end_date: '2026-07-12' });
    db.prepare('INSERT INTO facts (subject, fact_type, start_date, end_date, raw_statement, conflict_with) VALUES (?,?,?,?,?,?)').run(
      'conflicted fact',
      'trip',
      '2026-07-02',
      '2026-07-14',
      'raw',
      a.id,
    );
    assert.deepEqual(subjects(query({ has_conflict: true })), ['conflicted fact']);
    assert.deepEqual(subjects(query({ has_conflict: false })), ['clean fact']);
  });

  it('enforces limit while reporting total_matching', () => {
    for (let i = 0; i < 5; i++) {
      seedFact(db, { subject: `fact ${i}`, end_date: '2026-07-12' });
    }
    const p = query({ limit: 2 });
    assert.equal(p.count, 2);
    assert.equal(p.total_matching, 5);
    assert.equal(p.facts.length, 2);
  });

  it('rejects a malformed as_of_date via zod', () => {
    const res = handleQueryFacts(db, { as_of_date: 'July 10' }, CTX);
    assert.equal(res.isError, true);
  });
});

describe('query_facts mode=active_now', () => {
  it('returns only facts whose range covers as_of (boundaries inclusive)', () => {
    seedFact(db, { subject: 'covers today', start_date: '2026-07-01', end_date: '2026-07-10' }); // ends today
    seedFact(db, { subject: 'starts today', start_date: '2026-07-10', end_date: '2026-07-15' });
    seedFact(db, { subject: 'future trip', start_date: '2026-08-01', end_date: '2026-08-05' });
    seedFact(db, { subject: 'done trip', start_date: '2026-06-01', end_date: '2026-06-05' });
    const p = query({ mode: 'active_now' });
    assert.deepEqual(new Set(subjects(p)), new Set(['covers today', 'starts today']));
  });

  it('honors an as_of_date override that diverges from real today', () => {
    seedFact(db, { subject: 'done trip', start_date: '2026-06-01', end_date: '2026-06-05' }); // stored past after sweep
    const p = query({ mode: 'active_now', as_of_date: '2026-06-03' });
    assert.deepEqual(subjects(p), ['done trip']);
    assert.equal(p.facts[0]!.computed_status, 'active');
    assert.equal(p.facts[0]!.status, 'past'); // persisted status is untouched by the override
  });
});

describe('query_facts mode=upcoming', () => {
  it('applies the window boundaries: excludes as_of, includes as_of+N, excludes as_of+N+1', () => {
    seedFact(db, { subject: 'starts today', start_date: '2026-07-10', end_date: '2026-07-12' });
    seedFact(db, { subject: 'tomorrow', start_date: '2026-07-11', end_date: '2026-07-12' });
    seedFact(db, { subject: 'edge of window', start_date: '2026-08-09', end_date: '2026-08-10' }); // +30
    seedFact(db, { subject: 'past window', start_date: '2026-08-10', end_date: '2026-08-11' }); // +31
    const p = query({ mode: 'upcoming' });
    assert.deepEqual(new Set(subjects(p)), new Set(['tomorrow', 'edge of window']));
  });

  it('respects a custom upcoming_days window', () => {
    seedFact(db, { subject: 'in 3 days', start_date: '2026-07-13', end_date: '2026-07-14' });
    seedFact(db, { subject: 'in 10 days', start_date: '2026-07-20', end_date: '2026-07-21' });
    const p = query({ mode: 'upcoming', upcoming_days: 5 });
    assert.deepEqual(subjects(p), ['in 3 days']);
  });
});
