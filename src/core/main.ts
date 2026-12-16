/**
 * `npm run core`: navi-core, headless. Assembles the stores, the conversation, the note and
 * memory tools, reminders and the socket (ADR 0002). Screen, UI and guidance tools are registered
 * as routed tools: they run on a desktop surface, and the model is told so when none is connected.
 *
 * Plain Node: no Electron, and a test walks this file's import graph to keep it so.
 */

import { checkBrain } from '../agent/brain-check.js';
import { createProvider as createAnyProvider, type StreamStats } from '../agent/client.js';
import type { Settings } from '../shared/settings.js';
import { createFatigueMeter } from './fatigue.js';
import { describeBrainCheck } from '../shared/brain.js';
import { createMemoryTools } from '../agent/recall.js';
import { createNoteTools } from '../agent/notes.js';
import { createWebLedger, createWikipediaReader, createWebTools, curlFetch, randomTitle, SEARCH_WEB, SEARCH_WEB_QUIET, SEARCH_WIKIPEDIA } from '../agent/web.js';
import { takeTurn } from '../agent/session.js';
import { createPlay } from './presence/play.js';
import { KEEP_SYSTEM, keepUser, parseKeep } from '../prompt/play.js';
import { isRead, readText } from '../shared/play.js';
import { keywords, stripEmoji } from '../shared/text.js';
import { APP_TOOLS, LIST_OPEN_APPS, OPEN_APP } from '../agent/apps.js';
import { FILE_TOOLS, FILE_WRITES } from '../agent/files.js';
import { MAC_TOOLS, SEND_EMAIL, SEND_IMESSAGE } from '../agent/mac-tools.js';
import { mergeTools } from '../agent/merged-tools.js';
import { ToolRegistry, type Tool } from '../agent/tools.js';
import { createReminders } from '../main/reminders.js';
import { addNote, addReminder, deleteNote, repeating, searchNotes, upcoming } from '../shared/notes.js';
import { addCues, applyWrite, entries, findEntry, prefer, recall, recordEpisode, remember, strengthOf, traceKey, useEntries, type Entry, type Memory } from '../shared/memory.js';
import { knownBody, snapshotBody } from '../prompt/memory.js';
import { FOUND_MAX_CHARS } from '../prompt/behaviour.js';
import { search } from '../shared/lookup.js';
import { resolvePort } from './bind.js';
import { BUILD_STAMP } from './build-stamp.js';
import { CORE_LOG, USAGE_LOG, dataDir, logDir } from './paths.js';
import { createActivityLog, logText, traceLine, type ActivityLog } from './activity-log.js';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { redactText } from '../shared/redact.js';
import { PROVIDERS, type ProviderEntry } from '../shared/providers.js';
import { resetOnRedeploy } from './redeploy.js';
import { DESKTOP_TOOLS } from './desktop-tools.js';
import { HANDS_CAPABILITY, HANDS_DEADLINE_MS, HANDS_TAKE_OVER, HANDS_TOOL, handsSchema, withoutChat } from '../agent/claude-hands.js';
import { createMcpManager } from './mcp/index.js';
import { toViews } from './mcp/view.js';
import { createBotApi } from '../telegram/bot-api.js';
import { readTelegramSettings } from '../telegram/settings.js';
import { createTelegramSurface } from '../telegram/surface.js';
import { judgementProvider } from '../agent/judgement.js';
import { createPresence } from './presence/index.js';
import { createBids } from './presence/bids.js';
import { createTouchFelt } from './presence/touch.js';
import { createAbilityState } from './abilities.js';
import { canDo, glanceInstructions, glanceLine, parseGlance } from '../prompt/glance.js';
import { BANNER_READ_INSTRUCTIONS, bannerLine, parseBannerRead } from '../prompt/notification.js';
import { createGoalKeeper } from './goals.js';
import { createQueries } from './queries.js';
import { createRuntime } from './runtime.js';
import { createGut, type SavedGut } from '../agent/gut.js';
import { createCoreServer } from './server.js';
import {
  createCalendarCacheStore, createDiagnosticsStore, createEmotionStore, createGoalsStore, createHabitsStore, createInterruptionStore, createTricksStore, createMcpStore,
  createMemoryStore, createNotesStore, createOutcomeLogStore, createSessionStore, createSettingsStore,
  createDesktopReportStore, createFatigueStore, createPlayStore,
} from './stores/index.js';
import { newestUnconfirmed } from '../shared/tricks.js';

/** How long shutdown waits for the session summary before giving up on it. */
export const SHUTDOWN_MS = 10_000;
/** How long the first warm-up waits for MCP servers, whose tools are part of what it sends. */
export const MCP_WARM_WAIT_MS = 5000;

// Stderr: the desktop starts core with stdout ignored and reads stderr to say why it stopped (an
// EADDRINUSE there is the one failure it waits out). On stdout every reason was lost.
// Every line also goes to the log on disk, once it is open.
let activity: ActivityLog | null = null;
const log = (line: string): void => {
  console.error(line);
  activity?.write('core', line);
};



/**
 * Every provider core makes reports what each request cost to the fatigue meter, once there is
 * one: the turns, her one-word reads, glances, warm-ups and speed checks alike.
 */
let spent: ((stats: StreamStats) => void) | null = null;
const createProvider = (settings: Settings) => createAnyProvider(settings, { onUsage: (stats) => spent?.(stats) });

/** Set once the Telegram surface is up; `brain:info` tells surfaces so the statement can say it. */
let telegramOn = false;

/** `npm run core -- --check`: time her model here, say so plainly, and exit. Needs no token. */
async function runCheck(): Promise<void> {
  const loaded = createSettingsStore(dataDir()).load();
  const result = await checkBrain(loaded, { createProvider });
  log(describeBrainCheck(result));
  if (result.kind === 'local' && result.tokensPerSecond !== null) {
    log(`navi-core: ${result.tokensPerSecond.toFixed(1)} tokens a second, first token in ${result.firstTokenMs?.toFixed(0)} ms, load ${result.loadMs?.toFixed(0) ?? 'unknown'} ms.`);
  }
  process.exit(result.verdict === 'ok' ? 0 : 1);
}

async function main(): Promise<void> {
  if (process.argv.includes('--check')) return runCheck();
  const token = process.env.NAVI_CORE_TOKEN ?? '';
  if (token === '') {
    log('navi-core: NAVI_CORE_TOKEN is not set; refusing to start.');
    process.exit(1);
  }

  const dir = dataDir();
  const settings = createSettingsStore(dir);
  // Keys to mask in the log, read again at most every few seconds: a key changed in Settings is
  // masked from then on, and a busy turn does not reload settings once a line.
  let known: { at: number; keys: string[] } = { at: 0, keys: [] };
  const secrets = (): string[] => {
    if (Date.now() - known.at > 5000) {
      const s = settings.load();
      known = { at: Date.now(), keys: [...(PROVIDERS as readonly ProviderEntry[]).flatMap((p) => (p.keySetting ? [String(s[p.keySetting])] : [])), s.coreToken, token] };
    }
    return known.keys;
  };
  activity = createActivityLog({ file: join(logDir(), CORE_LOG), redact: (text) => redactText(text, secrets()) });
  log(`navi-core: started, build ${BUILD_STAMP}`);
  log(`navi-core: data directory ${dir}`);
  log(`navi-core: log ${activity.file}`);
  process.on('uncaughtException', (err) => {
    log(`navi-core: crashed: ${logText(err, Infinity)}`);
    process.exit(1);
  });
  const emotion = createEmotionStore(dir, Date.now, log);
  const habitsStore = createHabitsStore(dir);
  // What she has seen of their habits is something she remembers: it goes when her memories do.
  // Anything kept that she did not hold before is new about them and new to know: it resets her
  // Courage and Wisdom clocks (`shared/restless.ts`). A reset is not something learned.
  const memoryStore = ((store) => ({
    ...store,
    save: (next: Memory) => {
      const held = new Set(entries(store.load()).map((e) => traceKey(e.kind, e.text)));
      const saved = store.save(next);
      const fresh = entries(saved).find((e) => !held.has(traceKey(e.kind, e.text)));
      if (fresh !== undefined) emotion.newMemory(fresh.text);
      return saved;
    },
    reset: () => { habitsStore.reset(); return store.reset(); },
  }))(createMemoryStore(dir));
  const sessionStore = createSessionStore(dir);
  const notesStore = createNotesStore(dir);
  const mcpStore = createMcpStore(dir);
  const interruptionStore = createInterruptionStore(dir);
  const tricksStore = createTricksStore(dir);
  const outcomeLogStore = createOutcomeLogStore(dir);
  const calendarStore = createCalendarCacheStore(dir);
  const diagnostics = createDiagnosticsStore(dir);
  const goalsStore = createGoalsStore(dir);
  // What she spends each day and how strained the Mac is (shared/fatigue.ts).
  // Its own small log, so a few days of it can be handed over without the rest (Nico, 12 Dec 2026).
  const usageLog = createActivityLog({ file: join(logDir(), USAGE_LOG), maxBytes: 2 * 1024 * 1024, keep: 1 });
  const fatigue = createFatigueMeter({ store: createFatigueStore(dir), settings: settings.load, log, usage: (kind, text) => usageLog.write(kind, text) });
  spent = (stats) => fatigue.spent(stats);
  // Before anything loads emotion or memory: a redeploy starts her new (emotions.md § 10).
  resetOnRedeploy({ dir, stamp: BUILD_STAMP, emotion, memory: memoryStore, sessions: sessionStore, log });

  const registry = new ToolRegistry();
  // Today's tools by their own names; the model is offered the seven merged over them (NAV-154).
  const builtIn: Tool[] = [];
  let reminders: ReturnType<typeof createReminders> | null = null;

  for (const tool of createNoteTools({
    save: (text, tags) => {
      const result = addNote(notesStore.load(), text, tags);
      notesStore.save(result.store);
      return result.note;
    },
    remind: (text, due, repeat) => {
      const result = addReminder(notesStore.load(), text, due, Date.now(), repeat);
      notesStore.save(result.store);
      reminders?.refresh();
      return result.note;
    },
    search: (query) => searchNotes(notesStore.load(), query),
    upcoming: () => upcoming(notesStore.load()),
    repeating: () => repeating(notesStore.load()),
    remove: (id) => {
      notesStore.save(deleteNote(notesStore.load(), id));
      reminders?.refresh();
    },
    guesses: () => emotion.load().levels.courage === 'high',
  })) builtIn.push(tool);

  for (const tool of createMemoryTools({
    load: memoryStore.load,
    save: (next) => { memoryStore.save(next); },
    past: sessionStore,
  })) builtIn.push(tool);

  // The manager needs the runtime's gate and the runtime needs the manager's queries: tie them late.
  let runtime!: ReturnType<typeof createRuntime>;
  // The first sync is followed by the start-up warm-up below; a later one (an explicit change in
  // Settings) changes the tool description, so it is followed by a warm-up of its own (NAV-162).
  let started = false;
  const abilityState = createAbilityState({
    settings: settings.load,
    registry,
    connectors: () => mcp.status(),
    remembered: createDesktopReportStore(dir),
    onChange: () => {
      // A connector connected or a permission was granted: steps waiting on it are ready (NAV-166).
      goals.abilitiesChanged(abilityState.list());
      if (started) runtime.warmUp();
    },
  });
  const goals = createGoalKeeper({
    store: goalsStore,
    registry,
    abilities: () => abilityState.list(),
    emit: (event) => runtime.emit(event),
    // After the turn that started or ended the goal, off the reply path (NAV-151).
    onToolsChanged: () => { if (started) runtime.warmUp(); },
  });
  const mcp = createMcpManager({
    registry,
    gate: { attempt: (action) => runtime.gate.attempt(action) },
    onStatus: (statuses) => {
      runtime.emit({ type: 'mcp', servers: toViews(mcpStore.load(), statuses) });
      abilityState.refresh();
    },
    onListChanged: () => { if (started) runtime.warmUp(); },
  });

  const presence = createPresence({
    clock: {
      now: Date.now,
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
    },
    settings: settings.load,
    interruption: interruptionStore,
    outcomeLog: outcomeLogStore,
    calendar: calendarStore.load,
    recall: (query) => recall(memoryStore.load(), query).lines,
    notes: (query) => searchNotes(notesStore.load(), query).map((n) => n.text),
    emotion: emotion.load,
    model: judgementProvider,
  });

  // Her wish to speak first. `runtime` exists by the time anything here is called.
  const bids = createBids({
    clock: {
      now: Date.now,
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
    },
    settings: settings.load,
    emotion,
    // Sleepy wins over restless: a tired Navi does not go looking for something new.
    tired: () => fatigue.tiredness() !== 'rested',
    think: (thought, checkIn) => runtime.think(thought, checkIn),
    unconfirmed: () => newestUnconfirmed(tricksStore.list()),
    remember: (query) => recall(memoryStore.load(), query).lines,
    habits: habitsStore,
    glance: async (app, title) => parseGlance(await runtime.word(glanceInstructions(canDo(abilityState.list())), glanceLine(app, title))),
    readBanner: async (texts) => parseBannerRead(await runtime.word(BANNER_READ_INSTRUCTIONS, bannerLine(texts))),
    near: () => runtime.emit({ type: 'near' }),
    log,
  });

  // What she makes of being touched: how she holds herself, and sometimes a word (emotions.md §14).
  const touchFelt = createTouchFelt({
    clock: {
      now: Date.now,
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
    },
    settings: settings.load,
    emotion,
    word: (system, user) => runtime.word(system, user),
    think: (thought) => runtime.think(thought),
    stance: (stance) => runtime.stance(stance),
    sound: (noise) => runtime.sound(noise),
    noticed: () => bids.noticed(),
    log,
  });

  // Time to herself when they are away (`presence/play.ts`). Her reading tools only, registered
  // below once the runtime can route a search to the desktop.
  const playRegistry = new ToolRegistry();
  const play = createPlay({
    clock: {
      now: Date.now,
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
    },
    settings: settings.load,
    store: createPlayStore(dir),
    emotion,
    room: () => fatigue.room(),
    memory: {
      aboutThem: () => entries(memoryStore.load()).filter((e) => !isRead(e.text))
        .map((e) => (e.kind === 'fact' ? e.text : e.kind === 'like' ? `They like ${e.text}` : `They dislike ${e.text}`)),
      interests: () => {
        const memory = memoryStore.load();
        const now = Date.now();
        return entries(memory).filter((e) => e.kind === 'fact' && isRead(e.text))
          .sort((a, b) => strengthOf(memory, b, now) - strengthOf(memory, a, now)).map((e) => e.text);
      },
      name: () => memoryStore.load().relationship.name,
      keep: (text) => {
        const memory = memoryStore.load();
        // The same thing read again, in other words, is a use of what she holds, not a new memory.
        const words = keywords(readText(text));
        const held = entries(memory).find((e) => {
          if (e.kind !== 'fact' || !isRead(e.text)) return false;
          const theirs = keywords(readText(e.text));
          const shared = [...words].filter((w) => theirs.has(w)).length;
          return shared >= Math.max(2, Math.ceil(0.6 * Math.min(words.size, theirs.size)));
        });
        if (held !== undefined) {
          memoryStore.save(useEntries(memory, [held]));
          return 'again';
        }
        memoryStore.save(remember(memory, text));
        return 'new';
      },
    },
    random: () => randomTitle(curlFetch),
    session: (work) => runtime.play(work),
    turn: async (t) => {
      const s = settings.load();
      const result = await takeTurn({
        provider: createProvider(s),
        registry: t.closed.length > 0 ? playRegistry.without(t.closed) : playRegistry,
        settings: s,
        messages: t.messages,
        emotion: emotion.load(),
        memory: snapshotBody(memoryStore.load()),
        behaviour: t.behaviour,
        events: t.events,
        onStats: t.onStats,
        signal: t.signal,
      });
      return { text: stripEmoji(result.text), messages: result.messages };
    },
    keep: async (read, thought, signal) => {
      const s = settings.load();
      const provider = createProvider(s);
      const reply = await provider.complete({
        system: KEEP_SYSTEM,
        user: keepUser(read, thought),
        model: s.sentimentModel === '' ? provider.model : s.sentimentModel,
        temperature: 0.2,
        maxTokens: 80,
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      }).catch(() => null);
      return parseKeep(reply);
    },
    think: (thought) => runtime.think(thought),
    log,
  });

  /** The facts and preferences the last search put in front of her, until that turn is scored. */
  let handed: Entry[] = [];

  /** Set once the tools are registered: offers Mail, Calendar and Messages while a desktop does. */
  let syncMacTools = (): void => {};
  /** Her own tools set aside while Claude is her hands, to give back when it is not. */
  const taken = new Map<string, Tool>();
  // Her gut (emotions.md §15): its own small model in local Ollama, its heads kept beside her
  // other files. Got ready now so the first turn already has a reading; without it nothing changes.
  const gutFile = join(dir, 'gut.json');
  const gut = createGut({
    baseUrl: () => settings.load().ollamaBaseUrl,
    load: async () => JSON.parse(await readFile(gutFile, 'utf8')) as SavedGut,
    save: (saved) => writeFile(gutFile, JSON.stringify(saved)),
    log,
  });
  void gut.warm();

  runtime = createRuntime({
    gut,
    onCapabilities: () => syncMacTools(),
    presence,
    // Play hears their attention too: it plays only while they are away.
    bids: {
      attention: (report) => { bids.attention(report); play.attention(report); },
      noticed: () => bids.noticed(),
    },
    touch: touchFelt,
    played: () => play.interrupted(),
    // What she watched go by, said once on their return, and what has worked for her before.
    moments: () => bids.moments(),
    inFront: () => bids.inFront(),
    tricks: tricksStore,
    log,
    onClearLogs: () => { calendarStore.clear(); },
    settings: settings.load,
    createProvider,
    registry,
    abilities: abilityState.list,
    goals,
    emotion,
    diagnostics,
    fatigue,
    onTurn: () => { void mcp.beginTurn(); },
    trace: (entry) => activity?.write(...traceLine(entry)),
    query: createQueries({ memory: memoryStore, sessions: sessionStore, live: () => runtime.currentSession(), notes: notesStore, emotion, diagnostics,
      mcp: { store: mcpStore, manager: mcp },
      presence: { outcomes: outcomeLogStore, settings, calendar: calendarStore },
      brain: { createProvider, telegram: () => telegramOn },
      abilities: abilityState,
      goals,
      devices: () => runtime.connected(),
      fatigue,
      play,
    }),
    // What she has on a question, searched for her before she replies (emotions.md §7, memory.md).
    lookUp: (message) => {
      const found = search({ memory: memoryStore.load(), sessions: sessionStore.list(), notes: notesStore.load() }, message);
      // Only what fits on the line she is shown was handed to her. The first always is, cut or not.
      let length = 0;
      handed = found.entries.filter((entry, i): entry is Entry => {
        length += found.lines[i]!.length + (i > 0 ? 1 : 0);
        return entry !== null && (i === 0 || length <= FOUND_MAX_CHARS);
      });
      return found.lines;
    },
    memory: {
      snapshot: () => snapshotBody(memoryStore.load()),
      known: () => knownBody(memoryStore.load()),
      episode: (text) => { memoryStore.save(recordEpisode(memoryStore.load(), text)); },
      lastEpisode: () => memoryStore.load().episodes.reduce<{ text: string; at: number } | null>((last, e) => (last === null || e.at >= last.at ? e : last), null)?.text ?? '',
      // Their own press of liked or not liked is core at once: it is not something to fade.
      prefer: (text, liked) => { memoryStore.save(prefer(memoryStore.load(), text, liked, Date.now(), { core: true })); },
      session: (lines) => { sessionStore.add(lines); },
      write: (w) => {
        const result = applyWrite(memoryStore.load(), w);
        if (result.ok) memoryStore.save(result.memory);
      },
      again: (id, said) => {
        const entry = findEntry(memoryStore.load(), id);
        if (!('error' in entry)) memoryStore.save(addCues(useEntries(memoryStore.load(), [entry]), entry, said));
      },
      used: () => {
        if (handed.length > 0) memoryStore.save(useEntries(memoryStore.load(), handed));
        handed = [];
      },
    },
  });

  for (const { schema, needs } of DESKTOP_TOOLS) builtIn.push(runtime.routedTool(schema, needs));
  for (const tool of mergeTools(builtIn)) registry.register(tool);
  // After the ten, so the order they were measured in stands (NAV-166).
  goals.register();
  // Opening and quitting apps (agent/apps.ts): outside the ten, routed to the desktop, and
  // registered last so the order the rest were measured in stands.
  for (const { schema, needs } of DESKTOP_TOOLS) {
    if (APP_TOOLS.includes(schema.name)) registry.register({ ...runtime.routedTool(schema, needs), changes: () => true });
    if (schema.name === LIST_OPEN_APPS) registry.register({ ...runtime.routedTool(schema, needs), changes: () => false });
    // Finding, opening, copying and pasting (agent/files.ts). A search changes nothing.
    if (FILE_TOOLS.includes(schema.name)) registry.register({ ...runtime.routedTool(schema, needs), changes: () => FILE_WRITES.includes(schema.name) });
  }
  // Mail, Calendar and Messages on their Mac (agent/mac-tools.ts): registered only while a desktop
  // has that app allowed, so without the connection she is offered no tool she cannot use. Last,
  // after everything measured before them, and again last each time they come back.
  const macTools = DESKTOP_TOOLS.filter((t) => MAC_TOOLS.includes(t.schema.name));
  syncMacTools = () => {
    const have = new Set(registry.schemas().map((s) => s.name));
    let changed = false;
    for (const { schema, needs } of macTools) {
      const want = runtime.offers(needs);
      if (want && !have.has(schema.name)) {
        const sends = schema.name === SEND_EMAIL || schema.name === SEND_IMESSAGE;
        registry.register({ ...runtime.routedTool(schema, needs), changes: () => sends });
        changed = true;
      } else if (!want && have.has(schema.name)) {
        registry.unregister(schema.name);
        changed = true;
      }
    }
    // Claude as her hands (experiment, agent/claude-hands.ts): offered only while a desktop has the
    // setting on, so with it off her tools are exactly as measured. Last, like the Mac's apps.
    // While it is offered, Claude does the clicking: her act_on_ui is withheld and open_app clicks no chat.
    const wantHands = runtime.offers(HANDS_CAPABILITY);
    if (wantHands && !have.has(HANDS_TOOL)) {
      for (const name of HANDS_TAKE_OVER) {
        const own = registry.get(name);
        if (own) taken.set(name, own);
        registry.unregister(name);
      }
      const open = registry.get(OPEN_APP);
      if (open) {
        taken.set(OPEN_APP, open);
        registry.register({ ...open, schema: withoutChat(open.schema) });
      }
      registry.register({ ...runtime.routedTool(handsSchema, HANDS_CAPABILITY, HANDS_DEADLINE_MS), changes: () => true });
      changed = true;
    } else if (!wantHands && have.has(HANDS_TOOL)) {
      registry.unregister(HANDS_TOOL);
      for (const tool of taken.values()) registry.register(tool);
      taken.clear();
      changed = true;
    }
    if (!changed) return;
    abilityState.refresh();
    if (started) runtime.warmUp();
  };
  // Searching the web and reading a page (agent/web.ts): run here in core, change nothing, last.
  // search_web runs on the desktop (main/web-check.ts), where a person can pass DuckDuckGo's check.
  // One numbering for both searches, so "result 2" means what she was shown beside "[2]".
  const webLedger = createWebLedger();
  for (const tool of createWebTools({ log, ledger: webLedger })) {
    if (tool.schema.name !== SEARCH_WEB) { registry.register(tool); continue; }
    const desk = DESKTOP_TOOLS.find((t) => t.schema.name === SEARCH_WEB)!;
    const routed = runtime.routedTool(desk.schema, desk.needs);
    registry.register({
      ...routed,
      run: async (args) => {
        const out = await routed.run(args);
        return out.isError === true ? out : { ...out, content: webLedger.adopt(out.content) };
      },
      changes: () => false,
    });
  }

  // Play's reading tools: the same three, numbered on their own, and a search that never shows
  // DuckDuckGo's check window, since nobody is there to pass it.
  const playLedger = createWebLedger();
  playRegistry.register(createWikipediaReader({ log }));
  for (const tool of createWebTools({ log, ledger: playLedger })) {
    // read_wikipedia stands in search_wikipedia's place: offered both, she mixed their arguments
    // up (12 Dec 2026, `emotions.md` §13 Play).
    if (tool.schema.name === SEARCH_WIKIPEDIA) continue;
    if (tool.schema.name !== SEARCH_WEB) { playRegistry.register(tool); continue; }
    const desk = DESKTOP_TOOLS.find((t) => t.schema.name === SEARCH_WEB)!;
    const routed = runtime.routedTool({ ...desk.schema, name: SEARCH_WEB_QUIET }, desk.needs);
    playRegistry.register({
      schema: desk.schema,
      run: async (args) => {
        const out = await routed.run(args);
        return out.isError === true ? out : { ...out, content: playLedger.adopt(out.content) };
      },
      changes: () => false,
    });
  }

  reminders = createReminders({
    read: notesStore.load,
    write: (next) => { notesStore.save(next); },
    fire: (due) => { for (const note of due) runtime.emit({ type: 'reminder', text: note.text }); },
  });

  const server = await createCoreServer({
    ...(process.env.NAVI_CORE_HOST ? { host: process.env.NAVI_CORE_HOST } : {}),
    // The phone (ADR 0003) reaches the Mac's own core here; the Mac keeps loopback.
    ...(process.env.NAVI_CORE_ALSO_HOST ? { alsoHost: process.env.NAVI_CORE_ALSO_HOST } : {}),
    port: resolvePort(process.env.NAVI_CORE_PORT),
    token,
    onSurface: runtime.onSurface,
    log,
  });
  reminders.start();
  presence.start();
  bids.start();
  play.start();

  const telegramSettings = readTelegramSettings();
  const telegram = telegramSettings
    ? createTelegramSurface({
        api: createBotApi({ token: telegramSettings.token, ...(telegramSettings.apiUrl ? { baseUrl: telegramSettings.apiUrl } : {}) }),
        allowedUserId: telegramSettings.allowedUserId,
        dataDir: dir,
        log,
        desktopActive: runtime.desktopActive,
      })
    : null;
  if (telegram) {
    runtime.onSurface(telegram.surface);
    telegram.start();
    telegramOn = true;
    log('navi-core: Telegram is on');
  } else {
    log('navi-core: Telegram is off (TELEGRAM_BOT_TOKEN and TELEGRAM_ALLOWED_USER_ID are not both set)');
  }
  const mcpWait = new Promise<void>((resolve) => setTimeout(resolve, MCP_WARM_WAIT_MS));
  void Promise.race([mcp.sync(mcpStore.load()), mcpWait]).finally(() => {
    started = true;
    abilityState.refresh();
    // What a goal from before the restart waited for may have happened while core was off.
    goals.abilitiesChanged(abilityState.list());
    runtime.warmUp();
  });

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    log(`navi-core: ${signal}, shutting down`);
    reminders?.stop();
    presence.stop();
    bids.stop();
    play.stop();
    await telegram?.stop();
    await Promise.race([runtime.endSession(), new Promise((resolve) => setTimeout(resolve, SHUTDOWN_MS))]);
    await mcp.close();
    await server.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  // Started by the desktop app: when that app dies without stopping her (a crash, a kill -9), she
  // goes too, instead of holding the port so the next launch cannot start a mind of its own.
  const parent = Number(process.env.NAVI_CORE_PARENT);
  if (Number.isInteger(parent) && parent > 0) {
    setInterval(() => {
      if (!parentAlive(parent)) void shutdown('desktop app gone');
    }, 2000).unref();
  }
}

function parentAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it exists, it just is not ours to signal.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

main().catch((err) => {
  log(`navi-core: could not start: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
