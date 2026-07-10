/**
 * SQLite persistence layer. Append-only by design: there is no delete path.
 * Corrections happen via supersession chains so the history of what was
 * believed (and when) is always auditable.
 */

import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type { Fact, FactStatus, FactType } from './types.js';

export type Db = Database.Database;

export const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS facts (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    subject           TEXT NOT NULL,
    fact_type         TEXT NOT NULL CHECK (fact_type IN ('trip','deadline','appointment','recurring','other')),
    start_date        TEXT CHECK (start_date IS NULL OR start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    end_date          TEXT CHECK (end_date   IS NULL OR end_date   GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    is_recurring      INTEGER NOT NULL DEFAULT 0 CHECK (is_recurring IN (0,1)),
    recurrence_rule   TEXT,
    raw_statement     TEXT NOT NULL,
    status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','past','cancelled','superseded')),
    confidence        REAL NOT NULL DEFAULT 1.0 CHECK (confidence >= 0.0 AND confidence <= 1.0),
    superseded_by     INTEGER REFERENCES facts(id),
    conflict_with     INTEGER REFERENCES facts(id),
    created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    CHECK (start_date IS NOT NULL OR end_date IS NOT NULL)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_facts_subject    ON facts(subject)`,
  `CREATE INDEX IF NOT EXISTS idx_facts_dates      ON facts(start_date, end_date)`,
  `CREATE INDEX IF NOT EXISTS idx_facts_status     ON facts(status)`,
  `CREATE INDEX IF NOT EXISTS idx_facts_superseded ON facts(superseded_by)`,
];

/** Apply the schema (idempotent — every statement is IF NOT EXISTS). */
export function applySchema(db: Db): void {
  for (const statement of SCHEMA_STATEMENTS) {
    db.prepare(statement).run();
  }
}

/**
 * Open (creating if needed) the database and apply the schema.
 *
 * `PRAGMA foreign_keys = ON` is mandatory and per-connection: SQLite does
 * NOT enforce REFERENCES constraints by default, and without it
 * superseded_by/conflict_with would accept dangling ids silently.
 */
export function initDb(dbPath: string): Db {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  if (dbPath !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }
  applySchema(db);
  return db;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export interface NewFact {
  subject: string;
  fact_type: FactType;
  start_date: string | null;
  end_date: string | null;
  is_recurring: boolean;
  recurrence_rule: string | null;
  raw_statement: string;
  confidence: number;
  conflict_with?: number | null;
}

export function insertFact(db: Db, f: NewFact): Fact {
  const now = nowIso();
  const result = db
    .prepare(
      `INSERT INTO facts
         (subject, fact_type, start_date, end_date, is_recurring, recurrence_rule,
          raw_statement, confidence, conflict_with, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      f.subject,
      f.fact_type,
      f.start_date,
      f.end_date,
      f.is_recurring ? 1 : 0,
      f.recurrence_rule,
      f.raw_statement,
      f.confidence,
      f.conflict_with ?? null,
      now,
      now,
    );
  return getFactById(db, Number(result.lastInsertRowid))!;
}

export function getFactById(db: Db, id: number): Fact | undefined {
  return db.prepare('SELECT * FROM facts WHERE id = ?').get(id) as Fact | undefined;
}

export function listActiveFacts(db: Db): Fact[] {
  return db.prepare("SELECT * FROM facts WHERE status = 'active'").all() as Fact[];
}

/** Columns update_fact may touch. Dates are deliberately absent — corrections go through supersession. */
export interface FactPatch {
  subject?: string;
  fact_type?: FactType;
  is_recurring?: boolean;
  recurrence_rule?: string | null;
  raw_statement?: string;
  confidence?: number;
  status?: FactStatus;
}

/**
 * Apply a metadata patch. updated_at is app-set here (no trigger): every
 * UPDATE in this file must remember to set it by hand — a deliberate
 * simplicity tradeoff documented in DESIGN_DECISIONS.md.
 */
export function updateFactRow(db: Db, id: number, patch: FactPatch): Fact {
  const sets: string[] = [];
  const values: unknown[] = [];
  const columns: Record<string, unknown> = {
    subject: patch.subject,
    fact_type: patch.fact_type,
    is_recurring: patch.is_recurring === undefined ? undefined : patch.is_recurring ? 1 : 0,
    recurrence_rule: patch.recurrence_rule,
    raw_statement: patch.raw_statement,
    confidence: patch.confidence,
    status: patch.status,
  };
  for (const [col, val] of Object.entries(columns)) {
    if (val !== undefined) {
      sets.push(`${col} = ?`);
      values.push(val);
    }
  }
  sets.push('updated_at = ?');
  values.push(nowIso());
  values.push(id);
  db.prepare(`UPDATE facts SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  return getFactById(db, id)!;
}

/**
 * Lazy status sweep, run at the top of every tool call in lieu of a
 * daemon/cron. Flips stale 'active' rows to 'past': anything whose end date
 * has passed, plus start-only deadlines/appointments whose due day has
 * passed. Open-ended trips/recurring/other are never auto-closed.
 */
export function sweepPastStatuses(db: Db, today: string): number {
  const result = db
    .prepare(
      `UPDATE facts
       SET status = 'past', updated_at = :now
       WHERE status = 'active'
         AND (
           (end_date IS NOT NULL AND end_date < :today)
           OR (end_date IS NULL AND start_date IS NOT NULL AND start_date < :today
               AND fact_type IN ('deadline','appointment'))
         )`,
    )
    .run({ now: nowIso(), today });
  return result.changes;
}

/**
 * Atomically insert the replacement fact and close the old one
 * (status='superseded', superseded_by=new id). Callers must have already
 * verified the old fact exists and is not itself superseded.
 */
export function supersedeFactTx(db: Db, oldId: number, newData: NewFact): { newFact: Fact; oldFact: Fact } {
  const tx = db.transaction(() => {
    const newFact = insertFact(db, newData);
    db.prepare("UPDATE facts SET status = 'superseded', superseded_by = ?, updated_at = ? WHERE id = ?").run(
      newFact.id,
      nowIso(),
      oldId,
    );
    return newFact;
  });
  const newFact = tx();
  return { newFact, oldFact: getFactById(db, oldId)! };
}

/** Follow the superseded_by chain from a fact to its current head. */
export function chainHead(db: Db, fact: Fact): Fact {
  let current = fact;
  const seen = new Set<number>([current.id]);
  while (current.superseded_by !== null) {
    const next = getFactById(db, current.superseded_by);
    if (!next || seen.has(next.id)) break;
    seen.add(next.id);
    current = next;
  }
  return current;
}
