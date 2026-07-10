import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { getFactById, type Db } from '../../src/db.js';
import { payloadOf, type FactView } from '../../src/tools/helpers.js';
import { handleQueryFacts } from '../../src/tools/queryFacts.js';
import { handleSupersedeFact } from '../../src/tools/supersedeFact.js';
import { createTestDb, seedFact } from '../helpers/testDb.js';

const CTX = { today: '2026-07-05' };

interface SupersedePayload {
  fact: FactView;
  superseded: { fact_id: number; status: string; superseded_by: number };
}

let db: Db;
beforeEach(() => {
  db = createTestDb();
});

function supersede(args: Record<string, unknown>): SupersedePayload {
  const res = handleSupersedeFact(db, args, CTX);
  assert.equal(res.isError, undefined, res.content[0]!.text);
  return payloadOf(res) as SupersedePayload;
}

describe('supersede_fact basic correction', () => {
  it('creates the new fact, flips the old to superseded, and links them', () => {
    const f1 = seedFact(db); // Japan trip 07-01..07-09
    const p = supersede({ old_fact_id: f1.id, end_date: '2026-07-12', raw_statement: 'Actually back on the 12th' });

    assert.equal(p.fact.end_date, '2026-07-12');
    assert.equal(p.fact.status, 'active');
    assert.equal(p.superseded.fact_id, f1.id);
    assert.equal(p.superseded.status, 'superseded');
    assert.equal(p.superseded.superseded_by, p.fact.fact_id);

    const oldRow = getFactById(db, f1.id)!;
    assert.equal(oldRow.status, 'superseded');
    assert.equal(oldRow.superseded_by, p.fact.fact_id);
  });

  it('inherits every unspecified field from the old fact', () => {
    const f1 = seedFact(db, { confidence: 0.8, recurrence_rule: null });
    const p = supersede({ old_fact_id: f1.id, end_date: '2026-07-12', raw_statement: 'correction' });
    assert.equal(p.fact.subject, f1.subject);
    assert.equal(p.fact.fact_type, f1.fact_type);
    assert.equal(p.fact.start_date, f1.start_date);
    assert.equal(p.fact.confidence, 0.8);
    assert.equal(p.fact.raw_statement, 'correction', 'raw_statement is never inherited — it is the correction itself');
  });

  it('normalizes non-ISO date overrides and rejects unparseable ones', () => {
    const f1 = seedFact(db);
    const p = supersede({ old_fact_id: f1.id, end_date: 'July 12 2026', raw_statement: 'back the 12th' });
    assert.equal(p.fact.end_date, '2026-07-12');

    const f2 = seedFact(db, { subject: 'other trip', start_date: '2026-08-01', end_date: '2026-08-05' });
    const bad = handleSupersedeFact(db, { old_fact_id: f2.id, end_date: 'banana', raw_statement: 'x' }, CTX);
    assert.equal(bad.isError, true);
  });

  it('rejects an inherited/override combination where start > end', () => {
    const f1 = seedFact(db); // starts 07-01
    const res = handleSupersedeFact(db, { old_fact_id: f1.id, end_date: '2026-06-15', raw_statement: 'x' }, CTX);
    assert.equal(res.isError, true);
    assert.equal(getFactById(db, f1.id)!.status, 'active', 'old fact untouched when the correction is invalid');
  });

  it('errors on an unknown old_fact_id', () => {
    const res = handleSupersedeFact(db, { old_fact_id: 999, raw_statement: 'x' }, CTX);
    assert.equal(res.isError, true);
  });
});

describe('supersede_fact chains', () => {
  it('supports chained supersession and rejects superseding a non-head, naming the current head', () => {
    const f1 = seedFact(db);
    const p2 = supersede({ old_fact_id: f1.id, end_date: '2026-07-10', raw_statement: 'v2' });
    const p3 = supersede({ old_fact_id: p2.fact.fact_id, end_date: '2026-07-12', raw_statement: 'v3' });

    // fact1 -> fact2 -> fact3 links are all persisted.
    assert.equal(getFactById(db, f1.id)!.superseded_by, p2.fact.fact_id);
    assert.equal(getFactById(db, p2.fact.fact_id)!.superseded_by, p3.fact.fact_id);
    assert.equal(getFactById(db, p3.fact.fact_id)!.status, 'active');

    // Superseding fact1 directly is rejected, and the error names fact3.
    const res = handleSupersedeFact(db, { old_fact_id: f1.id, end_date: '2026-07-20', raw_statement: 'stale correction' }, CTX);
    assert.equal(res.isError, true);
    assert.match(res.content[0]!.text, new RegExp(`id ${p3.fact.fact_id}`));
  });

  it('default query_facts view surfaces only the chain head', () => {
    const f1 = seedFact(db);
    const p2 = supersede({ old_fact_id: f1.id, end_date: '2026-07-10', raw_statement: 'v2' });
    const p3 = supersede({ old_fact_id: p2.fact.fact_id, end_date: '2026-07-12', raw_statement: 'v3' });

    const dflt = payloadOf(handleQueryFacts(db, {}, CTX)) as { facts: FactView[] };
    assert.deepEqual(
      dflt.facts.map((f) => f.fact_id),
      [p3.fact.fact_id],
    );

    const history = payloadOf(handleQueryFacts(db, { status: 'superseded' }, CTX)) as { facts: FactView[] };
    assert.equal(history.facts.length, 2);
  });
});
