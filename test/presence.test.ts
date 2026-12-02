/** EPIC-8's end-to-end: fake clock, fake model, two fake surfaces, in-memory stores. */

import { describe, expect, it } from 'vitest';
import { createPresence, REMARK_CHOICES, type PresenceDeps, type PresenceSurface } from '../src/core/presence/index.js';
import { EMPTY_CACHE } from '../src/shared/calendar.js';
import { NEW_NAVI } from '../src/shared/emotion.js';
import { INITIAL_INTERRUPTION_STATE, REMARK_ANSWER_MS, type InterruptionState } from '../src/shared/interruption.js';
import { EMPTY_OUTCOME_LOG, type OutcomeLog } from '../src/shared/outcome-log.js';
import { DEFAULTS, type Settings } from '../src/shared/settings.js';
import { fakeProvider } from './fake-provider.js';

const MIN = 60_000;
const NOON = new Date(2026, 5, 10, 14, 0).getTime();
const APP = { app: { bundleId: 'com.example.app', name: 'Example' }, at: NOON };

function setup(opts: { reply?: string; settings?: Partial<Settings>; commitment?: boolean } = {}) {
  let now = NOON;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let nextTimer = 1;
  const clock: PresenceDeps['clock'] = {
    now: () => now,
    setTimeout: (fn, ms) => { timers.set(nextTimer, { at: now + ms, fn }); return nextTimer++; },
    clearTimeout: (h) => void timers.delete(h as number),
    setInterval: () => 0,
    clearInterval: () => undefined,
  };
  const advance = (ms: number): void => {
    now += ms;
    for (const [h, t] of [...timers]) if (t.at <= now) { timers.delete(h); t.fn(); }
  };
  let settings: Settings = { ...DEFAULTS, ...opts.settings };
  let interruption: InterruptionState = INITIAL_INTERRUPTION_STATE;
  let outcomes: OutcomeLog = EMPTY_OUTCOME_LOG;
  const fake = fakeProvider({ complete: async () => opts.reply ?? 'SPEAK: Heads up.' });
  const cache = opts.commitment
    ? { ...EMPTY_CACHE, events: [{ id: 'e1', title: 'Dentist', start: NOON + 30 * MIN, end: NOON + 90 * MIN, location: null }] }
    : EMPTY_CACHE;
  const deps: PresenceDeps = {
    clock,
    settings: () => settings,
    interruption: { load: () => interruption, save: (v) => { interruption = v; } },
    outcomeLog: { load: () => outcomes, save: (v) => { outcomes = v; } },
    calendar: () => cache,
    recall: () => [],
    notes: () => [],
    emotion: () => NEW_NAVI,
    model: () => fake.provider,
  };
  const surface = (kind: 'desktop' | 'telegram') => {
    const got: Parameters<PresenceSurface['deliver']>[0][] = [];
    return { kind, got, deliver: (r: (typeof got)[number]) => void got.push(r) } as PresenceSurface & { got: typeof got };
  };
  const desktop = surface('desktop');
  const telegram = surface('telegram');
  const build = () => {
    const p = createPresence(deps);
    p.attach(desktop);
    p.attach(telegram);
    return p;
  };
  return {
    deps, desktop, telegram, fake, advance, build,
    set: (s: Partial<Settings>) => { settings = { ...settings, ...s }; },
    state: () => interruption,
    log: () => outcomes,
  };
}

describe('presence loop', () => {
  it('speaks on the desktop when it was used within the window', async () => {
    const t = setup();
    const p = t.build();
    p.interacted('desktop');
    t.advance(3 * MIN);
    await p.activity(APP);

    expect(t.desktop.got).toHaveLength(1);
    expect(t.desktop.got[0]!.text).toBe('Heads up.');
    expect(t.desktop.got[0]!.choices).toEqual(REMARK_CHOICES);
    expect(t.desktop.got[0]!.choices.map((c) => c.label)).toEqual(['Thanks', 'Not now', 'Stop bringing this up']);
    expect(t.telegram.got).toEqual([]);
    const [d, ...rest] = t.log().decisions;
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ outcome: 'spoke', surface: 'desktop', trigger: 'activity', subject: 'com.example.app' });
    expect(d!.facts).not.toBeNull();
  });

  it.each([
    ['telegram was last used', (p: ReturnType<typeof createPresence>, t: ReturnType<typeof setup>) => { p.interacted('desktop'); t.advance(MIN); p.interacted('telegram'); }],
    ['the desktop was used 11 minutes ago', (p: ReturnType<typeof createPresence>, t: ReturnType<typeof setup>) => { p.interacted('desktop'); t.advance(11 * MIN); }],
  ])('speaks on telegram on a tick when %s', async (_name, arrange) => {
    const t = setup({ commitment: true, reply: 'SPEAK: Dentist soon.' });
    const p = t.build();
    arrange(p, t);
    await p.tick();

    expect(t.telegram.got).toHaveLength(1);
    expect(t.desktop.got).toEqual([]);
    expect(t.log().decisions[0]).toMatchObject({ outcome: 'spoke', surface: 'telegram', trigger: 'tick' });
    expect(t.log().decisions[0]!.subject).toMatch(/^calendar:Dentist@/);
  });

  it('says nothing and never calls the model in quiet hours or when paused', async () => {
    for (const settings of [{ quietHoursStart: 13 * 60, quietHoursEnd: 15 * 60 }, { ambientPaused: true }]) {
      const t = setup({ settings, commitment: true });
      const p = t.build();
      p.interacted('desktop');
      await p.activity(APP);
      await p.tick();

      expect(t.desktop.got).toEqual([]);
      expect(t.telegram.got).toEqual([]);
      expect(t.fake.completes).toEqual([]);
      expect(t.log().decisions.map((d) => [d.outcome, d.facts])).toEqual([['gated', null], ['gated', null]]);
    }
  });

  it('drops a remark when quiet hours begin while the model is thinking', async () => {
    const t = setup();
    const p = t.build();
    p.interacted('desktop');
    const slow = fakeProvider({
      complete: async () => {
        t.advance(MIN);
        t.set({ quietHoursStart: 14 * 60, quietHoursEnd: 15 * 60 });
        return 'SPEAK: Heads up.';
      },
    });
    const q = createPresence({ ...t.deps, model: () => slow.provider });
    q.attach(t.desktop);
    q.interacted('desktop');
    await q.activity(APP);

    expect(t.desktop.got).toEqual([]);
    expect(t.state().remarksToday).toBe(0);
    expect(t.log().decisions[0]).toMatchObject({ outcome: 'gated' });
  });

  it('never speaks twice about one subject, even after a restart', async () => {
    const t = setup();
    const p = t.build();
    p.interacted('desktop');
    await p.activity(APP);
    await p.activity(APP);
    const restarted = t.build();
    restarted.interacted('desktop');
    await restarted.activity(APP);

    expect(t.desktop.got).toHaveLength(1);
    expect(t.log().decisions.map((d) => d.outcome)).toEqual(['spoke', 'gated', 'gated']);
  });

  it('rejects a remark that states a time not in the facts', async () => {
    const t = setup({ reply: 'SPEAK: Your meeting is at 9:45.' });
    const p = t.build();
    p.interacted('desktop');
    await p.activity(APP);

    expect(t.desktop.got).toEqual([]);
    expect(t.log().decisions[0]).toMatchObject({ outcome: 'rejected', remark: 'Your meeting is at 9:45.' });
  });

  it('logs a mute as dismissed with the subject muted, and an unanswered remark as ignored', async () => {
    const t = setup();
    const p = t.build();
    p.interacted('desktop');
    await p.activity(APP);
    p.respond(t.desktop.got[0]!.id, 'mute');
    p.respond(t.desktop.got[0]!.id, 'ack');

    expect(t.log().decisions[0]!.response).toBe('dismissed');
    expect(t.log().mutedSubjects).toEqual(['com.example.app']);
    expect(t.state().missedStreak).toBe(1);

    const u = setup();
    const q = u.build();
    q.interacted('desktop');
    await q.activity(APP);
    u.advance(REMARK_ANSWER_MS);

    expect(u.log().decisions[0]!.response).toBe('ignored');
    expect(u.state().missedStreak).toBe(1);
  });

  it('records an acknowledgement and resets the streak', async () => {
    const t = setup();
    const p = t.build();
    p.interacted('desktop');
    await p.activity(APP);
    p.respond(t.desktop.got[0]!.id, 'ack');

    expect(t.log().decisions[0]!.response).toBe('acknowledged');
    expect(t.log().entries[0]).toMatchObject({ outcome: 'acknowledged', remark: 'Heads up.' });
    expect(t.state().missedStreak).toBe(0);
  });

  it('is unavailable when no surface is attached', async () => {
    const t = setup();
    const p = createPresence(t.deps);
    await p.activity(APP);
    expect(t.log().decisions[0]).toMatchObject({ outcome: 'unavailable', reason: 'No surface to speak on.' });
  });
});
