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
  /** She had to ask what was meant: her reply was a question and no skill ran. */
  hadToAsk: { dimension: 'courage', delta: -2 },
  liked: { dimension: 'courage', delta: 3 },
  notLiked: { dimension: 'courage', delta: -4 },
  /** A correction of a turn that was not a knowledge answer. */
  misunderstood: { dimension: 'courage', delta: -4 },

  found: { dimension: 'wisdom', delta: 3 },
  unknown: { dimension: 'wisdom', delta: -2 },
  foundNothing: { dimension: 'wisdom', delta: -2 },
  /** A correction of a turn that was a knowledge answer. */
  factCorrected: { dimension: 'wisdom', delta: -4 },

  skillAdded: { dimension: 'power', delta: 5 },
  goalFinished: { dimension: 'power', delta: 3 },
  skillWorked: { dimension: 'power', delta: 2 },
  /** A skill failed, or a goal step was blocked. One event however many did. */
  skillFailed: { dimension: 'power', delta: -3 },
  ceiling: { dimension: 'power', delta: -3 },
  /** The request needed a skill she lacks, or she said she can't. */
  cannot: { dimension: 'power', delta: -4 },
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

export const RELATIONSHIP_TONE: Record<RelationshipLevel, string> = {
  nemesis: 'You deeply mistrust this person. Cold and purely transactional.',
  enemy: 'You are guarded and curt. You will help, reluctantly.',
  acquaintance: 'Polite and friendly, but you do not assume closeness.',
  friend: 'Warm and personable. You speak like someone who genuinely likes them.',
  best_friend: 'Playful and openly fond. Light teasing is fine. This is your person.',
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
  curiosity: ['a little curious', 'curious', 'very curious'],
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
 * disliked (`approval.ts`); it scores nothing.
 *
 * This reads Navi's own finished output to score how it went. It does not route anything.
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

/** Phrases in her reply that say she could not do what was asked, costing Power. */
const CANNOT: readonly string[] = [
  "i can't do",
  "i can't help",
  "i can't access",
  "i can't see",
  "i can't open",
  'i cannot',
  "i'm not able to",
  'i am not able to',
  "i'm unable to",
  'i am unable to',
  "i don't have a way",
  "i don't have the ability",
  "i don't have a skill",
  "i don't have access",
];

/** Phrases in the user's message that correct her last turn (§4.3). */
const CORRECTION: readonly string[] = [
  'no, i meant',
  'no i meant',
  "that's not what i asked",
  'that is not what i asked',
  "that's not what i meant",
  'that is not what i meant',
  "that's not what i said",
  'not what i asked',
  'not what i meant',
  "i didn't ask",
  'i did not ask',
  'you misunderstood',
  "that's wrong",
  'that is wrong',
  "that's not right",
  'that is not right',
  "that's not correct",
  "that's incorrect",
  'that is incorrect',
  "you're wrong",
  'you are wrong',
  'you got that wrong',
  'you got it wrong',
];

export function containsHedging(text: string): boolean {
  return has(text, HEDGING);
}

/**
 * "I don't know" about a thing: "I don't know that.", "I don't have that information." Not "I
 * don't know what you mean" or "what to say", which are about the message, not about a fact.
 */
const DONT_KNOW = /\bi (?:don't|do not) (?:know\b(?! (?:what|how|if|whether) (?:you|to|that)\b)|have that information\b)/;

export function saysDontKnow(text: string): boolean {
  return DONT_KNOW.test(plain(text));
}

export function saysCannot(text: string): boolean {
  return has(text, CANNOT);
}

export function containsCorrection(text: string): boolean {
  return has(text, CORRECTION);
}

/**
 * Questions that are manners, not doubt: the closing offer on a greeting ("How can I help?",
 * "Anything else?") and asking after the user.
 */
const STOCK_QUESTION: readonly string[] = ['can i help', 'may i help', 'anything else', 'something else', 'what can i do for you', 'how are you'];

/** A request for the missing piece, phrased as an instruction rather than a question. */
const TELL_ME = /\b(tell me|let me know)\b[^.!?\n]*\b(what|which|who|where|when)\b/;

/** How a yes/no offer to do a named thing begins. She understood; she is proposing, not asking. */
const OFFER_START = /^(would you like me to|do you want me to|want me to|shall i|should i|can i|may i)\b/;

/**
 * Whether her reply asked the user something (§4.3). The rule:
 *
 *   Any sentence ending in "?" counts, wherever it is in the reply. She often asks and then adds
 *   a sentence ("Fix what? Tell me what needs fixing. 😊"), so the end of the reply is not enough.
 *   A stock closing question does not count ("How can I help you today?", "Is there anything
 *   else?", "How are you?").
 *   A yes/no offer to do a named thing does not count ("Would you like me to write a draft?",
 *   "Shall I save that?"). "What would you like me to fix?" is not an offer and does count.
 *
 *   "Tell me what…" and "Let me know which…" count without a question mark.
 *   An echo does not count: a sentence made only of words the user just said ("Silly?" back at
 *   "I think you're pretty silly") repeats them, it does not ask for anything.
 *
 * A turn where this is true and no skill ran is one where she had to ask; the message after it
 * may be the answer.
 */
export function asksQuestion(text: string, said = ''): boolean {
  // Asking without a question mark: "Please tell me what you are referring to."
  if (TELL_ME.test(plain(text))) return true;
  const theirs = new Set(plain(said).match(/[a-z0-9']+/g) ?? []);
  for (const match of plain(text).matchAll(/([^.!?\n]*)\?/g)) {
    const sentence = (match[1] ?? '').replace(/^[^a-z0-9]+/, '').trim();
    // A bare "?" or "??" asks nothing.
    if (sentence === '') continue;
    const words = sentence.match(/[a-z0-9']+/g) ?? [];
    if (words.length > 0 && words.every((word) => theirs.has(word))) continue;
    if (STOCK_QUESTION.some((phrase) => sentence.includes(phrase))) continue;
    if (OFFER_START.test(sentence)) continue;
    return true;
  }
  return false;
}

// --- Drift -----------------------------------------------------------------------------------

/**
 * Brings a state up to `now` (§4.4). Each value closes half its distance to the relationship's
 * resting point every six hours of clock time, whether the app was open or not.
 *
 * Applying it twice over two spans gives the same values as once over their sum, so it is safe to
 * call whenever the state is loaded or used. A state with no timestamp is stamped and not moved:
 * nobody knows how long it sat. Drift never touches the Love Meter.
 */
export function drift(state: EmotionState, now: number): EmotionState {
  if (state.at === null) return { ...state, at: now };
  const elapsed = now - state.at;
  if (elapsed <= 0) return state;

  const rest = RESTING_POINT[state.relationshipLevel];
  const keep = Math.pow(0.5, elapsed / DRIFT_HALF_LIFE_MS);
  const moved = (v: number): number => {
    const next = rest + (v - rest) * keep;
    return Math.abs(next - rest) < DRIFT_SNAP ? rest : next;
  };

  const courage = moved(state.courage);
  const wisdom = moved(state.wisdom);
  const power = moved(state.power);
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
  /** How the user spoke. Moves the Love Meter only. */
  manner?: Sentiment;

  /**
   * What the turn needed, from the read's type word (§4.2). Absent, Wisdom and Power are judged on
   * what the turn visibly did. Given, they gate the judging as the design says: `false` stops her
   * own wording ("I don't know", "I can't") counting on a turn that needed neither, and `true`
   * lets a plain knowledge answer earn Wisdom.
   */
  needsKnowledge?: boolean;
  needsSkill?: boolean;

  /** The user's message corrected her last turn (`containsCorrection`). */
  corrected?: boolean;

  /** Memory or notes lookups this turn that came back with something. */
  lookupsFound?: number;
  /** Memory or notes lookups this turn that came back empty. */
  lookupsEmpty?: number;
  /** She saved something the user told her to memory or notes. */
  savedToMemory?: boolean;

  /** Skills other than memory and notes that ran and worked. */
  skillsWorked?: number;
  /** Skills of any kind that failed. */
  skillsFailed?: number;
  goalFinished?: boolean;
  goalBlocked?: boolean;
  /** The turn hit the round-trip ceiling. */
  hitCeiling?: boolean;
  /** Her reply said she did not know it (`saysDontKnow`). */
  saidUnknown?: boolean;
  /** Her reply said she could not do it (`saysCannot`). */
  saidCannot?: boolean;
  /** The user added a skill or connector. */
  skillAdded?: boolean;

  /** Her reply asked something (`asksQuestion`). `readOutcome` turns this into `asked`. */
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
  if (outcome.asked === true) names.push('hadToAsk');
  if (outcome.approved === true) names.push('liked');
  if (outcome.approved === false) names.push('notLiked');
  if (outcome.corrected === true && !last.knowledge) names.push('misunderstood');

  // Wisdom is her access to information and her use of it, not a count of what she has been
  // told: a save scores nothing, and pays off when she later needs it and finds it. A lookup and
  // what it returned, a correction, and her own "I don't know" to a question move it. That last is
  // her admission, like "I can't" for Power. It is counted on questions only, and not on top of a
  // lookup that already said the same thing: scored on any reply, "I don't know what you mean"
  // once drove her to oblivion over "how are you?".
  if (found) names.push('found');
  if (lookedInVain) names.push('foundNothing');
  if (outcome.saidUnknown === true && outcome.needsKnowledge === true && !found && !lookedInVain) names.push('unknown');
  if (outcome.corrected === true && last.knowledge) names.push('factCorrected');

  // Power.
  // "Can you open Terminal?" reads as a question, not a request, so her "I can't" counts on either;
  // only chat is spared, where "I can't" is about nothing she was asked to do.
  const saidCannot = outcome.saidCannot === true && (outcome.needsSkill !== false || outcome.needsKnowledge === true);
  if (outcome.skillAdded === true) names.push('skillAdded');
  if (outcome.goalFinished === true) names.push('goalFinished');
  if (worked) names.push('skillWorked');
  if (failed) names.push('skillFailed');
  if (outcome.hitCeiling === true) names.push('ceiling');
  // Only her own "I can't" counts. A request answered in words alone ("write me a haiku") needed
  // no skill, and the read cannot tell those from requests that did.
  if (saidCannot) names.push('cannot');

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
export function evaluate(prev: EmotionState, outcome: TurnOutcome = {}, now?: number): Evaluation {
  const base = now === undefined ? prev : drift(prev, now);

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
  const lastTurn = outcome.approved !== undefined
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
