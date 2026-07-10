/**
 * Shared plumbing for tool handlers.
 *
 * Handlers take the db (and a ToolContext) as explicit parameters so every
 * one is unit-testable against an in-memory SQLite db with no MCP transport.
 * ToolContext carries "today" so tests inject a fixed date instead of
 * mocking clocks.
 */

import type { ZodError } from 'zod';
import { resolveTimezone } from '../config.js';
import { getToday, resolveStatus } from '../dates.js';
import type { Fact } from '../types.js';
import { CONFIDENCE_REVIEW_THRESHOLD } from '../types.js';

export interface ToolContext {
  today: string;
}

export function defaultContext(): ToolContext {
  return { today: getToday(resolveTimezone()) };
}

export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
  [key: string]: unknown;
}

export function jsonResult(payload: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
}

export function errorResult(message: string): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify({ error: message }, null, 2) }],
    isError: true,
  };
}

export function zodErrorResult(error: ZodError): ToolResult {
  const details = error.issues
    .map((issue) => {
      const where = issue.path.length > 0 ? issue.path.join('.') : '(input)';
      return `${where}: ${issue.message}`;
    })
    .join('; ');
  return errorResult(`Invalid input — ${details}`);
}

/** A fact as returned to Claude: row fields plus request-scoped computed status and review flag. */
export interface FactView {
  fact_id: number;
  subject: string;
  fact_type: Fact['fact_type'];
  start_date: string | null;
  end_date: string | null;
  is_recurring: boolean;
  recurrence_rule: string | null;
  raw_statement: string;
  status: Fact['status'];
  computed_status: string;
  status_explanation: string;
  confidence: number;
  needs_review: boolean;
  superseded_by: number | null;
  conflict_with: number | null;
  created_at: string;
  updated_at: string;
}

export function factView(fact: Fact, referenceDate: string): FactView {
  const { computed_status, explanation } = resolveStatus(fact, referenceDate);
  return {
    fact_id: fact.id,
    subject: fact.subject,
    fact_type: fact.fact_type,
    start_date: fact.start_date,
    end_date: fact.end_date,
    is_recurring: fact.is_recurring === 1,
    recurrence_rule: fact.recurrence_rule,
    raw_statement: fact.raw_statement,
    status: fact.status,
    computed_status,
    status_explanation: explanation,
    confidence: fact.confidence,
    needs_review: fact.confidence < CONFIDENCE_REVIEW_THRESHOLD,
    superseded_by: fact.superseded_by,
    conflict_with: fact.conflict_with,
    created_at: fact.created_at,
    updated_at: fact.updated_at,
  };
}

/** Parse a handler's JSON text payload back out of a ToolResult (test convenience, also used by the smoke script). */
export function payloadOf(result: ToolResult): unknown {
  return JSON.parse(result.content[0]!.text);
}
