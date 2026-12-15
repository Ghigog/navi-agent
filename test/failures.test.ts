/**
 * NAV-156: what kind a failure is, what Settings says about it, that no event carries text, and
 * that what is kept never holds a key.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDiagnosticsStore, MAX_DETAIL, MAX_DIAGNOSTICS } from '../src/core/stores/diagnostics-store.js';
import { createEmotionStore, createMemoryStore, createNotesStore } from '../src/core/stores/index.js';
import { createQueries } from '../src/core/queries.js';
import { createProvider } from '../src/agent/client.js';
import {
  classify, explainFailure, FAILURE_KINDS, isDown, stateEvent, stateFor, type FailureKind, type FailureState,
} from '../src/shared/failures.js';
import { eventFor } from '../src/shared/protocol.js';
import { redactText } from '../src/shared/redact.js';
import { DEFAULTS, type Settings } from '../src/shared/settings.js';

const local: Settings = { ...DEFAULTS };
const cloud: Settings = { ...DEFAULTS, provider: 'openai', openaiApiKey: 'sk-test-0123456789' };
const status = (code: number, message: string): Error => Object.assign(new Error(message), { status: code });
/** What Node's fetch throws when nothing is listening. */
const refused = new TypeError('fetch failed', {
  cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:11434'), { code: 'ECONNREFUSED' }),
});

describe('classify', () => {
  const cases: Array<[string, unknown, Settings, FailureKind]> = [
    ['ECONNREFUSED', refused, local, 'model_unreachable'],
    ['a bare fetch failure', new Error('fetch failed'), local, 'model_unreachable'],
    ['the OpenAI SDK offline', new Error('Connection error.'), cloud, 'model_unreachable'],
    ['an abort', new DOMException('This operation was aborted', 'AbortError'), local, 'model_unreachable'],
    ['a timed-out warm-up', new Error('timed out'), local, 'model_unreachable'],
    ['Ollama without the model', new Error('404 model "gemma:2b" not found, try pulling it first'), local, 'model_missing'],
    ['OpenAI without the model', status(404, '404 The model `gpt-x` does not exist or you do not have access to it.'), cloud, 'model_missing'],
    ['Anthropic without the model', new Error('Anthropic API error (404): model: claude-x'), { ...local, provider: 'anthropic' }, 'model_missing'],
    ['a 404 from a wrong address', new Error('404 404 page not found'), local, 'unknown'],
    ['a model still loading', new Error('503 llm server loading model'), local, 'model_loading'],
    ['a 401', status(401, '401 Incorrect API key provided'), cloud, 'bad_key'],
    ['a 401 with no status field', new Error('Anthropic API error (401): invalid x-api-key'), { ...local, provider: 'anthropic' }, 'bad_key'],
    ['anything else', new Error('the sprocket fell off'), local, 'unknown'],
    ['a thrown string', 'boom', local, 'unknown'],
    ['nothing at all', undefined, local, 'unknown'],
  ];

  it.each(cases)('reads %s', (_name, error, settings, kind) => {
    expect(classify(error, settings)).toBe(kind);
    const { cause, fix } = explainFailure(kind, settings);
    expect(cause).not.toBe('');
    expect(fix).not.toBe('');
  });

  it.each([
    [{ ...local, provider: 'openai' as const }, 'no_key'],
    [{ ...local, provider: 'anthropic' as const, anthropicApiKey: 'sk-ant-oat01-abc' }, 'bad_key'],
  ])('reads what createProvider itself refuses', (settings, kind) => {
    let thrown: unknown;
    try { createProvider(settings); } catch (err) { thrown = err; }
    expect(classify(thrown, settings)).toBe(kind);
  });

  it('words each kind for the provider in use, naming what to look at', () => {
    expect(explainFailure('model_unreachable', { ...local, ollamaBaseUrl: 'http://me:hunter22@nuc:11434' }).cause)
      .toBe('Ollama is not running, or not answering at http://nuc:11434.');
    expect(explainFailure('model_unreachable', cloud).cause).toBe('Navi could not reach OpenAI.');
    expect(explainFailure('model_missing', { ...local, ollamaModel: 'gemma:2b' }).fix).toContain('ollama pull gemma:2b');
    for (const kind of FAILURE_KINDS) {
      for (const settings of [local, cloud]) {
        const { cause, fix } = explainFailure(kind, settings);
        expect(cause.length, kind).toBeGreaterThan(10);
        expect(fix.length, kind).toBeGreaterThan(10);
      }
    }
  });
});

describe('the state event', () => {
  const expected: Record<FailureKind, FailureState | null> = {
    model_unreachable: 'asleep', model_missing: 'asleep', no_key: 'asleep', bad_key: 'asleep', unknown: 'asleep',
    model_loading: 'waking', muddled: 'dazed', out_of_turns: 'dazed', busy: 'busy', voice_failed: null,
    core_port_taken: 'asleep', core_failed: 'asleep', short_of_memory: 'asleep', too_hot: 'asleep', no_room: 'asleep',
  };

  it.each(FAILURE_KINDS)('for %s carries a state and a kind, and no text', (kind) => {
    expect(stateFor(kind)).toBe(expected[kind]);
    expect(isDown(kind)).toBe(expected[kind] === 'asleep' || expected[kind] === 'waking');
    const event = stateEvent(kind, { accepted: false, from: 'desktop' });
    if (expected[kind] === null) return expect(event).toBeNull();
    expect(event).toEqual({ type: 'state', state: expected[kind], kind, accepted: false, from: 'desktop' });
    // A surface of the previous version knows only `error`, and is given nothing to show.
    expect(eventFor(event!, 1)).toEqual({ type: 'error', message: '' });
    expect(eventFor(event!, 2)).toBe(event);
  });

  it('leaves every other event as it is for an older surface', () => {
    const done = { type: 'done', text: 'hi', cancelled: false } as const;
    expect(eventFor(done, 1)).toBe(done);
  });
});

describe('redactText', () => {
  it.each([
    ['OpenAI', 'Incorrect API key provided: sk-proj-AbC123_def-456. Check it.', 'AbC123'],
    ['OpenAI, half masked', 'Incorrect API key provided: sk-abc***wxyz.', 'wxyz'],
    ['Anthropic', 'invalid x-api-key sk-ant-api03-QRSTUV_123', 'QRSTUV'],
    ['Groq', '401 bad key gsk_9876ZYXWvuts', 'ZYXW'],
    ['a bearer header', 'sent Authorization: Bearer abc.def.ghi', 'abc.def'],
    ['a named value', 'GET /v1?api_key=plainvalue123&x=1', 'plainvalue123'],
    ['a URL password', 'fetch http://me:hunter22@nuc:11434 failed', 'hunter22'],
  ])('masks a key from %s inside a sentence', (_name, text, secret) => {
    const out = redactText(text);
    expect(out).not.toContain(secret);
    expect(out).toContain('<redacted:');
  });

  it('masks a configured secret of no known shape, and leaves ordinary words alone', () => {
    expect(redactText('token abcd1234efgh was refused', ['abcd1234efgh', ''])).toBe('token <redacted:12 chars> was refused');
    const plain = 'The task-list model "gemma" was not found: invalid x-api-key';
    expect(redactText(plain, [''])).toBe(plain);
  });
});

describe('the diagnostics store', () => {
  let dir = '';
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'navi-diag-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const stored = (): string => readFileSync(join(dir, 'diagnostics.json'), 'utf8');

  it('never writes or returns a key of any provider, nor the core token', () => {
    const settings: Settings = {
      ...DEFAULTS,
      openaiApiKey: 'sk-openaiSECRET01', anthropicApiKey: 'sk-ant-api03-anthSECRET02', groqApiKey: 'gsk_groqSECRET03',
      coreToken: 'coreSECRET04token',
    };
    const store = createDiagnosticsStore(dir);
    for (const key of [settings.openaiApiKey, settings.anthropicApiKey, settings.groqApiKey, settings.coreToken]) {
      store.record({ at: 1, kind: 'bad_key', error: new Error(`401 refused ${key}`, { cause: new Error(`for ${key}`) }) }, settings);
    }
    // A key from somewhere else, caught by its shape alone.
    for (const key of ['sk-otherSECRET05', 'sk-ant-api03-otherSECRET06', 'gsk_otherSECRET07']) {
      store.record({ at: 2, kind: 'bad_key', error: new Error(`401 refused ${key}`) }, DEFAULTS);
    }
    expect(stored()).not.toContain('SECRET');
    expect(JSON.stringify(store.list())).not.toContain('SECRET');
    expect(store.list()).toHaveLength(7);
  });

  it('does not leave part of a key showing where the detail is cut', () => {
    const store = createDiagnosticsStore(dir);
    store.record({ at: 1, kind: 'unknown', error: `${'x'.repeat(MAX_DETAIL - 8)} sk-abcdefghSECRET` }, DEFAULTS);
    expect(store.list()[0]!.detail).toHaveLength(MAX_DETAIL);
    expect(stored()).not.toContain('abcd');
  });

  it(`keeps the last ${MAX_DIAGNOSTICS}, newest first, across a restart`, () => {
    const store = createDiagnosticsStore(dir);
    for (let at = 1; at <= MAX_DIAGNOSTICS + 5; at++) store.record({ at, kind: 'unknown', error: new Error(`n${at}`) }, DEFAULTS);
    const again = createDiagnosticsStore(dir).list();
    expect(MAX_DIAGNOSTICS).toBe(50);
    expect(again).toHaveLength(50);
    expect([again[0]!.at, again.at(-1)!.at]).toEqual([55, 6]);
    expect(again[0]).toEqual({ at: 55, kind: 'unknown', detail: 'n55', ...explainFailure('unknown', DEFAULTS) });
  });

  it('starts empty over a file it cannot read, and survives one it cannot write', () => {
    writeFileSync(join(dir, 'diagnostics.json'), '{not json');
    expect(createDiagnosticsStore(dir).list()).toEqual([]);
    const logs: string[] = [];
    const blocked = createDiagnosticsStore(join(dir, 'diagnostics.json'), (l) => logs.push(l));
    blocked.record({ at: 1, kind: 'unknown', error: 'x' }, DEFAULTS);
    expect(blocked.list()).toHaveLength(1);
    expect(logs).toHaveLength(1);
  });

  it('is served through diagnostics:list', () => {
    const diagnostics = createDiagnosticsStore(dir);
    diagnostics.record({ at: 7, kind: 'model_unreachable', error: refused }, DEFAULTS);
    const stores = { memory: createMemoryStore(dir), notes: createNotesStore(dir), emotion: createEmotionStore(dir) };
    expect(createQueries({ ...stores, diagnostics })('diagnostics:list', undefined)).toEqual([{
      at: 7,
      kind: 'model_unreachable',
      detail: 'fetch failed: connect ECONNREFUSED 127.0.0.1:11434',
      ...explainFailure('model_unreachable', DEFAULTS),
    }]);
    expect(() => createQueries(stores)('diagnostics:list', undefined)).toThrow('This core keeps no diagnostics.');
  });
});

describe('no authored failure lines', () => {
  it('leaves neither of the old ones in src', () => {
    const found = readdirSync('src', { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name))
      .filter((f) => /MUDDLED|BUSY_MESSAGE/.test(readFileSync(f, 'utf8')));
    expect(found).toEqual([]);
  });
});

describe('a local core that would not start', () => {
  it('has a kind of its own, and its own title, even when it was stored as unknown', async () => {
    const { coreKind } = await import('../src/shared/failures.js');
    const { describeDiagnostic } = await import('../src/shared/diagnostics-view.js');
    expect(coreKind('local core exited (code 1): listen EADDRINUSE: address already in use 127.0.0.1:7420')).toBe('core_port_taken');
    expect(coreKind('local core exited (code 1): (no stderr)')).toBe('core_failed');
    expect(coreKind('fetch failed')).toBeNull();
    const old = describeDiagnostic({ at: 0, kind: 'unknown', detail: 'local core exited (code 1): (no stderr)', cause: 'Something went wrong while she was thinking.', fix: 'Wake her.' });
    expect(old.title).toBe('her mind stopped');
    expect(old.cause).toMatch(/navi-core/);
  });
});
