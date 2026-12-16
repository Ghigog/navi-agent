import { describe, expect, it } from 'vitest';
import { moreLine, narrow, ofKind, SHORT, wordScore } from '../src/shared/narrow.js';
import { createRanker } from '../src/agent/rank.js';
import { lookFor } from '../src/agent/screen.js';
import { route } from '../src/agent/merged-tools.js';
import { narrowCanned } from '../eval/registry.js';

const item = (kind: string, text: string) => ({ kind, text });

describe('narrow', () => {
  const chats = [
    item('text', 'Sam: tell your mum I said hi'),
    item('button', 'New chat'),
    item('cell', 'Sam'),
    item('cell', 'Football lads'),
    item('cell', 'Mum'),
    item('text field', 'Search'),
  ];

  it('puts the item most like what she is after first', () => {
    const { shown } = narrow(chats, { query: "Mum's chat" });
    expect(shown[0]).toEqual(item('cell', 'Mum'));
  });

  it('keeps only the asked kind, in the order it was read', () => {
    const { shown, more } = narrow(chats, { kind: 'rows' });
    expect(shown.map((s) => s.text)).toEqual(['Sam', 'Football lads', 'Mum']);
    expect(more).toBe(3);
  });

  it('shows at most ten, and counts the rest', () => {
    const many = Array.from({ length: 40 }, (_, i) => item('button', `Button ${i}`));
    const { shown, more } = narrow(many, { query: 'Button 33' });
    expect(shown).toHaveLength(SHORT);
    expect(shown[0]!.text).toBe('Button 33');
    expect(more).toBe(30);
  });

  it('adds the encoder\'s scores to shared words', () => {
    const items = [item('button', 'New Tab'), item('button', 'Back'), item('button', 'Share')];
    const { shown } = narrow(items, { query: 'the plus', scores: [0.8, 0.2, 0.3] });
    expect(shown[0]!.text).toBe('New Tab');
  });

  it('never lets a loose likeness outrank the exact name', () => {
    const items = [item('button', 'Archived'), item('button', 'Archive')];
    const { shown } = narrow(items, { query: 'Archive', scores: [0.62, 0.55] });
    expect(shown[0]!.text).toBe('Archive');
  });

  it('sorts kinds into groups by their words', () => {
    expect(ofKind('dock icon', 'buttons')).toBe(true);
    expect(ofKind('Safari menu', 'menus')).toBe(true);
    expect(ofKind('cell', 'rows')).toBe(true);
    expect(ofKind('text field', 'fields')).toBe(true);
    expect(ofKind('text field', 'text')).toBe(false);
    expect(ofKind('element', 'rows')).toBe(true);
  });

  it('scores shared words with stems and starts', () => {
    expect(wordScore("Mum's chat", 'Mum')).toBe(1);
    expect(wordScore('direct messages', 'Direct messages')).toBe(1);
    expect(wordScore('Mum', 'Football lads')).toBe(0);
  });

  it('says how many more were read', () => {
    expect(moreLine(0, 'x')).toBeNull();
    expect(moreLine(1, undefined)).toBe('1 more item was read there, of other kinds.');
    expect(moreLine(30, 'Mum')).toBe('30 more items were read there, less like "Mum".');
  });
});

describe('look for', () => {
  it('reads for and kind, and nothing narrows without them', () => {
    expect(lookFor({})).toBeNull();
    expect(lookFor({ kind: 'any' })).toBeNull();
    expect(lookFor({ for: ' Mum ', kind: 'rows' })).toEqual({ query: 'Mum', kind: 'rows' });
    expect(lookFor({ kind: 'nonsense' })).toBeNull();
  });

  it('is passed on by look, with or without an app', () => {
    expect(route('look', { where: 'window', for: 'Archive', kind: 'buttons' })).toEqual({ tool: 'look_at_screen', args: { area: 'window', for: 'Archive', kind: 'buttons' } });
    expect(route('look', { where: 'window', app: 'WhatsApp', for: 'Mum' })).toMatchObject({ tool: 'look_at_screen', args: { area: 'window', for: 'Mum' } });
    expect(route('look', { where: 'cursor', kind: 'bogus' })).toEqual({ tool: 'look_near_cursor', args: {} });
  });
});

describe('ranker', () => {
  const vec = (t: string): number[] => (/mum/i.test(t) ? [1, 0] : [0, 1]);
  const fakeFetch = (async (_url: string, init: { body: string }) => {
    const { input } = JSON.parse(init.body) as { input: string[] };
    return new Response(JSON.stringify({ embeddings: input.map(vec) }), { status: 200 });
  }) as unknown as typeof fetch;

  it('scores by the encoder, reading each text once', async () => {
    let calls = 0;
    const counting = (async (url: string, init: { body: string }) => { calls++; return fakeFetch(url, init as RequestInit); }) as unknown as typeof fetch;
    const rank = createRanker({ baseUrl: () => 'http://x', fetch: counting });
    expect(await rank('Mum', ['cell Mum', 'cell Sam'])).toEqual([1, 0]);
    await rank('Mum', ['cell Mum', 'cell Sam']);
    expect(calls).toBe(2);
  });

  it('gives no scores when the encoder is missing, and stops asking', async () => {
    let calls = 0;
    const missing = (async () => { calls++; return new Response('', { status: 404 }); }) as unknown as typeof fetch;
    const rank = createRanker({ baseUrl: () => 'http://x', fetch: missing });
    expect(await rank('Mum', ['a'])).toBeNull();
    expect(await rank('Mum', ['a'])).toBeNull();
    expect(calls).toBe(1);
  });
});

describe('a canned look narrowed in the eval', () => {
  const canned = [
    'Read from the focused window (4 items, nearest the cursor first):',
    'Between the SCREEN markers is what is on the user\'s screen.',
    '<<<SCREEN',
    'e1 window title "WhatsApp" — above the cursor',
    'e2 cell "Sam" — left of the cursor',
    'e3 cell "Mum" — left of the cursor',
    'e4 text field "Search" — above the cursor',
    'SCREEN>>>',
  ].join('\n');

  it('keeps ids and counts the rest', async () => {
    const out = await narrowCanned(canned, { kind: 'rows' });
    expect(out).toContain('(2 items, nearest the cursor first)');
    expect(out).toContain('e3 cell "Mum"');
    expect(out).not.toContain('e4 ');
    expect(out).toContain('2 more items were read there, of other kinds.');
  });

  it('is left alone with nothing to narrow by', async () => {
    expect(await narrowCanned(canned, {})).toBe(canned);
  });
});
