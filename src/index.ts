#!/usr/bin/env node
/**
 * Stdio entrypoint.
 *
 * CRITICAL: stdout is the JSON-RPC channel. ALL logging in this process must
 * go to stderr (console.error) — a single stray stdout write corrupts the
 * protocol stream and breaks the client connection.
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { resolveDbPath, resolveTimezone } from './config.js';
import { initDb } from './db.js';
import { createServer, SERVER_NAME, SERVER_VERSION } from './server.js';

const dbPath = resolveDbPath();
const timezone = resolveTimezone();
const db = initDb(dbPath);
const server = createServer(db);

function shutdown(signal: string): void {
  console.error(`[claudender] ${signal} received, shutting down.`);
  try {
    db.close();
  } catch {
    // Already closed — nothing to do.
  }
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`[claudender] ${SERVER_NAME} v${SERVER_VERSION} ready — db: ${dbPath}, timezone: ${timezone}`);
