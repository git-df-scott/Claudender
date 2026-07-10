import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  applySchema,
  chainHead,
  getFactById,
  insertFact,
  sweepPastStatuses,
  supersedeFactTx,
  updateFactRow,
  type Db,
} from '../src/db.js';
import { createTestDb, seedFact } from './helpers/testDb.js';

let db: Db;
beforeEach(() => {
  db = createTestDb();
});

function rawInsert(overrides: Record<string, unknown> = {}): void {
  const row: Record<string, unknown> = {
    subject: 'x',
    fact_type: 'trip',
    start_date: '2026-07-01',
    end_date: '2026-07-09',
    raw_statement: 'raw',
    status: 'active',
    confidence: 1.0,
    superseded_by: null,
    conflict_with: null,
    ...overrides,
  };
  db.prepare(
    `INSERT INTO facts (subject, fact_type, start_date, end_date, raw_statement, status, confidence, superseded_by, conflict_with)
     VALUES (:subject, :fact_type, :start_date, :end_date, :raw_statement, :status, :confidence, :superseded_by, :conflict_with)`,
  ).run(row);
}

describe('schema', () => {
  it('is idempotent — applying it to an initialized db does not throw', () => {
    assert.doesNotThrow(() => applySchema(db));
    assert.doesNotThrow(() => applySchema(db));
  });

  it('rejects an invalid fact_type at the DB layer', () => {
    assert.throws(() => rawInsert({ fact_type: 'party' }), /CHECK/);
  });

  it('rejects an invalid status at the DB layer', () => {
    assert.throws(() => rawInsert({ status: 'archived' }), /CHECK/);
  });

  it('rejects a row with both dates null (date-bound facts only)', () => {
    assert.throws(() => rawInsert({ start_date: null, end_date: null }), /CHECK/);
  });

  it('rejects out-of-range confidence', () => {
    assert.throws(() => rawInsert({ confidence: 1.5 }), /CHECK/);
    assert.throws(() => rawInsert({ confidence: -0.1 }), /CHECK/);
  });

  it('rejects non-zero-padded or malformed dates via the GLOB check', () => {
    assert.throws(() => rawInsert({ start_date: '2026-7-5' }), /CHECK/);
    assert.throws(() => rawInsert({ end_date: 'July 9' }), /CHECK/);
  });
});

describe('foreign key enforcement (PRAGMA foreign_keys = ON is actually live)', () => {
  it('rejects a dangling superseded_by reference', () => {
    assert.throws(() => rawInsert({ superseded_by: 9999 }), /FOREIGN KEY/);
  });

  it('rejects a dangling conflict_with reference', () => {
    assert.throws(() => rawInsert({ conflict_with: 9999 }), /FOREIGN KEY/);
  });
});

describe('insertFact / getFactById', () => {
  it('round-trips a fact with defaults applied', () => {
    const fact = seedFact(db);
    const fetched = getFactById(db, fact.id);
    assert.ok(fetched);
    assert.equal(fetched.subject, 'Japan trip');
    assert.equal(fetched.status, 'active');
    assert.equal(fetched.is_recurring, 0);
    assert.equal(fetched.superseded_by, null);
    assert.equal(fetched.conflict_with, null);
    assert.ok(fetched.created_at.length > 0);
    assert.equal(fetched.created_at, fetched.updated_at);
  });

  it('returns undefined for an unknown id', () => {
    assert.equal(getFactById(db, 42), undefined);
  });
});

describe('updateFactRow', () => {
  it('applies a metadata patch and bumps updated_at', async () => {
    const fact = seedFact(db);
    await new Promise((r) => setTimeout(r, 5));
    const updated = updateFactRow(db, fact.id, { subject: 'Japan holiday', confidence: 0.8 });
    assert.equal(updated.subject, 'Japan holiday');
    assert.equal(updated.confidence, 0.8);
    assert.notEqual(updated.updated_at, fact.updated_at);
    assert.equal(updated.created_at, fact.created_at);
    // Dates untouched.
    assert.equal(updated.start_date, fact.start_date);
    assert.equal(updated.end_date, fact.end_date);
  });
});

describe('sweepPastStatuses', () => {
  const today = '2026-07-10';

  it('flips exactly the expected rows to past', () => {
    const endedTrip = seedFact(db, { subject: 'ended trip', end_date: '2026-07-09' });
    const pastDeadline = seedFact(db, {
      subject: 'past deadline',
      fact_type: 'deadline',
      start_date: '2026-07-09',
      end_date: null,
    });
    const openTrip = seedFact(db, {
      subject: 'open-ended trip',
      start_date: '2026-01-01',
      end_date: null,
    });
    const endsToday = seedFact(db, { subject: 'ends today', end_date: today });
    const cancelled = seedFact(db, { subject: 'cancelled old' });
    updateFactRow(db, cancelled.id, { status: 'cancelled' });

    const changed = sweepPastStatuses(db, today);
    assert.equal(changed, 2);

    assert.equal(getFactById(db, endedTrip.id)!.status, 'past');
    assert.equal(getFactById(db, pastDeadline.id)!.status, 'past');
    assert.equal(getFactById(db, openTrip.id)!.status, 'active', 'open-ended trip is never auto-closed');
    assert.equal(getFactById(db, endsToday.id)!.status, 'active', 'end date is inclusive');
    assert.equal(getFactById(db, cancelled.id)!.status, 'cancelled');
  });

  it('is a no-op on an already-swept db', () => {
    seedFact(db, { end_date: '2026-07-01' });
    assert.equal(sweepPastStatuses(db, today), 1);
    assert.equal(sweepPastStatuses(db, today), 0);
  });
});

describe('supersedeFactTx / chainHead', () => {
  it('inserts the replacement and closes the old fact atomically', () => {
    const oldFact = seedFact(db);
    const { newFact, oldFact: closed } = supersedeFactTx(db, oldFact.id, {
      subject: oldFact.subject,
      fact_type: oldFact.fact_type,
      start_date: oldFact.start_date,
      end_date: '2026-07-12',
      is_recurring: false,
      recurrence_rule: null,
      raw_statement: 'Actually back on the 12th',
      confidence: 1.0,
    });
    assert.equal(newFact.status, 'active');
    assert.equal(newFact.end_date, '2026-07-12');
    assert.equal(closed.status, 'superseded');
    assert.equal(closed.superseded_by, newFact.id);
  });

  it('chainHead follows a multi-link chain to the current head', () => {
    const f1 = seedFact(db);
    const { newFact: f2 } = supersedeFactTx(db, f1.id, {
      subject: f1.subject,
      fact_type: f1.fact_type,
      start_date: f1.start_date,
      end_date: '2026-07-10',
      is_recurring: false,
      recurrence_rule: null,
      raw_statement: 'v2',
      confidence: 1.0,
    });
    const { newFact: f3 } = supersedeFactTx(db, f2.id, {
      subject: f2.subject,
      fact_type: f2.fact_type,
      start_date: f2.start_date,
      end_date: '2026-07-12',
      is_recurring: false,
      recurrence_rule: null,
      raw_statement: 'v3',
      confidence: 1.0,
    });
    assert.equal(chainHead(db, getFactById(db, f1.id)!).id, f3.id);
    assert.equal(chainHead(db, f3).id, f3.id);
  });
});
