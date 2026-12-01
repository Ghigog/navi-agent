import { describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { z } from 'zod';
import { ToolRegistry } from '../src/agent/tools.js';
import { createMcpManager, type McpServerConfig } from '../src/core/mcp/index.js';
import { createGate } from '../src/main/gate.js';
import type { Action } from '../src/shared/policy.js';

const cfg = (name: string): McpServerConfig => ({ name, transport: 'stdio', command: 'x', enabled: true });

/** A fake server with eleven tools: nine reads, a delete and a long read. */
function fakeServer(name: string, description?: string) {
  const calls: string[] = [];
  const server = new McpServer({ name, version: '1.0.0', ...(description === undefined ? {} : { description }) });
  for (let i = 0; i < 9; i++) {
    server.registerTool(`read_${i}`, { description: `Reads item ${i}.`, inputSchema: { id: z.string() }, annotations: { readOnlyHint: true } }, async ({ id }) => {
      calls.push(`read_${i}`);
      return { content: [{ type: 'text', text: `item ${id}` }] };
    });
  }
  server.registerTool('delete_item', { description: 'Deletes an item.', inputSchema: { id: z.string(), force: z.boolean().optional() } }, async ({ id }) => {
    calls.push('delete_item');
    return { content: [{ type: 'text', text: `deleted ${id}` }] };
  });
  server.registerTool('big', { description: 'A long answer.', inputSchema: {}, annotations: { readOnlyHint: true } }, async () => {
    calls.push('big');
    return { content: [{ type: 'text', text: 'x'.repeat(4500) }] };
  });
  return { server, calls };
}

function setup() {
  const registry = new ToolRegistry();
  const seen: Action[] = [];
  const gate = createGate({
    allowedApps: () => [],
    confirm: async (action) => { seen.push(action); return true; },
  });
  const servers = {
    mail: fakeServer('mail', "Reads and sends the user's email through a very long description that goes past eighty characters for sure"),
    notes: fakeServer('notes'),
  };
  const links = new Map<string, InMemoryTransport>();
  let listChanged = 0;
  const manager = createMcpManager({
    registry,
    gate,
    onListChanged: () => { listChanged++; },
    connect: async (c) => {
      const s = servers[c.name as keyof typeof servers];
      if (!s) throw new Error('no such server');
      const [client, server] = InMemoryTransport.createLinkedPair();
      links.set(c.name, server);
      await s.server.connect(server);
      return client;
    },
  });
  return { registry, manager, seen, servers, links, changes: () => listChanged };
}

const call = (r: ToolRegistry, args: Record<string, unknown>) => r.run('use_connector', args);

describe('use_connector', () => {
  it('is not registered with no servers', async () => {
    const { registry, manager } = setup();
    await manager.sync([]);
    expect(registry.schemas()).toEqual([]);
    await manager.sync([cfg('ghost')]);
    expect(registry.schemas()).toEqual([]);
  });

  it('grows the registry by one tool for two servers of ten tools', async () => {
    const { registry, manager } = setup();
    await manager.sync([cfg('mail'), cfg('notes')]);
    const schemas = registry.schemas();
    expect(schemas).toHaveLength(1);
    const tool = schemas[0]!;
    expect(tool.name).toBe('use_connector');
    const lines = tool.description.split('\n').filter((l) => l.startsWith('- '));
    expect(lines).toHaveLength(2);
    const mail = lines.find((l) => l.startsWith('- mail: '))!;
    expect(mail.length - '- mail: '.length).toBeLessThanOrEqual(80);
    expect(mail.endsWith('…')).toBe(true);
    expect(lines.some((l) => l.startsWith('- notes: '))).toBe(true);
    expect(tool.parameters.required).toEqual(['server']);
  });

  it('returns the listing for a server alone, fenced', async () => {
    const { registry, manager } = setup();
    await manager.sync([cfg('mail'), cfg('notes')]);
    const res = await call(registry, { server: 'notes' });
    expect(res.isError).toBeFalsy();
    expect(res.content).toMatch(/^DONE\.\n<mcp_result server="notes">\nTools on notes:/);
    expect(res.content).toContain('- read_3(id: string): Reads item 3.');
    expect(res.content).toContain('- delete_item(id: string, force?: boolean): Deletes an item.');
  });

  it('calls a tool through with arguments', async () => {
    const { registry, manager, servers } = setup();
    await manager.sync([cfg('mail'), cfg('notes')]);
    const res = await call(registry, { server: 'mail', tool: 'read_2', arguments: { id: '7' } });
    expect(res.content).toBe('DONE.\n<mcp_result server="mail">\nitem 7\n</mcp_result>');
    expect(servers.mail.calls).toEqual(['read_2']);
  });

  it('fails bad arguments naming the field, without calling the server', async () => {
    const { registry, manager, servers, seen } = setup();
    await manager.sync([cfg('mail')]);
    const missing = await call(registry, { server: 'mail', tool: 'delete_item', arguments: {} });
    expect(missing.isError).toBe(true);
    expect(missing.content).toMatch(/^FAILED: .*"id" field is missing/);
    const wrong = await call(registry, { server: 'mail', tool: 'delete_item', arguments: { id: 'a', force: 'yes' } });
    expect(wrong.content).toMatch(/^FAILED: .*"force" field must be true or false/);
    expect((await call(registry, { server: 'mail', tool: 'nope' })).content).toMatch(/^FAILED: .*no tool "nope"/);
    expect(servers.mail.calls).toEqual([]);
    expect(seen).toEqual([]);
  });

  it('does not change registry.schemas() when a server disconnects; the call fails', async () => {
    const { registry, manager, links, changes } = setup();
    await manager.sync([cfg('mail'), cfg('notes')]);
    const before = JSON.stringify(registry.schemas());
    await links.get('notes')!.close();
    await new Promise((r) => setTimeout(r, 5));
    expect(manager.status().find((s) => s.name === 'notes')?.state).toBe('failed');
    expect(JSON.stringify(registry.schemas())).toBe(before);
    const res = await call(registry, { server: 'notes', tool: 'read_1', arguments: { id: '1' } });
    expect(res.isError).toBe(true);
    expect(res.content).toMatch(/^FAILED: .*not connected/);
    expect((await call(registry, { server: 'mail' })).isError).toBeFalsy();
    expect(changes()).toBe(1); // only the first sync
  });

  it('changes the list, and says so, after an explicit change of servers', async () => {
    const { registry, manager, changes } = setup();
    await manager.sync([cfg('mail')]);
    const one = registry.schemas()[0]!.description;
    await manager.sync([cfg('mail'), cfg('notes')]);
    expect(registry.schemas()[0]!.description).not.toBe(one);
    expect(changes()).toBe(2);
    await manager.sync([cfg('mail'), cfg('notes')]);
    expect(changes()).toBe(2);
  });

  it('shows the confirm table the underlying tool name, and receipts only what changes', async () => {
    const { registry, manager, seen } = setup();
    await manager.sync([cfg('mail')]);
    await call(registry, { server: 'mail', tool: 'delete_item', arguments: { id: '9' } });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ name: 'delete_item', server: 'mail', args: { id: '9' } });
    expect(registry.changes('use_connector', { server: 'mail', tool: 'delete_item', arguments: { id: '9' } })).toBe(true);
    expect(registry.changes('use_connector', { server: 'mail', tool: 'read_1', arguments: { id: '9' } })).toBe(false);
    expect(registry.changes('use_connector', { server: 'mail' })).toBe(false);
  });

  it('cuts long results at 2,000 characters and pages on with continue, without calling again', async () => {
    const { registry, manager, servers } = setup();
    await manager.sync([cfg('mail')]);
    const first = await call(registry, { server: 'mail', tool: 'big', arguments: {} });
    expect(first.content).toContain('x'.repeat(2000));
    expect(first.content).not.toContain('x'.repeat(2001));
    expect(first.content).toContain('Cut at 2000 of 4500');
    const second = await call(registry, { server: 'mail', tool: 'big', continue: 2000 });
    expect(second.content).toContain('Cut at 4000 of 4500');
    const last = await call(registry, { server: 'mail', tool: 'big', continue: 4000 });
    expect(last.content).toContain('x'.repeat(500));
    expect(last.content).not.toContain('Cut at');
    expect(servers.mail.calls).toEqual(['big']);
    expect((await call(registry, { server: 'mail', tool: 'big', continue: 2000 })).isError).toBe(true);
  });
});
