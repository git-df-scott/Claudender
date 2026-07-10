import { z } from 'zod';
import type { Db } from '../db.js';
import { chainHead, getFactById, sweepPastStatuses, updateFactRow } from '../db.js';
import { FACT_TYPES } from '../types.js';
import { defaultContext, errorResult, factView, jsonResult, zodErrorResult, type ToolContext, type ToolResult } from './helpers.js';

export const UPDATE_FACT_DESCRIPTION = `Edit a fact's non-date metadata: subject, fact_type, recurrence, raw_statement, confidence, or status (active/cancelled only).

start_date and end_date are DELIBERATELY not accepted here. Date corrections ("actually I'm back on the 10th, not the 9th") must go through supersede_fact, which preserves the old fact as an auditable superseded record instead of silently rewriting history. Use status='cancelled' when the user says the event is off entirely.`;

// Dates are intentionally absent from this shape — the whole point of this
// tool's contract. The handler additionally strict-parses so a raw call that
// smuggles start_date/end_date is rejected, not silently stripped.
export const updateFactShape = {
  fact_id: z.number().int().positive(),
  subject: z.string().min(1).optional(),
  fact_type: z.enum(FACT_TYPES).optional(),
  is_recurring: z.boolean().optional(),
  recurrence_rule: z.string().nullable().optional().describe('Pass null to clear'),
  raw_statement: z.string().min(1).optional(),
  confidence: z.number().min(0).max(1).optional(),
  status: z.enum(['active', 'cancelled']).optional().describe('past/superseded are managed automatically and cannot be set by hand'),
};

const updateFactInput = z.strictObject(updateFactShape);

export function handleUpdateFact(db: Db, args: unknown, ctx: ToolContext = defaultContext()): ToolResult {
  sweepPastStatuses(db, ctx.today);

  const parsed = updateFactInput.safeParse(args);
  if (!parsed.success) {
    const smuggledDate = parsed.error.issues.some(
      (i) => i.code === 'unrecognized_keys' && (i as { keys?: string[] }).keys?.some((k) => k === 'start_date' || k === 'end_date'),
    );
    if (smuggledDate) {
      return errorResult('start_date/end_date cannot be edited in place. Use supersede_fact to correct dates — it keeps the old fact as an auditable record.');
    }
    return zodErrorResult(parsed.error);
  }
  const input = parsed.data;

  const { fact_id, ...patch } = input;
  if (Object.values(patch).every((v) => v === undefined)) {
    // Reached both when the caller sent nothing AND when the MCP SDK
    // stripped unknown keys (e.g. a smuggled start_date/end_date) before the
    // handler ran — so name both causes.
    return errorResult(
      'Nothing to update — provide at least one editable field besides fact_id. If you were trying to change start_date/end_date: dates cannot be edited in place; use supersede_fact instead.',
    );
  }

  const fact = getFactById(db, fact_id);
  if (!fact) return errorResult(`No fact with id ${fact_id}.`);
  if (fact.status === 'superseded') {
    const head = chainHead(db, fact);
    return errorResult(
      `Fact ${fact_id} is superseded history and cannot be edited. The current version of this fact is id ${head.id} ("${head.subject}").`,
    );
  }

  const updated = updateFactRow(db, fact_id, patch);
  return jsonResult({ fact: factView(updated, ctx.today) });
}
