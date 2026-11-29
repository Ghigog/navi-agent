import { describe, expect, it } from 'vitest';
import { createToolHost, type HostedTool } from '../src/main/tool-host.js';
import { createUiTools, type UiPort } from '../src/agent/ui.js';
import type { Tool } from '../src/agent/tools.js';
import type { CallFrame } from '../src/shared/protocol.js';
import { createGate } from '../src/main/gate.js';

const call = (tool: string, context?: Record<string, unknown>, args: unknown = {}): CallFrame => ({
  t: 'call', callId: `c-${tool}`, tool, args, needs: 'screen', ...(context ? { context } : {}), deadlineMs: 1000,
});

function setup(enabled: Array<'screen' | 'pointing' | 'ui'> = ['screen', 'pointing', 'ui'], extra: HostedTool[] = []) {
  const log: string[] = [];
  const results: Array<{ callId: string; outcome: { ok: boolean; data?: unknown; reason?: string } }> = [];
  const look: Tool = {
    schema: { name: 'look_near_cursor', description: '', parameters: { type: 'object', properties: {}, required: [] } },
    async run(args) { log.push(`look ${JSON.stringify(args)}`); return { content: 'saw it', imageBase64: 'abc', cursorAnchored: true }; },
  };
  const boom: Tool = {
    schema: { name: 'point_to', description: '', parameters: { type: 'object', properties: {}, required: [] } },
    async run() { throw new Error('nope'); },
  };
  const host = createToolHost({
    tools: [{ capability: 'screen', tool: look }, { capability: 'pointing', tool: boom }, ...extra],
    enabled: () => enabled,
    freeze: (p) => log.push(p ? `freeze ${p.x},${p.y}` : 'freeze live'),
    beginTurn: () => log.push('turn'),
    result: (callId, outcome) => results.push({ callId, outcome }),
  });
  return { host, log, results };
}

describe('tool host', () => {
  it('reports the enabled capabilities that have a tool', () => {
    expect(setup().host.capabilities()).toEqual(['screen', 'pointing']);
    expect(setup(['screen']).host.capabilities()).toEqual(['screen']);
  });

  it('runs the named tool and answers with its result', async () => {
    const { host, results } = setup();
    await host.handleCall(call('look_near_cursor', { cursor: { x: 1, y: 2 }, turn: 1 }, { a: 1 }));
    expect(results).toEqual([{ callId: 'c-look_near_cursor', outcome: { ok: true, data: { content: 'saw it', imageBase64: 'abc', cursorAnchored: true } } }]);
  });

  it('answers a failure for unknown tools, disabled capabilities and throwing tools', async () => {
    const { host, results } = setup(['screen']);
    await host.handleCall(call('nope'));
    await host.handleCall(call('point_to'));
    expect(results.map((r) => r.outcome.ok)).toEqual([false, false]);
    const t = setup();
    await t.host.handleCall(call('point_to', { turn: 1 }));
    expect(t.results[0]!.outcome).toEqual({ ok: false, reason: 'point_to failed: nope' });
  });

  it('uses the call\'s cursor as the frozen sample', async () => {
    const { host, log } = setup();
    await host.handleCall(call('look_near_cursor', { cursor: { x: 10, y: 20 }, turn: 3 }));
    expect(log.slice(0, 3)).toEqual(['turn', 'freeze 10,20', 'look {}']);
  });

  it('freezes the live cursor on arrival when the call has none, once per turn', async () => {
    const { host, log } = setup();
    await host.handleCall(call('look_near_cursor', { turn: 4 }));
    await host.handleCall(call('look_near_cursor', { turn: 4 }));
    await host.handleCall(call('look_near_cursor', { turn: 5 }));
    expect(log.filter((l) => l === 'freeze live')).toHaveLength(2);
    expect(log.filter((l) => l === 'turn')).toHaveLength(2);
  });

  describe('act_on_ui through the gate', () => {
    function ui(confirm: boolean) {
      const performed: string[] = [];
      const port = {
        describeElement: async () => ({ app: { bundleId: 'com.x', name: 'X' }, secure: false, role: 'button', title: 'ok', enabled: true }),
        clickElement: async (h: string) => { performed.push(h); },
      } as unknown as UiPort;
      const gate = createGate({ allowedApps: () => ['com.x'], confirm: async () => confirm });
      const tools = createUiTools({ port, gate: { attempt: (a) => gate.attempt(a) } });
      const hosted = tools.map((tool) => ({ capability: 'ui' as const, tool }));
      return { performed, gate, ...setup(['ui'], hosted) };
    }
    const act = { op: 'click', handle: 'h1' };

    it('performs a confirmed write', async () => {
      const s = ui(true);
      await s.host.handleCall(call('act_on_ui', { turn: 1 }, act));
      expect(s.performed).toEqual(['h1']);
      expect(s.results[0]!.outcome.ok).toBe(true);
    });

    it('does not perform a denied write and says it was refused', async () => {
      const s = ui(false);
      await s.host.handleCall(call('act_on_ui', { turn: 1 }, act));
      expect(s.performed).toEqual([]);
      expect(s.results[0]!.outcome).toEqual({ ok: false, reason: 'The user said no.' });
    });

    it('does not perform a write while halted', async () => {
      const s = ui(true);
      s.gate.halt();
      await s.host.handleCall(call('act_on_ui', { turn: 1 }, act));
      expect(s.performed).toEqual([]);
      expect(s.results[0]!.outcome.ok).toBe(false);
    });
  });
});
