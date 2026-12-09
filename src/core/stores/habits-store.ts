/**
 * What she has seen of their habits, kept in `habits.json` (`shared/habits.ts`): app names, and
 * for each of the last few days the hour it was first used. Nothing else, and only what the
 * desktop reported while she was allowed to notice activity.
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { coerceHabits, NO_HABITS, pattern, saidPattern, seen, type Habits, type Noticing } from '../../shared/habits.js';

export interface HabitsStore {
  /** They are using `app`. What she noticed in that, if anything: it is new to her, or it is a pattern. */
  seen(app: string): Noticing | null;
  /** She said she noticed the pattern in `app`. */
  saidPattern(app: string): void;
  /** Forgets everything. */
  reset(): void;
}

export function createHabitsStore(dir: string, now: () => number = Date.now): HabitsStore {
  const file = join(dir, 'habits.json');
  let cached: Habits | null = null;

  const read = (): Habits => {
    if (cached === null) {
      try {
        cached = coerceHabits(JSON.parse(readFileSync(file, 'utf8')));
      } catch {
        cached = NO_HABITS;
      }
    }
    return cached;
  };
  const persist = (habits: Habits): void => {
    cached = habits;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify(habits, null, 2), 'utf8');
    } catch (err) {
      console.warn('could not save habits:', err instanceof Error ? err.message : err);
    }
  };

  return {
    seen(app) {
      const at = now();
      const update = seen(read(), app, at);
      if (update.changed) persist(update.habits);
      if (update.isNew) return { kind: 'newApp', app: app.trim() };
      const days = pattern(update.habits, app, at);
      return days > 0 ? { kind: 'pattern', app: app.trim(), days } : null;
    },
    saidPattern(app) {
      persist(saidPattern(read(), app, now()));
    },
    reset() {
      cached = NO_HABITS;
      try {
        rmSync(file, { force: true });
      } catch {
        // Nothing to forget.
      }
    },
  };
}
