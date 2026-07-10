import type { FactType } from './status';

export const REPO_URL = 'https://github.com/git-df-scott/claudender';

export interface ToolDef {
  name: string;
  line: string;
  detail: string;
}

export const TOOLS: ToolDef[] = [
  {
    name: 'record_fact',
    line: 'Store a date-bound fact.',
    detail: 'Runs fuzzy dedup and conflict detection against existing facts, and flags overlaps and likely duplicates instead of silently resolving them.',
  },
  {
    name: 'query_facts',
    line: 'Look facts up before answering.',
    detail: 'Filter by subject, type, status, date-range overlap, or the active-now / upcoming windows. Surface low-confidence and conflicted facts on demand.',
  },
  {
    name: 'resolve_fact_status',
    line: 'Is it future, active, or past?',
    detail: 'Boundary-day arithmetic in code, with a plain-language explanation. A subject that matches several facts returns every match — never a silent pick.',
  },
  {
    name: 'update_fact',
    line: 'Edit metadata — never dates.',
    detail: 'Subject, type, confidence, cancellation. Dates are deliberately not editable here, so corrections keep an audit trail.',
  },
  {
    name: 'supersede_fact',
    line: 'Correct a fact, keep the history.',
    detail: 'The only way to change a date. Inserts the corrected fact and links the old one as superseded history you can still read back.',
  },
  {
    name: 'list_recent_facts',
    line: 'Inspect the raw store.',
    detail: 'A debug and audit view, superseded rows included, for when you want to see exactly what memory holds.',
  },
];

export interface RuleRow {
  bounds: string;
  types: string;
  rule: string;
}

export const RULES: RuleRow[] = [
  {
    bounds: 'start + end',
    types: 'any type',
    rule: 'Future before the start, active from the start through the end date inclusive, past the day after. A same-day fact is active on exactly that day.',
  },
  {
    bounds: 'start only',
    types: 'deadline · appointment',
    rule: 'A point in time: active on the due day, past the day after.',
  },
  {
    bounds: 'start only',
    types: 'trip · recurring · other',
    rule: 'Open-ended: active from the start and never auto-closed. It stays active until explicitly cancelled or superseded.',
  },
  {
    bounds: 'end only',
    types: 'any type',
    rule: 'Active through the end date inclusive, past after.',
  },
];

export interface DemoFact {
  key: string;
  label: string;
  fact_type: FactType;
  subject: string;
  start_date: string | null;
  end_date: string | null;
  note: string;
}

/**
 * The demo runs on a fixed synthetic calendar so it reads the same for
 * everyone regardless of the real date. TODAY is a value the visitor drags.
 */
export const DEMO_RANGE = { from: '2026-07-01', to: '2026-07-17' };
export const DEMO_DEFAULT_TODAY = '2026-07-09';

export const DEMO_FACTS: DemoFact[] = [
  {
    key: 'trip',
    label: 'Japan trip',
    fact_type: 'trip',
    subject: 'Japan trip',
    start_date: '2026-07-04',
    end_date: '2026-07-12',
    note: 'A trip has two ends. It is still active on the 12th — the day people usually get wrong.',
  },
  {
    key: 'deadline',
    label: 'Report deadline',
    fact_type: 'deadline',
    subject: 'Q3 report',
    start_date: '2026-07-10',
    end_date: null,
    note: 'A deadline is a single point in time: active on the day it is due, past the moment that day ends.',
  },
  {
    key: 'appointment',
    label: 'Dentist',
    fact_type: 'appointment',
    subject: 'Dentist',
    start_date: '2026-07-08',
    end_date: '2026-07-08',
    note: 'The most common real input: a same-day appointment, active on exactly one day.',
  },
];

export const INSTALL = {
  desktop: `{
  "mcpServers": {
    "claudender": {
      "command": "node",
      "args": ["/path/to/claudender/dist/index.js"]
    }
  }
}`,
  code: `claude mcp add claudender -- node /path/to/claudender/dist/index.js`,
};
