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
  createEmotionStore,
  createMemoryStore,
  createNotesStore,
  createSettingsStore,
} from '../src/core/stores/index.js';
import { coerceState, evaluate, NEUTRAL } from '../src/shared/emotion.js';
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
  it('load files in today\'s format unchanged', () => {
    const emotion = { ...NEUTRAL, courage: 12, wisdom: -5, power: 30, loveScore: 42 };
    write('emotion.json', emotion);
    const memory = remember(EMPTY, 'likes tea', 1000);
    write('memory.json', memory);

    expect(createEmotionStore(dir).load()).toEqual(coerceState(emotion));
    expect(createMemoryStore(dir).load()).toEqual(coerceMemory(memory));
  });

  it('start from NEUTRAL and EMPTY when files are missing', () => {
    expect(createEmotionStore(dir).load()).toEqual(NEUTRAL);
    expect(createMemoryStore(dir).load()).toEqual(EMPTY);
    expect(createNotesStore(dir).load()).toEqual({ notes: [] });
    expect(createSettingsStore(dir, {}).load()).toEqual(DEFAULTS);
  });

  it('write back to the same directory and a fresh instance reads it', () => {
    const emotion = createEmotionStore(dir);
    const { state } = emotion.record({ sentiment: 'kind' });
    const memory = createMemoryStore(dir);
    const saved = memory.save(remember(EMPTY, 'likes tea', 1000));

    expect(read('emotion.json')).toEqual(state);
    expect(read('memory.json')).toEqual(saved);
    expect(createEmotionStore(dir).load()).toEqual(state);
    expect(createMemoryStore(dir).load()).toEqual(saved);
    expect(state).toEqual(evaluate(NEUTRAL, { sentiment: 'kind' }).state);
  });

  it('keep no cache shared between instances', () => {
    const a = createEmotionStore(dir);
    const other = mkdtempSync(join(tmpdir(), 'navi-core-'));
    try {
      a.record({ sentiment: 'kind' });
      expect(createEmotionStore(other).load()).toEqual(NEUTRAL);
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
