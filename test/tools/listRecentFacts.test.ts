import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { supersedeFactTx, updateFactRow, type Db } from '../../src/db.js';
import { payloadOf, type FactView } from '../../src/tools/helpers.js';
import { handleListRecentFacts } from '../../src/tools/listRecentFacts.js';
import { createTestDb, seedFact } from '../helpers/testDb.js';

const CTX = { today: '2026-07-05' };

interface ListPayload {
  order_by: string;
  count: number;
  facts: FactView[];
}

let db: Db;
beforeEach(() => {
  db = createTestDb();
});

function list(args: Record<string, unknown> = {}): ListPayload {
  const res = handleListRecentFacts(db, args, CTX);
  assert.equal(res.isError, undefined, res.content[0]!.text);
  return payloadOf(res) as ListPayload;
}

describe('list_recent_facts', () => {
  it('orders by created_at descending (newest first, id as tiebreak)', () => {
    const a = seedFact(db, { subject: 'first' });
    const b = seedFact(db, { subject: 'second' });
    const c = seedFact(db, { subject: 'third' });
    const p = list();
    assert.deepEqual(
      p.facts.map((f) => f.fact_id),
      [c.id, b.id, a.id],
    );
  });

  it('orders by updated_at when requested', async () => {
    const a = seedFact(db, { subject: 'older but freshly touched' });
    const b = seedFact(db, { subject: 'newer' });
    await new Promise((r) => setTimeout(r, 5));
    updateFactRow(db, a.id, { confidence: 0.9 });
    const p = list({ order_by: 'updated_at' });
    assert.deepEqual(
      p.facts.map((f) => f.fact_id),
      [a.id, b.id],
    );
  });

  it('enforces limit', () => {
    for (let i = 0; i < 25; i++) seedFact(db, { subject: `fact ${i}` });
    assert.equal(list().count, 20, 'default limit is 20');
    assert.equal(list({ limit: 3 }).count, 3);
  });

  it('includes superseded facts by default and hides them on request', () => {
    const f1 = seedFact(db);
    supersedeFactTx(db, f1.id, {
      subject: f1.subject,
      fact_type: f1.fact_type,
      start_date: f1.start_date,
      end_date: '2026-07-12',
      is_recurring: false,
      recurrence_rule: null,
      raw_statement: 'corrected',
      confidence: 1,
    });
    assert.equal(list().count, 2, 'audit view shows history by default');
    assert.equal(list({ include_superseded: false }).count, 1);
  });

  it('filters by fact_type', () => {
    seedFact(db, { subject: 'trip' });
    seedFact(db, { subject: 'deadline', fact_type: 'deadline', start_date: '2026-08-01', end_date: null });
    const p = list({ fact_type: 'deadline' });
    assert.equal(p.count, 1);
    assert.equal(p.facts[0]!.subject, 'deadline');
  });
});
