import { z } from 'zod';
import type { Db } from '../db.js';
import { sweepPastStatuses } from '../db.js';
import { isUpcoming, resolveStatus } from '../dates.js';
import type { Fact } from '../types.js';
import { CONFIDENCE_REVIEW_THRESHOLD, FACT_STATUSES, FACT_TYPES, ISO_DATE_RE } from '../types.js';
import { defaultContext, factView, jsonResult, zodErrorResult, type ToolContext, type ToolResult } from './helpers.js';

export const QUERY_FACTS_DESCRIPTION = `Query the persistent date-bound fact store.

Look facts up here BEFORE answering any schedule or date question, or before restating a date-bound fact from memory — summarized chat memory drifts on dates; this store does not. Examples: "is the user still in Japan?", "what deadlines are coming up?", "when is the dentist appointment?".

mode='active_now' returns facts whose date range covers as_of_date (default: today). mode='upcoming' returns facts starting within the next upcoming_days days (strictly after as_of_date). Superseded facts are hidden unless you explicitly filter status='superseded'. Use needs_review_only to surface low-confidence facts that were inferred rather than stated, and has_conflict to surface facts flagged as date-conflicting at record time.`;

export const queryFactsShape = {
  subject_contains: z.string().optional().describe('Case-insensitive substring match on subject'),
  fact_type: z.enum(FACT_TYPES).optional(),
  status: z.enum(FACT_STATUSES).optional().describe('Filter by stored status. Omit to see everything except superseded facts.'),
  date_from: z.string().regex(ISO_DATE_RE).optional().describe('Only facts whose date range overlaps on/after this ISO date'),
  date_to: z.string().regex(ISO_DATE_RE).optional().describe('Only facts whose date range overlaps on/before this ISO date'),
  mode: z.enum(['all', 'active_now', 'upcoming']).optional().describe('Default all'),
  upcoming_days: z.number().int().positive().max(3650).optional().describe('Window for mode=upcoming (default 30)'),
  as_of_date: z.string().regex(ISO_DATE_RE).optional().describe('Reference day for active_now/upcoming and computed_status (default: today, local timezone)'),
  max_confidence: z.number().min(0).max(1).optional().describe('Only facts at/below this confidence'),
  needs_review_only: z.boolean().optional().describe(`Only facts below the ${CONFIDENCE_REVIEW_THRESHOLD} review threshold`),
  has_conflict: z.boolean().optional().describe('true: only facts flagged with a date conflict; false: only unflagged facts'),
  limit: z.number().int().positive().max(200).optional().describe('Default 50, max 200'),
};

const queryFactsInput = z.object(queryFactsShape);

export function handleQueryFacts(db: Db, args: unknown, ctx: ToolContext = defaultContext()): ToolResult {
  sweepPastStatuses(db, ctx.today);

  const parsed = queryFactsInput.safeParse(args);
  if (!parsed.success) return zodErrorResult(parsed.error);
  const q = parsed.data;

  const asOf = q.as_of_date ?? ctx.today;
  const mode = q.mode ?? 'all';
  const limit = q.limit ?? 50;
  const upcomingDays = q.upcoming_days ?? 30;

  const where: string[] = [];
  const params: Record<string, unknown> = {};

  if (q.status !== undefined) {
    where.push('status = :status');
    params.status = q.status;
  } else {
    // Default view: chain heads only. Superseded rows are history, reachable
    // by asking for them explicitly.
    where.push("status != 'superseded'");
  }
  if (q.subject_contains !== undefined) {
    where.push('LOWER(subject) LIKE :subject');
    params.subject = `%${q.subject_contains.toLowerCase()}%`;
  }
  if (q.fact_type !== undefined) {
    where.push('fact_type = :fact_type');
    params.fact_type = q.fact_type;
  }
  if (q.date_from !== undefined) {
    where.push('(end_date IS NULL OR end_date >= :date_from)');
    params.date_from = q.date_from;
  }
  if (q.date_to !== undefined) {
    where.push('(start_date IS NULL OR start_date <= :date_to)');
    params.date_to = q.date_to;
  }
  if (q.max_confidence !== undefined) {
    where.push('confidence <= :max_confidence');
    params.max_confidence = q.max_confidence;
  }
  if (q.needs_review_only === true) {
    where.push('confidence < :review_threshold');
    params.review_threshold = CONFIDENCE_REVIEW_THRESHOLD;
  }
  if (q.has_conflict !== undefined) {
    where.push(q.has_conflict ? 'conflict_with IS NOT NULL' : 'conflict_with IS NULL');
  }

  const sql = `SELECT * FROM facts${where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id DESC`;
  let rows = db.prepare(sql).all(params) as Fact[];

  // Computed-status modes filter in JS against the (possibly overridden)
  // reference day — persisted status alone can't answer "active as of X".
  if (mode === 'active_now') {
    rows = rows.filter((f) => resolveStatus(f, asOf).computed_status === 'active');
  } else if (mode === 'upcoming') {
    rows = rows.filter((f) => f.status === 'active' && isUpcoming(f.start_date, asOf, upcomingDays));
  }

  const limited = rows.slice(0, limit);
  return jsonResult({
    as_of: asOf,
    mode,
    count: limited.length,
    total_matching: rows.length,
    facts: limited.map((f) => factView(f, asOf)),
  });
}
