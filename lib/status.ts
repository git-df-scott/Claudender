/**
 * Boundary-day logic, ported verbatim from the Claudender server's
 * src/dates.ts (the pure resolveStatus + arithmetic). Kept identical on
 * purpose: the interactive demo on this site runs the SAME code the MCP
 * server runs, so it cannot be wrong about a boundary day.
 */

export type FactType = 'trip' | 'deadline' | 'appointment' | 'recurring' | 'other';
export type ComputedStatus = 'future' | 'active' | 'past' | 'cancelled' | 'superseded' | 'unknown';

const MS_PER_DAY = 86_400_000;

function utcMidnight(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((utcMidnight(b) - utcMidnight(a)) / MS_PER_DAY);
}

export function addDays(iso: string, n: number): string {
  return new Date(utcMidnight(iso) + n * MS_PER_DAY).toISOString().slice(0, 10);
}

export interface FactLike {
  fact_type: FactType;
  start_date: string | null;
  end_date: string | null;
  status?: 'active' | 'past' | 'cancelled' | 'superseded';
}

export interface StatusResult {
  computed_status: ComputedStatus;
  explanation: string;
}

function isPointInTime(factType: FactType): boolean {
  return factType === 'deadline' || factType === 'appointment';
}

export function resolveStatus(fact: FactLike, referenceDate: string): StatusResult {
  if (fact.status === 'cancelled' || fact.status === 'superseded') {
    return { computed_status: fact.status, explanation: `Fact is ${fact.status}; dates are not evaluated.` };
  }

  const { start_date: start, end_date: end } = fact;
  const ref = referenceDate;

  if (start !== null && end !== null) {
    if (ref < start) {
      return { computed_status: 'future', explanation: `Starts ${start}, which is ${daysBetween(ref, start)} day(s) after ${ref}.` };
    }
    if (ref > end) {
      return { computed_status: 'past', explanation: `Ended ${end}, which is ${daysBetween(end, ref)} day(s) before ${ref}.` };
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
        return { computed_status: 'future', explanation: `${fact.fact_type} is due ${start}, ${daysBetween(ref, start)} day(s) after ${ref}.` };
      }
      if (ref === start) {
        return { computed_status: 'active', explanation: `${fact.fact_type} is due today (${start}).` };
      }
      return { computed_status: 'past', explanation: `${fact.fact_type} was due ${start}, ${daysBetween(start, ref)} day(s) before ${ref}.` };
    }
    if (ref < start) {
      return { computed_status: 'future', explanation: `Starts ${start}, which is after ${ref}.` };
    }
    return {
      computed_status: 'active',
      explanation: `Open-ended ${fact.fact_type} since ${start}; active until explicitly cancelled or superseded.`,
    };
  }

  if (end !== null) {
    if (ref <= end) {
      return { computed_status: 'active', explanation: `Active until ${end} (inclusive); ${ref} is on or before that.` };
    }
    return { computed_status: 'past', explanation: `Ended ${end}, before ${ref}.` };
  }

  return { computed_status: 'unknown', explanation: 'Fact has neither a start nor an end date.' };
}
