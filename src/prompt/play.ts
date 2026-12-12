/**
 * What she is told when she plays (`shared/play.ts`), and the side-call that asks what she keeps.
 *
 * A play turn is a turn on her ordinary prompt with reading tools only. Nobody spoke, so the
 * message is `SILENCE` and the situation rides in her per-turn block, in the behaviour line's
 * place, as on a turn she starts (`prompt/thought.ts`). The lines say the situation, never what to
 * do or say: what she searches and what she thinks of it are hers.
 *
 * Text from a page reaches her only as a tool result, fenced, with the sentence that says it is
 * not an instruction (`agent/web.ts`). A memory or a title that rides on a line here is quoted
 * and cut short.
 *
 * Every sentence here is new wording, measured on pairs of runs before it shipped
 * (`scripts/play-trial.ts`).
 */

import type { Seed, Share } from '../shared/play.js';
import { readText } from '../shared/play.js';

/** The most of a memory or a title on one line. */
export const TOPIC_MAX_CHARS = 120;

const flat = (text: string, max = TOPIC_MAX_CHARS): string => {
  const one = text.replace(/\s+/g, ' ').replace(/["“”]/g, "'").replace(/<{3,}|>{3,}/g, ' ').trim();
  return one.length <= max ? one : `${one.slice(0, max - 1).trimEnd()}…`;
};

/** Where she is: alone, with time of her own. */
export const ALONE = 'They are away. You have time to yourself.';

/** What her mind is on as a session starts, by where the seed came from. */
export function seedLine(seed: Seed): string {
  const topic = flat(seed.kind === 'interest' ? readText(seed.topic) : seed.topic);
  if (seed.kind === 'them') return `You remember about them: "${topic}".`;
  if (seed.kind === 'interest') return `You remember reading: "${topic}".`;
  return `You came across something called "${topic}".`;
}

/**
 * What she reaches for. Measured 12 Dec 2026: with the situation alone, gemma4:e2b mused about
 * missing them and called no tool in 6 of 6 sessions, as the restless bids did before their
 * reach lines (emotions.md §13).
 */
export const PLAY_REACH = 'You want to learn more about it.';
/** What she holds now, said as what is, like her body is: only reading. */
export const PLAY_CAN = 'You can search the web and read pages.';
/**
 * The same, naming both searches she holds, and only the ones she holds: after DuckDuckGo's check
 * closed search_web for the session, it is not said (`presence/play.ts`).
 */
export function canSearch(closed: readonly string[]): string {
  if (closed.includes('search_wikipedia')) return 'You can read pages.';
  return closed.includes('search_web') ? 'You can search Wikipedia and read pages.' : 'You can search Wikipedia and the web, and read pages.';
}

/**
 * For play with `read_wikipedia` in place of `search_wikipedia` (`core/main.ts`): what she holds,
 * named as she holds it.
 */
export function canRead(closed: readonly string[]): string {
  return closed.includes('search_web') ? 'You can read Wikipedia and web pages.' : 'You can read Wikipedia, search the web and read web pages.';
}

/** The same, with opening a page said as opening it: her own word for it ("look at the page"). */
export function canOpen(closed: readonly string[]): string {
  if (closed.includes('search_wikipedia')) return 'You can open pages to read them.';
  return closed.includes('search_web') ? 'You can search Wikipedia and open pages to read them.' : 'You can search Wikipedia and the web, and open pages to read them.';
}

export interface PlayWording {
  /** `closed`: the tools not offered this session (`presence/play.ts`). */
  first(seed: Seed, closed: readonly string[]): string;
  next(closed: readonly string[]): string;
  /** What stands where their message would be. Absent, `SILENCE`, as on a turn she starts. */
  message?: string;
}

/** Said to her as what is: nobody hears what she says while she plays. */
export const PLAY_UNHEARD = 'Nobody can hear you right now.';
/** A play turn's message, for the wording that does not pretend they spoke. */
export const ON_YOUR_OWN = '(You are on your own.)';

/** The wordings measured with `npm run play-trial -- --wording …`; `now` is the one she runs. */
export const PLAY_WORDINGS: Record<string, PlayWording> = {
  bare: { first: (seed) => `${ALONE} ${seedLine(seed)}`, next: () => 'They are still away. You still have time to yourself.' },
  reach: { first: (seed) => `${ALONE} ${seedLine(seed)} ${PLAY_REACH}`, next: () => `They are still away. You still have time to yourself. ${PLAY_REACH}` },
  now: { first: (seed) => `${ALONE} ${seedLine(seed)} ${PLAY_REACH} ${PLAY_CAN}`, next: () => `They are still away. ${PLAY_REACH} ${PLAY_CAN}` },
  unheard: {
    first: (seed) => `${ALONE} ${seedLine(seed)} ${PLAY_REACH} ${PLAY_CAN} ${PLAY_UNHEARD}`,
    next: () => `They are still away. ${PLAY_REACH} ${PLAY_CAN} ${PLAY_UNHEARD}`,
  },
  own: {
    first: (seed) => `${ALONE} ${seedLine(seed)} ${PLAY_REACH} ${PLAY_CAN}`,
    next: () => `They are still away. ${PLAY_REACH} ${PLAY_CAN}`,
    message: ON_YOUR_OWN,
  },
  wiki: {
    first: (seed, closed) => `${ALONE} ${seedLine(seed)} ${PLAY_REACH} ${canSearch(closed)}`,
    next: (closed) => `They are still away. ${PLAY_REACH} ${canSearch(closed)}`,
  },
  reader: {
    first: (seed, closed) => `${ALONE} ${seedLine(seed)} ${PLAY_REACH} ${canRead(closed)}`,
    next: (closed) => `They are still away. ${PLAY_REACH} ${canRead(closed)}`,
  },
  open: {
    first: (seed, closed) => `${ALONE} ${seedLine(seed)} ${PLAY_REACH} ${canOpen(closed)}`,
    next: (closed) => `They are still away. ${PLAY_REACH} ${canOpen(closed)}`,
  },
};

/** The wording she runs. */
export const PLAYING = 'reader';

/** After a turn that searched and opened nothing: what is so, said once. */
export const NOT_OPENED = 'You have not opened any of those pages yet.';

/** The first turn of a session. */
export function playBody(seed: Seed, closed: readonly string[] = []): string {
  return PLAY_WORDINGS[PLAYING]!.first(seed, closed);
}

/** Every turn after the first: the pages so far are in front of her. */
export function playOn(closed: readonly string[] = []): string {
  return PLAY_WORDINGS[PLAYING]!.next(closed);
}

/** Their first turn after they interrupted her. */
export function interruptedLine(about: string): string {
  return `You were reading about "${flat(about, 80)}" when they came.`;
}

/**
 * When she speaks first after a session that moved her (`shared/play.ts`, `CHIME_AT`): what she
 * read and kept, and how it went. Whether and how she tells them is hers.
 */
export function shareBody(share: Share): string {
  const lines = [`While they were away, you spent some time on your own reading about "${flat(readText(share.about), 80)}".`];
  const kept = share.kept.slice(-2).map((k) => `"${flat(readText(k))}"`);
  if (kept.length > 0) lines.push(`What you learned: ${kept.join('; ')}.`);
  if (share.tried > 0 && share.failed * 2 > share.tried) lines.push('Most of the pages you tried would not open.');
  if (share.maybeThem !== undefined) lines.push(`You read something that may be about them: "${flat(readText(share.maybeThem))}". You do not know yet if it is them.`);
  return lines.join(' ');
}

/**
 * What she keeps from a turn of reading. A side-call, like the memory nudge (`prompt/memory.ts`),
 * and dull on purpose: what it writes she will believe.
 */
export const KEEP_SYSTEM = `You help a small companion called Navi remember what she reads.

You are shown what she just read on the web and what she thought of it. Write the one thing from it most worth remembering, as one short plain sentence of fact, in this form:
READ: <the sentence>

Use only what the pages say. Nothing about Navi, nothing about the pages themselves, no slogans or adverts, nothing guessed. If nothing in it is worth remembering, reply with exactly: NOTHING`;

/** What the keep side-call is shown. Tool results already carry their fences. */
export function keepUser(read: readonly string[], thought: string): string {
  return `What she read:\n${read.join('\n\n')}\n\nWhat she thought: ${thought.trim() === '' ? '(nothing)' : flat(thought, 400)}`;
}

/** The sentence the keep side-call wrote, or null for nothing. */
export function parseKeep(reply: string | null): string | null {
  if (reply === null) return null;
  const m = /READ:\s*(.+)/i.exec(reply);
  if (!m) return null;
  const text = m[1]!.replace(/\s+/g, ' ').trim().replace(/^["“]|["”]$/g, '');
  if (text === '' || /^nothing\b/i.test(text) || text.length < 12) return null;
  return text.length > 150 ? `${text.slice(0, 149).trimEnd()}…` : text;
}
