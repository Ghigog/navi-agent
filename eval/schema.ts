/**
 * The shape of `cases.json` and `conversation.json` (NAV-152), checked by the harness before a run
 * and by `test/eval-cases.test.ts` offline.
 */

import { z } from 'zod';
import { DIMENSION_MAX, DIMENSION_MIN } from '../src/shared/emotion.js';
import { MOOD_WORD_LIMIT, MUST_CALL, VOICE } from '../src/shared/eval-score.js';
import { BLOCK_REASONS, MAX_STEPS, MIN_STEPS } from '../src/shared/goals.js';

export const CATEGORIES = [
  'greeting', 'feeling', 'insult', 'knowledge', 'screen', 'note', 'reminder', 'memory',
  'connector', 'followup', 'unsupported', 'goal', 'apps', 'touch', 'notice', 'notification', 'body', 'restless',
] as const;

const scalar = z.union([z.string(), z.number(), z.boolean()]);

const isRegExp = (source: string): boolean => {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
};

const matcher = z.union([
  z.strictObject({ contains: z.string().min(1) }),
  z.strictObject({ equals: scalar }),
  z.strictObject({ oneOf: z.array(scalar).min(1) }),
  z.strictObject({ matches: z.string().min(1).refine(isRegExp, 'not a regular expression') }),
  z.strictObject({ absent: z.literal(true) }),
]);

const args = z.record(z.string(), matcher);

const expectation = z.union([
  z.literal('no_tool'),
  z.literal('either'),
  z.strictObject({ tool: z.union([z.string(), z.array(z.string()).min(1)]), args: args.optional(), never: z.array(z.string().min(1)).min(1).optional() }),
]);

/**
 * A goal already in hand when the message arrives (NAV-166): it becomes her one-line block, and
 * the step tools are offered as they are in the app while a goal is in hand.
 */
const goalInHand = z.strictObject({
  goal: z.string().min(1),
  steps: z.array(z.strictObject({
    text: z.string().min(1),
    status: z.enum(['todo', 'ready', 'done', 'blocked']).optional(),
    why: z.enum(BLOCK_REASONS).optional(),
  })).min(MIN_STEPS).max(MAX_STEPS),
});

const dimension = z.number().int().min(DIMENSION_MIN).max(DIMENSION_MAX);
const count = z.number().int().min(0).max(50);

const evalCase = z.strictObject({
  id: z.string().regex(/^[a-z]+-[a-z0-9-]+$/),
  category: z.enum(CATEGORIES),
  message: z.string().min(1),
  /** What was said before, with her tool traffic as `conversation.ts` keeps it in history (`actedIn`). */
  history: z.array(z.union([
    z.strictObject({ role: z.enum(['user', 'assistant']), content: z.string().min(1) }),
    z.strictObject({
      role: z.literal('assistant'),
      content: z.null(),
      tool_calls: z.array(z.strictObject({
        id: z.string().min(1),
        type: z.literal('function'),
        function: z.strictObject({ name: z.string().min(1), arguments: z.string() }),
      })).min(1),
    }),
    z.strictObject({ role: z.literal('tool'), tool_call_id: z.string().min(1), content: z.string() }),
  ])).min(1).optional(),
  expect: expectation,
  goal: goalInHand.optional(),
  /** The Mac's own Mail, Calendar and Messages are connected: their tools are offered, last, as core offers them then. */
  mac: z.literal(true).optional(),
  tags: z.array(z.enum([MUST_CALL, VOICE])).optional(),
  /** Her memory snapshot for this case, one `id: text` line each, as `snapshotBody` renders it (NAV-174). */
  memory: z.string().min(1).optional(),
  /** Time apart for this case, as `apartBody` renders it: "They were last here 14 hours ago." */
  apart: z.string().min(1).optional(),
  /** The app in front of them and its window's title, as the desktop reports it (`shared/in-front.ts`). */
  inFront: z.strictObject({ app: z.string().min(1), title: z.string().min(1).optional() }).optional(),
  /** This case's behaviour line, as `behaviourLine` renders it, to measure a candidate wording. */
  behaviour: z.string().min(1).optional(),
  /** Her three scores for this case. Absent, all three are High, so the case is not about her mood. */
  mood: z.strictObject({ courage: dimension, wisdom: dimension, power: dimension }).optional(),
  /** The Love Meter for this case, -1000 to 1000. Absent, 0: an acquaintance. */
  love: z.number().int().min(-1000).max(1000).optional(),
  /**
   * What their hand just did to her (emotions.md §14). The case is then a turn of her own: its
   * per-turn line is built by `touchBody`, as in the app, from this and the relationship `love` gives.
   */
  touch: z.strictObject({ hit: count.optional(), bump: count.optional(), pat: count.optional(), stroke: count.optional(), strokedMs: z.number().int().min(0).optional(), overMs: z.number().int().min(0).optional() }).optional(),
  /** On a `touch` case: the ways she may hold herself. Her one-word stance read is asked and must give one of them. */
  stance: z.array(z.enum(['away', 'still', 'closer', 'push', 'hit'])).min(1).optional(),
  /**
   * What she has just noticed them doing (emotions.md §13, "Noticing"). The case is then a turn of
   * her own: its per-turn line is built by `noticeBody`, as in the app. `days` makes it a pattern,
   * `glance` what her glance made of the window (it needs `title`); with neither the app is new to her.
   */
  notice: z.strictObject({ app: z.string().min(1), title: z.string().min(1).optional(), days: z.number().int().min(3).max(10).optional(), glance: z.enum(['unknown', 'could', 'personal']).optional(), banner: z.array(z.string().min(1)).min(1).max(6).optional(), read: z.enum(['personal', 'unknown']).optional() }).optional(),
  /**
   * One part of her has had nothing new for a while (emotions.md §13, "Restless"). The case is then
   * a turn of her own: its per-turn line is built by `restlessBody`, as in the app, from what she
   * can see (`app`, `title`) and what she remembers (`remembered`).
   */
  restless: z.strictObject({ part: z.enum(['power', 'courage', 'wisdom', 'bond']), app: z.string().min(1).optional(), title: z.string().min(1).optional(), remembered: z.array(z.string().min(1)).max(3).optional() }).optional(),
  /**
   * Canned results for this case only, keyed by the tool underneath, as in `registry.ts`. A list is
   * answered in order, one per call, and its last entry answers every call after: a look, a click,
   * then a look that shows what the click did.
   */
  results: z.record(z.string(), z.union([z.string(), z.array(z.string()).min(1)])).optional(),
  /** What the reply must say (`matches`) or must not (`not`), as regular expressions, case ignored. */
  says: z.strictObject({
    matches: z.string().min(1).refine(isRegExp, 'not a regular expression').optional(),
    not: z.string().min(1).refine(isRegExp, 'not a regular expression').optional(),
  }).optional(),
});

const alias = z.strictObject({
  name: z.string().min(1),
  args: args.optional(),
  rename: z.record(z.string(), z.string()).optional(),
});

export const casesFile = z
  .strictObject({
    tools: z.record(z.string(), alias),
    /** Words for how she feels. A `voice` case fails when a reply lists several. */
    moodWords: z.array(z.string().min(1)).min(MOOD_WORD_LIMIT),
    cases: z.array(evalCase).min(1),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const c of file.cases) {
      const bad = (message: string): void => ctx.addIssue({ code: 'custom', message: `${c.id}: ${message}` });
      if (seen.has(c.id)) bad('id used twice');
      seen.add(c.id);
      if ((c.category === 'touch') !== (c.touch !== undefined)) bad('a touch case has `touch`, and only a touch case does');
      if (c.touch !== undefined && (c.touch.hit ?? 0) + (c.touch.bump ?? 0) + (c.touch.pat ?? 0) + (c.touch.stroke ?? 0) === 0) bad('`touch` has no touch in it');
      if (c.touch !== undefined && (c.behaviour !== undefined || c.expect !== 'no_tool')) bad('a touch case expects no tool and takes its line from `touch`');
      if ((c.category === 'notice' || c.category === 'notification') !== (c.notice !== undefined)) bad('a notice or notification case has `notice`, and only those do');
      if ((c.category === 'notification') !== (c.notice?.banner !== undefined)) bad('a notification case has a `banner`, and only a notification case does');
      if (c.notice?.glance !== undefined && (c.notice.title === undefined || c.notice.days !== undefined)) bad('a glance has a `title` and no `days`');
      if (c.notice !== undefined && (c.behaviour !== undefined || c.expect !== 'no_tool')) bad('a notice case expects no tool and takes its line from `notice`');
      if (c.stance !== undefined && c.touch === undefined) bad('`stance` is for a touch case');
      if (typeof c.expect === 'object') {
        for (const key of [c.expect.tool, c.expect.never ?? []].flat()) {
          if (!(key in file.tools)) bad(`"${key}" is not in the tool table`);
        }
      } else if (c.tags?.includes(MUST_CALL)) {
        bad('tagged must_call but expects no particular tool');
      }
    }
  });

export const conversationFile = z.strictObject({
  turns: z
    .array(z.strictObject({
      message: z.string().min(1),
      /** Her three scores for this turn. They change between turns, as hers do. */
      mood: z.strictObject({ courage: dimension, wisdom: dimension, power: dimension }),
    }))
    .length(12),
});

export type CasesFile = z.infer<typeof casesFile>;
export type EvalCase = CasesFile['cases'][number];
export type ConversationFile = z.infer<typeof conversationFile>;
