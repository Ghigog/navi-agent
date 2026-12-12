/**
 * The fatigue meter's days (`shared/fatigue.ts`), newest last, rooted at a data directory. A week
 * of real days is what replaces the budget's first guesses, so two are kept.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseDay, type FatigueDay } from '../../shared/fatigue.js';

/** Days kept on disk. */
export const FATIGUE_DAYS = 14;

export interface FatigueStore {
  load(): FatigueDay[];
  save(days: readonly FatigueDay[]): void;
}

export function createFatigueStore(dir: string): FatigueStore {
  const file = join(dir, 'fatigue.json');
  return {
    load() {
      try {
        const stored: unknown = JSON.parse(readFileSync(file, 'utf8'));
        const days = (stored as { days?: unknown } | null)?.days;
        return Array.isArray(days) ? days.flatMap((d) => parseDay(d) ?? []).slice(-FATIGUE_DAYS) : [];
      } catch {
        return [];
      }
    },
    save(days) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify({ days: days.slice(-FATIGUE_DAYS) }, null, 2), 'utf8');
    },
  };
}
