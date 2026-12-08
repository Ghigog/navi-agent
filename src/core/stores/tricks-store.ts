/**
 * Her tricks (`shared/tricks.ts`) rooted at a data directory: `tricks.json`. Every change reaches
 * disk at once, and a file that cannot be read is an empty list.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { coerceTricks, forgetTrick, learnTrick, useTrick, type Trick } from '../../shared/tricks.js';

export interface TricksStore {
  list(): readonly Trick[];
  /** The trick that fits this request, marked used; undefined when none is close enough. */
  find(asked: string): string | undefined;
  learn(text: string): void;
  forget(text: string): void;
}

export function createTricksStore(dir: string, now: () => number = Date.now): TricksStore {
  const file = join(dir, 'tricks.json');
  let cached: Trick[] | null = null;

  const load = (): Trick[] => {
    if (cached === null) {
      try {
        cached = coerceTricks(JSON.parse(readFileSync(file, 'utf8')));
      } catch {
        cached = [];
      }
    }
    return cached;
  };
  const save = (next: Trick[]): void => {
    cached = next;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify(next, null, 2), 'utf8');
    } catch (err) {
      // A trick that fails to save must never take down the turn that taught it.
      console.warn('could not save tricks:', err instanceof Error ? err.message : err);
    }
  };

  return {
    list: load,
    find(asked) {
      const used = useTrick(load(), asked, now());
      if (used === undefined) return undefined;
      save(used.tricks);
      return used.text;
    },
    learn: (text) => save(learnTrick(load(), text, now())),
    forget: (text) => save(forgetTrick(load(), text)),
  };
}
