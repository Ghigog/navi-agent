/**
 * Opening an app reads its window too (12 December 2026). Asked to "open my chat with Mum in
 * WhatsApp", gemma4:e2b called open_app, read "WhatsApp is open.", and opened it again or stopped:
 * 0 of 8 runs looked at the window afterwards, though look was offered. What the app shows once it
 * is open is something she observes, so the result carries it, with the item ids a look gives, and
 * the turn counts it as a look (`ToolResult.looked`).
 */

import type { Tool, ToolResult } from './tools.js';

/** How long an app that has just opened is given to put its window in front before it is read. */
export const OPENED_SETTLE_MS = 600;

export const READS_AFTER_OPENING = ' Then reads the window in front, as look "window" does.';

export function readsAfterOpening(open: Tool, look: Tool | undefined, settleMs = OPENED_SETTLE_MS): Tool {
  if (!look) return open;
  return {
    ...open,
    schema: { ...open.schema, description: `${open.schema.description}${READS_AFTER_OPENING}` },
    async run(args): Promise<ToolResult> {
      const opened = await open.run(args);
      if (opened.isError === true) return opened;
      if (settleMs > 0) await new Promise((resolve) => setTimeout(resolve, settleMs));
      const seen = await look.run({ where: 'window' }).catch(() => null);
      if (seen === null || seen.isError === true || seen.content.trim() === '') return opened;
      const { settled: _settled, ...rest } = opened;
      return { ...rest, content: `${opened.content}\n\n${seen.content}`, looked: true };
    },
  };
}
