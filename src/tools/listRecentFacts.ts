import { z } from 'zod';
import type { Db } from '../db.js';
import { sweepPastStatuses } from '../db.js';
import type { Fact } from '../types.js';
import { FACT_TYPES } from '../types.js';
import { defaultContext, factView, jsonResult, zodErrorResult, type ToolContext, type ToolResult } from './helpers.js';

export const LIST_RECENT_FACTS_DESCRIPTION = `List recently created or updated facts, including superseded history — a debugging/inspection view of the raw store.

For normal conversational lookups ("is the user still away?", "what's due soon?") prefer query_facts, which filters by subject, date window, and computed status.`;

export const listRecentFactsShape = {
  limit: z.number().int().positive().max(200).optional().describe('Default 20'),
  order_by: z.enum(['created_at', 'updated_at']).optional().describe('Default created_at'),
  include_superseded: z.boolean().optional().describe('Default true — this is the audit view'),
  fact_type: z.enum(FACT_TYPES).optional(),
};

const listRecentFactsInput = z.object(listRecentFactsShape);

export function handleListRecentFacts(db: Db, args: unknown, ctx: ToolContext = defaultContext()): ToolResult {
  sweepPastStatuses(db, ctx.today);

  const parsed = listRecentFactsInput.safeParse(args);
  if (!parsed.success) return zodErrorResult(parsed.error);
  const input = parsed.data;

  const limit = input.limit ?? 20;
  const orderBy = input.order_by ?? 'created_at';
  const includeSuperseded = input.include_superseded ?? true;

  const where: string[] = [];
  const params: Record<string, unknown> = {};
  if (!includeSuperseded) {
    where.push("status != 'superseded'");
  }
  if (input.fact_type !== undefined) {
    where.push('fact_type = :fact_type');
    params.fact_type = input.fact_type;
  }

  // orderBy is constrained by the zod enum — never raw user input.
  const sql = `SELECT * FROM facts${where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY ${orderBy} DESC, id DESC LIMIT :limit`;
  const rows = db.prepare(sql).all({ ...params, limit }) as Fact[];

  return jsonResult({
    order_by: orderBy,
    count: rows.length,
    facts: rows.map((f) => factView(f, ctx.today)),
  });
}
