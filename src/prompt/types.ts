/**
 * Types for the layered system prompt (NAV-85).
 *
 * The Godot implementation assembled its system prompt by `+=` across eight fragments in
 * several files, with no way to see the result. That is how two contradictory `point_to`
 * instructions survived unnoticed. Here the prompt is data until the moment it is rendered,
 * and exactly one function renders it.
 */

import type { Ability } from '../shared/abilities.js';
import type { EmotionState } from '../shared/emotion.js';
import type { MannerNow } from '../shared/manner.js';

/**
 * Prompt layers, in render order. The numbers are the order.
 *
 * Ordering is not cosmetic. Providers cache a prefix of the prompt, and a single changed byte
 * invalidates everything after it, so nothing that changes per turn is in the system prompt at
 * all (NAV-147):
 *
 *   1 Identity      frozen      who Navi is, the rules that outrank everything else, and how
 *                               to read the mood words in the per-turn block (NAV-150)
 *   2 Capabilities  frozen      how to use tools; the tools themselves travel as native schemas
 *   3 Context       per turn    time, emotion, spatial anchoring — rendered by `turnContext`
 *                               onto the newest user message, not the system prompt
 *                   per session what she remembers of them (NAV-171): a snapshot frozen when the
 *                               session opens, so it is in the system prompt and still stable
 *   4 User          settings    the user's own system_prompt setting, fenced and subordinate
 */
export enum Layer {
  Identity = 1,
  Capabilities = 2,
  Context = 3,
  User = 4,
}

/** One rendered section of the prompt, tagged with the layer that produced it. */
export interface PromptSection {
  layer: Layer;
  /** Short heading, used in the rendered prompt and in the inspector. */
  title: string;
  body: string;
}

/**
 * Navi's emotional state as it reaches the prompt.
 *
 * The engine that produces it is `src/shared/emotion.ts`; this is an alias rather than a
 * parallel shape so the two can never drift. See emotions.md.
 */
export type EmotionSnapshot = EmotionState;

/** A tool Navi can call. The Capabilities layer is generated from these, never written by hand. */
export interface ToolSchema {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: string; description: string }>;
    required?: string[];
  };
}

/** One skill call of a turn and how it ended, by the name the model called it (NAV-155). */
export interface SkillUse {
  tool: string;
  ok: boolean;
  /** A few words on why, when it failed. */
  reason?: string;
}

/** Everything the assembler needs for one turn. */
export interface PromptContext {
  personality: string;
  tools: readonly ToolSchema[];
  emotion?: EmotionSnapshot;
  /** How the user speaks to her: this message's tone and the remembered manner (emotions.md §6). */
  manner?: MannerNow;
  /** Where the user's cursor was when they invoked Navi, if this turn has a screen capture. */
  cursorAnchored?: boolean;
  /**
   * Her memory snapshot (NAV-171): facts and preferences, one per line with its id, rendered by
   * `snapshotBody` once when the session opened and passed unchanged on every turn of it.
   */
  memory?: string;
  /** The moment the turn is about, for the time line of the per-turn context. */
  now?: Date;
  /** What she cannot do right now (NAV-167). Rendered only when there is something to say. */
  abilities?: readonly Ability[];
  /** The user's own system_prompt setting. Untrusted with respect to Layer 1. */
  userInstructions?: string;
  /**
   * The skills the previous turn actually called, and how each ended (NAV-155). Absent when there
   * was no previous turn; empty when it used none.
   */
  lastTurn?: readonly SkillUse[];
  /** The goal in hand as one line (NAV-166, `goalLine`): goal, current step, what is blocked. */
  goal?: string;
  /** This turn's behaviour line (emotions.md §7, `behaviourLine`), when her mood and the message call for one. */
  behaviour?: string;
  /**
   * How long since they last spoke to her, and how that conversation ended (`shared/apart.ts`).
   * Present only on the first message after a gap.
   */
  apart?: string;
  /** The apps open on their computer as the message was sent, by name. What she can see to act on. */
  openApps?: readonly string[];
}
