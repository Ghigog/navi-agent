/**
 * The interruption budget (daily cap, minimum gap, closed subjects) rooted at a data directory.
 * Every save reaches disk immediately: a core restart must not forget what she already said.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { INITIAL_INTERRUPTION_STATE, type InterruptionState } from '../../shared/interruption.js';

export interface InterruptionStore {
  load(): InterruptionState;
  save(next: InterruptionState): void;
}

const count = (x: unknown, fallback: number): number =>
  typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.floor(x) : fallback;

function coerceInterruption(stored: unknown): InterruptionState {
  const s = stored !== null && typeof stored === 'object' ? (stored as Record<string, unknown>) : {};
  const initial = INITIAL_INTERRUPTION_STATE;
  return {
    day: typeof s.day === 'string' ? s.day : initial.day,
    remarksToday: count(s.remarksToday, initial.remarksToday),
    lastRemarkAt: typeof s.lastRemarkAt === 'number' && Number.isFinite(s.lastRemarkAt) ? s.lastRemarkAt : null,
    closedSubjects: Array.isArray(s.closedSubjects) ? s.closedSubjects.filter((x): x is string => typeof x === 'string') : [],
    missedStreak: count(s.missedStreak, initial.missedStreak),
  };
}

export function createInterruptionStore(dir: string): InterruptionStore {
  const file = join(dir, 'interruption.json');
  return {
    load() {
      try {
        return coerceInterruption(JSON.parse(readFileSync(file, 'utf8')));
      } catch {
        return INITIAL_INTERRUPTION_STATE;
      }
    },
    save(next) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify(next, null, 2), 'utf8');
    },
  };
}
