/**
 * Warm-up (NAV-151): pay the model load and the cold read of the prompt prefix before the user
 * speaks. A local model keeps what it last read, so one request carrying the static system prompt
 * and the tool list leaves the first real turn with only the new message to read.
 *
 * The prefix is derived exactly as `takeTurn` derives it; a single differing byte warms a cache
 * no turn will use. Local providers only: a hosted one is never called without a user message.
 */

import { abilitiesBody } from '../prompt/abilities.js';
import { assembleStatic } from '../prompt/builder.js';
import type { Ability } from '../shared/abilities.js';
import type { ToolSchema } from '../prompt/types.js';
import { providerById } from '../shared/providers.js';
import type { Settings } from '../shared/settings.js';
import type { Provider, StreamRequest } from './client.js';
import { offeredTools } from './loop.js';
import type { ToolRegistry } from './tools.js';

/** A model that has not answered by now is not loading. It bounds how long a turn can be held. */
export const WARM_TIMEOUT_MS = 120_000;

export interface WarmOptions {
  signal?: AbortSignal;
  log?: (line: string) => void;
  /** Given the error itself when the request fails, for the caller that has to say what kind it was. */
  onError?: (error: unknown) => void;
}

/** The system prompt and tool list a turn would send now. Mirrors `takeTurn` in session.ts. */
export async function warmPrefix(
  provider: Provider,
  settings: Settings,
  registry: ToolRegistry,
  signal?: AbortSignal,
  abilities?: readonly Ability[],
  /** The session's frozen memory snapshot (NAV-171), exactly as the turns will pass it. */
  memory = '',
): Promise<{ system: string; tools: ToolSchema[] }> {
  const tools = await offeredTools(provider, registry.schemas(), signal);
  const system = assembleStatic({
    personality: settings.personality,
    tools,
    ...(abilities ? { abilities } : {}),
    ...(memory !== '' ? { memory } : {}),
    ...(settings.systemPrompt ? { userInstructions: settings.systemPrompt } : {}),
  });
  return { system, tools };
}

/**
 * One request with the prefix and nothing else, its reply thrown away. Never throws: a failure is
 * logged once and resolves false.
 *
 * The output is limited to one token by closing the stream at the first thing it yields, which
 * stops the model generating. `maxTokens` says the same in the request for a provider that reads
 * it; `StreamRequest` has no such field yet.
 */
export async function warm(
  provider: Provider,
  system: string,
  tools: readonly ToolSchema[],
  opts: WarmOptions = {},
): Promise<boolean> {
  try {
    const request: StreamRequest & { maxTokens: number } = {
      system,
      messages: [],
      tools: [...tools],
      maxTokens: 1,
      ...(opts.signal ? { signal: opts.signal } : {}),
    };
    for await (const _ of provider.stream(request)) break;
    return true;
  } catch (err) {
    opts.log?.(failure(err));
    opts.onError?.(err);
    return false;
  }
}

const failure = (err: unknown): string => `navi: warm-up failed: ${err instanceof Error ? err.message : String(err)}`;

/** `ollamaKeepAlive` ("30m", "1h30m", "0", "-1m") in milliseconds. Negative means loaded for good. */
export function keepAliveMs(value: string): number {
  if (value.startsWith('-')) return Infinity;
  const unit: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };
  let total = 0;
  for (const [, n, u] of value.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g)) total += Number(n) * unit[u!]!;
  return total;
}

/** Everything in settings, her abilities and the session's memory snapshot, that changes what a warm-up loads or reads. */
function warmKey(s: Settings, abilities: readonly Ability[] = [], memory = '', tools = ''): string {
  const entry = providerById(s.provider);
  return JSON.stringify([
    s.provider,
    entry ? s[entry.modelSetting] : '',
    s.ollamaBaseUrl,
    s.ollamaContext,
    s.personality,
    s.systemPrompt,
    abilitiesBody(abilities),
    memory,
    // Which tools are offered: a goal's step tools come and go (NAV-166), and with them the prefix.
    tools,
  ]);
}

export type WarmState = 'warming' | 'ready';

/** Why a warm-up did not reach the model, and with which settings it tried. */
export interface WarmFailure {
  error: unknown;
  settings: Settings;
}

export interface WarmerDeps {
  settings(): Settings;
  createProvider(settings: Settings): Provider;
  registry: ToolRegistry;
  /** What she cannot do right now (NAV-167): part of the prefix, so part of the key. */
  abilities?(): readonly Ability[];
  /** The session's frozen memory snapshot (NAV-171): `Conversation.snapshot`. Absent, none. */
  memory?: () => string;
  /** `warming` as a warm-up starts, `ready` when it settles; `failed` says it settled badly. */
  onState(state: WarmState, failed?: WarmFailure): void;
  log?: (line: string) => void;
  now?: () => number;
}

export interface Warmer {
  /** Asks for a warm-up. It starts now, or after the turns in hand if it would still be needed. */
  request(): void;
  /** `request`, but only if the model has been idle for longer than `ollamaKeepAlive`. */
  requestIfIdle(): void;
  /** Whether the model was used within `ollamaKeepAlive`, so Ollama still holds it. */
  loaded(): boolean;
  /** The model was unloaded: the next `requestIfIdle` warms it. */
  forget(): void;
  /** The warm-up that has started and not settled, for a turn to wait on. */
  inFlight(): Promise<void> | null;
  /** The settings a warm-up depends on, as one comparable string. */
  key(): string;
  /** Turns are being handled: nothing new starts until `turnsDone`. */
  turnsStarted(): void;
  /** A turn is about to send the current prefix itself. */
  turnSending(): void;
  /** A turn finished, so the model was used just now. */
  turnFinished(): void;
  turnsDone(): void;
}

export function createWarmer(deps: WarmerDeps): Warmer {
  const now = deps.now ?? Date.now;
  let running: Promise<void> | null = null;
  let runningKey = '';
  let busy = false;
  /** Asked for while it could not start. */
  let wanted = false;
  /** The settings of the last prefix the model was sent, by a warm-up or a turn. */
  let sentKey: string | null = null;
  let lastUsed: number | null = null;

  const memory = (): string => deps.memory?.() ?? '';
  const toolNames = (): string => deps.registry.schemas().map((t) => t.name).join(',');
  const key = (): string => warmKey(deps.settings(), deps.abilities?.(), memory(), toolNames());

  async function attempt(settings: Settings): Promise<WarmFailure | null> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(new Error('timed out')), WARM_TIMEOUT_MS);
    try {
      const provider = deps.createProvider(settings);
      const { system, tools } = await warmPrefix(provider, settings, deps.registry, abort.signal, deps.abilities?.(), memory());
      let error: unknown;
      const ok = await warm(provider, system, tools, {
        signal: abort.signal,
        onError: (e) => { error = e; },
        ...(deps.log ? { log: deps.log } : {}),
      });
      return ok ? null : { error, settings };
    } catch (err) {
      deps.log?.(failure(err));
      return { error: err, settings };
    } finally {
      clearTimeout(timer);
    }
  }

  function request(): void {
    const settings = deps.settings();
    if (providerById(settings.provider)?.kind !== 'local') return;
    if (busy) {
      wanted = true;
      return;
    }
    const next = warmKey(settings, deps.abilities?.(), memory(), toolNames());
    if (running) {
      // The same prefix is already on its way; a different one follows this one.
      wanted = next !== runningKey;
      return;
    }
    wanted = false;
    runningKey = next;
    deps.onState('warming');
    running = attempt(settings).then((failed) => {
      running = null;
      if (!failed) {
        sentKey = next;
        lastUsed = now();
      }
      deps.onState('ready', failed ?? undefined);
      if (wanted && !busy) {
        wanted = false;
        if (key() !== next) request();
      }
    });
  }

  return {
    request,
    requestIfIdle() {
      // Or when the prefix itself has changed since the model last read it: a new session's
      // memory snapshot (NAV-171) is a new prefix, however recently the old one was used.
      if (lastUsed === null || key() !== sentKey || now() - lastUsed > keepAliveMs(deps.settings().ollamaKeepAlive)) request();
    },
    loaded() {
      if (lastUsed === null) return false;
      return now() - lastUsed <= keepAliveMs(deps.settings().ollamaKeepAlive);
    },
    forget: () => { lastUsed = null; },
    inFlight: () => running,
    key,
    turnsStarted: () => { busy = true; },
    turnSending: () => { sentKey = key(); },
    turnFinished: () => { lastUsed = now(); },
    turnsDone() {
      busy = false;
      if (!wanted) return;
      wanted = false;
      if (key() !== sentKey) request();
    },
  };
}
