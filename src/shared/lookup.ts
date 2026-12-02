/**
 * The search the app makes for her before she replies (emotions.md §7): Wisdom Low and a question.
 *
 * Her facts and preferences reach the model as a snapshot frozen when the session opened (NAV-171),
 * and her notes and the past only when she calls `find_notes` or `recall`. This looks through all
 * of it for the user's message, by the same keywords those tools match on, and returns the few
 * best lines. It reads the stores as they are now, so something saved earlier in this session is
 * found although the snapshot does not have it yet.
 *
 * Pure, and it changes nothing. `search` also says which facts and preferences it found, so the
 * caller can mark them used once the turn they were handed to her on is scored (memory.md).
 */

import { searchKnown, searchPast, type Entry, type Memory, type SessionLog } from './memory.js';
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

export interface Found {
  /** What she has on the message, best first. */
  lines: string[];
  /** The fact or preference behind each line, in step with `lines`; null for a note or the past. */
  entries: (Entry | null)[];
}

/**
 * What she has on the message, best first: facts and preferences, then notes, then the past.
 * Empty when nothing shares a keyword with it.
 */
export function search(sources: LookupSources, asked: string, now = Date.now()): Found {
  // "What's my sister's name?" has to find "sister": the possessive comes off before matching.
  const message = asked.replace(/[‘’]/g, "'").replace(/'s\b/gi, '');
  if (keywords(message).size === 0) return { lines: [], entries: [] };

  const said = { fact: '', like: 'They like: ', dislike: 'They dislike: ' } as const;
  const known = searchKnown(sources.memory, message, now).map((entry) => ({ line: `${said[entry.kind]}${entry.text}`, entry }));

  const notes = sources.notes ? searchNotes(sources.notes, message, MAX_FOUND).map((n) => `Note: ${n.text}`) : [];
  const past = searchPast(sources.memory.episodes, sources.sessions ?? [], message, now).lines
    .map((line) => line.replace(/^- /, ''));

  const all = [...known, ...[...notes, ...past].map((line) => ({ line, entry: null }))].slice(0, MAX_FOUND);
  return { lines: all.map((f) => f.line), entries: all.map((f) => f.entry) };
}

/** The lines of `search` alone. */
export function lookUp(sources: LookupSources, asked: string, now = Date.now()): string[] {
  return search(sources, asked, now).lines;
}
