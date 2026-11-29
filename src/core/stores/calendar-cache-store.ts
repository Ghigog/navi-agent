/** The commitment cache (a rebuildable mirror of the calendar) rooted at a data directory. */

import { readFileSync, writeFileSync, mkdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { coerceCache, EMPTY_CACHE, type CommitmentCache } from '../../shared/calendar.js';

export interface CalendarCacheStore {
  load(): CommitmentCache;
  save(next: CommitmentCache): CommitmentCache;
  clear(): CommitmentCache;
}

export function createCalendarCacheStore(dir: string): CalendarCacheStore {
  const file = join(dir, 'calendar.json');
  let cached: CommitmentCache | null = null;
  return {
    load() {
      if (cached) return cached;
      try {
        cached = coerceCache(JSON.parse(readFileSync(file, 'utf8')));
      } catch {
        cached = EMPTY_CACHE;
      }
      return cached;
    },
    save(next) {
      cached = next;
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify(next, null, 2), 'utf8');
      return next;
    },
    clear() {
      cached = EMPTY_CACHE;
      try {
        unlinkSync(file);
      } catch {
        // Already gone.
      }
      return cached;
    },
  };
}
