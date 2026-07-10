/**
 * Pure date and boundary-day logic. No IO, no clocks: every function takes
 * its reference date explicitly, so tests need zero clock mocking.
 *
 * Date COMPARISONS use plain string comparison — lexicographic order equals
 * chronological order for zero-padded ISO dates. Day-count ARITHMETIC uses
 * Date.UTC midnights divided by 86400000, which is immune to DST off-by-one
 * errors that plague local-midnight subtraction.
 */

import * as chrono from 'chrono-node';
import type { ComputedStatus, Fact, FactType } from './types.js';
import { ISO_DATE_RE } from './types.js';

const MS_PER_DAY = 86_400_000;

/** Today's date (YYYY-MM-DD) in the given IANA timezone. */
export function getToday(timeZone: string, now: Date = new Date()): string {
  // en-CA's date format is YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function utcMidnight(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

/** Signed whole days from `a` to `b` (positive when b is after a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((utcMidnight(b) - utcMidnight(a)) / MS_PER_DAY);
}

/** ISO date `n` days after `isoDate` (n may be negative). */
export function addDays(isoDate: string, n: number): string {
  const d = new Date(utcMidnight(isoDate) + n * MS_PER_DAY);
  return d.toISOString().slice(0, 10);
}

/**
 * "Upcoming within the next N days": start strictly after asOf, at most N
 * days out. A fact starting ON asOf is active_now, not upcoming.
 */
export function isUpcoming(startDate: string | null, asOf: string, windowDays: number): boolean {
  if (startDate === null) return false;
  const d = daysBetween(asOf, startDate);
  return d > 0 && d <= windowDays;
}

/**
 * Normalize a date string to ISO YYYY-MM-DD. ISO input passes through;
 * anything else falls back to chrono-node (defensive only — Claude is
 * expected to resolve relative dates to ISO before calling). Returns null
 * when unparseable.
 */
export function parseFlexibleDate(input: string, referenceDate?: string): string | null {
  const trimmed = input.trim();
  if (ISO_DATE_RE.test(trimmed)) return trimmed;
  const ref = referenceDate ? new Date(`${referenceDate}T12:00:00`) : undefined;
  const parsed = chrono.parseDate(trimmed, ref);
  if (parsed === null) return null;
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface StatusResult {
  computed_status: ComputedStatus;
  explanation: string;
}

type StatusInput = Pick<Fact, 'fact_type' | 'start_date' | 'end_date' | 'status'>;

/** True for fact types whose single start date is a point-in-time due day. */
function isPointInTime(factType: FactType): boolean {
  return factType === 'deadline' || factType === 'appointment';
}

/**
 * Compute a fact's status as of a reference day.
 *
 * Precedence: stored cancelled/superseded always wins. Otherwise both
 * boundary days are INCLUSIVE — a trip is still active on its end date, and
 * a single-day appointment (start == end) is active on exactly that day.
 * Start-only facts split by type: deadlines/appointments become past the day
 * after their date; trips/recurring/other stay open-ended active until
 * explicitly cancelled or superseded.
 */
export function resolveStatus(fact: StatusInput, referenceDate: string): StatusResult {
  if (fact.status === 'cancelled' || fact.status === 'superseded') {
    return {
      computed_status: fact.status,
      explanation: `Fact is ${fact.status}; dates are not evaluated.`,
    };
  }

  const { start_date: start, end_date: end } = fact;
  const ref = referenceDate;

  if (start !== null && end !== null) {
    if (ref < start) {
      return {
        computed_status: 'future',
        explanation: `Starts ${start}, which is ${daysBetween(ref, start)} day(s) after ${ref}.`,
      };
    }
    if (ref > end) {
      return {
        computed_status: 'past',
        explanation: `Ended ${end}, which is ${daysBetween(end, ref)} day(s) before ${ref}.`,
      };
    }
    return {
      computed_status: 'active',
      explanation:
        start === end
          ? `Single-day fact on ${start}; ${ref} is that day.`
          : `Active: ${ref} is within ${start}..${end} (boundary days inclusive).`,
    };
  }

  if (start !== null) {
    if (isPointInTime(fact.fact_type)) {
      if (ref < start) {
        return {
          computed_status: 'future',
          explanation: `${fact.fact_type} is due ${start}, ${daysBetween(ref, start)} day(s) after ${ref}.`,
        };
      }
      if (ref === start) {
        return {
          computed_status: 'active',
          explanation: `${fact.fact_type} is due today (${start}).`,
        };
      }
      return {
        computed_status: 'past',
        explanation: `${fact.fact_type} was due ${start}, ${daysBetween(start, ref)} day(s) before ${ref}.`,
      };
    }
    // trip / recurring / other with no end date: open-ended, never auto-past.
    if (ref < start) {
      return {
        computed_status: 'future',
        explanation: `Starts ${start}, which is after ${ref}.`,
      };
    }
    return {
      computed_status: 'active',
      explanation: `Open-ended ${fact.fact_type} since ${start}; active until explicitly cancelled or superseded.`,
    };
  }

  if (end !== null) {
    if (ref <= end) {
      return {
        computed_status: 'active',
        explanation: `Active until ${end} (inclusive); ${ref} is on or before that.`,
      };
    }
    return {
      computed_status: 'past',
      explanation: `Ended ${end}, before ${ref}.`,
    };
  }

  // Defensive: the DB CHECK constraint prevents this row from existing.
  return {
    computed_status: 'unknown',
    explanation: 'Fact has neither a start nor an end date.',
  };
}
