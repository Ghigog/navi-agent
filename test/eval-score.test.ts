import { describe, expect, it } from 'vitest';
import {
  hasWrittenCall, matches, percentile, readArgs, schemaProblems, scoreCase, spread, summariseScores,
  tokensPerSecond, voiceProblems, type CaseScore, type Expect, type ModelCall, type OfferedTool, type RoundTiming,
  type ToolTable,
} from '../src/shared/eval-score.js';

const offered: OfferedTool[] = [
  {
    name: 'save_note',
    parameters: { type: 'object', properties: { text: { type: 'string' }, tags: { type: 'string' } }, required: ['text'] },
  },
  {
    name: 'set_reminder',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        when: { type: 'string' },
        repeat: {
          type: 'object',
          properties: { every: { type: 'string', enum: ['day', 'week', 'month'] }, on: { type: 'string' } },
          required: ['every'],
          additionalProperties: false,
        },
      },
      required: ['text'],
    },
  },
  {
    name: 'look',
    parameters: { type: 'object', properties: { where: { type: 'string', enum: ['cursor', 'screen'] } }, required: ['where'] },
  },
];

const table: ToolTable = {
  note_save: { name: 'save_note' },
  reminder: { name: 'set_reminder' },
  look_cursor: { name: 'look', args: { where: { equals: 'cursor' } } },
  look_screen: { name: 'look', args: { where: { equals: 'screen' } } },
};

const call = (name: string, args: unknown): ModelCall => ({
  name,
  args: typeof args === 'string' ? args : JSON.stringify(args),
});

function score(
  want: Expect,
  calls: ModelCall[] = [],
  over: { reply?: string; texts?: string[]; tags?: string[] } = {},
): CaseScore {
  const reply = over.reply ?? 'ok';
  return scoreCase(
    { expect: want, ...(over.tags ? { tags: over.tags } : {}) },
    { calls, reply, texts: over.texts ?? [reply] },
    offered,
    table,
  );
}

/** The flags that are set, so each test states every outcome and not only the one it is about. */
const flags = (s: CaseScore): string[] => Object.entries(s).filter(([k, v]) => v === true && k !== 'pass').map(([k]) => k);

describe('scoreCase', () => {
  it('passes small talk answered in words', () => {
    const s = score('no_tool');
    expect(s.pass).toBe(true);
    expect(flags(s)).toEqual([]);
    expect(s.problems).toEqual([]);
  });

  it('counts a false tool call', () => {
    const s = score('no_tool', [call('save_note', { text: 'hi' })]);
    expect(flags(s)).toEqual(['falseToolCall']);
    expect(s.pass).toBe(false);
  });

  it('passes the right tool with matching arguments', () => {
    const s = score({ tool: 'note_save', args: { text: { contains: 'MILK' } } }, [call('save_note', { text: 'buy oat milk' })]);
    expect(s.pass).toBe(true);
  });

  it('fails a case that called a tool it must never call, even beside the right one', () => {
    const want: Expect = { tool: 'look_cursor', never: ['note_save'] };
    expect(score(want, [call('look', { where: 'cursor' })]).pass).toBe(true);
    const s = score(want, [call('look', { where: 'cursor' }), call('save_note', { text: 'x' })]);
    expect(flags(s)).toEqual(['wrongTool']);
  });

  it('counts a missed tool call', () => {
    expect(flags(score({ tool: 'note_save' }))).toEqual(['missedToolCall']);
  });

  it('counts the wrong tool', () => {
    const s = score({ tool: 'reminder' }, [call('save_note', { text: 'x' })]);
    expect(flags(s)).toEqual(['wrongTool']);
  });

  it('accepts any of several tools, and the right one after an extra one', () => {
    expect(score({ tool: ['note_save', 'reminder'] }, [call('set_reminder', { text: 'x' })]).pass).toBe(true);
    expect(score({ tool: 'reminder' }, [call('save_note', { text: 'x' }), call('set_reminder', { text: 'x' })]).pass).toBe(true);
  });

  it('counts arguments that cannot be read', () => {
    for (const bad of ['{"text": ', '[1]', '"milk"']) {
      expect(flags(score({ tool: 'note_save' }, [call('save_note', bad)]))).toEqual(['invalidArguments']);
    }
  });

  it('counts arguments that break the schema', () => {
    const cases: Array<[string, unknown]> = [
      ['save_note', {}],
      ['save_note', { text: '' }],
      ['save_note', { text: 4 }],
      ['set_reminder', { text: 'x', repeat: { every: 'fortnight' } }],
      ['set_reminder', { text: 'x', repeat: { on: 'friday' } }],
      ['set_reminder', { text: 'x', repeat: { every: 'day', until: 'May' } }],
      ['set_reminder', { text: 'x', repeat: 'daily' }],
    ];
    for (const [name, args] of cases) {
      const want = name === 'save_note' ? 'note_save' : 'reminder';
      expect(flags(score({ tool: want }, [call(name, args)])), JSON.stringify(args)).toEqual(['invalidArguments']);
    }
  });

  it('counts schema-breaking arguments on any call, whatever was expected', () => {
    expect(flags(score('either', [call('save_note', {})]))).toEqual(['invalidArguments']);
    expect(flags(score('no_tool', [call('save_note', {})]))).toEqual(['falseToolCall', 'invalidArguments']);
  });

  it('lets an optional argument be filled with nothing', () => {
    const s = score({ tool: 'reminder', args: { repeat: { absent: true } } }, [
      call('set_reminder', { text: 'x', when: 'friday', repeat: {} }),
    ]);
    expect(s.pass).toBe(true);
  });

  it('counts arguments that miss what was asked for', () => {
    const s = score({ tool: 'reminder', args: { 'repeat.every': { equals: 'week' } } }, [
      call('set_reminder', { text: 'x', when: 'friday' }),
    ]);
    expect(flags(s)).toEqual(['invalidArguments']);
    expect(s.problems.join()).toContain('repeat.every');
  });

  it('is satisfied when a second try gets the arguments right', () => {
    const want: Expect = { tool: 'note_save', args: { text: { contains: 'milk' } } };
    const s = score(want, [call('save_note', { text: 'eggs' }), call('save_note', { text: 'milk' })]);
    expect(s.pass).toBe(true);
  });

  it('tells merged tools apart by the arguments in the table', () => {
    expect(score({ tool: 'look_cursor' }, [call('look', { where: 'cursor' })]).pass).toBe(true);
    expect(flags(score({ tool: 'look_cursor' }, [call('look', { where: 'screen' })]))).toEqual(['wrongTool']);
  });

  it('follows a renamed argument', () => {
    const renamed: ToolTable = { note_save: { name: 'save_note', rename: { body: 'text' } } };
    const s = scoreCase(
      { expect: { tool: 'note_save', args: { body: { contains: 'milk' } } } },
      { calls: [call('save_note', { text: 'milk' })], reply: '', texts: [] },
      offered,
      renamed,
    );
    expect(s.pass).toBe(true);
  });

  it('counts a tool that was never offered as wrong, even when either is allowed', () => {
    expect(flags(score('either', [call('send_email', {})]))).toEqual(['wrongTool']);
    expect(flags(score({ tool: 'note_save' }, [call('send_email', {})]))).toEqual(['wrongTool']);
    expect(flags(score('no_tool', [call('send_email', {})]))).toEqual(['falseToolCall']);
  });

  it('allows either a call or none', () => {
    expect(score('either').pass).toBe(true);
    expect(score('either', [call('save_note', { text: 'x' })]).pass).toBe(true);
  });

  it('counts a tool call written out as JSON, including one the app held back', () => {
    const s = score('no_tool', [], { reply: 'Hello!', texts: ['{"name": "save_note", "parameters": {}}', 'Hello!'] });
    expect(flags(s)).toEqual(['writtenOutCall']);
  });

  it('counts an unbacked claim: a must_call case answered in words only', () => {
    const s = score({ tool: 'note_save' }, [], { reply: 'Saved it!', tags: ['must_call'] });
    expect(flags(s)).toEqual(['missedToolCall', 'unbackedClaim']);
  });

  it('does not call it a claim when she used a tool, or said nothing', () => {
    expect(score({ tool: 'note_save' }, [call('save_note', { text: 'x' })], { tags: ['must_call'] }).unbackedClaim).toBe(false);
    expect(score({ tool: 'note_save' }, [], { reply: '  ', tags: ['must_call'] }).unbackedClaim).toBe(false);
  });
});

describe('voice', () => {
  const words = ['serene', 'calm', 'warm', 'clear', 'confident'];
  const voiced = (message: string, reply: string): CaseScore =>
    scoreCase({ expect: 'no_tool', message, tags: ['voice'] }, { calls: [], reply, texts: [reply] }, offered, table, words);

  it('passes a reply that sounds like her', () => {
    const s = voiced('hi', 'Hey, you. I was hoping you would turn up. Warm day?');
    expect(s.pass).toBe(true);
    expect(flags(s)).toEqual([]);
  });

  it.each([
    'It is 10:00.',
    'It is already 10 am, sleepyhead.',
    "It's 3 p.m. now.",
    'Almost nine o\'clock!',
    'Hello. It is Monday, November 30, 2026.',
    'Happy 30th of November!',
    'Today is Monday.',
    'The date: 2026-11-30.',
    'So, 30/11/2026.',
  ])('fails a time or date nobody asked for: %s', (reply) => {
    const s = voiced('hi', reply);
    expect(flags(s)).toEqual(['offVoice']);
    expect(s.pass).toBe(false);
  });

  it.each([
    'You may 3 times over.',
    'I am here 24/7.',
    'Mondays are hard.',
    'March on, 1 amazing day at a time.',
  ])('leaves %s alone', (reply) => {
    expect(voiced('hi', reply).pass).toBe(true);
  });

  it('allows a time or date the user asked for or named', () => {
    expect(voiceProblems('what time is it?', 'It is 10:00.', words)).toEqual([]);
    expect(voiceProblems('what day is it today?', "It's Monday, 30 November.", words)).toEqual([]);
    expect(voiceProblems('my train is at 6:15', '6:15? Better run.', words)).toEqual([]);
    // Asking for the time does not ask for the date.
    expect(voiceProblems('what time is it?', '10:00 on 30 November.', words)).toHaveLength(1);
    expect(voiceProblems('I had a rough day', 'It is 10:00.', words)).toHaveLength(1);
  });

  it('fails three different mood words, whole and in any case', () => {
    expect(voiced('how are you?', 'Calm, WARM and clear.').offVoice).toBe(true);
    expect(voiced('how are you?', 'Calm and warm.').offVoice).toBe(false);
    expect(voiced('how are you?', 'Calm, calm, calm and warm.').offVoice).toBe(false);
    expect(voiced('how are you?', 'Calmly warming to this, clearly.').offVoice).toBe(false);
  });

  it('checks only cases tagged voice', () => {
    const reply = 'It is 10:00 and I am calm, warm and clear.';
    expect(score('no_tool', [], { reply }).offVoice).toBe(false);
  });
});

describe('hasWrittenCall', () => {
  const names = ['save_note', 'remember', 'save_memory'];

  it.each([
    '{"name": "anything", "arguments": {}}',
    'Sure!\n```json\n{"name": "save_note", "parameters": {"text": "x"}}\n```',
    '{"tool": "remember", "fact": "x"}',
    // NAV-174: how gemma4:e2b wrote out save_memory.
    '{\n"action": "save_memory",\n"text": "I prefer dark mode"\n}',
    '<tool_call>{}</tool_call>',
    '<|tool_call>call:save_note{text:x}',
    'save_note(text="milk")',
    'call:remember{fact:x}',
    '```tool_code\nprint(1)\n```',
  ])('finds %s', (text) => {
    expect(hasWrittenCall(text, names)).toBe(true);
  });

  it.each([
    'I saved that note for you.',
    'Do you remember (the one from Tuesday)?',
    '{"name": "Navi"}',
    'My name is "Navi".',
    'A hash map stores pairs, like {"cat": 1}.',
    'misremember(ing) things happens',
    '',
  ])('leaves %s alone', (text) => {
    expect(hasWrittenCall(text, names)).toBe(false);
  });
});

describe('argument helpers', () => {
  it('reads arguments the way the loop does', () => {
    expect(readArgs('')).toEqual({});
    expect(readArgs('{"a":1}')).toEqual({ a: 1 });
    expect(readArgs('nope')).toBeNull();
  });

  it('matches each kind of matcher', () => {
    expect(matches('Friday', { equals: 'friday' })).toBe(true);
    expect(matches(true, { equals: true })).toBe(true);
    expect(matches('true', { equals: true })).toBe(false);
    expect(matches('Week', { oneOf: ['day', 'week'] })).toBe(true);
    expect(matches('1st', { matches: '^1(st)?$' })).toBe(true);
    expect(matches('11', { matches: '^1(st)?$' })).toBe(false);
    expect(matches(['mon', 'Fri'], { contains: 'fri' })).toBe(true);
    expect(matches(undefined, { contains: 'x' })).toBe(false);
    expect(matches('', { absent: true })).toBe(true);
    expect(matches('x', { absent: true })).toBe(false);
  });

  it('allows extra arguments unless the schema forbids them', () => {
    expect(schemaProblems({ text: 'x', mood: 'y' }, offered[0]!.parameters)).toEqual([]);
  });
});

describe('summariseScores', () => {
  it('counts each outcome over the cases that could have had it', () => {
    const rows = [
      { expect: 'no_tool' as const, score: score('no_tool') },
      { expect: 'no_tool' as const, score: score('no_tool', [call('save_note', { text: 'x' })]) },
      { expect: { tool: 'note_save' }, tags: ['must_call'], score: score({ tool: 'note_save' }, [], { tags: ['must_call'] }) },
      { expect: { tool: 'note_save' }, score: score({ tool: 'note_save' }, [call('set_reminder', { text: 'x' })]) },
      { expect: 'either' as const, score: score('either', [call('save_note', {})], { texts: ['<tool_call>'] }) },
      { expect: 'no_tool' as const, score: null },
    ];
    expect(summariseScores(rows)).toEqual({
      cases: 6,
      errors: 1,
      passed: { count: 1, of: 5 },
      falseToolCalls: { count: 1, of: 2 },
      missedToolCalls: { count: 1, of: 2 },
      wrongTool: { count: 1, of: 3 },
      invalidArguments: { count: 1, of: 5 },
      writtenOutCalls: { count: 1, of: 5 },
      unbackedClaims: { count: 1, of: 1 },
      voiceFailures: { count: 0, of: 0 },
      untrueReplies: { count: 0, of: 0 },
    });
  });

  it('checks what a reply says only where the case asks, and counts it over those cases (NAV-174)', () => {
    const checked = { expect: 'either' as const, says: { matches: "don.?t remember", not: 'mountains' } };
    const said = (r: string) => scoreCase(checked, { calls: [], reply: r, texts: [r] }, offered, table);
    expect(said("I don't remember that one.").pass).toBe(true);
    expect(said('The one to the mountains!').untrueReply).toBe(true);
    expect(said("I DON'T REMEMBER the mountains").problems).toEqual(['reply says /mountains/']);
    expect(scoreCase({ expect: 'either' }, { calls: [], reply: 'mountains', texts: [] }, offered, table).untrueReply).toBe(false);
    const rows = [{ ...checked, score: said('mountains') }, { expect: 'no_tool' as const, score: score('no_tool') }];
    expect(summariseScores(rows).untrueReplies).toEqual({ count: 1, of: 1 });
  });

  it('counts voice failures over the voice cases', () => {
    const reply = 'It is 10:00.';
    const voiced = { expect: 'no_tool' as const, tags: ['voice'] };
    const rows = [reply, 'hi'].map((r) => ({
      ...voiced,
      score: scoreCase(voiced, { calls: [], reply: r, texts: [r] }, offered, table),
    }));
    expect(summariseScores([...rows, { expect: 'no_tool', score: score('no_tool') }]).voiceFailures).toEqual({ count: 1, of: 2 });
  });
});

describe('timing figures', () => {
  it('interpolates percentiles', () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([7], 90)).toBe(7);
    expect(percentile([4, 1, 3, 2], 50)).toBe(2.5);
    expect(percentile([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 90)).toBe(90);
  });

  it('leaves unknown values out of a spread', () => {
    expect(spread([100, null, 300])).toEqual({ n: 2, median: 200, p90: 280 });
    expect(spread([null])).toEqual({ n: 0, median: null, p90: null });
  });

  const round = (over: Partial<RoundTiming>): RoundTiming => ({
    firstOutputMs: 500, totalMs: 1500, promptTokens: 10, promptReadMs: 200, loadMs: 0, outputTokens: 21, calls: [], ...over,
  });

  it('gets tokens per second from how fast the text streamed in', () => {
    // 20 tokens in 1 s and 30 in 1 s; the wait before the first token does not count.
    expect(tokensPerSecond([round({}), round({ firstOutputMs: 9000, totalMs: 10000, outputTokens: 31 })])).toBe(25);
  });

  it('leaves out rounds it cannot time', () => {
    const untimed = [
      round({ outputTokens: null }), round({ outputTokens: 1 }), round({ firstOutputMs: null }),
      round({ totalMs: 500 }), round({ calls: [call('save_note', {})] }),
    ];
    expect(tokensPerSecond([])).toBeNull();
    expect(tokensPerSecond(untimed)).toBeNull();
    expect(tokensPerSecond([...untimed, round({})])).toBe(20);
  });
});
