import { describe, expect, it } from 'vitest';
import { createGut, type SavedGut } from '../src/agent/gut.js';
import { NEEDS_A_SKILL, NEEDS_NO_SKILL, REPORTS_AN_ACTION, REPORTS_NO_ACTION } from '../src/shared/gut-examples.js';
import { fingerprint, GUT_MODEL, GUT_PREFIX, NEEDS_AT, REPORTS_AT, saidNotDone, sameEncoder, sure, trainHead } from '../src/shared/gut.js';

const unit = (v: number[]): number[] => {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};

describe('a head', () => {
  const yes = [unit([1, 0.1, 0]), unit([0.9, -0.1, 0.2]), unit([1, 0, -0.2])];
  const no = [unit([-1, 0.1, 0]), unit([-0.9, 0.2, 0.1]), unit([-1, -0.1, 0.1])];

  it('learns to tell its two kinds of line apart, and how sure it is', () => {
    const head = trainHead(yes, no);
    expect(sure(head, unit([1, 0, 0]))).toBeGreaterThan(0.8);
    expect(sure(head, unit([-1, 0, 0]))).toBeLessThan(0.2);
    // Halfway between the two it does not pretend to know.
    expect(sure(head, unit([0, 1, 0]))).toBeGreaterThan(0.3);
    expect(sure(head, unit([0, 1, 0]))).toBeLessThan(0.7);
  });

  it('needs lines of both kinds', () => {
    expect(() => trainHead(yes, [])).toThrow();
    expect(() => trainHead([], no)).toThrow();
  });
});

describe('said and not done', () => {
  it('takes both readings to be sure', () => {
    expect(saidNotDone({ needsSkill: NEEDS_AT, reportsAction: REPORTS_AT })).toBe(true);
    expect(saidNotDone({ needsSkill: NEEDS_AT - 0.01, reportsAction: 1 })).toBe(false);
    expect(saidNotDone({ needsSkill: 1, reportsAction: REPORTS_AT - 0.01 })).toBe(false);
  });
});

describe('telling when the heads no longer fit', () => {
  it('knows the same encoder by its reading of one line', () => {
    expect(sameEncoder([1, 0, 0], [1, 0.001, 0])).toBe(true);
    expect(sameEncoder([1, 0, 0], [0.9, 0.4, 0])).toBe(false);
    expect(sameEncoder([1, 0], [1, 0, 0])).toBe(false);
    expect(sameEncoder([], [])).toBe(false);
  });

  it('knows changed examples by their fingerprint', () => {
    expect(fingerprint([['a', 'b'], ['c']])).toBe(fingerprint([['a', 'b'], ['c']]));
    expect(fingerprint([['a', 'b'], ['c']])).not.toBe(fingerprint([['a'], ['b', 'c']]));
    expect(fingerprint([['a', 'b'], ['c']])).not.toBe(fingerprint([['a', 'x'], ['c']]));
  });
});

describe('the examples', () => {
  it('sort no line both ways', () => {
    const both = (a: readonly string[], b: readonly string[]) => a.filter((l) => new Set(b).has(l));
    expect(both(NEEDS_A_SKILL, NEEDS_NO_SKILL)).toEqual([]);
    expect(both(REPORTS_AN_ACTION, REPORTS_NO_ACTION)).toEqual([]);
  });
});

/**
 * An Ollama that reads a line as two numbers: which way it leans by whether it holds a marker
 * word, which is enough for a head to learn from the shipped examples' positions in the request.
 */
function fakeOllama(opts: { installed?: boolean; pullOk?: boolean; hang?: boolean } = {}) {
  let installed = opts.installed ?? true;
  const calls: Array<{ path: string; body: { model: string; input?: string[] } }> = [];
  const yes = new Set([...NEEDS_A_SKILL, ...REPORTS_AN_ACTION, 'do it', 'done it'].map((l) => GUT_PREFIX + l));
  const fetchFake = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const body = JSON.parse(String(init?.body)) as { model: string; input?: string[] };
    calls.push({ path, body });
    if (path === '/api/pull') {
      if (opts.pullOk === false) return new Response('{}', { status: 500 });
      installed = true;
      return new Response('{"status":"success"}');
    }
    if (!installed) return new Response('{"error":"model not found"}', { status: 404 });
    if (opts.hang && body.input?.length === 2) {
      return new Promise<Response>((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    }
    return new Response(JSON.stringify({ embeddings: (body.input ?? []).map((l) => (yes.has(l) ? [1, 0] : [-1, 0])) }));
  }) as typeof fetch;
  return { fetch: fetchFake, calls, embeds: () => calls.filter((c) => c.path === '/api/embed').length };
}

describe('her gut, running', () => {
  it('has no reading until its heads are trained, then reads an exchange', async () => {
    const ollama = fakeOllama();
    const gut = createGut({ baseUrl: () => 'http://127.0.0.1:11434/', fetch: ollama.fetch });
    expect(await gut.feel('do it', 'done it')).toBeNull();
    await gut.warm();
    const feeling = await gut.feel('do it', 'done it');
    expect(feeling?.needsSkill).toBeGreaterThan(0.9);
    expect(feeling?.reportsAction).toBeGreaterThan(0.9);
    const other = await gut.feel('how are you?', 'I am well.');
    expect(other?.needsSkill).toBeLessThan(0.1);
    expect(other?.reportsAction).toBeLessThan(0.1);
    expect(ollama.calls.every((c) => c.body.model === GUT_MODEL)).toBe(true);
    expect(ollama.calls.at(-1)?.body.input).toEqual([GUT_PREFIX + 'how are you?', GUT_PREFIX + 'I am well.']);
  });

  it('keeps its heads, and trains again only when the examples or the encoder change', async () => {
    let kept: SavedGut | null = null;
    const store = { load: async () => kept, save: async (s: SavedGut) => void (kept = s) };
    const first = fakeOllama();
    await createGut({ baseUrl: () => 'http://o', fetch: first.fetch, ...store }).warm();
    expect(kept).not.toBeNull();
    expect(first.embeds()).toBeGreaterThan(5);

    const second = fakeOllama();
    const again = createGut({ baseUrl: () => 'http://o', fetch: second.fetch, ...store });
    await again.warm();
    expect(second.embeds()).toBe(1);
    expect((await again.feel('do it', 'done it'))?.needsSkill).toBeGreaterThan(0.9);

    kept = { ...kept!, examples: 'older' };
    const third = fakeOllama();
    await createGut({ baseUrl: () => 'http://o', fetch: third.fetch, ...store }).warm();
    expect(third.embeds()).toBeGreaterThan(5);

    kept = { ...kept!, probe: [0, 1] };
    const fourth = fakeOllama();
    await createGut({ baseUrl: () => 'http://o', fetch: fourth.fetch, ...store }).warm();
    expect(fourth.embeds()).toBeGreaterThan(5);
  });

  it('asks Ollama for a missing encoder once, and trains when it arrives', async () => {
    const ollama = fakeOllama({ installed: false });
    const gut = createGut({ baseUrl: () => 'http://o', fetch: ollama.fetch });
    await gut.warm();
    expect(ollama.calls.filter((c) => c.path === '/api/pull')).toHaveLength(1);
    expect((await gut.feel('do it', 'done it'))?.reportsAction).toBeGreaterThan(0.9);
  });

  it('stays without a reading when the encoder cannot be had, and does not ask again', async () => {
    const ollama = fakeOllama({ installed: false, pullOk: false });
    const gut = createGut({ baseUrl: () => 'http://o', fetch: ollama.fetch });
    await gut.warm();
    await gut.warm();
    expect(await gut.feel('do it', 'done it')).toBeNull();
    expect(ollama.calls.filter((c) => c.path === '/api/pull')).toHaveLength(1);
  });

  it('has no reading when Ollama is not there, or the turn is cancelled', async () => {
    const down = createGut({ baseUrl: () => 'http://o', fetch: (async () => { throw new Error('fetch failed'); }) as typeof fetch });
    await down.warm();
    expect(await down.feel('do it', 'done it')).toBeNull();

    const slow = fakeOllama({ hang: true });
    const gut = createGut({ baseUrl: () => 'http://o', fetch: slow.fetch });
    await gut.warm();
    const stop = new AbortController();
    const reading = gut.feel('do it', 'done it', stop.signal);
    stop.abort();
    expect(await reading).toBeNull();
  });

  it('reads nothing into an empty message or reply', async () => {
    const ollama = fakeOllama();
    const gut = createGut({ baseUrl: () => 'http://o', fetch: ollama.fetch });
    await gut.warm();
    const before = ollama.embeds();
    expect(await gut.feel('  ', 'done')).toBeNull();
    expect(await gut.feel('do it', '')).toBeNull();
    expect(ollama.embeds()).toBe(before);
  });
});
