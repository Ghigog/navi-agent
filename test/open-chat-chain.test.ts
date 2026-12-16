import { describe, expect, it } from 'vitest';
import { openChatChain, pickItem, type SeenItem } from '../src/agent/apps.js';
import type { ToolResult } from '../src/agent/tools.js';

/** A fake window: each look lists the screens in order (the last one from then on), with fresh ids. */
function fakeWindow(screens: string[][]) {
  const table = new Map<string, SeenItem>();
  let looks = 0;
  const clicks: string[] = [];
  return {
    clicks,
    get looks() { return looks; },
    deps: {
      look: async (): Promise<ToolResult> => {
        const labels = screens[Math.min(looks, screens.length - 1)]!;
        looks++;
        const lines = labels.map((label) => {
          const id = `e${table.size + 1}`;
          table.set(id, { id, label });
          return `${id} ${label} — left of the cursor`;
        });
        return { content: ['Read from the focused window:', '<<<SCREEN', ...lines, 'SCREEN>>>'].join('\n') };
      },
      click: async (id: string): Promise<ToolResult> => { clicks.push(table.get(id)!.label); return { content: 'Clicked.' }; },
      item: (id: string) => table.get(id) ?? null,
      wait: async () => {},
    },
  };
}

const LIST = [
  'window title "WhatsApp"',
  'text "message, Dad: did you call Mum?, 12:01 pm, Received from Dad"',
  'button "Paul Growcoot — Your message, However, there\'s another part"',
  'button "❤️ My Love Nicole — Your message, acept, 3:39 pm"',
  'button "Mum — message, call me when you can, 9:14 am, Received from Mum"',
  'button "Archived"',
  'text field "Search"',
];
const OPEN_MUM = [...LIST, 'button "Mum"', 'button "Start video call with Mum"', 'text field "Compose message"'];

describe('pickItem on real WhatsApp rows', () => {
  const items = LIST.map((label, i) => ({ id: `e${i + 1}`, label }));
  it('takes the row that starts with the name over a message that mentions it', () => {
    expect(pickItem(items, 'Mum')).toEqual({ id: 'e5' });
    expect(pickItem(items, 'paul growcoot')).toEqual({ id: 'e3' });
  });
  it('reads past an emoji and a direction mark', () => {
    expect(pickItem(items, 'My Love Nicole')).toEqual({ id: 'e4' });
    expect(pickItem([{ id: 'e1', label: 'button "‎Mum — hi"' }], 'Mum')).toEqual({ id: 'e1' });
  });
});

describe('the open-chat chain', () => {
  it('finds, clicks and checks: the chat is open once something new names it', async () => {
    const w = fakeWindow([LIST, OPEN_MUM]);
    const out = await openChatChain(w.deps, 'WhatsApp', 'Mum');
    expect(w.clicks).toEqual(['button "Mum — message, call me when you can, 9:14 am, Received from Mum"']);
    expect(out.isError).toBeUndefined();
    expect(out.settled).toBe(true);
    expect(out.content).toContain('shows the chat "Mum" now');
  });

  it('clicks nothing when the chat is already open', async () => {
    const w = fakeWindow([OPEN_MUM]);
    const out = await openChatChain(w.deps, 'WhatsApp', 'Mum');
    expect(w.clicks).toEqual([]);
    expect(out.content).toContain('already shows the chat "Mum"');
  });

  it('tries once more when the click changed nothing, then misses honestly', async () => {
    const w = fakeWindow([LIST]);
    const out = await openChatChain(w.deps, 'WhatsApp', 'Mum');
    expect(w.clicks).toHaveLength(2);
    expect(out.isError).toBe(true);
    expect(out.content).toContain('did not open');
  });

  it('takes the second try when the first did not land', async () => {
    const w = fakeWindow([LIST, LIST, LIST, OPEN_MUM]);
    const out = await openChatChain(w.deps, 'WhatsApp', 'Mum');
    expect(w.clicks).toHaveLength(2);
    expect(out.settled).toBe(true);
  });

  it('waits for a window still drawing, and misses when the name never shows', async () => {
    const w = fakeWindow([['window title "WhatsApp"'], LIST, OPEN_MUM]);
    expect((await openChatChain(w.deps, 'WhatsApp', 'Mum')).settled).toBe(true);
    const none = fakeWindow([LIST]);
    const out = await openChatChain(none.deps, 'WhatsApp', 'Grandma');
    expect(none.clicks).toEqual([]);
    expect(out.isError).toBe(true);
    expect(out.content).toContain('Nothing in WhatsApp\'s window showed "Grandma"');
  });

  it('clicks nothing when two rows start with the name', async () => {
    const w = fakeWindow([[...LIST, 'button "Mum — another"']]);
    const out = await openChatChain(w.deps, 'WhatsApp', 'Mum');
    expect(w.clicks).toEqual([]);
    expect(out.content).toContain('More than one item');
  });
});

describe('the open-chat chain on Slack and Messages (real screen, 16 Dec 2026)', () => {
  const SLACK = [
    'element "Mael Costa de Aguiar (DM) - ioetec - Slack"',
    'window title "Mael Costa de Aguiar (DM) - ioetec - Slack"',
    'button "Chat with Slackbot AI"',
    'checkbox "DMs"',
    'element "Nicole Alvarez"',
  ];

  it('takes a window title that names the chat as already open, and never clicks the title', async () => {
    const w = fakeWindow([SLACK]);
    const out = await openChatChain(w.deps, 'Slack', 'Mael Costa de Aguiar');
    expect(w.clicks).toEqual([]);
    expect(out.settled).toBe(true);
    expect(out.content).toContain('already shows the chat');
  });

  it('stops at a dialog in front, clicking nothing', async () => {
    const w = fakeWindow([['button "Continue"']]);
    const look = w.deps.look;
    w.deps.look = async () => { const r = await look(); return { content: `Messages has a dialog open in front, waiting for an answer.\n${r.content}` }; };
    const out = await openChatChain(w.deps, 'Messages', 'Continue');
    expect(w.clicks).toEqual([]);
    expect(out.isError).toBe(true);
    expect(out.content).toContain('waiting for an answer');
  });

  it('says the click did not go through, not that nothing showed the name', async () => {
    const w = fakeWindow([LIST]);
    w.deps.click = async () => ({ content: 'Nothing was done: they took the mouse back while you were moving it.', isError: true });
    const out = await openChatChain(w.deps, 'WhatsApp', 'Mum');
    expect(out.isError).toBe(true);
    expect(out.content).toContain('clicking it did not go through: Nothing was done: they took the mouse back');
  });
});

describe('the open-chat chain when the row is out of view or another chat opens', () => {
  it('types the name into the app\'s search field when no row shows it, then opens the result', async () => {
    const BEFORE = ['window title "Slack"', 'text field "Search query"', 'element "Daniela Pino"'];
    const RESULTS = [...BEFORE, 'element "Mael Costa de Aguiar"'];
    const OPEN = ['window title "Mael Costa de Aguiar (DM) - ioetec - Slack"', 'text field "Message Mael Costa de Aguiar"'];
    const w = fakeWindow([BEFORE, RESULTS, OPEN]);
    const typed: string[] = [];
    const out = await openChatChain({ ...w.deps, type: async (_id, text) => { typed.push(text); return { content: 'Typed.' }; } }, 'Slack', 'Mael Costa de Aguiar');
    expect(typed).toEqual(['Mael Costa de Aguiar']);
    expect(w.clicks).toEqual(['element "Mael Costa de Aguiar"']);
    expect(out.settled).toBe(true);
  });

  it('says so when another chat came up instead, and clicks nothing more', async () => {
    const BEFORE = ['window title "Mael (DM) - Slack"', 'text "Nicole Alvarez"'];
    const AFTER = ['window title "Marcelo Gallegos (DM) - Slack"', 'text "Nicole Alvarez"'];
    const w = fakeWindow([BEFORE, AFTER]);
    const out = await openChatChain(w.deps, 'Slack', 'Nicole Alvarez');
    expect(w.clicks).toHaveLength(1);
    expect(out.isError).toBe(true);
    expect(out.content).toContain('changed to window title "Marcelo Gallegos (DM) - Slack", not the chat "Nicole Alvarez"');
  });
});

describe('a group chat with the name in it is not their chat', () => {
  it('says another chat came up when the new title is a group with them', async () => {
    const BEFORE = ['window title "Marcelo Gallegos (DM) - ioetec - Slack"', 'element "Nicole Alvarez Active"'];
    const AFTER = ['window title "Frank, Nicole Alvarez (DM) - ioetec - Slack"', 'element "Nicole Alvarez Active"'];
    const w = fakeWindow([BEFORE, AFTER]);
    const out = await openChatChain(w.deps, 'Slack', 'Nicole Alvarez');
    expect(out.isError).toBe(true);
    expect(out.content).toContain('changed to window title "Frank, Nicole Alvarez (DM) - ioetec - Slack"');
  });
});

describe('Slack\'s top search (16 Dec 2026 read)', () => {
  it('picks the 1:1 row from the results; a group with them starts with another name', () => {
    const items = [
      { id: 'e1', label: 'text "Search for: Nicole Alvarez"' },
      { id: 'e2', label: 'text "Nicole Alvarez, Direct Message"' },
      { id: 'e3', label: 'text "Claudia, Nicole Alvarez"' },
    ];
    expect(pickItem(items, 'Nicole Alvarez')).toEqual({ id: 'e2' });
  });

  it('opens the search with its button when there is no search field, types into its box, then picks the row', async () => {
    const BEFORE = ['window title "Marcelo Gallegos (DM) - ioetec - Slack"', 'button "Search"'];
    const BOX = [...BEFORE, 'element "Query"'];
    const RESULTS = [...BEFORE, 'element "Query — Nicole Alvarez"', 'text "Search for: Nicole Alvarez"', 'text "Nicole Alvarez, Direct Message"', 'text "Claudia, Nicole Alvarez"'];
    const OPEN = ['window title "Nicole Alvarez (DM) - ioetec - Slack"', 'text field "Message Nicole Alvarez"'];
    const w = fakeWindow([BEFORE, BOX, RESULTS, OPEN]);
    const typed: string[] = [];
    const out = await openChatChain({ ...w.deps, type: async (_id, text) => { typed.push(text); return { content: 'Typed.' }; } }, 'Slack', 'Nicole Alvarez');
    expect(w.clicks).toEqual(['button "Search"', 'text "Nicole Alvarez, Direct Message"']);
    expect(typed).toEqual(['Nicole Alvarez']);
    expect(out.settled).toBe(true);
  });
});

describe('Slack trial 7 (16 Dec 2026, real screen)', () => {
  const typer = (typed: string[]) => async (_id: string, text: string): Promise<ToolResult> => { typed.push(text); return { content: 'Typed.' }; };
  const DM = ['window title "Marcelo Gallegos (DM) - ioetec - Slack"', 'button "Search"'];

  it('types the name before picking: the recent list that opens first is not an answer', async () => {
    const RECENT = [...DM, 'element "Query"', 'text "Alejandro Espinel, Daniela Pino Frank, Nicole Alvarez Marcelo Gallegos, Direct Message"'];
    const RESULTS = [...DM, 'element "Query — Nicole Alvarez"', 'text "Search for: Nicole Alvarez"', 'text "Nicole Alvarez, Direct Message"', 'text "Frank, Nicole Alvarez"'];
    const OPEN = ['window title "Nicole Alvarez (DM) - ioetec - Slack"'];
    const w = fakeWindow([DM, RECENT, RESULTS, OPEN]);
    const typed: string[] = [];
    const out = await openChatChain({ ...w.deps, type: typer(typed) }, 'Slack', 'Nicole Alvarez');
    expect(typed).toEqual(['Nicole Alvarez']);
    expect(w.clicks).toEqual(['button "Search"', 'text "Nicole Alvarez, Direct Message"']);
    expect(out.settled).toBe(true);
  });

  it('never takes "Search for: …" for the chat', async () => {
    const BOX = [...DM, 'element "Query"'];
    const RESULTS = [...DM, 'element "Query — Nobody Atall"', 'text "Search for: Nobody Atall Search for: Nobody Atall in:Adri Gonzalez, in channel"'];
    const w = fakeWindow([DM, BOX, RESULTS]);
    const out = await openChatChain({ ...w.deps, type: typer([]) }, 'Slack', 'Nobody Atall');
    expect(w.clicks).toEqual(['button "Search"']);
    expect(out.isError).toBe(true);
  });

  it('a group chat\'s "Conversation details for …, Daniela Pino" is not her chat when the title names the group', async () => {
    const BEFORE = ['window title "Alejandro Espinel, Daniela Pino (DM) - ioetec - Slack"', 'button "Conversation details for Alejandro Espinel, Daniela Pino"'];
    const w = fakeWindow([BEFORE]);
    const out = await openChatChain(w.deps, 'Slack', 'Daniela Pino');
    expect(w.clicks).toEqual([]);
    expect(out.settled).toBeUndefined();
    expect(out.isError).toBe(true);
  });
});

describe('Slack trial 8 (16 Dec 2026, real screen)', () => {
  it('a text that says the name several times is a list read as one, never a row', () => {
    const items = [{ id: 'e1', label: 'text "Nicole Alvarez Active Nicole Alvarez Claudia, Nicole Alvarez Frank, Nicole Alvarez"' }];
    expect(pickItem(items, 'Nicole Alvarez')).toBeNull();
    const withRow = [...items, { id: 'e2', label: 'text "Nicole Alvarez, Direct Message"' }];
    expect(pickItem(withRow, 'Nicole Alvarez')).toEqual({ id: 'e2' });
  });

  it('looks for the search when the look ranked by the name left it out', async () => {
    const CHAT = ['window title "Alejandro Espinel, Daniela Pino (DM) - ioetec - Slack"', 'text "hello"'];
    const SEARCHLOOK = [...CHAT, 'button "Search"'];
    const BOX = [...CHAT, 'element "Query"'];
    const RESULTS = [...CHAT, 'element "Query — Mael Costa de Aguiar"', 'text "Mael Costa de Aguiar, Direct Message"'];
    const OPEN = ['window title "Mael Costa de Aguiar (DM) - ioetec - Slack"'];
    const w = fakeWindow([CHAT, SEARCHLOOK, BOX, RESULTS, OPEN]);
    const typed: string[] = [];
    const out = await openChatChain({ ...w.deps, type: async (_id, t) => { typed.push(t); return { content: 'Typed.' }; } }, 'Slack', 'Mael Costa de Aguiar');
    expect(w.clicks).toEqual(['button "Search"', 'text "Mael Costa de Aguiar, Direct Message"']);
    expect(typed).toEqual(['Mael Costa de Aguiar']);
    expect(out.settled).toBe(true);
  });
});
