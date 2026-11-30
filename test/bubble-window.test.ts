import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const wins: any[] = vi.hoisted(() => []);
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  class FakeWin extends EventEmitter {
    setBoundsCalls: unknown[] = [];
    setBounds = vi.fn((b: unknown) => void this.setBoundsCalls.push(b));
    hide = vi.fn();
    showInactive = vi.fn();
    setIgnoreMouseEvents = vi.fn();
    setAlwaysOnTop = vi.fn();
    setVisibleOnAllWorkspaces = vi.fn();
    loadFile = vi.fn();
    isDestroyed = () => false;
    webContents = { send: vi.fn() };
    constructor() {
      super();
      wins.push(this);
    }
  }
  return {
    BrowserWindow: FakeWin,
    app: { on: vi.fn() },
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
  };
});

import { chatBounds } from '../src/shared/geometry.js';
import {
  BUBBLE_SIZE,
  BUBBLE_VISIBLE_MS,
  createBubbleWindow,
  MARKER_SIZE,
  MARKER_VISIBLE_MS,
} from '../src/main/bubble-window.js';

const WORK = { x: 0, y: 0, width: 1440, height: 900 };

function fakeAnchor(x: number, y: number) {
  const a: any = new EventEmitter();
  a.bounds = { x, y, width: 200, height: 200 };
  a.getBounds = () => a.bounds;
  a.moveTo = (nx: number, ny: number) => {
    a.bounds = { ...a.bounds, x: nx, y: ny };
    a.emit('move');
  };
  return a;
}

describe('bubble marker', () => {
  beforeEach(() => {
    wins.length = 0;
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    const bubble = createBubbleWindow();
    const anchor = fakeAnchor(500, 300);
    bubble.show(anchor, { text: 'hi' });
    return { bubble, anchor, win: wins[0] };
  };

  it('rides on the fairy once collapsed', () => {
    const { anchor, win } = setup();
    vi.advanceTimersByTime(BUBBLE_VISIBLE_MS);
    anchor.moveTo(100, 100);
    expect(win.setBounds).toHaveBeenLastCalledWith(chatBounds(anchor.bounds, MARKER_SIZE, WORK));
  });

  it('stops following after the marker vanishes', () => {
    const { anchor, win } = setup();
    vi.advanceTimersByTime(BUBBLE_VISIBLE_MS + MARKER_VISIBLE_MS);
    const calls = win.setBounds.mock.calls.length;
    anchor.moveTo(100, 100);
    expect(win.setBounds.mock.calls.length).toBe(calls);
    expect(anchor.listenerCount('move')).toBe(0);
  });

  it('stops following after dismiss', () => {
    const { bubble, anchor, win } = setup();
    vi.advanceTimersByTime(BUBBLE_VISIBLE_MS);
    bubble.dismiss();
    const calls = win.setBounds.mock.calls.length;
    anchor.moveTo(100, 100);
    expect(win.setBounds.mock.calls.length).toBe(calls);
    expect(anchor.listenerCount('move')).toBe(0);
  });

  it('keeps a new full-size bubble in place and attaches one listener', () => {
    const { bubble, anchor, win } = setup();
    vi.advanceTimersByTime(BUBBLE_VISIBLE_MS);
    bubble.show(anchor, { text: 'again' });
    expect(anchor.listenerCount('move')).toBe(0);
    const calls = win.setBounds.mock.calls.length;
    anchor.moveTo(100, 100);
    expect(win.setBounds.mock.calls.length).toBe(calls);
    expect(win.setBounds).toHaveBeenLastCalledWith(chatBounds(fakeAnchor(500, 300).bounds, BUBBLE_SIZE, WORK));
    vi.advanceTimersByTime(BUBBLE_VISIBLE_MS);
    expect(anchor.listenerCount('move')).toBe(1);
  });
});
