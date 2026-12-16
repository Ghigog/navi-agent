import type { Ranker } from '../agent/rank.js';
import { commandCombo, type MenuCommand } from './helper.js';

/** What the jump command is for, as the ranker reads it against each menu command's name. */
export const JUMP_MEANING = 'jump to a conversation, channel or person by typing their name';
/** The least a command's nearness may be to count as the app's jump command. */
export const JUMP_MIN = 0.45;
/** By how much it must beat the next command, so a tie is no answer. */
export const JUMP_MARGIN = 0.02;

/**
 * The app's own command for going to a conversation by name, read from its menus (Nico, 16 Dec
 * 2026: the app's own way, not one known in advance): the enabled command nearest in meaning,
 * when it is near enough and clearly ahead. Null when there is none.
 */
export async function findJumpCommand(
  commands: readonly MenuCommand[],
  rank: Ranker,
): Promise<{ command: MenuCommand; combo: string | null; score: number } | null> {
  const usable = commands.filter((c) => c.enabled && !/^(window|help)\b/i.test(c.menu));
  if (usable.length === 0) return null;
  const names = usable.map((c) => `${c.menu} > ${c.title.replace(/…|\.\.\.$/, '')}`);
  const scores = await rank(JUMP_MEANING, names);
  if (!scores) return null;
  const order = usable.map((command, i) => ({ command, score: scores[i]! })).sort((a, b) => b.score - a.score);
  const best = order[0]!;
  if (best.score < JUMP_MIN) return null;
  if (order[1] && best.score - order[1].score < JUMP_MARGIN) return null;
  return { command: best.command, combo: commandCombo(best.command), score: best.score };
}
