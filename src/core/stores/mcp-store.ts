/** MCP server configs (`mcp.json`) rooted at a data directory. Written straight to disk on save. */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { coerceMcpConfig, type McpServerConfig } from '../mcp/config.js';

export interface McpStore {
  load(): McpServerConfig[];
  save(next: McpServerConfig[]): McpServerConfig[];
}

export function createMcpStore(dir: string): McpStore {
  const file = join(dir, 'mcp.json');
  let cached: McpServerConfig[] | null = null;

  return {
    load() {
      if (cached) return cached;
      try {
        cached = coerceMcpConfig(JSON.parse(readFileSync(file, 'utf8')));
      } catch {
        cached = [];
      }
      return cached;
    },
    save(next) {
      cached = coerceMcpConfig(next);
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify(cached, null, 2), { encoding: 'utf8', mode: 0o600 });
      return cached;
    },
  };
}
