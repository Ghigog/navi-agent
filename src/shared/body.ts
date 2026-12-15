/**
 * What her body is doing, as a pure reduction of the events core sends (NAV-158).
 *
 * Nothing is ever written about waiting, sleeping or being muddled: she looks it. A surface
 * feeds every event it receives through `reduceBody` and reads `bodyState` for the frame it is
 * drawing. The desktop's main process runs the same reduction to know when to stop following the
 * cursor, and the renderers run it to know how to look, so the two never disagree.
 *
 * `acting` (the purple ring while she writes to the machine) is not here: it is a status light
 * that overlays any of these states, and its own channel carries it.
 *
 * Pure: no Electron, no DOM, no clock. Time arrives as an argument, in whatever unit the caller
 * keeps (milliseconds on its own timeline).
 */

import type { WireEvent } from './protocol.js';

export type BodyState = 'idle' | 'asleep' | 'waking' | 'thinking' | 'looking' | 'dazed';

/** How long the wobble of a daze lasts before she is back to idle. */
export const DAZE_MS = 1400;

/** The tools that are her looking at the screen. */
export const LOOK_TOOLS: readonly string[] = ['look', 'look_at_screen', 'look_near_cursor'];

export interface BodyModel {
  /** Core says she cannot think: asleep, or waking from it. */
  down: 'asleep' | 'waking' | null;
  /** A local model is being loaded and primed. */
  warming: boolean;
  /** A turn has started and has not yet said anything. */
  thinking: boolean;
  /** How many look tools are running. */
  looking: number;
  /** When the last daze began, on the caller's clock. */
  dazedAt: number | null;
  /** Her local model is out of memory: she looks asleep until it loads again. */
  unloaded: boolean;
  /** The Mac leaves her less than full room (`shared/room.ts`): she is drowsy. */
  drowsy: boolean;
}

export const INITIAL_BODY: BodyModel = { down: null, warming: false, thinking: false, looking: 0, dazedAt: null, unloaded: false, drowsy: false };

/** The events that can change her body; anything else is ignored by `reduceBody`. */
export type BodyEvent = Extract<WireEvent, { type: 'presence' | 'state' | 'start' | 'delta' | 'done' | 'error' | 'tool' | 'room' }>;

export function isBodyEvent(event: { type: string }): event is BodyEvent {
  switch (event.type) {
    case 'presence': case 'state': case 'start': case 'delta': case 'done': case 'error': case 'tool': case 'room': return true;
    default: return false;
  }
}

/** One event, at time `at`. Returns the same model when nothing changed. */
export function reduceBody(model: BodyModel, event: WireEvent, at: number): BodyModel {
  switch (event.type) {
    case 'presence':
      if (event.state === 'warming') return { ...model, warming: true };
      if (event.state === 'unloaded') return { ...model, unloaded: true };
      // Ready is only ever sent once she can think: it ends sleep and waking alike.
      return { ...model, warming: false, down: null, unloaded: false };
    case 'room': {
      const drowsy = event.level !== 'full';
      return drowsy === model.drowsy ? model : { ...model, drowsy };
    }
    case 'state':
      switch (event.state) {
        case 'asleep': return { ...model, down: 'asleep', thinking: false, looking: 0 };
        case 'waking': return { ...model, down: 'waking', thinking: false, looking: 0 };
        // The turn ended with nothing said.
        case 'dazed': return { ...model, thinking: false, looking: 0, dazedAt: at };
        // A brief non-verbal flick, and the message is kept: it changes nothing about her body.
        default: return model;
      }
    case 'start':
      // A turn that has started was taken, so she is not asleep for it.
      return { ...model, thinking: true, down: null, unloaded: false };
    case 'delta':
      return model.thinking ? { ...model, thinking: false } : model;
    case 'done':
    case 'error':
      return model.thinking || model.looking > 0 ? { ...model, thinking: false, looking: 0 } : model;
    case 'tool': {
      if (!LOOK_TOOLS.includes(event.name)) return model;
      const looking = event.state === 'start' ? model.looking + 1 : Math.max(0, model.looking - 1);
      return { ...model, looking };
    }
    default:
      return model;
  }
}

/** What she looks like at time `at`. A daze is the only state that ends by itself. */
export function bodyState(model: BodyModel, at: number): BodyState {
  if (model.down === 'asleep') return 'asleep';
  if (model.down === 'waking' || model.warming) return 'waking';
  // Her model out of memory is sleep too, unless something is plainly going on.
  if (model.unloaded && !model.thinking && model.looking === 0) return 'asleep';
  if (model.dazedAt !== null && at - model.dazedAt >= 0 && at - model.dazedAt < DAZE_MS) return 'dazed';
  if (model.looking > 0) return 'looking';
  if (model.thinking) return 'thinking';
  return 'idle';
}
