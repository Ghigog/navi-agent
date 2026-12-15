/**
 * Her gut, running (emotions.md §15): the encoder call, the heads trained from it, and the one
 * reading the turn asks for. The arithmetic and the rule are `shared/gut.ts`.
 *
 * Same shape as `agent/sentiment.ts`: cheap, bounded in time, and it fails towards the answer that
 * changes nothing. With no encoder installed, Ollama not there, or the heads not trained yet, there
 * is no reading and the turn is scored as it always was.
 *
 * **It is its own model, on this computer, and never her mind's.** The encoder is a different
 * model in Ollama from the one she thinks with, so a reading does not push her prompt out of
 * Ollama's cache the way a one-word read by her own model does (ADR 0004, "Discovered
 * constraints"). It is asked of local Ollama whatever her mind runs on: a line of a conversation
 * never leaves the machine for this.
 *
 * **The heads are trained here, not shipped.** A head only fits the encoder it was trained
 * against, and which build of the encoder is installed is not something the repository can know.
 * So the examples ship (`shared/gut-examples.ts`) and the weights are worked out on first use,
 * about ten seconds once, and kept beside her other files until the examples or the encoder change.
 */

import { NEEDS_A_SKILL, NEEDS_NO_SKILL, REPORTS_AN_ACTION, REPORTS_NO_ACTION } from '../shared/gut-examples.js';
import { fingerprint, GUT_MODEL, GUT_PREFIX, sameEncoder, sure, trainHead, type Feeling, type Head } from '../shared/gut.js';

/** A reading waits on the reply's scoring, never on the reply itself, so it can take a moment. */
export const TIMEOUT_MS = 2500;

/**
 * How long Ollama keeps the encoder in memory after a reading. Shorter than her own model's: it
 * loads in well under a second and a reading is never waited on by her words, so it need not sit
 * in memory between conversations.
 */
const KEEP_ALIVE = '5m';

/** Lines per request while training: enough to be quick, few enough to stay one short call. */
const BATCH = 32;

/** Read by every build of the encoder the same way, to tell when the installed one has changed. */
const PROBE = 'The quick brown fox jumps over the lazy dog.';

/** The trained heads as kept on disk, with what they were trained from. */
export interface SavedGut {
  model: string;
  /** `fingerprint` of the examples the heads came from. */
  examples: string;
  /** The encoder's reading of `PROBE` when they were trained. */
  probe: number[];
  needsSkill: Head;
  reportsAction: Head;
}

export interface GutDeps {
  /** Where local Ollama is, as her settings say. */
  baseUrl(): string;
  load?(): Promise<SavedGut | null>;
  save?(saved: SavedGut): Promise<void>;
  log?(line: string): void;
  fetch?: typeof fetch;
}

export interface Gut {
  /**
   * What it makes of what they said and what she answered, or null when it has no reading: no
   * encoder, not trained yet, too slow. Never throws.
   */
  feel(message: string, reply: string, signal?: AbortSignal): Promise<Feeling | null>;
  /** Gets the heads ready ahead of the first turn. Never throws; safe to call again. */
  warm(): Promise<void>;
}

export function createGut(deps: GutDeps): Gut {
  const call = deps.fetch ?? fetch;
  const log = deps.log ?? ((): void => {});
  const url = (path: string): string => `${deps.baseUrl().replace(/\/+$/, '')}${path}`;

  let heads: SavedGut | null = null;
  let warming: Promise<void> | null = null;
  /** Asked for once: a download that failed is not started again on every message. */
  let fetched = false;

  async function embed(lines: readonly string[], signal?: AbortSignal): Promise<number[][]> {
    const res = await call(url('/api/embed'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: GUT_MODEL,
        input: lines.map((l) => GUT_PREFIX + l),
        keep_alive: KEEP_ALIVE,
      }),
      ...(signal ? { signal } : {}),
    });
    if (res.status === 404) throw new Missing();
    if (!res.ok) throw new Error(`the encoder answered ${res.status}`);
    const body = (await res.json()) as { embeddings?: number[][] };
    if (!Array.isArray(body.embeddings) || body.embeddings.length !== lines.length) throw new Error('the encoder gave no reading');
    return body.embeddings;
  }

  /** The encoder is not installed: ask Ollama for it once, and have no reading until it is there. */
  async function fetchEncoder(): Promise<boolean> {
    if (fetched) return false;
    fetched = true;
    log(`gut: ${GUT_MODEL} is not installed, asking Ollama for it`);
    try {
      const res = await call(url('/api/pull'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: GUT_MODEL, stream: false }),
      });
      log(res.ok ? `gut: ${GUT_MODEL} is installed` : `gut: Ollama would not download ${GUT_MODEL} (${res.status})`);
      return res.ok;
    } catch (err) {
      log(`gut: could not download ${GUT_MODEL}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  async function train(): Promise<void> {
    const groups = [NEEDS_A_SKILL, NEEDS_NO_SKILL, REPORTS_AN_ACTION, REPORTS_NO_ACTION];
    const examples = fingerprint(groups);
    const [probe] = await embed([PROBE]);
    const kept = (await deps.load?.().catch(() => null)) ?? null;
    if (kept !== null && kept.model === GUT_MODEL && kept.examples === examples && sameEncoder(kept.probe, probe!)) {
      heads = kept;
      return;
    }
    const started = Date.now();
    const read: number[][][] = [];
    for (const group of groups) {
      const lines: number[][] = [];
      for (let i = 0; i < group.length; i += BATCH) lines.push(...(await embed(group.slice(i, i + BATCH))));
      read.push(lines);
    }
    const fresh: SavedGut = {
      model: GUT_MODEL,
      examples,
      probe: probe!,
      needsSkill: trainHead(read[0]!, read[1]!),
      reportsAction: trainHead(read[2]!, read[3]!),
    };
    heads = fresh;
    log(`gut: trained from ${groups.reduce((n, g) => n + g.length, 0)} examples in ${Date.now() - started} ms`);
    await deps.save?.(fresh).catch((err: unknown) => log(`gut: could not keep its heads: ${err instanceof Error ? err.message : String(err)}`));
  }

  function warm(): Promise<void> {
    if (heads !== null) return Promise.resolve();
    const quiet = (err: unknown): void => log(`gut: no reading (${err instanceof Error ? err.message : String(err)})`);
    warming ??= train()
      .catch(async (err: unknown) => {
        if (!(err instanceof Missing)) return quiet(err);
        if (await fetchEncoder()) await train().catch(quiet);
      })
      .finally(() => {
        warming = null;
      });
    return warming;
  }

  async function feel(message: string, reply: string, signal?: AbortSignal): Promise<Feeling | null> {
    if (message.trim() === '' || reply.trim() === '') return null;
    if (heads === null) {
      // Not waited for: this turn goes unread, and a later one finds the heads there.
      void warm();
      return null;
    }
    const timer = new AbortController();
    const timeout = setTimeout(() => timer.abort(), TIMEOUT_MS);
    const onOuterAbort = (): void => timer.abort();
    signal?.addEventListener('abort', onOuterAbort, { once: true });
    try {
      const [said, answered] = await embed([message, reply], timer.signal);
      return { needsSkill: sure(heads.needsSkill, said!), reportsAction: sure(heads.reportsAction, answered!) };
    } catch (err) {
      // The encoder was removed, or unloaded and replaced: the heads are checked again next time.
      if (err instanceof Missing) heads = null;
      return null;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onOuterAbort);
    }
  }

  return { feel, warm };
}

/** Ollama does not have the encoder. */
class Missing extends Error {}
