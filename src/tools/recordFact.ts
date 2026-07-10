import { z } from 'zod';
import type { Db } from '../db.js';
import { insertFact, listActiveFacts, sweepPastStatuses } from '../db.js';
import { parseFlexibleDate } from '../dates.js';
import { plausibleCandidates, rankCandidates } from '../matching.js';
import type { Fact } from '../types.js';
import { FACT_TYPES } from '../types.js';
import { defaultContext, errorResult, factView, jsonResult, zodErrorResult, type ToolContext, type ToolResult } from './helpers.js';

export const RECORD_FACT_DESCRIPTION = `Record a date-bound fact (trip, deadline, appointment, or recurring commitment) in persistent memory.

Call this PROACTIVELY, without waiting for any trigger phrase, whenever the user states or implies a concrete date, date range, deadline, or recurring schedule — e.g. "I'm in Japan until the 9th", "the report is due March 31st", "I see the dentist every second Tuesday". Chat memory loses crisp dates; this store does not.

Resolve relative dates ("next Friday", "in two weeks") to ISO YYYY-MM-DD yourself before calling. If a fact about the same subject may already exist, prefer supersede_fact over recording a near-duplicate — this tool will flag likely duplicates and date conflicts in its response, and you should surface those to the user rather than resolving them silently.

When populating confidence: use 1.0 only when the user explicitly and unambiguously stated the fact as true (e.g. "I'm flying out on the 14th"). Use 0.7-0.9 for facts inferred from context but not directly stated (e.g. inferring a return date from "back in about a week"). Use below 0.6 for speculative inference the user hasn't confirmed at all — these are auto-flagged for review.`;

export const recordFactShape = {
  subject: z.string().min(1).describe('Short stable name for the fact, e.g. "Japan trip" or "Q2 report deadline"'),
  fact_type: z.enum(FACT_TYPES).describe('trip | deadline | appointment | recurring | other'),
  start_date: z
    .string()
    .min(1)
    .optional()
    .describe('ISO YYYY-MM-DD. For deadlines/appointments this is the due day. At least one of start_date/end_date is required.'),
  end_date: z.string().min(1).optional().describe('ISO YYYY-MM-DD, inclusive. Equal to start_date for single-day facts.'),
  is_recurring: z.boolean().optional().describe('True for repeating commitments (default false)'),
  recurrence_rule: z.string().optional().describe('Free-text recurrence description, e.g. "every second Tuesday"'),
  raw_statement: z.string().min(1).describe("The user's original sentence, verbatim — the audit trail for this fact"),
  confidence: z.number().min(0).max(1).optional().describe('0-1 per the calibration rubric in the tool description (default 1.0)'),
};

const recordFactInput = z.object(recordFactShape);

type Classification = 'conflict' | 'possible_duplicate' | 'none';

/**
 * Classify a new fact's date range against an existing fact's, with open
 * sides treated as unbounded. A new range matching or fully contained in the
 * existing one reads as a duplicate restatement; any other overlap is a
 * conflict; disjoint ranges (two separate "Japan trip"s) are fine.
 */
function classifyOverlap(existing: Fact, newStart: string | null, newEnd: string | null): Classification {
  const MIN = '0000-00-00';
  const MAX = '9999-12-31';
  const exS = existing.start_date ?? MIN;
  const exE = existing.end_date ?? MAX;
  const nS = newStart ?? MIN;
  const nE = newEnd ?? MAX;
  const overlaps = exS <= nE && nS <= exE;
  if (!overlaps) return 'none';
  const containedInExisting = nS >= exS && nE <= exE;
  return containedInExisting ? 'possible_duplicate' : 'conflict';
}

export function handleRecordFact(db: Db, args: unknown, ctx: ToolContext = defaultContext()): ToolResult {
  sweepPastStatuses(db, ctx.today);

  const parsed = recordFactInput.safeParse(args);
  if (!parsed.success) return zodErrorResult(parsed.error);
  const input = parsed.data;

  if (input.start_date === undefined && input.end_date === undefined) {
    return errorResult('At least one of start_date or end_date is required — Claudender stores date-bound facts only.');
  }

  let startDate: string | null = null;
  let endDate: string | null = null;
  if (input.start_date !== undefined) {
    startDate = parseFlexibleDate(input.start_date, ctx.today);
    if (startDate === null) return errorResult(`Could not parse start_date "${input.start_date}" as a calendar date. Use ISO YYYY-MM-DD.`);
  }
  if (input.end_date !== undefined) {
    endDate = parseFlexibleDate(input.end_date, ctx.today);
    if (endDate === null) return errorResult(`Could not parse end_date "${input.end_date}" as a calendar date. Use ISO YYYY-MM-DD.`);
  }
  if (startDate !== null && endDate !== null && startDate > endDate) {
    return errorResult(`start_date ${startDate} is after end_date ${endDate}.`);
  }

  // Dedup/conflict pre-insert check against all active facts. The write
  // always proceeds (fail open — silent data loss is worse than a surfaced
  // conflict); overlaps are flagged, never rejected or auto-superseded.
  const ranked = rankCandidates(input.subject, listActiveFacts(db), (f) => f.subject);
  const plausible = plausibleCandidates(ranked);
  const classified = plausible.map((c) => ({
    fact_id: c.item.id,
    subject: c.item.subject,
    similarity: Number(c.score.toFixed(3)),
    classification: classifyOverlap(c.item, startDate, endDate),
    start_date: c.item.start_date,
    end_date: c.item.end_date,
  }));
  const top = classified[0];

  const inserted = insertFact(db, {
    subject: input.subject,
    fact_type: input.fact_type,
    start_date: startDate,
    end_date: endDate,
    is_recurring: input.is_recurring ?? false,
    recurrence_rule: input.recurrence_rule ?? null,
    raw_statement: input.raw_statement,
    confidence: input.confidence ?? 1.0,
    conflict_with: top && top.classification === 'conflict' ? top.fact_id : null,
  });

  const payload: Record<string, unknown> = {
    fact: factView(inserted, ctx.today),
  };
  if (top) {
    if (top.classification === 'conflict') {
      payload.conflict = true;
      payload.conflict_with = top.fact_id;
    }
    if (top.classification === 'possible_duplicate') {
      payload.possible_duplicate_of = top.fact_id;
    }
    payload.similar_existing_facts = classified;
    if (classified.length > 1) {
      payload.ambiguous_match = true;
      payload.guidance =
        'Multiple existing active facts plausibly match this subject — do not silently assume which one this relates to. Surface the ambiguity to the user, and use supersede_fact if this is a correction to one of them.';
    } else if (top.classification === 'conflict') {
      payload.guidance =
        'This fact overlaps in dates with an existing active fact on the same subject. Both were kept; surface the conflict to the user and use supersede_fact if one corrects the other.';
    } else if (top.classification === 'possible_duplicate') {
      payload.guidance =
        'This looks like a restatement of an existing fact. If it is a correction, call supersede_fact on the existing fact instead of keeping both.';
    }
  }
  return jsonResult(payload);
}
