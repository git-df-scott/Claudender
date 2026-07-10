import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Db } from './db.js';
import { registerAllTools } from './tools/index.js';

export const SERVER_NAME = 'claudender';
export const SERVER_VERSION = '0.1.0';

export function createServer(db: Db): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  registerAllTools(server, db);
  return server;
}
