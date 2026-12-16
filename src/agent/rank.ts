/**
 * How alike what she is looking for and each item on screen are, by meaning (16 December 2026),
 * for `shared/narrow.ts`. The gut's encoder (EmbeddingGemma, local Ollama) with its search
 * prompts: "Mum's chat" meets a row "Mum ❤️" and "the plus" meets "New Tab", which shared words
 * alone do not.
 *
 * Like the gut, it is its own small model and fails towards changing nothing: no encoder, Ollama
 * not there, or slower than `TIMEOUT_MS`, and there are no scores, so the look is ranked by
 * shared words alone. Screen text goes to local Ollama only.
 */

import { GUT_MODEL } from '../shared/gut.js';

/** A look waits on this, so it stays short; the encoder reads 60 short lines in well under it. */
export const TIMEOUT_MS = 1500;
/** The first read loads the encoder into memory (timed out at 1.5 s on the Air, 16 Dec 2026). */
export const FIRST_TIMEOUT_MS = 6000;
const KEEP_ALIVE = '5m';
/** Item texts already read, so the same window looked at twice is read once. */
const CACHE = 2000;

export interface RankerDeps {
  baseUrl(): string;
  fetch?: typeof fetch;
  log?(line: string): void;
}

export type Ranker = (query: string, texts: readonly string[]) => Promise<number[] | null>;

const cosine = (a: readonly number[], b: readonly number[]): number => {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i]! * b[i]!; na += a[i]! * a[i]!; nb += b[i]! * b[i]!; }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
};

export function createRanker(deps: RankerDeps): Ranker {
  const call = deps.fetch ?? fetch;
  const log = deps.log ?? ((): void => {});
  const cache = new Map<string, number[]>();
  let missing = false;
  let warm = false;

  const embed = async (input: string[], signal: AbortSignal): Promise<number[][]> => {
    const res = await call(`${deps.baseUrl().replace(/\/+$/, '')}/api/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: GUT_MODEL, input, keep_alive: KEEP_ALIVE }),
      signal,
    });
    if (res.status === 404) { missing = true; throw new Error(`${GUT_MODEL} is not installed`); }
    if (!res.ok) throw new Error(`the encoder answered ${res.status}`);
    const body = (await res.json()) as { embeddings?: number[][] };
    if (!Array.isArray(body.embeddings) || body.embeddings.length !== input.length) throw new Error('the encoder gave no reading');
    return body.embeddings;
  };

  return async (query, texts) => {
    if (missing || query.trim() === '' || texts.length === 0) return null;
    const signal = AbortSignal.timeout(warm ? TIMEOUT_MS : FIRST_TIMEOUT_MS);
    try {
      const fresh = [...new Set(texts.filter((t) => !cache.has(t)))];
      const read = await embed([`task: search result | query: ${query}`, ...fresh.map((t) => `title: none | text: ${t}`)], signal);
      const q = read[0]!;
      warm = true;
      fresh.forEach((t, i) => cache.set(t, read[i + 1]!));
      while (cache.size > CACHE) cache.delete(cache.keys().next().value as string);
      return texts.map((t) => cosine(q, cache.get(t)!));
    } catch (err) {
      log(`rank: no scores (${err instanceof Error ? err.message : String(err)}); shared words only`);
      return null;
    }
  };
}
