import { initDb, insertFact, type Db, type NewFact } from '../../src/db.js';
import type { Fact } from '../../src/types.js';

/** Fresh in-memory database per test — fast, isolated, no disk cleanup. */
export function createTestDb(): Db {
  return initDb(':memory:');
}

/** Insert a fact with sensible defaults, overriding only what the test cares about. */
export function seedFact(db: Db, overrides: Partial<NewFact> = {}): Fact {
  const data: NewFact = {
    subject: 'Japan trip',
    fact_type: 'trip',
    start_date: '2026-07-01',
    end_date: '2026-07-09',
    is_recurring: false,
    recurrence_rule: null,
    raw_statement: 'I am in Japan from July 1st to July 9th',
    confidence: 1.0,
    ...overrides,
  };
  return insertFact(db, data);
}
