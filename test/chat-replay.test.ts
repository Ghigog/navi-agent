/**
 * The open-chat chain on recorded screens (16 December 2026): Slack's windows as the helper read
 * them on the Mac (names changed), played back through the real look, so the chain is tried on
 * what the screen really holds rather than on tidy made-up lists. A click or typing moves to the
 * screen that followed it on the Mac.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { openChatChain } from '../src/agent/apps.js';
import { createScreenTools, type ScreenPort } from '../src/agent/screen.js';
import { replayReader, type RecordedScreen } from '../src/agent/screen-recording.js';
import type { ToolResult } from '../src/agent/tools.js';

const fixture = (name: string): RecordedScreen[] =>
  (JSON.parse(readFileSync(new URL(`./fixtures/screens/${name}.json`, import.meta.url), 'utf8')) as { screens: RecordedScreen[] }).screens;

/** Plays `screens`: `onClick(label)` and `onType(text)` say which screen comes next. */
function replay(screens: RecordedScreen[], onClick: (label: string) => number | null, onType: (text: string, submit: boolean) => number | null) {
  const reader = replayReader(screens);
  const screen: ScreenPort = {
    access: () => 'granted',
    displayAt: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
    pixelSize: () => ({ width: 1440, height: 900 }),
    capture: async () => ({ png: Buffer.alloc(0), width: 1440, height: 900 }) as never,
  };
  const tools = createScreenTools({ screen, reader, cursor: () => ({ x: 700, y: 450 }), point: async () => {} });
  tools.freeze({ x: 700, y: 450 });
  const look = tools.tools.find((t) => t.schema.name === 'look_at_screen')!;
  const clicks: string[] = [];
  const typed: string[] = [];
  const deps = {
    look: (args: Record<string, unknown>) => look.run(args),
    click: async (id: string): Promise<ToolResult> => {
      const it = tools.item(id);
      if (!it.ok) return { content: it.reason, isError: true };
      clicks.push(it.label);
      const next = onClick(it.label);
      if (next !== null) reader.show(next);
      return { content: 'Pressed.' };
    },
    type: async (_id: string, text: string, submit?: boolean): Promise<ToolResult> => {
      typed.push(`${text}${submit ? '⏎' : ''}`);
      const next = onType(text, submit === true);
      if (next !== null) reader.show(next);
      return { content: 'Typed.' };
    },
    item: (id: string) => {
      const it = tools.item(id);
      return it.ok ? { id, label: it.label, secure: it.secure, ocr: it.source === 'ocr', y: it.rect.y, bottom: it.rect.y + it.rect.height } : null;
    },
    wait: async () => {},
    log: (line: string) => { if (process.env.REPLAY_LOG) console.log(line); },
  };
  return { deps, clicks, typed };
}

describe('Slack, recorded: the DM view\'s filter', () => {
  const screens = fixture('slack-dm-filter');
  // Her 1:1 row opens her chat; any other row opens a group with her in it.
  const onClick = (label: string): number | null =>
    label.startsWith('button "Search') ? null : label === 'text "Nora Alves Active Nora Alves"' ? 2 : 3;

  it('types her name, looks, sees her own row first (not a group, not the picture\'s text), presses Return, and the title says her chat opened', async () => {
    const r = replay(screens, onClick, (_t, submit) => (submit ? 2 : 1));
    const out = await openChatChain(r.deps, 'Slack', 'Nora Alves');
    expect(r.typed).toEqual(['Nora Alves', 'Nora Alves⏎']);
    expect(r.clicks).toEqual([]);
    expect(out.isError).toBeUndefined();
    expect(out.content).toContain('window title "Nora Alves (DM) - acme - Slack"');
  });

  it('says so when Return opened a group instead, and presses nothing more', async () => {
    const r = replay(screens, onClick, (_t, submit) => (submit ? 3 : 1));
    const out = await openChatChain(r.deps, 'Slack', 'Nora Alves');
    expect(r.clicks).toEqual([]);
    expect(out.isError).toBe(true);
    expect(out.content).toContain('Return was pressed on text "Nora Alves Active Nora Alves", but Slack\'s window changed to');
  });

  it('presses her row when Return did nothing', async () => {
    const r = replay(screens, onClick, () => 1);
    const out = await openChatChain(r.deps, 'Slack', 'Nora Alves');
    expect(r.clicks).toEqual(['text "Nora Alves Active Nora Alves"']);
    expect(out.isError).toBeUndefined();
  });

  it('misses honestly when nobody by that name is there', async () => {
    const r = replay(screens, onClick, () => 0);
    const out = await openChatChain(r.deps, 'Slack', 'Nobody Atall');
    expect(r.clicks.filter((l) => !l.startsWith('button "Search'))).toEqual([]);
    expect(out.isError).toBe(true);
  });
});

describe('Slack, recorded: the top search, from a group chat', () => {
  const screens = fixture('slack-top-search');
  const onClick = (label: string): number | null =>
    label.startsWith('button "Search') ? 1 : label === 'text "Nora Alves, Direct Message"' ? 3 : null;

  it('opens the search (its button still says the last query), types, and presses "…, Direct Message"', async () => {
    const r = replay(screens, onClick, () => 2);
    const out = await openChatChain(r.deps, 'Slack', 'Nora Alves');
    expect(r.clicks).toEqual(['button "Search: Nobody Atall in:Adam Gray, Milo Costa"', 'text "Nora Alves, Direct Message"']);
    expect(r.typed).toEqual(['Nora Alves']);
    expect(out.isError).toBeUndefined();
  });
});

describe('Slack, recorded: the DMs list with only a group with her (trial 11)', () => {
  const screens = fixture('slack-dm-list');
  const onClick = (label: string): number | null =>
    label === 'text "Dana Pine Away Dana Pine"' ? 3 : label.includes('Alex Espin, Dana Pine') ? 2 : null;

  it('never presses the group with her in it; searches in the filter that still holds an old query, and presses her row', async () => {
    // Return does nothing in this recording, so her row is pressed after it.
    const r = replay(screens, onClick, () => 1);
    const out = await openChatChain(r.deps, 'Slack', 'Dana Pine');
    expect(r.clicks).toEqual(['text "Dana Pine Away Dana Pine"']);
    expect(r.clicks.some((l) => l.includes('Alex Espin'))).toBe(false);
    expect(r.typed[0]).toBe('Dana Pine');
    expect(out.isError).toBeUndefined();
    expect(out.content).toContain('Dana Pine (DM) - acme - Slack');
  });
});
