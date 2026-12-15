/**
 * What can stop her thinking, and what a surface is told about it (NAV-156).
 *
 * Nothing is ever said for her: a failure reaches a surface as a state with no text, and she
 * looks asleep, waking, dazed or busy. The causes and fixes here are the app's own words, shown
 * only in Settings, never as her speech.
 *
 * Pure: no Electron, no Node, no clock.
 */

import { providerById } from './providers.js';
import type { Settings } from './settings.js';

export const FAILURE_KINDS = [
  'model_unreachable', 'model_missing', 'model_loading', 'no_key', 'bad_key',
  'out_of_turns', 'muddled', 'voice_failed', 'busy', 'core_port_taken', 'core_failed', 'unknown',
  'short_of_memory', 'too_hot', 'no_room',
] as const;

export type FailureKind = (typeof FAILURE_KINDS)[number];

export type FailureState = 'asleep' | 'waking' | 'dazed' | 'busy';

/** The whole of what a surface hears about a failure. There is no text in it, on purpose. */
export interface StateEvent {
  type: 'state';
  state: FailureState;
  kind: FailureKind;
  /** Present when a message was not taken: it is not in the conversation, so keep it to send again. */
  accepted?: false;
  /** With `accepted`: the id of the surface that sent that message. */
  from?: string;
}

/** Null for a failure that does not change how she looks: it only goes to diagnostics. */
const STATES: Record<FailureKind, FailureState | null> = {
  model_unreachable: 'asleep',
  model_missing: 'asleep',
  model_loading: 'waking',
  no_key: 'asleep',
  bad_key: 'asleep',
  out_of_turns: 'dazed',
  muddled: 'dazed',
  voice_failed: null,
  busy: 'busy',
  core_port_taken: 'asleep',
  core_failed: 'asleep',
  unknown: 'asleep',
  short_of_memory: 'asleep',
  too_hot: 'asleep',
  no_room: 'asleep',
};

export const stateFor = (kind: FailureKind): FailureState | null => STATES[kind];

/** True when she cannot think until something changes: core keeps checking and takes no messages. */
export const isDown = (kind: FailureKind): boolean => STATES[kind] === 'asleep' || STATES[kind] === 'waking';

/** Fatigue's hard stop (`shared/fatigue.ts`): nothing is wrong with her, the Mac needs the room. */
export const isResting = (kind: FailureKind): boolean => kind === 'short_of_memory' || kind === 'too_hot' || kind === 'no_room';

export function stateEvent(kind: FailureKind, refused: { accepted?: false; from?: string } = {}): StateEvent | null {
  const state = stateFor(kind);
  return state === null ? null : { type: 'state', state, kind, ...refused };
}

/** An error's message with the messages and codes of whatever caused it: the raw detail. */
export function failureDetail(err: unknown): string {
  const parts: string[] = [];
  let at: unknown = err;
  for (let depth = 0; at !== undefined && at !== null && depth < 4; depth++) {
    const { message, code, cause } = at as { message?: unknown; code?: unknown; cause?: unknown };
    const text = typeof message === 'string' ? message : typeof at === 'string' ? at : '';
    if (text !== '') parts.push(text);
    if (typeof code === 'string' && !text.includes(code)) parts.push(code);
    at = cause;
  }
  return parts.join(': ');
}

/** The HTTP status, whether the error carries it or only says it. */
function statusOf(err: unknown, detail: string): number {
  const status = (err as { status?: unknown } | null | undefined)?.status;
  if (typeof status === 'number') return status;
  // "404 model not found" (Ollama, the OpenAI SDK) and "API error (401): …" (Anthropic).
  return Number(/^(\d{3})\b|\((\d{3})\)/.exec(detail)?.slice(1).find((n) => n !== undefined) ?? 0);
}

/**
 * Which kind of failure a provider's error is. Never returns `out_of_turns`, `muddled`, `busy` or
 * `voice_failed`: those are not read from an error, their caller already knows.
 */
export function classify(err: unknown, _settings: Settings): FailureKind {
  const detail = failureDetail(err);
  const name = (err as { name?: unknown } | null | undefined)?.name;
  const status = statusOf(err, detail);

  // `createProvider`'s own refusals, made before anything is sent.
  if (/no .+ key is set/i.test(detail)) return 'no_key';
  if (/subscription token/i.test(detail)) return 'bad_key';

  if (status === 401 || status === 403 || /incorrect api key|invalid (x-)?api[- ]key|authentication_error/i.test(detail)) {
    return 'bad_key';
  }
  if (/loading model|model is (still )?loading|server busy/i.test(detail)) return 'model_loading';
  // A 404 that does not mention the model is a wrong address, not a missing model.
  if (/model\b.*(not found|does not exist)|try pulling/i.test(detail) || (status === 404 && /model/i.test(detail))) {
    return 'model_missing';
  }
  // An abort here was not the user's (a cancelled turn is never classified): nothing answered in time.
  if (
    name === 'AbortError' || name === 'TimeoutError' ||
    /fetch failed|econnrefused|econnreset|enotfound|ehostunreach|enetunreach|etimedout|eai_again|connection error|network error|socket hang up|other side closed|^terminated|abort|timed? ?out/i.test(detail)
  ) {
    return 'model_unreachable';
  }
  return 'unknown';
}

/** A local core that would not start (`main/local-core.ts`'s errors), or nothing. */
export function coreKind(detail: string): FailureKind | null {
  if (!/^local core /.test(detail)) return null;
  return /EADDRINUSE/.test(detail) ? 'core_port_taken' : 'core_failed';
}

export interface FailureText {
  cause: string;
  fix: string;
}

/** A base URL fit to show: any user and password taken out of it. */
const shownUrl = (url: string): string => url.replace(/\/\/[^/@]*@/, '//');

/** The cause and fix Settings shows for a failure, worded for the provider in use. */
export function explainFailure(kind: FailureKind, settings: Settings): FailureText {
  const entry = providerById(settings.provider);
  const local = entry?.kind === 'local';
  const label = entry?.label ?? 'the model provider';
  const model = entry === undefined ? '' : String(settings[entry.modelSetting]);

  switch (kind) {
    case 'model_unreachable':
      return local
        ? { cause: `Ollama is not running, or not answering at ${shownUrl(settings.ollamaBaseUrl)}.`, fix: 'Open Ollama, then wake her.' }
        : { cause: `Navi could not reach ${label}.`, fix: 'Check your internet connection, then wake her.' };
    case 'model_missing':
      return local
        ? { cause: `Ollama does not have the model ${model}.`, fix: `Run "ollama pull ${model}", or choose another model in Settings, then wake her.` }
        : { cause: `${label} does not offer the model ${model} to this key.`, fix: 'Choose another model in Settings.' };
    case 'model_loading':
      return { cause: 'The model is still loading.', fix: 'Wait a moment. She wakes when it is ready.' };
    case 'no_key':
      return { cause: `No ${label} key is saved.`, fix: 'Add one in Settings, or switch back to Ollama.' };
    case 'bad_key':
      return {
        cause: `${label} did not accept the key.`,
        fix: settings.provider === 'anthropic'
          ? 'Paste an API key (sk-ant-api…) from console.anthropic.com in Settings. A Claude subscription token does not work here.'
          : 'Paste a current API key in Settings.',
      };
    case 'out_of_turns':
      return { cause: 'She used her skills over and over without reaching a reply.', fix: 'Ask again, more simply or in smaller steps.' };
    case 'muddled':
      return { cause: 'Twice her reply came out as a skill call written as text, so it was not shown.', fix: 'Say it again. If it keeps happening, choose another model in Settings.' };
    case 'voice_failed':
      return { cause: 'Her voice or the microphone did not work.', fix: 'Check that Navi may use the microphone, and that voice is set up in Settings.' };
    case 'busy':
      return { cause: 'She already had as many messages waiting as she can hold.', fix: 'Wait for her to reply, then send it again.' };
    case 'core_port_taken':
      return { cause: 'Her mind could not start: another copy of Navi was still using her port.', fix: 'Quit the other copy, or wait a few seconds, then wake her.' };
    case 'core_failed':
      return { cause: 'Her mind (navi-core) stopped before it was ready.', fix: 'Wake her. The details say why.' };
    case 'unknown':
      return { cause: 'Something went wrong while she was thinking.', fix: 'Wake her. If it happens again, copy the details.' };
    case 'short_of_memory':
      return { cause: 'Your Mac ran critically short of memory, so she unloaded her model and went to sleep to give it back.', fix: 'Nothing to do. She can wake once macOS says memory is no longer critical.' };
    case 'too_hot':
      return { cause: 'Your Mac got critically hot, so she unloaded her model and went to sleep.', fix: 'Nothing to do. She can wake once it has cooled down.' };
    case 'no_room':
      return { cause: 'Other apps left her too little of your Mac, so she unloaded her model and went to sleep.', fix: 'Nothing to do. She can wake once there is room again: Diagnostics › What she used shows how much.' };
  }
}
