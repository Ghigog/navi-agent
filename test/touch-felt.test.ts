import { describe, expect, it } from 'vitest';
import { feltLine, parseStance, stanceInstructions, touchBody, type Felt, type Stance } from '../src/prompt/touch.js';
import { HURT_GAP_MS,
  chanceToSpeak, createTouchFelt, HELD_FOR_MS, LOVE_LEANED, LOVE_SHRANK, readTouch, SETTLE_MS, SPEAK_GAP_MS, touchWeight, worthAStance,
} from '../src/core/presence/touch.js';
import { DEFAULTS } from '../src/shared/settings.js';
import { NEW_NAVI, type EmotionState } from '../src/shared/emotion.js';
import { standOff } from '../src/shared/motion.js';
import { createStanceHold } from '../src/main/touch.js';
import { parseSound, soundInstructions } from '../src/prompt/sound.js';
import { SOUNDS, type Noise } from '../src/shared/babble.js';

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
  it('says how hard, when the desktop measured it', () => {
    expect(feltLine(felt({ hit: 1 }, { hardest: { hit: 1.1 } }))).toBe('They hit you, hard.');
    expect(feltLine(felt({ hit: 1 }, { hardest: { hit: 2 } }))).toBe('They hit you, very hard.');
    expect(feltLine(felt({ hit: 2 }, { hardest: { hit: 3 } }))).toBe('They hit you, as hard as they could, twice.');
    expect(feltLine(felt({ bump: 1 }, { hardest: { bump: 0.1 } }))).toBe('They knocked into you lightly as they went past and did not slow down.');
    expect(feltLine(felt({ bump: 3 }, { hardest: { bump: 0.4 } }))).toBe('They have knocked into you 3 times and never slowed down.');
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
  it('weighs a touch by how hard or how long it was', () => {
    expect(touchWeight('bump', 0.1, 0)).toBeLessThan(0.1);
    expect(touchWeight('bump', 0.8, 0)).toBeGreaterThan(touchWeight('bump', 0.1, 0));
    expect(touchWeight('stroke', 0, 1000)).toBeLessThan(0.3);
    expect(touchWeight('stroke', 0, 9000)).toBeGreaterThan(0.9);
    expect(touchWeight('hit', 1, 0)).toBeGreaterThanOrEqual(0.7);
    expect(touchWeight('hit', 2.5, 0)).toBe(1);
  });
  it('adds touches up, and lets her Courage move the chance', () => {
    const one = chanceToSpeak([0.1], 0);
    expect(chanceToSpeak([0.1, 0.1, 0.1], 0)).toBeGreaterThan(one);
    expect(chanceToSpeak([0.2], 8)).toBeGreaterThan(chanceToSpeak([0.2], 0));
    expect(chanceToSpeak([0.2], -8)).toBeLessThan(chanceToSpeak([0.2], 0));
    expect(chanceToSpeak([1], 10)).toBeLessThan(1);
    expect(chanceToSpeak([1, 1, 1], 10)).toBeLessThanOrEqual(0.5);
    expect(chanceToSpeak([], 0)).toBe(0);
  });
});

describe('readTouch', () => {
  it('drops anything that is not a touch', () => {
    expect(readTouch({ kind: 'kiss' })).toBeNull();
    expect(readTouch('bump')).toBeNull();
    expect(readTouch({ kind: 'pat', durationMs: 300 })).toEqual({ kind: 'pat', durationMs: 300, ongoing: false, force: 0.3 });
    expect(readTouch({ kind: 'hit', force: 2.2 })).toMatchObject({ kind: 'hit', force: 2.2 });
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

function setup(answer: string | null, state: EmotionState = NEW_NAVI, roll: number | (() => number) = 0.3) {
  const c = fakeClock();
  const seen = { reads: [] as { system: string; user: string }[], stances: [] as Stance[], thoughts: [] as string[], love: [] as number[], hits: [] as string[], noticed: 0 };
  const touch = createTouchFelt({
    clock: c.clock,
    settings: () => DEFAULTS,
    emotion: { load: () => state, touched: (d) => void seen.love.push(d), wasHit: (did) => void seen.hits.push(did), answeredHit: (did) => void seen.hits.push(did) },
    random: typeof roll === 'number' ? () => roll : roll,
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

describe('the sound read', () => {
  function withSound(answers: { sound: string | null; stance: string | null }) {
    const c = fakeClock();
    const seen = { sounds: [] as Noise[], reads: [] as string[] };
    const touch = createTouchFelt({
      clock: c.clock,
      settings: () => DEFAULTS,
      emotion: { load: () => NEW_NAVI, touched: () => {}, wasHit: () => {}, answeredHit: () => {} },
      random: () => 0.99,
      word: async (system) => {
        const sound = system.includes('wordless sounds');
        seen.reads.push(sound ? 'sound' : 'stance');
        return sound ? answers.sound : answers.stance;
      },
      think: async () => '',
      stance: () => {},
      sound: (n) => void seen.sounds.push(n),
      noticed: () => {},
    });
    return { ...c, seen, touch };
  }

  it('asks her first, and plays only what she picks', async () => {
    const { touch, seen, advance } = withSound({ sound: 'yelp loud short', stance: 'away' });
    touch.felt({ kind: 'hit', durationMs: 0, force: 1.2 });
    await advance(0);
    // Then, done with it, what the next blow and the next soft touch would get out of her is read ahead.
    expect(seen.reads).toEqual(['sound', 'stance', 'sound', 'sound']);
    expect(seen.sounds).toEqual([{ sound: 'yelp', loud: true, long: false }]);
  });
  it('makes no sound when she says quiet', async () => {
    const { touch, seen, advance } = withSound({ sound: 'quiet', stance: 'still' });
    touch.felt({ kind: 'pat', durationMs: 0 });
    await advance(SETTLE_MS);
    expect(seen.reads[0]).toBe('sound');
    expect(seen.sounds).toEqual([]);
  });
  it('is not asked over one careless bump', async () => {
    const { touch, seen, advance } = withSound({ sound: 'squeak', stance: 'still' });
    touch.felt({ kind: 'bump', durationMs: 0 });
    await advance(SETTLE_MS);
    // Only the read ahead, for touches to come: nothing about this one, and nothing played.
    expect(seen.reads).toEqual(['sound', 'sound']);
    expect(seen.sounds).toEqual([]);
  });
  it('is asked once as a stroke begins', async () => {
    const { touch, seen, advance } = withSound({ sound: 'coo soft long', stance: 'closer' });
    touch.felt({ kind: 'stroke', durationMs: 0, ongoing: true });
    await advance(0);
    expect(seen.sounds).toEqual([{ sound: 'coo', loud: false, long: true }]);
  });
  it('a blow gets the sound read ahead the moment the pointer lands, and is not asked about again', async () => {
    const { touch, seen, advance } = withSound({ sound: 'yelp loud short', stance: 'away' });
    await touch.readAhead();
    expect(seen.reads).toEqual(['sound', 'sound']);
    touch.impact({ force: 3 });
    // Before the touch has a name, before any timer, before any read.
    expect(seen.sounds).toEqual([{ sound: 'yelp', loud: true, long: false }]);
    touch.felt({ kind: 'hit', durationMs: 0, force: 3 });
    await advance(0);
    expect(seen.reads).toEqual(['sound', 'sound', 'stance']);
    expect(seen.sounds).toHaveLength(1);
  });

  it('a soft touch gets its own sound at contact, and not again once it is named a pat', async () => {
    const c = fakeClock();
    const sounds: Noise[] = [];
    const reads: string[] = [];
    const touch = createTouchFelt({
      clock: c.clock,
      settings: () => DEFAULTS,
      emotion: { load: () => NEW_NAVI, touched: () => {}, wasHit: () => {}, answeredHit: () => {} },
      random: () => 0.99,
      word: async (system, user) => {
        if (!system.includes('wordless sounds')) return 'still';
        reads.push(user);
        return user.includes('hit') ? 'yelp loud' : 'squeak soft short';
      },
      think: async () => '',
      stance: () => {},
      sound: (n) => void sounds.push(n),
      noticed: () => {},
    });
    await touch.readAhead();
    touch.impact({ force: 0.3 });
    expect(sounds).toEqual([{ sound: 'squeak', loud: false, long: false }]);
    // The desktop names it a pat a moment later.
    await c.advance(1500);
    touch.felt({ kind: 'pat', durationMs: 0, force: 0.3 });
    await c.advance(SETTLE_MS);
    expect(sounds).toHaveLength(1);
    expect(reads).toHaveLength(2);
    // Soft touches close together do not each squeak; a blow does.
    touch.impact({ force: 0.3 });
    expect(sounds).toHaveLength(1);
    touch.impact({ force: 1.2 });
    expect(sounds.map((n) => n.sound)).toEqual(['squeak', 'yelp']);
  });

  it('with nothing read ahead yet, a touch is asked about the slow way', async () => {
    const { touch, seen, advance } = withSound({ sound: 'squeak', stance: 'still' });
    touch.impact({ force: 0.3 });
    expect(seen.sounds).toEqual([]);
    await advance(0);
    touch.felt({ kind: 'pat', durationMs: 0 });
    await advance(SETTLE_MS);
    expect(seen.sounds).toEqual([{ sound: 'squeak', loud: false, long: false }]);
  });

  it('reads ahead only when how she feels has changed', async () => {
    const { touch, seen } = withSound({ sound: 'squeak', stance: 'still' });
    await touch.readAhead();
    await touch.readAhead();
    expect(seen.reads).toEqual(['sound', 'sound']);
  });

  it('tells her the sounds she can make, and not which to make', () => {
    const text = soundInstructions('happy', 'friend');
    for (const s of SOUNDS) expect(text).toContain(s);
    expect(text).toContain('You are feeling happy.');
  });
  it('reads one sound, soft and short unless she said otherwise', () => {
    expect(parseSound('Squeak.')).toEqual({ sound: 'squeak', loud: false, long: false });
    expect(parseSound('giggle, loud, long')).toEqual({ sound: 'giggle', loud: true, long: true });
    expect(parseSound('quiet')).toBeNull();
    expect(parseSound('yelp or squeak')).toBeNull();
    expect(parseSound(null)).toBeNull();
  });
});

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

  it('lets one careless bump go by, and speaks up once fast ones keep coming', async () => {
    const { touch, seen, advance } = setup('away');
    touch.felt({ kind: 'bump', durationMs: 0, force: 0.8 });
    await advance(SETTLE_MS);
    expect(seen.reads).toEqual([]);
    expect(seen.thoughts).toEqual([]);
    expect(seen.noticed).toBe(0);

    await advance(20_000);
    touch.felt({ kind: 'bump', durationMs: 0, force: 0.8 });
    await advance(SETTLE_MS);
    expect(seen.stances).toEqual(['away']);
    // Getting out of the way of careless bumps is not a falling-out.
    expect(seen.love).toEqual([]);
    expect(seen.thoughts).toHaveLength(1);
    expect(seen.thoughts[0]).toContain('They have knocked into you 2 times, fast, and never slowed down.');
  });

  it('is much less likely to speak of light bumps than of fast ones', async () => {
    const { touch, seen, advance } = setup('away');
    for (let i = 0; i < 3; i++) {
      touch.felt({ kind: 'bump', durationMs: 0, force: 0.1 });
      await advance(15_000);
    }
    expect(seen.thoughts).toEqual([]);
  });

  it('gives each touch one chance, not a fresh roll every time she weighs it', async () => {
    let rolls = 0;
    const { touch, seen, advance } = setup('still', NEW_NAVI, () => (rolls++, 0.99));
    touch.felt({ kind: 'pat', durationMs: 300, force: 0.2 });
    await advance(SETTLE_MS);
    await advance(40_000);
    touch.felt({ kind: 'stroke', durationMs: 1500 });
    await advance(SETTLE_MS);
    expect(rolls).toBe(2);
    expect(seen.thoughts).toEqual([]);
  });

  it('busy when she meant to answer a blow, she answers it once her turn is done, and only once', async () => {
    const c = fakeClock();
    let busy = true;
    const thoughts: string[] = [];
    const touch = createTouchFelt({
      clock: c.clock,
      settings: () => DEFAULTS,
      emotion: { load: () => NEW_NAVI, touched: () => {}, wasHit: () => {}, answeredHit: () => {} },
      random: () => 0,
      word: async () => 'away',
      think: async (thought) => {
        thoughts.push(thought);
        return busy ? '' : 'What was that for?';
      },
      stance: () => {},
      noticed: () => {},
    });
    touch.felt({ kind: 'hit', durationMs: 0, force: 4.77 });
    await c.advance(SETTLE_MS);
    expect(thoughts).toHaveLength(1);
    busy = false;
    touch.turnEnded();
    await c.advance(SETTLE_MS);
    expect(thoughts).toHaveLength(2);
    expect(thoughts[1]).toContain('They hit you, as hard as they could.');
    touch.turnEnded();
    await c.advance(SETTLE_MS);
    expect(thoughts).toHaveLength(2);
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

  it('a hit hurts by what she did about it, and getting away is not charged twice', async () => {
    const { touch, seen, advance } = setup('away');
    touch.felt({ kind: 'hit', durationMs: 0 });
    await advance(SETTLE_MS);
    expect(seen.stances).toEqual(['away']);
    expect(seen.hits).toEqual(['took', 'fled']);
    expect(seen.love).toEqual([]);
  });

  it('hitting or pushing back is fighting back', async () => {
    for (const stance of ['hit', 'push']) {
      const { touch, seen, advance } = setup(stance);
      touch.felt({ kind: 'hit', durationMs: 0 });
      await advance(SETTLE_MS);
      expect(seen.hits).toEqual(['took', 'back']);
    }
  });

  it('a hit hurts even when she could not say what her body does', async () => {
    const { touch, seen, advance } = setup(null);
    touch.felt({ kind: 'hit', durationMs: 0 });
    await advance(SETTLE_MS);
    expect(seen.hits).toEqual(['took']);
    expect(seen.stances).toEqual([]);
  });

  it('a flurry of blows hurts once in half a minute', async () => {
    const { touch, seen, advance } = setup('away');
    for (let i = 0; i < 4; i++) {
      touch.felt({ kind: 'hit', durationMs: 0 });
      await advance(2000);
    }
    expect(seen.hits).toEqual(['took', 'fled']);
    await advance(HURT_GAP_MS);
    touch.felt({ kind: 'hit', durationMs: 0 });
    await advance(SETTLE_MS);
    expect(seen.hits).toEqual(['took', 'fled', 'took', 'fled']);
  });

  it('a hit hurts the moment it lands, before any read of her model answers', () => {
    const { touch, seen } = setup('away');
    touch.felt({ kind: 'hit', durationMs: 0 });
    expect(seen.hits).toEqual(['took']);
    expect(seen.reads).toEqual([]);
  });

  it('a pat is not a hit', async () => {
    const { touch, seen, advance } = setup('away');
    touch.felt({ kind: 'pat', durationMs: 300 });
    await advance(SETTLE_MS);
    expect(seen.hits).toEqual([]);
    expect(seen.love).toEqual([LOVE_SHRANK]);
  });

  it('answers a hit at once', async () => {
    const { touch, seen, advance } = setup('still');
    touch.felt({ kind: 'hit', durationMs: 200 });
    await advance(0);
    expect(seen.reads[0]?.user).toBe('They hit you, hard. You said to them: "Hey."');
    expect(seen.stances).toEqual(['still']);
    expect(seen.hits).toEqual(['took']);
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
