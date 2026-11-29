/**
 * Notes (and reminders) rooted at a data directory. Mirrors src/main/notes-store.ts. Every
 * write reaches disk immediately: a reminder that only exists in memory is not a reminder.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { coerceNotes, type Notes } from '../../shared/notes.js';

export interface NotesStore {
  load(): Notes;
  save(next: Notes): Notes;
}

export function createNotesStore(dir: string): NotesStore {
  const file = join(dir, 'notes.json');
  let cached: Notes | null = null;

  return {
    load() {
      if (cached) return cached;
      try {
        cached = coerceNotes(JSON.parse(readFileSync(file, 'utf8')));
      } catch {
        cached = { notes: [] };
      }
      console.log(`notes loaded: ${cached.notes.length}`);
      return cached;
    },
    save(next) {
      cached = next;
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify(next, null, 2), 'utf8');
      return next;
    },
  };
}
