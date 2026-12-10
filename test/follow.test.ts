import { describe, expect, it } from 'vitest';
import type { Point } from '../src/shared/geometry.js';
import { createFollow, DEFAULT_HOLD_MS, whole, type FollowWindow } from '../src/main/follow.js';
import type { CursorSource } from '../src/main/cursor.js';
import { CRUISE_PX_S, leashTarget } from '../src/shared/motion.js';

/** The radius these tests follow at, passed explicitly rather than relying on follow.ts's own default. */
const RADIUS = 100;

/**
 * Where she fully settles on a leash (NAV-182): a cursor that stops moving leaves every later
 * tick re-aiming at the same point on the same line, so this — not a fixed offset — is where
 * enough ticks (`cursor.tick`) converge to, to within rounding.
 */
function settled(body: Point, cursor: Point, radius = RADIUS): Point {
  const p = leashTarget(body, cursor, radius);
  return { x: Math.round(p.x), y: Math.round(p.y) };
}

/** A 100x100 window's top-left, from where its centre — her body — should be. */
function windowFor(body: Point): Point {
  return { x: body.x - 50, y: body.y - 50 };
}

const FRAME = 1000 / 60;

/**
 * She flies under her own momentum now, so she glides to a stop within a pixel or two of her
 * leash's edge rather than braking on the exact pixel. Nobody can see three pixels.
 */
const LEASH_SLACK = 3;

/** A cursor source driven by hand, so a whole gesture runs in a few milliseconds of test. */
function fakeCursor(start: Point = { x: 0, y: 0 }) {
  const subscribers = new Set<(p: Point, t: number) => void>();
  let point = start;
  let t = 0;

  const source: CursorSource = {
    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
    current: () => point,
    setRate: () => {},
    stop: () => subscribers.clear(),
  };

  return {
    source,
    moveTo(p: Point) {
      point = p;
    },
    /** Advances the clock and delivers `frames` ticks. */
    tick(frames = 1) {
      for (let i = 0; i < frames; i++) {
        t += FRAME;
        for (const fn of subscribers) fn(point, t);
      }
    },
  };
}

function fakeWindow(at: Point = { x: 0, y: 0 }) {
  let bounds = { ...at, width: 100, height: 100 };
  let moves = 0;
  return {
    win: {
      getBounds: () => bounds,
      setPosition: (x: number, y: number) => {
        bounds = { ...bounds, x, y };
        moves++;
      },
      isDestroyed: () => false,
    } satisfies FollowWindow,
    at: () => ({ x: bounds.x, y: bounds.y }),
    /** Her body, which is what the user actually sees. */
    body: () => ({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }),
    moves: () => moves,
    /** Something other than following moved the window. */
    place: (p: Point) => {
      bounds = { ...bounds, ...p };
    },
  };
}

describe('createFollow', () => {
  it('eases towards the cursor rather than snapping to it', () => {
    const cursor = fakeCursor({ x: 0, y: 0 });
    const w = fakeWindow({ x: 0, y: 0 });
    createFollow({ window: w.win, cursor: cursor.source });

    cursor.moveTo({ x: 600, y: 400 });
    cursor.tick(2);

    // Moved, but nowhere near arrived. Snapping her to the cursor is a different and worse
    // product — she is a fairy following you, not a second cursor.
    expect(w.at().x).toBeGreaterThan(0);
    expect(w.at().x).toBeLessThan(200);
  });

  it('arrives at the edge of her radius, on the leash, and stops', () => {
    const cursor = fakeCursor({ x: 0, y: 0 });
    const w = fakeWindow({ x: 0, y: 0 });
    createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });

    cursor.moveTo({ x: 600, y: 400 });
    cursor.tick(120);

    // On the leash's edge, on the way she came, give or take the pixel her lag bends the path.
    const expected = windowFor(settled({ x: 50, y: 50 }, { x: 600, y: 400 }));
    expect(Math.abs(w.at().x - expected.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(w.at().y - expected.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(Math.hypot(w.body().x - 600, w.body().y - 400) - RADIUS)).toBeLessThan(LEASH_SLACK);
  });

  it('costs no window call once the cursor is still and she has caught up', () => {
    // The reason this matters is ADR 0001: a per-frame window move sits on top of the weakest
    // measurement in the port, so an idle desktop must cost nothing at all.
    const cursor = fakeCursor({ x: 100, y: 100 });
    const w = fakeWindow({ x: 0, y: 0 });
    createFollow({ window: w.win, cursor: cursor.source });

    cursor.tick(200);
    const settled = w.moves();
    cursor.tick(200);

    expect(w.moves()).toBe(settled);
  });

  it('stands still while the chat window is open, and catches up after', () => {
    const cursor = fakeCursor({ x: 100, y: 100 });
    const w = fakeWindow({ x: 0, y: 0 });
    const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });

    // Within radius of (100, 100) from the start, so nothing to close yet.
    cursor.tick(200);
    const parked = w.at();

    follow.setPaused('chat', true);
    cursor.moveTo({ x: 900, y: 700 });
    cursor.tick(200);
    // The panel is placed against her once, on open. A fairy who kept walking would leave it
    // behind — or drag it around while you are typing into it.
    expect(w.at()).toEqual(parked);
    expect(follow.isFollowing()).toBe(false);

    follow.setPaused('chat', false);
    const bodyBeforeCatchUp = { x: parked.x + 50, y: parked.y + 50 };
    cursor.tick(200);
    const expected = windowFor(settled(bodyBeforeCatchUp, { x: 900, y: 700 }));
    expect(w.at().x).toBeCloseTo(expected.x, -1);
    expect(w.at().y).toBeCloseTo(expected.y, -1);
  });

  it('flies her body onto the point, holds, then follows again', async () => {
    const cursor = fakeCursor({ x: 0, y: 0 });
    const w = fakeWindow({ x: 0, y: 0 });
    const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });

    let landed = false;
    const flight = follow.flyTo({ x: 800, y: 600 }).then(() => {
      landed = true;
    });

    cursor.tick(120);
    // Her body, not her window corner: flying the corner there points 100px past the target.
    expect(w.body()).toEqual({ x: 800, y: 600 });
    expect(follow.isFlying()).toBe(true);

    // She holds the position she is pointing at. A pointer that leaves before you have looked
    // at it has not pointed at anything.
    await Promise.resolve();
    expect(landed).toBe(false);

    cursor.tick(Math.ceil(DEFAULT_HOLD_MS / FRAME) + 2);
    await flight;
    expect(follow.isFollowing()).toBe(true);

    cursor.moveTo({ x: 100, y: 100 });
    cursor.tick(200);
    expect(Math.abs(Math.hypot(w.body().x - 100, w.body().y - 100) - RADIUS)).toBeLessThan(LEASH_SLACK);
  });

  it('flies even while the chat window is open', async () => {
    // Pointing at something is most useful exactly when you are mid-conversation about it,
    // which is the pause that would otherwise swallow the gesture.
    const cursor = fakeCursor({ x: 0, y: 0 });
    const w = fakeWindow({ x: 0, y: 0 });
    const follow = createFollow({ window: w.win, cursor: cursor.source });
    follow.setPaused('chat', true);

    const flight = follow.flyTo({ x: 800, y: 600 }, { hold: 0 });
    cursor.tick(120);
    await flight;

    expect(w.body()).toEqual({ x: 800, y: 600 });
  });

  it('lets a second flight replace the first', async () => {
    const cursor = fakeCursor({ x: 0, y: 0 });
    const w = fakeWindow({ x: 0, y: 0 });
    const follow = createFollow({ window: w.win, cursor: cursor.source });

    const first = follow.flyTo({ x: 800, y: 600 });
    cursor.tick(10);
    const second = follow.flyTo({ x: 200, y: 200 });

    // The first resolves rather than hanging: a caller awaiting a gesture the user has moved
    // on from should be released, not left holding a promise nobody will settle.
    await first;
    cursor.tick(120);
    expect(w.body()).toEqual({ x: 200, y: 200 });

    follow.abort();
    await second;
  });

  it('abort ends a flight early and restores following', async () => {
    const cursor = fakeCursor({ x: 100, y: 100 });
    const w = fakeWindow({ x: 0, y: 0 });
    const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });

    const flight = follow.flyTo({ x: 900, y: 700 });
    cursor.tick(5);
    follow.abort();
    await flight;

    expect(follow.isFollowing()).toBe(true);
    const bodyAtAbort = w.body();
    cursor.tick(300);
    expect(w.at()).toEqual(windowFor(settled(bodyAtAbort, { x: 100, y: 100 })));
  });

  it('eases from where she actually is when something else moves the window', () => {
    // Outside her radius throughout, so she is still mid-chase (not settled) at every tick below
    // — the property under test needs her actually moving.
    const cursor = fakeCursor({ x: 300, y: 300 });
    const w = fakeWindow({ x: 0, y: 0 });
    createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });

    cursor.tick(3);
    w.place({ x: 50, y: 50 });
    const before = w.at();
    cursor.tick(6);

    // Easing from the position we last set rather than the one she is at would teleport her
    // back the moment the next frame ran, towards wherever that stale position led instead of
    // onward from (50, 50).
    expect(w.at().x).toBeGreaterThan(before.x);
    expect(w.at().x).toBeLessThan(before.x + 30);
  });

  it('stops moving her once stopped', () => {
    const cursor = fakeCursor({ x: 500, y: 500 });
    const w = fakeWindow({ x: 0, y: 0 });
    const follow = createFollow({ window: w.win, cursor: cursor.source });

    follow.stop();
    cursor.tick(200);
    expect(w.at()).toEqual({ x: 0, y: 0 });
  });

  it('settles closer once the Love Meter says to, and takes effect on the next tick (NAV-182)', () => {
    const cursor = fakeCursor({ x: 0, y: 0 });
    const w = fakeWindow({ x: 0, y: 0 });
    const follow = createFollow({ window: w.win, cursor: cursor.source, radius: 200 });

    cursor.moveTo({ x: 600, y: 400 });
    cursor.tick(200);
    const distant = Math.hypot(w.body().x - 600, w.body().y - 400);
    expect(distant).toBeCloseTo(200, -1);

    follow.setRadius(50);
    cursor.tick(200);
    const close = Math.hypot(w.body().x - 600, w.body().y - 400);
    expect(close).toBeCloseTo(50, -1);
  });

  it('moves at the pace her mood sets, from the next tick, and takes a knock the same at any pace', () => {
    const run = (pace: number) => {
      const cursor = fakeCursor({ x: 0, y: 0 });
      const w = fakeWindow({ x: 0, y: 0 });
      const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });
      follow.setPace(pace);
      cursor.moveTo({ x: 800, y: 0 });
      cursor.tick(10);
      return w.body().x;
    };
    expect(run(0.5)).toBeLessThan(run(1));
    expect(run(1.6)).toBeGreaterThan(run(1));
    // Nonsense leaves her pace alone.
    expect(run(Number.NaN)).toBe(run(1));
    expect(run(0)).toBe(run(1));

    const knocked = (pace: number) => {
      const cursor = fakeCursor({ x: 600, y: 400 });
      const w = fakeWindow(windowFor({ x: 550, y: 400 }));
      const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS, pace });
      cursor.tick(2);
      follow.knock({ x: 0, y: 1 }, 120);
      cursor.tick(240);
      return w.body().y;
    };
    expect(knocked(0.45)).toBe(knocked(1.7));
  });
});

describe('the pointing arrow (NAV-103)', () => {
  it('reports the target relative to her body while she flies, and null when she lands', async () => {
    const cursor = fakeCursor({ x: 0, y: 0 });
    const win = fakeWindow({ x: 0, y: 0 });
    const seen: Array<{ x: number; y: number } | null> = [];

    const follow = createFollow({
      window: win.win,
      cursor: cursor.source,
      onFlight: (relative) => seen.push(relative),
    });

    const target = { x: 900, y: 600 };
    const flight = follow.flyTo(target, { hold: 0 });
    // Two ticks: the first establishes the clock (dt is zero and nothing moves), the second is
    // the first frame of the flight.
    cursor.tick(2);

    // First report: she has barely moved, so the arrow points most of the way across the screen.
    const first = seen[0];
    expect(first).not.toBeNull();
    expect(first!.x).toBeGreaterThan(0);
    expect(first!.y).toBeGreaterThan(0);

    cursor.tick(240);
    await flight;

    // The last thing the renderer is told is that there is nothing to point at any more.
    expect(seen.at(-1)).toBeNull();

    // And on the way, the arrow shrank towards her: she arrived at the thing it pointed to.
    const nonNull = seen.filter((s): s is { x: number; y: number } => s !== null);
    const shortest = nonNull.at(-1)!;
    expect(Math.hypot(shortest.x, shortest.y)).toBeLessThan(Math.hypot(first!.x, first!.y));

    follow.stop();
  });

  it('says nothing while she is merely following', () => {
    const cursor = fakeCursor({ x: 0, y: 0 });
    const win = fakeWindow({ x: 0, y: 0 });
    const seen: unknown[] = [];

    const follow = createFollow({ window: win.win, cursor: cursor.source, onFlight: (r) => seen.push(r) });
    cursor.moveTo({ x: 400, y: 400 });
    cursor.tick(20);

    expect(seen).toHaveLength(0);
    follow.stop();
  });

  it('stops following while asleep and resumes when she is ready (NAV-158)', () => {
    const cursor = fakeCursor({ x: 0, y: 0 });
    const w = fakeWindow({ x: 0, y: 0 });
    const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });

    follow.setPaused('asleep', true);
    expect(follow.isFollowing()).toBe(false);
    cursor.moveTo({ x: 600, y: 400 });
    cursor.tick(120);
    expect(w.at()).toEqual({ x: 0, y: 0 });

    follow.setPaused('asleep', false);
    cursor.tick(120);
    expect(Math.abs(Math.hypot(w.body().x - 600, w.body().y - 400) - RADIUS)).toBeLessThan(LEASH_SLACK);
  });

  it('asleep does not release a pause the chat window still holds', () => {
    const cursor = fakeCursor({ x: 0, y: 0 });
    const w = fakeWindow({ x: 0, y: 0 });
    const follow = createFollow({ window: w.win, cursor: cursor.source });
    follow.setPaused('chat', true);
    follow.setPaused('asleep', true);
    follow.setPaused('asleep', false);
    expect(follow.isFollowing()).toBe(false);
  });

  it('while looking, reports the way to the cursor each tick, and null once when it ends', () => {
    const cursor = fakeCursor({ x: 0, y: 0 });
    const w = fakeWindow({ x: 0, y: 0 });
    const looks: Array<Point | null> = [];
    const follow = createFollow({
      window: w.win, cursor: cursor.source, onLook: (d) => looks.push(d), screenCentre: () => ({ x: 500, y: 100 }),
    });
    cursor.tick(2);
    expect(looks).toEqual([]);
    follow.setLooking(true);
    cursor.moveTo({ x: 100, y: 100 });
    cursor.tick(1);
    // Her body is at (100, 100) in the 200px window, the cursor too: nothing to turn towards.
    expect(looks.length).toBeGreaterThan(0);
    follow.setLooking(false);
    expect(looks[looks.length - 1]).toBeNull();
    const n = looks.length;
    cursor.tick(3);
    expect(looks.length).toBe(n);
  });
});

describe('her speed, for her wings', () => {
  it('reports faster for a far cursor than a near one, slowing as she arrives, then 0 once', () => {
    const cursor = fakeCursor({ x: 0, y: 0 });
    const w = fakeWindow({ x: 0, y: 0 });
    const speeds: number[] = [];
    createFollow({ window: w.win, cursor: cursor.source, onSpeed: (v) => speeds.push(v) });
    cursor.tick(1);
    cursor.tick(600);
    speeds.length = 0;

    cursor.moveTo({ x: 1200, y: 0 });
    cursor.tick(30);
    const far = speeds[speeds.length - 1]!;
    cursor.tick(100);
    const near = speeds[speeds.length - 1]!;
    expect(far).toBeGreaterThan(near);
    expect(near).toBeGreaterThan(0);

    cursor.tick(600);
    expect(speeds.filter((v) => v === 0)).toHaveLength(1);
    expect(speeds[speeds.length - 1]).toBe(0);
  });
  it('is carried by a knock and stays where it left her, inside her leash', () => {
    // Body at (550, 400), 50px from the cursor on a 100px leash: nothing pulls her anywhere.
    const cursor = fakeCursor({ x: 600, y: 400 });
    const w = fakeWindow(windowFor({ x: 550, y: 400 }));
    const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });
    cursor.tick(2);

    follow.knock({ x: 0, y: 1 }, 120);
    cursor.tick(240);

    // 120px/s dying away at 6 a second carries her about 20px, and she stays there.
    expect(w.body().x).toBe(550);
    expect(w.body().y).toBeGreaterThan(415);
    expect(w.body().y).toBeLessThan(425);
  });

  it('drifts back to her leash when a knock sends her past it', () => {
    const cursor = fakeCursor({ x: 600, y: 400 });
    const w = fakeWindow(windowFor({ x: 550, y: 400 }));
    const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });
    cursor.tick(2);

    follow.knock({ x: -1, y: 0 }, 1200);
    cursor.tick(8);
    expect(Math.hypot(w.body().x - 600, w.body().y - 400)).toBeGreaterThan(RADIUS + 20);
    cursor.tick(600);
    expect(Math.abs(Math.hypot(w.body().x - 600, w.body().y - 400) - RADIUS)).toBeLessThan(LEASH_SLACK);
  });

  it('is not knocked while she is holding still for the chat', () => {
    const cursor = fakeCursor({ x: 600, y: 400 });
    const w = fakeWindow(windowFor({ x: 550, y: 400 }));
    const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });
    follow.setPaused('chat', true);
    cursor.tick(2);
    follow.knock({ x: 1, y: 0 }, 1200);
    cursor.tick(60);
    expect(w.body()).toEqual({ x: 550, y: 400 });
  });
  it('keeps away when that is how she holds herself, and backs off as the cursor comes for her', () => {
    const cursor = fakeCursor({ x: 600, y: 400 });
    const w = fakeWindow(windowFor({ x: 550, y: 400 }));
    const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });
    follow.setStance('away');
    cursor.tick(600);
    expect(Math.hypot(w.body().x - 600, w.body().y - 400)).toBeCloseTo(240, 0);

    cursor.moveTo({ x: 450, y: 400 });
    cursor.tick(600);
    expect(w.body().x).toBeLessThan(450 - 230);

    // Keeping away she does not follow: the cursor going off leaves her where she is.
    const kept = w.body();
    cursor.moveTo({ x: 1400, y: 700 });
    cursor.tick(600);
    expect(w.body()).toEqual(kept);

    follow.setStance(null);
    cursor.moveTo({ x: 900, y: 400 });
    cursor.tick(600);
    expect(Math.abs(Math.hypot(w.body().x - 900, w.body().y - 400) - RADIUS)).toBeLessThan(LEASH_SLACK);
  });

  it('comes right up to the cursor when she leans in, and is not carried when she holds still', () => {
    const cursor = fakeCursor({ x: 600, y: 400 });
    const w = fakeWindow(windowFor({ x: 400, y: 400 }));
    const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });
    follow.setStance('closer');
    cursor.tick(600);
    expect(Math.hypot(w.body().x - 600, w.body().y - 400)).toBeCloseTo(30, 0);

    follow.setStance('still');
    const before = w.body();
    follow.knock({ x: -1, y: 0 }, 1200);
    cursor.tick(60);
    expect(w.body()).toEqual(before);
  });
});

describe('what reaches the window is always a place Electron will take', () => {
  /** Electron's own check: an integer, and -0 is not one to it. */
  function strictWindow(at: Point) {
    const w = fakeWindow(at);
    const set = w.win.setPosition;
    const seen: number[] = [];
    w.win.setPosition = (x: number, y: number) => {
      for (const n of [x, y]) {
        if (!Number.isInteger(n) || Object.is(n, -0)) throw new TypeError(`conversion failure from ${n}`);
      }
      seen.push(x, y);
      set(x, y);
    };
    return { ...w, seen };
  }

  it('never asks for -0, which is where rounding leaves her just short of the left or top edge', () => {
    const cursor = fakeCursor({ x: 600, y: 600 });
    const w = strictWindow({ x: 40, y: 40 });
    const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });
    // Her window comes to rest at -0.3, -0.3: rounded, that is -0.
    void follow.flyTo({ x: 49.7, y: 49.7 }, { quiet: true, hold: 60_000 });
    expect(() => cursor.tick(200)).not.toThrow();
    expect(w.at()).toEqual({ x: 0, y: 0 });
  });

  it('whole() rounds, and has no negative zero', () => {
    expect(Object.is(whole(-0.3), 0)).toBe(true);
    expect(Object.is(whole(-0), 0)).toBe(true);
    expect(whole(-0.6)).toBe(-1);
    expect(whole(12.5)).toBe(13);
  });

  it('a knock or a distance that is not a number leaves her where she is', () => {
    const cursor = fakeCursor({ x: 330, y: 300 });
    const w = strictWindow({ x: 250, y: 250 });
    const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });
    cursor.tick(2);
    follow.knock({ x: Number.NaN, y: 1 }, 800);
    follow.knock({ x: 1, y: 0 }, Number.POSITIVE_INFINITY);
    follow.setRadius(Number.NaN);
    expect(() => cursor.tick(30)).not.toThrow();
    expect(w.at()).toEqual({ x: 250, y: 250 });
    cursor.moveTo({ x: Number.NaN, y: 300 });
    expect(() => cursor.tick(5)).not.toThrow();
    expect(w.at()).toEqual({ x: 250, y: 250 });
  });
});

describe('her own pace, not a leash (Nico, 10 Dec 2026)', () => {
  it('is not shaken about by a shaken mouse', () => {
    const cursor = fakeCursor({ x: 600, y: 400 });
    const w = fakeWindow(windowFor({ x: 500, y: 400 }));
    createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });
    cursor.tick(60);

    // Shaken hard, 300px side to side several times a second, past her rather than through her:
    // through her would be hitting her.
    const xs: number[] = [];
    for (let i = 0; i < 24; i++) {
      cursor.moveTo({ x: i % 2 === 0 ? 450 : 750, y: 520 });
      cursor.tick(4);
      xs.push(w.body().x);
    }
    // She drifts a little with it at most; she does not swing 300px with every jerk of the hand.
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(60);
  });

  it('never flies faster than her pace allows, and the Love Meter sets that pace', () => {
    const top = (pace: number) => {
      const cursor = fakeCursor({ x: 0, y: 0 });
      const w = fakeWindow({ x: 0, y: 0 });
      const speeds: number[] = [];
      createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS, pace, onSpeed: (v) => speeds.push(v) });
      cursor.tick(1);
      cursor.moveTo({ x: 2400, y: 0 });
      cursor.tick(240);
      return Math.max(...speeds);
    };
    // Rounding to whole pixels lets a frame read a pixel fast.
    expect(top(1)).toBeLessThanOrEqual(CRUISE_PX_S + 60);
    expect(top(0.45)).toBeLessThanOrEqual(CRUISE_PX_S * 0.45 + 60);
    expect(top(1.7)).toBeGreaterThan(top(1));
    expect(top(0.45)).toBeLessThan(top(1));
  });

  it('stops in her tracks when startled, until she knows how she holds herself, then keeps away at once', () => {
    // The pointer beside her, not on her middle: her core is solid, and it would push her off.
    const cursor = fakeCursor({ x: 650, y: 400 });
    const w = fakeWindow(windowFor({ x: 600, y: 400 }));
    const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });
    cursor.tick(2);

    // A pat, and then the hand moves off: before, she trailed after it until her mind answered.
    follow.startle(8000);
    cursor.moveTo({ x: 1000, y: 400 });
    cursor.tick(90);
    expect(w.body()).toEqual({ x: 600, y: 400 });

    // Shy: she backs off from the very next frames, not after a stretch of following.
    cursor.moveTo({ x: 640, y: 400 });
    cursor.tick(1);
    follow.setStance('away');
    cursor.tick(12);
    expect(w.body().x).toBeLessThan(595);
  });

  it('gets over a startle on her own if her mind never answers', () => {
    // The pointer beside her, not on her middle: her core is solid, and it would push her off.
    const cursor = fakeCursor({ x: 650, y: 400 });
    const w = fakeWindow(windowFor({ x: 600, y: 400 }));
    const follow = createFollow({ window: w.win, cursor: cursor.source, radius: RADIUS });
    cursor.tick(2);
    follow.startle(1000);
    cursor.moveTo({ x: 1000, y: 400 });
    cursor.tick(50);
    expect(w.body()).toEqual({ x: 600, y: 400 });
    cursor.tick(240);
    expect(Math.abs(Math.hypot(w.body().x - 1000, w.body().y - 400) - RADIUS)).toBeLessThan(LEASH_SLACK);
  });
});
