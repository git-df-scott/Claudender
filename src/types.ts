/**
 * Core domain types for Claudender.
 *
 * A "fact" is a single date-bound statement (trip, deadline, appointment,
 * recurring commitment) persisted in SQLite. Facts are append-only:
 * corrections happen via supersession chains, never in-place date edits.
 */

export const FACT_TYPES = ['trip', 'deadline', 'appointment', 'recurring', 'other'] as const;
export type FactType = (typeof FACT_TYPES)[number];

export const FACT_STATUSES = ['active', 'past', 'cancelled', 'superseded'] as const;
export type FactStatus = (typeof FACT_STATUSES)[number];

/**
 * Request-scoped status computed from dates relative to a reference day.
 * Distinct from the persisted `status` column: `future` and `unknown` are
 * never stored, and `computed_status` honors `as_of_date` overrides.
 */
export type ComputedStatus = 'future' | 'active' | 'past' | 'cancelled' | 'superseded' | 'unknown';

/** Matches zero-padded ISO calendar dates (YYYY-MM-DD). */
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Facts with confidence below this are auto-flagged `needs_review: true` in
 * every tool response that returns them.
 */
export const CONFIDENCE_REVIEW_THRESHOLD = 0.6;

/** Row shape of the `facts` table. SQLite stores booleans as 0/1. */
export interface Fact {
  id: number;
  subject: string;
  fact_type: FactType;
  start_date: string | null;
  end_date: string | null;
  is_recurring: 0 | 1;
  recurrence_rule: string | null;
  raw_statement: string;
  status: FactStatus;
  confidence: number;
  superseded_by: number | null;
  conflict_with: number | null;
  created_at: string;
  updated_at: string;
}
