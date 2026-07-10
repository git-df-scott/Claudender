import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { getFactById, type Db } from '../../src/db.js';
import { payloadOf } from '../../src/tools/helpers.js';
import { handleRecordFact } from '../../src/tools/recordFact.js';
import { createTestDb, seedFact } from '../helpers/testDb.js';

// Mid-trip reference day: the default seeded fact (2026-07-01..09) stays
// active through the handler's lazy sweep.
const CTX = { today: '2026-07-05' };

let db: Db;
beforeEach(() => {
  db = createTestDb();
});

function record(args: Record<string, unknown>) {
  return handleRecordFact(db, args, CTX);
}

const baseArgs = {
  subject: 'Japan trip',
  fact_type: 'trip',
  start_date: '2026-07-01',
  end_date: '2026-07-09',
  raw_statement: 'I am in Japan July 1st through 9th',
};

describe('record_fact validation', () => {
  it('rejects a fact with neither start nor end date', () => {
    const res = record({ subject: 'x', fact_type: 'other', raw_statement: 'no dates' });
    assert.equal(res.isError, true);
    assert.match(res.content[0]!.text, /date-bound/);
  });

  it('rejects an unparseable date', () => {
    const res = record({ ...baseArgs, start_date: 'banana' });
    assert.equal(res.isError, true);
    assert.match(res.content[0]!.text, /Could not parse/);
  });

  it('rejects start_date after end_date', () => {
    const res = record({ ...baseArgs, start_date: '2026-07-09', end_date: '2026-07-01' });
    assert.equal(res.isError, true);
  });

  it('rejects an invalid fact_type via zod', () => {
    const res = record({ ...baseArgs, fact_type: 'party' });
    assert.equal(res.isError, true);
  });

  it('rejects out-of-range confidence via zod', () => {
    const res = record({ ...baseArgs, confidence: 1.5 });
    assert.equal(res.isError, true);
  });

  it('normalizes a non-ISO but parseable date via the chrono fallback', () => {
    const res = record({ ...baseArgs, start_date: 'July 1 2026', end_date: 'July 9 2026' });
    assert.equal(res.isError, undefined);
    const p = payloadOf(res) as { fact: { start_date: string; end_date: string } };
    assert.equal(p.fact.start_date, '2026-07-01');
    assert.equal(p.fact.end_date, '2026-07-09');
  });

  it('accepts a recurring fact without a recurrence_rule', () => {
    const res = record({
      subject: 'therapy',
      fact_type: 'recurring',
      start_date: '2026-01-06',
      raw_statement: 'I have therapy every other week',
      is_recurring: true,
    });
    assert.equal(res.isError, undefined);
    const p = payloadOf(res) as { fact: { is_recurring: boolean; recurrence_rule: null } };
    assert.equal(p.fact.is_recurring, true);
    assert.equal(p.fact.recurrence_rule, null);
  });
});

describe('record_fact confidence flagging', () => {
  it('flags needs_review: true when confidence is below the 0.6 threshold', () => {
    const res = record({ ...baseArgs, confidence: 0.4 });
    const p = payloadOf(res) as { fact: { needs_review: boolean; confidence: number } };
    assert.equal(p.fact.needs_review, true);
    assert.equal(p.fact.confidence, 0.4);
  });

  it('defaults to confidence 1.0, not flagged', () => {
    const res = record(baseArgs);
    const p = payloadOf(res) as { fact: { needs_review: boolean; confidence: number } };
    assert.equal(p.fact.confidence, 1.0);
    assert.equal(p.fact.needs_review, false);
  });
});

describe('record_fact same-day appointment (the most common real input)', () => {
  it('computes active on exactly that day', () => {
    const res = record({
      subject: 'dentist',
      fact_type: 'appointment',
      start_date: CTX.today,
      end_date: CTX.today,
      raw_statement: 'dentist today',
    });
    const p = payloadOf(res) as { fact: { computed_status: string } };
    assert.equal(p.fact.computed_status, 'active');
  });
});

describe('record_fact dedup/conflict detection', () => {
  it('flags an overlapping same-subject fact as a conflict but still inserts (fail open)', () => {
    const existing = seedFact(db); // Japan trip 07-01..07-09
    const res = record({ ...baseArgs, start_date: '2026-07-05', end_date: '2026-07-12', raw_statement: 'Japan until the 12th' });
    assert.equal(res.isError, undefined);
    const p = payloadOf(res) as {
      fact: { fact_id: number };
      conflict: boolean;
      conflict_with: number;
      similar_existing_facts: unknown[];
      guidance: string;
    };
    assert.equal(p.conflict, true);
    assert.equal(p.conflict_with, existing.id);
    assert.equal(p.similar_existing_facts.length, 1);
    assert.ok(p.guidance.length > 0);
    // The flag is persisted on the row, not just in the response.
    assert.equal(getFactById(db, p.fact.fact_id)!.conflict_with, existing.id);
  });

  it('does not flag the same subject with non-overlapping dates (two separate trips)', () => {
    seedFact(db);
    const res = record({ ...baseArgs, start_date: '2026-09-01', end_date: '2026-09-05', raw_statement: 'Japan again in September' });
    const p = payloadOf(res) as Record<string, unknown> & { fact: { fact_id: number } };
    assert.equal(p.conflict, undefined);
    assert.equal(p.possible_duplicate_of, undefined);
    assert.equal(getFactById(db, p.fact.fact_id)!.conflict_with, null);
  });

  it('flags contained/matching dates as a possible duplicate, never auto-superseding', () => {
    const existing = seedFact(db);
    const res = record({ ...baseArgs, raw_statement: 'restating the japan trip' });
    const p = payloadOf(res) as Record<string, unknown> & { fact: { fact_id: number }; possible_duplicate_of: number };
    assert.equal(p.possible_duplicate_of, existing.id);
    assert.equal(p.conflict, undefined);
    // Duplicates are not conflicts: no conflict_with on the row.
    assert.equal(getFactById(db, p.fact.fact_id)!.conflict_with, null);
    // Both rows still exist and are active — nothing was silently resolved.
    assert.equal(getFactById(db, existing.id)!.status, 'active');
  });

  it('ignores non-active facts as dedup candidates', () => {
    const cancelled = seedFact(db);
    db.prepare("UPDATE facts SET status = 'cancelled' WHERE id = ?").run(cancelled.id);
    const res = record({ ...baseArgs, raw_statement: 'rebooked the japan trip' });
    const p = payloadOf(res) as Record<string, unknown>;
    assert.equal(p.conflict, undefined);
    assert.equal(p.possible_duplicate_of, undefined);
  });

  it('surfaces ALL plausible candidates when several score within epsilon (ambiguous match)', () => {
    // All three must still be active as of CTX.today or the lazy sweep
    // removes them from the candidate pool before the dedup check runs.
    seedFact(db, { subject: 'Japan trip', start_date: '2026-07-01', end_date: '2026-07-08' });
    seedFact(db, { subject: 'trip to Japan', start_date: '2026-08-01', end_date: '2026-08-05' });
    seedFact(db, { subject: 'japan trip 2026', start_date: '2026-09-01', end_date: '2026-09-05' });
    const res = record({ ...baseArgs, start_date: '2026-07-02', end_date: '2026-07-12', raw_statement: 'Japan trip ends the 12th' });
    const p = payloadOf(res) as {
      ambiguous_match: boolean;
      similar_existing_facts: Array<{ fact_id: number; classification: string }>;
      guidance: string;
    };
    assert.equal(p.ambiguous_match, true);
    assert.equal(p.similar_existing_facts.length, 3);
    assert.match(p.guidance, /ambiguity|Multiple/i);
  });
});
