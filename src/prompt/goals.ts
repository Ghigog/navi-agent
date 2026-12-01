/**
 * The working rule for goals (NAV-166), as a section of the static prompt that is there only while
 * a goal is in hand.
 *
 * Every sentence of static prompt costs tool calls on `gemma4:e2b` (NAV-173), so the rule is two
 * short sentences and is paid for only while it can matter. "A goal is in hand" is read from the
 * offered tools: `step_done` is offered exactly then, so the section appears and disappears with
 * the tool list, at the one moment the prefix changes anyway, and needs no input of its own.
 *
 * What the rule leaves out is enforced elsewhere: a step that names a skill is ticked only on that
 * skill's `DONE.` (the reducer, `src/shared/goals.ts`), and the app ticks or blocks it itself.
 */

import type { ToolSchema } from './types.js';

/** The tool offered exactly while a goal is in hand (`src/agent/goal-tools.ts`). */
export const STEP_DONE_TOOL = 'step_done';

export const GOAL_TITLE = 'Your goal';

export const GOAL_RULE =
  'Work one step at a time, then say in a sentence where things stand. If a step needs them, ask and stop; ' +
  'if you cannot do one, say which and why, and offer the nearest thing you really can do.';

/** The section body: the rule while a goal is in hand, '' (so no section) otherwise. */
export function goalRuleBody(tools: readonly ToolSchema[]): string {
  return tools.some((t) => t.name === STEP_DONE_TOOL) ? GOAL_RULE : '';
}
