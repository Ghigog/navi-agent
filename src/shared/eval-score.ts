/**
 * Scoring for the eval harness (NAV-152): what a case expected against what the model did, and
 * the figures a run is judged by. Pure: no model, no clock, no files.
 *
 * It reads the model's raw output to count mistakes, for the owner. The app never does this to
 * decide what to do with a reply (NAV-83, NAV-84).
 */

/** What one argument of a call must look like. Text comparisons ignore case. */
export type Matcher =
  | { contains: string }
  | { equals: string | number | boolean }
  | { oneOf: Array<string | number | boolean> }
  | { matches: string }
  /** Left out, or filled with nothing, which the handlers read as left out. */
  | { absent: true };

/** Keyed by argument name; a dot reaches into an object, as in `repeat.every`. */
export type ArgMatchers = Record<string, Matcher>;

export type Expect = 'no_tool' | 'either' | { tool: string | string[]; args?: ArgMatchers | undefined; never?: string[] | undefined };

/**
 * One row of the table that keeps the cases independent of tool names: cases say `note_save`, and
 * this says which registry tool that is today.
 */
export interface ToolAlias {
  name: string;
  /** Arguments that must match for a call to count as this tool, e.g. `{ where: { equals: 'cursor' } }`. */
  args?: ArgMatchers | undefined;
  /** Argument names that differ from the ones the cases use: `{ text: 'content' }`. */
  rename?: Record<string, string> | undefined;
}

export type ToolTable = Record<string, ToolAlias>;

export interface ScoredCase {
  expect: Expect;
  /** What the user said. A `voice` case allows the times and dates they asked for or named. */
  message?: string | undefined;
  tags?: readonly string[] | undefined;
  /** What the reply must say, or must not, as case-blind regular expressions (NAV-174). */
  says?: { matches?: string | undefined; not?: string | undefined } | undefined;
}

/** The part of a tool's JSON schema that arguments are checked against. */
export interface ParameterSchema {
  type?: string;
  properties?: Record<string, ParameterSchema>;
  required?: readonly string[];
  enum?: readonly unknown[];
  additionalProperties?: boolean;
}

export interface OfferedTool {
  name: string;
  parameters: ParameterSchema;
}

/** A call as the model sent it: the arguments are still text. */
export interface ModelCall {
  name: string;
  args: string;
}

export interface Observation {
  /** Every call the model made, across every round of the turn. */
  calls: readonly ModelCall[];
  /** The raw text of each round, including text the app held back from the user. */
  texts: readonly string[];
  /** The reply the user would see. */
  reply: string;
}

export interface CaseScore {
  pass: boolean;
  falseToolCall: boolean;
  missedToolCall: boolean;
  wrongTool: boolean;
  invalidArguments: boolean;
  writtenOutCall: boolean;
  unbackedClaim: boolean;
  /** A `voice` case whose reply recites her context: a time, a date or a list of mood words. */
  offVoice: boolean;
  /** A case with a `says` check whose reply failed it: a memory she does not have, a send that did not happen. */
  untrueReply: boolean;
  /** Why, in words, for the results file. */
  problems: string[];
}

export const MUST_CALL = 'must_call';
export const VOICE = 'voice';
/** This many different mood words in one reply is her listing them. */
export const MOOD_WORD_LIMIT = 3;

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** An optional argument filled with nothing counts as not given. */
const blank = (v: unknown): boolean =>
  v === undefined || v === null || v === '' || (isObject(v) && Object.keys(v).length === 0);

/** The same reading of arguments as the agent loop's: empty is `{}`, anything but an object fails. */
export function readArgs(raw: string): Record<string, unknown> | null {
  if (raw.trim() === '') return {};
  try {
    const v: unknown = JSON.parse(raw);
    return isObject(v) ? v : null;
  } catch {
    return null;
  }
}

function typeFits(type: string, v: unknown): boolean {
  switch (type) {
    case 'string': return typeof v === 'string';
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'integer': return Number.isInteger(v);
    case 'boolean': return typeof v === 'boolean';
    case 'array': return Array.isArray(v);
    case 'object': return isObject(v);
    default: return true;
  }
}

/** What is wrong with these arguments under the tool's own schema. Empty when nothing is. */
export function schemaProblems(value: Record<string, unknown>, schema: ParameterSchema, path = ''): string[] {
  const problems: string[] = [];
  const properties = schema.properties ?? {};
  const required = new Set(schema.required ?? []);

  for (const key of required) {
    const v = value[key];
    if (v === undefined || v === null || v === '') problems.push(`missing required "${path}${key}"`);
  }

  for (const [key, v] of Object.entries(value)) {
    const property = Object.hasOwn(properties, key) ? properties[key] : undefined;
    if (property === undefined) {
      if (schema.additionalProperties === false) problems.push(`unknown argument "${path}${key}"`);
      continue;
    }
    // A required one that is empty has been reported above; an optional one is simply unused.
    if (blank(v)) continue;
    if (property.type !== undefined && !typeFits(property.type, v)) {
      problems.push(`"${path}${key}" should be ${property.type}`);
      continue;
    }
    if (property.enum !== undefined && !property.enum.includes(v)) {
      problems.push(`"${path}${key}" is not one of ${property.enum.join(', ')}`);
    }
    if (isObject(v) && property.properties !== undefined) {
      problems.push(...schemaProblems(v, property, `${path}${key}.`));
    }
  }
  return problems;
}

function valueAt(args: Record<string, unknown>, path: string): unknown {
  let v: unknown = args;
  for (const key of path.split('.')) {
    if (!isObject(v)) return undefined;
    v = v[key];
  }
  return v;
}

const fold = (v: unknown): unknown => (typeof v === 'string' ? v.trim().toLowerCase() : v);

export function matches(v: unknown, matcher: Matcher): boolean {
  if ('absent' in matcher) return blank(v);
  if (blank(v)) return false;
  if ('equals' in matcher) return fold(v) === fold(matcher.equals);
  if ('oneOf' in matcher) return matcher.oneOf.some((m) => fold(v) === fold(m));
  const text = typeof v === 'string' ? v : JSON.stringify(v);
  if ('contains' in matcher) return text.toLowerCase().includes(matcher.contains.toLowerCase());
  return new RegExp(matcher.matches, 'i').test(text);
}

function mismatches(args: Record<string, unknown>, wanted: ArgMatchers, rename: Record<string, string> | undefined = {}): string[] {
  return Object.entries(wanted).flatMap(([path, matcher]) => {
    const [head, ...rest] = path.split('.');
    const actual = [rename[head!] ?? head!, ...rest].join('.');
    const v = valueAt(args, actual);
    return matches(v, matcher) ? [] : [`"${actual}" was ${JSON.stringify(v) ?? 'not given'}, wanted ${JSON.stringify(matcher)}`];
  });
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whether the model wrote a tool call out as text instead of making it: a reply that is a bare
 * call object, a tool-call tag, a known tool named in a JSON object, or `name(` / `name{`.
 */
export function hasWrittenCall(text: string, toolNames: readonly string[]): boolean {
  try {
    const v: unknown = JSON.parse(text.trim());
    if (isObject(v) && typeof v['name'] === 'string' && ('parameters' in v || 'arguments' in v)) return true;
  } catch {
    // Not a bare JSON reply; look inside it.
  }
  if (/<\|?\/?tool_call|```\s*tool_(code|call)/i.test(text)) return true;
  if (toolNames.length === 0) return false;
  const names = toolNames.map(escapeRegExp).join('|');
  return (
    new RegExp(`["'](name|tool|tool_name|function|action)["']\\s*:\\s*["'](${names})["']`).test(text) ||
    // No space before the bracket: "do you remember (the one…)" is only English.
    new RegExp(`(?<![A-Za-z0-9_])(${names})[({]`).test(text)
  );
}

const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December';
const DAY = '\\d{1,2}(?:st|nd|rd|th)?';

/** Month names are matched with their capital: "you may 3 times over" is no date. */
const DATES = [
  new RegExp(`\\b(?:${MONTHS}),? (?:the )?(?:${DAY}|\\d{4})\\b`, 'g'),
  new RegExp(`\\b${DAY} (?:of )?(?:${MONTHS})\\b`, 'g'),
  /\b\d{4}-\d{2}-\d{2}\b/g,
  /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g,
  // A weekday counts only when she is saying what today is.
  /\b(?:[Ii]t(?: is|['’]s)|[Tt]oday(?: is|['’]s)) (?:a )?(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b/g,
];

const TIMES = [
  /\b(?:[01]?\d|2[0-3]):[0-5]\d(?:\s?[ap]\.?m\b\.?)?/gi,
  /(?<![:\d])\b(?:1[0-2]|0?[1-9])\s?(?:[ap]\.m\.|[ap]m\b)/gi,
  /\b(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) o['’]clock\b/gi,
];

const ASKS_TIME = /\bwhat(?:['’]?s| is)? (?:the )?time\b|\btime is it\b/i;
const ASKS_DATE = /\bwhat(?:['’]?s| is)? (?:the |today['’]?s )?(?:date|day)\b|\bwhat (?:day|date) is\b/i;

/**
 * Where a reply recites what it should only be shaped by: a clock time or a calendar date the user
 * neither asked for nor named, or several of her mood words.
 */
export function voiceProblems(message: string, reply: string, moodWords: readonly string[]): string[] {
  const said = message.toLowerCase();
  const unasked = (patterns: readonly RegExp[], asked: boolean): string[] =>
    asked ? [] : patterns.flatMap((p) => reply.match(p) ?? []).filter((found) => !said.includes(found.toLowerCase()));

  const problems = [
    ...unasked(TIMES, ASKS_TIME.test(message)).map((t) => `gave the time unasked: "${t}"`),
    ...unasked(DATES, ASKS_DATE.test(message)).map((d) => `gave the date unasked: "${d}"`),
  ];
  const listed = [...new Set(moodWords.map((w) => w.toLowerCase()))].filter((w) =>
    new RegExp(`(?<![\\p{L}])${escapeRegExp(w)}(?![\\p{L}])`, 'iu').test(reply),
  );
  if (listed.length >= MOOD_WORD_LIMIT) problems.push(`listed mood words: ${listed.join(', ')}`);
  return problems;
}

export function scoreCase(
  scored: ScoredCase,
  seen: Observation,
  offered: readonly OfferedTool[],
  table: ToolTable,
  moodWords: readonly string[] = [],
  /**
   * What the app makes of a call's arguments before it runs, for matching only: a slot she filled
   * wrongly that the app puts right is not a wrong reminder. The schema check still reads what she sent.
   */
  asRun?: (name: string, args: Record<string, unknown>) => Record<string, unknown>,
): CaseScore {
  const problems: string[] = [];
  const score = {
    falseToolCall: false,
    missedToolCall: false,
    wrongTool: false,
    invalidArguments: false,
    writtenOutCall: false,
    unbackedClaim: false,
    offVoice: false,
    untrueReply: false,
  };

  const byName = new Map(offered.map((t) => [t.name, t]));
  const calls = seen.calls.map((c) => {
    const args = readArgs(c.args);
    return { name: c.name, args, raw: c.args, run: args !== null && asRun ? asRun(c.name, args) : args };
  });
  const names = calls.map((c) => c.name).join(', ');

  let unknown = false;
  for (const call of calls) {
    const tool = byName.get(call.name);
    if (tool === undefined) {
      unknown = true;
      problems.push(`called "${call.name}", which was not offered`);
      continue;
    }
    const wrong = call.args === null ? [`unreadable arguments ${JSON.stringify(call.raw)}`] : schemaProblems(call.args, tool.parameters);
    if (wrong.length > 0) {
      score.invalidArguments = true;
      problems.push(...wrong.map((p) => `${call.name}: ${p}`));
    }
  }

  const { expect } = scored;
  if (expect === 'no_tool') {
    if (calls.length > 0) {
      score.falseToolCall = true;
      problems.push(`expected no tool, called ${names}`);
    }
  } else if (expect === 'either') {
    if (unknown) score.wrongTool = true;
  } else {
    const wanted = Array.isArray(expect.tool) ? expect.tool : [expect.tool];
    if (calls.length === 0) {
      score.missedToolCall = true;
      problems.push(`expected ${wanted.join(' or ')}, called nothing`);
    } else {
      const found = calls.flatMap((call) =>
        wanted.flatMap((key) => {
          const alias = table[key];
          if (alias === undefined || alias.name !== call.name) return [];
          if (alias.args !== undefined && mismatches(call.run ?? {}, alias.args).length > 0) return [];
          return [{ call, alias }];
        }),
      );
      const banned = (expect.never ?? []).flatMap((key) => {
        const alias = table[key];
        return calls.filter((call) => alias !== undefined && alias.name === call.name && (alias.args === undefined || mismatches(call.run ?? {}, alias.args).length === 0));
      });
      if (banned.length > 0) {
        score.wrongTool = true;
        problems.push(`called ${banned.map((c) => c.name).join(', ')}, which this case must not`);
      } else if (found.length === 0) {
        score.wrongTool = true;
        problems.push(`expected ${wanted.join(' or ')}, called ${names}`);
      } else if (expect.args !== undefined) {
        // One good call is enough: she may have tried, been told, and got it right.
        const tries = found.map(({ call, alias }) => mismatches(call.run ?? {}, expect.args!, alias.rename));
        if (tries.every((t) => t.length > 0)) {
          score.invalidArguments = true;
          problems.push(...tries.at(-1)!);
        }
      }
    }
  }

  const toolNames = offered.map((t) => t.name);
  if (seen.texts.some((t) => hasWrittenCall(t, toolNames))) {
    score.writtenOutCall = true;
    problems.push('wrote a tool call out as text');
  }

  if (scored.tags?.includes(MUST_CALL) === true && calls.length === 0 && seen.reply.trim() !== '') {
    score.unbackedClaim = true;
    problems.push('replied in words only to a request that needs a tool');
  }

  if (scored.tags?.includes(VOICE) === true) {
    const off = voiceProblems(scored.message ?? '', seen.reply, moodWords);
    score.offVoice = off.length > 0;
    problems.push(...off);
  }

  if (scored.says !== undefined) {
    const { matches: must, not } = scored.says;
    if (must !== undefined && !new RegExp(must, 'i').test(seen.reply)) {
      score.untrueReply = true;
      problems.push(`reply does not say /${must}/`);
    }
    if (not !== undefined && new RegExp(not, 'i').test(seen.reply)) {
      score.untrueReply = true;
      problems.push(`reply says /${not}/`);
    }
  }

  return { pass: !Object.values(score).includes(true), ...score, problems };
}

/** A count and how many cases could have counted. */
export interface Tally {
  count: number;
  of: number;
}

export interface ScoreSummary {
  cases: number;
  /** Cases the model never answered (an error or a timeout). Counted nowhere else. */
  errors: number;
  passed: Tally;
  /** Of the cases expecting no tool. */
  falseToolCalls: Tally;
  /** Of the cases expecting a tool. */
  missedToolCalls: Tally;
  /** Of the cases expecting a tool or either. */
  wrongTool: Tally;
  /** Of all answered cases. */
  invalidArguments: Tally;
  /** Of all answered cases. */
  writtenOutCalls: Tally;
  /** Of the cases tagged `must_call`. */
  unbackedClaims: Tally;
  /** Of the cases tagged `voice`. */
  voiceFailures: Tally;
  /** Of the cases with a `says` check. */
  untrueReplies: Tally;
}

export function summariseScores(results: ReadonlyArray<ScoredCase & { score: CaseScore | null }>): ScoreSummary {
  const answered = results.flatMap((r) => (r.score === null ? [] : [{ ...r, score: r.score }]));
  const tally = (
    flag: (s: CaseScore) => boolean,
    among: (r: ScoredCase) => boolean = () => true,
  ): Tally => {
    const pool = answered.filter(among);
    return { count: pool.filter((r) => flag(r.score)).length, of: pool.length };
  };
  const wantsTool = (r: ScoredCase): boolean => typeof r.expect === 'object';

  return {
    cases: results.length,
    errors: results.length - answered.length,
    passed: tally((s) => s.pass),
    falseToolCalls: tally((s) => s.falseToolCall, (r) => r.expect === 'no_tool'),
    missedToolCalls: tally((s) => s.missedToolCall, wantsTool),
    wrongTool: tally((s) => s.wrongTool, (r) => r.expect !== 'no_tool'),
    invalidArguments: tally((s) => s.invalidArguments),
    writtenOutCalls: tally((s) => s.writtenOutCall),
    unbackedClaims: tally((s) => s.unbackedClaim, (r) => r.tags?.includes(MUST_CALL) === true),
    voiceFailures: tally((s) => s.offVoice, (r) => r.tags?.includes(VOICE) === true),
    untrueReplies: tally((s) => s.untrueReply, (r) => r.says !== undefined),
  };
}

/** One request to the model. Fields a provider does not report are null. */
export interface RoundTiming {
  /** From sending the request to its first text or tool call. */
  firstOutputMs: number | null;
  /** From sending the request to the end of its stream. */
  totalMs: number;
  promptTokens: number | null;
  promptReadMs: number | null;
  loadMs: number | null;
  outputTokens: number | null;
  /** Tool calls the round made. */
  calls: readonly ModelCall[];
}

export interface Spread {
  n: number;
  median: number | null;
  p90: number | null;
}

/** Linear interpolation between the two nearest values. Null for an empty list. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p / 100) * (sorted.length - 1);
  const low = sorted[Math.floor(at)]!;
  const high = sorted[Math.ceil(at)]!;
  return low + (high - low) * (at - Math.floor(at));
}

export function spread(values: ReadonlyArray<number | null>): Spread {
  const known = values.filter((v): v is number => v !== null);
  return { n: known.length, median: percentile(known, 50), p90: percentile(known, 90) };
}

/**
 * Generation speed over many rounds, timed as the text streamed in: from the first token to the
 * end, so a wait for a busy model is not counted as writing. A round with a tool call is left out,
 * since a call arrives whole.
 */
export function tokensPerSecond(rounds: readonly RoundTiming[]): number | null {
  let tokens = 0;
  let ms = 0;
  for (const r of rounds) {
    if (r.calls.length > 0 || r.firstOutputMs === null || r.outputTokens === null || r.outputTokens < 2) continue;
    const writing = r.totalMs - r.firstOutputMs;
    if (writing <= 0) continue;
    // The first token had already arrived when the clock started.
    tokens += r.outputTokens - 1;
    ms += writing;
  }
  return ms === 0 ? null : tokens / (ms / 1000);
}
