import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Db } from '../db.js';
import { errorResult, type ToolResult } from './helpers.js';
import { handleListRecentFacts, LIST_RECENT_FACTS_DESCRIPTION, listRecentFactsShape } from './listRecentFacts.js';
import { handleQueryFacts, QUERY_FACTS_DESCRIPTION, queryFactsShape } from './queryFacts.js';
import { handleRecordFact, RECORD_FACT_DESCRIPTION, recordFactShape } from './recordFact.js';
import { handleResolveFactStatus, RESOLVE_FACT_STATUS_DESCRIPTION, resolveFactStatusShape } from './resolveFactStatus.js';
import { handleSupersedeFact, SUPERSEDE_FACT_DESCRIPTION, supersedeFactShape } from './supersedeFact.js';
import { handleUpdateFact, UPDATE_FACT_DESCRIPTION, updateFactShape } from './updateFact.js';

type Handler = (db: Db, args: unknown) => ToolResult;

/** Handlers never throw across the MCP boundary — failures become isError results. */
function safely(db: Db, handler: Handler, args: unknown): ToolResult {
  try {
    return handler(db, args);
  } catch (err) {
    return errorResult(`Internal error: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function registerAllTools(server: McpServer, db: Db): void {
  server.registerTool(
    'record_fact',
    { title: 'Record a date-bound fact', description: RECORD_FACT_DESCRIPTION, inputSchema: recordFactShape },
    async (args) => safely(db, handleRecordFact, args),
  );
  server.registerTool(
    'query_facts',
    { title: 'Query date-bound facts', description: QUERY_FACTS_DESCRIPTION, inputSchema: queryFactsShape },
    async (args) => safely(db, handleQueryFacts, args),
  );
  server.registerTool(
    'resolve_fact_status',
    { title: 'Resolve fact status as of a day', description: RESOLVE_FACT_STATUS_DESCRIPTION, inputSchema: resolveFactStatusShape },
    async (args) => safely(db, handleResolveFactStatus, args),
  );
  server.registerTool(
    'update_fact',
    { title: 'Edit fact metadata (never dates)', description: UPDATE_FACT_DESCRIPTION, inputSchema: updateFactShape },
    async (args) => safely(db, handleUpdateFact, args),
  );
  server.registerTool(
    'supersede_fact',
    { title: 'Correct a fact via supersession', description: SUPERSEDE_FACT_DESCRIPTION, inputSchema: supersedeFactShape },
    async (args) => safely(db, handleSupersedeFact, args),
  );
  server.registerTool(
    'list_recent_facts',
    { title: 'List recent facts (audit view)', description: LIST_RECENT_FACTS_DESCRIPTION, inputSchema: listRecentFactsShape },
    async (args) => safely(db, handleListRecentFacts, args),
  );
}
