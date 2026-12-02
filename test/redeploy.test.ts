/**
 * A redeploy resets her emotions and memories; a restart of the same build keeps them
 * (emotions.md § 10). Driven on a temp data directory with the real stores.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BUILD_STAMP, DEV_STAMP } from '../src/core/build-stamp.js';
import { readStamp, resetOnRedeploy, STAMP_FILE } from '../src/core/redeploy.js';
import { createEmotionStore, createMemoryStore, createSessionStore } from '../src/core/stores/index.js';
import { EMPTY, remember } from '../src/shared/memory.js';

let dir: string;
let fresh: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'navi-redeploy-'));
  fresh = mkdtempSync(join(tmpdir(), 'navi-redeploy-fresh-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(fresh, { recursive: true, force: true });
});

const bytes = (name: string): string => readFileSync(join(dir, name), 'utf8');
const write = (name: string, value: unknown): void => writeFileSync(join(dir, name), JSON.stringify(value, null, 2));

/** What a new Navi is, by whatever the emotion store says today. */
// A fixed clock: the store drifts her on every read, so two reads a millisecond apart differ.
const clock = (): number => 1_796_000_000_000;
const newNavi = (): unknown => createEmotionStore(fresh, clock).load();

/** A data directory she has lived in: a mood, memories, a kept session, and things that are not hers. */
function livedIn(): Record<string, string> {
  write('emotion.json', { ...(newNavi() as object), courage: 12, wisdom: -5, power: 30, loveScore: 42 });
  write('memory.json', remember(EMPTY, 'likes tea', 1000, { core: true }));
  createSessionStore(dir).add(['user: hello', 'navi: hi']);
  write('settings.json', { provider: 'openai', model: 'some-model', apiKey: 'k' });
  write('mcp.json', [{ name: 'files', command: 'node', args: ['server.js'] }]);
  write('notes.json', { notes: [{ id: 'n1', text: 'buy milk', tags: [], created: 1 }] });
  write('goals.json', { goals: [], skills: [{ name: 'a skill' }] });
  mkdirSync(join(dir, 'diagnostics'), { recursive: true });
  const kept: Record<string, string> = {};
  for (const name of ['settings.json', 'mcp.json', 'notes.json', 'goals.json']) kept[name] = bytes(name);
  return kept;
}

/** As core start-up does it: stores made, nothing loaded, then the check. */
function start(stamp: string) {
  const emotion = createEmotionStore(dir, clock);
  const memory = createMemoryStore(dir);
  const sessions = createSessionStore(dir);
  const result = resetOnRedeploy({ dir, stamp, emotion, memory, sessions });
  return { result, emotion, memory, sessions };
}

describe('resetOnRedeploy', () => {
  it('changes nothing when the stamp is the one last seen', () => {
    livedIn();
    write(STAMP_FILE, { stamp: 'build-a' });
    const before = { emotion: bytes('emotion.json'), memory: bytes('memory.json'), stamp: bytes(STAMP_FILE) };

    const { result, memory, sessions } = start('build-a');

    expect(result).toBe('same');
    expect(bytes('emotion.json')).toBe(before.emotion);
    expect(bytes('memory.json')).toBe(before.memory);
    expect(bytes(STAMP_FILE)).toBe(before.stamp);
    expect(memory.load().facts).toHaveLength(1);
    expect(sessions.list()).toHaveLength(1);
  });

  it('starts her new when the stamp differs, and records the new stamp', () => {
    livedIn();
    write(STAMP_FILE, { stamp: 'build-a' });

    const { result, emotion, memory, sessions } = start('build-b');

    expect(result).toBe('reset');
    expect(emotion.load()).toEqual(newNavi());
    expect(memory.load()).toEqual(EMPTY);
    expect(sessions.list()).toEqual([]);
    expect(readStamp(dir)).toBe('build-b');
    // And on disk, for the next process: a restart of build-b finds her new and leaves her be.
    expect(createEmotionStore(dir, clock).load()).toEqual(newNavi());
    expect(createMemoryStore(dir).load()).toEqual(EMPTY);
    expect(createSessionStore(dir).list()).toEqual([]);
    expect(start('build-b').result).toBe('same');
  });

  it('wipes the remembered manner with her emotions, and a restart keeps it (emotions.md §6)', () => {
    livedIn();
    write('emotion.json', { ...(newNavi() as object), loveScore: -50, manner: 'mmmmmm' });
    write(STAMP_FILE, { stamp: 'build-a' });

    expect(start('build-a').emotion.manner()).toBe('mmmmmm');
    expect(start('build-b').emotion.manner()).toBe('');
    expect(createEmotionStore(dir, clock).manner()).toBe('');
  });

  it('treats a missing stamp file as a different build', () => {
    livedIn();
    expect(existsSync(join(dir, STAMP_FILE))).toBe(false);

    const { result, emotion, memory, sessions } = start('build-a');

    expect(result).toBe('reset');
    expect(emotion.load()).toEqual(newNavi());
    expect(memory.load()).toEqual(EMPTY);
    expect(sessions.list()).toEqual([]);
    expect(readStamp(dir)).toBe('build-a');
  });

  it('treats an unreadable stamp file as a different build', () => {
    livedIn();
    writeFileSync(join(dir, STAMP_FILE), 'not json');
    expect(start('build-a').result).toBe('reset');
    expect(readStamp(dir)).toBe('build-a');
  });

  it('leaves settings, connectors, notes and goals alone when it wipes', () => {
    const kept = livedIn();
    write(STAMP_FILE, { stamp: 'build-a' });

    expect(start('build-b').result).toBe('reset');

    for (const [name, before] of Object.entries(kept)) expect(bytes(name)).toBe(before);
    expect(existsSync(join(dir, 'diagnostics'))).toBe(true);
  });

  it('writes the stamp into a data directory that does not exist yet', () => {
    rmSync(dir, { recursive: true, force: true });
    expect(start('build-a').result).toBe('reset');
    expect(readStamp(dir)).toBe('build-a');
  });

  it('does nothing at all on a run from source', () => {
    livedIn();
    write(STAMP_FILE, { stamp: 'build-a' });
    const before = { emotion: bytes('emotion.json'), memory: bytes('memory.json') };

    const { result, sessions } = start(DEV_STAMP);

    expect(result).toBe('dev');
    expect(bytes('emotion.json')).toBe(before.emotion);
    expect(bytes('memory.json')).toBe(before.memory);
    expect(sessions.list()).toHaveLength(1);
    // The deployed build's stamp is still there, so going back to that build keeps her too.
    expect(readStamp(dir)).toBe('build-a');
  });

  it('is a run from source under the tests', () => {
    expect(BUILD_STAMP).toBe(DEV_STAMP);
  });
});
