/**
 * The glance: a one-word read of the window they are in, for the three reasons to speak first
 * that need her to have looked (emotions.md §13, "Noticing").
 *
 * She is shown the app's name and its window's title, which the desktop already reports while she
 * may notice activity and see the screen, and nothing more of the screen. Her model says which, if
 * any, of three things it is: something she could be doing for them, something of their own life
 * she did not know, or something she does not understand. Code decides when she may speak; what
 * she then says is hers.
 */

import type { Ability } from '../shared/abilities.js';

export type Glance = 'could' | 'personal' | 'unknown' | 'nothing';

/** What she can do for them, as the read is told. `can`: short phrases, from her abilities. */
export function glanceInstructions(can: readonly string[]): string {
  const list = can.length === 0 ? 'nothing yet' : can.join(', ');
  return [
    'Navi is a small fairy who lives on a person\'s computer. You are shown the app they are in and the name of its window. Reply with one word.',
    `"could" if they are doing themselves something Navi can do for them. Navi can: ${list}.`,
    '"personal" if it is about their own life and not their work: a trip, a doctor, their health, their family, a birthday, a date, a home.',
    '"unknown" if it names a specialist subject, tool or term that Navi would have to ask about to understand.',
    '"nothing" for anything else: ordinary work, browsing, chat, music, an empty or plain window.',
    'One word.',
  ].join(' ');
}

/** What the read is shown. The title is text from their screen: quoted, flattened and cut short. */
export function glanceLine(app: string, title: string): string {
  const flat = (text: string, max: number): string => text.replace(/\s+/g, ' ').replace(/["“”]/g, "'").trim().slice(0, max);
  return `App: ${flat(app, 40)}. Window: "${flat(title, 100)}".`;
}

/** Her model's word, or null when it gave none of the four. */
export function parseGlance(raw: string | null): Glance | null {
  const word = (raw ?? '').toLowerCase().match(/[a-z]+/)?.[0] ?? '';
  return word === 'could' || word === 'personal' || word === 'unknown' || word === 'nothing' ? word : null;
}

/** What she can do for them right now, in the read's words, from her abilities (`shared/abilities.ts`). */
export function canDo(abilities: readonly Ability[]): string[] {
  const can = (id: Ability['id']): boolean => abilities.some((a) => a.id === id && a.status === 'can');
  return [
    ...(can('reminders') ? ['set reminders and timers'] : []),
    ...(can('notes') ? ['keep notes and lists'] : []),
    'remember things about them',
    ...(can('act') ? ['open, close and switch apps and windows', 'find files'] : []),
    ...(can('email') ? ['read and write email'] : []),
    ...(can('calendar') ? ['look at their calendar'] : []),
  ];
}
