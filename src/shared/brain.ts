/**
 * Where her brain lives, and what leaves this computer (NAV-165).
 *
 * navi-core is her brain (ADR 0002): one conversation, mood and memory, with the desktop, Telegram
 * and Android as surfaces. The user is asked one question, "Where does Navi's brain live?", and
 * never about which machine is which. Everything here is pure and has no Node or Electron
 * imports, so the renderer bundles it and the tests pin it.
 *
 * The statement of what she keeps is a function of the real configuration, so it cannot drift
 * from the truth: change what is configured and the words change with it.
 */

import { providerById, PROVIDERS } from './providers.js';
import { DEFAULTS, type Settings } from './settings.js';

const DEFAULT_CORE_URL = DEFAULTS.coreUrl;

/** Below this many tokens a second she cannot think at speaking speed. */
export const BRAIN_MIN_TOKENS_PER_SECOND = 10;

/** The two answers to "Where does Navi's brain live?". */
export type BrainHome = 'here' | 'elsewhere';

/** Loopback hosts: a core the desktop spawns itself. Anything else is somewhere else. */
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/** Which answer a core address means. An address that cannot be read is her own computer's. */
export function brainHome(coreUrl: string): BrainHome {
  try {
    return LOOPBACK.has(new URL(coreUrl).hostname.toLowerCase()) ? 'here' : 'elsewhere';
  } catch {
    return 'here';
  }
}

/** Whether the model fields are shown but cannot be edited: her model is set where she lives. */
export const modelFieldsReadOnly = (home: BrainHome): boolean => home === 'elsewhere';

// --- The speed check -------------------------------------------------------------------------

/**
 * What `brain:check` answers. A local brain is timed; a hosted one is only asked whether it can
 * be reached, and is sent no prompt. The next ticket reads `verdict` and the timings.
 *
 * `unreachable` covers a model that did not answer at all, or answered with nothing to measure.
 * A timing is null when the provider did not report it.
 */
export type BrainCheckResult = LocalBrainCheck | HostedBrainCheck;

export interface LocalBrainCheck {
  kind: 'local';
  verdict: 'ok' | 'too_slow' | 'unreachable';
  /** Time the model took to load, from the provider's own counter. */
  loadMs: number | null;
  /** From sending the prompt to the first token arriving. */
  firstTokenMs: number | null;
  tokensPerSecond: number | null;
}

export interface HostedBrainCheck {
  kind: 'hosted';
  verdict: 'ok' | 'unreachable';
  reachable: boolean;
}

export type BrainVerdict = BrainCheckResult['verdict'];

/** `too_slow` only when it was measured and is under the line. */
export function localVerdict(tokensPerSecond: number | null): LocalBrainCheck['verdict'] {
  if (tokensPerSecond === null) return 'unreachable';
  return tokensPerSecond < BRAIN_MIN_TOKENS_PER_SECOND ? 'too_slow' : 'ok';
}

export const TOO_SLOW_COPY =
  'This home is too slow for her to think locally. She can use an online model here, or live on a faster computer.';

/** What the check found, in the app's own plain voice. */
export function describeBrainCheck(result: BrainCheckResult): string {
  if (result.kind === 'hosted') {
    return result.reachable ? 'She can reach her online model.' : 'She cannot reach her online model from here.';
  }
  if (result.verdict === 'too_slow') return TOO_SLOW_COPY;
  if (result.verdict === 'unreachable') return 'Her model did not answer. Check that it is running.';
  const first = result.firstTokenMs === null ? '' : ` She starts answering in ${(result.firstTokenMs / 1000).toFixed(1)} seconds.`;
  return `This home is fast enough for her to think here.${first}`;
}

// --- Her model, read from where she lives ----------------------------------------------------

/** What `model:info` answers. Never a key, and nothing derived from one. */
export interface ModelInfo {
  provider: string;
  label: string;
  kind: 'local' | 'cloud';
  model: string;
}

/** `model:info`: the provider and model in force, built field by field so a key cannot ride along. */
export function modelInfoOf(settings: Settings): ModelInfo {
  const entry = providerById(settings.provider) ?? PROVIDERS[0];
  return {
    provider: entry.id,
    label: entry.label,
    kind: entry.kind,
    model: String(settings[entry.modelSetting]),
  };
}

/** The sentence under the read-only model fields. */
export const MODEL_SET_ELSEWHERE_COPY = 'Her model is changed on the computer where she lives.';

// --- The question, and moving her ------------------------------------------------------------

export const BRAIN_QUESTION = "Where does Navi's brain live?";

export const BRAIN_ANSWERS: Record<BrainHome, { title: string; detail: string }> = {
  here: {
    title: 'On this computer',
    detail: 'She thinks here, and her memory is kept here.',
  },
  elsewhere: {
    title: 'Somewhere else',
    detail: 'Her brain lives on another computer, and this one reaches her there. You can reach her from wherever you want.',
  },
};

/**
 * What first run and Settings save for each answer. "On this computer" is today's local core
 * (the desktop starts it); "Somewhere else" is an address and, if it wants one, a token. An
 * address that is not a ws:// one is not an answer yet, so it yields no patch.
 */
export function brainChoicePatch(home: BrainHome, address = '', token = ''): Partial<Settings> | null {
  if (home === 'here') return { coreUrl: DEFAULT_CORE_URL, coreToken: '' };
  const url = address.trim();
  if (!/^ws:\/\/\S+$/i.test(url) || brainHome(url) === 'here') return null;
  return token.trim() === '' ? { coreUrl: url } : { coreUrl: url, coreToken: token.trim() };
}

/** Changing the answer later does not move her; that is what the import is for. */
export const MOVING_COPY =
  'Changing this does not move what she remembers. To bring her memory with you, import it where she will live, with import-userdata.';

// --- What she keeps, and where it goes -------------------------------------------------------

/** The parts of the configuration the statement depends on, and nothing else. */
export interface BrainFacts {
  home: BrainHome;
  /** The model she thinks with, as the brain reports it. Null when it could not be read. */
  model: ModelInfo | null;
  /** Telegram is on at the brain. */
  telegram: boolean;
}

export interface Disclosure {
  /** Stable, so "seen" survives a restart and a reworded line. */
  id: string;
  text: string;
}

/** What she keeps is always true, whatever else is configured. */
const STORED_LINES: Disclosure[] = [
  { id: 'remembers', text: 'She remembers what you tell her, and what she sees on your screen.' },
  { id: 'stored', text: 'It is stored as files where her brain lives.' },
];

/** The lines for each way it leaves this computer, only the ones that apply. */
export function leavesLines(facts: BrainFacts): Disclosure[] {
  const out: Disclosure[] = [];
  if (facts.home === 'elsewhere') {
    out.push({ id: 'elsewhere', text: 'Her brain is somewhere else, so everything she sees travels there.' });
  }
  if (facts.model?.kind === 'cloud') {
    out.push({
      id: `online:${facts.model.provider}`,
      text: `She thinks with an online model, so what you say and what she sees go to ${facts.model.label}.`,
    });
  }
  if (facts.telegram) {
    out.push({ id: 'telegram', text: 'Telegram is on, so her messages pass through Telegram.' });
  }
  return out;
}

/** The whole statement, in order: what she keeps, then where it goes. */
export function brainStatement(facts: BrainFacts): { keeps: Disclosure[]; leaves: Disclosure[]; nothingLeaves: string | null } {
  const leaves = leavesLines(facts);
  return {
    keeps: STORED_LINES,
    leaves,
    nothingLeaves: leaves.length === 0 ? 'Nothing leaves this computer.' : null,
  };
}

/** Which ways out are in use now, as the ids stored once the person has read them. */
export const leaveIds = (facts: BrainFacts): string[] => leavesLines(facts).map((l) => l.id);

/** Ways out that apply now and have not been read yet. Empty means the statement stays quiet. */
export function unseenLeaves(facts: BrainFacts, seen: string): Disclosure[] {
  const known = new Set(seen.split(',').filter((s) => s !== ''));
  return leavesLines(facts).filter((l) => !known.has(l.id));
}

/**
 * The value to store when the statement has been read. Only what applies now: a way out that
 * stopped applying is forgotten, so it is announced again if it comes back.
 */
export const seenValue = (facts: BrainFacts): string => leaveIds(facts).join(',');
