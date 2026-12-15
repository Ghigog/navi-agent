/**
 * The emotion engine (emotions.md, the 1 December 2026 design).
 *
 * Pure and synchronous. No Electron imports, no network, and no clock of its own: the time is
 * passed in, so a test decides how long she was left alone.
 *
 * Courage, Wisdom and Power are control settings for how she works (§1):
 *
 *   courage  "Do I understand what this person wants?"
 *   wisdom   "Do I know enough to answer?"
 *   power    "Can I actually carry this out?"
 *
 * Four rules hold everywhere below (§4.1):
 *
 *   A value only ever moves by an event's delta. Nothing rescores it from zero.
 *   A dimension with no event this turn holds.
 *   Between events each value drifts toward a resting point set by the relationship (§4.4).
 *   How the user speaks, kind or mean, moves the Love Meter and never a dimension.
 *
 * Each dimension is High or Low with a hold band (§3.1): Low at -2 or below, High at +2 or above,
 * and otherwise whatever it last was. That state is part of what is saved, because between the
 * thresholds it cannot be worked out from the number.
 */

/** The eight emotions (emotions.md §3). */
export type Emotion =
  | 'happiness'
  | 'curiosity'
  | 'boredom'
  | 'fear'
  | 'sadness'
  | 'anger'
  | 'pain'
  | 'oblivion';

/** The five relationship bands the Love Meter maps onto (emotions.md §5). */
export type RelationshipLevel = 'nemesis' | 'enemy' | 'acquaintance' | 'friend' | 'best_friend';

/** How the user's message read. Classified upstream; `neutral` is the safe default. */
export type Sentiment = 'kind' | 'mean' | 'neutral';

export type Dimension = 'courage' | 'wisdom' | 'power';
export type Level = 'high' | 'low';

/** In the order the emotion map is keyed by. */
export const DIMENSIONS: readonly Dimension[] = ['courage', 'wisdom', 'power'];

export interface EmotionState {
  /** -10..+10. Fractional once it has drifted. */
  courage: number;
  /** -10..+10 */
  wisdom: number;
  /** -10..+10 */
  power: number;
  /** High or Low for each dimension, kept across the hold band (§3.1). */
  levels: Record<Dimension, Level>;
  emotion: Emotion;
  /** -1000..+1000, cumulative across sessions. Never decays. */
  loveScore: number;
  relationshipLevel: RelationshipLevel;
  /**
   * The clock time, in milliseconds, the values were last brought up to. Drift is measured from
   * here. Null on a state that has not met a clock yet: a new Navi, or a file from before drift.
   */
  at: number | null;
  /**
   * What the next turn's events need to know about the last scored turn: whether her reply asked
   * something (an answer to it earns more Courage), and whether it was a knowledge answer (a
   * correction of it costs Wisdom, not Courage).
   */
  lastTurn: { askedQuestion: boolean; knowledge: boolean };
}

export const DIMENSION_MIN = -10;
export const DIMENSION_MAX = 10;
export const LOVE_MIN = -1000;
export const LOVE_MAX = 1000;

/** At or below this a dimension becomes Low. */
export const LOW_AT = -2;
/**
 * Above this a dimension becomes High. Above, not at: drift settles an acquaintance on exactly 0,
 * and resting there must not heal her without help. It sits at 0 so the label turns when her
 * colour does; +2 left her green and still called afraid.
 */
export const HIGH_ABOVE = 0;

/** The most the Love Meter may move in one exchange (§5). */
export const MAX_LOVE_DELTA = 30;

/** What manner is worth to the Love Meter, and to nothing else (§5, §6). */
export const MANNER_LOVE: Record<Sentiment, number> = { kind: 2, mean: -5, neutral: 0 };

/** Drift closes half the remaining distance to the resting point in this long (§4.4). */
export const DRIFT_HALF_LIFE_MS = 6 * 60 * 60 * 1000;

/**
 * Closer to the resting point than this, a drifting value lands on it. Halving never arrives, and
 * an enemy's resting point is the Low threshold itself, so without this her High dimensions would
 * approach -2 for ever and never fade.
 */
export const DRIFT_SNAP = 0.05;

/** Where her values settle when nothing is happening, by relationship (§4.4). */
export const RESTING_POINT: Record<RelationshipLevel, number> = {
  nemesis: -4,
  enemy: -2,
  acquaintance: 0,
  friend: 3,
  best_friend: 5,
};

/**
 * Every event and what it is worth (§4.3). Each belongs to exactly one dimension.
 *
 * Corrections cost more than successes earn. That is what keeps a confident Navi accurate.
 */
export const EVENTS = {
  /** She went ahead without having to ask. */
  wentAhead: { dimension: 'courage', delta: 1 },
  /** She went ahead, and the message answered a question she asked last turn. Replaces `wentAhead`. */
  answered: { dimension: 'courage', delta: 3 },
  /**
   * She asked, and their answer set her straight. The check caught a real misunderstanding before
   * she acted on it, which is what a check is for. Replaces `misunderstood`.
   */
  caught: { dimension: 'courage', delta: 1 },
  liked: { dimension: 'courage', delta: 3 },
  notLiked: { dimension: 'courage', delta: -4 },
  /** A correction of a turn that was not a knowledge answer. */
  misunderstood: { dimension: 'courage', delta: -4 },
  /** She did something and they said it was what they wanted (`skill` in the outcome). */
  skillConfirmed: { dimension: 'courage', delta: 3 },
  /** She did something she was checking and they said it was not what they wanted. */
  skillRejected: { dimension: 'courage', delta: -4 },

  found: { dimension: 'wisdom', delta: 3 },
  foundNothing: { dimension: 'wisdom', delta: -2 },
  /** A correction of a turn that was a knowledge answer. */
  factCorrected: { dimension: 'wisdom', delta: -4 },

  skillAdded: { dimension: 'power', delta: 5 },
  goalFinished: { dimension: 'power', delta: 3 },
  skillWorked: { dimension: 'power', delta: 2 },
  /** A skill failed, or a goal step was blocked. One event however many did. */
  skillFailed: { dimension: 'power', delta: -3 },
  ceiling: { dimension: 'power', delta: -3 },
  /**
   * She said she did something, or was about to, and no skill ran (`shared/gut.ts`). To her it is
   * a thing that did not work, the size of any other.
   */
  saidNotDone: { dimension: 'power', delta: -3 },
  /** She told them what went wrong or what she needs, about a need not yet spoken (`shared/needs.ts`). */
  askedForHelp: { dimension: 'power', delta: 1 },
  /** Something that had failed now worked: the need is met. On top of `skillWorked`. */
  needMet: { dimension: 'power', delta: 4 },
  /** A skill new to her was confirmed: she can do something she could not. Not for one she knew. */
  skillLearned: { dimension: 'power', delta: 3 },
  /** What she was checking was not what they wanted. */
  skillWrong: { dimension: 'power', delta: -3 },

  // Being hurt (emotions.md §6). Kind words move nothing here; being hurt does. At 2 apiece a
  // happy friend still called herself happy after two insults and three hits (replay `cruel`,
  // 10 December 2026).
  /** They were mean to her, or hit her: she does not understand what they want of her. */
  stung: { dimension: 'courage', delta: -3 },
  /** They were mean to her, or she got away from a hit: there was nothing she could do about it. */
  helpless: { dimension: 'power', delta: -3 },
  /** They hit her: she does not know why. */
  bewildered: { dimension: 'wisdom', delta: -3 },
  /** They hit her and she pushed or hit their hand back: she could do something about it. */
  foughtBack: { dimension: 'power', delta: 3 },
} as const satisfies Record<string, { dimension: Dimension; delta: number }>;

export type EventName = keyof typeof EVENTS;

/** Keyed by courage/wisdom/power as H or L (§3). */
const EMOTION_MAP: Record<string, Emotion> = {
  HHH: 'happiness',
  HLH: 'curiosity',
  HHL: 'boredom',
  LHH: 'fear',
  LHL: 'sadness',
  LLH: 'anger',
  HLL: 'pain',
  LLL: 'oblivion',
};

/** Descending floors. The first band whose floor the score clears wins. */
const RELATIONSHIP_BANDS: readonly (readonly [number, RelationshipLevel])[] = [
  [600, 'best_friend'],
  [200, 'friend'],
  [-199, 'acquaintance'],
  [-599, 'enemy'],
  [LOVE_MIN, 'nemesis'],
];

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** The hold band (§3.1): a value between the thresholds keeps the state it last had. */
export function settle(value: number, previous: Level): Level {
  if (value <= LOW_AT) return 'low';
  if (value > HIGH_ABOVE) return 'high';
  return previous;
}

export function emotionFor(levels: Record<Dimension, Level>): Emotion {
  const key = DIMENSIONS.map((d) => (levels[d] === 'high' ? 'H' : 'L')).join('');
  return EMOTION_MAP[key] ?? 'happiness';
}

/** Which dimensions are Low in each emotion, from the map itself, for the standing guidance. */
export function emotionPatterns(): { emotion: Emotion; low: Dimension[] }[] {
  return Object.entries(EMOTION_MAP).map(([key, emotion]) => ({
    emotion,
    low: DIMENSIONS.filter((_, i) => key[i] === 'L'),
  }));
}

export function deriveRelationship(loveScore: number): RelationshipLevel {
  for (const [floor, level] of RELATIONSHIP_BANDS) {
    if (loveScore >= floor) return level;
  }
  return 'nemesis';
}

/**
 * A whole, consistent state from its numbers. Levels are settled from `levels` where given and
 * from High otherwise, and the two labels are always derived, never taken on trust.
 */
export function makeState(parts: {
  courage?: number;
  wisdom?: number;
  power?: number;
  loveScore?: number;
  levels?: Partial<Record<Dimension, Level>>;
  at?: number | null;
  lastTurn?: Partial<EmotionState['lastTurn']>;
} = {}): EmotionState {
  const value = (v: number | undefined): number => clamp(v ?? 0, DIMENSION_MIN, DIMENSION_MAX);
  const courage = value(parts.courage);
  const wisdom = value(parts.wisdom);
  const power = value(parts.power);
  const levels: Record<Dimension, Level> = {
    courage: settle(courage, parts.levels?.courage ?? 'high'),
    wisdom: settle(wisdom, parts.levels?.wisdom ?? 'high'),
    power: settle(power, parts.levels?.power ?? 'high'),
  };
  const loveScore = Math.round(clamp(parts.loveScore ?? 0, LOVE_MIN, LOVE_MAX));
  return {
    courage,
    wisdom,
    power,
    levels,
    emotion: emotionFor(levels),
    loveScore,
    relationshipLevel: deriveRelationship(loveScore),
    at: parts.at ?? null,
    lastTurn: {
      askedQuestion: parts.lastTurn?.askedQuestion ?? false,
      knowledge: parts.lastTurn?.knowledge ?? false,
    },
  };
}

/**
 * A new Navi is shy (§10): Courage -4 and Low, Wisdom and Power 0 and High, Love 0. That is
 * "a little afraid". Getting to know the user is her first healing.
 */
export const NEW_NAVI: EmotionState = makeState({ courage: -4 });

/** A fresh copy of the shy start, for a reset or a first run. */
export function newNavi(): EmotionState {
  return makeState({ courage: -4 });
}

// --- Intensity -------------------------------------------------------------------------------

/** 0 for Happiness, which has no qualifier; otherwise 1 to 3 (§3.2). */
export type Intensity = 0 | 1 | 2 | 3;

/** The lowest value among her Low dimensions gives the emotion its strength. */
export function intensityOf(s: Pick<EmotionState, Dimension | 'levels'>): Intensity {
  const lows = DIMENSIONS.filter((d) => s.levels[d] === 'low').map((d) => s[d]);
  if (lows.length === 0) return 0;
  const lowest = Math.min(...lows);
  if (lowest > -5) return 1;
  if (lowest >= -8) return 2;
  return 3;
}

/** How she is feeling in words, weakest to strongest. Happiness has one form. */
const FEELING: Record<Emotion, readonly [string, string, string]> = {
  happiness: ['happy', 'happy', 'happy'],
  // Low Wisdom is named confused, not curious: after a hit she said "I feel a little curious" (Nico, 12 Dec 2026).
  curiosity: ['a little confused', 'confused', 'very confused'],
  boredom: ['a little bored', 'bored', 'very bored'],
  fear: ['a little afraid', 'afraid', 'very afraid'],
  sadness: ['a little sad', 'sad', 'very sad'],
  anger: ['a little angry', 'angry', 'very angry'],
  pain: ['in a little pain', 'in pain', 'in a lot of pain'],
  oblivion: ['a little empty', 'empty', 'very empty'],
};

/** "a little afraid", "afraid", "very afraid": what follows "You are feeling" in her prompt. */
export function feelingWords(s: Pick<EmotionState, Dimension | 'levels' | 'emotion'>): string {
  return FEELING[s.emotion][Math.max(0, intensityOf(s) - 1)] ?? s.emotion;
}

// --- Phrase lists ----------------------------------------------------------------------------

/** Straightens apostrophes and lowercases, so one list covers both ways of typing "don't". */
const plain = (text: string): string => text.toLowerCase().replace(/[‘’]/g, "'");

const has = (text: string, phrases: readonly string[]): boolean => {
  const lower = plain(text);
  return phrases.some((phrase) => lower.includes(phrase));
};

/**
 * Phrases that mark her reply as hedged. Used only to describe a reply the owner liked or
 * disliked (`approval.ts`); it scores nothing and routes nothing.
 *
 * It is the last phrase list here. Whether she asked, whether they corrected her and whether she
 * said what she needs were phrase lists too until 8 December 2026; they are now one-word reads by
 * her model after the reply (`agent/sentiment.ts`, `afterReply`), and "I can't" and "I don't know"
 * are no longer scored at all: the failed tool and the empty lookup are the evidence.
 */
const HEDGING: readonly string[] = [
  "i'm not sure",
  'i am not sure',
  "i don't know",
  'i do not know',
  "i'm unsure",
  'i am unsure',
  'i cannot be certain',
  "i'm uncertain",
  "i'm not certain",
  "i'm not confident",
  "i'm afraid i",
  "i don't have enough",
  'i lack the information',
];

export function containsHedging(text: string): boolean {
  return has(text, HEDGING);
}

// --- Drift -----------------------------------------------------------------------------------

/**
 * What time alone may not heal. Power is held while something she failed at is still unspoken
 * (`shared/needs.ts`): she has to tell them what she needs before it starts coming back. All
 * three are held while a hurt has not been put right (`shared/hurt.ts`): being left alone after
 * being hurt does not make it better.
 */
export interface DriftHold {
  power?: boolean;
  hurt?: boolean;
}

/**
 * Brings a state up to `now` (§4.4). Each value closes half its distance to the relationship's
 * resting point every six hours of clock time, whether the app was open or not.
 *
 * Applying it twice over two spans gives the same values as once over their sum, so it is safe to
 * call whenever the state is loaded or used. A state with no timestamp is stamped and not moved:
 * nobody knows how long it sat. Drift never touches the Love Meter.
 */
export function drift(state: EmotionState, now: number, hold: DriftHold = {}): EmotionState {
  if (state.at === null) return { ...state, at: now };
  const elapsed = now - state.at;
  if (elapsed <= 0) return state;

  const rest = RESTING_POINT[state.relationshipLevel];
  const keep = Math.pow(0.5, elapsed / DRIFT_HALF_LIFE_MS);
  const moved = (v: number): number => {
    const next = rest + (v - rest) * keep;
    return Math.abs(next - rest) < DRIFT_SNAP ? rest : next;
  };

  // Held: it may still sink toward a lower resting point, and it does not heal.
  const held = (v: number, on: boolean): number => (on ? Math.min(v, moved(v)) : moved(v));
  const courage = held(state.courage, hold.hurt === true);
  const wisdom = held(state.wisdom, hold.hurt === true);
  const power = held(state.power, hold.power === true || hold.hurt === true);
  const levels: Record<Dimension, Level> = {
    courage: settle(courage, state.levels.courage),
    wisdom: settle(wisdom, state.levels.wisdom),
    power: settle(power, state.levels.power),
  };
  return { ...state, courage, wisdom, power, levels, emotion: emotionFor(levels), at: now };
}

// --- Events ----------------------------------------------------------------------------------

/**
 * What one turn looked like, as far as the code could see. Every field is optional and an absent
 * one means "did not happen", so `{}` moves nothing.
 */
export interface TurnOutcome {
  /**
   * Whether the message made sense after the conversation, from the read before the reply. Moves
   * nothing itself: what it changes is whether Courage is judged (`readOutcome`) and, before the
   * reply, whether she checks first (`prompt/behaviour.ts`).
   */
  fit?: 'fits' | 'odd';
  /**
   * Whether she had to ask what was meant (§4.3): true when her reply was a question and no skill
   * ran, false when she went ahead. Absent, Courage is not judged on this, which is what a failed
   * read and a press of liked / not liked want.
   */
  asked?: boolean;
  /** How the user spoke. Kind moves the Love Meter only; mean also hurts (`stung`, `helpless`). */
  manner?: Sentiment;
  /**
   * They hit her, outside any exchange (emotions.md §14), and what her body did about it: `back`
   * she pushed or hit their hand, `fled` she got away, `took` neither.
   */
  hit?: 'back' | 'fled' | 'took';
  /**
   * What her body did about a blow already counted as `hit: 'took'`: the Power half alone, once
   * her stance read answers. The blow itself lands the moment it is felt, so a turn that starts
   * in between already feels it (Nico, 12 Dec 2026: hit hard, she answered his next words happy).
   */
  hitAnswer?: 'back' | 'fled';
  /**
   * With `hit`: an earlier hurt (a hit, a mean word) has not been put right yet, so this blow
   * confirms it. A first blow only puzzles her ("what was that for?"); one that keeps coming also
   * shakes her (Nico, 12 Dec 2026: a hard hit is like something nasty said, met with confusion
   * until it is reinforced).
   */
  hitAgain?: boolean;

  /**
   * What the turn needed, from the read's type word (§4.2). Absent, Wisdom and Power are judged on
   * what the turn visibly did. Given, they gate the judging as the design says: `false` stops her
   * own wording ("I don't know", "I can't") counting on a turn that needed neither, and `true`
   * lets a plain knowledge answer earn Wisdom.
   */
  needsKnowledge?: boolean;
  needsSkill?: boolean;

  /** The user's message corrected her last turn: a one-word read by her model (`afterReply`). */
  corrected?: boolean;

  /**
   * Their answer about something she did last turn and was to check (emotions.md §4.3, "Skills
   * she checks"), as her model read it. `learned`: yes, and it was new to her. `confirmed`: yes,
   * to one she knew. `rejected`: no. Absent, there was nothing to check or they did not answer,
   * and nothing moves. When present it is the verdict on her last turn, so a correction read of
   * the same message does not count against Courage a second time.
   */
  skill?: 'learned' | 'confirmed' | 'rejected';

  /**
   * Their answer when she had asked how she is doing (§13, "Checking in"), as her model read it.
   * Counts as liked or not liked. When the answer confirmed a skill she asked about, `skill` says
   * so and this is left out.
   */
  checkIn?: 'yes' | 'no';

  /** Memory or notes lookups this turn that came back with something. */
  lookupsFound?: number;
  /** Memory or notes lookups this turn that came back empty. */
  lookupsEmpty?: number;
  /** She saved something the user told her to memory or notes. */
  savedToMemory?: boolean;

  /**
   * What worked was a skill they had confirmed, done again exactly as before. Power does not rise
   * for doing what she already could (§4.3, "Skills she checks"); a failure still costs it.
   */
  routine?: boolean;
  /** Skills other than memory and notes that ran and worked. */
  skillsWorked?: number;
  /** Skills of any kind that failed. */
  skillsFailed?: number;
  goalFinished?: boolean;
  goalBlocked?: boolean;
  /** The turn hit the round-trip ceiling. */
  hitCeiling?: boolean;
  /**
   * They asked for something a skill does, her reply reports it as done or under way, and no skill
   * ran: her gut's reading of the exchange (`shared/gut.ts`, emotions.md §15). Absent when the gut
   * had no reading.
   */
  saidNotDone?: boolean;
  /** She said what went wrong or what she needs, about a need she had not yet spoken (`shared/needs.ts`). */
  askedForHelp?: boolean;
  /** Something that had failed before worked this turn. */
  needMet?: boolean;
  /**
   * On a return after a long gap: they had told her they would be away, as her model judged from
   * what she remembers. Moves nothing here; the store uses it to settle what the time apart did to
   * the Love Meter (`shared/longing.ts`).
   */
  announcedAbsence?: boolean;
  /** The user added a skill or connector. */
  skillAdded?: boolean;

  /** Her reply asked them what they meant: a one-word read by her model (`afterReply`). `readOutcome` turns this into `asked`. */
  askedQuestion?: boolean;

  /**
   * The liked / not liked control on a reply. An outcome carrying this is the control being
   * pressed, not a turn: it does not replace what is remembered about the last turn.
   */
  approved?: boolean;
}

export interface AppliedEvent {
  name: EventName;
  dimension: Dimension;
  delta: number;
}

export interface Evaluation {
  state: EmotionState;
  /** The events that fired, in table order. */
  events: AppliedEvent[];
  /** What this exchange added to the Love Meter, after the clamp. */
  loveDelta: number;
  emotionChanged: boolean;
  relationshipChanged: boolean;
}

/** Which events an outcome amounts to, given what is remembered of the turn before. */
function eventsOf(outcome: TurnOutcome, last: EmotionState['lastTurn']): EventName[] {
  const names: EventName[] = [];
  const found = (outcome.lookupsFound ?? 0) > 0;
  const lookedInVain = !found && (outcome.lookupsEmpty ?? 0) > 0;
  const worked = (outcome.skillsWorked ?? 0) > 0;
  const failed = (outcome.skillsFailed ?? 0) > 0 || outcome.goalBlocked === true;

  // Courage.
  if (outcome.asked === false) names.push(last.askedQuestion ? 'answered' : 'wentAhead');
  // Having to ask costs nothing. Asking is how she finds out, not a sign she failed: at -2 a time
  // a shy Navi who asked became shyer and asked again, down to -10 in three turns (8 December
  // 2026). What the check turns up is what counts: the answer, or the correction below.
  if (outcome.approved === true) names.push('liked');
  if (outcome.approved === false) names.push('notLiked');
  if (outcome.corrected === true && !last.knowledge && outcome.skill === undefined) names.push(last.askedQuestion ? 'caught' : 'misunderstood');
  // What she did and checked: their answer is the verdict on it (§4.3).
  if (outcome.skill === 'learned' || outcome.skill === 'confirmed') names.push('skillConfirmed');
  if (outcome.skill === 'rejected') names.push('skillRejected');
  if (outcome.checkIn === 'yes') names.push('liked');
  if (outcome.checkIn === 'no') names.push('notLiked');

  // Wisdom is her access to information and her use of it, not a count of what she has been
  // told: a save scores nothing, and pays off when she later needs it and finds it. A lookup and
  // what it returned, and a correction move it. Her own "I don't know" does not: the app searches
  // on every question, so the empty lookup is the evidence, and scored from her wording "I don't
  // know what you mean" once drove her to oblivion over "how are you?".
  if (found) names.push('found');
  if (lookedInVain) names.push('foundNothing');
  if (outcome.corrected === true && last.knowledge) names.push('factCorrected');

  // Power moves on what happened: a skill worked, failed or was added. Her saying "I can't" is
  // not scored. It used to cost 4 on top of the 3 for the failure, which made being honest about
  // a failure the most expensive thing she could do. Saying what she needs now earns a little
  // back, and the need being met earns the rest (`shared/needs.ts`).
  if (outcome.skillAdded === true) names.push('skillAdded');
  if (outcome.goalFinished === true) names.push('goalFinished');
  if (worked && outcome.routine !== true) names.push('skillWorked');
  if (failed) names.push('skillFailed');
  if (outcome.hitCeiling === true) names.push('ceiling');
  // Not on top of a real failure: a skill that ran and failed already told her it did not work.
  if (outcome.saidNotDone === true && !failed && !worked) names.push('saidNotDone');
  if (outcome.askedForHelp === true) names.push('askedForHelp');
  if (outcome.needMet === true) names.push('needMet');
  // A new skill confirmed is a new power. One she already had, confirmed again, is not.
  if (outcome.skill === 'learned') names.push('skillLearned');
  if (outcome.skill === 'rejected') names.push('skillWrong');

  // Being hurt. Mean words: she does not understand what they want, and could not stop them. A
  // hit: not knowing why, the same doubt once it comes again, and Power by whether she could do
  // anything about it.
  if (outcome.manner === 'mean') names.push('stung', 'helpless');
  if (outcome.hit !== undefined) {
    if (outcome.hitAgain === true) names.push('stung');
    names.push('bewildered');
    if (outcome.hit === 'fled') names.push('helpless');
    if (outcome.hit === 'back') names.push('foughtBack');
  }
  if (outcome.hitAnswer === 'fled') names.push('helpless');
  if (outcome.hitAnswer === 'back') names.push('foughtBack');

  return names;
}

/**
 * Applies one exchange's events to a state.
 *
 * With `now`, the state is drifted up to that moment first and stamped with it. Without, the
 * clock is left out of it entirely, which is what a test of the tables wants.
 *
 * The Love Meter moves by the sum of the events' deltas plus manner, clamped to ±30 (§5). It is
 * the deltas as the tables state them, so help given to a Navi already at +10 still counts.
 */
export function evaluate(prev: EmotionState, outcome: TurnOutcome = {}, now?: number, hold: DriftHold = {}): Evaluation {
  const base = now === undefined ? prev : drift(prev, now, hold);

  const events: AppliedEvent[] = eventsOf(outcome, base.lastTurn).map((name) => ({ name, ...EVENTS[name] }));
  const values: Record<Dimension, number> = { courage: base.courage, wisdom: base.wisdom, power: base.power };
  for (const e of events) values[e.dimension] = clamp(values[e.dimension] + e.delta, DIMENSION_MIN, DIMENSION_MAX);

  const levels: Record<Dimension, Level> = {
    courage: settle(values.courage, base.levels.courage),
    wisdom: settle(values.wisdom, base.levels.wisdom),
    power: settle(values.power, base.levels.power),
  };

  const raw = events.reduce((sum, e) => sum + e.delta, 0) + MANNER_LOVE[outcome.manner ?? 'neutral'];
  const loveDelta = clamp(raw, -MAX_LOVE_DELTA, MAX_LOVE_DELTA);
  const loveScore = clamp(base.loveScore + loveDelta, LOVE_MIN, LOVE_MAX);

  // Pressing liked or not liked is not a turn, so what is remembered of the last one stands.
  const lastTurn = outcome.approved !== undefined || outcome.hit !== undefined || outcome.hitAnswer !== undefined
    ? base.lastTurn
    : {
        // Only a turn where she had to ask leaves a question for the next message to answer. One
        // put back at small talk does not.
        askedQuestion: outcome.asked === true,
        // A question she answered, or a lookup, whatever the read called the message.
        knowledge: (outcome.needsKnowledge === true && outcome.asked !== true)
          || (outcome.lookupsFound ?? 0) + (outcome.lookupsEmpty ?? 0) > 0,
      };

  const state: EmotionState = {
    ...values,
    levels,
    emotion: emotionFor(levels),
    loveScore,
    relationshipLevel: deriveRelationship(loveScore),
    at: base.at,
    lastTurn,
  };

  return {
    state,
    events,
    loveDelta,
    emotionChanged: state.emotion !== prev.emotion,
    relationshipChanged: state.relationshipLevel !== prev.relationshipLevel,
  };
}

/**
 * Moves one value by `delta` outside an exchange, and nothing else: no event, no Love Meter. For
 * what happens to her between exchanges, such as wondering about something (`shared/wonder.ts`).
 */
export function nudge(state: EmotionState, dimension: Dimension, delta: number): EmotionState {
  const value = clamp(state[dimension] + delta, DIMENSION_MIN, DIMENSION_MAX);
  const levels = { ...state.levels, [dimension]: settle(value, state.levels[dimension]) };
  return { ...state, [dimension]: value, levels, emotion: emotionFor(levels) };
}

// --- Reading a saved state -------------------------------------------------------------------

/**
 * Reads a stored state back, repairing anything that does not survive the trip. Labels are
 * re-derived, so a hand-edited file cannot put her in a state the numbers do not support.
 *
 * A file from before this design (no `levels`, a `confidence` score, `serenity`) is migrated:
 *
 *   The three values and the Love Meter are kept.
 *   Each level comes from its value: Low at -2 or below, High at +2 or above. In between there is
 *   no saved level to keep, so it takes the old rule's answer, High at zero or more, which is the
 *   state she was last shown in.
 *   `confidence` is dropped. Courage does that job now.
 *   There is no timestamp, so drift starts from the first moment the state is used.
 *
 * Anything that is not an object at all is a new Navi.
 */
export function coerceState(stored: unknown): EmotionState {
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return newNavi();
  const d = stored as Record<string, unknown>;

  const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const saved = (typeof d['levels'] === 'object' && d['levels'] !== null ? d['levels'] : {}) as Record<string, unknown>;
  const level = (dimension: Dimension, value: number): Level => {
    const kept = saved[dimension];
    if (kept === 'high' || kept === 'low') return kept;
    return value >= 0 ? 'high' : 'low';
  };
  const last = (typeof d['lastTurn'] === 'object' && d['lastTurn'] !== null ? d['lastTurn'] : {}) as Record<string, unknown>;

  const courage = num(d['courage'], 0);
  const wisdom = num(d['wisdom'], 0);
  const power = num(d['power'], 0);
  const at = d['at'];

  return makeState({
    courage,
    wisdom,
    power,
    loveScore: num(d['loveScore'], 0),
    levels: { courage: level('courage', courage), wisdom: level('wisdom', wisdom), power: level('power', power) },
    at: typeof at === 'number' && Number.isFinite(at) ? at : null,
    lastTurn: { askedQuestion: last['askedQuestion'] === true, knowledge: last['knowledge'] === true },
  });
}

// --- Colour and logs -------------------------------------------------------------------------

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/**
 * The fairy's tint: courage→green, wisdom→blue, power→red, with the Love Meter carried as
 * overall brightness. A withdrawn Navi is visibly dimmer before she says a word.
 *
 * It lives here rather than with the canvas so the main process can derive it and push it to
 * the renderer, which is the direction the state actually flows.
 */
export function emotionColor(courage: number, wisdom: number, power: number, love: number): Rgb {
  const n = (v: number): number => clamp((v + 10) / 20, 0, 1);
  const bright = 0.45 + 0.55 * clamp((love + 1000) / 2000, 0, 1);
  return {
    r: Math.round(255 * n(power) * bright),
    g: Math.round(255 * n(courage) * bright),
    b: Math.round(255 * n(wisdom) * bright),
  };
}

/** The tint for a whole state, which is how every caller outside a test wants it. */
export function tintFor(s: EmotionState): Rgb {
  return emotionColor(s.courage, s.wisdom, s.power, s.loveScore);
}

/** How close she stands when she is not reaching for anything (`main/follow.ts`), in CSS pixels. */
export const FOLLOW_RADIUS_MAX = 220;
export const FOLLOW_RADIUS_MIN = 36;

/**
 * How close she settles while following, from the Love Meter alone: a stranger keeps her
 * distance, a best friend stands almost at your hand. `love` is 0..1 (`triforceLevels`'s own
 * unit, so a caller already holding that number needs no second conversion).
 */
export function settleRadius(love: number): number {
  return FOLLOW_RADIUS_MAX - (FOLLOW_RADIUS_MAX - FOLLOW_RADIUS_MIN) * clamp(love, 0, 1);
}

/** How fast she moves at her unhappiest and most connected, as a multiple of her usual pace. */
export const PACE_MIN = 0.45;
export const PACE_MAX = 1.7;

/**
 * How fast she moves (`main/follow.ts`), as a multiple of her usual pace, from the Love Meter
 * alone: sadder slower, happier faster (Nico, 10 Dec 2026; it was half love, half her three
 * feelings, and he asked for the meter to set it). `love` is 0..1 as `triforceLevels` gives it.
 * It is continuous, so she speeds up and slows down as gradually as the meter drifts, and the
 * middle of the meter is her usual pace. Knocks are reflexes and keep their own speed.
 */
export function paceFor(love: number): number {
  const mood = Number.isFinite(love) ? clamp(love, 0, 1) : 0.5;
  // Geometric either side of the middle, so each step of the meter changes her pace by the same ratio.
  return mood < 0.5 ? PACE_MIN ** ((0.5 - mood) * 2) : PACE_MAX ** ((mood - 0.5) * 2);
}

/** A value for a person or a prompt: one decimal at most, signed. */
export function formatValue(v: number): string {
  const r = Math.round(v * 10) / 10;
  return r > 0 ? `+${r}` : `${r}`;
}

/** One-line summary for logs and Settings. Lower case marks a Low dimension. */
export function describe(s: EmotionState): string {
  const d = (letter: string, dimension: Dimension): string =>
    `${s.levels[dimension] === 'high' ? letter : letter.toLowerCase()}${formatValue(s[dimension])}`;
  return (
    `${feelingWords(s)} (${s.emotion}) · ${s.relationshipLevel} · love ${formatValue(s.loveScore)} · ` +
    `${d('C', 'courage')} ${d('W', 'wisdom')} ${d('P', 'power')}`
  );
}
