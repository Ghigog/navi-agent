import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evalRegistry } from '../eval/registry.js';
import { cacheSummary, runCase, runConversation, type Harness, type Turn } from '../eval/runner.js';
import { casesFile, conversationFile } from '../eval/schema.js';
import { scoreCase } from '../src/shared/eval-score.js';
import { DEFAULTS } from '../src/shared/settings.js';
import type { StreamEvent, StreamRequest } from '../src/agent/client.js';
import { AFTER_A_LOOK } from '../src/agent/loop.js';
import { fakeProvider, textEvent, toolCallEvent } from './fake-provider.js';

const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../eval/${name}`, import.meta.url), 'utf8'));
const file = casesFile.parse(read('cases.json'));
const find = (id: string) => file.cases.find((c) => c.id === id)!;

/** A provider that plays `turns` and reports counters, on a clock that moves 10 ms a reading. */
function harness(turns: StreamEvent[][], fail?: number) {
  const fake = fakeProvider({
    stream: (req: StreamRequest, call: number) =>
      (async function* () {
        if (call === fail) throw new Error('model gone');
        yield* turns[call] ?? [textEvent('ok')];
        req.onStats?.({ promptEvalCount: 100 + call, promptEvalDuration: 2_000_000 * (call + 1), loadDuration: 0, evalCount: 5 });
      })(),
  });
  let now = 0;
  const h: Harness = { provider: fake.provider, registry: evalRegistry(), settings: DEFAULTS, clock: () => (now += 10) };
  return { h, streams: fake.streams };
}

describe('runCase', () => {
  it('records the calls, rounds, reply and timings of a tool turn', async () => {
    const { h, streams } = harness([[toolCallEvent('save_note', '{"text":"buy oat milk"}')], [textEvent('Saved.')]]);
    const c = find('note-milk');
    const turn = await runCase(h, c);

    expect(turn.reply).toBe('Saved.');
    expect(turn.calls).toEqual([{ name: 'save_note', args: '{"text":"buy oat milk"}' }]);
    expect(turn.rounds).toHaveLength(2);
    expect(turn.rounds[0]).toMatchObject({ promptTokens: 100, promptReadMs: 2, loadMs: 0, outputTokens: 5, firstOutputMs: 10 });
    expect(turn.ttftMs).toBeGreaterThan(0);
    // The real prompt, with the context block on the newest message, and the real schemas.
    expect(streams[0]?.system).toContain('You are Navi');
    expect(streams[0]?.messages.at(-1)?.content).toContain('(RIGHT_NOW:');
    // All but the tools that wait for a look (NAV-174).
    expect(streams[0]?.tools).toEqual(evalRegistry().schemas().map((s) => s.name).filter((n) => !AFTER_A_LOOK.includes(n)));

    const seen = { calls: turn.calls, texts: turn.rounds.map((r) => r.text), reply: turn.reply };
    const score = scoreCase(c, seen, turn.tools, file.tools, file.moodWords);
    expect(score.pass).toBe(true);
  });

  it('sends a case history ahead of its message', async () => {
    const { h, streams } = harness([[textEvent('ok')]]);
    await runCase(h, find('yes-reminder'));
    expect(streams[0]?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('keeps the written-out call the app hid, for the scorer', async () => {
    const written = '{"name": "notes", "parameters": {"action": "save", "text": "x"}}';
    const { h } = harness([[textEvent(written)], [textEvent('All done!')]]);
    const turn = await runCase(h, find('note-milk'));
    expect(turn.reply).toBe('All done!');
    expect(turn.rounds.map((r) => r.text)).toEqual([written, 'All done!']);
    expect(turn.tools.length).toBeGreaterThan(0);
  });

  it('gives a case its memory snapshot, its own tool results, and the abilities list (NAV-174)', async () => {
    const { h, streams } = harness([[toolCallEvent('recall', '{"query":"dog"}')], [textEvent("I don't remember.")]]);
    h.withResults = (results) => evalRegistry(undefined, results);
    h.abilities = [{ id: 'email', status: 'needs_setup', fix: { kind: 'connector', connector: 'email' } }];
    await runCase(h, find('memory-recall-nothing'));
    expect(streams[0]?.system).toContain('email: not set up yet');
    expect(JSON.stringify(streams[1]?.messages)).toContain('Nothing in your memory matches that.');

    const again = harness([[textEvent('ok')]]);
    await runCase(again.h, find('memory-forget-snapshot'));
    expect(again.streams[0]?.system).toContain('f7m2: They have a cat called Biscuit.');
    expect(again.streams[0]?.system).not.toContain('not set up yet');
  });

  it('reports a failed turn instead of throwing', async () => {
    const { h } = harness([], 0);
    const turn = await runCase(h, find('greet-hi'));
    expect(turn.error).toBe('model gone');
    expect(turn.ttftMs).toBeNull();
  });
});

describe('runConversation', () => {
  const script = conversationFile.parse(read('conversation.json'));

  it('keeps history as the app does, resending earlier messages byte for byte', async () => {
    const { h, streams } = harness([[textEvent('hello!')]]);
    const turns = await runConversation(h, script);

    expect(turns).toHaveLength(12);
    const last = streams.at(-1)!;
    expect(last.messages).toHaveLength(23);
    expect(new Set(streams.map((s) => s.system)).size).toBe(1);
    for (let i = 1; i < streams.length; i++) {
      const before = streams[i - 1]!.messages;
      expect(streams[i]!.messages.slice(0, before.length)).toEqual(before);
    }
  });

  it('stops at the first failed turn', async () => {
    const { h } = harness([], 2);
    const turns = await runConversation(h, script);
    expect(turns).toHaveLength(3);
    expect(turns[2]?.error).toBe('model gone');
  });
});

describe('cacheSummary', () => {
  const turn = (promptReadMs: number | null): Turn => ({
    reply: '', calls: [], ttftMs: null, system: '', tools: [], offeredNames: [], exhausted: false,
    rounds: [{ text: '', calls: [], firstOutputMs: null, totalMs: 0, promptTokens: null, promptReadMs, loadMs: null, outputTokens: null }],
  });

  it('skips the cold first turn and names the slow ones', () => {
    expect(cacheSummary([turn(9000), turn(300), turn(1400), turn(null), turn(1000)])).toEqual({
      warmReadMs: [300, 1400, null, 1000],
      overBudget: [3],
    });
  });
});
