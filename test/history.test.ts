import { describe, expect, it } from 'vitest';
import type { ChatCompletionMessageParam, StreamEvent, StreamStats } from '../src/agent/client.js';
import { ToolRegistry } from '../src/agent/tools.js';
import { createConversation, type ChatEvent } from '../src/main/conversation.js';
import { evaluate, NEW_NAVI, type EmotionState, type TurnOutcome } from '../src/shared/emotion.js';
import { cutPoint, HISTORY_HIGH, HISTORY_LOW, overContext } from '../src/shared/history.js';
import { DEFAULTS } from '../src/shared/settings.js';
import { fakeProvider, textEvent, toolCallEvent } from './fake-provider.js';

type Message = ChatCompletionMessageParam;

const user = (content = 'u'): Message => ({ role: 'user', content });
const reply = (content = 'a'): Message => ({ role: 'assistant', content });
const calls = (...ids: string[]): Message => ({
  role: 'assistant',
  content: null,
  tool_calls: ids.map((id) => ({ id, type: 'function' as const, function: { name: 't', arguments: '{}' } })),
});
const result = (id: string): Message => ({ role: 'tool', tool_call_id: id, content: 'ok' });

/** `n` messages alternating user and reply, starting with the user. */
const chat = (n: number): Message[] =>
  Array.from({ length: n }, (_, i) => (i % 2 === 0 ? user(`u${i}`) : reply(`a${i}`)));

const kept = (messages: Message[], oversize = false): Message[] => messages.slice(cutPoint(messages, oversize));

describe('cutPoint (NAV-149)', () => {
  it('has a high mark of 40 and a low mark of 20', () => {
    expect([HISTORY_HIGH, HISTORY_LOW]).toEqual([40, 20]);
  });

  it('with little room on the Mac, cuts past twenty down to eight', () => {
    expect(cutPoint(chat(20), false, true)).toBe(0);
    const messages = chat(22);
    expect(messages.slice(cutPoint(messages, false, true))).toHaveLength(8);
  });

  it('cuts forty-one messages to twenty', () => {
    // One message that was never answered, then twenty exchanges.
    const messages = [user('unanswered'), ...chat(40)];
    expect(messages).toHaveLength(41);
    expect(kept(messages)).toHaveLength(20);
    expect(kept(messages)[0]?.role).toBe('user');
  });

  it('leaves twenty-one at twenty-one, and cuts nothing up to the high mark', () => {
    expect(kept(chat(21))).toHaveLength(21);
    expect(kept(chat(40))).toHaveLength(40);
    expect(kept(chat(42))).toHaveLength(20);
  });

  it('moves forward to a user message when the low mark falls on a reply', () => {
    const left = kept(chat(41));
    expect(left).toHaveLength(19);
    expect(left[0]?.role).toBe('user');
  });

  it('never opens on a tool result, wherever the low mark falls', () => {
    // Turns with two calls, each capturing the screen, so user messages sit inside the turn.
    const turn = (n: number): Message[] => [
      user(`ask ${n}`),
      calls(`${n}a`, `${n}b`),
      result(`${n}a`),
      user('capture'),
      result(`${n}b`),
      user('capture'),
      reply(),
    ];
    const long = Array.from({ length: 9 }, (_, n) => turn(n)).flat();

    for (let length = HISTORY_LOW + 1; length <= long.length; length++) {
      const left = kept(long.slice(0, length), true);
      expect(String(left[0]?.content)).toMatch(/^ask /);
      const asked = new Set<string>();
      for (const m of left) {
        if (m.role === 'assistant') for (const c of m.tool_calls ?? []) asked.add(c.id);
        if (m.role === 'tool') expect(asked).toContain(m.tool_call_id);
      }
    }
  });

  it('keeps the last turn whole when it alone is longer than the low mark', () => {
    const ids = Array.from({ length: 25 }, (_, i) => `c${i}`);
    const last = [user('big'), calls(...ids), ...ids.map(result), reply()];
    expect(kept([...chat(20), ...last])).toEqual(last);
  });

  it('cuts nothing when there is nowhere to cut', () => {
    expect(cutPoint([user(), ...Array.from({ length: 44 }, () => reply())])).toBe(0);
  });

  it('cuts to the low mark under the high mark when the prompt is too large', () => {
    expect(kept(chat(30), true)).toHaveLength(20);
    expect(kept(chat(20), true)).toHaveLength(20);
  });

  it('counts a prompt as too large only past three quarters of the context', () => {
    expect(overContext(undefined, 8192)).toBe(false);
    expect(overContext(6144, 8192)).toBe(false);
    expect(overContext(6145, 8192)).toBe(true);
  });
});

/** The real engine over an in-memory state. */
function store() {
  let state: EmotionState = { ...NEW_NAVI };
  return {
    load: () => state,
    record: (outcome: TurnOutcome) => {
      const after = evaluate(state, outcome);
      state = after.state;
      return after;
    },
  };
}

/**
 * A conversation over a fake provider. `count` gives the prompt count reported for each model
 * request, by request number from 0; `script` replaces that request's events.
 */
function setup(
  opts: {
    count?: (call: number) => number | undefined;
    script?: (call: number) => StreamEvent[] | undefined;
    hangOn?: number;
    failOn?: number;
    registry?: ToolRegistry;
    memory?: string[];
  } = {},
) {
  const { provider, streams, completes } = fakeProvider({
    stream: (req, call) => {
      if (opts.failOn === call) throw new Error('fetch failed');
      return (async function* () {
        yield* opts.script?.(call) ?? [textEvent(`r${call}`)];
        const promptEvalCount = opts.count?.(call);
        const stats: StreamStats = promptEvalCount === undefined ? {} : { promptEvalCount };
        req.onStats?.(stats);
        if (opts.hangOn === call) {
          await new Promise((_r, reject) => req.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
        }
      })();
    },
    complete: async () => 'They talked about numbers for a while.',
  });
  const events: ChatEvent[] = [];
  const trims: Array<{ length: number; busy: boolean; done: number }> = [];
  const episodes: string[] = [];
  const conversation = createConversation({
    settings: () => ({ ...DEFAULTS, ollamaContext: 8192 }),
    createProvider: () => provider,
    registry: opts.registry ?? new ToolRegistry(),
    emotion: store(),
    memory: {
      snapshot: () => '',
      episode: (text) => episodes.push(text),
      prefer: () => {},
    },
    emit: (e) => events.push(e),
    classify: async () => ({ sentiment: 'neutral', fit: 'fits', type: 'chat' }),
    onTrim: () =>
      trims.push({
        length: conversation.history().length,
        busy: conversation.busy(),
        done: events.filter((e) => e.type === 'done').length,
      }),
  });
  const send = async (n: number): Promise<void> => {
    for (let i = 0; i < n; i++) await conversation.send(`m${streams.length}`);
  };
  return { conversation, streams, completes, trims, episodes, send };
}

describe('history in a conversation (NAV-149)', () => {
  it('cuts after the reply that passes the high mark, then calls onTrim', async () => {
    const { conversation, send, trims } = setup();
    await send(20);
    expect(conversation.history()).toHaveLength(40);
    expect(trims).toEqual([]);

    await send(1);
    expect(conversation.history()).toHaveLength(20);
    expect(conversation.history()[0]).toEqual({ role: 'user', content: 'm11' });
    expect(conversation.history().at(-1)).toEqual({ role: 'assistant', content: 'r20' });
    // After the reply was delivered, with the conversation free for a warm-up.
    expect(trims).toEqual([{ length: 20, busy: false, done: 21 }]);
  });

  it('sends the same front of the history on every request between cuts', async () => {
    const { send, streams } = setup();
    await send(45);

    const cutBefore: number[] = [];
    for (let i = 1; i < streams.length; i++) {
      const last = streams[i - 1]!.messages;
      const next = streams[i]!.messages;
      expect(streams[i]!.system).toBe(streams[i - 1]!.system);
      if (next.length < last.length) cutBefore.push(i);
      else expect(next.slice(0, last.length)).toEqual(last);
    }
    // One cut per eleven turns, not one per turn.
    expect(cutBefore).toEqual([21, 32, 43]);
  });

  it('keeps the model-facing copy and the transcript in step across a cut', async () => {
    const { conversation, send, streams } = setup();
    await send(22);

    const before = streams[20]!.messages;
    const after = streams[21]!.messages;
    // What survived is resent with the context block it was first sent with.
    expect(after[0]?.content).toContain('(RIGHT_NOW:');
    expect(after.slice(0, 19)).toEqual(before.slice(-19));
    expect(after).toHaveLength(21);
    expect(conversation.history()).toHaveLength(22);
    expect(JSON.stringify(conversation.history())).not.toContain('RIGHT_NOW');
  });

  it('cuts on the next turn when the prompt count passes the threshold', async () => {
    // The fifteenth request is the large one: thirty messages, well under the high mark.
    const { conversation, send, streams, trims } = setup({ count: (call) => (call === 14 ? 6145 : 6144) });
    await send(14);
    expect(conversation.history()).toHaveLength(28);

    await send(2);
    expect(streams[14]!.messages).toHaveLength(29);
    expect(streams[15]!.messages).toHaveLength(21);
    expect(streams[15]!.messages[0]?.role).toBe('user');
    expect(trims).toHaveLength(1);
  });

  it('uses the message marks alone when no count is reported', async () => {
    const { conversation, send, trims } = setup();
    await send(20);
    expect(conversation.history()).toHaveLength(40);
    expect(trims).toEqual([]);
  });

  it('goes by the last request of a turn that made several', async () => {
    const registry = new ToolRegistry();
    registry.register({
      schema: { name: 'noop', description: 'does nothing', parameters: { type: 'object', properties: {} } },
      run: async () => ({ content: 'ok' }),
    });
    // Turn thirteen calls a tool, so it makes requests 12 and 13.
    const script = (call: number): StreamEvent[] | undefined =>
      call === 12 ? [toolCallEvent('noop')] : undefined;

    const grew = setup({ registry, script, count: (call) => (call === 13 ? 7000 : undefined) });
    await grew.send(13);
    expect(grew.streams).toHaveLength(14);
    expect(grew.conversation.history()).toHaveLength(20);

    const fellBack = setup({ registry, script, count: (call) => (call === 12 ? 7000 : 100) });
    await fellBack.send(13);
    // 26 said, and turn thirteen's call and its result, which history keeps.
    expect(fellBack.conversation.history()).toHaveLength(28);
  });

  it('does not carry a count into a later turn', async () => {
    // Large while there is nothing to cut, then unreported.
    const { conversation, send, trims } = setup({ count: (call) => (call === 4 ? 7000 : undefined) });
    await send(15);
    expect(conversation.history()).toHaveLength(30);
    expect(trims).toEqual([]);
  });

  it('cuts after a cancelled reply too', async () => {
    const { conversation, send, trims } = setup({ hangOn: 20 });
    await send(20);
    const running = conversation.send('last');
    await new Promise((r) => setTimeout(r, 10));
    conversation.cancel();
    await running;

    expect(conversation.history()).toHaveLength(20);
    expect(conversation.history().at(-1)).toEqual({ role: 'assistant', content: 'r20' });
    expect(trims).toHaveLength(1);
  });

  it('does not cut on a turn that failed', async () => {
    const { conversation, send, trims } = setup({ failOn: 20 });
    await send(21);
    expect(conversation.history()).toHaveLength(40);
    expect(trims).toEqual([]);
  });

  it('still summarises new talk when a cut brings history back to the same length', async () => {
    const { conversation, send, episodes } = setup();
    await send(10);
    await conversation.endSession();
    // Eleven more turns: cut back to the twenty messages it was summarised at.
    await send(11);
    expect(conversation.history()).toHaveLength(20);
    await conversation.endSession();
    expect(episodes).toHaveLength(2);
  });
});
