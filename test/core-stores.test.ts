/**
 * navi-core stores on a configurable data directory (NAV-120). They read the files the desktop
 * app writes today, as-is, and write them back to the same directory.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dataDir } from '../src/core/paths.js';
import {
  createCalendarCacheStore,
  createEmotionStore,
  createInterruptionStore,
  createOutcomeLogStore,
  createMemoryStore,
  createNotesStore,
  createSettingsStore,
} from '../src/core/stores/index.js';
import { EMPTY_CACHE } from '../src/shared/calendar.js';
import { INITIAL_INTERRUPTION_STATE, remarkMade } from '../src/shared/interruption.js';
import { EMPTY_OUTCOME_LOG, muteSubject } from '../src/shared/outcome-log.js';
import { evaluate, makeState, NEW_NAVI } from '../src/shared/emotion.js';
import { NOT_STUCK } from '../src/shared/checkin.js';
import { NOT_RESTLESS } from '../src/shared/restless.js';
import { coerceMemory, EMPTY, remember } from '../src/shared/memory.js';
import { addNote } from '../src/shared/notes.js';
import { coerce, DEFAULTS } from '../src/shared/settings.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'navi-core-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const read = (name: string): unknown => JSON.parse(readFileSync(join(dir, name), 'utf8'));
const write = (name: string, value: unknown): void => writeFileSync(join(dir, name), JSON.stringify(value, null, 2));

describe('dataDir', () => {
  it('returns NAVI_DATA_DIR when set', () => {
    expect(dataDir({ env: { NAVI_DATA_DIR: '/var/lib/navi' }, platform: 'linux', home: '/h' })).toBe('/var/lib/navi');
  });
  it('defaults per platform when unset', () => {
    expect(dataDir({ env: {}, platform: 'darwin', home: '/Users/a' })).toBe('/Users/a/Library/Application Support/navi-core');
    expect(dataDir({ env: { XDG_DATA_HOME: '/x' }, platform: 'linux', home: '/home/a' })).toBe('/x/navi-core');
    expect(dataDir({ env: {}, platform: 'linux', home: '/home/a' })).toBe('/home/a/.local/share/navi-core');
  });
});

describe('emotion and memory stores', () => {
  const T0 = 1_800_000_000_000;
  const HOUR = 60 * 60 * 1000;

  it('load files in today\'s format unchanged', () => {
    const emotion = evaluate(makeState({ courage: 3, wisdom: -5, loveScore: 42, at: T0 }), { askedQuestion: true }).state;
    write('emotion.json', emotion);
    const memory = remember(EMPTY, 'likes tea', 1000);
    write('memory.json', memory);

    expect(createEmotionStore(dir, () => T0).load()).toEqual(emotion);
    expect(createMemoryStore(dir, () => 1000).load()).toEqual(coerceMemory(memory));
  });

  it('load an emotion file from the old shape without crashing', () => {
    // Before the redesign: no levels, no timestamp, a confidence score and a "serenity" label.
    write('emotion.json', { courage: 12, wisdom: -5, power: 30, emotion: 'serenity', loveScore: 42, relationshipLevel: 'acquaintance', confidence: 20 });
    const state = createEmotionStore(dir, () => T0).load();
    expect(state).toMatchObject({
      courage: 10,
      wisdom: -5,
      power: 10,
      levels: { courage: 'high', wisdom: 'low', power: 'high' },
      emotion: 'curiosity',
      loveScore: 42,
      // Nobody knows how long the old file sat, so drift starts counting from this first load.
      at: T0,
    });
    expect(state).not.toHaveProperty('confidence');
  });

  it('start a new, shy Navi and EMPTY memory when files are missing', () => {
    expect(createEmotionStore(dir, () => T0).load()).toEqual({ ...NEW_NAVI, at: T0 });
    expect(createMemoryStore(dir).load()).toEqual(EMPTY);
    expect(createNotesStore(dir).load()).toEqual({ notes: [] });
    expect(createSettingsStore(dir, {}).load()).toEqual(DEFAULTS);
  });

  it('write back to the same directory and a fresh instance reads it', () => {
    const emotion = createEmotionStore(dir, () => T0);
    const { state } = emotion.record({ asked: false, manner: 'kind' });
    const memory = createMemoryStore(dir);
    const saved = memory.save(remember(EMPTY, 'likes tea', 1000, { core: true }));

    // The remembered manner is saved beside the state, in the same file (emotions.md §6).
    expect(read('emotion.json')).toEqual({ ...state, manner: 'k', spokeAt: T0, needs: [], usualMs: 24 * 60 * 60 * 1000, leftMood: 2, bids: { lastAt: null, unanswered: 0, day: '', today: 0 }, stuck: NOT_STUCK, wonder: { open: null, day: '', today: 0 }, hurt: 0, restless: { ...NOT_RESTLESS, love: state.loveScore - NEW_NAVI.loveScore } });
    expect(read('memory.json')).toEqual(saved);
    expect(createEmotionStore(dir, () => T0).load()).toEqual(state);
    expect(createMemoryStore(dir).load()).toEqual(saved);
    expect(state).toEqual(evaluate(NEW_NAVI, { asked: false, manner: 'kind' }, T0).state);
  });

  it('drift by the clock while closed, and on every read while open', () => {
    let now = T0;
    write('emotion.json', makeState({ courage: -8, loveScore: 300, at: T0 }));

    // Reopened a day later: a friend has recovered on her own.
    now = T0 + 24 * HOUR;
    const reopened = createEmotionStore(dir, () => now);
    expect(reopened.load().courage).toBeCloseTo(3 - 11 / 16);
    expect(reopened.load().emotion).toBe('happiness');

    // Still open six hours on: the same store keeps drifting.
    now += 6 * HOUR;
    expect(reopened.load().courage).toBeCloseTo(3 - 11 / 32);
    expect(reopened.load().loveScore).toBe(300);
  });

  it('keep the remembered manner across a restart, and count only exchanges that were read', () => {
    const emotion = createEmotionStore(dir, () => T0);
    expect(emotion.manner()).toBe('');
    emotion.record({ manner: 'kind' });
    emotion.record({ manner: 'neutral' });
    emotion.record({ manner: 'mean' });
    // Liked / not liked and a new connector are not messages.
    emotion.record({ approved: true });
    emotion.record({ skillAdded: true });
    expect(emotion.manner()).toBe('knm');
    expect(createEmotionStore(dir, () => T0).manner()).toBe('knm');
  });

  it('remember when they last spoke, across a restart, and not for a press of liked', () => {
    let t = T0;
    const emotion = createEmotionStore(dir, () => t);
    expect(emotion.spokeAt()).toBeNull();
    emotion.record({ asked: false, manner: 'neutral' });
    t = T0 + 5000;
    emotion.record({ approved: true });
    emotion.record({ skillAdded: true });
    expect(emotion.spokeAt()).toBe(T0);
    expect(createEmotionStore(dir, () => t).spokeAt()).toBe(T0);
    emotion.reset();
    expect(emotion.spokeAt()).toBeNull();
  });

  it('wipe the remembered manner on reset', () => {
    const emotion = createEmotionStore(dir, () => T0);
    emotion.record({ manner: 'mean' });
    emotion.reset();
    expect(emotion.manner()).toBe('');
    expect(read('emotion.json')).toEqual({ ...NEW_NAVI, at: T0, manner: '', spokeAt: null, needs: [], usualMs: 24 * 60 * 60 * 1000, leftMood: 1, bids: { lastAt: null, unanswered: 0, day: '', today: 0 }, stuck: NOT_STUCK, wonder: { open: null, day: '', today: 0 }, hurt: 0, restless: NOT_RESTLESS });
    expect(createEmotionStore(dir, () => T0).manner()).toBe('');
  });

  it('load a state saved before the manner record with an empty one', () => {
    write('emotion.json', makeState({ courage: 3, loveScore: 42, at: T0 }));
    const emotion = createEmotionStore(dir, () => T0);
    expect(emotion.manner()).toBe('');
    expect(emotion.load().loveScore).toBe(42);
    // And a damaged record is an empty one, not a crash.
    write('emotion.json', { ...makeState({ at: T0 }), manner: { kind: 3 } });
    expect(createEmotionStore(dir, () => T0).manner()).toBe('');
  });

  it('reset to the shy start', () => {
    const emotion = createEmotionStore(dir, () => T0);
    emotion.record({ skillAdded: true, asked: false });
    expect(emotion.reset()).toEqual({ ...NEW_NAVI, at: T0 });
    expect(createEmotionStore(dir, () => T0).load()).toEqual({ ...NEW_NAVI, at: T0 });
  });

  it('keep no cache shared between instances', () => {
    const a = createEmotionStore(dir, () => T0);
    const other = mkdtempSync(join(tmpdir(), 'navi-core-'));
    try {
      a.record({ manner: 'kind' });
      expect(createEmotionStore(other, () => T0).load()).toEqual({ ...NEW_NAVI, at: T0 });
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });
});

describe('notes store', () => {
  it('round-trips through the directory', () => {
    const notes = createNotesStore(dir);
    const saved = notes.save(addNote({ notes: [] }, 'buy milk', [], 1000).store);
    expect(read('notes.json')).toEqual(saved);
    expect(createNotesStore(dir).load()).toEqual(saved);
  });
});

describe('settings store', () => {
  it('loads a stored settings.json unchanged', () => {
    write('settings.json', { ...DEFAULTS, openaiApiKey: 'sk-disk' });
    expect(createSettingsStore(dir, {}).load()).toEqual(coerce({ ...DEFAULTS, openaiApiKey: 'sk-disk' }));
  });

  it('lets OPENAI_API_KEY win and never writes it to disk', () => {
    write('settings.json', { ...DEFAULTS, openaiApiKey: 'sk-disk' });
    const store = createSettingsStore(dir, { OPENAI_API_KEY: 'sk-env' });
    expect(store.load().openaiApiKey).toBe('sk-env');

    const saved = store.save({});
    expect(saved.openaiApiKey).toBe('sk-env');
    const onDisk = readFileSync(join(dir, 'settings.json'), 'utf8');
    expect(onDisk).not.toContain('sk-env');
    expect(createSettingsStore(dir, { OPENAI_API_KEY: 'sk-env' }).load().openaiApiKey).toBe('sk-env');
  });

  it('does not write the env key when a caller saves what load() returned', () => {
    const store = createSettingsStore(dir, { OPENAI_API_KEY: 'sk-env' });
    store.save(store.load());
    expect(readFileSync(join(dir, 'settings.json'), 'utf8')).not.toContain('sk-env');
  });

  it('does not write the env key when there was no stored one', () => {
    const store = createSettingsStore(dir, { OPENAI_API_KEY: 'sk-env' });
    store.save({});
    expect(readFileSync(join(dir, 'settings.json'), 'utf8')).not.toContain('sk-env');
  });
});

describe('presence stores', () => {
  it('interruption state survives a reload', () => {
    const state = remarkMade(INITIAL_INTERRUPTION_STATE, 1_000, 'cal:1');
    createInterruptionStore(dir).save(state);
    expect(read('interruption.json')).toEqual(state);
    expect(createInterruptionStore(dir).load()).toEqual(state);
    expect(createInterruptionStore(join(dir, 'none')).load()).toEqual(INITIAL_INTERRUPTION_STATE);
  });

  it('the outcome log survives a reload', () => {
    const log = muteSubject(EMPTY_OUTCOME_LOG, 'cal:1');
    createOutcomeLogStore(dir).save(log);
    expect(createOutcomeLogStore(dir).load().mutedSubjects).toEqual(['cal:1']);
  });

  it('the calendar cache survives a reload and clear removes it', () => {
    const cache = { ...EMPTY_CACHE, syncToken: 'tok' };
    const store = createCalendarCacheStore(dir);
    store.save(cache);
    expect(createCalendarCacheStore(dir).load().syncToken).toBe('tok');
    store.clear();
    expect(createCalendarCacheStore(dir).load()).toEqual(EMPTY_CACHE);
  });
});
