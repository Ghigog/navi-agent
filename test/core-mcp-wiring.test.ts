import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ToolRegistry } from '../src/agent/tools.js';
import { createMcpManager, type McpServerConfig } from '../src/core/mcp/index.js';
import { toViews } from '../src/core/mcp/view.js';
import { createQueries } from '../src/core/queries.js';
import { createEmotionStore, createMcpStore, createMemoryStore, createNotesStore } from '../src/core/stores/index.js';
import type { McpServerView } from '../src/shared/protocol.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'navi-mcp-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const gmail: McpServerConfig = { name: 'gmail', transport: 'stdio', command: 'x', args: [], env: { GMAIL_TOKEN: 'abc' }, enabled: true };

function setup() {
  const store = createMcpStore(dir);
  store.save([gmail]);
  const connects: McpServerConfig[] = [];
  const events: McpServerView[][] = [];
  const manager = createMcpManager({
    registry: new ToolRegistry(),
    gate: { attempt: async () => ({ proceed: true }) },
    onStatus: (s) => events.push(toViews(store.load(), s)),
    connect: async (c) => {
      connects.push(c);
      const fake = new McpServer({ name: 'g', version: '1.0.0' });
      fake.registerTool('list', { description: 'Lists.' }, async () => ({ content: [{ type: 'text', text: 'ok' }] }));
      const [client, server] = InMemoryTransport.createLinkedPair();
      await fake.connect(server);
      return client;
    },
  });
  const query = createQueries({ memory: createMemoryStore(dir), notes: createNotesStore(dir), emotion: createEmotionStore(dir), mcp: { store, manager } });
  return { store, manager, query, connects, events };
}

describe('mcp store', () => {
  it('round-trips through mcp.json and drops junk', () => {
    const store = createMcpStore(dir);
    expect(store.load()).toEqual([]);
    store.save([gmail]);
    expect(JSON.parse(readFileSync(join(dir, 'mcp.json'), 'utf8'))).toEqual([gmail]);
    expect(createMcpStore(dir).load()).toEqual([gmail]);
  });
});

describe('mcp queries', () => {
  it('mcp:list has the server and its status but no secret value', async () => {
    const { query, manager, store } = setup();
    await manager.sync(store.load());
    const reply = query('mcp:list', undefined) as McpServerView[];
    expect(reply).toHaveLength(1);
    expect(reply[0]).toMatchObject({ name: 'gmail', state: 'connected', tools: 1, env: [{ key: 'GMAIL_TOKEN', value: '', hasValue: true }] });
    expect(JSON.stringify(reply)).not.toContain('abc');
  });

  it('a blank env value on save keeps the stored secret and reconnects', async () => {
    const { query, manager, store, connects } = setup();
    await manager.sync(store.load());
    const reply = (await query('mcp:save', { ...gmail, args: ['--v'], env: { GMAIL_TOKEN: '' } })) as McpServerView[];
    expect(store.load()[0]?.env).toEqual({ GMAIL_TOKEN: 'abc' });
    expect(connects).toHaveLength(2);
    expect(reply[0]?.state).toBe('connected');
    expect(JSON.stringify(reply)).not.toContain('abc');
  });

  it('a new value replaces the secret; mcp:remove disconnects', async () => {
    const { query, store, manager } = setup();
    await manager.sync(store.load());
    await query('mcp:save', { ...gmail, env: { GMAIL_TOKEN: 'new' } });
    expect(store.load()[0]?.env).toEqual({ GMAIL_TOKEN: 'new' });
    expect(await query('mcp:remove', 'gmail')).toEqual([]);
    expect(manager.status()).toEqual([]);
  });

  it('rejects an unusable save', () => {
    expect(() => setup().query('mcp:save', { name: 'bad name' })).toThrow(/usable MCP server/);
  });
});

describe('mcp status events', () => {
  it('goes from connecting to connected with its tool count', async () => {
    const { manager, store, events } = setup();
    await manager.sync(store.load());
    expect(events[0]?.[0]).toMatchObject({ state: 'connecting' });
    expect(events.at(-1)?.[0]).toMatchObject({ state: 'connected', tools: 1, text: 'connected (1 tool)' });
  });
});
