/**
 * Where her brain lives, and what leaves this computer (NAV-165): the speed check with a scripted
 * provider (no model is ever run), `model:info` never carrying a key, and the statement of what
 * leaves the computer for each combination.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BRAIN_CHECK_PROMPT } from '../src/agent/brain-check.js';
import { createQueries } from '../src/core/queries.js';
import {
  createCalendarCacheStore, createEmotionStore, createMemoryStore, createNotesStore, createOutcomeLogStore, createSettingsStore,
} from '../src/core/stores/index.js';
import {
  brainChoicePatch, brainHome, brainStatement, describeBrainCheck, leaveIds, modelFieldsReadOnly, modelInfoOf, seenValue, TOO_SLOW_COPY,
  unseenLeaves, type BrainCheckResult, type BrainFacts, type ModelInfo,
} from '../src/shared/brain.js';
import { PROVIDERS } from '../src/shared/providers.js';
import { DEFAULTS, type Settings } from '../src/shared/settings.js';
import { fakeProvider, textEvent } from './fake-provider.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'navi-brain-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

/** A provider that streams `count` tokens one every `gapMs`, on a clock the test owns. */
function scripted(count: number, gapMs: number, firstMs = 500) {
  let clock = 0;
  const { provider, streams } = fakeProvider({
    stream: (req) => (async function* () {
      clock += firstMs;
      for (let i = 0; i < count; i++) {
        if (i > 0) clock += gapMs;
        yield textEvent('x');
      }
      req.onStats?.({ evalCount: count, loadDuration: 2_000_000_000 });
    })(),
  });
  return { provider, streams, now: () => clock };
}

function queries(over: { settings?: Partial<Settings>; provider?: ReturnType<typeof fakeProvider>['provider']; now?: () => number; reach?: (u: string) => Promise<boolean>; telegram?: boolean } = {}) {
  const settings = createSettingsStore(dir, {});
  settings.save({ ...over.settings });
  const q = createQueries({
    memory: createMemoryStore(dir), notes: createNotesStore(dir), emotion: createEmotionStore(dir),
    presence: { outcomes: createOutcomeLogStore(dir), settings, calendar: createCalendarCacheStore(dir) },
    brain: {
      createProvider: () => over.provider ?? fakeProvider().provider,
      ...(over.now ? { now: over.now } : {}),
      ...(over.reach ? { reach: over.reach } : {}),
      telegram: () => over.telegram ?? false,
    },
  });
  return (name: string, args?: unknown) => Promise.resolve(q(name, args));
}

describe('brain:check', () => {
  it('times a local provider: load, first token, tokens a second', async () => {
    const s = scripted(21, 50);
    const result = (await queries({ provider: s.provider, now: s.now })('brain:check')) as BrainCheckResult;
    expect(result).toEqual({ kind: 'local', verdict: 'ok', loadMs: 2000, firstTokenMs: 500, tokensPerSecond: 20 });
    expect(s.streams[0]?.messages).toEqual([{ role: 'user', content: BRAIN_CHECK_PROMPT }]);
  });

  it('says too_slow below ten tokens a second', async () => {
    const s = scripted(11, 200);
    const result = (await queries({ provider: s.provider, now: s.now })('brain:check')) as BrainCheckResult;
    expect(result).toMatchObject({ kind: 'local', verdict: 'too_slow', tokensPerSecond: 5 });
    expect(describeBrainCheck(result)).toBe(TOO_SLOW_COPY);
  });

  it('treats exactly ten as fast enough', async () => {
    const s = scripted(11, 100);
    expect(await queries({ provider: s.provider, now: s.now })('brain:check')).toMatchObject({ verdict: 'ok', tokensPerSecond: 10 });
  });

  it('is unreachable when the model fails or says nothing', async () => {
    const dead = fakeProvider({ stream: () => (async function* () { throw new Error('refused'); })() });
    expect(await queries({ provider: dead.provider })('brain:check')).toMatchObject({ kind: 'local', verdict: 'unreachable', tokensPerSecond: null });
    const silent = fakeProvider();
    expect(await queries({ provider: silent.provider })('brain:check')).toMatchObject({ verdict: 'unreachable' });
  });

  it('with a hosted provider reports reachability only and sends no prompt', async () => {
    const hosted = fakeProvider();
    const asked: string[] = [];
    const q = queries({
      settings: { provider: 'anthropic', anthropicApiKey: 'sk-ant-api-x' }, provider: hosted.provider,
      reach: async (url) => { asked.push(url); return true; },
    });
    expect(await q('brain:check')).toEqual({ kind: 'hosted', verdict: 'ok', reachable: true });
    expect(hosted.streams).toEqual([]);
    expect(hosted.completes).toEqual([]);
    expect(asked).toEqual(['https://api.anthropic.com/']);
  });

  it('a hosted provider that cannot be reached says so', async () => {
    const q = queries({ settings: { provider: 'openai', openaiApiKey: 'sk-x' }, reach: async () => false });
    expect(await q('brain:check')).toEqual({ kind: 'hosted', verdict: 'unreachable', reachable: false });
  });
});

describe('model:info', () => {
  it('never includes a key, for every provider with a keySetting', async () => {
    const secret = 'sk-SECRET-VALUE';
    for (const p of PROVIDERS) {
      if (!('keySetting' in p)) continue;
      const info = await queries({ settings: { provider: p.id, [p.keySetting]: secret } })('model:info');
      expect(JSON.stringify(info)).not.toContain(secret);
      expect(info).toEqual({ provider: p.id, label: p.label, kind: 'cloud', model: p.defaultModel });
    }
  });

  it('reports the local model', () => {
    expect(modelInfoOf({ ...DEFAULTS, ollamaModel: 'm:1' })).toEqual({ provider: 'ollama', label: 'Ollama', kind: 'local', model: 'm:1' });
  });

  it('brain:info says whether Telegram is on', async () => {
    expect(await queries({ telegram: true })('brain:info')).toEqual({ telegram: true });
  });
});

describe('where she lives', () => {
  it('reads the answer from the address', () => {
    expect(brainHome('ws://127.0.0.1:7420')).toBe('here');
    expect(brainHome('ws://localhost:7420')).toBe('here');
    expect(brainHome('ws://[::1]:7420')).toBe('here');
    expect(brainHome('ws://100.64.0.2:7420')).toBe('elsewhere');
    expect(brainHome('nonsense')).toBe('here');
  });

  it('shows the model fields read-only only when she lives elsewhere', () => {
    expect(modelFieldsReadOnly('elsewhere')).toBe(true);
    expect(modelFieldsReadOnly('here')).toBe(false);
  });
});

const local: ModelInfo = { provider: 'ollama', label: 'Ollama', kind: 'local', model: 'm' };
const hosted: ModelInfo = { provider: 'openai', label: 'OpenAI', kind: 'cloud', model: 'm' };
const facts = (over: Partial<BrainFacts>): BrainFacts => ({ home: 'here', model: local, telegram: false, ...over });

describe('what leaves this computer', () => {
  it('says nothing leaves with a local brain and a local model', () => {
    const s = brainStatement(facts({}));
    expect(s.leaves).toEqual([]);
    expect(s.nothingLeaves).toBe('Nothing leaves this computer.');
    expect(s.keeps.map((l) => l.text)).toEqual([
      'She remembers what you tell her, and what she sees on your screen.',
      'It is stored as files where her brain lives.',
    ]);
  });

  it('says everything she sees travels to a brain somewhere else', () => {
    const s = brainStatement(facts({ home: 'elsewhere' }));
    expect(s.leaves.map((l) => l.id)).toEqual(['elsewhere']);
    expect(s.leaves[0]?.text).toContain('everything she sees travels there');
    expect(s.nothingLeaves).toBeNull();
  });

  it('names the company when she thinks with a hosted model', () => {
    const s = brainStatement(facts({ model: hosted }));
    expect(s.leaves).toHaveLength(1);
    expect(s.leaves[0]?.text).toBe('She thinks with an online model, so what you say and what she sees go to OpenAI.');
  });

  it('says her messages pass through Telegram when it is on', () => {
    expect(brainStatement(facts({ telegram: true })).leaves.map((l) => l.text)).toEqual([
      'Telegram is on, so her messages pass through Telegram.',
    ]);
  });

  it('lists every way out that applies, in order', () => {
    expect(leaveIds(facts({ home: 'elsewhere', model: hosted, telegram: true }))).toEqual(['elsewhere', 'online:openai', 'telegram']);
  });

  it('shows the statement again once when a local provider becomes a hosted one', () => {
    let seen = seenValue(facts({}));
    expect(unseenLeaves(facts({}), seen)).toEqual([]);

    const switched = facts({ model: hosted });
    expect(unseenLeaves(switched, seen).map((l) => l.id)).toEqual(['online:openai']);
    seen = seenValue(switched);
    expect(unseenLeaves(switched, seen)).toEqual([]);

    // A different vendor is a different company receiving it, so it is announced too.
    expect(unseenLeaves(facts({ model: { ...hosted, provider: 'groq', label: 'Groq' } }), seen).map((l) => l.id)).toEqual(['online:groq']);
    // Going back and forth re-announces: what stopped applying is forgotten.
    seen = seenValue(facts({}));
    expect(unseenLeaves(switched, seen)).toHaveLength(1);
  });
});

describe('the two answers', () => {
  it('on this computer is today\'s local core', () => {
    expect(brainChoicePatch('here')).toEqual({ coreUrl: DEFAULTS.coreUrl, coreToken: '' });
  });

  it('somewhere else is an address and a token', () => {
    expect(brainChoicePatch('elsewhere', ' ws://100.64.0.2:7420 ', ' tok ')).toEqual({ coreUrl: 'ws://100.64.0.2:7420', coreToken: 'tok' });
    expect(brainChoicePatch('elsewhere', 'ws://100.64.0.2:7420')).toEqual({ coreUrl: 'ws://100.64.0.2:7420' });
  });

  it('is not an answer until the address is one', () => {
    expect(brainChoicePatch('elsewhere', '')).toBeNull();
    expect(brainChoicePatch('elsewhere', 'http://x')).toBeNull();
    expect(brainChoicePatch('elsewhere', 'ws://127.0.0.1:7420')).toBeNull();
  });
});
