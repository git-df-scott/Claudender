import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  addDays,
  daysBetween,
  getToday,
  isUpcoming,
  parseFlexibleDate,
  resolveStatus,
} from '../src/dates.js';
import type { Fact, FactType } from '../src/types.js';

type StatusInput = Pick<Fact, 'fact_type' | 'start_date' | 'end_date' | 'status'>;

function fact(
  fact_type: FactType,
  start_date: string | null,
  end_date: string | null,
  status: StatusInput['status'] = 'active',
): StatusInput {
  return { fact_type, start_date, end_date, status };
}

function statusOf(f: StatusInput, ref: string): string {
  return resolveStatus(f, ref).computed_status;
}

describe('resolveStatus: both dates set (trip 2026-07-01..2026-07-09)', () => {
  const trip = fact('trip', '2026-07-01', '2026-07-09');

  it('is future before the start date', () => {
    assert.equal(statusOf(trip, '2026-06-30'), 'future');
  });
  it('is active on the start date (boundary inclusive)', () => {
    assert.equal(statusOf(trip, '2026-07-01'), 'active');
  });
  it('is active mid-range', () => {
    assert.equal(statusOf(trip, '2026-07-05'), 'active');
  });
  it('is active on the end date (boundary inclusive)', () => {
    assert.equal(statusOf(trip, '2026-07-09'), 'active');
  });
  it('is past the day after the end date', () => {
    assert.equal(statusOf(trip, '2026-07-10'), 'past');
  });
});

describe('resolveStatus: single-day facts (start == end)', () => {
  it('single-day trip is active on that day only', () => {
    const f = fact('trip', '2026-07-15', '2026-07-15');
    assert.equal(statusOf(f, '2026-07-14'), 'future');
    assert.equal(statusOf(f, '2026-07-15'), 'active');
    assert.equal(statusOf(f, '2026-07-16'), 'past');
  });

  it('same-day APPOINTMENT (the most common real input) is active on exactly that day', () => {
    // "dentist on the 15th" recorded as start == end == 2026-07-15.
    // The both-dates rule applies identically to appointments — no
    // fact_type special-casing on this path.
    const f = fact('appointment', '2026-07-15', '2026-07-15');
    assert.equal(statusOf(f, '2026-07-14'), 'future');
    assert.equal(statusOf(f, '2026-07-15'), 'active');
    assert.equal(statusOf(f, '2026-07-16'), 'past');
  });

  it('same-day deadline behaves identically', () => {
    const f = fact('deadline', '2026-03-31', '2026-03-31');
    assert.equal(statusOf(f, '2026-03-31'), 'active');
    assert.equal(statusOf(f, '2026-04-01'), 'past');
  });
});

describe('resolveStatus: start-only, point-in-time types (deadline/appointment)', () => {
  for (const ft of ['deadline', 'appointment'] as const) {
    it(`${ft} is future before, active on, past after its date`, () => {
      const f = fact(ft, '2026-08-01', null);
      assert.equal(statusOf(f, '2026-07-31'), 'future');
      assert.equal(statusOf(f, '2026-08-01'), 'active');
      assert.equal(statusOf(f, '2026-08-02'), 'past');
    });
  }
});

describe('resolveStatus: start-only, open-ended types (trip/recurring/other)', () => {
  for (const ft of ['trip', 'recurring', 'other'] as const) {
    it(`${ft} is future before start, then active forever (never auto-past)`, () => {
      const f = fact(ft, '2026-01-10', null);
      assert.equal(statusOf(f, '2026-01-09'), 'future');
      assert.equal(statusOf(f, '2026-01-10'), 'active');
      assert.equal(statusOf(f, '2026-06-15'), 'active');
      assert.equal(statusOf(f, '2099-12-31'), 'active');
    });
  }
});

describe('resolveStatus: end-only (no start)', () => {
  const f = fact('other', null, '2026-05-20');

  it('is active on or before the end date', () => {
    assert.equal(statusOf(f, '2026-01-01'), 'active');
    assert.equal(statusOf(f, '2026-05-20'), 'active');
  });
  it('is past after the end date', () => {
    assert.equal(statusOf(f, '2026-05-21'), 'past');
  });
});

describe('resolveStatus: precedence and defensive cases', () => {
  it('cancelled short-circuits regardless of dates', () => {
    const f = fact('trip', '2026-07-01', '2026-07-09', 'cancelled');
    assert.equal(statusOf(f, '2026-07-05'), 'cancelled');
    assert.equal(statusOf(f, '2020-01-01'), 'cancelled');
  });

  it('superseded short-circuits regardless of dates', () => {
    const f = fact('deadline', '2026-08-01', null, 'superseded');
    assert.equal(statusOf(f, '2026-08-01'), 'superseded');
    assert.equal(statusOf(f, '2030-01-01'), 'superseded');
  });

  it('both dates null resolves to unknown (DB CHECK prevents this row in practice)', () => {
    const f = fact('other', null, null);
    assert.equal(statusOf(f, '2026-07-10'), 'unknown');
  });

  it('every result carries a human-readable explanation', () => {
    const r = resolveStatus(fact('trip', '2026-07-01', '2026-07-09'), '2026-07-05');
    assert.ok(r.explanation.length > 0);
  });
});

describe('isUpcoming window boundaries', () => {
  const asOf = '2026-07-10';
  const N = 30;

  it('excludes a start on asOf itself (that is active_now, not upcoming)', () => {
    assert.equal(isUpcoming('2026-07-10', asOf, N), false);
  });
  it('includes the day after asOf', () => {
    assert.equal(isUpcoming('2026-07-11', asOf, N), true);
  });
  it('includes exactly asOf+N', () => {
    assert.equal(isUpcoming(addDays(asOf, N), asOf, N), true);
  });
  it('excludes asOf+N+1', () => {
    assert.equal(isUpcoming(addDays(asOf, N + 1), asOf, N), false);
  });
  it('excludes past starts and null starts', () => {
    assert.equal(isUpcoming('2026-07-01', asOf, N), false);
    assert.equal(isUpcoming(null, asOf, N), false);
  });
});

describe('daysBetween / addDays arithmetic', () => {
  it('computes signed day differences', () => {
    assert.equal(daysBetween('2026-07-01', '2026-07-09'), 8);
    assert.equal(daysBetween('2026-07-09', '2026-07-01'), -8);
    assert.equal(daysBetween('2026-07-10', '2026-07-10'), 0);
  });

  it('crosses a US DST spring-forward transition without an off-by-one (2026-03-08)', () => {
    // Local-midnight subtraction would yield 6.958..; UTC-midnight math must not.
    assert.equal(daysBetween('2026-03-07', '2026-03-14'), 7);
  });

  it('crosses a US DST fall-back transition without an off-by-one (2026-11-01)', () => {
    assert.equal(daysBetween('2026-10-31', '2026-11-07'), 7);
  });

  it('crosses month and year boundaries', () => {
    assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  });

  it('handles leap years', () => {
    assert.equal(addDays('2028-02-28', 1), '2028-02-29');
    assert.equal(daysBetween('2028-02-28', '2028-03-01'), 2);
  });
});

describe('getToday', () => {
  it('formats a fixed instant per-timezone as YYYY-MM-DD', () => {
    // 2026-07-10T02:00:00Z is still 2026-07-09 in Los Angeles,
    // already 2026-07-10 in Tokyo.
    const instant = new Date('2026-07-10T02:00:00Z');
    assert.equal(getToday('America/Los_Angeles', instant), '2026-07-09');
    assert.equal(getToday('Asia/Tokyo', instant), '2026-07-10');
    assert.equal(getToday('UTC', instant), '2026-07-10');
  });
});

describe('parseFlexibleDate', () => {
  it('passes ISO dates through untouched', () => {
    assert.equal(parseFlexibleDate('2026-07-15'), '2026-07-15');
    assert.equal(parseFlexibleDate('  2026-07-15  '), '2026-07-15');
  });

  it('falls back to chrono for non-ISO absolute dates', () => {
    assert.equal(parseFlexibleDate('July 15 2026'), '2026-07-15');
  });

  it('resolves relative dates against an explicit reference date', () => {
    assert.equal(parseFlexibleDate('tomorrow', '2026-07-10'), '2026-07-11');
  });

  it('returns null for unparseable input', () => {
    assert.equal(parseFlexibleDate('banana'), null);
    assert.equal(parseFlexibleDate(''), null);
  });
});
