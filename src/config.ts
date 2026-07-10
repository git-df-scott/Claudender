/**
 * Environment resolution for the stdio entrypoint.
 *
 * Split out of index.ts so this logic is unit-testable without spawning the
 * server process. Both functions take an env object parameter (defaulting to
 * process.env) so tests never mutate global state.
 */

import os from 'node:os';
import path from 'node:path';

const DEFAULT_DB_DIR = '.claudender';
const DEFAULT_DB_FILE = 'claudender.db';

/** Expand a leading `~` to the user's home directory (cross-platform). */
export function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

/**
 * Resolve the SQLite database path: CLAUDENDER_DB_PATH if set (with `~`
 * expansion), else ~/.claudender/claudender.db.
 */
export function resolveDbPath(env: Record<string, string | undefined> = process.env): string {
  const raw = env.CLAUDENDER_DB_PATH;
  if (raw && raw.trim().length > 0) {
    return expandHome(raw.trim());
  }
  return path.join(os.homedir(), DEFAULT_DB_DIR, DEFAULT_DB_FILE);
}

/**
 * Resolve the IANA timezone used for "today": CLAUDENDER_TIMEZONE if set,
 * else the process's system timezone. "Today" is a local-calendar concept —
 * boundary-day math ("is the trip over?") must not silently use UTC.
 */
export function resolveTimezone(env: Record<string, string | undefined> = process.env): string {
  const tz = env.CLAUDENDER_TIMEZONE;
  if (tz && tz.trim().length > 0) {
    return tz.trim();
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
