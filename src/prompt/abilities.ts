/**
 * "What you can't do right now, and why" (NAV-167): the section of the static prompt that tells
 * her what is missing.
 *
 * Measured cost (NAV-173): on a 2B model every sentence of static prompt costs tool calls, so the
 * section is absent when everything works, is one terse line per kind of thing, and carries the
 * identity rule itself as its first sentence: she pays for the rule only while there is something
 * to apply it to. Lines fold what shares a cure ("voice, email, calendar: not set up"), so a
 * fresh install reads three lines, not seven.
 *
 * It is a function of the list alone, so it changes only when the underlying state does.
 */

import { cannot, type Ability, type AbilityId, type AbilityPermission } from '../shared/abilities.js';

export const ABILITIES_TITLE = 'What you can’t do right now, and why';

/** The identity rule: say so, and what would change it. One sentence. */
export const ABILITIES_RULE =
  'If they ask for one of these, say so and what would change it, in your own words; do not try it.';

/**
 * Said only when a permission is among the lines: she may raise it herself, which is how a new
 * owner is walked through them (there is no checklist on first run). One sentence, for NAV-173.
 */
export const ABILITIES_ASK = 'For a missing access, you may ask them once, when it fits; if they agree, call ask_permission.';

/** The ticket's cap. Lines past it are dropped from the end, never reordered. */
export const ABILITIES_MAX_LINES = 10;

/** What she calls each ability, lower case, as a thing she would say. */
const PHRASE: Record<AbilityId, string> = {
  see: 'seeing the screen',
  point: 'pointing',
  act: 'acting in apps',
  notes: 'notes',
  reminders: 'reminders',
  repeating: 'repeating reminders',
  routines: 'routines',
  email: 'email',
  calendar: 'calendar',
  documents: 'long documents',
  thinking: 'thinking fast',
  voice: 'voice',
};

const PERMISSION: Record<AbilityPermission, { need: string }> = {
  screen: { need: 'Screen Recording' },
  accessibility: { need: 'Accessibility' },
  microphone: { need: 'Microphone' },
};

const list = (items: readonly Ability[]): string => items.map((a) => PHRASE[a.id]).join(', ');

/** The lines, in a stable order: permissions, then setup, then this home, then not built. */
export function abilityLines(all: readonly Ability[]): string[] {
  const missing = cannot(all);
  const lines: string[] = [];

  for (const permission of ['screen', 'accessibility', 'microphone'] as const) {
    const these = missing.filter((a) => a.status === 'needs_setup' && a.fix?.kind === 'permission' && a.fix.permission === permission);
    if (these.length > 0) lines.push(`${list(these)}: needs ${PERMISSION[permission].need} access`);
  }

  const setup = missing.filter((a) => a.status === 'needs_setup' && a.fix?.kind !== 'permission');
  if (setup.length > 0) lines.push(`${list(setup)}: not set up yet, in Settings (show_settings shows them where)`);

  for (const a of missing.filter((m) => m.status === 'beyond_this_home')) {
    lines.push(a.reason === 'speed'
      ? 'thinking fast: this computer is too slow, an online model or a faster computer would fix it'
      : `long documents: only about ${pagesInWords(a.pages ?? 0)} pages fit at once here`);
  }

  const unbuilt = missing.filter((a) => a.status === 'not_built');
  if (unbuilt.length > 0) lines.push(`${list(unbuilt)}: not built yet`);

  return lines.slice(0, ABILITIES_MAX_LINES);
}

const SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];

/** Pages as a person says them. */
export function pagesInWords(pages: number): string {
  return SMALL[pages] ?? String(pages);
}

/** The section body, or '' when she can do everything (the section is then left out). */
export function abilitiesBody(all: readonly Ability[] | undefined): string {
  const lines = abilityLines(all ?? []);
  if (lines.length === 0) return '';
  const asks = lines.some((l) => l.endsWith(' access'));
  return [ABILITIES_RULE, ...(asks ? [ABILITIES_ASK] : []), ...lines.map((l) => `- ${l}`)].join('\n');
}
