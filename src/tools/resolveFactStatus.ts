import { z } from 'zod';
import type { Db } from '../db.js';
import { getFactById, sweepPastStatuses } from '../db.js';
import { resolveStatus } from '../dates.js';
import type { Fact } from '../types.js';
import { CONFIDENCE_REVIEW_THRESHOLD, ISO_DATE_RE } from '../types.js';
import { defaultContext, errorResult, jsonResult, zodErrorResult, type ToolContext, type ToolResult } from './helpers.js';

export const RESOLVE_FACT_STATUS_DESCRIPTION = `Compute a fact's status (future / active / past / cancelled / superseded) as of a given day, with boundary-day arithmetic done in code.

ALWAYS call this instead of comparing dates yourself in-context — "is the trip over?", "has the deadline passed?", "are they back yet?" are exactly the questions in-context date math gets wrong. Boundary days are inclusive: a trip is still active on its end date.

Identify the fact by fact_id or by subject_contains. When subject_contains matches more than one fact, EVERY match is returned (never a silently-chosen single one) — present the options to the user if it matters which. Subject search skips superseded facts (they are corrected history); look those up by fact_id. The response is always an array, length 1 for a direct id.`;

export const resolveFactStatusShape = {
  fact_id: z.number().int().positive().optional().describe('Direct fact id'),
  subject_contains: z.string().min(1).optional().describe('Case-insensitive substring match on subject'),
  as_of_date: z.string().regex(ISO_DATE_RE).optional().describe('Reference day (default: today, local timezone)'),
};

const resolveFactStatusInput = z.object(resolveFactStatusShape);

interface StatusEntry {
  fact_id: number;
  subject: string;
  fact_type: Fact['fact_type'];
  start_date: string | null;
  end_date: string | null;
  stored_status: Fact['status'];
  computed_status: string;
  explanation: string;
  confidence: number;
  needs_review: boolean;
}

function entryFor(fact: Fact, asOf: string): StatusEntry {
  const { computed_status, explanation } = resolveStatus(fact, asOf);
  return {
    fact_id: fact.id,
    subject: fact.subject,
    fact_type: fact.fact_type,
    start_date: fact.start_date,
    end_date: fact.end_date,
    stored_status: fact.status,
    computed_status,
    explanation,
    confidence: fact.confidence,
    needs_review: fact.confidence < CONFIDENCE_REVIEW_THRESHOLD,
  };
}

export function handleResolveFactStatus(db: Db, args: unknown, ctx: ToolContext = defaultContext()): ToolResult {
  sweepPastStatuses(db, ctx.today);

  const parsed = resolveFactStatusInput.safeParse(args);
  if (!parsed.success) return zodErrorResult(parsed.error);
  const input = parsed.data;

  if (input.fact_id === undefined && input.subject_contains === undefined) {
    return errorResult('Provide fact_id or subject_contains.');
  }

  const asOf = input.as_of_date ?? ctx.today;

  let facts: Fact[];
  if (input.fact_id !== undefined) {
    const fact = getFactById(db, input.fact_id);
    if (!fact) return errorResult(`No fact with id ${input.fact_id}.`);
    facts = [fact];
  } else {
    facts = db
      .prepare("SELECT * FROM facts WHERE status != 'superseded' AND LOWER(subject) LIKE ? ORDER BY created_at DESC, id DESC")
      .all(`%${input.subject_contains!.toLowerCase()}%`) as Fact[];
  }

  return jsonResult({
    as_of: asOf,
    match_count: facts.length,
    matches: facts.map((f) => entryFor(f, asOf)),
    ...(facts.length > 1
      ? { note: 'Multiple facts matched — none was silently chosen. Disambiguate with the user or by fact_id if it matters which.' }
      : {}),
  });
}
