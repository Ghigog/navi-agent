/**
 * Kept session transcripts (NAV-171): one JSON file per finished session under `sessions/` in the
 * data directory, searched by `recall` and listed in the memory viewer. Decayed as episodes are:
 * a session nothing has retrieved in `DECAY_MS` is deleted the next time the store is read or
 * written.
 */

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { coerceSession, decaySessions, newSession, SESSION_PREFIX, type SessionLog } from '../../shared/memory.js';

export interface SessionStore {
  /** Every kept session, oldest first, decay applied. */
  list(): SessionLog[];
  /** Keeps a finished session. Nothing is kept for one with no lines. */
  add(lines: readonly string[], at?: number): SessionLog | null;
  /** Deletes one session. False if there was none with that id. */
  remove(id: string): boolean;
  /** Marks sessions as retrieved, which is what decay reads. */
  used(ids: readonly string[], at?: number): void;
  reset(): void;
}

/** Only ids this store made name a file, so an id from a surface cannot reach outside the folder. */
const SAFE_ID = new RegExp(`^${SESSION_PREFIX}[a-z0-9-]+$`);

export function createSessionStore(dir: string, now: () => number = Date.now): SessionStore {
  const folder = join(dir, 'sessions');
  let cached: SessionLog[] | null = null;

  const file = (id: string): string => join(folder, `${id}.json`);
  const write = (s: SessionLog): void => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(file(s.id), JSON.stringify(s), 'utf8');
  };

  /** Drops what has decayed, from disk as well. */
  function prune(all: SessionLog[]): SessionLog[] {
    const kept = decaySessions(all, now());
    if (kept.length !== all.length) {
      const keep = new Set(kept.map((s) => s.id));
      for (const s of all) if (!keep.has(s.id)) rmSync(file(s.id), { force: true });
    }
    return kept;
  }

  function list(): SessionLog[] {
    if (cached === null) {
      let names: string[] = [];
      try {
        names = readdirSync(folder).filter((n) => n.endsWith('.json'));
      } catch {
        // No folder yet: nothing kept.
      }
      const read: SessionLog[] = [];
      for (const name of names) {
        try {
          const s = coerceSession(JSON.parse(readFileSync(join(folder, name), 'utf8')));
          if (s && SAFE_ID.test(s.id)) read.push(s);
        } catch {
          // One unreadable file is one lost session, not a store that will not open.
        }
      }
      cached = read.sort((a, b) => a.at - b.at);
    }
    cached = prune(cached);
    return [...cached];
  }

  return {
    list,
    add(lines, at = now()) {
      const session = newSession(lines, at);
      if (session === null) return null;
      const all = list();
      write(session);
      cached = [...all, session];
      return session;
    },
    remove(id) {
      if (!SAFE_ID.test(id)) return false;
      const all = list();
      if (!all.some((s) => s.id === id)) return false;
      rmSync(file(id), { force: true });
      cached = all.filter((s) => s.id !== id);
      return true;
    },
    used(ids, at = now()) {
      const set = new Set(ids);
      cached = list().map((s) => {
        if (!set.has(s.id)) return s;
        const next = { ...s, usedAt: at, uses: s.uses + 1 };
        write(next);
        return next;
      });
    },
    reset() {
      rmSync(folder, { recursive: true, force: true });
      cached = [];
    },
  };
}
