import { describe, expect, it } from 'vitest';
import { feltLine, parseStance, stanceInstructions, touchBody, type Felt, type Stance } from '../src/prompt/touch.js';
import {
  BUMPS_TO_SPEAK, createTouchFelt, HELD_FOR_MS, LOVE_LEANED, LOVE_SHRANK, readTouch, SETTLE_MS, SPEAK_GAP_MS, worthAStance, worthSaying,
} from '../src/core/presence/touch.js';
import { DEFAULTS } from '../src/shared/settings.js';
import { NEW_NAVI, type EmotionState } from '../src/shared/emotion.js';
import { standOff } from '../src/shared/motion.js';
import { createStanceHold } from '../src/main/touch.js';

const felt = (counts: Partial<Felt['counts']>, more: Partial<Felt> = {}): Felt =>
  ({ counts: { bump: 0, pat: 0, stroke: 0, hit: 0, ...counts }, strokedMs: 0, overMs: 0, ...more });

describe('feltLine', () => {
  it('gives force, count and duration, and never what they meant by it', () => {
    expect(feltLine(felt({ hit: 2 }))).toBe('They hit you, hard, twice.');
    expect(feltLine(felt({ bump: 1 }))).toBe('They knocked into you as they went past and did not slow down.');
    expect(feltLine(felt({ bump: 6 }, { overMs: 4 * 60_000 }))).toBe('They have knocked into you 6 times in the last few minutes and never slowed down.');
    expect(feltLine(felt({ stroke: 1 }, { strokedMs: 8200 }))).toBe('They stroked you, gently, for 8 seconds.');
    expect(feltLine(felt({ pat: 1 }))).toBe('They stopped and touched you, gently.');
    expect(feltLine(felt({}, { stroking: true }))).toBe('They are stroking you, gently.');
  });
  it('says nothing of nothing', () => {
    expect(feltLine(felt({}))).toBe('');
  });
  it('ends a thought by asking for one short thing in her own voice', () => {
    expect(touchBody(felt({ pat: 1 }), 'friend')).toBe(
      'They stopped and touched you, gently. You like this person. A gentle touch from them flusters you: you do not mind it, and you are not sure what it means. Being hit or knocked about by them hurts. ' +
      'They said nothing. Say one short thing to them about what they just did, in your own voice. You are talking to them: call them "you".',
    );
  });
});

describe('the stance read', () => {
  it('tells her how she feels, who they are and what their touch is to her, and not what to do', () => {
    const text = stanceInstructions('a little afraid', 'best_friend');
    expect(text).toContain('You are feeling a little afraid.');
    expect(text).toContain('this person is your best friend. You love this person.');
  });
  it('takes one stance named as a word and nothing else', () => {
    expect(parseStance('Away.')).toBe('away');
    expect(parseStance(' closer')).toBe('closer');
    expect(parseStance('still or away')).toBeNull();
    expect(parseStance('I would stay')).toBeNull();
    expect(parseStance(null)).toBeNull();
  });
});

describe('when touch is worth her attention', () => {
  it('does not ask how she holds herself over one careless bump', () => {
    expect(worthAStance(felt({ bump: 1 }))).toBe(false);
    expect(worthAStance(felt({ bump: 2 }))).toBe(true);
    expect(worthAStance(felt({ pat: 1 }))).toBe(true);
  });
  it('speaks of a hit or a stroke, of bumps once there are several, and not twice in a minute', () => {
    expect(worthSaying(felt({ hit: 1 }), Infinity)).toBe(true);
    expect(worthSaying(felt({ stroke: 1 }), Infinity)).toBe(true);
    expect(worthSaying(felt({ bump: BUMPS_TO_SPEAK - 1 }), Infinity)).toBe(false);
    expect(worthSaying(felt({ bump: BUMPS_TO_SPEAK }), Infinity)).toBe(true);
    expect(worthSaying(felt({ hit: 1 }), SPEAK_GAP_MS - 1)).toBe(false);
  });
});

describe('readTouch', () => {
  it('drops anything that is not a touch', () => {
    expect(readTouch({ kind: 'kiss' })).toBeNull();
    expect(readTouch('bump')).toBeNull();
    expect(readTouch({ kind: 'pat', durationMs: 300 })).toEqual({ kind: 'pat', durationMs: 300, ongoing: false });
  });
});

/** A clock driven by hand: timers fire when `advance` passes them. */
function fakeClock() {
  let t = 1_000_000;
  let timers: { at: number; fn: () => void; id: number }[] = [];
  let ids = 0;
  return {
    clock: {
      now: () => t,
      setTimeout: (fn: () => void, ms: number) => {
        const id = ++ids;
        timers.push({ at: t + ms, fn, id });
        return id;
      },
      clearTimeout: (h: unknown) => {
        timers = timers.filter((x) => x.id !== h);
      },
      setInterval: () => 0,
      clearInterval: () => {},
    },
    async advance(ms: number) {
      const until = t + ms;
      for (;;) {
        const next = timers.filter((x) => x.at <= until).sort((a, b) => a.at - b.at)[0];
        if (next === undefined) break;
        timers = timers.filter((x) => x !== next);
        t = next.at;
        next.fn();
        // Let the reaction's awaits run before the next timer.
        for (let i = 0; i < 20; i++) await Promise.resolve();
      }
      t = until;
    },
  };
}

function setup(answer: string | null, state: EmotionState = NEW_NAVI) {
  const c = fakeClock();
  const seen = { reads: [] as { system: string; user: string }[], stances: [] as Stance[], thoughts: [] as string[], love: [] as number[], noticed: 0 };
  const touch = createTouchFelt({
    clock: c.clock,
    settings: () => DEFAULTS,
    emotion: { load: () => state, touched: (d) => void seen.love.push(d) },
    word: async (system, user) => {
      seen.reads.push({ system, user });
      return answer;
    },
    think: async (thought) => {
      seen.thoughts.push(thought);
      return 'Hey.';
    },
    stance: (s) => void seen.stances.push(s),
    noticed: () => void (seen.noticed += 1),
  });
  return { ...c, seen, touch };
}

describe('createTouchFelt', () => {
  it('asks her how she holds herself, tells her body, and lets her speak of a stroke', async () => {
    const { touch, seen, advance } = setup('closer');
    touch.felt({ kind: 'stroke', durationMs: 4000 });
    await advance(SETTLE_MS);
    // She speaks first, and her body hears what she said.
    expect(seen.reads[0]?.user).toBe('They stroked you, gently, for 4 seconds. You said to them: "Hey."');
    expect(seen.stances).toEqual(['closer']);
    expect(seen.love).toEqual([LOVE_LEANED]);
    expect(seen.thoughts).toEqual([touchBody(felt({ stroke: 1 }, { strokedMs: 4000, overMs: SETTLE_MS }), NEW_NAVI.relationshipLevel)]);
    // A touch that was not a careless bump is turning to her.
    expect(seen.noticed).toBe(1);
  });

  it('lets one careless bump go by, and speaks up once they keep coming', async () => {
    const { touch, seen, advance } = setup('away');
    touch.felt({ kind: 'bump', durationMs: 0 });
    await advance(SETTLE_MS);
    expect(seen.reads).toEqual([]);
    expect(seen.thoughts).toEqual([]);
    expect(seen.noticed).toBe(0);

    await advance(20_000);
    touch.felt({ kind: 'bump', durationMs: 0 });
    await advance(20_000);
    touch.felt({ kind: 'bump', durationMs: 0 });
    await advance(SETTLE_MS);
    expect(seen.stances).toEqual(['away']);
    // Getting out of the way of careless bumps is not a falling-out.
    expect(seen.love).toEqual([]);
    expect(seen.thoughts).toHaveLength(1);
    expect(seen.thoughts[0]).toContain('They have knocked into you 3 times');
  });

  it('does not make anything of the pointer crossing her now and then', async () => {
    const { touch, seen, advance } = setup('away');
    for (let i = 0; i < 4; i++) {
      touch.felt({ kind: 'bump', durationMs: 0 });
      await advance(70_000);
    }
    expect(seen.reads).toEqual([]);
    expect(seen.stances).toEqual([]);
    expect(seen.love).toEqual([]);
    // Nor does she say anything about it: three in five minutes is not them knocking into her.
    expect(seen.thoughts).toEqual([]);
  });

  it('says nothing of bumps spread over a few minutes, even two close together', async () => {
    const { touch, seen, advance } = setup('still');
    touch.felt({ kind: 'bump', durationMs: 0 });
    await advance(90_000);
    touch.felt({ kind: 'bump', durationMs: 0 });
    await advance(20_000);
    touch.felt({ kind: 'bump', durationMs: 0 });
    await advance(SETTLE_MS);
    expect(seen.thoughts).toEqual([]);
  });

  it('getting away from a hit still costs', async () => {
    const { touch, seen, advance } = setup('away');
    touch.felt({ kind: 'hit', durationMs: 0 });
    await advance(SETTLE_MS);
    expect(seen.stances).toEqual(['away']);
    expect(seen.love).toEqual([LOVE_SHRANK]);
  });

  it('answers a hit at once', async () => {
    const { touch, seen, advance } = setup('still');
    touch.felt({ kind: 'hit', durationMs: 200 });
    await advance(0);
    expect(seen.reads[0]?.user).toBe('They hit you, hard. You said to them: "Hey."');
    expect(seen.stances).toEqual(['still']);
    expect(seen.love).toEqual([]);
  });

  it('takes to a stroke while it is still going, and holds her words until it ends', async () => {
    const { touch, seen, advance } = setup('closer');
    touch.felt({ kind: 'stroke', ongoing: true });
    await advance(0);
    expect(seen.reads[0]?.user).toBe('They are stroking you, gently.');
    expect(seen.stances).toEqual(['closer']);
    expect(seen.thoughts).toEqual([]);
  });

  it('asks her body after a word with them while it is still answering a touch', async () => {
    const { touch, seen, advance } = setup('still');
    touch.felt({ kind: 'pat', durationMs: 300 });
    await advance(SETTLE_MS);
    expect(seen.stances).toEqual(['still']);
    await advance(10_000);
    await touch.talked('do you mind?', 'Not so much.');
    expect(seen.reads.at(-1)?.user).toBe(
      'They stopped and touched you, gently. Then they said to you: "do you mind?" You said to them: "Not so much."',
    );
    expect(seen.stances).toEqual(['still', 'still']);
  });

  it('leaves her body alone when they talk long after the touch, or with no touch at all', async () => {
    const { touch, seen, advance } = setup('away');
    await touch.talked('hi', 'Hello!');
    expect(seen.reads).toEqual([]);
    touch.felt({ kind: 'pat', durationMs: 300 });
    await advance(SETTLE_MS);
    await advance(HELD_FOR_MS + 1);
    await touch.talked('hi', 'Hello!');
    expect(seen.reads).toHaveLength(1);
  });

  it('does nothing with her body when the read comes back as nothing', async () => {
    const { touch, seen, advance } = setup(null);
    touch.felt({ kind: 'pat', durationMs: 300 });
    await advance(SETTLE_MS);
    expect(seen.stances).toEqual([]);
    expect(seen.love).toEqual([]);
  });
});

describe('standOff', () => {
  it('backs her off when the cursor comes closer than she will have it', () => {
    expect(standOff({ x: 120, y: 0 }, { x: 100, y: 0 }, 240)).toEqual({ x: 340, y: 0 });
  });
  it('draws her in to that distance from further off', () => {
    expect(standOff({ x: 900, y: 0 }, { x: 100, y: 0 }, 240)).toEqual({ x: 340, y: 0 });
  });
});

describe('createStanceHold', () => {
  it('lets go of a stance once the touching has stopped for the hold', async () => {
    const applied: (string | null)[] = [];
    const hold = createStanceHold<string>((s) => void applied.push(s), 30);
    hold.take('away');
    await new Promise((r) => setTimeout(r, 20));
    hold.touched();
    await new Promise((r) => setTimeout(r, 20));
    expect(applied).toEqual(['away']);
    await new Promise((r) => setTimeout(r, 30));
    expect(applied).toEqual(['away', null]);
  });
});
