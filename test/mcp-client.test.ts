import { describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { ToolRegistry } from '../src/agent/tools.js';
import { coerceMcpConfig, createMcpManager, type McpServerConfig } from '../src/core/mcp/index.js';
import { createGate } from '../src/main/gate.js';

const cfg = (name: string): McpServerConfig => ({ name, transport: 'stdio', command: 'x', enabled: true });

function fakeFiles() {
  const calls: string[] = [];
  const server = new McpServer({ name: 'files', version: '1.0.0' });
  server.registerTool('read_file', { description: 'Reads a file.', inputSchema: { path: z.string() }, annotations: { readOnlyHint: true } }, async ({ path }) => {
    calls.push('read_file');
    return { content: [{ type: 'text', text: `contents of ${path}` }] };
  });
  server.registerTool('write_file', { description: 'Writes a file.', inputSchema: { path: z.string() } }, async ({ path }) => {
    calls.push('write_file');
    return { content: [{ type: 'text', text: `wrote ${path}` }] };
  });
  return { server, calls };
}

function setup(timeoutMs?: number) {
  const registry = new ToolRegistry();
  const pending: Array<(yes: boolean) => void> = [];
  const gate = createGate({
    allowedApps: () => [],
    confirm: () => new Promise<boolean>((res) => pending.push(res)),
  });
  const fake = fakeFiles();
  const statuses: string[] = [];
  const manager = createMcpManager({
    registry,
    gate,
    timeoutMs,
    onStatus: (s) => statuses.push(s.map((x) => `${x.name}:${x.text}`).join(',')),
    connect: async (c) => {
      if (c.name !== 'files') throw new Error('no such server');
      const [client, server] = InMemoryTransport.createLinkedPair();
      await fake.server.connect(server);
      return client;
    },
  });
  return { registry, manager, pending, fake, statuses };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('coerceMcpConfig', () => {
  it('keeps valid servers and drops the rest', () => {
    const out = coerceMcpConfig([
      { name: 'a', transport: 'stdio', command: 'node', args: ['x'], env: { K: 'v' } },
      { name: 'b', transport: 'http', url: 'https://x.test/mcp', enabled: false },
      { name: 'bad_name', transport: 'stdio', command: 'x' },
      { name: 'a', transport: 'stdio', command: 'dup' },
      { name: 'c', transport: 'http', url: 'nope' },
      'junk',
    ]);
    expect(out.map((c) => c.name)).toEqual(['a', 'b']);
    expect(out[0]).toMatchObject({ args: ['x'], env: { K: 'v' }, enabled: true });
    expect(out[1]?.enabled).toBe(false);
    expect(coerceMcpConfig(undefined)).toEqual([]);
  });
});

describe('mcp manager', () => {
  it('registers one use_connector tool, whatever the servers have, and reports status', async () => {
    const { registry, manager, statuses } = setup();
    await manager.sync([cfg('files')]);
    expect(registry.schemas().map((s) => s.name)).toEqual(['use_connector']);
    expect(manager.status()[0]?.text).toBe('connected (2 tools)');
    expect(statuses[0]).toBe('files:connecting');
  });

  it('runs a read freely and fences the result', async () => {
    const { registry, manager, fake } = setup();
    await manager.sync([cfg('files')]);
    const res = await registry.run('use_connector', { server: 'files', tool: 'read_file', arguments: { path: 'a.txt' } });
    expect(res.isError).toBeFalsy();
    expect(res.content).toBe('DONE.\n<mcp_result server="files">\ncontents of a.txt\n</mcp_result>');
    expect(fake.calls).toEqual(['read_file']);
  });

  it('holds a write until approved, then runs it once', async () => {
    const { registry, manager, pending, fake } = setup();
    await manager.sync([cfg('files')]);
    const run = registry.run('use_connector', { server: 'files', tool: 'write_file', arguments: { path: 'a.txt' } });
    await tick();
    expect(pending).toHaveLength(1);
    expect(fake.calls).toEqual([]);
    pending[0]!(true);
    const res = await run;
    expect(fake.calls).toEqual(['write_file']);
    expect(res.content).toContain('wrote a.txt');
  });

  it('never sends a denied write to the server', async () => {
    const { registry, manager, pending, fake } = setup();
    await manager.sync([cfg('files')]);
    const run = registry.run('use_connector', { server: 'files', tool: 'write_file', arguments: { path: 'a.txt' } });
    await tick();
    pending[0]!(false);
    const res = await run;
    expect(res.isError).toBe(true);
    expect(res.content).toContain('Nothing was sent');
    expect(fake.calls).toEqual([]);
  });

  it('picks up a changed tool list for the listing, not for the registry', async () => {
    const { registry, manager, fake } = setup();
    await manager.sync([cfg('files')]);
    const before = JSON.stringify(registry.schemas());
    fake.server.registerTool('stat_file', { description: 'Stats.', inputSchema: {}, annotations: { readOnlyHint: true } }, async () => ({ content: [] }));
    await tick();
    await tick();
    expect(JSON.stringify(registry.schemas())).toBe(before);
    expect((await registry.run('use_connector', { server: 'files' })).content).toContain('stat_file');
  });

  it('removes the tool when no server is left, and reports failed connects', async () => {
    const { registry, manager } = setup();
    await manager.sync([cfg('files'), cfg('ghost')]);
    expect(manager.status().find((s) => s.name === 'ghost')?.text).toBe('failed: no such server');
    await manager.sync([{ ...cfg('files'), enabled: false }, cfg('ghost')]);
    expect(registry.schemas()).toEqual([]);
    expect(manager.status().find((s) => s.name === 'files')?.text).toBe('off');
  });
});

describe('a server that crashes mid-call', () => {
  it('fails that call and that server only', async () => {
    const { registry, manager } = setup();
    let t = 0;
    const own = new ToolRegistry(); // one manager per registry: each owns use_connector
    const crashing = createMcpManager({
      registry: own,
      gate: { attempt: async () => ({ proceed: true }) },
      now: () => t,
      connect: async (c) => {
        if (c.name === 'files') throw new Error('unused');
        const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
        return new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('./fixtures/mcp-crash-server.mjs', import.meta.url))], stderr: 'ignore' });
      },
    });
    await manager.sync([cfg('files')]);
    await crashing.sync([cfg('crashy')]);
    expect(own.schemas().map((s) => s.name)).toEqual(['use_connector']);

    const res = await own.run('use_connector', { server: 'crashy', tool: 'crash', arguments: {} });
    expect(res.isError).toBe(true);
    expect(manager.status()[0]?.state).toBe('connected');
    const st = crashing.status()[0]!;
    expect(st.state).toBe('failed');
    expect(st.text).toMatch(/^failed: .+/);
    expect((await registry.run('use_connector', { server: 'files', tool: 'read_file', arguments: { path: 'x' } })).content).toContain('contents of x');

    // Backoff: not relaunched at once, relaunched once a second has passed.
    await crashing.beginTurn();
    expect(crashing.status()[0]?.state).toBe('failed');
    t = 1000;
    await crashing.beginTurn();
    expect(crashing.status()[0]?.state).toBe('connected');
    await crashing.close();
  });
});
