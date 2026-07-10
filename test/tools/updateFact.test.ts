import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { getFactById, supersedeFactTx, type Db } from '../../src/db.js';
import { payloadOf, type FactView } from '../../src/tools/helpers.js';
import { handleUpdateFact } from '../../src/tools/updateFact.js';
import { createTestDb, seedFact } from '../helpers/testDb.js';

const CTX = { today: '2026-07-05' };

let db: Db;
beforeEach(() => {
  db = createTestDb();
});

describe('update_fact date immutability', () => {
  it('rejects any attempt to pass start_date, pointing at supersede_fact', () => {
    const f = seedFact(db);
    const res = handleUpdateFact(db, { fact_id: f.id, start_date: '2026-07-02' }, CTX);
    assert.equal(res.isError, true);
    assert.match(res.content[0]!.text, /supersede_fact/);
    assert.equal(getFactById(db, f.id)!.start_date, '2026-07-01', 'date is untouched');
  });

  it('rejects any attempt to pass end_date', () => {
    const f = seedFact(db);
    const res = handleUpdateFact(db, { fact_id: f.id, end_date: '2026-07-20' }, CTX);
    assert.equal(res.isError, true);
    assert.match(res.content[0]!.text, /supersede_fact/);
  });

  it('rejects arbitrary unknown keys via strict parsing', () => {
    const f = seedFact(db);
    const res = handleUpdateFact(db, { fact_id: f.id, nonsense: true }, CTX);
    assert.equal(res.isError, true);
  });
});

describe('update_fact metadata edits', () => {
  it('edits metadata and bumps updated_at', async () => {
    const f = seedFact(db);
    await new Promise((r) => setTimeout(r, 5));
    const res = handleUpdateFact(db, { fact_id: f.id, subject: 'Japan holiday', confidence: 0.85, raw_statement: 'refined' }, CTX);
    assert.equal(res.isError, undefined);
    const p = payloadOf(res) as { fact: FactView };
    assert.equal(p.fact.subject, 'Japan holiday');
    assert.equal(p.fact.confidence, 0.85);
    assert.equal(p.fact.raw_statement, 'refined');
    assert.notEqual(p.fact.updated_at, f.updated_at);
  });

  it('cancels a fact, which then short-circuits status resolution', () => {
    const f = seedFact(db);
    const res = handleUpdateFact(db, { fact_id: f.id, status: 'cancelled' }, CTX);
    const p = payloadOf(res) as { fact: FactView };
    assert.equal(p.fact.status, 'cancelled');
    assert.equal(p.fact.computed_status, 'cancelled');
  });

  it('rejects setting status to past or superseded via zod', () => {
    const f = seedFact(db);
    assert.equal(handleUpdateFact(db, { fact_id: f.id, status: 'past' }, CTX).isError, true);
    assert.equal(handleUpdateFact(db, { fact_id: f.id, status: 'superseded' }, CTX).isError, true);
  });

  it('can clear recurrence_rule with null', () => {
    const f = seedFact(db, { recurrence_rule: 'every week' });
    const res = handleUpdateFact(db, { fact_id: f.id, recurrence_rule: null }, CTX);
    const p = payloadOf(res) as { fact: FactView };
    assert.equal(p.fact.recurrence_rule, null);
  });
});

describe('update_fact guards', () => {
  it('errors on an unknown fact_id', () => {
    const res = handleUpdateFact(db, { fact_id: 999, subject: 'x' }, CTX);
    assert.equal(res.isError, true);
  });

  it('errors when only fact_id is provided (nothing to update)', () => {
    const f = seedFact(db);
    const res = handleUpdateFact(db, { fact_id: f.id }, CTX);
    assert.equal(res.isError, true);
    assert.match(res.content[0]!.text, /Nothing to update/);
  });

  it('refuses to edit superseded history, naming the chain head', () => {
    const f1 = seedFact(db);
    const { newFact } = supersedeFactTx(db, f1.id, {
      subject: f1.subject,
      fact_type: f1.fact_type,
      start_date: f1.start_date,
      end_date: '2026-07-12',
      is_recurring: false,
      recurrence_rule: null,
      raw_statement: 'corrected',
      confidence: 1,
    });
    const res = handleUpdateFact(db, { fact_id: f1.id, subject: 'rewrite history' }, CTX);
    assert.equal(res.isError, true);
    assert.match(res.content[0]!.text, new RegExp(`id ${newFact.id}`));
  });
});
