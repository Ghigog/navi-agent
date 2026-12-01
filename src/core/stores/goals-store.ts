/**
 * Goals (NAV-166) rooted at a data directory, in `goals.json`. Every change reaches disk at once,
 * so a goal survives a restart with its steps where they were.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { coerceGoals, EMPTY_GOALS, type Goals } from '../../shared/goals.js';

export interface GoalsStore {
  load(): Goals;
  save(next: Goals): Goals;
}

export function createGoalsStore(dir: string): GoalsStore {
  const file = join(dir, 'goals.json');
  let cached: Goals | null = null;

  return {
    load() {
      if (cached) return cached;
      try {
        cached = coerceGoals(JSON.parse(readFileSync(file, 'utf8')));
      } catch {
        cached = EMPTY_GOALS;
      }
      return cached;
    },
    save(next) {
      cached = next;
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify(next, null, 2), 'utf8');
      return next;
    },
  };
}
