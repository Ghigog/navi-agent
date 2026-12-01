/**
 * NAV-155: her actions are what actually ran.
 *
 * The status prefix on every merged tool is pinned table-driven in merged-tools.test.ts; this file
 * covers the rest: arguments checked before a handler, withdrawal after two failures, the ledger
 * line, the receipts, the rule in her prompt, and failures wearing her Power down.
 */

import { describe, expect, it } from 'vitest';
import type { StreamEvent } from '../src/agent/client.js';
import { run } from '../src/agent/loop.js';
import { ToolRegistry, type Tool } from '../src/agent/tools.js';
import { createConversation, type ChatEvent } from '../src/main/conversation.js';
import { assembleStatic, capabilitiesBody, LEDGER_MAX_CHARS, ledgerLine } from '../src/prompt/builder.js';
import { NEVER_CLAIM_A_SEND } from '../src/prompt/identity.js';
import { evaluate, NEUTRAL, type EmotionState, type TurnOutcome } from '../src/shared/emotion.js';
import { DEFAULTS } from '../src/shared/settings.js';
import type { WireEvent } from '../src/shared/protocol.js';
import { INITIAL_SKILL_LIGHT, reduceSkillLight, skillLight, SKILL_FAILED_LIGHT } from '../src/shared/skill-light.js';
import { fakeProvider, textEvent, toolCallEvent } from './fake-provider.js';

const NOTES_ACTIONS = ['save', 'list'];

/** A second tool call in the same reply. */
const second = (name: string, args: string, id: string): StreamEvent => ({ type: 'tool_call', index: 1, id, name, argsDelta: args });

/** A `notes` and a `look` shaped like the merged ones, recording every handler call. */
function tools(opts: { lookFails?: boolean } = {}) {
  const ran: string[] = [];
  const notes: Tool = {
    schema: {
      name: 'notes',
      description: 'notes',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: NOTES_ACTIONS, description: 'what' } as { type: string; description: string },
          text: { type: 'string', description: 'the note' },
        },
        required: ['action'],
      },
    },
    run: async (args) => { ran.push(`notes:${String(args['action'])}`); return { content: 'Saved: "milk".' }; },
    changes: (args) => args['action'] === 'save',
  };
  const look: Tool = {
    schema: {
      name: 'look',
      description: 'look',
      parameters: { type: 'object', properties: { where: { type: 'string', description: 'where' } }, required: ['where'] },
    },
    run: async () => {
      ran.push('look');
      return opts.lookFails
        ? { content: 'Screen capture is blocked: macOS has not granted Navi Screen Recording permission.', isError: true }
        : { content: 'A terminal.' };
    },
  };
  const registry = new ToolRegistry();
  registry.register(notes);
  registry.register(look);
  return { registry, ran };
}

describe('arguments are checked before a handler runs', () => {
  it('a missing required argument is FAILED naming it, and the handler is not called', async () => {
    const { registry, ran } = tools();
    const result = await registry.run('notes', { text: 'milk' });
    expect(result).toEqual({ content: 'FAILED: the "action" field is missing.', isError: true });
    expect(ran).toEqual([]);
  });

  it('a result the loop writes itself carries the status too', async () => {
    const { registry } = tools();
    const { provider } = fakeProvider({ turns: [[toolCallEvent('notes', '{not json')], [textEvent('ok')]] });
    const result = await run({ provider, systemPrompt: 's', messages: [{ role: 'user', content: 'x' }], registry });
    expect(String(result.messages.find((m) => m.role === 'tool')?.content)).toMatch(/^FAILED: Could not read the arguments for "notes"/);
  });
});

describe('a tool that fails twice in a turn is withdrawn for the rest of it', () => {
  it('is absent from the next request of that turn, and present again next turn', async () => {
    const { registry, ran } = tools({ lookFails: true });
    const { provider, streams } = fakeProvider({
      turns: [
        [toolCallEvent('look', '{"where":"screen"}', 'a')],
        [toolCallEvent('look', '{"where":"screen"}', 'b')],
        // Called anyway, from memory of an earlier request: refused, not run.
        [toolCallEvent('look', '{"where":"screen"}', 'c')],
        [textEvent("I tried to look and couldn't.")],
        [textEvent('hi')],
      ],
    });
    const turn = () => run({ provider, systemPrompt: 's', messages: [{ role: 'user', content: 'look' }], registry });

    const first = await turn();
    expect(first.exhausted).toBe(false);
    expect(streams.map((s) => s.tools.includes('look'))).toEqual([true, true, false, false]);
    expect(streams[2]!.tools).toEqual(['notes']);
    expect(ran).toEqual(['look', 'look']);
    const third = first.messages.filter((m) => m.role === 'tool')[2];
    expect(String(third?.content)).toMatch(/^FAILED: look has failed twice this turn/);

    await turn();
    expect(streams[4]!.tools).toEqual(['notes', 'look']);
  });

  it('one failure leaves it offered', async () => {
    const { registry } = tools({ lookFails: true });
    const { provider, streams } = fakeProvider({ turns: [[toolCallEvent('look', '{"where":"screen"}')], [textEvent('no')]] });
    await run({ provider, systemPrompt: 's', messages: [{ role: 'user', content: 'look' }], registry });
    expect(streams[1]!.tools).toContain('look');
  });
});

/** A conversation over `tools()`, with the real emotion engine over an in-memory state. */
function talk(turns: StreamEvent[][], opts: { lookFails?: boolean; state?: EmotionState } = {}) {
  const { registry } = tools(opts);
  const { provider, streams } = fakeProvider({ turns });
  let state = opts.state ?? { ...NEUTRAL };
  const events: ChatEvent[] = [];
  const conversation = createConversation({
    settings: () => DEFAULTS,
    createProvider: () => provider,
    registry,
    emotion: {
      load: () => state,
      record: (outcome: TurnOutcome) => { const r = evaluate(state, outcome); state = r.state; return r; },
    },
    emit: (e) => events.push(e),
    classify: async () => ({ sentiment: 'neutral', clarity: 'clear' }),
  });
  /** The newest user message of the request at `i`, which carries that turn's block. */
  const newest = (i: number): string => {
    const users = streams[i]!.messages.filter((m) => m.role === 'user');
    return String(users.at(-1)?.content);
  };
  return { conversation, events, newest, state: () => state };
}

describe('the ledger', () => {
  it('says exactly which skills ran last turn and how each ended, or that none did', async () => {
    const { conversation, newest } = talk([
      [textEvent('hello')],
      [toolCallEvent('notes', '{"action":"save","text":"milk"}', 'a'), second('look', '{"where":"screen"}', 'b')],
      [textEvent('Saved it, but I could not see your screen.')],
      [textEvent('fine')],
      [textEvent('ok')],
    ], { lookFails: true });

    await conversation.send('hi');
    expect(newest(0)).not.toContain('Last turn');

    await conversation.send('save milk and look');
    // Nothing ran: nothing said (NAV-173 measured "you used no skills" stopping every call).
    expect(newest(1)).not.toContain('Last turn');

    await conversation.send('how did that go?');
    expect(newest(3)).toContain('Last turn you: notes (done), look (failed: Screen capture is blocked)');

    await conversation.send('and now?');
    expect(newest(4)).not.toContain('Last turn');
    // Written once, onto its own message: the earlier blocks are unchanged.
    expect(newest(4)).not.toContain('notes (done)');
  });

  it('stays within about 25 tokens however much happened', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ tool: `tool_${i}`, ok: false, reason: 'a long and winding reason' }));
    const line = ledgerLine(many);
    expect(line.length).toBeLessThanOrEqual(LEDGER_MAX_CHARS);
    expect(line).toMatch(/^Last turn you: tool_0 \(failed\).*, and \d+ more$/);
    expect(ledgerLine([{ tool: 'set_reminder', ok: true }, { tool: 'look', ok: false, reason: 'no screen permission' }]))
      .toBe('Last turn you: set_reminder (done), look (failed: no screen permission)');
  });
});

describe('receipts', () => {
  it('an action event is emitted for a successful notes save, and not for look', async () => {
    const { conversation, events } = talk([
      [toolCallEvent('notes', '{"action":"save","text":"milk"}', 'a'), second('look', '{"where":"screen"}', 'b')],
      [textEvent('Done.')],
    ]);
    await conversation.send('save milk and look');
    expect(events.filter((e) => e.type === 'action')).toEqual([{ type: 'action', tool: 'notes', ok: true }]);
  });

  it('is sent for a change that failed too, saying so', async () => {
    const { registry } = tools();
    registry.register({ schema: registry.schemas()[0]!, run: async () => ({ content: 'Disk full.', isError: true }), changes: () => true });
    const { provider } = fakeProvider({ turns: [[toolCallEvent('notes', '{"action":"save","text":"x"}')], [textEvent('no')]] });
    const actions: Array<[string, boolean]> = [];
    await run({ provider, systemPrompt: 's', messages: [{ role: 'user', content: 'x' }], registry, events: { onAction: (t, ok) => actions.push([t, ok]) } });
    expect(actions).toEqual([['notes', false]]);
  });
});

describe('the rule in her prompt', () => {
  it('says to claim an action only when a tool did it, to call the tool rather than say it, and what to say on failure', () => {
    const tools = [{ name: 'look', description: '', parameters: { type: 'object' as const, properties: {} } }];
    const body = capabilitiesBody(tools);
    expect(assembleStatic({ personality: '', tools })).toContain(NEVER_CLAIM_A_SEND);
    expect(NEVER_CLAIM_A_SEND).toContain('only if a tool did it this turn');
    expect(body).toContain('Tools do things; words alone do nothing.');
    expect(body).toContain('call the tool');
    expect(body).toContain('If a tool fails, say so in your own words, and that the skill may need checking in Settings.');
    // NAV-173: "Every tool result begins DONE. or FAILED:" taught a 2B model to write "DONE:" as
    // its reply instead of calling the tool. The status words stay in the results only.
    expect(body).not.toMatch(/DONE|FAILED/);
  });
});

describe('a failed skill frustrates her', () => {
  it('reports toolSucceeded false with powerRelevant true', async () => {
    const { registry } = tools({ lookFails: true });
    const { takeTurn } = await import('../src/agent/session.js');
    const { provider } = fakeProvider({ turns: [[toolCallEvent('look', '{"where":"screen"}')], [textEvent('I could not see it.')]] });
    const result = await takeTurn({ provider, registry, settings: DEFAULTS, messages: [{ role: 'user', content: 'look' }] });
    expect(result.outcome).toMatchObject({ toolSucceeded: false, powerRelevant: true });
  });

  it('three failed-skill turns in a row take her from able to frustrated', async () => {
    const turn: StreamEvent[][] = [[toolCallEvent('look', '{"where":"screen"}')], [textEvent('I tried to look at your screen and it did not work.')]];
    // She starts out able: the last thing she tried worked.
    const { conversation, state } = talk([...turn, ...turn, ...turn], { lookFails: true, state: { ...NEUTRAL, power: 7 } });

    const seen: EmotionState[] = [];
    for (let i = 0; i < 3; i++) {
      await conversation.send('look at my screen');
      seen.push(state());
    }
    // One stumble leaves her able; repeated ones take Power low. emotions.md names that state
    // Boredom, "full context and clarity, but no ... ability to act on it": the frustration.
    expect(seen.map((s) => s.power)).toEqual([3, -1, -5]);
    expect(seen[0]!.emotion).toBe('serenity');
    expect(seen[2]!.emotion).toBe('boredom');
    expect(seen[2]!.confidence).toBeLessThan(NEUTRAL.confidence);
  });
});

describe('the skill light follows what actually ran (NAV-176)', () => {
  /** Replays a turn's events through the same reduction the surfaces use. */
  async function lights(turns: StreamEvent[][], opts: { lookFails?: boolean } = {}) {
    const { conversation, events } = talk(turns, opts);
    await conversation.send('go');
    let model = INITIAL_SKILL_LIGHT;
    let ever = false;
    let at = 0;
    for (const e of events) {
      model = reduceSkillLight(model, e as WireEvent, at++);
      if (skillLight(model, at) !== null) ever = true;
    }
    return { ever, last: skillLight(model, at) };
  }

  it('a turn with text and no tool run never lights, even when the words claim an action', async () => {
    const r = await lights([[textEvent('Done! I saved that note and set your reminder.')]]);
    expect(r.ever).toBe(false);
  });

  it('a call refused for its arguments is not a use', async () => {
    const r = await lights([[toolCallEvent('notes', '{"text":"milk"}', 'a')], [textEvent('no')]]);
    expect(r.ever).toBe(false);
    const bad = await lights([[toolCallEvent('notes', '{not json')], [textEvent('no')]]);
    expect(bad.ever).toBe(false);
  });

  it('a skill that ran lights, a read-only one too, and a failed one ends differently', async () => {
    const ok = await lights([[toolCallEvent('look', '{"where":"screen"}')], [textEvent('A terminal.')]]);
    expect(ok.ever).toBe(true);
    const bad = await lights([[toolCallEvent('look', '{"where":"screen"}')], [textEvent('no')]], { lookFails: true });
    expect(bad.ever).toBe(true);
    expect(bad.last).toEqual(SKILL_FAILED_LIGHT);
  });

  it('a withdrawn tool asked for again sends an end with no start', async () => {
    const { conversation, events } = talk([
      [toolCallEvent('look', '{"where":"screen"}', 'a')],
      [toolCallEvent('look', '{"where":"screen"}', 'b')],
      [toolCallEvent('look', '{"where":"screen"}', 'c')],
      [textEvent('no')],
    ], { lookFails: true });
    await conversation.send('look');
    const states = events.filter((e) => e.type === 'tool').map((e) => (e as { state: string }).state);
    expect(states).toEqual(['start', 'fail', 'start', 'fail', 'fail']);
  });
});
