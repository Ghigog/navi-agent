/** The outcome log rooted at a data directory. Every write reaches disk: a mute must outlive a restart. */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { coerceOutcomeLog, EMPTY_OUTCOME_LOG, type OutcomeLog } from '../../shared/outcome-log.js';

export interface OutcomeLogStore {
  load(): OutcomeLog;
  save(next: OutcomeLog): OutcomeLog;
}

export function createOutcomeLogStore(dir: string): OutcomeLogStore {
  const file = join(dir, 'outcome-log.json');
  let cached: OutcomeLog | null = null;
  return {
    load() {
      if (cached) return cached;
      try {
        cached = coerceOutcomeLog(JSON.parse(readFileSync(file, 'utf8')));
      } catch {
        cached = { ...EMPTY_OUTCOME_LOG };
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
