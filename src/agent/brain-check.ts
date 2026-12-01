/**
 * The speed check on her brain's home (NAV-165), behind core's `brain:check` and
 * `npm run core -- --check`.
 *
 * A local provider is given one fixed short prompt and timed: load, first token, tokens a second.
 * A hosted provider is only asked whether its host answers, and is never sent a prompt: a check
 * must not spend the user's money or send their words anywhere.
 */

import { localVerdict, type BrainCheckResult } from '../shared/brain.js';
import { providerById, type ProviderId } from '../shared/providers.js';
import type { Settings } from '../shared/settings.js';
import type { Provider, StreamStats } from './client.js';
import { WARM_TIMEOUT_MS } from './warm.js';

/** Fixed, short, and long enough in its answer to time a rate over. */
export const BRAIN_CHECK_PROMPT = 'Count from one to twenty in words, separated by commas.';

/** Enough tokens to measure a rate; the stream is closed after this many chunks. */
const SAMPLE_CHUNKS = 48;

/** The host each hosted provider is reached at. A record, so a new provider must name its own. */
const REACH_URLS: Record<ProviderId, string> = {
  ollama: '',
  openai: 'https://api.openai.com/',
  anthropic: 'https://api.anthropic.com/',
  groq: 'https://api.groq.com/',
};

export interface BrainCheckDeps {
  createProvider(settings: Settings): Provider;
  /** Whether a URL answers at all. Any HTTP response counts; a refusal to connect does not. */
  reach?(url: string, signal: AbortSignal): Promise<boolean>;
  now?(): number;
  timeoutMs?: number;
}

const defaultReach = async (url: string, signal: AbortSignal): Promise<boolean> => {
  try {
    await fetch(url, { method: 'HEAD', signal });
    return true;
  } catch {
    return false;
  }
};

export async function checkBrain(settings: Settings, deps: BrainCheckDeps): Promise<BrainCheckResult> {
  const entry = providerById(settings.provider);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(new Error('timed out')), deps.timeoutMs ?? WARM_TIMEOUT_MS);
  try {
    if (entry?.kind === 'cloud') {
      const url = REACH_URLS[entry.id as ProviderId];
      const reachable = await (deps.reach ?? defaultReach)(url, abort.signal);
      return { kind: 'hosted', verdict: reachable ? 'ok' : 'unreachable', reachable };
    }
    return await timeLocal(deps.createProvider(settings), deps.now ?? Date.now, abort.signal);
  } catch {
    return entry?.kind === 'cloud'
      ? { kind: 'hosted', verdict: 'unreachable', reachable: false }
      : { kind: 'local', verdict: 'unreachable', loadMs: null, firstTokenMs: null, tokensPerSecond: null };
  } finally {
    clearTimeout(timer);
  }
}

async function timeLocal(provider: Provider, now: () => number, signal: AbortSignal): Promise<BrainCheckResult> {
  const sent = now();
  let first: number | null = null;
  let last = sent;
  let chunks = 0;
  let stats: StreamStats | undefined;
  for await (const event of provider.stream({
    system: '',
    messages: [{ role: 'user', content: BRAIN_CHECK_PROMPT }],
    tools: [],
    signal,
    onStats: (s) => { stats = s; },
  })) {
    if (event.type !== 'text') continue;
    last = now();
    first ??= last;
    chunks += 1;
    if (chunks >= SAMPLE_CHUNKS) break;
  }

  // Ollama streams one token to a chunk; its own count wins when the reply ran to its end.
  const tokens = stats?.evalCount ?? chunks;
  const seconds = first === null ? 0 : (last - first) / 1000;
  const tokensPerSecond = first !== null && tokens >= 2 && seconds > 0 ? (tokens - 1) / seconds : null;
  const loadMs = stats?.loadDuration === undefined ? null : stats.loadDuration / 1e6;
  return {
    kind: 'local',
    verdict: localVerdict(tokensPerSecond),
    loadMs,
    firstTokenMs: first === null ? null : first - sent,
    tokensPerSecond,
  };
}
