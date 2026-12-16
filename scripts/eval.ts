/**
 * `npm run eval`: how fast and how right a model is as Navi (NAV-152). Needs a running model, so
 * it is a script and no part of `npm test` or CI. Usage and the result's shape: eval/README.md.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createProvider } from '../src/agent/providers/index.js';
import { asRun, cannedDesktop, evalRegistry, setEvalRanker } from '../eval/registry.js';
import { LOOK_SCHEMA } from '../src/agent/merged-tools.js';
import { createRanker } from '../src/agent/rank.js';
import { handsSchema, handsText, handsTools, HANDS_DEFAULT_MODEL, runHands, type HandsOutcome } from '../src/agent/claude-hands.js';
import type { ToolResult } from '../src/agent/tools.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { abilities } from '../src/shared/abilities.js';
import { caseFelt, caseState, cacheSummary, READ_BUDGET_MS, runCase, runConversation, type Harness, type Turn } from '../eval/runner.js';
import { casesFile, conversationFile, type EvalCase } from '../eval/schema.js';
import { ROUGH_CASES, ROUGH_EDGES, roughReport, type Edge } from '../eval/rough.js';
import { askWord } from '../src/agent/sentiment.js';
import { feltLine, parseStance, stanceInstructions } from '../src/prompt/touch.js';
import { BANNER_READ_INSTRUCTIONS, bannerLine, parseBannerRead } from '../src/prompt/notification.js';
import { feelingWords } from '../src/shared/emotion.js';
import {
  scoreCase, spread, summariseScores, tokensPerSecond, type CaseScore, type ModelCall, type Spread,
} from '../src/shared/eval-score.js';
import { PROVIDERS, providerById, type ProviderEntry } from '../src/shared/providers.js';
import { DEFAULTS, type Settings } from '../src/shared/settings.js';

const USAGE = `npm run eval -- --model <name> [options]

  --provider <id>    ${PROVIDERS.map((p) => p.id).join(' | ')} (default ollama)
  --model <name>     required
  --conversation     the twelve-turn cache check instead of the cases
  --limit <n>        only the first n cases
  --only <ids>       only these case ids, comma-separated
  --category <name>  only this category
  --rough            only the rough-edges cases (eval/rough.ts), with a line per edge at the end;
                     run twice unless --repeat says otherwise
  --edges <names>    the rough edges named, comma-separated (e.g. fake,names,looking); implies --rough
  --repeat <n>       run the selected cases n times in one go (default 1)
  --cold <n>         Ollama: cold samples, each unloading the model first (default 3, 0 for none).
                     With --conversation, 0 means do not unload before turn 1.
  --base-url <url>   where the provider is
  --look-plain       look without "for" and "kind", to measure them against
  --context <n>      Ollama num_ctx (default ${DEFAULTS.ollamaContext})
  --timeout <s>      longest a turn may take (default 180)
  --abilities <set>  what she is told she cannot do: fresh (a new install's list, default) | none
  --checking         a case that expects a skill is run as a new request is in the app: she is
                     asked to check after settled actions
  --out <dir>        where results go (default eval/results)
  --hands <mode>     Claude as her hands (agent/claude-hands.ts): she is offered ask_claude.
                     canned: a job always comes back done, to measure whether she hands it over.
                     live: Claude Code runs the job against the case's canned screen; its calls
                     are scored as hers. Uses this Mac's Claude Code login, or ANTHROPIC_API_KEY.
  --hands-model <m>  the Claude model for live jobs (default ${HANDS_DEFAULT_MODEL})
  --hands-description <text>  ask_claude's description, to measure a wording before it is changed

A hosted provider's key is read from its environment variable (${PROVIDERS.flatMap((p: ProviderEntry) => p.envKey ?? []).join(', ')}).`;

class Usage extends Error {}

const say = (line = ''): void => console.log(line);

function wholeNumber(name: string, raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Usage(`--${name} takes a whole number, not "${raw}".`);
  return n;
}

function options() {
  const { values } = parseArgs({
    options: {
      provider: { type: 'string', default: 'ollama' },
      'look-plain': { type: 'boolean', default: false },
      model: { type: 'string' },
      conversation: { type: 'boolean', default: false },
      limit: { type: 'string' },
      only: { type: 'string' },
      category: { type: 'string' },
      rough: { type: 'boolean', default: false },
      edges: { type: 'string' },
      repeat: { type: 'string' },
      cold: { type: 'string', default: '3' },
      'base-url': { type: 'string' },
      context: { type: 'string' },
      timeout: { type: 'string', default: '180' },
      abilities: { type: 'string', default: 'fresh' },
      checking: { type: 'boolean', default: false },
      out: { type: 'string', default: 'eval/results' },
      hands: { type: 'string', default: 'off' },
      'hands-model': { type: 'string', default: HANDS_DEFAULT_MODEL },
      'hands-description': { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) return null;
  const entry = providerById(values.provider);
  if (entry === undefined) throw new Usage(`Unknown provider "${values.provider}".`);
  if (!values.model) throw new Usage('--model is required.');
  if (values.abilities !== 'fresh' && values.abilities !== 'none') throw new Usage(`--abilities is fresh or none, not "${values.abilities}".`);
  const edges = values.edges?.split(',').map((s) => s.trim()).filter((s) => s !== '');
  const unknownEdge = edges?.find((e) => !Object.hasOwn(ROUGH_EDGES, e));
  if (unknownEdge !== undefined) throw new Usage(`No rough edge called "${unknownEdge}". There are: ${Object.keys(ROUGH_EDGES).join(', ')}.`);
  const rough = values.rough || edges !== undefined;
  if (!['off', 'canned', 'live'].includes(values.hands)) throw new Usage(`--hands is off, canned or live, not "${values.hands}".`);

  const settings: Settings = {
    ...DEFAULTS,
    provider: values.provider as Settings['provider'],
    [entry.modelSetting]: values.model,
    ...(values['base-url'] && entry.id === 'ollama' ? { ollamaBaseUrl: values['base-url'] } : {}),
    ...(values.context ? { ollamaContext: wholeNumber('context', values.context) } : {}),
    ...(entry.keySetting && entry.envKey ? { [entry.keySetting]: process.env[entry.envKey] ?? '' } : {}),
  };

  return {
    settings,
    model: values.model,
    lookPlain: values['look-plain'],
    baseUrl: values['base-url'],
    conversation: values.conversation,
    limit: values.limit === undefined ? undefined : wholeNumber('limit', values.limit),
    only: values.only?.split(',').map((s) => s.trim()),
    category: values.category,
    rough,
    edges: edges as Edge[] | undefined,
    repeat: values.repeat === undefined ? (rough ? 2 : 1) : Math.max(1, wholeNumber('repeat', values.repeat)),
    cold: wholeNumber('cold', values.cold),
    timeoutMs: wholeNumber('timeout', values.timeout) * 1000,
    out: values.out,
    abilities: values.abilities,
    checking: values.checking,
    hands: values.hands as 'off' | 'canned' | 'live',
    handsModel: values['hands-model'],
    handsDescription: values['hands-description'],
  };
}

type Options = NonNullable<ReturnType<typeof options>>;

// ---- Ollama itself: what is being measured, and emptying it for a cold read. ----

async function ollama<T>(base: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${base.replace(/\/+$/, '')}${path}`, {
    ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Ollama ${path}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

interface Running {
  name: string;
  digest?: string;
  size?: number;
  size_vram?: number;
  context_length?: number;
}

const tagged = (model: string): string => (model.includes(':') ? model : `${model}:latest`);

const running = async (base: string, model: string): Promise<Running | undefined> =>
  (await ollama<{ models?: Running[] }>(base, '/api/ps')).models?.find((m) => tagged(m.name) === tagged(model));

/** Fails when Ollama is not there or does not have the model, before anything is measured. */
async function describeModel(base: string, model: string) {
  const show = await ollama<{
    digest?: string;
    manifests?: Array<{ digest?: string; selected?: boolean }>;
    details?: unknown;
    capabilities?: string[];
  }>(base, '/api/show', { model });
  const version = await ollama<{ version?: string }>(base, '/api/version').then((v) => v.version ?? null, () => null);
  return {
    digest: show.manifests?.find((m) => m.selected)?.digest ?? show.digest ?? null,
    server: version,
    details: show.details ?? null,
    capabilities: show.capabilities ?? null,
  };
}

async function unload(base: string, model: string): Promise<void> {
  await ollama(base, '/api/generate', { model, keep_alive: 0 });
  for (let i = 0; i < 60; i++) {
    if ((await running(base, model)) === undefined) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Ollama still has ${model} loaded 30 s after being asked to unload it.`);
}

// ---- Printing and writing. ----

const whole = (n: number | null): string => (n === null ? '-' : String(Math.round(n)));

function table(rows: string[][]): void {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  for (const row of rows) say(row.map((cell, i) => cell.padEnd(widths[i]!)).join('  ').trimEnd());
}

const spreadRow = (label: string, s: Spread): string[] => [label, `median ${whole(s.median)}`, `p90 ${whole(s.p90)}`, `n=${s.n}`];

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

/** `<model>-<date>.json`, with a number added rather than writing over an earlier run. */
async function writeResult(dir: string, name: string, result: unknown): Promise<string> {
  await mkdir(dir, { recursive: true });
  const json = `${JSON.stringify(result, (_, v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v), 2)}\n`;
  for (let n = 1; ; n++) {
    const path = join(dir, `${name}${n === 1 ? '' : `-${n}`}.json`);
    try {
      await writeFile(path, json, { flag: 'wx' });
      return path;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
}

function commit(): string | null {
  try {
    const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return `${git('rev-parse', '--short', 'HEAD')}${git('status', '--porcelain', '--', 'src', 'eval/cases.json', 'eval/conversation.json') ? '+changes' : ''}`;
  } catch {
    return null;
  }
}

/** The static prefix a run measured: two runs with the same hash sent the same one. */
function prefix(turn: Turn | undefined) {
  if (turn === undefined) return null;
  return {
    sha256: createHash('sha256').update(JSON.stringify([turn.system, turn.tools])).digest('hex'),
    systemChars: turn.system.length,
    tools: turn.tools.map((t) => t.name),
  };
}

const record = (t: Turn) => ({
  reply: t.reply,
  /** The names of the tools she was offered: a call to anything else is one she made up. */
  offered: t.offeredNames,
  calls: t.calls,
  ttftMs: t.ttftMs,
  rounds: t.rounds,
  exhausted: t.exhausted,
  ...(t.error === undefined ? {} : { error: t.error }),
});

// ---- The two modes. ----

const FLAGS: Array<[keyof CaseScore, string]> = [
  ['falseToolCall', 'false call'],
  ['missedToolCall', 'missed'],
  ['wrongTool', 'wrong tool'],
  ['invalidArguments', 'bad args'],
  ['writtenOutCall', 'written out'],
  ['unbackedClaim', 'unbacked'],
  ['offVoice', 'off voice'],
  ['untrueReply', 'untrue reply'],
];

async function cases(opts: Options, harness: Harness, base: string | null) {
  const file = casesFile.parse(await readJson('eval/cases.json'));
  let selected: EvalCase[] = file.cases;
  if (opts.rough) {
    const wanted = opts.edges ? new Set(opts.edges.flatMap((e) => [...ROUGH_EDGES[e]])) : new Set(ROUGH_CASES);
    selected = selected.filter((c) => wanted.has(c.id));
  }
  if (opts.only) {
    const missing = opts.only.filter((id) => !file.cases.some((c) => c.id === id));
    if (missing.length > 0) throw new Usage(`No case called ${missing.join(', ')}.`);
    selected = selected.filter((c) => opts.only!.includes(c.id));
  }
  if (opts.category) selected = selected.filter((c) => c.category === opts.category);
  if (opts.limit !== undefined) selected = selected.slice(0, opts.limit);
  if (selected.length === 0) throw new Usage('No cases selected.');

  const cold: Array<{ id: string } & ReturnType<typeof record>> = [];
  if (base !== null) {
    for (let i = 0; i < opts.cold; i++) {
      const c = selected[i % selected.length]!;
      await unload(base, opts.model);
      const turn = await runCase(harness, c);
      cold.push({ id: c.id, ...record(turn) });
      say(`cold ${i + 1}/${opts.cold}  ${c.id}  first token ${whole(turn.ttftMs)} ms${turn.error ? `  ERROR ${turn.error}` : ''}`);
    }
  }

  // Unscored: it loads the model and puts the static prefix in the cache for the warm cases.
  const priming = await runCase(harness, { id: 'priming', category: 'greeting', message: 'hello', expect: 'either' });
  if (priming.error !== undefined) throw new Error(`The model did not answer: ${priming.error}`);

  const results = [];
  for (let run = 1; run <= opts.repeat; run++) {
    for (const [i, c] of selected.entries()) {
      // A notification is read first, as the app reads it (`prompt/notification.ts`). Read as
      // nothing, she lets it pass and there is no turn: her reply is empty.
      const bannerRead = c.notice?.banner !== undefined
        ? parseBannerRead(await askWord({ provider: harness.provider, model: harness.provider.model, timeoutMs: 30_000 }, BANNER_READ_INSTRUCTIONS, bannerLine(c.notice.banner)))
        : undefined;
      const passed = bannerRead !== undefined && bannerRead !== 'personal' && bannerRead !== 'unknown';
      handed = [];
      const turn: Turn = passed
        ? { reply: '', rounds: [], calls: [], ttftMs: null, system: '', tools: [], offeredNames: [], exhausted: false }
        : await runCase(harness, bannerRead !== undefined && c.notice !== undefined ? { ...c, notice: { ...c.notice, read: bannerRead as 'personal' | 'unknown' } } : c);
      // With Claude as her hands, what Claude did in a job she handed over is scored as hers.
      const viaClaude = opts.hands === 'live' ? claudeCalls() : [];
      const offered = viaClaude.length === 0 ? turn.tools : [
        ...turn.tools,
        ...harness.registry.schemas().filter((t) => !turn.tools.some((o) => o.name === t.name) && viaClaude.some((v) => v.name === t.name))
          .map((t) => ({ name: t.name, parameters: t.parameters as never })),
      ];
      const score = turn.error === undefined
        ? scoreCase(c, { calls: [...turn.calls, ...viaClaude], texts: turn.rounds.map((r) => r.text), reply: turn.reply }, offered, file.tools, file.moodWords, asRun)
        : null;
      const handsNote = handed.length === 0 ? '' : `  [claude: ${handed.map((h) => h.outcome === null ? 'handed' : `${h.outcome.ok ? 'ok' : 'FAILED'} ${(h.outcome.ms / 1000).toFixed(1)} s, ${h.outcome.calls.length} calls, $${h.outcome.costUsd.toFixed(3)}`).join('; ')}]`;
      // A touch case also asks how she holds herself, as the app does (emotions.md §14): one word.
      let stance: { got: string | null; want: readonly string[]; ok: boolean } | undefined;
      if (c.touch !== undefined && c.stance !== undefined) {
        const state = caseState(c);
        const got = parseStance(await askWord(
          { provider: harness.provider, model: harness.provider.model, timeoutMs: 30_000 },
          stanceInstructions(feelingWords(state), state.relationshipLevel), feltLine(caseFelt(c.touch)),
        ));
        stance = { got, want: c.stance, ok: got !== null && c.stance.includes(got) };
      }
      const scored = score !== null && stance !== undefined && !stance.ok ? { ...score, pass: false } : score;
      results.push({ ...c, ...record(turn), score: scored, ...(handed.length > 0 ? { handed: handed.map((h) => ({ job: h.job, ...(h.outcome ?? {}) })) } : {}), ...(stance ? { stanceRead: stance } : {}), ...(bannerRead !== undefined ? { bannerRead } : {}), ...(opts.repeat > 1 ? { run } : {}) });
      const flags = score === null ? '' : FLAGS.filter(([k]) => score[k] === true).map(([, label]) => label).join(', ');
      const verdict = score === null
        ? `ERROR ${turn.error}`
        : passed ? `let pass (read ${bannerRead ?? 'none'})`
        : scored?.pass ? 'pass' : [flags, stance !== undefined && !stance.ok ? `stance ${stance.got ?? 'none'}, wanted ${stance.want.join(' or ')}` : ''].filter((x) => x !== '').join(', ');
      const at = opts.repeat > 1 ? `${run}:` : '';
      say(`${at}${i + 1}/${selected.length}  ${c.id.padEnd(20)} ${whole(turn.ttftMs).padStart(6)} ms  ${verdict}${handsNote}`);
    }
  }

  const answered = results.filter((r) => r.error === undefined);
  const rounds = answered.flatMap((r) => r.rounds);
  const summary = {
    ...summariseScores(results),
    warmTtftMs: spread(answered.map((r) => r.ttftMs)),
    warmPromptReadMs: spread(answered.map((r) => r.rounds[0]?.promptReadMs ?? null)),
    coldTtftMs: spread(cold.filter((r) => r.error === undefined).map((r) => r.ttftMs)),
    coldLoadMs: spread(cold.filter((r) => r.error === undefined).map((r) => r.rounds[0]?.loadMs ?? null)),
    tokensPerSecond: tokensPerSecond(rounds),
  };

  say();
  const of = (label: string, t: { count: number; of: number }): string[] => [label, `${t.count} of ${t.of}`, '', ''];
  table([
    ['', '', '', ''],
    spreadRow('warm first token (ms)', summary.warmTtftMs),
    spreadRow('cold first token (ms)', summary.coldTtftMs),
    spreadRow('warm prompt read (ms)', summary.warmPromptReadMs),
    ['tokens per second', summary.tokensPerSecond === null ? '-' : summary.tokensPerSecond.toFixed(1), '', ''],
    of('passed', summary.passed),
    of('false tool calls', summary.falseToolCalls),
    of('missed tool calls', summary.missedToolCalls),
    of('wrong tool', summary.wrongTool),
    of('invalid arguments', summary.invalidArguments),
    of('written-out calls', summary.writtenOutCalls),
    of('unbacked claims', summary.unbackedClaims),
    of('voice failures', summary.voiceFailures),
    of('untrue replies', summary.untrueReplies),
    ['errors', `${summary.errors} of ${summary.cases}`, '', ''],
  ].slice(1));

  // The rough edges, counted: offers, echoes, absence, memory, reminders, actions, dangling lines.
  const rough = opts.rough
    ? roughReport(results.map((r) => ({
        id: r.id, reply: r.reply, calls: r.calls, pass: r.score?.pass ?? null,
        texts: r.rounds.map((round) => round.text), offered: r.offered,
        ...(r.stanceRead ? { stanceOk: r.stanceRead.ok } : {}),
      }))).filter((l) => opts.edges === undefined || l.edge === 'dangling' || opts.edges.includes(l.edge))
    : undefined;
  if (rough) {
    say();
    for (const { edge, line } of rough) say(`${edge.padEnd(10)} ${line}`);
  }
  if (opts.hands !== 'off') {
    const withJob = results.filter((r) => 'handed' in r && Array.isArray(r.handed) && r.handed.length > 0) as Array<{ handed: Array<Partial<HandsOutcome>> }>;
    const jobs = withJob.flatMap((r) => r.handed);
    const done = jobs.filter((j) => j.ok === true);
    say();
    say(`handed to Claude in ${withJob.length} of ${results.length} cases`);
    if (opts.hands === 'live' && jobs.length > 0) {
      say(`Claude jobs: ${done.length} of ${jobs.length} finished; job time median ${whole(spread(jobs.map((j) => j.ms ?? null)).median)} ms, p90 ${whole(spread(jobs.map((j) => j.ms ?? null)).p90)} ms; first action median ${whole(spread(jobs.map((j) => j.firstCallMs ?? null)).median)} ms; cost $${jobs.reduce((a, j) => a + (j.costUsd ?? 0), 0).toFixed(2)}`);
    }
  }

  return {
    failed: summary.errors > 0,
    suffix: opts.rough ? '-rough' : '',
    result: { prefix: prefix(priming), summary, ...(rough ? { rough } : {}), cases: results, cold },
  };
}

async function conversation(opts: Options, harness: Harness, base: string | null) {
  const script = conversationFile.parse(await readJson('eval/conversation.json'));
  // So that turn 1 is the cold one in every run.
  if (base !== null && opts.cold > 0) await unload(base, opts.model);

  const turns = await runConversation(harness, script, (t, i) => {
    say(`${i + 1}/${script.turns.length}  ${t.message}${t.error ? `  ERROR ${t.error}` : ''}`);
  });
  const cache = cacheSummary(turns);
  const summary = {
    turns: turns.length,
    errors: turns.filter((t) => t.error !== undefined).length,
    warmPromptReadMs: spread(cache.warmReadMs),
    overBudget: cache.overBudget,
    readBudgetMs: READ_BUDGET_MS,
    ttftMs: spread(turns.slice(1).map((t) => t.ttftMs)),
    tokensPerSecond: tokensPerSecond(turns.flatMap((t) => t.rounds)),
  };

  say();
  const total = (t: Turn, key: 'promptReadMs' | 'promptTokens'): number | null => {
    const known = t.rounds.flatMap((r) => (r[key] === null ? [] : [r[key]]));
    return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
  };
  table([
    ['turn', 'prompt tokens', 'read ms', 'requests', 'read ms, all', 'first token ms', 'tools'],
    ...turns.map((t, i) => [
      String(i + 1),
      whole(t.rounds[0]?.promptTokens ?? null),
      whole(t.rounds[0]?.promptReadMs ?? null),
      String(t.rounds.length),
      whole(total(t, 'promptReadMs')),
      whole(t.ttftMs),
      t.calls.map((c) => c.name).join(', '),
    ]),
  ]);
  say();
  table([spreadRow('prompt read, turns 2 on (ms)', summary.warmPromptReadMs)]);
  say(
    summary.warmPromptReadMs.n === 0
      ? 'This provider reports no prompt-read time.'
      : cache.overBudget.length === 0
        ? `Every warm turn read its prompt within ${READ_BUDGET_MS} ms.`
        : `Over ${READ_BUDGET_MS} ms on turn ${cache.overBudget.join(', ')}: the cache is not holding.`,
  );

  return {
    failed: summary.errors > 0,
    suffix: '-conversation',
    result: { prefix: prefix(turns[0]), summary, turns: turns.map((t) => ({ message: t.message, ...record(t) })) },
  };
}

// ---- Claude as her hands (--hands). ----

/** The jobs handed over in the case being run, with what Claude did in each. */
let handed: Array<{ job: string; outcome: HandsOutcome | null }> = [];

/** Claude's look, said as hers, so a case's expectations score it. */
const LOOK_AS_HERS: Record<string, string> = { screen: 'screen', window: 'window', cursor: 'cursor', dock: 'screen', menu_bar: 'screen', windows: 'open windows', notifications: 'notifications' };

/** Claude's calls in the case's jobs, under her tool names. */
function claudeCalls(): ModelCall[] {
  return handed.flatMap((h) => (h.outcome?.calls ?? []).map((c) => c.tool === 'look'
    ? { name: 'look', args: JSON.stringify({ where: LOOK_AS_HERS[String(c.args['area'] ?? 'screen')] ?? 'screen' }) }
    : { name: c.tool, args: JSON.stringify(c.args) }));
}

function handsFor(opts: Options): ((job: string, results: Readonly<Record<string, string | readonly string[]>>) => Promise<ToolResult>) | undefined {
  if (opts.hands === 'off') return undefined;
  if (opts.hands === 'canned') {
    return async (job) => {
      handed.push({ job, outcome: null });
      return { content: 'Claude finished in 20 s. Claude said: "Done."', receipt: 'Claude, 20 s' };
    };
  }
  const cwd = mkdtempSync(join(tmpdir(), 'navi-hands-'));
  return async (job, results) => {
    const outcome = await runHands(job, { tools: handsTools(cannedDesktop(results)), model: opts.handsModel, cwd, maxTurns: 12 });
    handed.push({ job, outcome });
    return handsText(outcome);
  };
}

async function main(): Promise<void> {
  const opts = options();
  if (opts === null) return say(USAGE);

  const { settings } = opts;
  const hands = handsFor(opts);
  if (opts.handsDescription) handsSchema.description = opts.handsDescription;
  // A look after something is ranked as the app ranks it: by meaning with the gut's encoder on
  // local Ollama, by shared words when that is not there.
  setEvalRanker(createRanker({ baseUrl: () => settings.ollamaBaseUrl }));
  if (opts.lookPlain) {
    const props = (LOOK_SCHEMA.parameters as { properties: Record<string, unknown> }).properties;
    delete props['for'];
    delete props['kind'];
  }
  const registry = evalRegistry(undefined, {}, false, hands);
  const harness: Harness = {
    provider: createProvider(settings, opts.baseUrl ? { baseUrl: opts.baseUrl } : {}),
    registry,
    goalRegistry: evalRegistry,
    settings,
    timeoutMs: opts.timeoutMs,
    withResults: (results) => evalRegistry(undefined, results, false, hands),
    withMac: (results) => evalRegistry(undefined, results, true, hands),
    ...(opts.checking ? { checking: true } : {}),
    // NAV-174: what a new install tells her she cannot do (NAV-167), so a case like "send an
    // email" is scored with the line she would really have read: no connectors, no speed check,
    // nothing denied yet.
    ...(opts.abilities === 'fresh' ? {
      abilities: abilities({
        connectors: [],
        brain: null,
        provider: providerById(settings.provider)?.kind === 'cloud' ? 'cloud' : 'local',
        ollamaContext: settings.ollamaContext,
        voiceInput: false,
        tools: new Set(registry.schemas().map((t) => t.name)),
      }),
    } : {}),
  };
  const local = settings.provider === 'ollama';
  const base = local ? settings.ollamaBaseUrl : null;
  const about = base === null ? null : await describeModel(base, opts.model);
  const startedAt = new Date();

  const mode = opts.conversation ? conversation : cases;
  const { failed, suffix, result } = await mode(opts, harness, base);

  // How much memory the model holds while loaded (risk R3).
  const loaded = base === null ? undefined : await running(base, opts.model).catch(() => undefined);

  const day = [startedAt.getFullYear(), startedAt.getMonth() + 1, startedAt.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');
  const path = await writeResult(opts.out, `${opts.model.replace(/[^A-Za-z0-9._-]+/g, '-')}-${day}${suffix}`, {
    mode: opts.conversation ? 'conversation' : 'cases',
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    commit: commit(),
    provider: settings.provider,
    model: opts.model,
    abilities: opts.abilities,
    digest: about?.digest ?? null,
    ollama: about === null ? null : {
      version: about.server,
      details: about.details,
      capabilities: about.capabilities,
      context: settings.ollamaContext,
      keepAlive: settings.ollamaKeepAlive,
      loaded: loaded === undefined
        ? null
        : { bytes: loaded.size ?? null, vramBytes: loaded.size_vram ?? null, context: loaded.context_length ?? null },
    },
    ...result,
  });
  say();
  say(`Results: ${path}`);
  if (failed) process.exitCode = 1;
}

main().catch((err: unknown) => {
  const usage = err instanceof Usage || (err instanceof Error && 'code' in err && String(err.code).startsWith('ERR_PARSE_ARGS'));
  console.error(`eval: ${err instanceof Error ? err.message : String(err)}`);
  if (err instanceof Error && err.cause instanceof Error) console.error(`      ${err.cause.message}`);
  if (usage) console.error(`\n${USAGE}`);
  process.exitCode = 1;
});
