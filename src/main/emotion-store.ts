/**
 * Emotion state persistence.
 *
 * Separate from settings.json on purpose. Settings are the user's; this is Navi's, and a user
 * who resets their preferences should not thereby wipe the relationship. It is also the only
 * file in the app whose contents the user is not meant to hand-edit — `coerceState` re-derives
 * the emotion and relationship from the scores, so editing it in to say `best_friend` does
 * nothing.
 */

import { app } from 'electron';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  coerceState,
  describe,
  evaluate,
  drift,
  newNavi,
  type EmotionState,
  type Evaluation,
  type TurnOutcome,
} from '../shared/emotion.js';

let cached: EmotionState | null = null;

function file(): string {
  return join(app.getPath('userData'), 'emotion.json');
}

export function load(): EmotionState {
  if (cached === null) {
    try {
      cached = coerceState(JSON.parse(readFileSync(file(), 'utf8')));
      console.log('emotion restored:', describe(cached));
    } catch {
      // Missing or unreadable is the normal first-run case. She starts shy.
      cached = newNavi();
      console.log('emotion starting fresh:', describe(cached));
    }
  }
  cached = drift(cached, Date.now());
  return cached;
}

function persist(state: EmotionState): void {
  cached = state;
  try {
    mkdirSync(dirname(file()), { recursive: true });
    writeFileSync(file(), JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    // A relationship that fails to save is worth a line in the log and nothing more. It must
    // never take down a turn that otherwise worked.
    console.warn('could not save emotion state:', err instanceof Error ? err.message : err);
  }
}

/** Scores a turn against the stored state, persists the result, and returns it. */
export function record(outcome: TurnOutcome): Evaluation {
  const result = evaluate(load(), outcome, Date.now());
  persist(result.state);
  console.log(`emotion: ${describe(result.state)}  (love ${result.loveDelta >= 0 ? '+' : ''}${result.loveDelta})`);
  return result;
}

/** Test seam, and the hook for a "start over" action in settings. */
export function reset(): EmotionState {
  const fresh = drift(newNavi(), Date.now());
  persist(fresh);
  return fresh;
}
