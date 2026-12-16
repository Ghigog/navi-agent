/**
 * What a conversation surface draws for each event (NAV-157), as a pure reducer so it runs under
 * test without a DOM. `chat.ts` executes the ops; the Android page runs the same file unforked.
 *
 * The rules it holds to: nothing is ever drawn for a failure (a `state` or `error` event becomes
 * a header word at most), a message core refused goes back into the input and out of the
 * transcript, a skill that changed something leaves a small receipt, and reply text that is
 * really a JSON object is never rendered.
 */

import type { ChatEvent, WireEvent } from './protocol.js';

export type ChatOp =
  | { op: 'busy'; on: boolean }
  | { op: 'reply'; text: string }
  | { op: 'approval' }
  | { op: 'stopped' }
  /** The state word in the chat header ('' clears it). `clearAfterMs` for a state that passes. */
  | { op: 'header'; text: string; clearAfterMs?: number }
  /**
   * She is asleep, or no longer. No word says so: the Diagnostics triangle, where the reason
   * and the way to wake her are, turns its light until she can think again.
   */
  | { op: 'down'; on: boolean }
  /** Take the unsent message's bubble out of the transcript and put its text back in the input. */
  | { op: 'restore'; text: string }
  | { op: 'receipts'; items: Receipt[] }
  /** The reply was a JSON object and was not drawn: the surface reports it so it is recorded. */
  | { op: 'stray'; text: string };

export interface Receipt {
  label: string;
  /** Struck through: the skill failed. */
  struck: boolean;
}

/** Interface chrome, fixed per skill. Never hers, and never generated. */
const RECEIPT_WORDS: Record<string, string> = {
  notes: 'note saved',
  save_note: 'note saved',
  set_reminder: 'reminder set',
  remove_reminder: 'reminder removed',
  remember: 'remembered',
  note_preference: 'preference noted',
  act_on_ui: 'did that on screen',
  ask_permission: 'asked macOS',
  show_settings: 'showed you where',
  open_app: 'opened an app',
  close_app: 'closed an app',
  minimize_window: 'minimized a window',
  maximize_window: 'made a window full screen',
  close_window: 'closed a window',
  switch_to_window: 'switched window',
  open_folder: 'opened it',
  copy_to_clipboard: 'copied',
  paste: 'pasted',
};
export const RECEIPT_FALLBACK = 'action done';

export function receiptFor(tool: string, ok: boolean, detail?: string): Receipt {
  const label = RECEIPT_WORDS[tool] ?? RECEIPT_FALLBACK;
  return { label: detail ? `${label}: ${detail}` : label, struck: !ok };
}

/** What the header says for each state. */
export const STATE_WORDS = { waking: 'waking up', dazed: 'dazed' } as const;
const DAZED_MS = 4000;

/** Reply text that is an object or an array on the wire: never a thing she said. */
export function isStrayJson(text: string): boolean {
  const t = text.trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return false;
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
}

const mayBeJson = (text: string): boolean => /^\s*[{[]/.test(text);

export interface ChatModel {
  /** The user pressed send; the model keeps the text in case core refuses it. */
  sent(text: string): void;
  handle(event: ChatEvent | WireEvent): ChatOp[];
}

export function createChatModel(): ChatModel {
  let pending: string | null = null;
  let text = '';
  let drawn = false;
  let receipts: Receipt[] = [];

  const finish = (ops: ChatOp[]): void => {
    if (receipts.length > 0) ops.push({ op: 'receipts', items: receipts });
    receipts = [];
    text = '';
    drawn = false;
  };

  return {
    sent(t) {
      pending = t;
    },
    handle(event) {
      const ops: ChatOp[] = [];
      switch (event.type) {
        case 'start':
          pending = null;
          text = '';
          drawn = false;
          receipts = [];
          ops.push({ op: 'busy', on: true }, { op: 'header', text: '' });
          break;

        case 'delta':
          text += event.text;
          // A reply that opens like JSON waits for the end: it is drawn only if it turns out to be words.
          if (!mayBeJson(text)) {
            drawn = true;
            ops.push({ op: 'reply', text });
          }
          break;

        case 'action':
          receipts.push(receiptFor(event.tool, event.ok, event.detail));
          break;

        case 'done': {
          const final = event.text || text;
          ops.push({ op: 'busy', on: false });
          if (event.cancelled) {
            ops.push({ op: 'stopped' });
          } else if (isStrayJson(final)) {
            ops.push({ op: 'stray', text: final }, { op: 'header', text: STATE_WORDS.dazed, clearAfterMs: DAZED_MS });
          } else if (final !== '') {
            // Redrawn too when core tidied what streamed (quotes round the whole reply, 16 Dec 2026).
            if (!drawn || mayBeJson(text) || (event.text !== '' && event.text !== text.trim() && event.text !== text)) ops.push({ op: 'reply', text: final });
            ops.push({ op: 'approval' });
          }
          finish(ops);
          break;
        }

        case 'error':
          // Only ever empty from core: a turn ended with nothing to show. Nothing is drawn.
          ops.push({ op: 'busy', on: false });
          finish(ops);
          pending = null;
          break;

        case 'state': {
          if (event.state === 'busy') break;
          ops.push({ op: 'busy', on: false });
          if (event.accepted === false && pending !== null) {
            ops.push({ op: 'restore', text: pending });
            pending = null;
          }
          ops.push(
            event.state === 'dazed'
              ? { op: 'header', text: STATE_WORDS.dazed, clearAfterMs: DAZED_MS }
              : event.state === 'asleep'
                ? { op: 'header', text: '' }
                : { op: 'header', text: STATE_WORDS[event.state] },
          );
          if (event.state !== 'dazed') ops.push({ op: 'down', on: true });
          finish(ops);
          break;
        }

        case 'presence':
          // She is awake again: the header word goes.
          if (event.state === 'ready') ops.push({ op: 'header', text: '' }, { op: 'down', on: false });
          break;
      }
      return ops;
    },
  };
}
