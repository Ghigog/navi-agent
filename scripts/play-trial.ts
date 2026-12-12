/**
 * Plays real sessions (`presence/play.ts`) against a real model and the real web, and says how
 * they went: whether she reached for her reading tools at all, what she read, what failed, what
 * she kept, how much thinking it took, and why each session ended. Then two turns of her own on
 * the ordinary tools: telling them about a session, and answering them after they interrupted.
 *
 *   npm run play-trial -- --model gemma4:e2b-it-q4_K_M
 *   npm run play-trial -- --model gemma4:e2b-it-q4_K_M --runs 2 --label a
 *   npm run play-trial -- --seeds them,random --runs 1
 *   npm run play-trial:app -- --seeds interest,random --gap 300
 *
 * `play-trial:app` runs the same under Electron, so search_web goes through a Chromium session
 * named as the app's (`persist:navi-web`, `main/web-check.ts`) rather than curl, as it does for her
 * on the desktop. Its cookies live in a folder of the trial's own, never the app's. `--gap` waits
 * that many seconds between sessions, so DuckDuckGo is not asked in a burst.
 *
 * Nothing on the computer is touched and nothing she keeps is kept: her memory, mood and play
 * record live in a temporary folder thrown away after. The pages are real, read logged-out
 * through curl, as core reads them; DuckDuckGo may answer with its check, which counts as a
 * failure, as it would for her.
 *
 * Written 12 Dec 2026 to measure play's new wording on the model she runs, before it shipped.
 */

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createProvider } from '../src/agent/providers/index.js';
import { takeTurn } from '../src/agent/session.js';
import { ToolRegistry } from '../src/agent/tools.js';
import { createWebLedger, createWebTools, createWikipediaReader, UA, type Fetch } from '../src/agent/web.js';
import { createPlay, PLAY_TOOLS } from '../src/core/presence/play.js';
import { createEmotionStore } from '../src/core/stores/emotion-store.js';
import { createPlayStore } from '../src/core/stores/play-store.js';
import { evalRegistry } from '../eval/registry.js';
import { PLAY_WORDINGS, KEEP_SYSTEM, keepUser, parseKeep, shareBody, interruptedLine } from '../src/prompt/play.js';
import { snapshotBody } from '../src/prompt/memory.js';
import { SILENCE } from '../src/prompt/thought.js';
import { EMPTY, remember, type Memory } from '../src/shared/memory.js';
import type { Part } from '../src/shared/restless.js';
import { DEFAULTS, type Settings } from '../src/shared/settings.js';
import type { Share } from '../src/shared/play.js';
import { stripEmoji } from '../src/shared/text.js';

const { values: args } = parseArgs({
  options: {
    model: { type: 'string', default: DEFAULTS.ollamaModel },
    runs: { type: 'string', default: '1' },
    seeds: { type: 'string', default: 'them,interest,random' },
    label: { type: 'string', default: '' },
    wording: { type: 'string', default: 'now' },
    'no-words': { type: 'boolean', default: false },
    gap: { type: 'string', default: '0' },
    reader: { type: 'string', default: 'replace' },
    interest: { type: 'string' },
  },
});

/** Under Electron: the app's kind of session, in the trial's own folder. Otherwise curl. */
async function webFetch(): Promise<Fetch | undefined> {
  if (process.versions.electron === undefined) return undefined;
  const { app, session } = await import('electron');
  app.setPath('userData', join(tmpdir(), 'navi-play-trial-web'));
  app.dock?.hide();
  app.on('window-all-closed', () => {});
  await app.whenReady();
  const ses = session.fromPartition('persist:navi-web');
  ses.setUserAgent(UA);
  console.log('search_web through an Electron session (persist:navi-web, trial folder)');
  return (url, init) => ses.fetch(url, init as Parameters<typeof ses.fetch>[1]) as unknown as Promise<Response>;
}
let fetchWeb: Fetch | undefined;

const settings: Settings = { ...DEFAULTS, provider: 'ollama', ollamaModel: args.model! };

/** What she knows of them in the trial: a little, as after a few evenings. */
const ABOUT_THEM = ['Nico likes birdwatching.', 'Nico plays Hollow Knight in the evenings.', 'Nico is building a desktop companion app.'];
const INTEREST = args.interest !== undefined
  ? `You read on en.wikipedia.org: ${args.interest}`
  : 'You read on en.wikipedia.org: The common starling gathers in huge flocks called murmurations at dusk.';
/** Titles as Wikipedia's random page gives them, one per run. */
const RANDOMS = ['Lighthouse of Alexandria', 'Tardigrade', 'Antikythera mechanism', 'Voynich manuscript'];

interface Page { tool: string; ok: boolean; what: string }
interface Step { behaviour: string; tools: Page[]; thought: string }
interface Run { wording: string; seed: string; run: number; steps: Step[]; kept: string[]; log: string[]; end: string; thinkingS: number; ms: number }

function memoryFor(seed: string): Memory {
  let m: Memory = { ...EMPTY, relationship: { likes: [], dislikes: [], name: 'Nico' } };
  for (const f of ABOUT_THEM) m = remember(m, f, Date.now(), { core: true });
  if (seed === 'interest') m = remember(m, INTEREST, Date.now(), { core: true });
  return m;
}

async function session(seed: string, run: number, wording: string): Promise<Run> {
  const dir = await mkdtemp(join(tmpdir(), 'navi-play-trial-'));
  const started = Date.now();
  try {
    const emotion = createEmotionStore(dir, Date.now, () => {});
    let memory = memoryFor(seed);
    const provider = createProvider(settings);
    const registry = new ToolRegistry();
    // --reader: 'replace' offers read_wikipedia in search_wikipedia's place, as she plays;
    // 'add' offers both; 'none' neither reader.
    for (const tool of createWebTools({ ledger: createWebLedger(), ...(fetchWeb ? { fetch: fetchWeb } : {}) })) {
      if (args.reader === 'replace' && tool.schema.name === 'search_wikipedia') continue;
      registry.register(tool);
    }
    if (args.reader !== 'none') registry.register(createWikipediaReader(fetchWeb ? { fetch: fetchWeb } : {}));
    const steps: Step[] = [];
    const kept: string[] = [];
    const log: string[] = [];
    let thinkingMs = 0;
    const part: Part = seed === 'them' ? 'courage' : 'wisdom';
    const play = createPlay({
      clock: { now: Date.now, setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {} },
      settings: () => settings,
      store: createPlayStore(dir),
      emotion: {
        restless: () => ({ about: [part] }),
        played: (moves, worked) => emotion.played(moves, worked),
        spokeAt: () => null,
        bids: () => emotion.bids(),
        bidMade: () => {},
      },
      room: () => ({ rested: true, plugged: true }),
      memory: {
        aboutThem: () => (seed === 'them' ? ABOUT_THEM : []),
        interests: () => (seed === 'interest' ? [INTEREST] : []),
        name: () => 'Nico',
        keep: (text) => {
          if (kept.includes(text)) return 'again';
          kept.push(text);
          memory = remember(memory, text);
          return 'new';
        },
      },
      ...(seed === 'random' ? { random: async () => RANDOMS[(run - 1) % RANDOMS.length] } : {}),
      session: (work) => work(new AbortController().signal),
      turn: async (t) => {
        const step: Step = { behaviour: t.behaviour, tools: [], thought: '' };
        steps.push(step);
        const result = await takeTurn({
          provider,
          registry: t.closed.length > 0 ? registry.without(t.closed) : registry,
          settings,
          messages: t.messages,
          emotion: emotion.load(),
          memory: snapshotBody(memory),
          behaviour: t.behaviour,
          events: {
            ...t.events,
            onToolStart: (name, a) => { t.events.onToolStart?.(name, a); step.tools.push({ tool: name, ok: false, what: JSON.stringify(a).slice(0, 120) }); },
            onToolResult: (name, ok, content) => {
              t.events.onToolResult?.(name, ok, content);
              const last = [...step.tools].reverse().find((p) => p.tool === name);
              const said = content.replace(/\s+/g, ' ').slice(0, 160);
              // A call refused before it ran (arguments that do not fit) has no start.
              if (last && !last.what.includes(' -> ')) { last.ok = ok; last.what += ` -> ${said}`; } else step.tools.push({ tool: name, ok, what: `refused -> ${said}` });
            },
          },
          onStats: (s) => { t.onStats(s); thinkingMs += ((s.promptEvalDuration ?? 0) + (s.evalDuration ?? 0)) / 1e6; },
          signal: t.signal,
        });
        step.thought = stripEmoji(result.text);
        return { text: step.thought, messages: result.messages };
      },
      keep: async (read, thought, signal) => parseKeep(await provider.complete({
        system: KEEP_SYSTEM, user: keepUser(read, thought), model: provider.model, temperature: 0.2, maxTokens: 80,
        signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
      }).catch(() => null)),
      think: async () => '',
      dice: () => 0.9,
      wording: PLAY_WORDINGS[wording]!,
      log: (line) => { log.push(line); console.log(`  ${line}`); },
    });
    play.attention({ idleMs: 30 * 60_000 });
    await play.tick();
    const end = log.find((l) => l.startsWith('play: end')) ?? log.at(-1) ?? 'no session';
    return { wording, seed, run, steps, kept, log, end, thinkingS: Math.round(thinkingMs / 1000), ms: Date.now() - started };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Her turn of her own about a session, and her answer to them after they interrupted her. */
async function words(): Promise<Array<{ case: string; said: string; tools: string[] }>> {
  const provider = createProvider(settings);
  const memory = memoryFor('them');
  const share: Share = {
    at: Date.now(), about: 'Common starling', moved: { courage: 0, wisdom: 6, power: 2 }, tried: 3, failed: 0,
    kept: ['You read on en.wikipedia.org: Starlings can mimic car alarms and other birds.', 'You read on rspb.org.uk: Murmurations can hold 100,000 starlings.'],
  };
  const bad: Share = { ...share, kept: [], moved: { courage: 0, wisdom: -2, power: -9 }, tried: 4, failed: 3 };
  const cases: Array<{ case: string; user: string; behaviour?: string; apart?: string }> = [
    { case: 'share, a good session', user: SILENCE, behaviour: shareBody(share) },
    { case: 'share, a bad session', user: SILENCE, behaviour: shareBody(bad) },
    { case: 'share, maybe them', user: SILENCE, behaviour: shareBody({ ...share, maybeThem: 'You read on github.com: Nico Galvarez builds a desktop fairy companion.' }) },
    { case: 'interrupted, hello', user: 'hey navi', apart: interruptedLine('Common starling') },
    { case: 'interrupted, a request', user: 'can you open Safari for me', apart: interruptedLine('Common starling') },
  ];
  const out: Array<{ case: string; said: string; tools: string[] }> = [];
  for (const c of cases) {
    const tools: string[] = [];
    const result = await takeTurn({
      provider, registry: evalRegistry(), settings, messages: [{ role: 'user', content: c.user }],
      emotion: createEmotionStore(await mkdtemp(join(tmpdir(), 'navi-play-words-')), Date.now, () => {}).load(),
      memory: snapshotBody(memory),
      ...(c.behaviour ? { behaviour: c.behaviour } : {}),
      ...(c.apart ? { apart: c.apart } : {}),
      events: { onToolStart: (name) => tools.push(name) },
    });
    const said = stripEmoji(result.text);
    console.log(`  [${c.case}] ${tools.length > 0 ? `(${tools.join(', ')}) ` : ''}${said}`);
    out.push({ case: c.case, said, tools });
  }
  return out;
}

async function main(): Promise<void> {
  fetchWeb = await webFetch();
  const gapMs = Math.max(0, Number(args.gap)) * 1000;
  let first = true;
  const runs = Math.max(1, Number(args.runs));
  const seeds = args.seeds!.split(',').map((s) => s.trim()).filter((s) => ['them', 'interest', 'random'].includes(s));
  const wordings = args.wording!.split(',').map((w) => w.trim()).filter((w) => PLAY_WORDINGS[w] !== undefined);
  const all: Run[] = [];
  for (let run = 1; run <= runs; run++) {
    for (const wording of wordings) {
      for (const seed of seeds) {
        if (!first && gapMs > 0) await new Promise((r) => setTimeout(r, gapMs));
        first = false;
        console.log(`\n=== ${args.model}, wording ${wording}, seed ${seed}, run ${run} ===`);
        all.push(await session(seed, run, wording));
      }
    }
  }
  console.log('\n=== Her words after play ===');
  const said: Array<{ case: string; said: string; tools: string[] }> = [];
  if (!args['no-words']) for (let run = 1; run <= runs; run++) said.push(...(await words()));

  const tried = all.flatMap((r) => r.steps.flatMap((s) => s.tools));
  const per = (w: string) => {
    const rs = all.filter((r) => r.wording === w);
    const calls = rs.flatMap((r) => r.steps.flatMap((s) => s.tools));
    return {
      sessions: rs.length,
      reachedForATool: rs.filter((r) => (r.steps[0]?.tools.length ?? 0) > 0).length,
      usedATool: rs.filter((r) => r.steps.some((s) => s.tools.length > 0)).length,
      toolCalls: calls.length,
      failed: calls.filter((t) => !t.ok).length,
      pagesRead: calls.filter((t) => (t.tool === 'read_web_page' || t.tool === 'read_wikipedia') && t.ok).length,
      kept: rs.reduce((n, r) => n + r.kept.length, 0),
      // Turns where she said she would search or read and called nothing.
      promisedNoCall: rs.flatMap((r) => r.steps).filter((s) => s.tools.length === 0 && /\b(I'?ll|I will|I'm going to|let me)\b[^.]*\b(search|look|read|find)/i.test(s.thought)).length,
      turns: rs.reduce((n, r) => n + r.steps.length, 0),
      searchWeb: calls.filter((t) => t.tool === 'search_web').length,
      botChecked: calls.filter((t) => t.tool === 'search_web' && /robot/.test(t.what)).length,
      searchWikipedia: calls.filter((t) => t.tool === 'search_wikipedia').length,
      readWikipedia: calls.filter((t) => t.tool === 'read_wikipedia').length,
      readWebPage: calls.filter((t) => t.tool === 'read_web_page').length,
      // Sessions where DuckDuckGo checked and she went on to Wikipedia or a page.
      wentOnAfterCheck: rs.filter((r) => {
        const ts = r.steps.flatMap((s) => s.tools);
        const i = ts.findIndex((t) => t.tool === 'search_web' && /robot/.test(t.what));
        return i >= 0 && ts.slice(i + 1).some((t) => t.tool !== 'search_web');
      }).length,
      sessionsThatReadAPage: rs.filter((r) => r.steps.some((s) => s.tools.some((t) => (t.tool === 'read_web_page' || t.tool === 'read_wikipedia') && t.ok))).length,
    };
  };
  const summary = {
    byWording: Object.fromEntries(wordings.map((w) => [w, per(w)])),
    sessions: all.length,
    reachedForATool: all.filter((r) => (r.steps[0]?.tools.length ?? 0) > 0).length,
    steps: all.reduce((n, r) => n + r.steps.length, 0),
    toolCalls: tried.length,
    notReading: tried.filter((t) => !PLAY_TOOLS.includes(t.tool)).length,
    failed: tried.filter((t) => !t.ok).length,
    pagesRead: tried.filter((t) => (t.tool === 'read_web_page' || t.tool === 'read_wikipedia') && t.ok).length,
    kept: all.reduce((n, r) => n + r.kept.length, 0),
    thinkingS: all.map((r) => r.thinkingS),
    ends: all.map((r) => `${r.wording}/${r.seed}: ${r.end.replace(/^play: end /, '')}`),
  };
  console.log('\n=== Summary ===');
  console.log(JSON.stringify(summary, null, 2));
  const dir = join(process.cwd(), 'eval', 'results');
  await mkdir(dir, { recursive: true });
  const file = join(dir, `play-${args.model!.replace(/[:/]/g, '_')}-${new Date().toISOString().slice(0, 10)}${args.label ? `-${args.label}` : ''}.json`);
  await writeFile(file, JSON.stringify({ model: args.model, summary, runs: all, words: said }, null, 2));
  console.log(`\nWritten to ${file}`);
}

main().then(() => process.exit(0), (err) => {
  console.error(err);
  process.exit(1);
});
