/**
 * What a surface may ask core for (ADR 0002 § 3, `query` / `reply`): the data behind the Settings
 * viewers and the ambient judgement. Names match what the desktop shows, e.g. `memory:forget`.
 * Reads return core's own current data; the few writes are the viewers' own remove/reset buttons.
 *
 * Plain Node: no Electron.
 */

import { lastPrompt } from '../prompt/inspector.js';
import { deleteNote } from '../shared/notes.js';
import { forget, recall, remember } from '../shared/memory.js';
import type { McpManager } from './mcp/index.js';
import { mergeSave, toViews } from './mcp/view.js';
import type { EmotionStore, McpStore, MemoryStore, NotesStore } from './stores/index.js';

export interface QueryStores {
  memory: MemoryStore;
  notes: NotesStore;
  emotion: EmotionStore;
  /** Optional: a core without MCP answers no `mcp:` queries. */
  mcp?: { store: McpStore; manager: McpManager };
}

export function createQueries({ memory, notes, emotion, mcp }: QueryStores): (name: string, args: unknown) => unknown {
  const list = () => (mcp ? toViews(mcp.store.load(), mcp.manager.status()) : []);
  return (name, args) => {
    switch (name) {
      case 'memory:get': return memory.load();
      case 'memory:forget':
        if (typeof args === 'string') memory.save(forget(memory.load(), args));
        return memory.load();
      case 'memory:remember':
        if (typeof args === 'string' && args.trim() !== '') memory.save(remember(memory.load(), args));
        return memory.load();
      case 'memory:reset': return memory.reset();
      case 'memory:recall': return recall(memory.load(), typeof args === 'string' ? args : '').lines;
      case 'notes:get': return notes.load();
      case 'notes:delete':
        if (typeof args === 'string') notes.save(deleteNote(notes.load(), args));
        return notes.load();
      case 'emotion:get': return emotion.load();
      case 'emotion:reset': return emotion.reset();
      case 'mcp:list': return list();
      case 'mcp:save': {
        if (!mcp) throw new Error('This core has no MCP.');
        mcp.store.save(mergeSave(mcp.store.load(), args));
        return mcp.manager.sync(mcp.store.load()).then(list);
      }
      case 'mcp:remove': {
        if (!mcp) throw new Error('This core has no MCP.');
        if (typeof args === 'string') mcp.store.save(mcp.store.load().filter((c) => c.name !== args));
        return mcp.manager.sync(mcp.store.load()).then(list);
      }
      case 'prompt:last': return lastPrompt();
      default: throw new Error(`Core does not know the query ${name}.`);
    }
  };
}
