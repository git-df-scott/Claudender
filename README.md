# Claudender

An MCP server that gives Claude a small, structured, persistent memory for **date-bound facts** — trips, deadlines, appointments, recurring commitments — with boundary-day arithmetic computed in code, not guessed in context.

## Why

Claude's chat-summary memory doesn't track dates precisely. A real failure case: Claude assumed a trip had ended before it actually had, because the summarized memory lost the crisp start/end dates that make date math possible. Claudender fixes exactly that and nothing more. It is intentionally narrow: not a notes app, not a knowledge base — a single SQLite file of facts with dates, queried through six precise tools whose descriptions push Claude to use them proactively (record on any date-bound statement, query before answering any schedule question).

## Tools

| Tool | Purpose |
|---|---|
| `record_fact` | Store a date-bound fact. Runs dedup/conflict detection against existing active facts and flags — never silently resolves — overlaps and likely duplicates. |
| `query_facts` | Filtered lookup: subject substring, type, status, date-range overlap, `active_now` / `upcoming` modes, confidence and conflict filters. |
| `resolve_fact_status` | Compute future/active/past for a fact as of a given day, boundary days inclusive, with a human-readable explanation. Multi-match subject searches return **every** match. |
| `update_fact` | Edit non-date metadata (subject, type, confidence, cancel). Dates are deliberately not editable here. |
| `supersede_fact` | The only way to correct dates: inserts the corrected fact and links the old one as auditable superseded history. |
| `list_recent_facts` | Debug/audit view of the raw store, superseded rows included. |

## Install

Requires Node >= 20.

```sh
git clone https://github.com/git-df-scott/claudender.git
cd claudender
npm install
npm run build
```

### Claude Desktop

Add to `claude_desktop_config.json` (Settings → Developer → Edit Config):

```json
{
  "mcpServers": {
    "claudender": {
      "command": "node",
      "args": ["C:/path/to/claudender/dist/index.js"]
    }
  }
}
```

### Claude Code

```sh
claude mcp add claudender -- node C:/path/to/claudender/dist/index.js
```

### Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `CLAUDENDER_DB_PATH` | `~/.claudender/claudender.db` | SQLite file location (`~` is expanded; parent directory is created). |
| `CLAUDENDER_TIMEZONE` | system timezone | IANA zone used to compute "today". Set this if the server runs somewhere whose clock zone isn't yours. |

## How status is computed

Dates are inclusive ISO calendar days (`YYYY-MM-DD`). Stored `cancelled`/`superseded` always wins. Otherwise:

| start | end | rule |
|---|---|---|
| both | both | before start → `future`; start ≤ day ≤ end → `active` (covers single-day facts — a same-day appointment is active on exactly that day); after end → `past` |
| set | — | `deadline`/`appointment`: active on the due day, past after. `trip`/`recurring`/`other`: open-ended, active from start, never auto-closed |
| — | set | active through the end date, past after |

"Upcoming in N days" means starting strictly after the reference day and at most N days out — a fact starting *today* is active-now, not upcoming.

There is no daemon: stale `active` rows are swept to `past` lazily at the top of every tool call. Every date tool also takes `as_of_date`, so "would this have been active last Tuesday?" is answerable regardless of the real clock.

## Worked examples

**1. Recording a trip** — user says *"I'm in Japan from July 1st to the 9th"*:

```json
record_fact {
  "subject": "Japan trip", "fact_type": "trip",
  "start_date": "2026-07-01", "end_date": "2026-07-09",
  "raw_statement": "I'm in Japan from July 1st to the 9th"
}
```

**2. Correcting it** — later: *"actually I'm back on the 12th"*. Never re-record; supersede:

```json
supersede_fact {
  "old_fact_id": 1, "end_date": "2026-07-12",
  "raw_statement": "actually I'm back on the 12th"
}
```

The original fact survives as superseded history; queries return only the corrected head.

**3. "Is Duncan back yet?"** (on July 10th):

```json
resolve_fact_status { "subject_contains": "japan" }
```

→ `computed_status: "active"` with the explanation that July 10 is within July 1–12 — instead of an in-context guess that the trip "probably ended".

## Confidence and review flags

Facts are auto-extracted from conversation, not confirmed forms, so `record_fact` takes a `confidence` (0–1, default 1.0) with a calibration rubric in the tool description: 1.0 = explicitly stated, 0.7–0.9 = inferred from context, below 0.6 = speculative. Anything under 0.6 is returned with `needs_review: true` everywhere it appears, and `query_facts { "needs_review_only": true }` surfaces "things I guessed at" on demand. Similarly, `{ "has_conflict": true }` surfaces facts that overlapped an existing fact at record time.

## Development

```sh
npm run typecheck   # tsc --noEmit over src + test
npm test            # node:test suites via tsx
npm run build       # compile to dist/
node scripts/smoke.mjs  # end-to-end JSON-RPC smoke test against dist/
```

## Troubleshooting

- **Client shows "server disconnected" / parse errors** — something wrote to stdout. stdout is the JSON-RPC channel; all logging in this server goes to stderr (`console.error`), and any patch must keep it that way. A single `console.log` breaks the protocol.
- **`better-sqlite3` fails to load after a Node upgrade** — the native prebuild is ABI-specific. Run `npm rebuild better-sqlite3` (or reinstall) under the new Node.
- **Dates seem off by one** — check `CLAUDENDER_TIMEZONE`. "Today" is a local-calendar concept; a server process in UTC computes a different "today" than you near midnight.
- **Inspecting the raw store** — it's just SQLite: `sqlite3 ~/.claudender/claudender.db 'SELECT * FROM facts'`, or ask Claude to call `list_recent_facts`.

See [DESIGN_DECISIONS.md](DESIGN_DECISIONS.md) for the reasoning behind the shape of all of this.
