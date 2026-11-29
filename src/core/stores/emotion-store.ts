/**
 * Emotion persistence rooted at a data directory. Mirrors src/main/emotion-store.ts: same file
 * name, same JSON, same shared coerce/evaluate, so today's emotion.json is read as-is.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  coerceState,
  describe,
  evaluate,
  NEUTRAL,
  type EmotionState,
  type Evaluation,
  type TurnOutcome,
} from '../../shared/emotion.js';

export interface EmotionStore {
  load(): EmotionState;
  record(outcome: TurnOutcome): Evaluation;
  reset(): EmotionState;
}

export function createEmotionStore(dir: string): EmotionStore {
  const file = join(dir, 'emotion.json');
  let cached: EmotionState | null = null;

  function load(): EmotionState {
    if (cached) return cached;
    try {
      cached = coerceState(JSON.parse(readFileSync(file, 'utf8')));
      console.log('emotion restored:', describe(cached));
    } catch {
      // Missing or unreadable is the normal first-run case. She starts serene.
      cached = { ...NEUTRAL };
      console.log('emotion starting fresh:', describe(cached));
    }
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
      const result = evaluate(load(), outcome);
      persist(result.state);
      console.log(`emotion: ${describe(result.state)}  (${result.promptScore >= 0 ? '+' : ''}${result.promptScore})`);
      return result;
    },
    reset() {
      persist({ ...NEUTRAL });
      return { ...NEUTRAL };
    },
  };
}
