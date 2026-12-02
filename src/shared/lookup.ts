/**
 * The search the app makes for her before she replies (emotions.md §7): Wisdom Low and a question.
 *
 * Her facts and preferences reach the model as a snapshot frozen when the session opened (NAV-171),
 * and her notes and the past only when she calls `find_notes` or `recall`. This looks through all
 * of it for the user's message, by the same keywords those tools match on, and returns the few
 * best lines. It reads the stores as they are now, so something saved earlier in this session is
 * found although the snapshot does not have it yet.
 *
 * Pure, and it changes nothing: a hit here is not marked as used, which is `recall`'s to do.
 */

import { entries, searchPast, type Memory, type SessionLog } from './memory.js';
import { searchNotes, type Notes } from './notes.js';
import { keywords } from './text.js';

/** The most lines handed back. The per-turn block has room for less than this. */
export const MAX_FOUND = 3;

export interface LookupSources {
  memory: Memory;
  /** Kept session transcripts, when there are any. */
  sessions?: readonly SessionLog[];
  notes?: Notes;
}

/**
 * What she has on the message, best first: facts and preferences, then notes, then the past.
 * Empty when nothing shares a keyword with it.
 */
export function lookUp(sources: LookupSources, asked: string, now = Date.now()): string[] {
  // "What's my sister's name?" has to find "sister": the possessive comes off before matching.
  const message = asked.replace(/[‘’]/g, "'").replace(/'s\b/gi, '');
  const terms = keywords(message);
  if (terms.size === 0) return [];

  const hits = (text: string): number => {
    let n = 0;
    for (const word of keywords(text)) if (terms.has(word)) n++;
    return n;
  };
  const said = { fact: '', like: 'They like: ', dislike: 'They dislike: ' } as const;
  const known = entries(sources.memory)
    .map((e) => ({ text: `${said[e.kind]}${e.text}`, hits: hits(e.text) }))
    .filter((e) => e.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .map((e) => e.text);

  const notes = sources.notes ? searchNotes(sources.notes, message, MAX_FOUND).map((n) => `Note: ${n.text}`) : [];
  const past = searchPast(sources.memory.episodes, sources.sessions ?? [], message, now).lines
    .map((line) => line.replace(/^- /, ''));

  return [...known, ...notes, ...past].slice(0, MAX_FOUND);
}
