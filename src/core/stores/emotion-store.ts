/**
 * Emotion persistence rooted at a data directory: `emotion.json`, read through `coerceState`, so
 * a file from an older build loads (see the migration there).
 *
 * The clock lives here, not in the engine. Every read brings the state up to now (drift,
 * emotions.md §4.4), so what a caller is handed is how she feels at this moment.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  coerceState,
  describe,
  evaluate,
  drift,
  newNavi,
  type EmotionState,
  type Evaluation,
  type TurnOutcome,
} from '../../shared/emotion.js';

export interface EmotionStore {
  load(): EmotionState;
  record(outcome: TurnOutcome): Evaluation;
  reset(): EmotionState;
}

export function createEmotionStore(dir: string, now: () => number = Date.now): EmotionStore {
  const file = join(dir, 'emotion.json');
  let cached: EmotionState | null = null;

  function load(): EmotionState {
    if (cached === null) {
      try {
        cached = coerceState(JSON.parse(readFileSync(file, 'utf8')));
        console.log('emotion restored:', describe(cached));
      } catch {
        // Missing or unreadable is the normal first-run case. She starts shy.
        cached = newNavi();
        console.log('emotion starting fresh:', describe(cached));
      }
    }
    // Not written back: drifting again from the saved moment gives the same answer.
    cached = drift(cached, now());
    return cached;
  }

  function persist(state: EmotionState): void {
    cached = state;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify(state, null, 2), 'utf8');
    } catch (err) {
      // A relationship that fails to save must never take down a turn that otherwise worked.
      console.warn('could not save emotion state:', err instanceof Error ? err.message : err);
    }
  }

  return {
    load,
    record(outcome) {
      const result = evaluate(load(), outcome, now());
      persist(result.state);
      console.log(`emotion: ${describe(result.state)}  (love ${result.loveDelta >= 0 ? '+' : ''}${result.loveDelta}; ${result.events.map((e) => e.name).join(', ') || 'no events'})`);
      return result;
    },
    reset() {
      const fresh = drift(newNavi(), now());
      persist(fresh);
      return fresh;
    },
  };
}
