import { describe, expect, it } from 'vitest';
import { asSpeechGlass, coversHer, speechNearHer, bubblePlacement, chatAtCursor, chatBounds, CHAT_GAP, INTERACTIVE_RADIUS, PILL_INSET, SPEECH_GAP, speechPaneBounds, within } from '../src/shared/geometry.js';

// A 100px fairy window at (550, 350), so her body is centred on (600, 400).
const FAIRY = { x: 550, y: 350, width: 100, height: 100 };
const SIZE = { width: 380, height: 440 };
const SCREEN = { x: 0, y: 0, width: 1440, height: 900 };

describe('chatBounds', () => {
  it('centres the panel on her', () => {
    const bounds = chatBounds(FAIRY, SIZE, SCREEN);
    expect(bounds.x + bounds.width / 2).toBe(600);
  });

  it('measures from her body, not from her window', () => {
    // The window is 200px of mostly transparent aura. Measuring from its edge would leave the
    // panel floating ~75px clear of her with nothing in between.
    expect(chatBounds(FAIRY, SIZE, SCREEN).y).toBe(400 + INTERACTIVE_RADIUS + CHAT_GAP);
  });

  it('goes above her when there is no room below', () => {
    const low = { ...FAIRY, y: 750 };
    const bounds = chatBounds(low, SIZE, SCREEN);
    expect(bounds.y).toBe(800 - INTERACTIVE_RADIUS - CHAT_GAP - SIZE.height);
  });

  it('stays on screen when she is against an edge', () => {
    for (const fairy of [
      { ...FAIRY, x: -80, y: -60 },
      { ...FAIRY, x: 1380, y: 820 },
    ]) {
      const bounds = chatBounds(fairy, SIZE, SCREEN);
      expect(bounds.x).toBeGreaterThanOrEqual(SCREEN.x);
      expect(bounds.y).toBeGreaterThanOrEqual(SCREEN.y);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(SCREEN.x + SCREEN.width);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(SCREEN.y + SCREEN.height);
    }
  });

  it('respects a work area that does not start at the origin', () => {
    // A second display, or a menu bar and a dock. The panel belongs inside the usable area.
    const workArea = { x: 1440, y: 25, width: 1280, height: 780 };
    const bounds = chatBounds({ ...FAIRY, x: 2600, y: 600 }, SIZE, workArea);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(workArea.x + workArea.width);
    expect(bounds.y).toBeGreaterThanOrEqual(workArea.y);
  });

  it('keeps the top edge visible on a screen too short for it', () => {
    // Losing the bottom of the transcript is survivable. Losing the input box is not.
    const short = { x: 0, y: 0, width: 1440, height: 300 };
    expect(chatBounds(FAIRY, SIZE, short).y).toBe(0);
  });
});

describe('bubblePlacement', () => {
  it('says the window is below her, and where her body is along it', () => {
    const bounds = chatBounds(FAIRY, SIZE, SCREEN);
    expect(bubblePlacement(FAIRY, bounds)).toEqual({ side: 'below', tailX: 600 - bounds.x });
  });

  it('says above when there was no room below', () => {
    const low = { ...FAIRY, y: 700 };
    expect(bubblePlacement(low, chatBounds(low, SIZE, SCREEN)).side).toBe('above');
  });
});

describe('speechPaneBounds', () => {
  const WIN = { x: 300, y: 200, width: 400, height: 380 };
  const glass = { x: 40.4, y: 120.6, width: 220.3, height: 70.2, opacity: 1 };

  it('lays the glass exactly under the bubble, in screen pixels', () => {
    expect(speechPaneBounds(WIN, glass)).toEqual({ x: 340, y: 321, width: 221, height: 70 });
  });

  it('has nothing to sit under when the bubble is gone or invisible', () => {
    expect(speechPaneBounds(WIN, null)).toBeNull();
    expect(speechPaneBounds(WIN, { ...glass, opacity: 0 })).toBeNull();
    expect(speechPaneBounds(WIN, { ...glass, width: 0 })).toBeNull();
  });
});

describe('asSpeechGlass', () => {
  it('takes a well-formed report and nothing else', () => {
    const ok = { x: 1, y: 2, width: 3, height: 4, opacity: 0.5 };
    expect(asSpeechGlass(ok)).toEqual(ok);
    expect(asSpeechGlass(null)).toBeNull();
    expect(asSpeechGlass({ ...ok, opacity: '1' })).toBeNull();
    expect(asSpeechGlass({ ...ok, x: Number.NaN })).toBeNull();
  });
});

describe('chatAtCursor', () => {
  it('opens with the pill under the cursor, stacking up from it', () => {
    const at = chatAtCursor({ x: 700, y: 600 }, SIZE, SCREEN);
    expect(at).toEqual({ x: 700 - SIZE.width / 2, y: 600 - SIZE.height + PILL_INSET, side: 'below' });
  });

  it('stacks down from the pill when there is no room above the cursor', () => {
    const at = chatAtCursor({ x: 700, y: 100 }, SIZE, SCREEN);
    expect(at).toEqual({ x: 700 - SIZE.width / 2, y: 100 - PILL_INSET, side: 'above' });
  });

  it('stays on the screen at its corners', () => {
    expect(chatAtCursor({ x: 1430, y: 890 }, SIZE, SCREEN)).toMatchObject({ x: 1440 - SIZE.width, y: 900 - SIZE.height });
    expect(chatAtCursor({ x: 5, y: 5 }, SIZE, SCREEN)).toMatchObject({ x: 0, y: 0, side: 'above' });
  });
});

describe('speechNearHer', () => {
  const view = { width: 1440, height: 900 };
  const bubble = { width: 200, height: 60 };

  it('sits centred just above her', () => {
    expect(speechNearHer({ x: 700, y: 400 }, bubble, view)).toEqual({
      x: 600,
      y: 400 - INTERACTIVE_RADIUS - SPEECH_GAP - 60,
    });
  });

  it('goes below her when there is no room above', () => {
    expect(speechNearHer({ x: 700, y: 50 }, bubble, view).y).toBe(50 + INTERACTIVE_RADIUS + SPEECH_GAP);
  });

  it('clears her upper wing tips, not just her body', () => {
    const at = speechNearHer({ x: 700, y: 400 }, bubble, view);
    expect(400 - (at.y + bubble.height)).toBeGreaterThanOrEqual(40);
  });

  it('stays inside the view at the sides', () => {
    expect(speechNearHer({ x: 10, y: 400 }, bubble, view).x).toBe(12);
    expect(speechNearHer({ x: 1435, y: 400 }, bubble, view).x).toBe(1440 - 200 - 12);
  });
});

describe('coversHer', () => {
  const bubble = { width: 200, height: 50 };
  it('is true when she is under the bubble, false when it sits above her', () => {
    expect(coversHer({ x: 600, y: 300 }, bubble, { x: 680, y: 324 })).toBe(true);
    expect(coversHer(speechNearHer({ x: 680, y: 400 }, bubble, { width: 1440, height: 900 }), bubble, { x: 680, y: 400 })).toBe(false);
  });
  it('counts her edge, not only her centre', () => {
    expect(coversHer({ x: 600, y: 300 }, bubble, { x: 680, y: 360 })).toBe(true);
    expect(coversHer({ x: 600, y: 300 }, bubble, { x: 680, y: 380 })).toBe(false);
  });
});

describe('within', () => {
  const box = { x: 100, y: 200, width: 50, height: 20 };
  it('is true inside the box and on its edges', () => {
    expect(within({ x: 120, y: 210 }, box)).toBe(true);
    expect(within({ x: 150, y: 220 }, box)).toBe(true);
  });
  it('is false outside it', () => {
    expect(within({ x: 99, y: 210 }, box)).toBe(false);
    expect(within({ x: 120, y: 221 }, box)).toBe(false);
  });
});
