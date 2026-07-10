# Design Decisions

The reasoning behind Claudender's shape, including tradeoffs accepted knowingly and near-misses caught before v0. Numbered for reference.

## 1. Confidence field + review-flag threshold

Facts are auto-extracted from conversation, not explicitly confirmed, so `record_fact` takes an optional `confidence` (0–1, default 1.0). Low-confidence facts are **flagged for review**, not just silently stored: any response returning a fact with confidence below 0.6 includes `needs_review: true`, and `query_facts` has `needs_review_only` / `max_confidence` filters to surface "things I guessed at" on demand. The value is a coarse, Claude-populated signal — not a calibrated probability — which is why the tool description carries an explicit rubric (1.0 = explicitly stated; 0.7–0.9 = inferred; <0.6 = speculative). Without the rubric, every session would invent its own scale.

## 2. "Today" is local-system time, not UTC

`getToday()` resolves the process's IANA timezone (`CLAUDENDER_TIMEZONE` override, else system default). Boundary-day math — "is the trip over today?" — is a local-calendar concept; a UTC "today" is wrong for hours a day for most of the world. Known risk: a remotely-hosted server's system TZ may not match the user's location. Mitigated by the env override and by `as_of_date` on every date tool.

## 3. Fact-type-aware single-bound facts

Not explicit in the original spec; a necessary inferred rule. A start-only `deadline`/`appointment` is a point-in-time due day: active on it, past after. A start-only `trip`/`recurring`/`other` is open-ended: active from its start, **never auto-past** — it must be explicitly cancelled or superseded to close. Auto-expiring an open-ended fact would silently drop exactly the information the tool exists to keep.

## 4. Lazy sweep, no daemon

Persisted `status='past'` is kept fresh by a single cheap UPDATE run at the top of every tool call, not by cron. Distinct from the request-scoped `computed_status`, which honors `as_of_date` overrides; persisted status is a coarse index-friendly filter, computed status is the truth for a given reference day.

## 5. `recurrence_rule` is free text

No iCal RRULE engine, no occurrence expansion. Claude reads "every second Tuesday" fine, and v0 has no feature that needs machine-expanded occurrences. Deliberate under-engineering.

## 6. chrono-node is a defensive fallback only

Claude is instructed to resolve relative dates to ISO before calling. `parseFlexibleDate` fast-paths ISO input and only falls back to chrono for the rare non-ISO string that slips through (`"July 15 2026"`); unparseable input is an error, not a guess. Filter/query dates (`as_of_date`, `date_from/to`) are strict-ISO at the schema level — the fallback exists only where user phrasing can leak in (record/supersede).

## 7. Append-only, no delete; no migrations for v0

Corrections are supersession chains (`superseded_by` links), so what was believed and when is always auditable. There is no delete path. Schema management is `CREATE TABLE IF NOT EXISTS` only — a known gap, acceptable because the schema isn't expected to change before 1.0; a real migration story is a prerequisite for any post-1.0 schema change.

## 8. stdio-only, single trust boundary

No network surface, no auth: the server speaks stdio to a local client, and the SQLite file inherits filesystem permissions. Anything more would be security theater for a local single-user tool.

## 9. `node:test` over vitest

Explicit user preference for minimal dependencies. Node's built-in runner plus `tsx` covers everything this project needs; the npm test script uses Node's own glob expansion (`node --import tsx --test "test/**/*.test.ts"`) so it works on Windows shells that don't glob.

## 10. The stdio gotcha: all logging on stderr

stdout is the JSON-RPC channel; one stray `console.log` corrupts the protocol stream. Every log line in this codebase goes through `console.error`, the entrypoint carries a warning comment, and the smoke test (`scripts/smoke.mjs`) asserts stdout carried only valid JSON-RPC frames.

## 11. Rule-based dedup/conflict detection, failing open

Without this, recording "Japan trip ends July 9th" and later "Japan trip ends July 12th" as two `record_fact` calls would create two active, contradictory facts — exactly the failure mode Claudender exists to prevent. Matching is deterministic: normalization (lowercase, stopwords, punctuation) plus the better of a Levenshtein ratio and a shared-token containment ratio (the token signal catches "japan trip 2026" vs "Japan trip", which edit distance under-scores). `SUBJECT_SIMILARITY_THRESHOLD = 0.7` is a named constant because it is untested against real phrasing variance and will need retuning. Conflicts **fail open**: the write always lands, the row gets `conflict_with`, and the response flags it — silent data loss is worse than a surfaced conflict. Duplicate-looking restatements get `possible_duplicate_of`, never an auto-supersede.

## 12. `PRAGMA foreign_keys = ON` — a near-miss

SQLite does not enforce `REFERENCES` by default; without this per-connection pragma, `superseded_by`/`conflict_with` would accept dangling ids silently. Caught in review before v0 shipped — a project about not silently losing track of facts almost shipped with its own referential integrity silently unenforced. `initDb()` sets it before DDL, and a test proves enforcement is live by inserting a dangling reference and expecting a throw.

## 13. Ambiguous multi-candidate matches are surfaced, not resolved

When a new fact scores ≥ threshold against several active facts and the runners-up are within `SUBJECT_SIMILARITY_EPSILON` (0.05) of the top score, the response lists **all** plausible candidates with per-candidate classification instead of silently picking the highest. ("Japan trip", "trip to Kyoto", "Tokyo/Kobe trip" all active — don't assume which one "Japan trip ends the 12th" corrects.) The insert still proceeds; only the top candidate's overlap sets `conflict_with`.

## 14. App-set `updated_at`, not a trigger

A deliberate simplicity tradeoff (triggers are harder to test and reason about), but an ongoing maintenance cost worth naming: **every future UPDATE statement in `db.ts` must remember to set `updated_at` by hand.** That's the kind of invariant that silently rots as tools are added — documented here rather than silently accepted.

## 15. zod v4 (no fallback needed)

The MCP SDK 1.29 peer range allows `^3.25 || ^4.0`. The plan carried a fallback to zod 3.25 in case `registerTool`'s shape types fought v4; in practice zod 4.4.x typechecked cleanly against SDK 1.29.0, so v4 shipped.

## 16. `update_fact` date-blocking is schema omission, and the SDK strips — discovered in smoke testing

Dates are excluded from `update_fact`'s registered schema entirely, so clients never see them as options. The handler additionally strict-parses (rejecting unknown keys) for direct/library callers. End-to-end testing revealed the MCP SDK **strips** unknown keys before the handler runs rather than erroring — so a smuggled `end_date` over the wire arrives as an empty patch. The "nothing to update" error therefore explicitly mentions that dates may have been stripped and points at `supersede_fact`, keeping the failure honest instead of confusing.
