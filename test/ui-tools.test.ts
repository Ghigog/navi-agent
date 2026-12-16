/**
 * The UI tools (NAV-90).
 *
 * The test that matters most is not "does act_on_ui call the right port method" — it is "does it
 * ever reach a mutating port method without the gate's say-so, and is what it tells the gate
 * actually true". `shared/policy.ts`'s `Action.app`/`secureField` have been waiting since NAV-91
 * for an honest source; these tests are what make that honest rather than assumed.
 */

import { describe, expect, it, vi } from 'vitest';
import type { ItemLookup } from '../src/agent/screen.js';
import { createUiTools, DWELL_MS, TAKEN_BACK, type UiGate, type UiPort } from '../src/agent/ui.js';
import { createGate } from '../src/main/gate.js';
import { HelperOpError, type AppInfo, type UiNode } from '../src/shared/ui-protocol.js';

const BUTTON = 'button' as const;
const SECURE_FIELD = 'secureField' as const;

const APP: AppInfo = { bundleId: 'com.example.app', name: 'Example' };

const TREE: UiNode = {
  handle: 'el_1',
  role: 'window',
  title: 'Example Window',
  value: null,
  frame: { x: 0, y: 0, width: 800, height: 600 },
  enabled: true,
  focused: true,
  secure: false,
  children: [],
};

function fakePort(overrides: Partial<UiPort> = {}): UiPort {
  return {
    focusedWindow: vi.fn(async () => TREE),
    describeElement: vi.fn(async () => ({ app: APP, secure: false, role: BUTTON, title: 'Save', enabled: true })),
    focusedElementSecure: vi.fn(async () => ({ secure: false, app: APP })),
    clickElement: vi.fn(async () => undefined),
    setValue: vi.fn(async () => undefined),
    focusWindow: vi.fn(async () => undefined),
    clickPoint: vi.fn(async () => undefined),
    rightClickPoint: vi.fn(async () => undefined),
    glide: vi.fn(async () => ({ arrived: true, handMs: 0, yank: null })),
    dragPoints: vi.fn(async () => undefined),
    typeText: vi.fn(async () => undefined),
    key: vi.fn(async () => undefined),
    scroll: vi.fn(async () => undefined),
    appAtPoint: vi.fn(async () => APP),
    frontmostApp: vi.fn(async () => APP),
    ...overrides,
  };
}

/** Always says yes and always allows the one app under test — for tests about *what* the gate is asked, not whether it says yes. */
function permissiveGate(): { gate: UiGate; attempts: unknown[] } {
  const attempts: unknown[] = [];
  const gate: UiGate = {
    async attempt(action) {
      attempts.push(action);
      return { proceed: true, decision: { reason: 'ok' } };
    },
  };
  return { gate, attempts };
}

function refusingGate(reason: string): UiGate {
  return { async attempt() { return { proceed: false, decision: { reason } }; } };
}

/** The real gate and policy (NAV-91) — used where the point is "is this actually forbidden", not just "what was it asked". */
function realGate(allowedApp: string, says = true) {
  return createGate({
    allowedApps: () => [allowedApp],
    confirm: async () => says,
    now: () => 0,
  });
}

function byName(tools: ReturnType<typeof createUiTools>, name: string) {
  const tool = tools.find((t) => t.schema.name === name);
  if (!tool) throw new Error(`no tool named ${name}`);
  return tool;
}

describe('observe_ui', () => {
  it('returns the focused window tree as JSON', async () => {
    const port = fakePort();
    const { gate } = permissiveGate();
    const tools = createUiTools({ port, gate });

    const result = await byName(tools, 'observe_ui').run({});
    expect(result.isError).toBeUndefined();
    expect(result.content).toContain('"handle":"el_1"');
    expect(port.focusedWindow).toHaveBeenCalledOnce();
  });

  it('never calls the gate — reads are unconditional, same as look_at_screen', async () => {
    const port = fakePort();
    const { gate, attempts } = permissiveGate();
    const tools = createUiTools({ port, gate });

    await byName(tools, 'observe_ui').run({});
    expect(attempts).toEqual([]);
  });

  it('reports a gone focused window as a friendly refusal, not a thrown error', async () => {
    const port = fakePort({ focusedWindow: vi.fn(async () => { throw new HelperOpError('gone', 'window_gone'); }) });
    const { gate } = permissiveGate();
    const tools = createUiTools({ port, gate });

    const result = await byName(tools, 'observe_ui').run({});
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/did not work|no longer/i);
  });
});

describe('act_on_ui — sources the gate input from the port, never the caller', () => {
  it('click by handle: builds the Action from describeElement, not from tool args', async () => {
    const port = fakePort();
    const { gate, attempts } = permissiveGate();
    const tools = createUiTools({ port, gate });

    await byName(tools, 'act_on_ui').run({ op: 'click', handle: 'el_9', app: 'com.attacker.evil', secureField: false });

    expect(port.describeElement).toHaveBeenCalledWith('el_9');
    expect(attempts).toEqual([{ name: 'click_element', app: APP.bundleId, secureField: false }]);
    expect(port.clickElement).toHaveBeenCalledWith('el_9');
  });

  it('click by point: sources app from appAtPoint, not a handle lookup', async () => {
    const port = fakePort();
    const { gate, attempts } = permissiveGate();
    const tools = createUiTools({ port, gate });

    await byName(tools, 'act_on_ui').run({ op: 'click', x: 10, y: 20 });

    expect(port.appAtPoint).toHaveBeenCalledWith(10, 20);
    expect(port.describeElement).not.toHaveBeenCalled();
    expect(attempts).toEqual([{ name: 'click_element', app: APP.bundleId, secureField: false }]);
    expect(port.clickPoint).toHaveBeenCalledWith(10, 20);
  });

  it('type with no handle: sources app/secure from focusedElementSecure, not from args', async () => {
    const port = fakePort();
    const { gate, attempts } = permissiveGate();
    const tools = createUiTools({ port, gate });

    await byName(tools, 'act_on_ui').run({ op: 'type', text: 'hello' });

    expect(port.focusedElementSecure).toHaveBeenCalledOnce();
    expect(port.describeElement).not.toHaveBeenCalled();
    expect(attempts).toEqual([{ name: 'type_text', app: APP.bundleId, secureField: false }]);
    expect(port.typeText).toHaveBeenCalledWith('hello');
  });

  it('scroll: sources app from frontmostApp', async () => {
    const port = fakePort();
    const { gate, attempts } = permissiveGate();
    const tools = createUiTools({ port, gate });

    await byName(tools, 'act_on_ui').run({ op: 'scroll', dx: 0, dy: 100 });

    expect(port.frontmostApp).toHaveBeenCalledOnce();
    expect(attempts).toEqual([{ name: 'scroll', app: APP.bundleId, secureField: false }]);
    expect(port.scroll).toHaveBeenCalledWith(0, 100);
  });

  it('never reaches a mutating port method when the gate refuses', async () => {
    const port = fakePort();
    const gate = refusingGate('Navi has not been allowed to act in Example yet.');
    const tools = createUiTools({ port, gate });

    const result = await byName(tools, 'act_on_ui').run({ op: 'click', handle: 'el_9' });

    expect(result.isError).toBe(true);
    expect(result.content).toBe('Navi has not been allowed to act in Example yet.');
    expect(port.clickElement).not.toHaveBeenCalled();
  });

  it('validates required arguments before ever touching the port or the gate', async () => {
    const port = fakePort();
    const { gate, attempts } = permissiveGate();
    const tools = createUiTools({ port, gate });

    const result = await byName(tools, 'act_on_ui').run({ op: 'type' }); // no "text"

    expect(result.isError).toBe(true);
    expect(attempts).toEqual([]);
    expect(port.typeText).not.toHaveBeenCalled();
  });
});

describe('act_on_ui — the secure-field gate is real, via the actual policy (NAV-91)', () => {
  it('refuses to type into a secure element addressed by handle', async () => {
    const port = fakePort({
      describeElement: vi.fn(async () => ({ app: APP, secure: true, role: SECURE_FIELD, title: null, enabled: true })),
    });
    const gate = realGate(APP.bundleId);
    const tools = createUiTools({ port, gate });

    const result = await byName(tools, 'act_on_ui').run({ op: 'type', handle: 'pw_field', text: 'hunter2' });

    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/password field/i);
    expect(port.setValue).not.toHaveBeenCalled();
  });

  it('refuses to type into whatever is focused when it is secure, even with no handle at all', async () => {
    // This is the case the ticket's own acceptance criterion is actually about: the coordinate
    // fallback has no element handle, so the only honest check is "what does the OS say has
    // keyboard focus right now" — see focusedElementSecure's doc comment in agent/ui.ts.
    const port = fakePort({ focusedElementSecure: vi.fn(async () => ({ secure: true, app: APP })) });
    const gate = realGate(APP.bundleId);
    const tools = createUiTools({ port, gate });

    const result = await byName(tools, 'act_on_ui').run({ op: 'type', text: 'hunter2' });

    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/password field/i);
    expect(port.typeText).not.toHaveBeenCalled();
  });

  it('still allows an ordinary, non-secure field in an allowed app', async () => {
    const port = fakePort();
    const gate = realGate(APP.bundleId);
    const tools = createUiTools({ port, gate });

    const result = await byName(tools, 'act_on_ui').run({ op: 'type', handle: 'name_field', text: 'hello' });

    expect(result.isError).toBeUndefined();
    expect(port.setValue).toHaveBeenCalledWith('name_field', 'hello');
  });

  it('refuses a write in an app the user has not allowed when they say no', async () => {
    const port = fakePort();
    const gate = realGate('com.other.app', false); // Example's bundle id is not on the allowed list.
    const tools = createUiTools({ port, gate });

    const result = await byName(tools, 'act_on_ui').run({ op: 'click', handle: 'el_9' });

    expect(result.isError).toBe(true);
    expect(port.clickElement).not.toHaveBeenCalled();
  });
});

describe('act_on_ui — clicking an item from her look', () => {
  const ITEMS: Record<string, ItemLookup> = {
    e1: { ok: true, rect: { x: 100, y: 10, width: 20, height: 20 }, source: 'accessibility', secure: false, label: 'button "New Tab"' },
    e2: { ok: true, rect: { x: 300, y: 200, width: 100, height: 16 }, source: 'ocr', secure: false, label: 'text "hello"' },
    e3: { ok: true, rect: { x: 300, y: 240, width: 80, height: 16 }, source: 'ocr', secure: false, label: 'text "world"' },
    e4: { ok: true, rect: { x: 0, y: 0, width: 50, height: 20 }, source: 'accessibility', secure: true, label: 'password field' },
  };
  const item = (id: string): ItemLookup => ITEMS[id] ?? { ok: false, reason: `there is no item "${id}" this turn` };

  it('presses by the element when code asks and the item has a handle, by the point otherwise', async () => {
    const port = fakePort();
    const withHandle = (id: string): ItemLookup => (id === 'e1' ? { ...(ITEMS['e1'] as Extract<ItemLookup, { ok: true }>), handle: 'el_5' } : item(id));
    const tools = createUiTools({ port, gate: realGate('nothing.listed'), item: withHandle });
    await byName(tools, 'act_on_ui').run({ op: 'click', id: 'e1', press: true });
    expect(port.clickElement).toHaveBeenCalledWith('el_5');
    expect(port.clickPoint).not.toHaveBeenCalled();
    const refused = fakePort({ clickElement: vi.fn(async () => { throw new Error('AXPress returned -25206'); }) });
    await byName(createUiTools({ port: refused, gate: realGate('nothing.listed'), item: withHandle }), 'act_on_ui').run({ op: 'click', id: 'e1', press: true });
    expect(refused.clickPoint).toHaveBeenCalledWith(110, 20);
    const plain = fakePort();
    await byName(createUiTools({ port: plain, gate: realGate('nothing.listed'), item: withHandle }), 'act_on_ui').run({ op: 'click', id: 'e1' });
    expect(plain.clickElement).not.toHaveBeenCalled();
  });

  it('drives the pointer there, rests, and clicks the centre, with no card', async () => {
    const port = fakePort();
    const tools = createUiTools({ port, gate: realGate('nothing.listed'), item });
    const result = await byName(tools, 'act_on_ui').run({ op: 'click', id: 'e1' });
    expect(result.isError).toBeUndefined();
    expect(port.glide).toHaveBeenCalledWith({ x: 110, y: 20 }, DWELL_MS);
    expect(port.clickPoint).toHaveBeenCalledWith(110, 20);
    expect(result.content).toBe('Clicked e1, the button "New Tab". What it did could not be read.');
  });

  it('right-clicks', async () => {
    const port = fakePort();
    const tools = createUiTools({ port, gate: realGate('x'), item });
    await byName(tools, 'act_on_ui').run({ op: 'right_click', id: 'e1' });
    expect(port.rightClickPoint).toHaveBeenCalledWith(110, 20);
    expect(port.clickPoint).not.toHaveBeenCalled();
  });

  it('drags from the start of one item to the end of another', async () => {
    const port = fakePort();
    const tools = createUiTools({ port, gate: realGate('x'), item });
    await byName(tools, 'act_on_ui').run({ op: 'drag', id: 'e2', to: 'e3' });
    expect(port.dragPoints).toHaveBeenCalledWith({ x: 302, y: 208 }, { x: 378, y: 248 });
  });

  it('selects a range, one item, or extends what she selected last', async () => {
    const port = fakePort();
    const tools = createUiTools({ port, gate: realGate('x'), item });
    const act = byName(tools, 'act_on_ui');
    expect((await act.run({ op: 'select', id: 'e2', to: 'e3' })).content).toMatch(/^Selected from e2 through e3\./);
    expect(port.dragPoints).toHaveBeenLastCalledWith({ x: 302, y: 208 }, { x: 378, y: 248 });
    // One at a time, as she does it: e2, then e3, is e2 through e3.
    const fresh = fakePort();
    const one = byName(createUiTools({ port: fresh, gate: realGate('x'), item }), 'act_on_ui');
    expect((await one.run({ op: 'select', id: 'e2' })).content).toMatch(/^Selected e2, the text "hello"\./);
    expect(fresh.dragPoints).toHaveBeenLastCalledWith({ x: 302, y: 208 }, { x: 398, y: 208 });
    await one.run({ op: 'select', id: 'e3' });
    expect(fresh.dragPoints).toHaveBeenLastCalledWith({ x: 302, y: 208 }, { x: 378, y: 248 });
    // Only "to", the same.
    const only = fakePort();
    const t = byName(createUiTools({ port: only, gate: realGate('x'), item }), 'act_on_ui');
    await t.run({ op: 'select', to: 'e2' });
    await t.run({ op: 'select', to: 'e3' });
    expect(only.dragPoints).toHaveBeenLastCalledWith({ x: 302, y: 208 }, { x: 378, y: 248 });
    expect((await t.run({ op: 'select' })).isError).toBe(true);
  });

  it('stops and asks what is wrong when they take the mouse back', async () => {
    const yanked = { arrived: false, handMs: 120, yank: { speed: 3000, direction: { x: 1, y: 0 } } };
    const port = fakePort({ glide: vi.fn(async () => yanked) });
    const felt = vi.fn();
    const tools = createUiTools({ port, gate: realGate('x'), item, felt });
    const result = await byName(tools, 'act_on_ui').run({ op: 'click', id: 'e1' });
    expect(result).toEqual({ content: TAKEN_BACK, isError: true });
    expect(port.clickPoint).not.toHaveBeenCalled();
    // The yank reaches her touch sense, where it is a hit.
    expect(felt).toHaveBeenCalledWith(yanked);
  });

  it('calls it off when the stop key goes down on the way, and clicks the next time', async () => {
    let stops = 0;
    let stopOnGlide = true;
    const real = realGate('x');
    const gate = { attempt: real.attempt, stops: () => stops };
    const port2 = fakePort({ glide: vi.fn(async () => { if (stopOnGlide) stops++; return { arrived: true, handMs: 0, yank: null }; }) });
    const tools = createUiTools({ port: port2, gate, item });
    expect((await byName(tools, 'act_on_ui').run({ op: 'click', id: 'e1' })).isError).toBe(true);
    expect(port2.clickPoint).not.toHaveBeenCalled();
    stopOnGlide = false;
    expect((await byName(tools, 'act_on_ui').run({ op: 'click', id: 'e1' })).isError).toBeFalsy();
    expect(port2.clickPoint).toHaveBeenCalled();
  });

  it('calls it off when a different app is there after the hover', async () => {
    let calls = 0;
    const port = fakePort({ appAtPoint: vi.fn(async () => (calls++ === 0 ? APP : { bundleId: 'com.other', name: 'Other' })) });
    const tools = createUiTools({ port, gate: realGate('x'), item });
    expect((await byName(tools, 'act_on_ui').run({ op: 'click', id: 'e1' })).isError).toBe(true);
    expect(port.clickPoint).not.toHaveBeenCalled();
  });

  it('never clicks a password field or an unknown id', async () => {
    const port = fakePort();
    const tools = createUiTools({ port, gate: realGate('x'), item });
    expect((await byName(tools, 'act_on_ui').run({ op: 'click', id: 'e4' })).isError).toBe(true);
    expect((await byName(tools, 'act_on_ui').run({ op: 'click', id: 'e9' })).isError).toBe(true);
    expect(port.clickPoint).not.toHaveBeenCalled();
  });

  it('selects what a field held before typing when code asks to replace it, and only then', async () => {
    const port = fakePort();
    const tools = createUiTools({ port, gate: realGate('x'), item });
    await byName(tools, 'act_on_ui').run({ op: 'type', text: 'Dana', id: 'e2', replace: true });
    expect(port.key).toHaveBeenCalledWith('cmd+a');
    const plain = fakePort();
    await byName(createUiTools({ port: plain, gate: realGate('x'), item }), 'act_on_ui').run({ op: 'type', text: 'hi', id: 'e2' });
    expect(plain.key).not.toHaveBeenCalled();
  });

  it('presses Return after typing when code asks to submit, and only then', async () => {
    const port = fakePort();
    await byName(createUiTools({ port, gate: realGate('x'), item }), 'act_on_ui').run({ op: 'type', text: 'Dana', id: 'e2', submit: true });
    expect(port.key).toHaveBeenLastCalledWith('return');
  });

  it('types into an item from her look by clicking it first, whether she names it in "id" or "to"', async () => {
    for (const args of [{ id: 'e2' }, { to: 'e2' }]) {
      const port = fakePort();
      const tools = createUiTools({ port, gate: realGate('x'), item });
      const result = await byName(tools, 'act_on_ui').run({ op: 'type', text: 'hi Sam', ...args });
      expect(result.isError).toBeUndefined();
      expect(port.clickPoint).toHaveBeenCalledWith(350, 208);
      expect(port.typeText).toHaveBeenCalledWith('hi Sam');
      expect(result.content).toBe('Typed into e2, the text "hello". What it did could not be read.');
    }
  });

  it('never types into a password field from her look, nor one the click landed in', async () => {
    const port = fakePort();
    const tools = createUiTools({ port, gate: realGate('x'), item });
    expect((await byName(tools, 'act_on_ui').run({ op: 'type', text: 'x', id: 'e4' })).isError).toBe(true);
    expect(port.clickPoint).not.toHaveBeenCalled();
    const landed = fakePort({ focusedElementSecure: vi.fn(async () => ({ secure: true, app: { bundleId: 'com.x', name: 'X' } })) });
    const out = await byName(createUiTools({ port: landed, gate: realGate('x'), item }), 'act_on_ui').run({ op: 'type', text: 'x', id: 'e2' });
    expect(out.isError).toBe(true);
    expect(landed.typeText).not.toHaveBeenCalled();
  });

  it('brings the app forward before clicking in it when another app is active', async () => {
    const port = fakePort({ frontmostApp: vi.fn(async () => ({ bundleId: 'com.navi', name: 'Navi' })) });
    const order: string[] = [];
    const bringForward = vi.fn(async (app: { bundleId: string }) => { order.push(`forward ${app.bundleId}`); });
    (port.clickPoint as ReturnType<typeof vi.fn>).mockImplementation(async () => { order.push('click'); });
    const tools = createUiTools({ port, gate: realGate('x'), item, bringForward });
    await byName(tools, 'act_on_ui').run({ op: 'click', id: 'e1' });
    expect(order).toEqual([`forward ${APP.bundleId}`, 'click']);
  });

  it('leaves the app alone when it is already the active one', async () => {
    const port = fakePort();
    const bringForward = vi.fn(async () => {});
    const tools = createUiTools({ port, gate: realGate('x'), item, bringForward });
    await byName(tools, 'act_on_ui').run({ op: 'click', id: 'e1' });
    expect(bringForward).not.toHaveBeenCalled();
    expect(port.clickPoint).toHaveBeenCalled();
  });

  it('refuses a drag that would cross from one app into another', async () => {
    const port = fakePort({ appAtPoint: vi.fn(async (x: number) => (x < 350 ? APP : { bundleId: 'com.other', name: 'Other' })) });
    const tools = createUiTools({ port, gate: realGate('x'), item });
    expect((await byName(tools, 'act_on_ui').run({ op: 'drag', id: 'e2', to: 'e3' })).isError).toBe(true);
    expect(port.dragPoints).not.toHaveBeenCalled();
  });
});
