/**
 * Memory persistence rooted at a data directory. Mirrors src/main/memory-store.ts: same file
 * name, same JSON, same shared coerce/consolidate.
 *
 * Every read forgets what has faded to nothing by the clock (memory.md), so time that passed
 * while the app was closed counts, and nothing that has faded can be found or shown.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { coerceMemory, consolidate, EMPTY, fadeMemory, needsConsolidation, type Memory } from '../../shared/memory.js';

export interface MemoryStore {
  load(): Memory;
  save(next: Memory): Memory;
  reset(): Memory;
}

export function createMemoryStore(dir: string, now: () => number = Date.now): MemoryStore {
  const file = join(dir, 'memory.json');
  let cached: Memory | null = null;

  function read(): Memory {
    if (cached) return cached;
    try {
      cached = coerceMemory(JSON.parse(readFileSync(file, 'utf8')));
    } catch {
      // Missing or unreadable is the normal first-run case. She starts knowing nothing.
      cached = structuredClone(EMPTY);
    }
    console.log(`memory loaded: ${cached.facts.length} facts, ${cached.episodes.length} episodes`);
    return cached;
  }

  function load(): Memory {
    const faded = fadeMemory(read(), now());
    if (faded.memory === cached) return faded.memory;
    if (faded.forgotten.length > 0) console.log(`memory faded: forgot ${faded.forgotten.map((e) => `"${e.text}"`).join(', ')}`);
    return save(faded.memory);
  }

  function save(next: Memory): Memory {
    let memory = next;
    if (needsConsolidation(memory)) {
      const result = consolidate(memory);
      memory = result.memory;
      if (result.promoted > 0 || result.dropped > 0) {
        console.log(`memory consolidated: ${result.promoted} promoted, ${result.dropped} forgotten`);
      }
    }
    cached = memory;
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, JSON.stringify(memory, null, 2), 'utf8');
    return memory;
  }

  return { load, save, reset: () => save(structuredClone(EMPTY)) };
}
