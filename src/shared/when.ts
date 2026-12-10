/**
 * Turning "in 20 minutes" into a timestamp (NAV-100).
 *
 * Resolved **at write time**, which is the whole point of this file existing. The alternative —
 * storing "tomorrow morning" and working out what it meant when the reminder is due — asks a 3B
 * local model to do date arithmetic against a clock, at the moment the answer has to be right,
 * with nobody watching. Resolving now means the model's only job is to hand over the words the
 * user said, and a wrong answer is visible immediately: Navi says when she will remind you.
 *
 * The other rule is **reject rather than guess**. "Later", "soon", "when I get a chance" are not
 * times. A reminder set for a moment the user did not mean is worse than a clarifying question,
 * because they will not find out until it does not fire.
 *
 * Pure, and every function takes `now`, so a test can sit at any instant it likes.
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** When a day-level expression means, with no time of day given. */
export const DEFAULT_HOUR = 9;
/** "Tonight", and "this evening". */
export const EVENING_HOUR = 20;
/** "This afternoon". */
export const AFTERNOON_HOUR = 14;

export type Resolution =
  | { ok: true; at: number }
  /** `reason` is written to be shown to the user through the model, so it asks rather than states. */
  | { ok: false; reason: string };

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
};

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, forty_five: 45, sixty: 60, half: 0.5,
};

/** Words that look like a time and are not one. Matching them is how "reject rather than guess" works. */
const VAGUE = /\b(later|soon|sometime|some time|eventually|in a (bit|while|moment)|when (i|you)\b|before long|shortly|whenever|at some point)\b/;

const count = (raw: string): number | null => {
  const numeric = Number(raw);
  if (Number.isFinite(numeric)) return numeric;
  return NUMBER_WORDS[raw.toLowerCase()] ?? null;
};

/**
 * Sets a clock time on a date, in local time.
 *
 * Local rather than UTC on purpose: "at 3pm" means three in the afternoon where the user is
 * sitting, and a reminder that fires at 3pm UTC is a reminder that fires at the wrong time
 * everywhere except one meridian.
 */
function at(base: Date, hour: number, minute = 0): Date {
  const d = new Date(base);
  d.setHours(hour, minute, 0, 0);
  return d;
}

/**
 * Reads a clock time out of a phrase: "3pm", "15:30", "at 9", "noon".
 *
 * Returns null when there is no time of day in it, which is different from there being no time
 * *at all* — "tomorrow" has a day and no clock, and gets `DEFAULT_HOUR`.
 */
export function clockTime(text: string): { hour: number; minute: number } | null {
  if (/\bnoon|midday\b/.test(text)) return { hour: 12, minute: 0 };
  if (/\bmidnight\b/.test(text)) return { hour: 0, minute: 0 };

  const match = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/.exec(text);
  if (!match) return null;

  const [, rawHour, rawMinute, meridiem] = match;
  let hour = Number(rawHour);
  const minute = rawMinute === undefined ? 0 : Number(rawMinute);
  if (hour > 23 || minute > 59) return null;

  // A bare number with no am/pm and no colon is only a clock time if something said "at". "in 3
  // hours" must not be read as "at 3 o'clock", which is the mistake that makes a reminder fire
  // at a plausible-looking wrong moment.
  const explicit = meridiem !== undefined || rawMinute !== undefined || /\bat\s+\d/.test(text);
  if (!explicit) return null;

  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;

  return { hour, minute };
}

function partOfDay(text: string): number | null {
  if (/\bmorning\b/.test(text)) return DEFAULT_HOUR;
  if (/\bafternoon\b/.test(text)) return AFTERNOON_HOUR;
  if (/\b(evening|tonight)\b/.test(text)) return EVENING_HOUR;
  return null;
}

/**
 * Resolves a natural-language time to an instant, or says it cannot.
 *
 * Order matters: relative offsets first, because "in 3 hours" contains a number that the clock
 * reader would otherwise be tempted by; then named days; then a bare clock time, which means
 * today if it is still ahead and tomorrow if it is not.
 */
export function resolveWhen(text: string, now = Date.now(), guess = false): Resolution {
  const raw = text.trim();
  if (raw === '') return { ok: false, reason: 'no time was given' };

  const lower = raw.toLowerCase();
  const nowDate = new Date(now);

  // An explicit timestamp, which is what a model should send when the user gave a date.
  const iso = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?/.exec(raw);
  if (iso) {
    const parsed = new Date(raw.replace(' ', 'T'));
    if (!Number.isNaN(parsed.getTime())) return future(parsed.getTime(), now, guess);
  }

  if (VAGUE.test(lower)) {
    // A best guess, when she is sure enough of them to make one (Nico, 10 December 2026).
    if (guess) return { ok: true, at: now + GUESS_LATER_MS };
    return { ok: false, reason: `"${raw}" is not a specific time` };
  }

  // "in 20 minutes", "in half an hour", "in a couple of days"
  const relative = /\bin\s+(?:about\s+|around\s+)?([a-z0-9]+)(?:\s+an?)?\s*(second|minute|min|hour|hr|day|week|month)s?\b/.exec(lower);
  if (relative) {
    const n = count(relative[1]!);
    if (n === null) return { ok: false, reason: `could not read "${relative[1]}" as a number of ${relative[2]}s` };

    const unit = relative[2]!;
    const ms =
      unit.startsWith('sec') ? 1000
      : unit.startsWith('min') ? MINUTE
      : unit.startsWith('h') ? HOUR
      : unit === 'day' ? DAY
      : unit === 'week' ? 7 * DAY
      : 30 * DAY;
    return future(now + n * ms, now, guess);
  }

  const clock = clockTime(lower);
  const hour = clock?.hour ?? partOfDay(lower);
  const minute = clock?.minute ?? 0;

  if (/\btomorrow\b/.test(lower)) {
    return future(at(new Date(now + DAY), hour ?? DEFAULT_HOUR, minute).getTime(), now, guess);
  }
  if (/\btoday\b/.test(lower) && hour !== null) {
    return future(at(nowDate, hour, minute).getTime(), now, guess);
  }

  // "on friday", "next monday". "next" pushes past this week's one, which is what people mean
  // by it even when today is Wednesday and Friday is still ahead.
  const named = /\b(next\s+)?(sunday|sun|monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat)\b/.exec(lower);
  if (named) {
    const target = WEEKDAYS[named[2]!]!;
    const candidate = at(nowDate, hour ?? DEFAULT_HOUR, minute);
    let delta = (target - candidate.getDay() + 7) % 7;
    if (delta === 0 && candidate.getTime() <= now) delta = 7;
    if (named[1] !== undefined && delta < 7) delta += 7;
    return future(candidate.getTime() + delta * DAY, now, guess);
  }

  if (/\bnext week\b/.test(lower)) {
    return future(at(new Date(now + 7 * DAY), hour ?? DEFAULT_HOUR, minute).getTime(), now, guess);
  }

  // A bare clock time: today if it is still ahead, tomorrow if it has gone. "Remind me at 8" at
  // nine in the evening means tomorrow morning, and everybody knows it.
  if (hour !== null) {
    const todayAt = at(nowDate, hour, minute).getTime();
    return { ok: true, at: todayAt > now ? todayAt : todayAt + DAY };
  }

  return { ok: false, reason: `could not work out when "${raw}" is` };
}

/** "Later", guessed. */
export const GUESS_LATER_MS = 2 * HOUR;

/** A time already gone is refused, or with `guess` taken as the same time tomorrow. */
function future(when: number, now: number, guess = false): Resolution {
  if (!Number.isFinite(when)) return { ok: false, reason: 'that is not a time' };
  if (when <= now) {
    if (guess && when + DAY > now) return { ok: true, at: when + DAY };
    return { ok: false, reason: 'that time has already passed' };
  }
  return { ok: true, at: when };
}

/**
 * A reminder that repeats (NAV-168). Closed fields the model fills in: nothing reads "every" out of
 * the user's words (NAV-83). `at` is local time, 24-hour "HH:MM".
 */
export type Repeat =
  | { every: 'day'; at: string }
  | { every: 'week'; on: Weekday[]; at: string }
  /** A day the month does not have means its last day: the 31st is 30 April and 28 or 29 February. */
  | { every: 'month'; on: number; at: string };

/** In `Date.getDay()` order. */
export const WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
export type Weekday = (typeof WEEKDAY_NAMES)[number];

export type RepeatResolution = { ok: true; repeat: Repeat } | { ok: false; reason: string };

/**
 * Checks the fields of a `repeat` object, or says what is wrong with them. Used for what the model
 * sends and for what is read back off disk, so both are held to one shape.
 */
export function resolveRepeat(fields: unknown, guessFrom?: number): RepeatResolution {
  const no = (reason: string): RepeatResolution => ({ ok: false, reason });
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) {
    return no('`repeat` must be an object with `every`, and optionally `on` and `at`');
  }
  const extra = Object.keys(fields).find((key) => !['every', 'on', 'at'].includes(key));
  if (extra !== undefined) return no(`\`repeat\` takes only \`every\`, \`on\` and \`at\`, not \`${extra}\``);

  const { every, on, at: atField } = fields as { every?: unknown; on?: unknown; at?: unknown };
  const absent = (v: unknown): boolean => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

  let hour = DEFAULT_HOUR;
  let minute = 0;
  if (!absent(atField)) {
    const lower = typeof atField === 'string' ? atField.toLowerCase() : '';
    const part = partOfDay(lower);
    const clock = clockTime(lower) ?? (part === null ? null : { hour: part, minute: 0 });
    if (clock === null) return no(`could not read "${String(atField)}" as a time of day`);
    ({ hour, minute } = clock);
  }
  const at = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

  if (every === 'day') {
    if (!absent(on)) return no('a daily reminder takes no `on` — for particular weekdays use `every: "week"`');
    return { ok: true, repeat: { every, at } };
  }

  if (every === 'week') {
    // Guessed as today's weekday when she is sure enough to guess; otherwise it is missing.
    if (absent(on)) {
      if (guessFrom === undefined) return no('a weekly reminder needs a day of the week');
      return { ok: true, repeat: { every, on: [WEEKDAY_NAMES[new Date(guessFrom).getDay()]!], at } };
    }
    const names = (Array.isArray(on) ? on : String(on).split(/,|\s|\band\b/))
      .map((v) => String(v).trim().toLowerCase())
      .filter((v) => v !== '');
    const days = new Set<number>();
    for (const name of names) {
      const day = WEEKDAYS[name] ?? WEEKDAYS[name.replace(/s$/, '')];
      if (day === undefined) return no(`"${name}" is not a day of the week`);
      days.add(day);
    }
    if (days.size === 0) return no('a weekly reminder needs a day of the week');
    return { ok: true, repeat: { every, on: [...days].sort((a, b) => a - b).map((d) => WEEKDAY_NAMES[d]!), at } };
  }

  if (every === 'month') {
    if (absent(on)) {
      if (guessFrom === undefined) return no('a monthly reminder needs a day of the month');
      return { ok: true, repeat: { every, on: new Date(guessFrom).getDate(), at } };
    }
    const match = /^\s*(\d{1,2})(?:st|nd|rd|th)?\s*$/i.exec(String(on));
    const day = match ? Number(match[1]) : NaN;
    if (!(day >= 1 && day <= 31)) return no(`"${String(on)}" is not a day of the month (1 to 31)`);
    return { ok: true, repeat: { every, on: day, at } };
  }

  return no('`repeat.every` must be "day", "week" or "month"');
}

/**
 * The first occurrence strictly after `after`.
 *
 * Built from calendar parts in local time, never by adding 24 hours, so "Fridays at two" stays at
 * two across a clock change. A time the spring change skips fires an hour later that day; a time
 * the autumn change repeats fires once, the first time round.
 */
export function nextOccurrence(repeat: Repeat, after: number): number {
  const [hour, minute] = repeat.at.split(':').map(Number) as [number, number];
  const from = new Date(after);
  const year = from.getFullYear();
  const month = from.getMonth();

  // Each search starts one period back: a skipped time just before midnight lands on the next day.
  if (repeat.every === 'month') {
    for (let i = -1; ; i++) {
      const days = new Date(year, month + i + 1, 0).getDate();
      const candidate = new Date(year, month + i, Math.min(repeat.on, days), hour, minute).getTime();
      if (candidate > after) return candidate;
    }
  }

  for (let i = -1; ; i++) {
    const candidate = new Date(year, month, from.getDate() + i, hour, minute);
    // The weekday of the intended date, read at noon where no clock change can move it.
    const weekday = WEEKDAY_NAMES[new Date(year, month, from.getDate() + i, 12).getDay()]!;
    if (repeat.every === 'week' && !repeat.on.includes(weekday)) continue;
    if (candidate.getTime() > after) return candidate.getTime();
  }
}

/** The schedule as Navi should say it back: "every Friday at 2:00 PM". */
export function describeRepeat(repeat: Repeat): string {
  const [hour, minute] = repeat.at.split(':').map(Number) as [number, number];
  const time = new Date(2000, 0, 1, hour, minute).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

  if (repeat.every === 'day') return `every day at ${time}`;
  if (repeat.every === 'week') {
    const names = repeat.on.map((d) => d[0]!.toUpperCase() + d.slice(1));
    const list = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`;
    return `every ${list} at ${time}`;
  }
  const n = repeat.on;
  const suffix = n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th';
  const short = n > 28 ? ' (the last day in shorter months)' : '';
  return `every month on the ${n}${suffix}${short} at ${time}`;
}

/**
 * How Navi should say a time back.
 *
 * She always says it, because saying it is the check: resolving at write time means a
 * misreading is visible immediately rather than at the moment the reminder does not fire.
 */
export function describeWhen(when: number, now = Date.now()): string {
  const delta = when - now;
  if (delta < HOUR) return `in ${Math.max(1, Math.round(delta / MINUTE))} minutes`;

  const date = new Date(when);
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (delta < DAY && new Date(now).getDate() === date.getDate()) return `today at ${time}`;
  if (delta < 2 * DAY) return `tomorrow at ${time}`;
  return `${date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })} at ${time}`;
}
