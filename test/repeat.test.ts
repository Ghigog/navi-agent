/**
 * Reminders that repeat (NAV-168).
 *
 * Everything runs in New York time on a fake clock, so the clock changes tested here are real ones
 * whatever zone the machine running the tests is in.
 */

import { describe, expect, it } from 'vitest';
import { createNoteTools } from '../src/agent/notes.js';
import { createReminders } from '../src/main/reminders.js';
import {
  addReminder, coerceNotes, deleteNote, repeating, searchNotes, upcoming, type Notes,
} from '../src/shared/notes.js';
import { describeRepeat, nextOccurrence, resolveRepeat, type Repeat } from '../src/shared/when.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Set before any date below is built. Vitest runs each test file in a process of its own.
process.env.TZ = 'America/New_York';

/** A local time, month written as people count it. */
const local = (year: number, month: number, day: number, hour = 0, minute = 0): number =>
  new Date(year, month - 1, day, hour, minute).getTime();

const show = (at: number): string => {
  const d = new Date(at);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** The next `count` occurrences, each found from the one before. */
function run(repeat: Repeat, after: number, count: number): number[] {
  const found: number[] = [];
  for (let at = after; found.length < count; ) found.push((at = nextOccurrence(repeat, at)));
  return found;
}

/** Wednesday 9 September 2026, half past ten. */
const NOW = local(2026, 9, 9, 10, 30);
const FRIDAYS: Repeat = { every: 'week', on: ['friday'], at: '14:00' };
const DAILY: Repeat = { every: 'day', at: '09:00' };

describe('nextOccurrence', () => {
  it('runs in the zone these tests are written for', () => {
    expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(300);
    expect(new Date(2026, 6, 1).getTimezoneOffset()).toBe(240);
  });

  it('finds a weekly weekday, then the one a week later', () => {
    expect(run(FRIDAYS, NOW, 2).map(show)).toEqual(['2026-09-11 14:00', '2026-09-18 14:00']);
  });

  it('is strictly after: the moment itself is not the next one', () => {
    const friday = local(2026, 9, 11, 14);
    expect(nextOccurrence(FRIDAYS, friday - 1)).toBe(friday);
    expect(show(nextOccurrence(FRIDAYS, friday))).toBe('2026-09-18 14:00');
  });

  it('takes the nearest of several weekdays', () => {
    const repeat: Repeat = { every: 'week', on: ['monday', 'thursday'], at: '08:15' };
    expect(run(repeat, NOW, 3).map(show)).toEqual(['2026-09-10 08:15', '2026-09-14 08:15', '2026-09-17 08:15']);
  });

  it('finds today for a daily one still ahead, otherwise tomorrow', () => {
    expect(show(nextOccurrence({ every: 'day', at: '11:00' }, NOW))).toBe('2026-09-09 11:00');
    expect(show(nextOccurrence(DAILY, NOW))).toBe('2026-09-10 09:00');
  });

  it('puts the 31st on the last day of shorter months, and returns to the 31st', () => {
    const repeat: Repeat = { every: 'month', on: 31, at: '09:00' };
    expect(run(repeat, local(2027, 1, 1), 5).map(show)).toEqual([
      '2027-01-31 09:00', '2027-02-28 09:00', '2027-03-31 09:00', '2027-04-30 09:00', '2027-05-31 09:00',
    ]);
  });

  it('knows a leap February, and crosses a year end', () => {
    const repeat: Repeat = { every: 'month', on: 31, at: '09:00' };
    expect(run(repeat, local(2027, 12, 15), 3).map(show)).toEqual([
      '2027-12-31 09:00', '2028-01-31 09:00', '2028-02-29 09:00',
    ]);
  });

  it('keeps the clock time when the clocks go forward', () => {
    // 14 March 2027: 02:00 becomes 03:00.
    const found = run(DAILY, local(2027, 3, 12, 12), 3);
    expect(found.map(show)).toEqual(['2027-03-13 09:00', '2027-03-14 09:00', '2027-03-15 09:00']);
    expect(found[1]! - found[0]!).toBe(23 * HOUR);
  });

  it('fires a time the spring change skips an hour later that day, once, then returns', () => {
    const repeat: Repeat = { every: 'day', at: '02:30' };
    expect(run(repeat, local(2027, 3, 13, 12), 2).map(show)).toEqual(['2027-03-14 03:30', '2027-03-15 02:30']);
  });

  it('keeps the clock time when the clocks go back', () => {
    // 1 November 2026: 02:00 becomes 01:00.
    const found = run(DAILY, local(2026, 10, 30, 12), 3);
    expect(found.map(show)).toEqual(['2026-10-31 09:00', '2026-11-01 09:00', '2026-11-02 09:00']);
    expect(found[1]! - found[0]!).toBe(25 * HOUR);
  });

  it('fires a time the autumn change repeats only once', () => {
    const repeat: Repeat = { every: 'day', at: '01:30' };
    const first = nextOccurrence(repeat, local(2026, 10, 31, 12));
    expect(new Date(first).toISOString()).toBe('2026-11-01T05:30:00.000Z');
    expect(show(nextOccurrence(repeat, first))).toBe('2026-11-02 01:30');
    // Nor between the two passes through that hour.
    expect(show(nextOccurrence(repeat, first + 45 * MINUTE))).toBe('2026-11-02 01:30');
  });

  it('keeps a weekly time across both changes', () => {
    const sundays: Repeat = { every: 'week', on: ['sunday'], at: '14:00' };
    expect(run(sundays, local(2026, 10, 24), 3).map(show)).toEqual([
      '2026-10-25 14:00', '2026-11-01 14:00', '2026-11-08 14:00',
    ]);
    expect(run(sundays, local(2027, 3, 6), 3).map(show)).toEqual([
      '2027-03-07 14:00', '2027-03-14 14:00', '2027-03-21 14:00',
    ]);
  });
});

describe('the fields of a repeat', () => {
  const read = (fields: unknown): Repeat => {
    const result = resolveRepeat(fields);
    if (!result.ok) throw new Error(result.reason);
    return result.repeat;
  };

  it('reads clock times and the named times of day', () => {
    const at = (value: string): string => read({ every: 'day', at: value }).at;
    expect(at('15:30')).toBe('15:30');
    expect(at('3pm')).toBe('15:00');
    expect(at('noon')).toBe('12:00');
    expect(at('midnight')).toBe('00:00');
    expect(at('morning')).toBe('09:00');
    expect(at('Afternoon')).toBe('14:00');
    expect(at('evening')).toBe('20:00');
  });

  it('uses the default hour when no time is given', () => {
    expect(read({ every: 'day' }).at).toBe('09:00');
  });

  it('reads weekdays as a string or a list, tidied into week order', () => {
    expect(read({ every: 'week', on: 'Fridays and mon' })).toMatchObject({ on: ['monday', 'friday'] });
    expect(read({ every: 'week', on: ['thursday', 'thursday'] })).toMatchObject({ on: ['thursday'] });
  });

  it('reads a day of the month', () => {
    expect(read({ every: 'month', on: 31 })).toMatchObject({ on: 31 });
    expect(read({ every: 'month', on: '1st' })).toMatchObject({ on: 1 });
  });

  it.each([
    ['not an object', 'every friday'],
    ['no frequency', {}],
    ['an unknown frequency', { every: 'fortnight' }],
    ['an extra field', { every: 'day', until: 'June' }],
    ['a vague time', { every: 'day', at: 'later' }],
    ['an impossible time', { every: 'day', at: '25:00' }],
    ['days on a daily one', { every: 'day', on: 'friday' }],
    ['a week with no day', { every: 'week' }],
    ['a week on a non-day', { every: 'week', on: 'someday' }],
    ['a month with no day', { every: 'month' }],
    ['a month on the 32nd', { every: 'month', on: 32 }],
    ['a month on a weekday', { every: 'month', on: 'friday' }],
  ])('refuses %s', (_name, fields) => {
    expect(resolveRepeat(fields).ok).toBe(false);
  });

  it('says a schedule back', () => {
    expect(describeRepeat(FRIDAYS)).toMatch(/^every Friday at /);
    expect(describeRepeat({ every: 'month', on: 31, at: '09:00' })).toContain('31st (the last day in shorter months)');
    expect(describeRepeat({ every: 'month', on: 12, at: '09:00' })).toContain('the 12th at');
  });
});

/** A hand-driven clock and timer. `sleep` moves time on without letting the timer run. */
function clock(start: number) {
  let t = start;
  let timer: { fn: () => void; at: number } | null = null;
  const runDue = (): void => {
    while (timer !== null && timer.at <= t) {
      const due = timer;
      timer = null;
      due.fn();
    }
  };
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number) => {
      timer = { fn, at: t + ms };
      return 0 as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: () => {
      timer = null;
    },
    /** Runs every timer at its own moment on the way. */
    advanceTo(end: number) {
      while (timer !== null && timer.at <= end) {
        t = timer.at;
        runDue();
      }
      t = end;
    },
    sleep(end: number) {
      t = end;
    },
    wake: runDue,
  };
}

function stand(store: Notes, start: number) {
  const c = clock(start);
  const fired: string[] = [];
  const logged: string[] = [];
  let current = store;
  const reminders = createReminders({
    read: () => current,
    write: (next) => {
      current = next;
    },
    fire: (notes) => fired.push(...notes.map((n) => `${n.text} @ ${show(n.due!)}`)),
    log: (line) => logged.push(line),
    now: c.now,
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
  });
  return {
    reminders, fired, logged, clock: c,
    current: () => current,
    set: (next: Notes) => {
      current = next;
    },
  };
}

const reminder = (repeat: Repeat, created = NOW, text = 'bins'): Notes =>
  addReminder({ notes: [] }, text, nextOccurrence(repeat, created), created, repeat).store;

describe('firing a repeating reminder', () => {
  it('fires, re-arms, and fires again a week later', () => {
    const s = stand(reminder(FRIDAYS), NOW);
    s.reminders.start();
    expect(s.reminders.armedFor()).toBe(local(2026, 9, 11, 14));

    s.clock.advanceTo(local(2026, 9, 11, 14));
    expect(s.fired).toEqual(['bins @ 2026-09-11 14:00']);
    expect(s.reminders.armedFor()).toBe(local(2026, 9, 18, 14));
    expect(s.current().notes[0]?.firedAt).toBeUndefined();

    s.clock.advanceTo(local(2026, 9, 18, 14) - 1);
    expect(s.fired).toHaveLength(1);
    s.clock.advanceTo(local(2026, 9, 18, 14));
    expect(s.fired).toEqual(['bins @ 2026-09-11 14:00', 'bins @ 2026-09-18 14:00']);
    expect(s.logged).toEqual([]);
  });

  /** Set on Wednesday for 09:00 daily; the app next starts at `start`. */
  const startedAt = (start: number) => {
    const s = stand(reminder(DAILY), start);
    s.reminders.start();
    return s;
  };

  it('fires a missed occurrence once when under twelve hours late', () => {
    const s = startedAt(local(2026, 9, 10, 21) - 1);
    expect(s.fired).toEqual(['bins @ 2026-09-10 09:00']);
    expect(s.reminders.armedFor()! > s.clock.now()).toBe(true);
    expect(show(s.current().notes[0]!.due!)).toBe('2026-09-11 09:00');

    const again = stand(s.current(), s.clock.now() + MINUTE);
    again.reminders.start();
    expect(again.fired).toEqual([]);
  });

  it('skips one twelve hours late or more, logging it without its text', () => {
    const s = startedAt(local(2026, 9, 10, 21));
    expect(s.fired).toEqual([]);
    expect(show(s.current().notes[0]!.due!)).toBe('2026-09-11 09:00');
    expect(s.logged).toHaveLength(1);
    expect(s.logged[0]).toContain('skipped');
    expect(s.logged[0]).not.toContain('bins');
  });

  it('after days away, fires once for the latest occurrence if that one is fresh', () => {
    const s = startedAt(local(2026, 9, 14, 10));
    expect(s.fired).toEqual(['bins @ 2026-09-14 09:00']);
    expect(show(s.current().notes[0]!.due!)).toBe('2026-09-15 09:00');
  });

  it('after days away, fires nothing if even the latest is stale', () => {
    const s = startedAt(local(2026, 9, 14, 23));
    expect(s.fired).toEqual([]);
    expect(show(s.current().notes[0]!.due!)).toBe('2026-09-15 09:00');
  });

  it('applies the same rule on waking from sleep', () => {
    const s = stand(reminder(FRIDAYS), NOW);
    s.reminders.start();
    s.clock.sleep(local(2026, 9, 12, 8));
    s.clock.wake();
    expect(s.fired).toEqual([]);
    expect(s.reminders.armedFor()).not.toBeNull();
    s.clock.advanceTo(local(2026, 9, 18, 14));
    expect(s.fired).toEqual(['bins @ 2026-09-18 14:00']);
  });

  it('does not stall if something else refreshes before the old timer runs', () => {
    const s = stand(reminder(DAILY), NOW);
    s.reminders.start();
    s.clock.sleep(local(2026, 9, 10, 10));
    s.set(addReminder(s.current(), 'tea', local(2026, 9, 10, 11), s.clock.now()).store);
    s.reminders.refresh();
    s.clock.wake();
    expect(s.fired).toEqual(['bins @ 2026-09-10 09:00']);
    expect(s.reminders.armedFor()).toBe(local(2026, 9, 10, 11));
  });

  it('stays armed when saying it throws', () => {
    const c = clock(local(2026, 9, 10, 10));
    let current = reminder(DAILY);
    const reminders = createReminders({
      read: () => current,
      write: (next) => {
        current = next;
      },
      fire: () => {
        throw new Error('the chat window went away');
      },
      now: c.now,
      setTimer: c.setTimer,
      clearTimer: c.clearTimer,
    });

    expect(() => reminders.start()).toThrow('went away');
    expect(reminders.armedFor()).toBe(local(2026, 9, 11, 9));
  });
});

describe('the tools', () => {
  function tools(initial: Notes = { notes: [] }) {
    let store = initial;
    const made = createNoteTools({
      save: () => {
        throw new Error('not used');
      },
      remind: (text, due, repeat) => {
        const result = addReminder(store, text, due, NOW, repeat);
        store = result.store;
        return result.note;
      },
      search: (query) => searchNotes(store, query),
      upcoming: () => upcoming(store, NOW),
      repeating: () => repeating(store),
      remove: (id) => {
        store = deleteNote(store, id);
      },
    }, () => NOW);
    return {
      run: (name: string, args: Record<string, unknown>) => made.find((t) => t.schema.name === name)!.run(args),
      store: () => store,
    };
  }

  it('sets a repeating reminder from the fields and says the schedule back', async () => {
    const t = tools();
    const result = await t.run('set_reminder', { text: 'bins', repeat: { every: 'week', on: 'friday', at: 'afternoon' } });

    expect(result.isError).toBeUndefined();
    expect(result.content).toContain('every Friday at');
    expect(t.store().notes[0]).toMatchObject({ due: local(2026, 9, 11, 14), repeat: FRIDAYS });
  });

  it('sets nothing when the fields are wrong', async () => {
    const t = tools();
    const result = await t.run('set_reminder', { text: 'bins', repeat: { every: 'week' } });
    expect(result.isError).toBe(true);
    expect(result.content).toContain('needs a day of the week');
    expect(t.store().notes).toEqual([]);
  });

  it('never reads a schedule out of the words in `when` (NAV-83)', async () => {
    const t = tools();
    await t.run('set_reminder', { text: 'bins', when: 'every friday at 2pm' });
    expect(t.store().notes[0]?.repeat).toBeUndefined();
  });

  it('refuses `when` and `repeat` together rather than dropping one', async () => {
    const t = tools();
    const result = await t.run('set_reminder', { text: 'bins', when: 'friday', repeat: { every: 'day' } });
    expect(result.isError).toBe(true);
    expect(t.store().notes).toEqual([]);
  });

  it.each([null, '', {}])('treats an empty `repeat` (%j) as a one-off', async (repeat) => {
    const t = tools();
    await t.run('set_reminder', { text: 'tea', when: 'in 20 minutes', repeat });
    expect(t.store().notes[0]).toMatchObject({ due: NOW + 20 * MINUTE });
    expect(t.store().notes[0]?.repeat).toBeUndefined();
  });

  it('lists repeating reminders with their schedule and id, whatever the search', async () => {
    const t = tools(reminder(FRIDAYS));
    const id = t.store().notes[0]!.id;

    for (const query of ['', 'nothing matches this']) {
      const { content } = await t.run('list_notes', { query });
      expect(content).toContain('Repeating reminders:');
      expect(content).toContain(`[${id}] (every Friday at`);
      expect(content.match(/bins/g)).toHaveLength(1);
    }
  });

  it('removes one only when asked to, by id', async () => {
    const t = tools(reminder(FRIDAYS));
    const id = t.store().notes[0]!.id;

    expect((await t.run('remove_reminder', { id: 'nope' })).isError).toBe(true);
    expect(t.store().notes).toHaveLength(1);

    const result = await t.run('remove_reminder', { id: `[${id}]` });
    expect(result.content).toContain('bins');
    expect(t.store().notes).toEqual([]);
  });

  it('removes only repeating reminders', async () => {
    const one = addReminder({ notes: [] }, 'tea', NOW + DAY, NOW);
    const t = tools(one.store);
    expect((await t.run('remove_reminder', { id: one.note.id })).isError).toBe(true);
    expect(t.store().notes).toHaveLength(1);
  });
});

describe('reading a stored file', () => {
  it('loads a reminder without `repeat` exactly as before', () => {
    const stored = {
      notes: [
        { id: 'a', text: 'tea', tags: ['tea'], at: 1, due: 2 },
        { id: 'b', text: 'done', tags: [], at: 1, due: 2, firedAt: 3 },
      ],
    };
    expect(coerceNotes(stored)).toStrictEqual(stored);
  });

  it('keeps a repeat through a round trip', () => {
    const store = reminder(FRIDAYS);
    expect(coerceNotes(JSON.parse(JSON.stringify(store)))).toStrictEqual(store);
  });

  it('drops a schedule that does not read back, leaving a one-off', () => {
    const base = { id: 'a', text: 'bins', tags: [], at: 1 };
    const junk = coerceNotes({ notes: [{ ...base, due: 2, repeat: { every: 'year', at: '09:00' } }] });
    expect(junk.notes[0]).toStrictEqual({ ...base, due: 2 });
    expect(coerceNotes({ notes: [{ ...base, repeat: DAILY }] }).notes[0]).toStrictEqual(base);
  });
});
