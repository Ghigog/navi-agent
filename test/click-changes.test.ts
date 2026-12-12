/**
 * A click says what it changed (11 December 2026): the screen is read before and after, and the
 * result lists what appeared, with ids she can act on next, and what went.
 */
import { describe, expect, it } from 'vitest';

import { createGate } from '../src/main/gate.js';
import { createScreenTools, NOTHING_CHANGED, type ScreenPort, type ScreenReader } from '../src/agent/screen.js';
import { createUiTools, UNREAD_AFTER, type UiPort } from '../src/agent/ui.js';
import type { UiNode } from '../src/shared/ui-protocol.js';

const APP = { bundleId: 'com.apple.Notes', name: 'Notes' };
const DOCK = { bundleId: 'com.apple.dock', name: 'Dock' };

const node = (role: UiNode['role'], title: string, x: number, y: number): UiNode => ({
  handle: `el_${title}`, role, title, value: null, frame: { x, y, width: 60, height: 20 }, enabled: true, focused: false, secure: false, children: [],
});
const windowOf = (title: string, children: UiNode[]): UiNode => ({ ...node('window', title, 0, 0), frame: { x: 0, y: 0, width: 800, height: 600 }, children });

function stand(app: { bundleId: string; name: string } | null = APP) {
  const state = {
    window: windowOf('Shopping', [node('button', 'New Note', 10, 10)]),
    dock: [{ title: 'Bin', frame: { x: 700, y: 860, width: 40, height: 40 } }] as Array<{ title: string; frame: { x: number; y: number; width: number; height: number }; kind?: 'menu item' }>,
  };
  const screen: ScreenPort = {
    access: () => 'denied',
    displayAt: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
    pixelSize: () => ({ width: 2880, height: 1800 }),
    capture: async () => { throw new Error('no capture'); },
  };
  const reader: ScreenReader = {
    elementAt: async () => ({ element: null, neighbours: [] }),
    ocr: async () => ({ lines: [], withheld: 0 }),
    frontmostApp: async () => app,
    focusedWindow: async () => state.window,
    dockItems: async () => state.dock,
    menuBarItems: async () => [],
  };
  const screenTools = createScreenTools({ screen, reader, cursor: () => ({ x: 100, y: 100 }), point: async () => {} });
  screenTools.freeze({ x: 100, y: 100 });
  const onClick: { then: () => void } = { then: () => {} };
  const port = {
    glide: async () => ({ arrived: true, handMs: 0, yank: null }),
    clickPoint: async () => { onClick.then(); },
    rightClickPoint: async () => { onClick.then(); },
    appAtPoint: async () => DOCK,
  } as unknown as UiPort;
  const [, act] = createUiTools({
    port,
    gate: createGate({ allowedApps: () => [], confirm: async () => true, now: () => 0 }),
    item: (id) => screenTools.item(id),
    watch: screenTools,
    settle: async () => {},
  });
  const look = (area: string) => screenTools.tools.find((t) => t.schema.name === 'look_at_screen')!.run({ area });
  return { state, screenTools, act: act!, look, onClick };
}

describe('a click says what it changed', () => {
  it('lists a menu that opened, with ids that the next click takes', async () => {
    const s = stand();
    await s.look('dock');
    s.onClick.then = () => { s.state.dock = [...s.state.dock, { title: 'Empty Bin', kind: 'menu item', frame: { x: 700, y: 800, width: 120, height: 22 } }]; };

    const result = await s.act.run({ op: 'right_click', id: 'e1' });

    expect(result.isError).toBeUndefined();
    expect(result.content).toContain('Right-clicked e1, the dock icon "Bin". After it, on screen:');
    expect(result.content).toContain('e2 Dock menu item "Empty Bin"');
    expect(s.screenTools.item('e2')).toMatchObject({ ok: true, label: 'Dock menu item "Empty Bin"' });
  });

  it('says what went and which window is in front now', async () => {
    const s = stand();
    await s.look('dock');
    s.onClick.then = () => { s.state.window = windowOf('Untitled', [node('textField', 'Body', 10, 40)]); };

    const result = await s.act.run({ op: 'click', id: 'e1' });

    expect(result.content).toContain('in front now: Notes, "Untitled"');
    expect(result.content).toContain('text field "Body"');
    expect(result.content).toContain('no longer there: button "New Note"');
  });

  it('says so when nothing readable changed', async () => {
    const s = stand();
    await s.look('dock');
    const result = await s.act.run({ op: 'click', id: 'e1' });
    expect(result.content).toBe(`Clicked e1, the dock icon "Bin". ${NOTHING_CHANGED}`);
  });

  it('says a dialog that appeared is waiting for an answer', async () => {
    const s = stand();
    await s.look('dock');
    s.onClick.then = () => {
      s.state.window = { ...windowOf('', [node('text', 'Are you sure you want to permanently erase the items in the Bin?', 10, 10), node('button', 'Cancel', 10, 40), node('button', 'Empty Bin', 80, 40)]), role: 'dialog' };
    };

    const result = await s.act.run({ op: 'click', id: 'e1' });

    expect(result.content).toMatch(/^Clicked e1, the dock icon "Bin"\. Notes has a dialog open in front, waiting for an answer\. After it, on screen:/);
    expect(result.content).toContain('button "Empty Bin"');
  });

  it('says a sheet over the window is waiting, even when nothing else changed', async () => {
    const s = stand();
    const sheet: UiNode = { ...node('sheet', '', 0, 0), children: [node('button', 'Save', 10, 40)] };
    s.state.window = windowOf('Shopping', [sheet]);
    await s.look('dock');

    const result = await s.act.run({ op: 'click', id: 'e1' });

    expect(result.content).toBe(`Clicked e1, the dock icon "Bin". ${NOTHING_CHANGED} Notes has a dialog open in front, waiting for an answer.`);
  });

  it('a look says so too', async () => {
    const s = stand();
    s.state.window = { ...windowOf('', [node('button', 'Cancel', 10, 40)]), role: 'dialog' };
    const result = await s.look('window');
    expect(result.content).toMatch(/^Notes has a dialog open in front, waiting for an answer\.\n/);
  });

  it('reads nothing with a denied app in front', async () => {
    const s = stand({ bundleId: 'com.1password.1password', name: '1Password' });
    await s.look('dock');
    const result = await s.act.run({ op: 'click', id: 'e1' });
    expect(result.content).toBe(`Clicked e1, the dock icon "Bin". ${UNREAD_AFTER}`);
  });
});
