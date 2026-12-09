/**
 * NAV-157: what a conversation surface draws. No failure ever becomes text in the transcript,
 * a refused message goes back into the input, receipts say what her skills did, and reply text
 * that is really JSON is never drawn.
 */
import { describe, expect, it } from 'vitest';
import { createChatModel, isStrayJson, receiptFor, RECEIPT_FALLBACK, STATE_WORDS, type ChatOp } from '../src/shared/chat-model.js';
import { FAILURE_KINDS, stateEvent } from '../src/shared/failures.js';
import type { WireEvent } from '../src/shared/protocol.js';

/** Ops that put words in the transcript, as opposed to a header word or a control. */
const transcriptText = (ops: ChatOp[]): string[] =>
  ops.flatMap((o) => (o.op === 'reply' ? [o.text] : o.op === 'receipts' ? o.items.map((i) => i.label) : []));

const run = (model: ReturnType<typeof createChatModel>, events: WireEvent[]): ChatOp[] => events.flatMap((e) => model.handle(e));

describe('failures never reach the transcript', () => {
  for (const kind of FAILURE_KINDS) {
    it(`${kind}: nothing is drawn, whether or not a turn was running`, () => {
      const event = stateEvent(kind);
      const model = createChatModel();
      model.sent('hello');
      const ops = event ? run(model, [{ type: 'start' }, event]) : [];
      expect(transcriptText(ops)).toEqual([]);
      // Whatever it does draw is a state word from the fixed set, or nothing.
      for (const op of ops) if (op.op === 'header') expect(['', ...Object.values(STATE_WORDS)]).toContain(op.text);
    });
  }

  it('an empty error (core to an old surface) draws nothing and ends the turn', () => {
    const model = createChatModel();
    const ops = run(model, [{ type: 'start' }, { type: 'error', message: '' }]);
    expect(transcriptText(ops)).toEqual([]);
    expect(ops).toContainEqual({ op: 'busy', on: false });
  });
});

describe('asleep', () => {
  it('lights the Diagnostics triangle with no word, keeps a refused message for the input, and clears on ready', () => {
    const model = createChatModel();
    model.sent('are you there?');
    const ops = model.handle({ type: 'state', state: 'asleep', kind: 'model_unreachable', accepted: false, from: 'desktop' });
    expect(ops).toContainEqual({ op: 'restore', text: 'are you there?' });
    expect(ops).toContainEqual({ op: 'header', text: '' });
    expect(ops).toContainEqual({ op: 'down', on: true });
    expect(transcriptText(ops)).toEqual([]);
    expect(model.handle({ type: 'presence', state: 'ready' })).toEqual([{ op: 'header', text: '' }, { op: 'down', on: false }]);
  });

  it('does not restore a message a running turn already took', () => {
    const model = createChatModel();
    model.sent('hi');
    model.handle({ type: 'start' });
    const ops = model.handle({ type: 'state', state: 'dazed', kind: 'muddled' });
    expect(ops.some((o) => o.op === 'restore')).toBe(false);
    expect(ops).toContainEqual({ op: 'header', text: 'dazed', clearAfterMs: 4000 });
  });

  it('a busy flick leaves the turn and the message alone', () => {
    const model = createChatModel();
    model.sent('hi');
    expect(model.handle({ type: 'state', state: 'busy', kind: 'busy', accepted: false, from: 'desktop' })).toEqual([]);
  });
});

describe('receipts', () => {
  it('draws a receipt for ok and a struck one for a failure, after her message', () => {
    const model = createChatModel();
    const ops = run(model, [
      { type: 'start' },
      { type: 'action', tool: 'notes', ok: true },
      { type: 'action', tool: 'set_reminder', ok: false },
      { type: 'delta', text: 'Done.' },
      { type: 'done', text: 'Done.', cancelled: false },
    ]);
    const receipts = ops.find((o) => o.op === 'receipts');
    expect(receipts).toEqual({
      op: 'receipts',
      items: [{ label: 'note saved', struck: false }, { label: 'reminder set', struck: true }],
    });
    expect(ops.findIndex((o) => o.op === 'receipts')).toBeGreaterThan(ops.findIndex((o) => o.op === 'approval'));
  });

  it('has fixed wording per tool and a fallback for a connector', () => {
    expect(receiptFor('remember', true)).toEqual({ label: 'remembered', struck: false });
    expect(receiptFor('some_connector_tool', true).label).toBe(RECEIPT_FALLBACK);
  });

  it('a turn of only skills still shows its receipts', () => {
    const model = createChatModel();
    const ops = run(model, [{ type: 'start' }, { type: 'action', tool: 'notes', ok: true }, { type: 'done', text: '', cancelled: false }]);
    expect(ops).toContainEqual({ op: 'receipts', items: [{ label: 'note saved', struck: false }] });
    expect(ops.some((o) => o.op === 'approval')).toBe(false);
  });
});

describe('a reply that is JSON', () => {
  it('is not rendered, is reported, and the turn shows dazed', () => {
    const model = createChatModel();
    const ops = run(model, [
      { type: 'start' },
      { type: 'delta', text: '{"name":"notes",' },
      { type: 'delta', text: '"arguments":{}}' },
      { type: 'done', text: '{"name":"notes","arguments":{}}', cancelled: false },
    ]);
    expect(transcriptText(ops)).toEqual([]);
    expect(ops).toContainEqual({ op: 'stray', text: '{"name":"notes","arguments":{}}' });
    expect(ops).toContainEqual({ op: 'header', text: 'dazed', clearAfterMs: 4000 });
  });

  it('holds back a reply that opens with a bracket until it is known to be words', () => {
    const model = createChatModel();
    const ops = run(model, [
      { type: 'start' },
      { type: 'delta', text: '[sigh] fine, ' },
      { type: 'delta', text: 'I will.' },
      { type: 'done', text: '[sigh] fine, I will.', cancelled: false },
    ]);
    expect(transcriptText(ops)).toEqual(['[sigh] fine, I will.']);
    expect(ops.some((o) => o.op === 'stray')).toBe(false);
  });

  it('only a parseable object or array counts', () => {
    expect(isStrayJson(' [1, 2] ')).toBe(true);
    expect(isStrayJson('{ oops')).toBe(false);
    expect(isStrayJson('hello {"a":1}')).toBe(false);
  });
});
