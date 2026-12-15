/**
 * Restless: four clocks, one per part of her, counting the time since something new happened
 * there ("Navi's fatigue and play", Boredom). `restless` because Boredom is already one of her
 * eight moods (High Courage, High Wisdom, Low Power), which stays as it is.
 *
 * | Part    | Set back by                                                      | Not reset by            |
 * | ------- | --------------------------------------------------------------- | ----------------------- |
 * | power   | a skill working that had not worked in the last 7 days          | the same skill again    |
 * | courage | a new memory about them, or their answer to a question about them | small talk            |
 * | wisdom  | a new memory, a web search that worked, or an answered question | a recall of what she had |
 * | bond    | the Love Meter moving `BOND_MOVES_AT` from where it last stood, by what happened (not time apart) | the meter settling by itself |
 *
 * Something new knocks its clock back by `KNOCK_BACK` rather than to zero, so a chatty sitting
 * still leaves her room to get restless; and a burst of new things inside `KNOCK_ONCE_MS` (one
 * conversation that keeps ten memories) knocks once. What she finds while playing is her own doing
 * and clears the clock it fed.
 *
 * Repeats never reset a clock: someone who only ever asks her to open apps keeps her Power fed
 * (each success still earns its +2) while her Power clock keeps running.
 *
 * The clocks only run while they are at the Mac, so a week away makes her lonely (the Love
 * Meter's job), never bored. The lines are sized so one sitting of an hour or two can get there.
 *
 * When they are there and a part has gone stale, she may say so first (`restlessBid`): at most one
 * bid a day about each part, and `RESTLESS_BIDS_A_DAY` in all. The code only says which part; the
 * presence loop hands her one line for it, and the words are hers. Pure: the clock goes in. Every
 * number is a first guess.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const PARTS = ['power', 'courage', 'wisdom', 'bond'] as const;
export type Part = (typeof PARTS)[number];

/** Time at the Mac with nothing new before she is restless about each part. */
export const RESTLESS_AFTER: Record<Part, number> = {
  wisdom: 30 * MINUTE,
  courage: 1 * HOUR,
  power: 90 * MINUTE,
  bond: 2 * HOUR,
};

/** How far something new takes a clock back: a third of its line. */
export const KNOCK_BACK: Record<Part, number> = {
  wisdom: RESTLESS_AFTER.wisdom / 3,
  courage: RESTLESS_AFTER.courage / 3,
  power: RESTLESS_AFTER.power / 3,
  bond: RESTLESS_AFTER.bond / 3,
};

/** New things for one part closer together than this knock its clock back once (wall clock). */
export const KNOCK_ONCE_MS = 15 * MINUTE;

/** A skill that has not worked in this long is new again when it does (wall clock). */
export const SKILL_NEW_AFTER_MS = 7 * 24 * HOUR;

/** How far the Love Meter must move, by what happened, from where the bond clock last reset. */
export const BOND_MOVES_AT = 20;

/** At most this many restless bids a day, and one a day about each part. */
export const RESTLESS_BIDS_A_DAY = 2;

/** One report of presence counts for at most this long, so a missed tick or a sleep cannot add a day. */
export const MAX_PRESENT_STEP_MS = 2 * 60_000;

/** Memory and notes, which are what she knows, not what she can do: never new for Power. */
export const NOT_SKILLS: ReadonlySet<string> = new Set([
  'recall', 'find_notes', 'list_notes', 'save_memory', 'save_note', 'remember', 'note_preference', 'forget_memory',
]);

/** Searches that bring her something from outside: one that worked is new to Wisdom. */
export const FINDING: ReadonlySet<string> = new Set(['search_web', 'search_wikipedia']);

export interface Restless {
  /** Time at the Mac since something new happened, per part. */
  stale: Record<Part, number>;
  /** When each part last had something new (wall clock), null for never. */
  freshAt: Record<Part, number | null>;
  /** What last reset each part, in a few words, for diagnostics. */
  why: Record<Part, string>;
  /** When each skill last worked (wall clock). Kept for `SKILL_NEW_AFTER_MS`. */
  skills: Record<string, number>;
  /** How far the Love Meter has moved, by what happened, since the bond clock last reset. */
  love: number;
  /** The local day `said` counts, and the parts she has spoken first about in it. */
  day: string;
  said: Part[];
}

const each = <T>(v: T): Record<Part, T> => ({ power: v, courage: v, wisdom: v, bond: v });

export const NOT_RESTLESS: Restless = { stale: each(0), freshAt: each(null), why: each(''), skills: {}, love: 0, day: '', said: [] };

/** They were at the Mac for `ms`: every clock runs. */
export function atTheMac(r: Restless, ms: number): Restless {
  const step = Math.max(0, Math.min(ms, MAX_PRESENT_STEP_MS));
  if (step === 0) return r;
  const stale = { ...r.stale };
  for (const p of PARTS) stale[p] += step;
  return { ...r, stale };
}

/**
 * Something new happened to this part: its clock goes back `KNOCK_BACK`, once in `KNOCK_ONCE_MS`.
 * `clear` takes it to zero instead (what she found while playing). `freshAt` is when it last moved.
 */
export function freshen(r: Restless, part: Part, why: string, now: number, clear = false): Restless {
  const last = r.freshAt[part];
  const burst = !clear && last !== null && now >= last && now - last < KNOCK_ONCE_MS;
  if (burst) return r;
  return {
    ...r,
    stale: { ...r.stale, [part]: clear ? 0 : Math.max(0, r.stale[part] - KNOCK_BACK[part]) },
    freshAt: { ...r.freshAt, [part]: now },
    why: { ...r.why, [part]: why },
  };
}

/**
 * Skills that worked this turn. A skill not seen working in the last week is new and freshens
 * Power; every one is remembered as working now. Returns the new ones, for the log.
 */
export function skillsWorked(r: Restless, names: readonly string[], now: number): { restless: Restless; fresh: string[] } {
  const skills: Record<string, number> = {};
  for (const [name, at] of Object.entries(r.skills)) if (now - at < SKILL_NEW_AFTER_MS) skills[name] = at;
  const fresh: string[] = [];
  for (const name of names) {
    if (NOT_SKILLS.has(name)) continue;
    if (skills[name] === undefined && !fresh.includes(name)) fresh.push(name);
    skills[name] = now;
  }
  let next: Restless = { ...r, skills };
  if (fresh.length > 0) next = freshen(next, 'power', `new skill: ${fresh.join(', ')}`, now);
  return { restless: next, fresh };
}

/** The Love Meter moved by what happened (an exchange, a touch, a hit). Time apart is not passed here. */
export function loveMoved(r: Restless, delta: number, now: number): { restless: Restless; fresh: boolean } {
  if (!Number.isFinite(delta) || delta === 0) return { restless: r, fresh: false };
  const love = r.love + delta;
  if (Math.abs(love) < BOND_MOVES_AT) return { restless: { ...r, love }, fresh: false };
  return { restless: { ...freshen(r, 'bond', `love ${love > 0 ? '+' : ''}${love}`, now), love: 0 }, fresh: true };
}

/** The parts she is restless about now, stalest first relative to its line. */
export function restlessAbout(r: Restless): Part[] {
  return PARTS.filter((p) => r.stale[p] >= RESTLESS_AFTER[p])
    .sort((a, b) => r.stale[b] / RESTLESS_AFTER[b] - r.stale[a] / RESTLESS_AFTER[a]);
}

const dayKey = (now: number): string => new Date(now).toDateString();

/** The record with the day's bids rolled to `now`'s day. */
export function rolledRestless(r: Restless, now: number): Restless {
  const day = dayKey(now);
  return r.day === day ? r : { ...r, day, said: [] };
}

/** The part she may speak first about now, or null: restless, not said today, and the day's bids not spent. */
export function restlessBid(r: Restless, now: number): Part | null {
  const c = rolledRestless(r, now);
  if (c.said.length >= RESTLESS_BIDS_A_DAY) return null;
  return restlessAbout(c).find((p) => !c.said.includes(p)) ?? null;
}

/** She spoke first about this part. */
export function restlessSaid(r: Restless, part: Part, now: number): Restless {
  const c = rolledRestless(r, now);
  return c.said.includes(part) ? c : { ...c, said: [...c.said, part] };
}

const NAME: Record<Part, string> = { power: 'Power', courage: 'Courage', wisdom: 'Wisdom', bond: 'Relationship' };

/** Minutes under two hours, else hours to one decimal. */
const hours = (ms: number): string => (ms < 2 * HOUR ? `${Math.round(ms / MINUTE)} min` : `${(ms / HOUR).toFixed(1)} h`);

/** One line per part, for Diagnostics and the log. */
export function describeRestless(r: Restless, formatTime: (at: number) => string = (at) => new Date(at).toLocaleString()): string[] {
  return PARTS.map((p) => {
    const share = Math.round((100 * r.stale[p]) / RESTLESS_AFTER[p]);
    const state = r.stale[p] >= RESTLESS_AFTER[p] ? 'restless' : `${share}% of the way`;
    const last = r.freshAt[p] === null ? 'nothing new yet' : `last new ${formatTime(r.freshAt[p]!)} (${r.why[p]})`;
    const love = p === 'bond' ? `, meter moved ${r.love > 0 ? '+' : ''}${r.love} of ${BOND_MOVES_AT}` : '';
    return `${NAME[p]}: ${hours(r.stale[p])} at the Mac with nothing new of ${hours(RESTLESS_AFTER[p])}, ${state}; ${last}${love}`;
  });
}

/** Reads a stored record back. */
export function coerceRestless(stored: unknown): Restless {
  if (stored === null || typeof stored !== 'object') return NOT_RESTLESS;
  const d = stored as Record<string, unknown>;
  const rec = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' ? v as Record<string, unknown> : {});
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const stale = each(0);
  const freshAt = each<number | null>(null);
  const why = each('');
  for (const p of PARTS) {
    stale[p] = Math.max(0, num(rec(d['stale'])[p]) ?? 0);
    freshAt[p] = num(rec(d['freshAt'])[p]);
    const w = rec(d['why'])[p];
    why[p] = typeof w === 'string' ? w.slice(0, 120) : '';
  }
  const skills: Record<string, number> = {};
  for (const [name, at] of Object.entries(rec(d['skills']))) {
    const t = num(at);
    if (t !== null && name.length <= 60) skills[name] = t;
  }
  const said = Array.isArray(d['said'])
    ? (d['said'] as unknown[]).filter((p, i, all): p is Part => PARTS.includes(p as Part) && all.indexOf(p) === i)
    : [];
  return { stale, freshAt, why, skills, love: num(d['love']) ?? 0, day: typeof d['day'] === 'string' ? d['day'] : '', said };
}
