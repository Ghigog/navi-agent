/**
 * The memory tools (NAV-93, NAV-171).
 *
 * `mission_statement.md` tells Navi to ask the user to help her remember what matters. These
 * are what makes that request mean something: when they answer, she can write it down.
 *
 * NAV-171 makes her the curator, in the manner of Hermes Agent. What she knows of them is in her
 * prompt as a snapshot frozen when the session opened, each line with a short id; `remember` and
 * `note_preference` take `replaces` to change one, `forget_memory` removes one, and every result
 * says how full that store is so she can make room by choice. A write goes to disk at once and is
 * in her snapshot from the next session. The past is no longer pushed into every turn: `recall`
 * searches session summaries and transcripts when she decides to look.
 *
 * These are the tools by their own names; the model sees them through `merged-tools.ts`.
 */

import {
  applyWrite,
  findEntry,
  forgetEntry,
  fullness,
  markUsed,
  MAX_ENTRY_CHARS,
  searchKnown,
  searchPast,
  useEntries,
  type EntryKind,
  type Memory,
  type MemoryWrite,
  type SessionLog,
} from '../shared/memory.js';
import type { Tool, ToolResult } from './tools.js';

/** The kept sessions `recall` searches beside the summaries. */
export interface PastSessions {
  list(): readonly SessionLog[];
  used(ids: readonly string[]): void;
}

export interface MemoryAccess {
  load(): Memory;
  save(next: Memory): void;
  /** Without it, `recall` searches the session summaries only. */
  past?: PastSessions;
  now?: () => number;
}

/** A fact longer than this is a paragraph, and the fact sheet is a budget (NAV-93). */
export const MAX_FACT_CHARS = MAX_ENTRY_CHARS;

/** The most facts and preferences one `recall` hands back, beside what it finds in the past. */
export const MAX_KNOWN = 3;

/** Fence around what `recall` found, so it reads as her own memory and not as instruction. */
export const RECALL_OPEN = '<your_memory>';
/** What `recall` says when it found nothing. The turn's outcome reads it as a lookup that came back empty. */
export const RECALL_EMPTY = 'Nothing in your memory matches that.';
export const RECALL_CLOSE = '</your_memory>';

const STORE: Record<EntryKind, string> = { fact: 'Facts', like: 'Likes', dislike: 'Dislikes' };

/** How full the store is, and a word about making room once it nearly is. */
export function fullnessLine(memory: Memory, kind: EntryKind): string {
  const pct = fullness(memory, kind);
  return `${STORE[kind]} ${pct}% full.${pct >= 80 ? ' Replace or forget one you no longer need.' : ''}`;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const failed = (content: string): ToolResult => ({ content, isError: true });

export function createMemoryTools(access: MemoryAccess): Tool[] {
  const now = access.now ?? Date.now;

  const write = (w: MemoryWrite): ToolResult => {
    const result = applyWrite(access.load(), w, now());
    if (!result.ok) return failed(result.reason);
    access.save(result.memory);
    const { entry, replaced, dropped } = result;
    return {
      // Making room or nearly full is worth telling them; a plain save is not.
      ...(dropped.length === 0 && fullness(result.memory, entry.kind) < 80 ? { settled: true } : {}),
      content: [
        `Saved as ${entry.id}: "${entry.text}"${replaced ? `, in place of ${replaced.id}` : ''}.`,
        fullnessLine(result.memory, entry.kind),
        ...(dropped.length > 0 ? [`To make room, forgot: ${dropped.map((d) => `"${d}"`).join(', ')}.`] : []),
      ].join(' '),
    };
  };

  const replacesProperty = {
    type: 'string',
    description: 'Only to change an entry already in your memory: the id shown before it.',
  };

  const remember: Tool = {
    schema: {
      name: 'remember',
      description:
        'Write something down about the user so you still know it next time. Use it when they ' +
        'tell you to remember something, and when they say something durable about themselves — ' +
        'what they work on, what they use, who they work with, how they like things done. Do not ' +
        'use it for what is happening right now, or for anything they have not actually said.',
      parameters: {
        type: 'object',
        properties: {
          fact: {
            type: 'string',
            description:
              'One short sentence, in the third person, e.g. "They work on a desktop app called ' +
              'Navi." Specific enough to be useful a month from now.',
          },
          replaces: replacesProperty,
        },
        required: ['fact'],
      },
    },
    async run(args): Promise<ToolResult> {
      const replaces = str(args['replaces']);
      return write({ kind: 'fact', text: str(args['fact']), ...(replaces ? { replaces } : {}) });
    },
  };

  const notePreference: Tool = {
    schema: {
      name: 'note_preference',
      description:
        'Note that the user liked or disliked how you did something. Use it when they tell you ' +
        'plainly — "that was perfect", "stop doing that" — not when you are guessing from tone.',
      parameters: {
        type: 'object',
        properties: {
          about: {
            type: 'string',
            description: 'What it was about, in a few words, e.g. "short answers with no preamble".',
          },
          liked: { type: 'boolean', description: 'True if they liked it, false if they did not.' },
          replaces: replacesProperty,
        },
        required: ['about', 'liked'],
      },
    },
    async run(args): Promise<ToolResult> {
      const replaces = str(args['replaces']);
      // A model that sends "false" as a string is a model, not a bug worth failing a turn over.
      let liked: boolean | undefined = args['liked'] === true || args['liked'] === 'true'
        ? true
        : args['liked'] === false || args['liked'] === 'false' ? false : undefined;
      // Replacing a preference without saying which side keeps it on the side it was.
      if (liked === undefined && replaces) {
        const old = findEntry(access.load(), replaces);
        liked = 'error' in old || old.kind !== 'dislike';
      }
      return write({ kind: liked === false ? 'dislike' : 'like', text: str(args['about']), ...(replaces ? { replaces } : {}) });
    },
  };

  const forget: Tool = {
    schema: {
      name: 'forget_memory',
      description: 'Remove one entry from your memory of the user, by its id.',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string', description: 'The id shown before the entry in your memory.' } },
        required: ['id'],
      },
    },
    async run(args): Promise<ToolResult> {
      const id = str(args['id']);
      if (id === '') return failed('the "id" field is empty');
      const result = forgetEntry(access.load(), id);
      if (!result.ok) return failed(result.reason);
      access.save(result.memory);
      return { content: `Forgot ${result.entry.id}: "${result.entry.text}". ${fullnessLine(result.memory, result.entry.kind)}`, settled: true };
    },
  };

  const recall: Tool = {
    schema: {
      name: 'recall',
      description: 'Search past conversations with the user, and what you noted about them, for something from before.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Words to look for.' } },
        required: ['query'],
      },
    },
    async run(args): Promise<ToolResult> {
      const query = str(args['query']);
      if (query === '') return failed('the "query" field is empty');
      const memory = access.load();
      const at = now();
      // What she was told first (most of it is not in her snapshot: memory.md), then the past.
      const known = searchKnown(memory, query, at).slice(0, MAX_KNOWN);
      const found = searchPast(memory.episodes, access.past?.list() ?? [], query, at);
      if (known.length === 0 && found.lines.length === 0) return { content: RECALL_EMPTY };
      // Found because she needed it: each is stronger for it, which is what fading reads.
      const used = markUsed(useEntries(memory, known, at), found.episodes, at);
      if (used !== memory) access.save(used);
      if (found.sessions.length > 0) access.past?.used(found.sessions);
      const safe = (line: string): string => line.split(RECALL_OPEN).join('').split(RECALL_CLOSE).join('');
      const said = { fact: '', like: 'They like: ', dislike: 'They dislike: ' } as const;
      const lines = [...known.map((e) => `- ${e.id}: ${said[e.kind]}${e.text}`), ...found.lines];
      return {
        content: ['From your memory, best match first:', RECALL_OPEN, ...lines.map(safe), RECALL_CLOSE].join('\n'),
      };
    },
  };

  return [remember, notePreference, forget, recall];
}
