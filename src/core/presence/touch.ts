/**
 * What she makes of being touched (emotions.md §14).
 *
 * The desktop feels the mouse on her and her body answers there at once. Each touch is then
 * reported here, where the part that is hers happens, slower than a body and never once per
 * bump: she is asked how she holds herself toward their hand (one word from her own model, with
 * her feeling and the relationship in front of it), and now and then she says something about
 * it, in a turn of her own.
 *
 * Code decides when: a small model is a poor judge of when to stay quiet. What she does and says
 * is hers. How she took it is also what moves the Love Meter: a hand she leaned into brings them
 * closer, one she got away from does the opposite.
 *
 * Plain Node; the clock, her state and her model are injected. Every number is a first guess.
 */

import { feelingWords, type EmotionState } from '../../shared/emotion.js';
import { inQuietHours, quietHoursFrom } from '../../shared/interruption.js';
import type { Settings } from '../../shared/settings.js';
import type { TouchKind } from '../../shared/touch.js';
import { feltLine, parseStance, stanceInstructions, touchBody, type Felt, type Stance } from '../../prompt/touch.js';
import type { PresenceClock } from './index.js';
import { parseSound, soundInstructions } from '../../prompt/sound.js';
import type { Noise } from '../../shared/babble.js';

/** Touches settle into one thing to react to once this long has passed without another. */
export const SETTLE_MS = 1500;
/** What she has felt and not spoken of is forgotten after this long. */
export const FELT_FOR_MS = 5 * 60_000;
/** She is not asked how she holds herself more often than this, unless she is hit. */
export const STANCE_GAP_MS = 30_000;

/**
 * Careless bumps only add up to something while they keep coming: two inside this long. She floats
 * beside the pointer all day, so it crosses her now and then in ordinary work; two crossings
 * minutes apart are not them knocking into her, and must not send her off.
 */
export const BUMPS_WITHIN_MS = 60_000;

/** Whether what she has felt was meant, or at least was more than the pointer passing through her. */
export function deliberate(felt: Felt): boolean {
  const { hit, stroke, pat } = felt.counts;
  return hit > 0 || stroke > 0 || pat > 0 || felt.stroking === true;
}

/**
 * Whether what she has felt is enough to ask how she holds herself: one careless bump alone is
 * not. Bumps older than `BUMPS_WITHIN_MS` are already forgotten by the time this is asked.
 */
export function worthAStance(felt: Felt): boolean {
  return deliberate(felt) || felt.counts.bump >= 2;
}
/** She is asked whether she makes a sound no more often than this, unless she is hit. */
export const SOUND_GAP_MS = 4000;
/**
 * A sound made at the moment of contact (`impact`) stands for the touches named within this long
 * after it: a bump or a pat is named about 1.5 s after contact (the desktop waits out a desktop
 * switch), and must not be asked about, or sounded, a second time.
 */
export const REFLEX_COVERS_MS = 3000;
/** She does not speak about touch more often than this. */
/**
 * Five minutes, and at most an even chance (`SPEAK_AT_MOST`): her words about touch keep one shape
 * on her small model ("Oh… you did X… it made me feel Y"), which is fine now and then and robotic
 * every time (Nico, 11 Dec 2026). Her body and her sounds answer every touch.
 */
export const SPEAK_GAP_MS = 5 * 60_000;
export const SPEAK_AT_MOST = 0.5;
/** How she took it moves the Love Meter at most this often, each way. */
export const LOVE_GAP_MS = 3 * 60_000;
/** The same sizes as a kind and a mean message (emotions.md §5). */
export const LOVE_LEANED = 2;
export const LOVE_SHRANK = -5;
/** Being hit lowers how she feels at most this often, however many blows land (emotions.md §6). */
export const HURT_GAP_MS = 30_000;

/** How long after a deliberate touch a word with them can still change how she holds herself: her body's hold. */
export const HELD_FOR_MS = 60_000;

const clip = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 200 ? `${flat.slice(0, 200)}…` : flat;
};
/** What she said, put in front of her body. */
export const youSaid = (said: string): string => `You said to them: "${clip(said)}"`;

interface FeltTouch {
  kind: TouchKind; at: number; durationMs: number; force: number;
  /** Already got its sound at the moment of contact, read ahead (`readAhead`). */
  sounded?: boolean;
}

export interface TouchReport { kind: TouchKind; durationMs: number; ongoing: boolean; force: number }

const KINDS: readonly string[] = ['bump', 'pat', 'stroke', 'hit'];

/** Reads a report off the wire. Anything that is not one is dropped. */
export function readTouch(report: unknown): TouchReport | null {
  if (report === null || typeof report !== 'object') return null;
  const r = report as Record<string, unknown>;
  const kind = r['kind'];
  if (typeof kind !== 'string' || !KINDS.includes(kind)) return null;
  const d = r['durationMs'];
  const durationMs = typeof d === 'number' && Number.isFinite(d) && d >= 0 ? Math.min(d, 10 * 60_000) : 0;
  const f = r['force'];
  // An older desktop sends no force: a hit is taken as plainly hard and anything else as gentle.
  const force = typeof f === 'number' && Number.isFinite(f) && f >= 0 ? Math.min(f, 10) : kind === 'hit' ? 1 : 0.3;
  return { kind: kind as TouchKind, durationMs, ongoing: r['ongoing'] === true, force };
}

/**
 * How much there was to one touch, 0 to 1: how likely it alone is to get a word out of her. More
 * the harder or longer it was (Dylan, 10 Dec 2026): a light nudge almost never, a long stroke or a
 * fast hit almost always. First guesses.
 */
export function touchWeight(kind: TouchKind, force: number, durationMs: number): number {
  const f = Number.isFinite(force) ? Math.max(0, force) : 0;
  switch (kind) {
    case 'hit': return Math.min(1, 0.7 + 0.3 * Math.max(0, f - 1));
    case 'stroke': return Math.min(0.95, 0.15 + durationMs / 10_000);
    case 'pat': return Math.min(0.5, 0.08 + 0.4 * f);
    case 'bump': return Math.min(0.4, 0.04 + 0.35 * f);
  }
}

/**
 * The chance she says something about what she has felt: each touch a separate chance to get a
 * word out of her, so touches that keep coming add up. Her Courage moves it: bold, she speaks up
 * more; low, she keeps it to herself more often. At most an even chance, never nothing for a real blow.
 */
export function chanceToSpeak(weights: readonly number[], courage: number): number {
  const none = weights.reduce((p, w) => p * (1 - Math.min(1, Math.max(0, w))), 1);
  const c = Number.isFinite(courage) ? Math.max(-10, Math.min(10, courage)) : 0;
  return Math.min(SPEAK_AT_MOST, (1 - none) * (1 + c / 20));
}

export interface TouchFeltDeps {
  clock: PresenceClock;
  settings(): Settings;
  emotion: {
    load(): EmotionState;
    /** How she took a touch moved the Love Meter by this much. */
    touched(loveDelta: number): void;
    /** They hit her (emotions.md §6, "Being hurt"): felt at once, before she has done anything about it. */
    wasHit(did: 'took'): void;
    /** What her body then did about that blow. */
    answeredHit(did: 'back' | 'fled'): void;
  };
  /** 0 to 1, for whether she speaks. Math.random unless a test says otherwise. */
  random?(): number;
  /** One short read by her model (`Runtime.word`). */
  word(system: string, user: string): Promise<string | null>;
  /** A turn of her own (`Runtime.think`). Resolves with what she said, '' for nothing. */
  think(thought: string): Promise<string>;
  /** Tells her body how she holds herself. */
  stance(stance: Stance): void;
  /** A sound she chose to make, for the desktop to play (`prompt/sound.ts`). */
  sound?(noise: Noise): void;
  /** They turned to her without words: a touch that was not a careless bump answers what she said first. */
  noticed(): void;
  log?(line: string): void;
}

export interface TouchFelt {
  felt(report: unknown): void;
  /**
   * The pointer has just landed on her, before anyone knows what kind of touch it is: the sound
   * she has already said this would get out of her (`readAhead`) plays now, as a reflex would.
   */
  impact(report: unknown): void;
  /**
   * They talked with her while her body is still answering a touch: she is asked again how she
   * holds herself, with what was said in front of her, so asking "do you mind?" and hearing "not
   * really" does not leave her running.
   */
  talked(heard: string, said: string): Promise<void>;
  /**
   * Reads ahead, for how she feels now, which sound a blow would get out of her and which a gentle
   * touch would, so a touch gets it the moment it lands. Called after her turns and her touches;
   * reads only when her feeling or the Love Meter's level has changed since the last one.
   */
  readAhead(): Promise<void>;
  /**
   * A turn of hers has ended: reads ahead (`readAhead`), and if she meant to say something about
   * a touch while she was busy, she now gets to.
   */
  turnEnded(): void;
  stop(): void;
}

/** What she is told for the sound read ahead: a blow, plainly, as the felt line says it. */
export const HIT_AHEAD = feltLine({ counts: { hit: 1, bump: 0, pat: 0, stroke: 0 }, strokedMs: 0, overMs: 0 });
/** And for a touch that lands softly: at contact nobody knows yet if it is a pat, a bump or a stroke. */
export const TOUCH_AHEAD = feltLine({ counts: { hit: 0, bump: 0, pat: 1, stroke: 0 }, strokedMs: 0, overMs: 0 });

/** How hard the pointer landed on her, off the wire: at least this hard is a blow. */
export function impactForce(report: unknown): number | null {
  if (report === null || typeof report !== 'object') return null;
  const f = (report as Record<string, unknown>)['force'];
  return typeof f === 'number' && Number.isFinite(f) && f >= 0 ? f : null;
}

const noiseWords = (n: Noise | null): string => (n === null ? 'no sound' : `${n.sound} ${n.loud ? 'loud' : 'soft'} ${n.long ? 'long' : 'short'}`);

export function createTouchFelt(deps: TouchFeltDeps): TouchFelt {
  const { clock } = deps;
  let touches: FeltTouch[] = [];
  let stroking = false;
  let timer: unknown = null;
  let busy = false;
  let again = false;
  let stanceAt = -Infinity;
  /** Touches up to here have had their chance to get a word out of her. */
  let weighedAt = -Infinity;
  let spokeAt = -Infinity;
  let soundAt = -Infinity;
  /** A stroke has begun and she has not yet been asked whether it gets a sound out of her. */
  let strokeNew = false;
  let leanedAt = -Infinity;
  let shrankAt = -Infinity;
  let hurtAt = -Infinity;
  /** She meant to say something about a touch and could not (she was busy): she says it after. */
  let owed = false;
  /** A blow has hurt her and her body has not yet answered it. */
  let answerOwed = false;
  /**
   * The sounds a blow and a soft touch get out of her, read ahead for the feeling and level in
   * `key`. Kept when that moves on until the next read lands: her answer for a moment ago is still
   * hers, and nothing at all is no reflex.
   */
  let ahead: { key: string; hit: Noise | null; touch: Noise | null } | null = null;
  /** When a sound last played at the moment of contact, or was held back there for being too soon. */
  let reflexAt = -Infinity;
  let readingAhead = false;
  const moodKey = (): string => {
    const s = deps.emotion.load();
    return `${feelingWords(s)}|${s.relationshipLevel}`;
  };

  async function readAhead(): Promise<void> {
    if (!deps.sound || readingAhead) return;
    const key = moodKey();
    if (ahead?.key === key) return;
    readingAhead = true;
    try {
      const state = deps.emotion.load();
      const asked = soundInstructions(feelingWords(state), state.relationshipLevel);
      const hit = await deps.word(asked, HIT_AHEAD);
      const soft = hit === null ? null : await deps.word(asked, TOUCH_AHEAD);
      // A read that failed is not her choosing quiet: the last one stands, or with none, the next
      // touch asks the slow way.
      if (hit !== null && soft !== null) {
        ahead = { key, hit: parseSound(hit), touch: parseSound(soft) };
        deps.log?.(`touch: read ahead for ${key}: a blow -> ${noiseWords(ahead.hit)}, a touch -> ${noiseWords(ahead.touch)}`);
      }
    } catch {
      // Nothing read ahead: the next blow is read when it lands, as before.
    } finally {
      readingAhead = false;
    }
  }

  /** The deliberate touch her body is still answering, for a word with them to change her mind about. */
  let heldFor: { line: string; at: number } | null = null;

  /**
   * Asks how she holds herself after `told`, tells her body, and lets the Love Meter feel it.
   * `hit`: a blow has landed since she was last asked, so what she does about it is also how it
   * leaves her feeling.
   */
  async function takeStance(told: string, meant: boolean, hit = false): Promise<void> {
    const state = deps.emotion.load();
    const stance = parseStance(await deps.word(stanceInstructions(feelingWords(state), state.relationshipLevel), told));
    const at = clock.now();
    // The blow already hurt when it landed (`felt`); what her body did about it is the rest.
    const hurt = hit && answerOwed;
    if (hurt) {
      answerOwed = false;
      if (stance === 'hit' || stance === 'push') deps.emotion.answeredHit('back');
      else if (stance === 'away') deps.emotion.answeredHit('fled');
    }
    if (stance === null) return;
    deps.stance(stance);
    if (hurt) {
      // The blow has already cost the Love Meter; getting away from it is not charged again.
      if (stance === 'away') shrankAt = at;
    } else if (stance === 'closer' && at - leanedAt >= LOVE_GAP_MS) {
      leanedAt = at;
      deps.emotion.touched(LOVE_LEANED);
    } else if (stance === 'away' && meant && at - shrankAt >= LOVE_GAP_MS) {
      // Getting out of the way of careless bumps costs nothing. It used to cost what a mean
      // message does, every three minutes, for the pointer passing through her: the Love
      // Meter fell, she floated further off, and she kept away from someone who had not
      // touched her.
      shrankAt = at;
      deps.emotion.touched(LOVE_SHRANK);
    }
    deps.log?.(`touch: ${told} -> ${stance}`);
  }

  const summary = (now: number): Felt => {
    const counts: Record<TouchKind, number> = { bump: 0, pat: 0, stroke: 0, hit: 0 };
    let strokedMs = 0;
    const hardest: Partial<Record<TouchKind, number>> = {};
    for (const t of touches) {
      counts[t.kind] += 1;
      if (t.kind === 'stroke') strokedMs += t.durationMs;
      hardest[t.kind] = Math.max(hardest[t.kind] ?? 0, t.force);
    }
    const first = touches[0]?.at ?? now;
    return { counts, strokedMs, overMs: now - first, hardest, ...(stroking ? { stroking: true } : {}) };
  };

  async function settle(): Promise<void> {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      const now = clock.now();
      // A careless bump is forgotten in a minute, anything else in five: bumps are only something
      // while they keep coming, for her words as much as for her body. Three crossings spread over
      // five minutes of ordinary work used to get "you never slow down" out of her.
      touches = touches.filter((t) => now - t.at <= (t.kind === 'bump' ? BUMPS_WITHIN_MS : FELT_FOR_MS));
      if (touches.length === 0 && !stroking) return;
      const felt = summary(now);
      const line = feltLine(felt);
      if (line === '') return;

      // Words first, when she has something to say, and then her body: the stance read sees what
      // she just told them. Asked apart, a shy acquaintance said "that was nice" and fled in the
      // same breath (Dylan, 10 Dec 2026). Words wait for a stroke to end, the pause switch and
      // the night.
      const s = deps.settings();
      const free = !stroking && !s.ambientPaused && !inQuietHours(quietHoursFrom(s), now) && now - spokeAt >= SPEAK_GAP_MS;
      // Only what is new since she last weighed it gets a chance: the same pat must not get a
      // fresh roll every time another touch settles.
      const fresh = touches.filter((t) => t.at > weighedAt);
      weighedAt = now;

      // A sound first: it is the quickest thing a body does. Whether she makes one, and which, is
      // hers to say; the desktop only plays it.
      const hit = fresh.some((t) => t.kind === 'hit');
      // A blow that already got its sound, read ahead, is not asked about again.
      const unsounded = fresh.filter((t) => t.sounded !== true);
      const hitUnsounded = unsounded.some((t) => t.kind === 'hit');
      if (deps.sound && (unsounded.length > 0 || strokeNew) && worthAStance(felt) && (hitUnsounded || now - soundAt >= SOUND_GAP_MS)) {
        soundAt = now;
        strokeNew = false;
        const state = deps.emotion.load();
        const noise = parseSound(await deps.word(soundInstructions(feelingWords(state), state.relationshipLevel), line));
        if (noise !== null) deps.sound(noise);
        deps.log?.(`touch: ${line} -> ${noiseWords(noise)}`);
      }
      // Words only now and then, a blow included: her sound and her body answer every touch
      // (Nico, 12 Dec 2026). One she meant to answer while she was busy with something else is
      // answered once that is done (`turnEnded`), once.
      const retry = owed;
      owed = false;
      const speaking = free && (retry || (fresh.length > 0 &&
        (deps.random ?? Math.random)() < chanceToSpeak(touches.map((t) => touchWeight(t.kind, t.force, t.durationMs)), deps.emotion.load().courage)));
      const said = speaking ? await deps.think(touchBody(felt, deps.emotion.load().relationshipLevel)) : '';
      if (speaking && said === '' && !retry) owed = true;
      if (said !== '') {
        spokeAt = clock.now();
        touches = [];
        deps.log?.(`touch: she said: ${said.replace(/\s+/g, ' ').slice(0, 120)}`);
      }

      if (worthAStance(felt) && (felt.counts.hit > 0 || now - stanceAt >= STANCE_GAP_MS)) {
        stanceAt = now;
        await takeStance(said === '' ? line : `${line} ${youSaid(said)}`, deliberate(felt), hit);
        if (deliberate(felt)) heldFor = { line, at: clock.now() };
      }
      // How this left her feeling may have moved what the next touch gets out of her.
      void readAhead();
    } catch {
      // Nobody was waiting: a reaction that fails is one she did not have.
    } finally {
      busy = false;
      if (again) {
        again = false;
        schedule(SETTLE_MS);
      }
    }
  }

  function schedule(ms: number): void {
    if (timer !== null) clock.clearTimeout(timer);
    timer = clock.setTimeout(() => {
      timer = null;
      void settle();
    }, ms);
  }

  return {
    felt(report) {
      const touch = readTouch(report);
      if (touch === null) return;
      const now = clock.now();
      // The sound it got out of her already played when the pointer landed (`impact`).
      const sounded = now - reflexAt <= REFLEX_COVERS_MS;
      if (touch.ongoing) {
        // A stroke has begun: her body should know how she takes it while it is still happening.
        if (!stroking && !sounded) strokeNew = true;
        stroking = true;
        deps.noticed();
        schedule(0);
        return;
      }
      if (touch.kind === 'stroke') stroking = false;
      if (touch.kind !== 'bump' && heldFor !== null) heldFor = { ...heldFor, at: now };
      touches.push({ kind: touch.kind, at: now, durationMs: touch.durationMs, force: touch.force, ...(sounded ? { sounded } : {}) });
      // Being hit hurts at once, whatever she then does about it and before any read of her model
      // answers: a turn of hers that starts a moment later must already feel it. Once a blow
      // waited on her sound and stance reads, about five seconds, and her answer to the next thing
      // they said was "I... I am happy." (Nico, 12 Dec 2026).
      if (touch.kind === 'hit' && now - hurtAt >= HURT_GAP_MS) {
        hurtAt = now;
        answerOwed = true;
        deps.emotion.wasHit('took');
      }
      if (touch.kind !== 'bump') deps.noticed();
      schedule(touch.kind === 'hit' ? 0 : SETTLE_MS);
    },
    async talked(heard, said) {
      // Only while her body is still answering a touch: after that there is nothing to change.
      const held = heldFor;
      if (held === null || said.trim() === '' || busy) return;
      if (clock.now() - held.at > HELD_FOR_MS) {
        heldFor = null;
        return;
      }
      busy = true;
      try {
        await takeStance(`${held.line} Then they said to you: "${clip(heard)}" ${youSaid(said)}`, true);
      } catch {
        // A read that fails leaves her body as it was.
      } finally {
        busy = false;
      }
    },
    impact(report) {
      const force = impactForce(report);
      if (force === null || !deps.sound) return;
      // Nothing read ahead yet (just started): this touch is asked about the slow way, once named.
      if (ahead === null) {
        void readAhead();
        return;
      }
      const now = clock.now();
      const hard = force >= 1;
      // A sound the moment the pointer lands, not seconds later once a model has been asked: a
      // squeak that late is no response to being hit (Nico, 15 Dec 2026). Which sound, or none, is
      // still hers, asked ahead. A blow always gets one; softer touches not more often than
      // SOUND_GAP_MS, or every pass of the pointer would squeak.
      reflexAt = now;
      if (!hard && now - soundAt < SOUND_GAP_MS) return;
      soundAt = now;
      const noise = hard ? ahead.hit : ahead.touch;
      if (noise !== null) deps.sound(noise);
      deps.log?.(`touch: ${hard ? HIT_AHEAD : TOUCH_AHEAD} (at contact) -> ${noiseWords(noise)}`);
      if (ahead.key !== moodKey()) void readAhead();
    },
    readAhead,
    turnEnded() {
      if (owed) schedule(SETTLE_MS);
      void readAhead();
    },
    stop() {
      if (timer !== null) clock.clearTimeout(timer);
      timer = null;
    },
  };
}
