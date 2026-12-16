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
  'button "❤️ My Love Nora — Your message, acept, 3:39 pm"',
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
    expect(pickItem(items, 'My Love Nora')).toEqual({ id: 'e4' });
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

  it('two rows start with the name: with middle Courage she points at each, asks, and clicks nothing', async () => {
    const w = fakeWindow([[...LIST, 'button "Mum — another"']]);
    const pointed: string[] = [];
    const choices: unknown[] = [];
    const out = await openChatChain({ ...w.deps, point: async (id) => { pointed.push(id); } }, 'WhatsApp', 'Mum', { onChoice: (c) => choices.push(c) });
    expect(w.clicks).toEqual([]);
    expect(pointed).toHaveLength(2);
    expect(out.isError).toBeUndefined();
    expect(out.content).toBe('Two rows in WhatsApp show "Mum": e8 "Mum — another", e5 "Mum — message, call me when you can, 9:14 am, Received from Mum". None was pressed.');
    expect(choices).toEqual([{ app: 'WhatsApp', words: 'Mum', options: ['mum — another', 'mum — message, call me when you can, 9:14 am, received from mum'], best: 'mum — another', silence: 'guess' }]);
  });

  describe('the choice card', () => {
    const TWO = [...LIST, 'button "Mum — another"'];
    it('asks which, shows the row text, and presses and keeps the tapped one', async () => {
      const w = fakeWindow([TWO, OPEN_MUM]);
      const asked: Array<{ q: string; o: readonly string[] }> = [];
      const kept: Array<string | null> = [];
      const out = await openChatChain({ ...w.deps, remember: (_a, _w, t) => kept.push(t), choose: async (q, o) => { asked.push({ q, o }); return 1; } }, 'WhatsApp', 'Mum');
      expect(asked).toEqual([{ q: 'Which Mum?', o: ['Mum — another', 'Mum — message, call me when you can, 9:14 am, Received from Mum'] }]);
      expect(w.clicks).toEqual(['button "Mum — message, call me when you can, 9:14 am, Received from Mum"']);
      expect(out.settled).toBe(true);
      expect(kept).toEqual(['mum — message, call me when you can, 9:14 am, received from mum']);
    });
    it('offers the rows with least else in them first, one of each, at most four', async () => {
      const w = fakeWindow([[...LIST, 'button "Mum, Dad, Paul, Nora, Ana"', 'button "Mum, Dad"', 'button "Mum — another"', 'button "Mum — another"', 'button "Mum, Ana"']]);
      let offered: readonly string[] = [];
      await openChatChain({ ...w.deps, choose: async (_q, o) => { offered = o; return 'none'; } }, 'WhatsApp', 'Mum');
      expect(offered).toEqual(['Mum, Dad', 'Mum, Ana', 'Mum — another', 'Mum, Dad, Paul, Nora, Ana']);
    });
    it('a row and the same row with its state are one: no card', async () => {
      const w = fakeWindow([['window title "Marco Gil (DM) - acme - Slack"', 'text "Alex Ruiz (active)"', 'text "Alex Ruiz"'], ['window title "Alex Ruiz (DM) - acme - Slack"']]);
      let asked = 0;
      const out = await openChatChain({ ...w.deps, choose: async () => { asked++; return 0; } }, 'Slack', 'Alex');
      expect(asked).toBe(0);
      expect(w.clicks).toEqual(['text "Alex Ruiz"']);
      expect(out.content).toContain('Alex Ruiz');
    });
    it('the 1:1 over groups that start with the same person: no card (trial 16)', async () => {
      const w = fakeWindow([['window title "Marco Gil (DM) - acme - Slack"', 'text "Alex Ruiz, Ivo Dias, Ana Lu"', 'text "Alex Ruiz (active)"', 'text "Alex Ruiz"', 'text "Alex Ruiz, Ivo Dias"']]);
      let asked = 0;
      await openChatChain({ ...w.deps, choose: async () => { asked++; return 0; } }, 'Slack', 'Alex');
      expect(asked).toBe(0);
      expect(w.clicks[0]).toBe('text "Alex Ruiz"');
    });
    it('the name alone in several rows is no 1:1 to take (trial 18)', async () => {
      const w = fakeWindow([['window title "Marco Gil (DM) - acme - Slack"', 'text "Alex Ruiz, Ivo Dias"', 'text "Alex Ruiz"', 'text "Alex Ruiz, Ana Lu"', 'text "Alex Ruiz"']]);
      let asked = 0;
      await openChatChain({ ...w.deps, choose: async () => { asked++; return 'none'; } }, 'Slack', 'Alex');
      expect(asked).toBe(1);
      expect(w.clicks).toEqual([]);
    });
    it('a title with the whole name the words begin is the chat open (trial 19)', async () => {
      const w = fakeWindow([['window title "Marco Gil (DM) - acme - Slack"', 'text "Alex Ruiz, Direct Message"'], ['window title "Alex Ruiz (DM) - acme - Slack"']]);
      const out = await openChatChain(w.deps, 'Slack', 'Alex');
      expect(out.settled).toBe(true);
      const g = fakeWindow([['window title "Marco Gil (DM) - acme - Slack"', 'text "Alex Ruiz, Direct Message"'], ['window title "Alex Ruiz, Ivo Dias - acme - Slack"']]);
      expect((await openChatChain(g.deps, 'Slack', 'Alex')).settled).toBeUndefined();
    });
    it('none of these presses nothing and is no failure', async () => {
      const w = fakeWindow([TWO]);
      const out = await openChatChain({ ...w.deps, choose: async () => 'none' }, 'WhatsApp', 'Mum');
      expect(w.clicks).toEqual([]);
      expect(out.isError).toBeUndefined();
      expect(out.content).toBe('Two rows in WhatsApp show "Mum". They were asked which, and said none of these, so none was pressed.');
    });
    it('no tap at middle Courage: her guess stands', async () => {
      const w = fakeWindow([TWO, OPEN_MUM]);
      await openChatChain({ ...w.deps, choose: async () => null }, 'WhatsApp', 'Mum');
      expect(w.clicks).toEqual(['button "Mum — another"']);
    });
    it('no tap at low Courage: nothing pressed, a miss', async () => {
      const w = fakeWindow([TWO]);
      const out = await openChatChain({ ...w.deps, courage: () => 'low', choose: async () => null }, 'WhatsApp', 'Mum');
      expect(w.clicks).toEqual([]);
      expect(out.isError).toBe(true);
    });
    it('high Courage skips the card', async () => {
      const w = fakeWindow([TWO, OPEN_MUM]);
      let asked = 0;
      await openChatChain({ ...w.deps, courage: () => 'high', choose: async () => { asked++; return 0; } }, 'WhatsApp', 'Mum');
      expect(asked).toBe(0);
      expect(w.clicks).toEqual(['button "Mum — another"']);
    });
  });

  it('with low Courage no answer means leave it', async () => {
    const w = fakeWindow([[...LIST, 'button "Mum — another"']]);
    const choices: Array<{ silence: string }> = [];
    await openChatChain({ ...w.deps, courage: () => 'low' }, 'WhatsApp', 'Mum', { onChoice: (c) => choices.push(c) });
    expect(choices[0]!.silence).toBe('leave');
  });

  it('with high Courage she takes her best guess, and the check judges it', async () => {
    const w = fakeWindow([[...LIST, 'button "Mum — another"'], OPEN_MUM]);
    const out = await openChatChain({ ...w.deps, courage: () => 'high' }, 'WhatsApp', 'Mum');
    expect(w.clicks).toEqual(['button "Mum — another"']);
    expect(out.settled).toBe(true);
  });

  it('their answer, or what worked before, settles it and is kept', async () => {
    const kept: Array<string | null> = [];
    const w = fakeWindow([[...LIST, 'button "Mum — another"'], OPEN_MUM]);
    const out = await openChatChain({ ...w.deps, remember: (_a, _w, t) => kept.push(t) }, 'WhatsApp', 'Mum', { prefer: 'Mum — message, call me when you can, 9:14 am, Received from Mum' });
    expect(w.clicks).toEqual(['button "Mum — message, call me when you can, 9:14 am, Received from Mum"']);
    expect(out.settled).toBe(true);
    expect(kept).toEqual(['mum — message, call me when you can, 9:14 am, received from mum']);
    const again = fakeWindow([[...LIST, 'button "Mum — another"'], OPEN_MUM]);
    await openChatChain({ ...again.deps, remembered: () => 'mum — another' }, 'WhatsApp', 'Mum');
    expect(again.clicks).toEqual(['button "Mum — another"']);
  });
});

describe('the open-chat chain on Slack and Messages (real screen, 16 Dec 2026)', () => {
  const SLACK = [
    'element "Milo Costa de Abreu (DM) - acme - Slack"',
    'window title "Milo Costa de Abreu (DM) - acme - Slack"',
    'button "Chat with Slackbot AI"',
    'checkbox "DMs"',
    'element "Nora Alves"',
  ];

  it('takes a window title that names the chat as already open, and never clicks the title', async () => {
    const w = fakeWindow([SLACK]);
    const out = await openChatChain(w.deps, 'Slack', 'Milo Costa de Abreu');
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
    const BEFORE = ['window title "Slack"', 'text field "Search query"', 'element "Dana Pine"'];
    const RESULTS = [...BEFORE, 'element "Milo Costa de Abreu"'];
    const OPEN = ['window title "Milo Costa de Abreu (DM) - acme - Slack"', 'text field "Message Milo Costa de Abreu"'];
    const w = fakeWindow([BEFORE, RESULTS, OPEN]);
    const typed: string[] = [];
    const out = await openChatChain({ ...w.deps, type: async (_id, text, submit) => { typed.push(`${text}${submit ? '⏎' : ''}`); return { content: 'Typed.' }; } }, 'Slack', 'Milo Costa de Abreu');
    expect(typed).toEqual(['Milo Costa de Abreu']);
    expect(w.clicks).toEqual(['element "Milo Costa de Abreu"']);
    expect(out.settled).toBe(true);
  });

  it('says so when another chat came up instead, and clicks nothing more', async () => {
    const BEFORE = ['window title "Milo (DM) - Slack"', 'text "Nora Alves"'];
    const AFTER = ['window title "Marco Gil (DM) - Slack"', 'text "Nora Alves"'];
    const w = fakeWindow([BEFORE, AFTER]);
    const out = await openChatChain(w.deps, 'Slack', 'Nora Alves');
    expect(w.clicks).toHaveLength(1);
    expect(out.isError).toBe(true);
    expect(out.content).toContain('changed to window title "Marco Gil (DM) - Slack", not the chat "Nora Alves"');
  });
});

describe('a group chat with the name in it is not their chat', () => {
  it('says another chat came up when the new title is a group with them', async () => {
    const BEFORE = ['window title "Marco Gil (DM) - acme - Slack"', 'element "Nora Alves Active"'];
    const AFTER = ['window title "Fred, Nora Alves (DM) - acme - Slack"', 'element "Nora Alves Active"'];
    const w = fakeWindow([BEFORE, AFTER]);
    const out = await openChatChain(w.deps, 'Slack', 'Nora Alves');
    expect(out.isError).toBe(true);
    expect(out.content).toContain('changed to window title "Fred, Nora Alves (DM) - acme - Slack"');
  });
});

describe('Slack\'s top search (16 Dec 2026 read)', () => {
  it('picks the 1:1 row from the results; a group with them starts with another name', () => {
    const items = [
      { id: 'e1', label: 'text "Search for: Nora Alves"' },
      { id: 'e2', label: 'text "Nora Alves, Direct Message"' },
      { id: 'e3', label: 'text "Clara, Nora Alves"' },
    ];
    expect(pickItem(items, 'Nora Alves')).toEqual({ id: 'e2' });
  });

  it('opens the search with its button when there is no search field, types into its box, then picks the row', async () => {
    const BEFORE = ['window title "Marco Gil (DM) - acme - Slack"', 'button "Search"'];
    const BOX = [...BEFORE, 'element "Query"'];
    const RESULTS = [...BEFORE, 'element "Query — Nora Alves"', 'text "Search for: Nora Alves"', 'text "Nora Alves, Direct Message"', 'text "Clara, Nora Alves"'];
    const OPEN = ['window title "Nora Alves (DM) - acme - Slack"', 'text field "Message Nora Alves"'];
    const w = fakeWindow([BEFORE, BOX, RESULTS, OPEN]);
    const typed: string[] = [];
    const out = await openChatChain({ ...w.deps, type: async (_id, text) => { typed.push(text); return { content: 'Typed.' }; } }, 'Slack', 'Nora Alves');
    expect(w.clicks).toEqual(['button "Search"', 'text "Nora Alves, Direct Message"']);
    expect(typed).toEqual(['Nora Alves']);
    expect(out.settled).toBe(true);
  });

  it('a search button that did not open is tried once more (trial 14: "what was there changed")', async () => {
    const BEFORE = ['window title "Marco Gil (DM) - acme - Slack"', 'button "Search"'];
    const BOX = [...BEFORE, 'element "Query"'];
    const RESULTS = [...BEFORE, 'element "Query — Dana Pine"', 'text "Dana Pine, Direct Message"'];
    const OPEN = ['window title "Dana Pine (DM) - acme - Slack"'];
    const w = fakeWindow([BEFORE, BEFORE, BOX, RESULTS, OPEN]);
    let tries = 0;
    const click = async (id: string): Promise<ToolResult> => {
      if (w.deps.item(id)?.label === 'button "Search"' && tries++ === 0) return { content: 'Nothing was done: what was there changed before you clicked.', isError: true };
      return w.deps.click(id);
    };
    const out = await openChatChain({ ...w.deps, click, type: async () => ({ content: 'Typed.' }) }, 'Slack', 'Dana Pine');
    expect(tries).toBe(2);
    expect(w.clicks).toEqual(['button "Search"', 'text "Dana Pine, Direct Message"']);
    expect(out.settled).toBe(true);
  });
});

describe('keyboard first (Nico, 16 Dec 2026)', () => {
  const LIST_SLACK = ['window title "Marco Gil (DM) - acme - Slack"', 'text "Dana Pine, Alex Espin"'];
  const JUMPED = [...LIST_SLACK, 'text field "Jump to — Dana Pine"', 'text "Dana Pine, Alex Espin"', 'text "Dana Pine"'];
  const OPEN = ['window title "Dana Pine (DM) - acme - Slack"'];
  const keyed = (keys: string[], focus: string[] = []) => ({
    shortcut: async (c: string) => { keys.push(c); return { content: 'Pressed.' }; },
    typeFocused: async () => ({ content: 'Typed.' }),
    jump: async () => ({ content: 'Pressed Go > Jump to… in the menu.' }),
    focused: async () => focus.shift() ?? null,
  });

  it('uses the app\'s jump command before any click, even with the name in view', async () => {
    const w = fakeWindow([LIST_SLACK, JUMPED, OPEN]);
    const keys: string[] = [];
    const out = await openChatChain({ ...w.deps, ...keyed(keys, ['Jump to', 'Dana Pine, Alex Espin', 'Dana Pine']) }, 'Slack', 'Dana Pine');
    expect(keys).toEqual(['down', 'down', 'return']);
    expect(w.clicks).toEqual([]);
    expect(out.settled).toBe(true);
  });

  it('the mouse when focus does not move with the arrows', async () => {
    const w = fakeWindow([LIST_SLACK, JUMPED, OPEN]);
    const keys: string[] = [];
    const out = await openChatChain({ ...w.deps, ...keyed(keys, ['Jump to', 'Jump to']) }, 'Slack', 'Dana Pine');
    expect(keys).toEqual(['down']);
    expect(w.clicks).toEqual(['text "Dana Pine"']);
    expect(out.settled).toBe(true);
  });

  it('an app with no jump command goes on as before', async () => {
    const w = fakeWindow([[...LIST_SLACK, 'text "Dana Pine"'], OPEN]);
    const keys: string[] = [];
    await openChatChain({ ...w.deps, ...keyed(keys), jump: async () => null }, 'Slack', 'Dana Pine');
    expect(w.clicks).toEqual(['text "Dana Pine"']);
    expect(keys).toEqual([]);
  });

  it('no jump when the chat is open already', async () => {
    const w = fakeWindow([OPEN]);
    let jumps = 0;
    await openChatChain({ ...w.deps, ...keyed([]), jump: async () => { jumps++; return { content: 'Pressed.' }; } }, 'Slack', 'Dana Pine');
    expect(jumps).toBe(0);
  });
});

describe('the jump-to key (Nico, 16 Dec 2026)', () => {
  const BEFORE = ['window title "Marco Gil (DM) - acme - Slack"', 'button "Search"'];
  const JUMP = [...BEFORE, 'text "Dana Pine, Alex Espin"', 'text "Dana Pine"'];
  const OPEN = ['window title "Dana Pine (DM) - acme - Slack"'];
  const failing = (w: ReturnType<typeof fakeWindow>) => async (id: string): Promise<ToolResult> =>
    w.deps.item(id)?.label === 'button "Search"' ? { content: 'Nothing was done: what was there changed before you clicked.', isError: true } : w.deps.click(id);

  it('when the search button will not open, presses cmd+k, types the name there, and opens the row', async () => {
    const w = fakeWindow([BEFORE, BEFORE, BEFORE, JUMP, OPEN]);
    const keys: string[] = [];
    const typed: string[] = [];
    const out = await openChatChain({
      ...w.deps, click: failing(w), type: async () => ({ content: 'Typed.' }),
      shortcut: async (c) => { keys.push(c); return { content: 'Pressed.' }; },
      typeFocused: async (t) => { typed.push(t); return { content: 'Typed.' }; },
    }, 'Slack', 'Dana Pine');
    expect(keys).toEqual(['cmd+k']);
    expect(typed).toEqual(['Dana Pine']);
    expect(w.clicks).toEqual(['text "Dana Pine"']);
    expect(out.settled).toBe(true);
  });

  it('no key where there was no search button to begin with', async () => {
    const w = fakeWindow([['window title "Marco Gil (DM) - acme - Slack"']]);
    const keys: string[] = [];
    await openChatChain({ ...w.deps, type: async () => ({ content: 'Typed.' }), shortcut: async (c) => { keys.push(c); return { content: 'Pressed.' }; }, typeFocused: async () => ({ content: 'Typed.' }) }, 'Slack', 'Dana Pine');
    expect(keys).toEqual([]);
  });
});

describe('Slack trial 7 (16 Dec 2026, real screen)', () => {
  const typer = (typed: string[]) => async (_id: string, text: string): Promise<ToolResult> => { typed.push(text); return { content: 'Typed.' }; };
  const DM = ['window title "Marco Gil (DM) - acme - Slack"', 'button "Search"'];

  it('types the name before picking: the recent list that opens first is not an answer', async () => {
    const RECENT = [...DM, 'element "Query"', 'text "Alex Espin, Dana Pine Fred, Nora Alves Marco Gil, Direct Message"'];
    const RESULTS = [...DM, 'element "Query — Nora Alves"', 'text "Search for: Nora Alves"', 'text "Nora Alves, Direct Message"', 'text "Fred, Nora Alves"'];
    const OPEN = ['window title "Nora Alves (DM) - acme - Slack"'];
    const w = fakeWindow([DM, RECENT, RESULTS, OPEN]);
    const typed: string[] = [];
    const out = await openChatChain({ ...w.deps, type: typer(typed) }, 'Slack', 'Nora Alves');
    expect(typed).toEqual(['Nora Alves']);
    expect(w.clicks).toEqual(['button "Search"', 'text "Nora Alves, Direct Message"']);
    expect(out.settled).toBe(true);
  });

  it('never takes "Search for: …" for the chat', async () => {
    const BOX = [...DM, 'element "Query"'];
    const RESULTS = [...DM, 'element "Query — Nobody Atall"', 'text "Search for: Nobody Atall Search for: Nobody Atall in:Adam Gray, in channel"'];
    const w = fakeWindow([DM, BOX, RESULTS]);
    const out = await openChatChain({ ...w.deps, type: typer([]) }, 'Slack', 'Nobody Atall');
    expect(w.clicks).toEqual(['button "Search"']);
    expect(out.isError).toBe(true);
  });

  it('a group chat\'s "Conversation details for …, Dana Pine" is not her chat when the title names the group', async () => {
    const BEFORE = ['window title "Alex Espin, Dana Pine (DM) - acme - Slack"', 'button "Conversation details for Alex Espin, Dana Pine"'];
    const w = fakeWindow([BEFORE]);
    const out = await openChatChain(w.deps, 'Slack', 'Dana Pine');
    expect(w.clicks).toEqual([]);
    expect(out.settled).toBeUndefined();
    expect(out.isError).toBe(true);
  });
});

describe('Slack trial 8 (16 Dec 2026, real screen)', () => {
  it('never picks text read off the picture: its box may span several rows', () => {
    const block = { id: 'e1', label: 'text "Nora Alves Active Nora Alves Clara, Nora Alves Fred, Nora Alves"', ocr: true };
    expect(pickItem([block], 'Nora Alves')).toBeNull();
  });

  it('where the title will tell, tries the row with least else in it first (her 1:1 over a group)', () => {
    const rows = [
      { id: 'e1', label: 'text "Nora Alves Active Nora Alves"' },
      { id: 'e2', label: 'text "Nora Alves, Pablo Pons, Sam Silva, Uri Mendez"' },
    ];
    expect(pickItem(rows, 'Nora Alves', { shortest: 'clear' })).toEqual({ id: 'e1' });
    const twoPeople = [{ id: 'e1', label: 'text "Alex Perry, Direct Message"' }, { id: 'e2', label: 'text "Alex Espinoza, Direct Message"' }];
    expect(pickItem(twoPeople, 'Alex', { shortest: 'clear' })).toEqual({ several: ['e1', 'e2'] });
    expect(pickItem(twoPeople, 'Alex', { shortest: 'any' })).toEqual({ id: 'e1' });
    expect(pickItem(rows, 'Nora Alves')).toEqual({ several: ['e1', 'e2'] });
  });

  it('looks for the search when the look ranked by the name left it out', async () => {
    const CHAT = ['window title "Alex Espin, Dana Pine (DM) - acme - Slack"', 'text "hello"'];
    const SEARCHLOOK = [...CHAT, 'button "Search"'];
    const BOX = [...CHAT, 'element "Query"'];
    const RESULTS = [...CHAT, 'element "Query — Milo Costa de Abreu"', 'text "Milo Costa de Abreu, Direct Message"'];
    const OPEN = ['window title "Milo Costa de Abreu (DM) - acme - Slack"'];
    const w = fakeWindow([CHAT, SEARCHLOOK, BOX, RESULTS, OPEN]);
    const typed: string[] = [];
    const out = await openChatChain({ ...w.deps, type: async (_id, t) => { typed.push(t); return { content: 'Typed.' }; } }, 'Slack', 'Milo Costa de Abreu');
    expect(w.clicks).toEqual(['button "Search"', 'text "Milo Costa de Abreu, Direct Message"']);
    expect(typed).toEqual(['Milo Costa de Abreu']);
    expect(out.settled).toBe(true);
  });
});
