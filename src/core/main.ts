/**
 * `npm run core`: navi-core, headless. Assembles the stores, the conversation, the note and
 * memory tools, reminders and the socket (ADR 0002). Screen, UI and guidance tools are registered
 * as routed tools: they run on a desktop surface, and the model is told so when none is connected.
 *
 * Plain Node: no Electron, and a test walks this file's import graph to keep it so.
 */

import { createProvider } from '../agent/client.js';
import { createMemoryTools } from '../agent/recall.js';
import { createNoteTools } from '../agent/notes.js';
import { ToolRegistry } from '../agent/tools.js';
import { createGate, type Gate } from '../main/gate.js';
import { createReminders } from '../main/reminders.js';
import { addNote, addReminder, searchNotes, upcoming } from '../shared/notes.js';
import { markUsed, prefer, recall, recordEpisode, remember } from '../shared/memory.js';
import { resolvePort } from './bind.js';
import { dataDir } from './paths.js';
import { DESKTOP_TOOLS } from './desktop-tools.js';
import { createMcpManager, type McpManager } from './mcp/index.js';
import { createQueries } from './queries.js';
import { createRuntime } from './runtime.js';
import { createCoreServer } from './server.js';
import { createEmotionStore, createMemoryStore, createNotesStore, createSettingsStore } from './stores/index.js';

/** How long shutdown waits for the session summary before giving up on it. */
export const SHUTDOWN_MS = 10_000;

const log = (line: string): void => console.log(line);

async function main(): Promise<void> {
  const token = process.env.NAVI_CORE_TOKEN ?? '';
  if (token === '') {
    log('navi-core: NAVI_CORE_TOKEN is not set; refusing to start.');
    process.exit(1);
  }

  const dir = dataDir();
  log(`navi-core: data directory ${dir}`);
  const settings = createSettingsStore(dir);
  const emotion = createEmotionStore(dir);
  const memoryStore = createMemoryStore(dir);
  const notesStore = createNotesStore(dir);

  const registry = new ToolRegistry();
  let reminders: ReturnType<typeof createReminders> | null = null;
  let gate: Gate | null = null;
  let mcp: McpManager | null = null;

  for (const tool of createNoteTools({
    save: (text, tags) => {
      const result = addNote(notesStore.load(), text, tags);
      notesStore.save(result.store);
      return result.note;
    },
    remind: (text, due) => {
      const result = addReminder(notesStore.load(), text, due);
      notesStore.save(result.store);
      reminders?.refresh();
      return result.note;
    },
    search: (query) => searchNotes(notesStore.load(), query),
    upcoming: () => upcoming(notesStore.load()),
  })) registry.register(tool);

  for (const tool of createMemoryTools({
    remember: (text) => {
      memoryStore.save(remember(memoryStore.load(), text));
      return text;
    },
    prefer: (text, liked) => {
      memoryStore.save(prefer(memoryStore.load(), text, liked));
    },
  })) registry.register(tool);

  const runtime = createRuntime({
    settings: settings.load,
    createProvider,
    registry,
    emotion,
    query: createQueries({ memory: memoryStore, notes: notesStore, emotion, mcpStatus: () => mcp?.status() ?? [] }),
    beginTurn: async () => {
      gate?.beginTurn();
      await mcp?.beginTurn();
    },
    memory: {
      recall: (query) => {
        const result = recall(memoryStore.load(), query);
        return { lines: result.lines, used: result.used };
      },
      used: (ids) => { memoryStore.save(markUsed(memoryStore.load(), [...ids])); },
      episode: (text) => { memoryStore.save(recordEpisode(memoryStore.load(), text)); },
      prefer: (text, liked) => { memoryStore.save(prefer(memoryStore.load(), text, liked)); },
    },
  });

  // The NAV-91 gate for MCP tools. Approval is a core event any surface can answer.
  gate = createGate({
    allowedApps: () => settings.load().allowedApps.split(',').map((a) => a.trim()).filter((a) => a !== ''),
    confirm: runtime.confirm,
    onAudit: (entry) => log(`action: ${entry.verdict} ${entry.action.name} ${entry.reason}`),
  });
  if (settings.load().halted) gate.halt();
  const manager = createMcpManager({
    registry,
    gate,
    onStatus: (all) => {
      for (const s of all) log(`navi-core: mcp ${s.name}: ${s.text}`);
    },
  });
  mcp = manager;
  // Not awaited: a slow server must not hold up the socket. Failures show as that server's status.
  void manager.sync(settings.load().mcpServers).catch((err: unknown) => {
    log(`navi-core: mcp: ${err instanceof Error ? err.message : String(err)}`);
  });

  for (const { schema, needs } of DESKTOP_TOOLS) registry.register(runtime.routedTool(schema, needs));

  reminders = createReminders({
    read: notesStore.load,
    write: (next) => { notesStore.save(next); },
    fire: (due) => { for (const note of due) runtime.emit({ type: 'reminder', text: note.text }); },
  });

  const server = await createCoreServer({
    ...(process.env.NAVI_CORE_HOST ? { host: process.env.NAVI_CORE_HOST } : {}),
    port: resolvePort(process.env.NAVI_CORE_PORT),
    token,
    onSurface: runtime.onSurface,
    log,
  });
  reminders.start();

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    log(`navi-core: ${signal}, shutting down`);
    reminders?.stop();
    await Promise.race([runtime.endSession(), new Promise((resolve) => setTimeout(resolve, SHUTDOWN_MS))]);
    await mcp?.close();
    await server.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  log(`navi-core: could not start: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
