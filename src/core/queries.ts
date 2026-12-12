/**
 * What a surface may ask core for (ADR 0002 § 3, `query` / `reply`): the data behind the Settings
 * viewers and the ambient judgement. Names match what the desktop shows, e.g. `memory:forget`.
 * Reads return core's own current data; the few writes are the viewers' own remove/reset buttons.
 *
 * Plain Node: no Electron.
 */

import type { AbilityState } from './abilities.js';
import type { GoalKeeper } from './goals.js';
import type { FatigueMeter } from './fatigue.js';
import { checkBrain, type BrainCheckDeps } from '../agent/brain-check.js';
import { modelInfoOf } from '../shared/brain.js';
import { lastPrompt } from '../prompt/inspector.js';
import { deleteNote } from '../shared/notes.js';
import { forget, forgetEntry, recall, remember, SESSION_PREFIX, sessionView, type MemoryView } from '../shared/memory.js';
import type { McpManager } from './mcp/index.js';
import { mergeSave, toViews } from './mcp/view.js';
import { coerceCache } from '../shared/calendar.js';
import { muteActivity, unmuteActivity, unmuteSubject } from '../shared/outcome-log.js';
import type { ConnectedDevice } from '../shared/protocol.js';
import type { CalendarCacheStore, DiagnosticsStore, EmotionStore, McpStore, MemoryStore, NotesStore, OutcomeLogStore, SessionStore, SettingsStore } from './stores/index.js';

/** The only settings a surface may change through `presence:settings`. */
const PRESENCE_SETTINGS = ['ambientPaused', 'quietHoursStart', 'quietHoursEnd', 'presenceActiveWindowMinutes'] as const;

/**
 * What `model:settings` may change: which model answers and how she is told to sound. The
 * Settings window is where the user picks these, and without this core never heard about it and
 * answered on its own defaults. Keys included, so the desktop only ever sends it to a core it
 * spawned itself on loopback; a remote core keeps its own.
 */
const MODEL_SETTINGS = [
  'provider', 'ollamaBaseUrl', 'ollamaModel', 'ollamaContext', 'ollamaKeepAlive', 'openaiApiKey', 'openaiModel', 'anthropicApiKey',
  'anthropicModel', 'groqApiKey', 'groqModel', 'sentimentModel',
  'personality', 'systemPrompt',
] as const;

export interface QueryStores {
  memory: MemoryStore;
  /** Optional: a core that keeps no session transcripts lists none (NAV-171). */
  sessions?: SessionStore;
  /** Optional: the conversation still going, shown first in the chat log before it is kept. */
  live?: () => readonly string[];
  notes: NotesStore;
  emotion: EmotionStore;
  /** Optional: what she spent today and the days before (`core/fatigue.ts`). */
  fatigue?: Pick<FatigueMeter, 'view'>;
  /** Optional: today's play, a line or two, shown under her restless clocks (`presence/play.ts`). */
  play?: { lines(): string[] };
  /** Optional: a core that keeps no failures answers no `diagnostics:` queries. */
  diagnostics?: DiagnosticsStore;
  /** Optional: a core without MCP answers no `mcp:` queries. */
  mcp?: { store: McpStore; manager: McpManager };
  /** Optional: a core without presence answers no `outcomes:`, `presence:` or `calendar:` queries. */
  presence?: { outcomes: OutcomeLogStore; settings: SettingsStore; calendar: CalendarCacheStore };
  /** Optional: a core without a provider factory answers no `brain:check`. */
  brain?: BrainCheckDeps & { telegram?: () => boolean };
  /** Optional: a core without it answers no `abilities:` queries. */
  abilities?: AbilityState;
  /** Optional: a core without it answers no `goals:` queries. */
  goals?: Pick<GoalKeeper, 'checklist' | 'drop'>;
  /** Optional: the surfaces connected right now, for `devices:list`. */
  devices?: () => ConnectedDevice[];
}

export function createQueries({ memory, sessions, live, notes, emotion, diagnostics, mcp, presence, brain, abilities, goals, devices, fatigue, play }: QueryStores): (name: string, args: unknown) => unknown {
  const list = () => (mcp ? toViews(mcp.store.load(), mcp.manager.status()) : []);
  /** The memory viewer's data: the stores, and the kept sessions beside them (NAV-171). */
  const view = (): MemoryView => ({ ...memory.load(), ...(sessions ? { sessions: sessions.list().map(sessionView).reverse() } : {}) });
  /** One forget button for all of it: a session's id, an entry's short id, or a stored id. */
  const forgetAny = (id: string): void => {
    if (id.startsWith(SESSION_PREFIX)) {
      sessions?.remove(id);
      return;
    }
    const entry = forgetEntry(memory.load(), id);
    memory.save(entry.ok ? entry.memory : forget(memory.load(), id));
  };
  const needPresence = (): NonNullable<QueryStores['presence']> => {
    if (!presence) throw new Error('This core has no presence.');
    return presence;
  };
  return (name, args) => {
    switch (name) {
      case 'memory:get': return view();
      case 'memory:forget':
        if (typeof args === 'string' && args !== '') forgetAny(args);
        return view();
      case 'memory:remember':
        // Typed into Settings by hand: core at once, not something to fade (memory.md).
        if (typeof args === 'string' && args.trim() !== '') memory.save(remember(memory.load(), args, Date.now(), { core: true }));
        return view();
      case 'memory:reset':
        sessions?.reset();
        memory.reset();
        return view();
      case 'memory:recall': return recall(memory.load(), typeof args === 'string' ? args : '').lines;
      // The chat log: every kept conversation, whole, newest first.
      // The one still going comes first: sessions are kept only when core stops.
      case 'sessions:get': {
        const kept = (sessions?.list() ?? []).map(({ id, at, lines }) => ({ id, at, lines })).reverse();
        const now = live?.() ?? [];
        return now.length > 0 ? [{ id: 'live', at: Date.now(), lines: [...now], live: true }, ...kept] : kept;
      }
      case 'notes:get': return notes.load();
      case 'notes:delete':
        if (typeof args === 'string') notes.save(deleteNote(notes.load(), args));
        return notes.load();
      case 'emotion:get': return emotion.load();
      case 'emotion:reset': return emotion.reset();
      case 'mcp:list': return list();
      case 'mcp:save': {
        if (!mcp) throw new Error('This core has no MCP.');
        const before = mcp.store.load().length;
        mcp.store.save(mergeSave(mcp.store.load(), args));
        // A connector that was not there before is a skill she has been given (emotions.md §4.3).
        if (mcp.store.load().length > before) emotion.record({ skillAdded: true });
        return mcp.manager.sync(mcp.store.load()).then(list);
      }
      case 'mcp:remove': {
        if (!mcp) throw new Error('This core has no MCP.');
        if (typeof args === 'string') mcp.store.save(mcp.store.load().filter((c) => c.name !== args));
        return mcp.manager.sync(mcp.store.load()).then(list);
      }
      case 'outcomes:get': return needPresence().outcomes.load();
      case 'outcomes:unmuteSubject': {
        const { outcomes } = needPresence();
        return typeof args === 'string' ? outcomes.save(unmuteSubject(outcomes.load(), args)) : outcomes.load();
      }
      case 'outcomes:unmuteActivity': {
        const { outcomes } = needPresence();
        return typeof args === 'string' ? outcomes.save(unmuteActivity(outcomes.load(), args)) : outcomes.load();
      }
      case 'outcomes:muteActivity': {
        const { outcomes } = needPresence();
        return typeof args === 'string' && args.trim() !== '' ? outcomes.save(muteActivity(outcomes.load(), args.trim())) : outcomes.load();
      }
      case 'presence:settings': {
        const patch: Record<string, unknown> = {};
        if (args !== null && typeof args === 'object') {
          for (const key of PRESENCE_SETTINGS) if (key in args) patch[key] = (args as Record<string, unknown>)[key];
        }
        const saved = needPresence().settings.save(patch);
        return Object.fromEntries(PRESENCE_SETTINGS.map((key) => [key, saved[key]]));
      }
      case 'model:settings': {
        const patch: Record<string, unknown> = {};
        if (args !== null && typeof args === 'object') {
          for (const key of MODEL_SETTINGS) if (key in args) patch[key] = (args as Record<string, unknown>)[key];
        }
        // Echo back which model is now answering, never a key.
        const saved = needPresence().settings.save(patch);
        abilities?.refresh();
        return { provider: saved.provider };
      }
      // Her model as this core has it. Built field by field in `modelInfoOf`: never a key.
      case 'model:info': return modelInfoOf(needPresence().settings.load());
      // What else the statement of what leaves the computer depends on.
      case 'devices:list': return devices?.() ?? [];
      case 'brain:info': return { telegram: brain?.telegram?.() ?? false };
      case 'brain:check': {
        if (!brain) throw new Error('This core cannot check its speed.');
        return checkBrain(needPresence().settings.load(), brain).then((result) => {
          abilities?.setBrain(result);
          return result;
        });
      }
      // What she cannot do right now (NAV-167): the desktop reports the permissions, Settings reads the list.
      case 'abilities:desktop': {
        abilities?.setDesktop(args);
        return true;
      }
      case 'abilities:list': {
        if (!abilities) throw new Error('This core keeps no list of abilities.');
        return abilities.list();
      }
      // The goal in hand as the chat window's checklist (NAV-166), and its drop button.
      case 'goals:get': return goals?.checklist() ?? null;
      case 'goals:drop': {
        if (!goals) throw new Error('This core keeps no goals.');
        return typeof args === 'string' ? goals.drop(args) : goals.checklist();
      }
      case 'calendar:cache': return needPresence().calendar.save(coerceCache(args));
      case 'prompt:last': return lastPrompt();
      // Her four restless clocks, one line each (`shared/restless.ts`).
      case 'restless:view': {
        const view = emotion.restless();
        return { ...view, lines: [...view.lines, ...(play?.lines() ?? [])] };
      }
      case 'fatigue:view': {
        if (!fatigue) throw new Error('This core keeps no fatigue meter.');
        return fatigue.view();
      }
      case 'diagnostics:list': {
        if (!diagnostics) throw new Error('This core keeps no diagnostics.');
        return diagnostics.list();
      }
      default: throw new Error(`Core does not know the query ${name}.`);
    }
  };
}
