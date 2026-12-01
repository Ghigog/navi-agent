/**
 * The goal tools the model sees (NAV-166), and only these: the reducer in `src/shared/goals.ts`
 * has the ticket's whole action set, but NAV-173 measured that `gemma4:e2b` almost never calls a
 * tool with an action switch, and that each tool in the prefix costs calls to the others. So:
 *
 * | Tool                         | Offered                      | Does                              |
 * | ---------------------------- | ---------------------------- | --------------------------------- |
 * | start_goal { goal, steps }   | always                       | `start`                           |
 * | step_done { step? }          | only while a goal is in hand | `step_done`                       |
 * | step_blocked { why, step? }  | only while a goal is in hand | `step_blocked`                    |
 *
 * `offer` and `finish` have no tool. A goal finishes itself when its last step is done or nothing
 * is left that she can do; the user can drop one from the checklist; an offer is just what she
 * says, and an accepted one is usually a `set_reminder` call. A step that names a skill is ticked
 * by the app when that skill says `DONE.` (or blocked when it says `FAILED:`), so honesty does not
 * wait on her remembering to call `step_done`.
 *
 * Kept out of `merged-tools.ts`: these route to no old tool, and that file's list is the ten.
 */

import type { ToolSchema } from '../prompt/types.js';
import { BLOCK_REASONS, type BlockReason } from '../shared/goals.js';
import type { Tool, ToolResult } from './tools.js';

export const START_GOAL = 'start_goal';
export const STEP_DONE = 'step_done';
export const STEP_BLOCKED = 'step_blocked';
/** Offered only while a goal is in hand. */
export const STEP_TOOLS: readonly string[] = [STEP_DONE, STEP_BLOCKED];
export const GOAL_TOOLS: readonly string[] = [START_GOAL, ...STEP_TOOLS];

/** What the tools ask of whoever keeps the goals (`src/core/goals.ts`). Each answers as a tool result. */
export interface GoalDesk {
  start(goal: string, steps: string[]): ToolResult;
  done(step: number | undefined): ToolResult;
  blocked(why: BlockReason, step: number | undefined): ToolResult;
}

const str = (description: string) => ({ type: 'string', description });

/** Casts, as `oneOf` does in merged-tools.ts: `ToolSchema`'s property type has no `enum` or `items`. */
type Prop = { type: string; description: string };

export const GOAL_SCHEMAS: Record<string, ToolSchema> = {
  [START_GOAL]: {
    name: START_GOAL,
    description: 'Write down a request that takes several steps, before you start on it.',
    parameters: {
      type: 'object',
      properties: {
        goal: str('What they want, in a few words.'),
        steps: { type: 'array', items: { type: 'string' }, description: 'Two to six short steps, in order.' } as Prop,
      },
      required: ['goal', 'steps'],
    },
  },
  [STEP_DONE]: {
    name: STEP_DONE,
    description: 'Tick off a step of your goal once it is really done.',
    parameters: {
      type: 'object',
      properties: { step: { type: 'number', description: 'Its number. Leave out for the current step.' } },
    },
  },
  [STEP_BLOCKED]: {
    name: STEP_BLOCKED,
    description: 'Mark a step of your goal that you cannot do, and why.',
    parameters: {
      type: 'object',
      properties: {
        why: { type: 'string', enum: [...BLOCK_REASONS], description: 'What stops it.' } as Prop,
        step: { type: 'number', description: 'Its number. Leave out for the current step.' },
      },
      required: ['why'],
    },
  },
};

/** A step as a model may write one: a string, or an object with its text in it. */
function stepText(x: unknown): string {
  if (typeof x === 'string') return x;
  if (x !== null && typeof x === 'object') {
    const o = x as Record<string, unknown>;
    for (const key of ['text', 'step', 'description', 'name']) if (typeof o[key] === 'string') return o[key];
  }
  return typeof x === 'number' ? String(x) : '';
}

const stepNumber = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);

export function createGoalTools(desk: GoalDesk): { start: Tool; steps: Tool[] } {
  const start: Tool = {
    schema: GOAL_SCHEMAS[START_GOAL]!,
    run: async (args) => desk.start(
      typeof args['goal'] === 'string' ? args['goal'] : '',
      Array.isArray(args['steps']) ? args['steps'].map(stepText) : [],
    ),
  };
  const done: Tool = {
    schema: GOAL_SCHEMAS[STEP_DONE]!,
    run: async (args) => desk.done(stepNumber(args['step'])),
  };
  const blocked: Tool = {
    schema: GOAL_SCHEMAS[STEP_BLOCKED]!,
    run: async (args) => desk.blocked(args['why'] as BlockReason, stepNumber(args['step'])),
  };
  return { start, steps: [done, blocked] };
}
