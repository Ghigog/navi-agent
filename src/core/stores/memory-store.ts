/**
 * Memory persistence rooted at a data directory. Mirrors src/main/memory-store.ts: same file
 * name, same JSON, same shared coerce/consolidate.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { coerceMemory, consolidate, EMPTY, needsConsolidation, type Memory } from '../../shared/memory.js';

export interface MemoryStore {
  load(): Memory;
  save(next: Memory): Memory;
  reset(): Memory;
}

export function createMemoryStore(dir: string): MemoryStore {
  const file = join(dir, 'memory.json');
  let cached: Memory | null = null;

  function load(): Memory {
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
