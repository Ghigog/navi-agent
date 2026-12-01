/**
 * The skill light (NAV-176): the one colour that says she actually DID something.
 *
 * It is driven only by a skill really running, never by her words: a `tool` start from core is
 * "running", and the `ok` or `fail` that follows is how it ended. An end with no start before it
 * is a call refused before it ran (bad arguments, a withheld tool), which is not a use and shows
 * nothing. A reply that only claims an action sends no `tool` event, so it shows nothing either.
 *
 * Skills often take milliseconds, so an ending is held for `SKILL_HOLD_MS` and then clears by
 * itself; `skillLightExpiry` says when, so a surface can set one timer.
 *
 * The desktop's gate colours `act_on_ui` the same purple (`acting`), through `resolveLight` below,
 * so there is one mechanism and one colour, not two that fight.
 *
 * Pure: no Electron, no DOM, no clock. Time arrives as an argument.
 */

import type { WireEvent } from './protocol.js';

/** How long the light stays after a skill returns, so a millisecond skill is still seen. */
export const SKILL_HOLD_MS = 1800;

export interface Light { r: number; g: number; b: number; pulsing: boolean }

/** Amber, pulsing: a skill is running (and, on the desktop, the gate's write is in flight). */
export const SKILL_RUNNING_LIGHT: Light = { r: 168, g: 85, b: 247, pulsing: true };
/** Amber, steady and calm: it ran and worked. */
export const SKILL_DONE_LIGHT: Light = { r: 168, g: 85, b: 247, pulsing: false };
/** Burnt orange, steady: it ran and did not work. A colour, never error text. */
export const SKILL_FAILED_LIGHT: Light = { r: 214, g: 104, b: 52, pulsing: false };

export interface SkillLightModel {
  /** Skills that have started and not yet ended. */
  running: number;
  /** How the last one ended, and when, on the caller's clock. */
  ended: { ok: boolean; at: number } | null;
}

export const INITIAL_SKILL_LIGHT: SkillLightModel = { running: 0, ended: null };

/** One event at time `at`. Returns the same model when nothing changed. */
export function reduceSkillLight(model: SkillLightModel, event: WireEvent, at: number): SkillLightModel {
  switch (event.type) {
    case 'tool':
      if (event.state === 'start') return { ...model, running: model.running + 1 };
      // An end with nothing started is a refusal before the run: not a use.
      if (model.running === 0) return model;
      return { running: model.running - 1, ended: { ok: event.state === 'ok', at } };
    case 'done':
    case 'error':
      // A cancelled turn can leave a start without its end; do not shine for ever.
      return model.running > 0 ? { ...model, running: 0 } : model;
    default:
      return model;
  }
}

/** The light the skills ask for at `now`, or null. */
export function skillLight(model: SkillLightModel, now: number): Light | null {
  if (model.running > 0) return SKILL_RUNNING_LIGHT;
  if (model.ended !== null && now - model.ended.at < SKILL_HOLD_MS) {
    return model.ended.ok ? SKILL_DONE_LIGHT : SKILL_FAILED_LIGHT;
  }
  return null;
}

/** When the held ending clears, on the caller's clock, or null when nothing is waiting to clear. */
export function skillLightExpiry(model: SkillLightModel): number | null {
  return model.running === 0 && model.ended !== null ? model.ended.at + SKILL_HOLD_MS : null;
}

export const WORKING_LIGHT: Light = { r: 190, g: 210, b: 255, pulsing: true };
export const AWAY_LIGHT: Light = { r: 150, g: 150, b: 150, pulsing: false };

/** What her ring shows: away beats everything; a skill or the gate's write beats merely thinking. */
export function resolveLight(s: { away?: boolean; busy: boolean; acting?: boolean; skill: Light | null }): Light | null {
  if (s.away === true) return AWAY_LIGHT;
  if (s.acting === true) return SKILL_RUNNING_LIGHT;
  if (s.skill !== null) return s.skill;
  return s.busy ? WORKING_LIGHT : null;
}
