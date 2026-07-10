import { z } from 'zod';
import type { Db } from '../db.js';
import { chainHead, getFactById, supersedeFactTx, sweepPastStatuses } from '../db.js';
import { parseFlexibleDate } from '../dates.js';
import { FACT_TYPES } from '../types.js';
import { defaultContext, errorResult, factView, jsonResult, zodErrorResult, type ToolContext, type ToolResult } from './helpers.js';

export const SUPERSEDE_FACT_DESCRIPTION = `Replace a fact with a corrected version, keeping the old one as auditable superseded history.

This is the ONLY way to correct a fact's dates — for corrections like "actually I'm back on the 10th, not the 9th", call this instead of recording a duplicate or trying to overwrite dates. Fields you omit are inherited from the old fact, so a date-only correction needs just old_fact_id, the new date(s), and the raw_statement of the correction.

Only the current head of a supersession chain can be superseded; attempting to supersede an already-superseded fact returns an error naming the current head.`;

export const supersedeFactShape = {
  old_fact_id: z.number().int().positive().describe('The fact being corrected'),
  raw_statement: z.string().min(1).describe("The user's correction, verbatim"),
  subject: z.string().min(1).optional().describe('Inherited from the old fact if omitted'),
  fact_type: z.enum(FACT_TYPES).optional().describe('Inherited if omitted'),
  start_date: z.string().min(1).optional().describe('ISO YYYY-MM-DD; inherited if omitted'),
  end_date: z.string().min(1).optional().describe('ISO YYYY-MM-DD; inherited if omitted'),
  is_recurring: z.boolean().optional().describe('Inherited if omitted'),
  recurrence_rule: z.string().nullable().optional().describe('Inherited if omitted; pass null to clear'),
  confidence: z.number().min(0).max(1).optional().describe('Inherited if omitted'),
};

const supersedeFactInput = z.object(supersedeFactShape);

export function handleSupersedeFact(db: Db, args: unknown, ctx: ToolContext = defaultContext()): ToolResult {
  sweepPastStatuses(db, ctx.today);

  const parsed = supersedeFactInput.safeParse(args);
  if (!parsed.success) return zodErrorResult(parsed.error);
  const input = parsed.data;

  const oldFact = getFactById(db, input.old_fact_id);
  if (!oldFact) return errorResult(`No fact with id ${input.old_fact_id}.`);
  if (oldFact.status === 'superseded') {
    const head = chainHead(db, oldFact);
    return errorResult(
      `Fact ${oldFact.id} has already been superseded. The current head of this chain is id ${head.id} ("${head.subject}", ${head.start_date ?? '?'}..${head.end_date ?? 'open'}) — supersede that instead.`,
    );
  }

  let startDate = oldFact.start_date;
  let endDate = oldFact.end_date;
  if (input.start_date !== undefined) {
    const normalized = parseFlexibleDate(input.start_date, ctx.today);
    if (normalized === null) return errorResult(`Could not parse start_date "${input.start_date}" as a calendar date. Use ISO YYYY-MM-DD.`);
    startDate = normalized;
  }
  if (input.end_date !== undefined) {
    const normalized = parseFlexibleDate(input.end_date, ctx.today);
    if (normalized === null) return errorResult(`Could not parse end_date "${input.end_date}" as a calendar date. Use ISO YYYY-MM-DD.`);
    endDate = normalized;
  }
  if (startDate !== null && endDate !== null && startDate > endDate) {
    return errorResult(`start_date ${startDate} is after end_date ${endDate}.`);
  }

  const { newFact, oldFact: closed } = supersedeFactTx(db, oldFact.id, {
    subject: input.subject ?? oldFact.subject,
    fact_type: input.fact_type ?? oldFact.fact_type,
    start_date: startDate,
    end_date: endDate,
    is_recurring: input.is_recurring ?? oldFact.is_recurring === 1,
    recurrence_rule: input.recurrence_rule === undefined ? oldFact.recurrence_rule : input.recurrence_rule,
    raw_statement: input.raw_statement,
    confidence: input.confidence ?? oldFact.confidence,
  });

  return jsonResult({
    fact: factView(newFact, ctx.today),
    superseded: { fact_id: closed.id, status: closed.status, superseded_by: closed.superseded_by },
  });
}
