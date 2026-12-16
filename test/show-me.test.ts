import { describe, expect, it } from 'vitest';
import { describeRoute, replayable, routeFrom, routeToKeep } from '../src/agent/show-me.js';
import { openChatChain, type SeenItem } from '../src/agent/apps.js';
import type { ToolResult } from '../src/agent/tools.js';

const slack = { bundleId: 'com.tinyspeck.slackmacgap', name: 'Slack' };
const navi = { bundleId: 'com.navi.desktop', name: 'Navi' };

describe('what they showed, as her tools', () => {
  it('maps each step to a tool, and keeps what none does as a gap', () => {
    const route = routeFrom([
      { kind: 'click', role: 'button', name: 'Navi', app: navi },
      { kind: 'key', combo: 'cmd+k' },
      { kind: 'typed', role: 'other', name: 'Query', app: slack, matches: true, secure: false },
      { kind: 'click', role: 'text', name: 'Alex Ruiz, Direct Message', app: slack },
      { kind: 'key', combo: 'escape' },
    ], 'Slack', 'Alex');
    expect(route).toEqual([
      { tool: 'gap', what: 'a click on "Navi" in Navi' },
      { tool: 'key', combo: 'cmd+k' },
      { tool: 'type-name', field: 'Query' },
      { tool: 'press-name' },
    ]);
    expect(describeRoute(route)).toBe('(a click on "Navi" in Navi: none of your tools does this), cmd+k, type the name into "Query", press their row');
    expect(replayable(route)).toBe(true);
  });
  it('keeps only what led to the row: a stray click and a repeated key go (trial 21)', () => {
    const route = routeFrom([
      { kind: 'key', combo: 'cmd+k' },
      { kind: 'click', role: 'group', name: 'Conversation with Marco Gil', app: slack },
      { kind: 'key', combo: 'cmd+k' },
      { kind: 'typed', role: 'other', name: 'Query', app: slack, matches: true, secure: false },
      { kind: 'key', combo: 'return' },
    ], 'Slack', 'Dana Pine');
    expect(routeToKeep(route)).toEqual([{ tool: 'key', combo: 'cmd+k' }, { tool: 'type-name', field: 'Query' }, { tool: 'key', combo: 'return' }]);
  });
  it('typing that was not the name is a gap with no words in it', () => {
    expect(routeFrom([{ kind: 'typed', role: 'textField', app: slack, matches: false, secure: false }], 'Slack', 'Alex'))
      .toEqual([{ tool: 'gap', what: 'typing something other than the name' }]);
    expect(replayable([{ tool: 'key', combo: 'cmd+k' }])).toBe(false);
  });
});

describe('the chain follows a route it was shown', () => {
  it('keys and typing first, then picks their row from the look after', async () => {
    const screens = [
      ['window title "Marco Gil (DM) - acme - Slack"'],
      ['window title "Marco Gil (DM) - acme - Slack"', 'element "Query — Alex"', 'text "Alex Ruiz, Direct Message"'],
      ['window title "Alex Ruiz (DM) - acme - Slack"'],
    ];
    const table = new Map<string, SeenItem>();
    let looks = 0;
    const clicks: string[] = [];
    const keys: string[] = [];
    const out = await openChatChain({
      look: async (): Promise<ToolResult> => {
        const labels = screens[Math.min(looks++, screens.length - 1)]!;
        return { content: ['<<<SCREEN', ...labels.map((l) => { const id = `e${table.size + 1}`; table.set(id, { id, label: l }); return `${id} ${l}`; }), 'SCREEN>>>'].join('\n') };
      },
      click: async (id) => { clicks.push(table.get(id)!.label); return { content: 'Clicked.' }; },
      item: (id) => table.get(id) ?? null,
      wait: async () => {},
      shortcut: async (c) => { keys.push(c); return { content: 'Pressed.' }; },
      typeFocused: async () => ({ content: 'Typed.' }),
      route: () => [{ tool: 'key', combo: 'cmd+k' }, { tool: 'type-name' }, { tool: 'press-name' }],
    }, 'Slack', 'Alex');
    expect(keys[0]).toBe('cmd+k');
    expect(clicks).toEqual(['text "Alex Ruiz, Direct Message"']);
    expect(out.settled).toBe(true);
  });
});
