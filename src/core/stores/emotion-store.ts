/**
 * Emotion persistence rooted at a data directory: `emotion.json`, read through `coerceState`, so
 * a file from an older build loads (see the migration there).
 *
 * The remembered manner (emotions.md §6, `shared/manner.ts`) is saved in the same file, under
 * `manner`, so it survives a restart and is wiped by the same `reset()`. A file without it loads
 * with an empty record.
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
import { coerceManner, EMPTY_MANNER, noteManner, type MannerRecord } from '../../shared/manner.js';
import { applyTurn, coerceNeeds, current, hasUnspoken, type Need, type TurnTools } from '../../shared/needs.js';

export interface EmotionStore {
  load(): EmotionState;
  /** `tools`: which skills failed and worked this turn, and whether she said what she needs (`shared/needs.ts`). */
  record(outcome: TurnOutcome, tools?: TurnTools): Evaluation;
  reset(): EmotionState;
  /** How the user has spoken to her lately: one letter per scored message, oldest first. */
  manner(): MannerRecord;
  /** When the last scored exchange was, by this store's clock. Null when there has been none. */
  spokeAt(): number | null;
  /** What she has failed at and not yet had met, oldest first. */
  needs(): readonly Need[];
}

export function createEmotionStore(dir: string, now: () => number = Date.now): EmotionStore {
  const file = join(dir, 'emotion.json');
  let cached: EmotionState | null = null;
  let manner: MannerRecord = EMPTY_MANNER;
  let spokeAt: number | null = null;
  let needs: Need[] = [];

  /** Power does not heal by itself while something she failed at is unspoken. */
  const hold = (): { power: boolean } => ({ power: hasUnspoken(current(needs, now())) });

  function load(): EmotionState {
    if (cached === null) {
      try {
        const stored: unknown = JSON.parse(readFileSync(file, 'utf8'));
        cached = coerceState(stored);
        manner = coerceManner((stored as { manner?: unknown } | null)?.manner);
        const spoke = (stored as { spokeAt?: unknown } | null)?.spokeAt;
        spokeAt = typeof spoke === 'number' && Number.isFinite(spoke) ? spoke : null;
        needs = coerceNeeds((stored as { needs?: unknown } | null)?.needs);
        console.log('emotion restored:', describe(cached));
      } catch {
        // Missing or unreadable is the normal first-run case. She starts shy.
        cached = newNavi();
        manner = EMPTY_MANNER;
        spokeAt = null;
        needs = [];
        console.log('emotion starting fresh:', describe(cached));
      }
    }
    // Not written back: drifting again from the saved moment gives the same answer.
    cached = drift(cached, now(), hold());
    return cached;
  }

  function persist(state: EmotionState): void {
    cached = state;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify({ ...state, manner, spokeAt, needs }, null, 2), 'utf8');
    } catch (err) {
      // A relationship that fails to save must never take down a turn that otherwise worked.
      console.warn('could not save emotion state:', err instanceof Error ? err.message : err);
    }
  }

  return {
    load,
    record(outcome, tools) {
      const before = load();
      // Her needs first: what they come to this turn is part of what the turn is scored on.
      const update = applyTurn(needs, tools ?? {}, now());
      needs = update.needs;
      const result = evaluate(before, {
        ...outcome,
        ...(update.askedForHelp ? { askedForHelp: true } : {}),
        ...(update.needMet ? { needMet: true } : {}),
      }, now(), hold());
      // Only an exchange that was read: liked / not liked and a new connector carry no manner.
      if (outcome.manner !== undefined) manner = noteManner(manner, outcome.manner);
      // An exchange, not a press of liked / not liked or a connector being added.
      if (outcome.approved === undefined && outcome.skillAdded !== true) spokeAt = now();
      persist(result.state);
      console.log(`emotion: ${describe(result.state)}  (love ${result.loveDelta >= 0 ? '+' : ''}${result.loveDelta}; ${result.events.map((e) => e.name).join(', ') || 'no events'})`);
      return result;
    },
    reset() {
      const fresh = drift(newNavi(), now());
      manner = EMPTY_MANNER;
      spokeAt = null;
      needs = [];
      persist(fresh);
      return fresh;
    },
    manner() {
      load();
      return manner;
    },
    spokeAt() {
      load();
      return spokeAt;
    },
    needs() {
      load();
      needs = current(needs, now());
      return needs;
    },
  };
}
