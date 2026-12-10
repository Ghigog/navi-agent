/**
 * Moments (`shared/moments.ts`): what she watched go by while they were quiet, said once on their
 * return. Tricks (`shared/tricks.ts`): what worked for a request, kept and handed back.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTricksStore } from '../src/core/stores/tricks-store.js';
import { behaviourLine } from '../src/prompt/behaviour.js';
import { MAX_MOMENTS, momentsLine, NOT_WATCHING, told, watch, type Watching } from '../src/shared/moments.js';
import {
  alike, coerceTricks, findTrick, forgetTrick, isTrick, learnTrick, MAX_TRICKS, trickAsked, trickLine, trickText, useTrick,
} from '../src/shared/tricks.js';

const MIN = 60_000;
const T0 = 1_800_000_000_000;

/** Reports every 30 seconds for `minutes`, in one app. */
function stay(w: Watching, from: number, minutes: number, app?: string, title?: string): { w: Watching; at: number } {
  let at = from;
  for (let i = 0; i <= minutes * 2; i++) {
    at = from + i * 30_000;
    w = watch(w, { at, idleMs: 0, ...(app !== undefined ? { app } : {}), ...(title !== undefined ? { title } : {}) });
  }
  return { w, at };
}

describe('moments', () => {
  it('keeps a long stretch and lets a short one go', () => {
    let { w, at } = stay(NOT_WATCHING, T0, 45, 'Godot', 'player.gd');
    ({ w, at } = stay(w, at + 30_000, 4, 'Safari'));
    ({ w, at } = stay(w, at + 30_000, 1, 'Notes'));
    expect(w.moments.map((m) => m.app)).toEqual(['Godot']);
    expect(momentsLine(w, at)).toBe('While they were quiet you saw them in Godot for 45 minutes (window "player.gd").');
  });

  it('counts the stretch under way once it is long, and says several in order', () => {
    let { w, at } = stay(NOT_WATCHING, T0, 120, 'Godot');
    ({ w, at } = stay(w, at + 30_000, 20, 'Safari', 'Flights to "Lisbon"'));
    expect(momentsLine(w, at)).toBe("While they were quiet you saw them in Godot for 2 hours, then Safari for 20 minutes (window \"Flights to 'Lisbon'\").");
  });

  it('ends a stretch when nobody was watching, or nothing was in front', () => {
    let { w, at } = stay(NOT_WATCHING, T0, 15, 'Godot');
    // An hour with no reports, then the same app: two stretches, not one of 80 minutes.
    ({ w, at } = stay(w, at + 60 * MIN, 5, 'Godot'));
    expect(w.moments).toHaveLength(1);
    expect(w.moments[0]?.ms).toBe(15 * MIN);
    w = watch(w, { at: at + 30_000, idleMs: 0 });
    expect(w.current).toBeNull();
  });

  it('is said once, keeps only a few, and lets a day-old one go', () => {
    let w: Watching = NOT_WATCHING;
    let at = T0;
    for (let i = 0; i < MAX_MOMENTS + 2; i++) ({ w, at } = stay(w, at + 30_000, 12, `App${i}`));
    w = watch(w, { at: at + 30_000, idleMs: 0 });
    expect(w.moments).toHaveLength(MAX_MOMENTS);
    expect(w.moments.at(-1)?.app).toBe(`App${MAX_MOMENTS + 1}`);
    expect(momentsLine(w, at + 25 * 60 * MIN)).toBe('');
    expect(momentsLine(told(w), at)).toBe('');
    expect(momentsLine(NOT_WATCHING, T0)).toBe('');
  });
});

describe('tricks', () => {
  const QUIT_ALL = trickText('Close all my windows.', [{ name: 'quit_app', args: { name: 'all' } }]);

  it('keeps what they asked and what she called', () => {
    expect(QUIT_ALL).toBe('For "Close all my windows" this worked: quit_app(name: all).');
    expect(isTrick(QUIT_ALL)).toBe(true);
    expect(trickAsked(QUIT_ALL)).toBe('Close all my windows');
    expect(trickText('do "it"', [{ name: 'open_app', args: { name: 'Notes', deep: { x: 1 } } }, { name: 'look', args: {} }]))
      .toBe("For \"do 'it'\" this worked: open_app(name: Notes), then look().");
  });

  it('keeps nothing for no calls, a long run, or no words', () => {
    expect(trickText('x', [])).toBe('');
    expect(trickText('', [{ name: 'look', args: {} }])).toBe('');
    expect(trickText('x', Array.from({ length: 4 }, () => ({ name: 'look', args: {} })))).toBe('');
    expect(isTrick('They like tea.')).toBe(false);
  });

  it('is handed back only for a request that shares most of its words', () => {
    expect(alike('close all my windows', 'Close all my windows')).toBe(1);
    expect(findTrick('please close all windows', [QUIT_ALL])).toBe(QUIT_ALL);
    // One shared verb is not the same wish.
    expect(findTrick('close Safari', [QUIT_ALL])).toBeUndefined();
    expect(findTrick('open my windows blinds', [QUIT_ALL])).toBeUndefined();
    expect(findTrick('close all my windows', ['They like tea.'])).toBeUndefined();
  });

  it('shows her the request it came from, so she can tell them apart', () => {
    expect(trickLine(QUIT_ALL)).toBe(`You have done this before. ${QUIT_ALL} Maybe it will work again.`);
    expect(trickLine(QUIT_ALL, true)).toBe(`You have done this before. ${QUIT_ALL}`);
    const levels = { courage: 'high', wisdom: 'high', power: 'high' } as const;
    expect(behaviourLine({ levels, type: 'request', trick: trickLine(QUIT_ALL) })).toBe(trickLine(QUIT_ALL));
    expect(behaviourLine({ levels, type: 'chat', trick: trickLine(QUIT_ALL) })).toBe('');
  });

  it('keeps one per request, the most recently used, and forgets on demand', () => {
    const newer = trickText('close all my windows', [{ name: 'close_window', args: { app: 'all' } }]);
    let list = learnTrick(learnTrick([], QUIT_ALL, 1), newer, 2);
    expect(list.map((t) => t.text)).toEqual([newer]);
    expect(useTrick(list, 'close all my windows', 9)?.tricks[0]?.at).toBe(9);
    expect(useTrick(list, 'sing', 9)).toBeUndefined();
    expect(forgetTrick(list, newer)).toEqual([]);
    for (let i = 0; i < MAX_TRICKS + 5; i++) list = learnTrick(list, trickText(`open thing number ${i}`, [{ name: 'open_app', args: { name: `a${i}` } }]), 10 + i);
    expect(list).toHaveLength(MAX_TRICKS);
    expect(coerceTricks([...list, { text: 'not a trick', at: 1 }, null])).toHaveLength(MAX_TRICKS);
    expect(coerceTricks('nope')).toEqual([]);
  });

  describe('the store', () => {
    let dir: string;
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'navi-tricks-')); });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    it('learns, finds across a restart, and forgets', () => {
      const store = createTricksStore(dir, () => T0);
      expect(store.find('close all my windows')).toBeUndefined();
      store.learn(QUIT_ALL);
      expect(createTricksStore(dir).find('close all my windows')).toEqual({ text: QUIT_ALL, confirmed: false });
      store.confirm(QUIT_ALL);
      expect(createTricksStore(dir).find('close all my windows')).toEqual({ text: QUIT_ALL, confirmed: true });
      // Done again exactly the same way, it stays confirmed; done differently, it is new.
      store.learn(QUIT_ALL);
      expect(createTricksStore(dir).find('close all my windows')?.confirmed).toBe(true);
      store.learn('For "close all my windows" this worked: quit_app(name: everything).');
      expect(createTricksStore(dir).find('close all my windows')?.confirmed).toBe(false);
      store.forget('For "close all my windows" this worked: quit_app(name: everything).');
      expect(createTricksStore(dir).list()).toEqual([]);
    });
  });
});
