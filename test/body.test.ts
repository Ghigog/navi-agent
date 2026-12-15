import { describe, expect, it } from 'vitest';
import { bodyState, DAZE_MS, INITIAL_BODY, reduceBody, type BodyModel } from '../src/shared/body.js';
import { IDLE_PARAMS, lookDirection, stepBody, targetFor, wobble, type BodyParams } from '../src/shared/body-motion.js';
import type { WireEvent } from '../src/shared/protocol.js';

const run = (events: Array<[WireEvent, number]>): { model: BodyModel; trail: string[] } => {
  let model = INITIAL_BODY;
  const trail: string[] = [];
  for (const [event, at] of events) {
    model = reduceBody(model, event, at);
    trail.push(bodyState(model, at));
  }
  return { model, trail };
};

const warming = { type: 'presence', state: 'warming' } as WireEvent;
const ready = { type: 'presence', state: 'ready' } as WireEvent;
const start = { type: 'start' } as WireEvent;
const delta = { type: 'delta', text: 'Hi' } as WireEvent;
const done = { type: 'done', text: 'Hi', cancelled: false } as WireEvent;
const tool = (name: string, s: 'start' | 'ok' | 'fail'): WireEvent => ({ type: 'tool', name, state: s });
const state = (s: 'asleep' | 'waking' | 'dazed' | 'busy'): WireEvent =>
  ({ type: 'state', state: s, kind: s === 'dazed' ? 'muddled' : 'unknown' }) as WireEvent;

describe('body state reducer', () => {
  it('warming then ready: waking, then idle', () => {
    expect(run([[warming, 0], [ready, 5]]).trail).toEqual(['waking', 'idle']);
  });

  it('a long cold start stays waking however long it takes', () => {
    const { model } = run([[warming, 0]]);
    expect(bodyState(model, 10 * 60_000)).toBe('waking');
  });

  it('start to first text: thinking, then idle; done also ends it', () => {
    expect(run([[start, 0], [delta, 1], [done, 2]]).trail).toEqual(['thinking', 'idle', 'idle']);
    expect(run([[start, 0], [done, 2]]).trail).toEqual(['thinking', 'idle']);
  });

  it('the look tool is looking from start to end, and not for other tools', () => {
    expect(run([[start, 0], [tool('look', 'start'), 1], [tool('look', 'ok'), 2]]).trail).toEqual(['thinking', 'looking', 'thinking']);
    expect(run([[tool('notes', 'start'), 0]]).trail).toEqual(['idle']);
    expect(run([[tool('look', 'start'), 0], [tool('look', 'start'), 1], [tool('look', 'ok'), 2]]).trail).toEqual(['looking', 'looking', 'looking']);
  });

  it('asleep until ready, waking in between when core says so', () => {
    expect(run([[state('asleep'), 0], [warming, 1], [ready, 2]]).trail).toEqual(['asleep', 'asleep', 'idle']);
    expect(run([[state('asleep'), 0], [state('waking'), 1], [ready, 2]]).trail).toEqual(['asleep', 'waking', 'idle']);
  });

  it('falling asleep mid-turn ends the turn and the look', () => {
    const { trail } = run([[start, 0], [tool('look', 'start'), 1], [state('asleep'), 2]]);
    expect(trail).toEqual(['thinking', 'looking', 'asleep']);
  });

  it('muddled: dazed for a moment, then back to idle by itself', () => {
    const { model, trail } = run([[start, 0], [state('dazed'), 100]]);
    expect(trail).toEqual(['thinking', 'dazed']);
    expect(bodyState(model, 100 + DAZE_MS - 1)).toBe('dazed');
    expect(bodyState(model, 100 + DAZE_MS)).toBe('idle');
  });

  it('busy changes nothing, and unrelated events are ignored', () => {
    const model = reduceBody(INITIAL_BODY, state('busy'), 0);
    expect(model).toBe(INITIAL_BODY);
    expect(reduceBody(model, { type: 'emotion', emotion: 'x', tint: { r: 1, g: 2, b: 3 } } as unknown as WireEvent, 1)).toBe(model);
  });
});

describe('body motion is continuous across state changes', () => {
  const states = ['idle', 'asleep', 'waking', 'thinking', 'looking', 'dazed'] as const;
  const keys: Array<keyof BodyParams> = ['opacity', 'dim', 'wingRate', 'wingOpen', 'breathRate', 'lookX', 'lookY'];
  const FRAME = 1000 / 60;

  it('no channel jumps by more than a sliver in one frame, for any change of state, even mid-transition', () => {
    for (const reduced of [false, true]) {
      for (const from of states) {
        for (const to of states) {
          let p: BodyParams = IDLE_PARAMS;
          const look = { x: 1, y: 0 };
          for (let i = 0; i < 240; i++) p = stepBody(p, targetFor(from, look, reduced), FRAME, from);
          for (let i = 0; i < 90; i++) {
            const next = stepBody(p, targetFor(to, look, reduced), FRAME, to);
            // A frame closes at most a tenth of the gap to the target: a glide, never a jump.
            for (const k of keys) expect(Math.abs(next[k] - p[k])).toBeLessThanOrEqual(0.1 * Math.abs(targetFor(to, look, reduced)[k] - p[k]) + 1e-12);
            p = next;
          }
        }
      }
    }
  });

  it('is frame-rate independent and never overshoots its target', () => {
    const target = targetFor('asleep', null, false);
    let a: BodyParams = IDLE_PARAMS;
    let b: BodyParams = IDLE_PARAMS;
    for (let i = 0; i < 60; i++) a = stepBody(a, target, 1000 / 60, 'asleep');
    for (let i = 0; i < 6; i++) b = stepBody(b, target, 1000 / 6, 'asleep');
    expect(a.opacity).toBeCloseTo(b.opacity, 6);
    expect(a.opacity).toBeGreaterThan(target.opacity);
    expect(stepBody(IDLE_PARAMS, target, 1e9, 'asleep').opacity).toBeCloseTo(target.opacity, 9);
  });

  it('the daze wobble is zero where it starts and ends, and visible between', () => {
    expect(wobble(0)).toEqual({ dx: 0, tilt: 0 });
    expect(wobble(DAZE_MS)).toEqual({ dx: 0, tilt: 0 });
    expect(Math.abs(wobble(1).dx)).toBeLessThan(0.01);
    expect(Math.abs(wobble(DAZE_MS - 1).dx)).toBeLessThan(0.01);
    const peak = Math.max(...Array.from({ length: DAZE_MS }, (_, i) => Math.abs(wobble(i).dx)));
    expect(peak).toBeGreaterThan(1);
  });

  it('reduced motion changes tint and opacity only', () => {
    for (const s of states) {
      const t = targetFor(s, { x: 1, y: 0 }, true);
      expect(t.wingRate).toBe(IDLE_PARAMS.wingRate);
      expect(t.wingOpen).toBe(IDLE_PARAMS.wingOpen);
      expect(t.breathRate).toBe(IDLE_PARAMS.breathRate);
      expect(t.lookX).toBe(0);
    }
    const asleep = targetFor('asleep', null, true);
    expect(asleep.opacity).toBeLessThan(1);
    expect(asleep.dim).toBeGreaterThan(0);
  });

  it('asleep is dim with wings folded and slow; thinking beats faster than idle', () => {
    const asleep = targetFor('asleep', null, false);
    expect(asleep.wingOpen).toBe(0);
    expect(asleep.wingRate).toBeLessThan(1);
    expect(targetFor('thinking', null, false).wingRate).toBeGreaterThan(1);
  });

  it('looks toward the cursor, or the screen centre without one', () => {
    expect(lookDirection({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 99 })).toEqual({ x: 1, y: 0 });
    expect(lookDirection({ x: 0, y: 0 }, null, { x: 0, y: 5 })).toEqual({ x: 0, y: 1 });
    expect(lookDirection({ x: 3, y: 3 }, { x: 3, y: 3 }, { x: 0, y: 0 })).toBeNull();
    expect(targetFor('looking', { x: 0, y: 1 }, false).lookY).toBe(1);
    expect(targetFor('idle', { x: 0, y: 1 }, false).lookY).toBe(0);
  });
});

describe('her model out of memory, and a Mac with little room', () => {
  it('looks asleep while unloaded, waking while it loads, and drowsy short of full room', () => {
    let m = reduceBody(INITIAL_BODY, { type: 'presence', state: 'unloaded' }, 0);
    expect(bodyState(m, 0)).toBe('asleep');
    m = reduceBody(m, { type: 'presence', state: 'warming' }, 0);
    expect(bodyState(m, 0)).toBe('waking');
    m = reduceBody(m, { type: 'presence', state: 'ready' }, 0);
    expect(bodyState(m, 0)).toBe('idle');
    m = reduceBody(m, { type: 'room', level: 'tired' }, 0);
    expect(m.drowsy).toBe(true);
    expect(reduceBody(m, { type: 'room', level: 'full' }, 0).drowsy).toBe(false);
  });
});
