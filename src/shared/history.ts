/**
 * When old history is dropped, and where the cut falls (NAV-149).
 *
 * A turn is fast only while the front of the prompt matches the previous turn's, so history is
 * not slid along one turn at a time. It grows to a high mark and is then cut back to a low mark
 * in one go: one slow read per cut, and cached ones in between. A second trigger does the same
 * when the prompt itself has grown too large for the model's context.
 */

import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';

/** More messages than this and the history is cut. */
export const HISTORY_HIGH = 40;
/** The most messages a cut leaves behind. */
export const HISTORY_LOW = 20;
/** The share of the context window a prompt may fill before the history is cut. */
export const CONTEXT_SHARE = 0.75;

/** Whether the last prompt was too large. A provider that reported no count never is. */
export function overContext(promptTokens: number | undefined, contextTokens: number): boolean {
  return promptTokens !== undefined && promptTokens > contextTokens * CONTEXT_SHARE;
}

/**
 * Whether history can open at `start`: on a user message that begins a turn, with every tool
 * result from there on still preceded by the call that asked for it. A user message straight
 * after a tool result is a screen capture from the middle of a turn (`agent/loop.ts`).
 */
function opensTurn(messages: readonly ChatCompletionMessageParam[], start: number): boolean {
  if (messages[start]?.role !== 'user' || messages[start - 1]?.role === 'tool') return false;
  const called = new Set<string>();
  for (const m of messages.slice(start)) {
    if (m.role === 'assistant') for (const call of m.tool_calls ?? []) called.add(call.id);
    if (m.role === 'tool' && !called.has(m.tool_call_id)) return false;
  }
  return true;
}

/**
 * How many messages to drop from the front; 0 when nothing is to be cut.
 *
 * Due when there are more than the high mark, or when `oversize` says the prompt is too large.
 * Either way the cut is to the low mark, moved forward to the next turn boundary. When the last
 * turn alone is longer than the low mark, it is kept whole.
 */
export function cutPoint(messages: readonly ChatCompletionMessageParam[], oversize = false): number {
  const due = oversize || messages.length > HISTORY_HIGH;
  if (!due || messages.length <= HISTORY_LOW) return 0;

  const target = messages.length - HISTORY_LOW;
  for (let i = target; i < messages.length; i++) if (opensTurn(messages, i)) return i;
  for (let i = target - 1; i > 0; i--) if (opensTurn(messages, i)) return i;
  return 0;
}
