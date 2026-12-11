/** What she can and cannot do right now (NAV-167): the list, the prompt section, the warm-up it causes. */

import { describe, expect, it, vi } from 'vitest';
import { createAbilityState } from '../src/core/abilities.js';
import { createWarmer } from '../src/agent/warm.js';
import { ToolRegistry } from '../src/agent/tools.js';
import { abilityLines, abilitiesBody, ABILITIES_MAX_LINES, ABILITIES_TITLE } from '../src/prompt/abilities.js';
import { assembleStatic } from '../src/prompt/builder.js';
import { abilities, abilityCopy, cannot, pagesFor, type AbilityInputs, type AbilityId } from '../src/shared/abilities.js';
import { DEFAULTS } from '../src/shared/settings.js';
import { fakeProvider, textEvent } from './fake-provider.js';

const TOOLS = ['look', 'point_to', 'save_note', 'find_notes', 'set_reminder', 'act_on_ui', 'use_connector', 'routine'];
const connected = (name: string) => ({ name, state: 'connected' as const });
const SLOW = { kind: 'local' as const, verdict: 'too_slow' as const, loadMs: 1, firstTokenMs: 1, tokensPerSecond: 3 };

/** Everything available. */
const all = (over: Partial<AbilityInputs> = {}): AbilityInputs => ({
  permissions: { screen: 'granted', accessibility: 'granted', microphone: 'granted', helperAccessibility: 'granted' },
  connectors: [connected('gmail'), connected('google-calendar')],
  brain: { kind: 'local', verdict: 'ok', loadMs: 1, firstTokenMs: 1, tokensPerSecond: 40 },
  provider: 'local',
  ollamaContext: 32768,
  voiceInput: true,
  tools: new Set(TOOLS),
  ...over,
});

const statusOf = (i: AbilityInputs, id: AbilityId) => abilities(i).find((a) => a.id === id)!.status;
const system = (list = abilities(all())) => assembleStatic({ personality: '', tools: [], abilities: list });
const without = (tool: string) => new Set(TOOLS.filter((t) => t !== tool));

describe('each state input flips exactly its ability', () => {
  const cases: Array<[string, Partial<AbilityInputs>, AbilityId[], string]> = [
    ['Screen Recording denied', { permissions: { screen: 'denied' } }, ['see', 'point'], 'needs_setup'],
    ['Accessibility denied', { permissions: { accessibility: 'denied' } }, ['act'], 'needs_setup'],
    ['the helper not trusted', { permissions: { helperAccessibility: 'denied' } }, ['act'], 'needs_setup'],
    ['Microphone denied', { permissions: { microphone: 'denied' } }, ['voice'], 'needs_setup'],
    ['voice input off', { voiceInput: false }, ['voice'], 'needs_setup'],
    ['no email connector', { connectors: [connected('google-calendar')] }, ['email'], 'needs_setup'],
    ['email connector failed', { connectors: [{ name: 'gmail', state: 'failed' }, connected('calendar')] }, ['email'], 'needs_setup'],
    ['no calendar connector', { connectors: [connected('gmail')] }, ['calendar'], 'needs_setup'],
    ['too slow', { brain: SLOW }, ['thinking'], 'beyond_this_home'],
    ['a small reading window', { ollamaContext: 8192 }, ['documents'], 'beyond_this_home'],
    ['no routine tool', { tools: without('routine') }, ['routines'], 'not_built'],
    ['no note tool', { tools: without('save_note') }, ['notes'], 'not_built'],
    ['no reminder tool', { tools: without('set_reminder') }, ['reminders', 'repeating'], 'not_built'],
  ];
  it.each(cases)('%s', (_name, over, flipped, status) => {
    const list = abilities(all(over));
    expect(list.filter((a) => a.status !== 'can').map((a) => a.id).sort()).toEqual([...flipped].sort());
    for (const id of flipped) expect(statusOf(all(over), id)).toBe(status);
  });

  it('an unreported permission is not a denied one', () => {
    expect(cannot(abilities(all({ permissions: {} })))).toEqual([]);
  });

  it('a hosted model is not held to a reading window it cannot be measured against', () => {
    expect(statusOf(all({ provider: 'cloud', ollamaContext: 2048 }), 'documents')).toBe('can');
  });

  it('says how much she can read at once from ollamaContext, in pages', () => {
    expect(pagesFor(8192)).toBe(9);
    expect(pagesFor(12288)).toBeGreaterThan(pagesFor(8192));
    expect(abilitiesBody(abilities(all({ ollamaContext: 8192 })))).toContain('only about nine pages fit at once');
  });
});

describe('the prompt section', () => {
  it('is absent when she can do everything', () => {
    expect(abilitiesBody(abilities(all()))).toBe('');
    expect(system()).not.toContain(ABILITIES_TITLE);
    expect(system()).toBe(assembleStatic({ personality: '', tools: [] }));
  });

  it('lists only what she cannot do, under its title', () => {
    const text = system(abilities(all({ connectors: [] })));
    expect(text).toContain(`## ${ABILITIES_TITLE}`);
    expect(text).toContain("email, calendar: not connected yet; they connect it on the red triangle's page, which show_settings lights");
    expect(text).not.toContain('seeing the screen');
  });

  it('never exceeds ten lines, in a stable order', () => {
    const worst = abilities(all({
      permissions: { screen: 'denied', accessibility: 'denied', microphone: 'denied' },
      connectors: [],
      brain: SLOW,
      ollamaContext: 4096,
      tools: new Set(),
    }));
    const lines = abilityLines(worst);
    expect(lines.length).toBeLessThanOrEqual(ABILITIES_MAX_LINES);
    expect(lines.map((l) => l.split(':')[0])).toEqual([
      'seeing the screen, pointing', 'acting in apps', 'voice', 'email, calendar', 'thinking fast', 'long documents',
      'notes, reminders, repeating reminders, routines',
    ]);
    expect(abilityLines(worst)).toEqual(lines);
  });

  it('cuts a longer list to ten lines from the end', () => {
    const permission = (['screen', 'accessibility', 'microphone'] as const);
    const many = Array.from({ length: 14 }, (_, i) => ({
      id: 'see' as const, status: 'needs_setup' as const, fix: { kind: 'permission' as const, permission: permission[i % 3]! },
    }));
    expect(abilityLines(many).length).toBeLessThanOrEqual(ABILITIES_MAX_LINES);
  });

  it('is three short lines on a fresh install', () => {
    const fresh = abilities(all({ connectors: [], voiceInput: false, ollamaContext: 8192, tools: without('routine') }));
    expect(abilityLines(fresh)).toHaveLength(3);
    expect(abilitiesBody(fresh).length).toBeLessThan(300);
  });
});

describe('Settings copy', () => {
  it('has a plain sentence for everything she cannot do, and no machine names', () => {
    const list = abilities(all({
      permissions: { screen: 'denied', accessibility: 'denied' }, connectors: [], voiceInput: false, ollamaContext: 8192,
      brain: SLOW, tools: new Set(),
    }));
    for (const a of cannot(list)) {
      expect(abilityCopy(a)).not.toMatch(/NUC|Mac|server/i);
      expect(abilityCopy(a).length).toBeGreaterThan(10);
    }
  });
});

describe('a state change reaches the prefix and a warm-up', () => {
  it('tells core when the text she is given changes, and only then', () => {
    const registry = new ToolRegistry();
    for (const name of TOOLS) {
      registry.register({ schema: { name, description: name, parameters: { type: 'object', properties: {} } }, run: async () => ({ content: '' }) });
    }
    let status: Array<{ name: string; state: 'connected'; tools: number; reason: undefined; text: string }> = [];
    const onChange = vi.fn();
    const state = createAbilityState({ settings: () => ({ ...DEFAULTS, ollamaContext: 32768 }), registry, connectors: () => status, onChange });
    // The first look is the baseline.
    state.setDesktop({ screen: 'granted', voiceInput: true });
    expect(onChange).not.toHaveBeenCalled();
    state.setDesktop({ screen: 'denied' });
    expect(onChange).toHaveBeenCalledTimes(1);
    state.setDesktop({ screen: 'denied' });
    expect(onChange).toHaveBeenCalledTimes(1);
    status = [{ name: 'gmail', state: 'connected', tools: 3, reason: undefined, text: '' }];
    state.refresh();
    expect(onChange).toHaveBeenCalledTimes(2);
    state.setBrain(SLOW);
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('starts from the desktop\'s last report, so a start-up warm-up matches the first turn', () => {
    const registry = new ToolRegistry();
    const settings = () => ({ ...DEFAULTS, ollamaContext: 32768 });
    let kept: unknown = null;
    const remembered = { load: () => kept, save: (r: unknown) => { kept = r; } };
    const first = createAbilityState({ settings, registry, connectors: () => [], onChange: vi.fn(), remembered });
    first.setDesktop({ screen: 'granted', voiceInput: true });
    const reported = abilitiesBody(first.list());

    // A restart: before the desktop says anything, the list is what it last said.
    const onChange = vi.fn();
    const next = createAbilityState({ settings, registry, connectors: () => [], onChange, remembered });
    next.refresh();
    expect(abilitiesBody(next.list())).toBe(reported);
    // And the same report again changes nothing, so no second warm-up.
    next.setDesktop({ screen: 'granted', voiceInput: true });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a warm-up carries the new prefix', async () => {
    const model = fakeProvider({ stream: () => (async function* () { yield textEvent('x'); })() });
    let list = abilities(all());
    const warmer = createWarmer({
      settings: () => DEFAULTS,
      createProvider: () => model.provider,
      registry: new ToolRegistry(),
      abilities: () => list,
      onState: () => undefined,
    });
    const before = warmer.key();
    warmer.request();
    await warmer.inFlight();
    list = abilities(all({ permissions: { screen: 'denied' } }));
    expect(warmer.key()).not.toBe(before);
    warmer.request();
    await warmer.inFlight();
    const seen = model.streams.map((s) => s.system);
    expect(seen).toHaveLength(2);
    expect(seen[0]).not.toContain(ABILITIES_TITLE);
    expect(seen[1]).toContain('seeing the screen, pointing: needs Screen Recording access');
  });
});
