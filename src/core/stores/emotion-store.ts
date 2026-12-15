/**
 * Emotion persistence rooted at a data directory: `emotion.json`, read through `coerceState`, so
 * a file from an older build loads (see the migration there).
 *
 * The remembered manner (emotions.md §6, `shared/manner.ts`) is saved in the same file, under
 * `manner`, so it survives a restart and is wiped by the same `reset()`. A file without it loads
 * with an empty record.
 *
 * The Love Meter falls while she is alone (emotions.md §5.1, `shared/longing.ts`). The file keeps
 * the bond as it stood when they last spoke; `load()` hands back what she feels now, and the
 * difference is settled into the file on the first exchange after they return.
 *
 * The clock lives here, not in the engine. Every read brings the state up to now (drift,
 * emotions.md §4.4), so what a caller is handed is how she feels at this moment.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  coerceState,
  deriveRelationship,
  describe,
  evaluate,
  drift,
  newNavi,
  nudge,
  type EmotionState,
  type Evaluation,
  type TurnOutcome,
} from '../../shared/emotion.js';
import { coerceManner, EMPTY_MANNER, noteManner, type MannerRecord } from '../../shared/manner.js';
import { bidAnswered, bidLapsed, bidMade, coerceBids, NO_BIDS, rolled, type BidRecord } from '../../shared/bids.js';
import { coerceMood, coerceUsual, DEFAULT_USUAL_MS, felt, isLongGap, learnUsual, moodFactor, reunite } from '../../shared/longing.js';
import { checkedIn, coerceStuck, mayCheckIn, noteExchange, NOT_STUCK, type Stuck } from '../../shared/checkin.js';
import type { Dimension } from '../../shared/emotion.js';
import { ANSWER_PAYS, answeredWonder, coerceWonder, mayWonder, NOT_WONDERING, unwondered, wondered, WONDER_DIP, type Wonder } from '../../shared/wonder.js';
import { applyTurn, coerceNeeds, current, hasUnspoken, type Need, type TurnTools } from '../../shared/needs.js';
import { coerceHurt, hurtLess, hurtMore } from '../../shared/hurt.js';
import { isRead, type Moves } from '../../shared/play.js';
import { atTheMac, coerceRestless, PARTS, describeRestless, FINDING, freshen, loveMoved, NOT_RESTLESS, restlessAbout, restlessBid, restlessSaid, skillsWorked, type Part, type Restless } from '../../shared/restless.js';

export interface EmotionStore {
  load(): EmotionState;
  /** `tools`: which skills failed and worked this turn, and whether she said what she needs (`shared/needs.ts`). */
  record(outcome: TurnOutcome, tools?: TurnTools): Evaluation;
  reset(): EmotionState;
  /** How the user has spoken to her lately: one letter per scored message, oldest first. */
  manner(): MannerRecord;
  /** When the last scored exchange was, by this store's clock. Null when there has been none. */
  spokeAt(): number | null;
  /** What she has failed at and not yet had met, oldest first. */
  needs(): readonly Need[];
  /**
   * How long she has been alone, and whether that is longer than she is used to from them. Null
   * when nobody has ever spoken to her.
   */
  absence(): { gapMs: number; long: boolean } | null;
  /** Her bids: when she last spoke first and how many went unanswered (`shared/bids.ts`). */
  bids(): BidRecord;
  /** She spoke first. */
  bidMade(): void;
  /** They answered a bid without words (a press on it). Words are an exchange, which `record` sees. */
  bidAnswered(): void;
  /**
   * A bid's answer window closed with nothing from them. If they were there it is one more
   * unanswered, and it costs the Love Meter; if they had stepped away, nothing. Returns her state.
   */
  bidLapsed(wasPresent: boolean): EmotionState;
  /** How she took being touched moved the Love Meter (emotions.md §14). Returns her state after. */
  touched(loveDelta: number): EmotionState;
  /**
   * They hit her, and what her body did about it (emotions.md §6, "Being hurt"): it lowers how
   * she feels and the Love Meter, and is held against them until they put it right.
   */
  wasHit(did: 'back' | 'fled' | 'took'): EmotionState;
  /**
   * What her body did about a blow already taken with `wasHit('took')`: getting away leaves her
   * helpless, hitting or pushing back gives her some Power back. Not a second hurt.
   */
  answeredHit(did: 'back' | 'fled'): EmotionState;
  /** Hurts not yet put right, 0 for none (`shared/hurt.ts`). */
  hurt(): number;
  /**
   * The value she would check in about now, or null (`shared/checkin.ts`): one stuck Low through
   * exchanges where she did things, a couple of minutes after the last one.
   */
  checkIn(): Dimension | null;
  /** She checked in about this value. */
  checkedIn(dimension: Dimension): void;
  /** Whether she may ask about something she noticed and does not know (`shared/wonder.ts`). */
  mayWonder(): boolean;
  /**
   * She is about to ask about something she does not know: the value it is about dips a little,
   * and their answer will give back more. Returns her state with the dip in it.
   */
  wonder(dimension: Dimension): EmotionState;
  /** She meant to ask and said nothing: the dip is taken back. */
  unwonder(): void;
  /** They were at the Mac for this long: her restless clocks run (`shared/restless.ts`). */
  atTheMac(ms: number): void;
  /** Something she did not hold before was kept in her memory: new about them, and new to know. */
  newMemory(text: string): void;
  /**
   * A play session ended (`shared/play.ts`): how far it moved her values, and the reading skills
   * that worked in it, which can be new for Power and are new to Wisdom like any search.
   */
  played(moves: Moves, worked: readonly string[]): EmotionState;
  /** The parts she is restless about now, and one line per clock for Diagnostics. */
  restless(): { about: Part[]; lines: string[] };
  /** The part she may speak first about now, or null (`shared/restless.ts`). */
  restlessBid(): Part | null;
  /** She spoke first about this part. */
  restlessSaid(part: Part): void;
}

/** `say`: where her changes are written. Core passes its log, so each one is in `navi.log`. */
export function createEmotionStore(dir: string, now: () => number = Date.now, say: (line: string) => void = console.log): EmotionStore {
  const file = join(dir, 'emotion.json');
  let cached: EmotionState | null = null;
  let manner: MannerRecord = EMPTY_MANNER;
  let spokeAt: number | null = null;
  let needs: Need[] = [];
  /** The gap she is used to from them, and how she was left (`shared/longing.ts`). */
  let usualMs = DEFAULT_USUAL_MS;
  let leftMood = 1;
  let bids: BidRecord = NO_BIDS;
  let stuck: Stuck = NOT_STUCK;
  let wonder: Wonder = NOT_WONDERING;
  /** Hurts not yet put right (`shared/hurt.ts`). */
  let hurt = 0;
  /** Her four restless clocks (`shared/restless.ts`). */
  let restless: Restless = NOT_RESTLESS;

  /** Something new for these parts, said in the log. */
  const freshened = (parts: readonly Part[], why: string, clear = false): void => {
    for (const p of parts) restless = freshen(restless, p, why, now(), clear);
    const left = parts.map((p) => `${p} ${Math.round(restless.stale[p] / 60_000)} min`).join(', ');
    say(`restless: new for ${parts.join(' and ')} (${why}) -> ${left}`);
  };
  /** The Love Meter moved by what happened. */
  const bondMoved = (delta: number): void => {
    const moved = loveMoved(restless, delta, now());
    restless = moved.restless;
    if (moved.fresh) say(`restless: new for bond (${restless.why.bond})`);
  };

  const alone = (love: number): { love: number; elapsedMs: number; mood: number; usualMs: number; hurt: boolean } =>
    ({ love, elapsedMs: spokeAt === null ? 0 : now() - spokeAt, mood: leftMood, usualMs, hurt: hurt > 0 });

  /** Power does not heal by itself while something she failed at is unspoken, and nothing does while a hurt is not put right. */
  const hold = (): { power: boolean; hurt: boolean } => ({ power: hasUnspoken(current(needs, now())), hurt: hurt > 0 });

  function read(): EmotionState {
    if (cached === null) {
      try {
        const stored: unknown = JSON.parse(readFileSync(file, 'utf8'));
        cached = coerceState(stored);
        manner = coerceManner((stored as { manner?: unknown } | null)?.manner);
        const spoke = (stored as { spokeAt?: unknown } | null)?.spokeAt;
        spokeAt = typeof spoke === 'number' && Number.isFinite(spoke) ? spoke : null;
        needs = coerceNeeds((stored as { needs?: unknown } | null)?.needs);
        usualMs = coerceUsual((stored as { usualMs?: unknown } | null)?.usualMs);
        leftMood = coerceMood((stored as { leftMood?: unknown } | null)?.leftMood);
        bids = coerceBids((stored as { bids?: unknown } | null)?.bids);
        stuck = coerceStuck((stored as { stuck?: unknown } | null)?.stuck);
        wonder = coerceWonder((stored as { wonder?: unknown } | null)?.wonder);
        hurt = coerceHurt((stored as { hurt?: unknown } | null)?.hurt);
        restless = coerceRestless((stored as { restless?: unknown } | null)?.restless);
        say(`emotion restored: ${describe(cached)}`);
      } catch {
        // Missing or unreadable is the normal first-run case. She starts shy.
        cached = newNavi();
        manner = EMPTY_MANNER;
        spokeAt = null;
        needs = [];
        usualMs = DEFAULT_USUAL_MS;
        leftMood = 1;
        bids = NO_BIDS;
        stuck = NOT_STUCK;
        wonder = NOT_WONDERING;
        hurt = 0;
        restless = NOT_RESTLESS;
        say(`emotion starting fresh: ${describe(cached)}`);
      }
    }
    return settled();
  }

  /** The saved state brought up to the clock, with the bond as it stood when they last spoke. */
  function settled(): EmotionState {
    const state = cached ?? newNavi();
    // Her mood rests where the bond she feels now puts it, so neglect lowers her resting mood too.
    const feltLevel = deriveRelationship(felt(alone(state.loveScore)));
    // Not written back: drifting again from the saved moment gives the same answer.
    cached = { ...drift({ ...state, relationshipLevel: feltLevel }, now(), hold()), relationshipLevel: state.relationshipLevel };
    return cached;
  }

  /** What she feels now: the same state, with the meter where the time alone has taken it. */
  function load(): EmotionState {
    const state = read();
    const loveScore = felt(alone(state.loveScore));
    return loveScore === state.loveScore ? state : { ...state, loveScore, relationshipLevel: deriveRelationship(loveScore) };
  }

  function persist(state: EmotionState): void {
    cached = state;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify({ ...state, manner, spokeAt, needs, usualMs, leftMood, bids, stuck, wonder, hurt, restless }, null, 2), 'utf8');
    } catch (err) {
      // A relationship that fails to save must never take down a turn that otherwise worked.
      console.warn('could not save emotion state:', err instanceof Error ? err.message : err);
    }
  }

  return {
    load,
    record(outcome, tools) {
      let before = read();
      // An exchange, not a press of liked / not liked or a connector being added.
      const exchange = outcome.approved === undefined && outcome.skillAdded !== true;
      // They are back. What the time apart did to the bond is settled now: an ordinary gap springs
      // back, a long one stays, less so when they had said they would be away.
      if (exchange && spokeAt !== null) {
        const gone = alone(before.loveScore);
        const loveScore = reunite({ ...gone, ...(outcome.announcedAbsence === true ? { announced: true } : {}) });
        usualMs = learnUsual(usualMs, gone.elapsedMs);
        if (loveScore !== before.loveScore) before = { ...before, loveScore, relationshipLevel: deriveRelationship(loveScore) };
      }
      // Her needs first: what they come to this turn is part of what the turn is scored on.
      const update = applyTurn(needs, tools ?? {}, now());
      needs = update.needs;
      const result = evaluate(before, {
        ...outcome,
        ...(update.askedForHelp ? { askedForHelp: true } : {}),
        ...(update.needMet ? { needMet: true } : {}),
      }, now(), hold());
      // Only an exchange that was read: liked / not liked and a new connector carry no manner.
      if (outcome.manner !== undefined) manner = noteManner(manner, outcome.manner);
      // A hurt is held against them until they put it right: a kind word or a press of liked
      // takes one off, and time alone takes none.
      if (outcome.manner === 'mean') hurt = hurtMore(hurt);
      else if (outcome.manner === 'kind' || outcome.approved === true) hurt = hurtLess(hurt);
      if (exchange) {
        spokeAt = now();
        // How she is left, should they go now: it sets how fast the time alone will run.
        leftMood = moodFactor(result.state.emotion, hasUnspoken(needs), hurt > 0);
        // Their words answer whatever she said first.
        bids = bidAnswered(bids);
        // Whether what she does is moving anything (`shared/checkin.ts`).
        const acted = (outcome.skillsWorked ?? 0) + (outcome.skillsFailed ?? 0) + (outcome.lookupsFound ?? 0) + (outcome.lookupsEmpty ?? 0) > 0
          || outcome.savedToMemory === true;
        stuck = noteExchange(stuck, result.state, acted);
        // Something she asked about because she did not know it: any answer that is not unkind
        // gives back more than wondering cost (`shared/wonder.ts`).
        const answer = answeredWonder(wonder, now());
        wonder = answer.wonder;
        if (answer.pays !== null && outcome.manner !== 'mean') {
          result.state = nudge(result.state, answer.pays, ANSWER_PAYS);
          result.emotionChanged = result.state.emotion !== before.emotion;
          say(`emotion: they answered what she wondered (${answer.pays} +${ANSWER_PAYS})`);
        }
        // Their answer to something she asked about them, or did not know, is new for that part.
        // Power is only ever freshened by a skill.
        if (answer.pays === 'courage' || answer.pays === 'wisdom') freshened([answer.pays], 'they answered her question');
      }
      // What is new, whatever kind of event this was (`shared/restless.ts`).
      const failedNow = new Set((tools?.failed ?? []).map((f) => f.tool));
      const worked = (tools?.worked ?? []).filter((t) => !failedNow.has(t));
      const skills = skillsWorked(restless, worked, now());
      restless = skills.restless;
      if (skills.fresh.length > 0) say(`restless: new for power (${restless.why.power})`);
      const found = worked.filter((t) => FINDING.has(t));
      if (found.length > 0) freshened(['wisdom'], `found something: ${found.join(', ')}`);
      bondMoved(result.loveDelta);
      persist(result.state);
      say(`emotion: ${describe(result.state)}  (love ${result.loveDelta >= 0 ? '+' : ''}${result.loveDelta}; ${result.events.map((e) => e.name).join(', ') || 'no events'})`);
      return result;
    },
    reset() {
      const fresh = drift(newNavi(), now());
      manner = EMPTY_MANNER;
      spokeAt = null;
      needs = [];
      usualMs = DEFAULT_USUAL_MS;
      leftMood = 1;
      bids = NO_BIDS;
      stuck = NOT_STUCK;
      wonder = NOT_WONDERING;
      hurt = 0;
      restless = NOT_RESTLESS;
      persist(fresh);
      return fresh;
    },
    manner() {
      read();
      return manner;
    },
    spokeAt() {
      read();
      return spokeAt;
    },
    bids() {
      read();
      return rolled(bids, now());
    },
    bidMade() {
      const state = read();
      bids = bidMade(bids, now());
      persist(state);
    },
    bidAnswered() {
      const state = read();
      bids = bidAnswered(bids);
      persist(state);
    },
    bidLapsed(wasPresent) {
      const state = read();
      const lapsed = bidLapsed(bids, wasPresent);
      bids = lapsed.bids;
      if (lapsed.cost === 0) return load();
      const loveScore = Math.max(-1000, state.loveScore - lapsed.cost);
      bondMoved(loveScore - state.loveScore);
      // Left unanswered is a bad way to be left: her time alone runs faster for it.
      leftMood = Math.max(leftMood, moodFactor(state.emotion, true));
      persist({ ...state, loveScore, relationshipLevel: deriveRelationship(loveScore) });
      say(`emotion: a bid went unanswered (${bids.unanswered} in a row; love -${lapsed.cost})`);
      return load();
    },
    wasHit(did) {
      // A hurt still held against them makes this blow a second one: it shakes her, not only puzzles her.
      const result = evaluate(read(), { hit: did, ...(hurt > 0 ? { hitAgain: true } : {}) }, now(), hold());
      hurt = hurtMore(hurt);
      bondMoved(result.loveDelta);
      // Hit and left is a bad way to be left.
      leftMood = Math.max(leftMood, moodFactor(result.state.emotion, hasUnspoken(needs), true));
      persist(result.state);
      say(`emotion: ${describe(result.state)}  (hit, ${did}; love ${result.loveDelta}; ${result.events.map((e) => e.name).join(', ')})`);
      return load();
    },
    answeredHit(did) {
      const result = evaluate(read(), { hitAnswer: did }, now(), hold());
      bondMoved(result.loveDelta);
      persist(result.state);
      say(`emotion: ${describe(result.state)}  (answered a hit, ${did}; love ${result.loveDelta}; ${result.events.map((e) => e.name).join(', ')})`);
      return load();
    },
    hurt() {
      read();
      return hurt;
    },
    touched(loveDelta) {
      const state = read();
      // A touch she leaned into is a kindness.
      if (loveDelta > 0) hurt = hurtLess(hurt);
      const loveScore = Math.max(-1000, Math.min(1000, state.loveScore + loveDelta));
      if (loveScore === state.loveScore) { persist(state); return load(); }
      bondMoved(loveScore - state.loveScore);
      persist({ ...state, loveScore, relationshipLevel: deriveRelationship(loveScore) });
      say(`emotion: touched (love ${loveDelta >= 0 ? '+' : ''}${loveDelta})`);
      return load();
    },
    checkIn() {
      read();
      return mayCheckIn(stuck, now(), spokeAt);
    },
    checkedIn(dimension) {
      const state = read();
      stuck = checkedIn(stuck, dimension, now());
      persist(state);
    },
    mayWonder() {
      read();
      return mayWonder(wonder, now());
    },
    wonder(dimension) {
      const state = nudge(read(), dimension, WONDER_DIP);
      wonder = wondered(wonder, dimension, now());
      persist(state);
      say(`emotion: she wonders (${dimension} ${WONDER_DIP})`);
      return load();
    },
    unwonder() {
      const state = read();
      if (wonder.open === null) return;
      const dimension = wonder.open.dimension;
      wonder = unwondered(wonder);
      persist(nudge(state, dimension, -WONDER_DIP));
    },
    atTheMac(ms) {
      const state = read();
      const before = new Set(restlessAbout(restless));
      restless = atTheMac(restless, ms);
      for (const p of restlessAbout(restless)) if (!before.has(p)) say(`restless: about ${p} (${describeRestless(restless)[PARTS.indexOf(p)]})`);
      persist(state);
    },
    newMemory(text) {
      const state = read();
      // Something she read is new to know, not new about them.
      // What she read she found while playing, which clears Wisdom; a memory about them sets both back.
      const kept = `kept "${text.replace(/\s+/g, ' ').slice(0, 60)}"`;
      if (isRead(text)) freshened(['wisdom'], kept, true);
      else freshened(['courage', 'wisdom'], kept);
      persist(state);
    },
    played(moves, worked) {
      let state = read();
      for (const d of ['courage', 'wisdom', 'power'] as const) if (moves[d] !== 0) state = nudge(state, d, moves[d]);
      const skills = skillsWorked(restless, worked, now());
      restless = skills.restless;
      if (skills.fresh.length > 0) say(`restless: new for power (${restless.why.power})`);
      const found = worked.filter((t) => FINDING.has(t));
      if (found.length > 0) freshened(['wisdom'], `found something while playing: ${[...new Set(found)].join(', ')}`, true);
      persist(state);
      say(`emotion: played (C ${moves.courage}, W ${moves.wisdom}, P ${moves.power}) ${describe(state)}`);
      return load();
    },
    restless() {
      read();
      return { about: restlessAbout(restless), lines: describeRestless(restless) };
    },
    restlessBid() {
      read();
      return restlessBid(restless, now());
    },
    restlessSaid(part) {
      const state = read();
      restless = restlessSaid(restless, part, now());
      persist(state);
    },
    absence() {
      read();
      if (spokeAt === null) return null;
      const gapMs = now() - spokeAt;
      return { gapMs, long: isLongGap(gapMs, usualMs) };
    },
    needs() {
      read();
      needs = current(needs, now());
      return needs;
    },
  };
}
