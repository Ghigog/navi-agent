/**
 * What play keeps between sessions (`shared/play.ts`): today's sessions, when the last ended,
 * what she has to tell them, and what she was reading when they came. Rooted at a data directory.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { coercePlay, NO_PLAY, type PlayRecord } from '../../shared/play.js';

export interface PlayStore {
  load(): PlayRecord;
  save(record: PlayRecord): void;
}

export function createPlayStore(dir: string): PlayStore {
  const file = join(dir, 'play.json');
  let cached: PlayRecord | null = null;
  return {
    load() {
      if (cached !== null) return cached;
      try {
        cached = coercePlay(JSON.parse(readFileSync(file, 'utf8')));
      } catch {
        cached = NO_PLAY;
      }
      return cached;
    },
    save(record) {
      cached = record;
      try {
        mkdirSync(dir, { recursive: true });
        writeFileSync(file, JSON.stringify(record, null, 2), 'utf8');
      } catch {
        // Play that cannot write is still held for this run.
      }
    },
  };
}
