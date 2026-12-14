/**
 * What she has seen of their habits: which apps, and at what hour (emotions.md §13, "Noticing").
 *
 * Two things come out of it. An app she has never seen them use is something she does not know,
 * and she can ask about it. An app opened around the same hour several days running is a pattern,
 * and she can say she noticed. Neither is decided here to be interesting: the record only says
 * "new" and "again", and what she makes of it is hers (`prompt/thought.ts`).
 *
 * What is kept is small on purpose: an app's name, when she first saw it, and for each of the last
 * few days the hour it first came to the front. No titles, no durations, nothing of what was in
 * it. It is only fed while she may notice activity, and apps on the deny list never reach it.
 *
 * Pure: the clock goes in. Every number is a first guess.
 */

const DAY = 24 * 60 * 60 * 1000;

/** One day an app was used: the local day, and the local hour it first came to the front. */
export interface Sighting {
  day: string;
  hour: number;
}

export interface AppHabit {
  /** When she first saw it. */
  firstAt: number;
  /** When she last saw it, to let the stalest go first. */
  lastAt: number;
  /** The last few days it was used, oldest first, one entry a day. */
  days: Sighting[];
  /** When she last said she had noticed the pattern. */
  saidAt?: number;
}

export interface Habits {
  /** When the record began. Null, nothing has been seen yet. */
  since: number | null;
  apps: Record<string, AppHabit>;
}

export const NO_HABITS: Habits = { since: null, apps: {} };

/** For this long after the record begins nothing is new: on day one every app would be. */
export const SETTLING_MS = 2 * DAY;
/** An app must have been in front this long to count: a flick past it is not using it. */
export const SEEN_AFTER_MS = 60_000;
/** Days kept per app. */
export const DAYS_KEPT = 10;
/** Apps kept. The one seen longest ago goes first. */
export const APPS_KEPT = 80;
/** This many days running, around the same hour, is a pattern. */
export const PATTERN_DAYS = 3;
/** "Around the same hour": within this many hours either way. */
export const PATTERN_HOURS = 1;
/** Having said so, she does not say it again about the same app for this long. */
export const PATTERN_REST_MS = 14 * DAY;

/** What she noticed, for a turn of her own. */
export type Noticing =
  | { kind: 'newApp'; app: string }
  | { kind: 'pattern'; app: string; days: number }
  /**
   * What her glance at the window they are in made of it (`prompt/glance.ts`): something she does
   * not understand, something she could be doing for them, or something of their own life.
   */
  | { kind: 'unknown' | 'could' | 'personal'; app: string; title: string }
  /**
   * A notification banner that came in (10 December 2026): what it said, in order. `app` is empty:
   * a banner is on screen whatever app is in front, and its first line is usually its app's name.
   * `read`: what her read of it made of it (`prompt/notification.ts`), once it has been read.
   * Only a banner read as one of these two is spoken about.
   */
  | { kind: 'notification'; app: ''; texts: readonly string[]; read?: 'personal' | 'unknown' };

const pad = (n: number): string => String(n).padStart(2, '0');
/** The local day, sortable: "2026-12-09". */
export const dayOf = (at: number): string => {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** The local day before `day`. */
const dayBefore = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number);
  return dayOf(new Date(y ?? 1970, (m ?? 1) - 1, (d ?? 1) - 1, 12).getTime());
};
/** Hours between two hours of the day, the short way round midnight. */
const hoursApart = (a: number, b: number): number => {
  const diff = Math.abs(a - b) % 24;
  return Math.min(diff, 24 - diff);
};

/**
 * They are using `app` now. Returns the record with it in, and whether it is new to her: never
 * seen before, on a record old enough that not everything is.
 */
export function seen(habits: Habits, app: string, now: number): { habits: Habits; isNew: boolean; changed: boolean } {
  const name = app.trim();
  if (name === '') return { habits, isNew: false, changed: false };
  const since = habits.since ?? now;
  const before = habits.apps[name];
  const day = dayOf(now);
  if (before !== undefined && before.days.at(-1)?.day === day) {
    // Already seen today. `lastAt` is only for choosing what to forget; it need not be to the minute.
    return { habits, isNew: false, changed: false };
  }
  const sighting: Sighting = { day, hour: new Date(now).getHours() };
  const habit: AppHabit = before === undefined
    ? { firstAt: now, lastAt: now, days: [sighting] }
    : { ...before, lastAt: now, days: [...before.days, sighting].slice(-DAYS_KEPT) };
  let apps: Record<string, AppHabit> = { ...habits.apps, [name]: habit };
  const names = Object.keys(apps);
  if (names.length > APPS_KEPT) {
    const stalest = names.filter((n) => n !== name).sort((a, b) => (apps[a]?.lastAt ?? 0) - (apps[b]?.lastAt ?? 0)).slice(0, names.length - APPS_KEPT);
    apps = Object.fromEntries(Object.entries(apps).filter(([n]) => !stalest.includes(n)));
  }
  return { habits: { since, apps }, isNew: before === undefined && now - since >= SETTLING_MS, changed: true };
}

/**
 * How many days running, today included, `app` has been opened around this hour. 0 when today is
 * not one of them, when it is not around the hour it was opened today, or when the run is too
 * short to be a pattern or she has said so lately.
 */
export function pattern(habits: Habits, app: string, now: number): number {
  const habit = habits.apps[app.trim()];
  if (habit === undefined) return 0;
  if (habit.saidAt !== undefined && now - habit.saidAt < PATTERN_REST_MS) return 0;
  const byDay = new Map(habit.days.map((s) => [s.day, s.hour]));
  let day = dayOf(now);
  const hour = byDay.get(day);
  // She says it as they open it, not hours into the session.
  if (hour === undefined || hoursApart(hour, new Date(now).getHours()) > PATTERN_HOURS) return 0;
  let run = 0;
  for (;;) {
    const h = byDay.get(day);
    if (h === undefined || hoursApart(h, hour) > PATTERN_HOURS) break;
    run += 1;
    day = dayBefore(day);
  }
  return run >= PATTERN_DAYS ? run : 0;
}

/** She said she noticed the pattern in `app`. */
export function saidPattern(habits: Habits, app: string, now: number): Habits {
  const habit = habits.apps[app.trim()];
  if (habit === undefined) return habits;
  return { ...habits, apps: { ...habits.apps, [app.trim()]: { ...habit, saidAt: now } } };
}

/** Reads a stored record back, dropping anything that is not one. */
export function coerceHabits(stored: unknown): Habits {
  if (stored === null || typeof stored !== 'object') return NO_HABITS;
  const d = stored as Record<string, unknown>;
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const apps: Record<string, AppHabit> = {};
  const raw = d['apps'];
  if (raw !== null && typeof raw === 'object') {
    for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
      if (value === null || typeof value !== 'object' || name.trim() === '') continue;
      const v = value as Record<string, unknown>;
      const firstAt = num(v['firstAt']);
      if (firstAt === null) continue;
      const days = (Array.isArray(v['days']) ? v['days'] : []).flatMap((s): Sighting[] => {
        if (s === null || typeof s !== 'object') return [];
        const e = s as Record<string, unknown>;
        const hour = num(e['hour']);
        return typeof e['day'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e['day']) && hour !== null && hour >= 0 && hour < 24
          ? [{ day: e['day'], hour: Math.floor(hour) }]
          : [];
      }).slice(-DAYS_KEPT);
      const saidAt = num(v['saidAt']);
      apps[name] = { firstAt, lastAt: num(v['lastAt']) ?? firstAt, days, ...(saidAt !== null ? { saidAt } : {}) };
    }
  }
  return { since: num(d['since']), apps };
}
