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

describe('bubble timeout', () => {
  beforeEach(() => {
    wins.length = 0;
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  const setup = (onCollapse?: () => void) => {
    const bubble = createBubbleWindow(onCollapse ? { onCollapse } : {});
    const anchor = fakeAnchor(500, 300);
    bubble.show(anchor, { text: 'hi' });
    return { bubble, anchor, win: wins[0] };
  };

  it('places the bubble on the fairy at full size', () => {
    const { win } = setup();
    expect(win.setBounds).toHaveBeenLastCalledWith(chatBounds(fakeAnchor(500, 300).bounds, BUBBLE_SIZE, WORK));
    expect(win.showInactive).toHaveBeenCalledOnce();
  });

  it('hides outright when its time is up, leaving no marker behind', () => {
    const onCollapse = vi.fn();
    const { anchor, win } = setup(onCollapse);
    vi.advanceTimersByTime(BUBBLE_VISIBLE_MS);
    expect(win.hide).toHaveBeenCalledOnce();
    expect(onCollapse).toHaveBeenCalledOnce();
    expect(win.webContents.send).not.toHaveBeenCalledWith('bubble:collapse');
    const calls = win.setBounds.mock.calls.length;
    anchor.moveTo(100, 100);
    expect(win.setBounds.mock.calls.length).toBe(calls);
    expect(anchor.listenerCount('move')).toBe(0);
  });

  it('does not report a timeout after an explicit dismiss', () => {
    const onCollapse = vi.fn();
    const { bubble } = setup(onCollapse);
    bubble.dismiss();
    vi.advanceTimersByTime(BUBBLE_VISIBLE_MS * 2);
    expect(onCollapse).not.toHaveBeenCalled();
  });

  it('a new bubble restarts the clock', () => {
    const onCollapse = vi.fn();
    const { bubble, anchor, win } = setup(onCollapse);
    vi.advanceTimersByTime(BUBBLE_VISIBLE_MS - 10);
    bubble.show(anchor, { text: 'again' });
    vi.advanceTimersByTime(20);
    expect(win.hide).not.toHaveBeenCalled();
    vi.advanceTimersByTime(BUBBLE_VISIBLE_MS);
    expect(onCollapse).toHaveBeenCalledOnce();
  });
});
