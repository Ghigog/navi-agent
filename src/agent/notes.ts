/**
 * The note and reminder tools (NAV-100).
 *
 * Four tools over one store. The interesting one is `set_reminder`, and what makes it work is
 * that the time is resolved **here**, at write time, rather than stored as words and worked out
 * later. Asking a 3B local model to do date arithmetic against a clock at the moment a reminder
 * is due — with nobody watching — is how a reminder quietly fails. Resolving now means the
 * model's only job is to pass on the words the user said, and a misreading is visible
 * immediately, because Navi says the time back.
 *
 * These are read/write-own-data tools. Writing to her own store is not acting on the user's
 * machine, so they are outside NAV-91's computer-use confirmation flow by design.
 */

import { describeRepeat, describeWhen, nextOccurrence, resolveRepeat, resolveWhen, type Repeat } from '../shared/when.js';
import type { Note } from '../shared/notes.js';
import type { Tool, ToolResult } from './tools.js';

/** What the notes lookup says when there is nothing. The turn's outcome reads it as a lookup that came back empty. */
export const NOTES_EMPTY = 'They have not saved any notes or reminders yet.';

export interface NoteWriter {
  save(text: string, tags: readonly string[]): Note;
  /** With `repeat`, `due` is the first occurrence. */
  remind(text: string, due: number, repeat?: Repeat): Note;
  search(query: string): Note[];
  upcoming(): Note[];
  repeating(): Note[];
  remove(id: string): void;
  /**
   * Whether she is sure enough of them to take a best guess at a vague time (her Courage is High).
   * Absent or false, a time that cannot be read is refused and the reason is all she gets.
   */
  guesses?(): boolean;
}

/** A note longer than this is a document. She is not a document store. */
export const MAX_NOTE_CHARS = 1000;

function line(note: Note, now: number): string {
  const when = note.due === undefined ? new Date(note.at).toISOString().slice(0, 10) : describeWhen(note.due, now);
  const kind = note.due === undefined ? '' : note.firedAt === undefined ? 'reminder, ' : 'reminder, done, ';
  return `- (${kind}${when}) ${note.text}`;
}

/** Nested fields reach the model in the native schema; the description carries them into the prompt. */
const REPEAT_PARAMETER = {
  type: 'object',
  description:
    'Only for a reminder that repeats, instead of `when`: {"every": "day" | "week" | "month", ' +
    '"on": weekday names for week (e.g. "friday") or the day of the month for month (e.g. "31"), ' +
    'omitted for day, "at": time of day such as "15:00", "3pm" or "afternoon" (9am if omitted)}.',
  properties: {
    every: { type: 'string', enum: ['day', 'week', 'month'], description: 'How often.' },
    on: { type: 'string', description: 'Week: weekday names, comma-separated. Month: day of the month, 1 to 31.' },
    at: { type: 'string', description: 'Time of day: "15:00", "3pm", "noon", "morning", "afternoon" or "evening".' },
  },
  required: ['every'],
  additionalProperties: false,
};

/** Models fill an optional argument they are not using with nothing, in several spellings. */
const unused = (value: unknown): boolean =>
  value === undefined || value === null || value === '' ||
  (typeof value === 'object' && Object.keys(value).length === 0);

function repeatLine(note: Note, now: number): string {
  return `- [${note.id}] (${describeRepeat(note.repeat!)}, next ${describeWhen(note.due!, now)}) ${note.text}`;
}

export function createNoteTools(writer: NoteWriter, now: () => number = Date.now): Tool[] {
  const saveNote: Tool = {
    schema: {
      name: 'save_note',
      description:
        'Write something down for the user to find later. Use it when they say "note that", ' +
        '"write this down", "remember for me" — anything they want kept in their own words ' +
        'rather than something you inferred about them.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'The note, in the user\'s own words as far as possible.' },
          tags: { type: 'string', description: 'Optional comma-separated labels to find it by later.' },
        },
        required: ['text'],
      },
    },
    async run(args): Promise<ToolResult> {
      const text = typeof args['text'] === 'string' ? args['text'].trim() : '';
      if (text === '') return { content: 'Nothing to save: `text` was empty.', isError: true };
      if (text.length > MAX_NOTE_CHARS) {
        return { content: `That is too long to save as a note (limit ${MAX_NOTE_CHARS} characters).`, isError: true };
      }

      const tags = typeof args['tags'] === 'string' ? args['tags'].split(',') : [];
      const note = writer.save(text, tags);
      return { content: `Saved: ${note.text}`, settled: true };
    },
  };

  const setReminder: Tool = {
    schema: {
      name: 'set_reminder',
      description:
        'Remind the user about something at a particular time. Pass on the time exactly as they ' +
        'said it — "in 20 minutes", "tomorrow at 3pm", "friday" — and do not work out a date ' +
        'yourself. If they were vague, this will tell you so, and you should ask them when they ' +
        'actually mean rather than picking a time for them. For something every day, week or ' +
        'month, fill in `repeat` and leave `when` out.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'What to remind them about.' },
          when: {
            type: 'string',
            description: 'When, in the user\'s own words. Not a date you calculated. Needed unless `repeat` is given.',
          },
          repeat: REPEAT_PARAMETER,
        },
        required: ['text'],
      },
    },
    async run(args): Promise<ToolResult> {
      const text = typeof args['text'] === 'string' ? args['text'].trim() : '';
      const whenText = typeof args['when'] === 'string' ? args['when'].trim() : '';
      if (text === '') return { content: 'Nothing to be reminded of: `text` was empty.', isError: true };

      if (!unused(args['repeat'])) {
        if (whenText !== '') {
          return {
            content: 'No reminder set: give `when` or `repeat`, not both. For a repeating one put the time of day in `repeat.at`.',
            isError: true,
          };
        }
        const checked = resolveRepeat(args['repeat'], writer.guesses?.() === true ? now() : undefined);
        if (!checked.ok) return { content: `No reminder set: ${checked.reason}.`, isError: true };

        const first = nextOccurrence(checked.repeat, now());
        writer.remind(text, first, checked.repeat);
        return {
          content: `Repeating reminder set ${describeRepeat(checked.repeat)}, first ${describeWhen(first, now())}: ${text}.`,
          receipt: describeRepeat(checked.repeat),
        };
      }

      const resolved = resolveWhen(whenText, now(), writer.guesses?.() === true);
      if (!resolved.ok) {
        // Only what could not be guessed at all is refused (`shared/when.ts`); a guess is set and
        // shown on the receipt, where a wrong one is seen while it can still be corrected.
        return { content: `No reminder set: ${resolved.reason}.`, isError: true };
      }

      writer.remind(text, resolved.at);
      // Said back, always. Resolving at write time is only a safeguard if the user hears the
      // answer while they can still correct it.
      return { content: `Reminder set for ${describeWhen(resolved.at, now())}: ${text}.`, receipt: describeWhen(resolved.at, now()) };
    },
  };

  const listNotes: Tool = {
    schema: {
      name: 'list_notes',
      description:
        'Look through the notes and reminders the user has saved. Use it when they ask what they ' +
        'noted, what is coming up, or what they said about something. An empty query lists the ' +
        'most recent.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Words to search for. Leave empty to list the most recent.' },
        },
        required: [],
      },
    },
    async run(args): Promise<ToolResult> {
      const query = typeof args['query'] === 'string' ? args['query'] : '';
      const t = now();
      const found = writer.search(query);
      // Repeating ones have a section of their own, with the schedule and the id that removes them.
      const repeats = writer.repeating();
      const notes = found.filter((n) => n.repeat === undefined);
      const ahead = writer.upcoming().filter((n) => n.repeat === undefined);

      if (notes.length === 0 && ahead.length === 0 && repeats.length === 0) {
        return { content: NOTES_EMPTY };
      }

      const parts: string[] = [];
      if (notes.length > 0) parts.push(['Notes:', ...notes.map((n) => line(n, t))].join('\n'));
      if (ahead.length > 0) parts.push(['Coming up:', ...ahead.map((n) => line(n, t))].join('\n'));
      if (repeats.length > 0) parts.push(['Repeating reminders:', ...repeats.map((n) => repeatLine(n, t))].join('\n'));
      return { content: parts.join('\n\n') };
    },
  };

  const removeReminder: Tool = {
    schema: {
      name: 'remove_reminder',
      description:
        'Stop a repeating reminder for good. Use it only when they ask for one to stop. Takes the ' +
        'id that list_notes shows beside it.',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string', description: 'The id in square brackets from list_notes.' } },
        required: ['id'],
      },
    },
    async run(args): Promise<ToolResult> {
      const id = typeof args['id'] === 'string' ? args['id'].trim().replace(/^\[|\]$/g, '') : '';
      const note = writer.repeating().find((n) => n.id === id);
      if (!note) {
        return { content: 'Nothing removed: no repeating reminder has that id.', isError: true };
      }
      writer.remove(note.id);
      return { content: `Removed the repeating reminder: ${note.text}`, settled: true };
    },
  };

  return [saveNote, setReminder, listNotes, removeReminder];
}
