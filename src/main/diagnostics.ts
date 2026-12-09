/**
 * The desktop's side of diagnostics (NAV-157). Core keeps what went wrong while she was thinking;
 * this app keeps what went wrong on this machine (the microphone, her voice, a reply that was
 * really JSON, a core it could not start), and Settings shows both as one list, newest first.
 * It also remembers when the owner last looked, so the fairy's menu can show a dot on Settings
 * while something is unseen, and when they last cleared the list. Only what is current is shown:
 * nothing from before the last Clear, and nothing older than a day.
 *
 * No Electron: the core's list and the clock arrive as dependencies, so it runs under test.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDiagnosticsStore, type Diagnostic, type DiagnosticsStore } from '../core/stores/diagnostics-store.js';
import { classify, coreKind, failureDetail, type FailureKind } from '../shared/failures.js';
import type { Settings } from '../shared/settings.js';

/** How long an entry stays in the list on its own. */
export const DIAGNOSTIC_MAX_AGE = 24 * 60 * 60 * 1000;

export interface DiagnosticsHubDeps {
  /** A directory this app owns. */
  dir: string;
  settings(): Settings;
  /** Core's own list; rejects when core cannot be reached. */
  fromCore(): Promise<Diagnostic[]>;
  now?(): number;
  /** Test seam: the store of this app's own entries. */
  store?: DiagnosticsStore;
}

export interface DiagnosticsHub {
  /** Something went wrong here. Never throws. */
  record(kind: FailureKind, error: unknown): void;
  /** Core's entries and this app's, newest first. `seen` marks all of them as looked at. */
  list(seen?: boolean): Promise<Diagnostic[]>;
  /** True when an entry is newer than the last time the list was looked at. */
  hasUnseen(): Promise<boolean>;
  /** Hides everything listed so far, or only the one entry named. Never throws. */
  clear(one?: { at: number; kind: string }): void;
}

/**
 * The kind for a failure that is not the model's (a core that would not start, a dropped link):
 * the model-specific kinds would put the wrong cause in Settings.
 */
export function classifyHere(error: unknown, settings: Settings): FailureKind {
  const core = coreKind(failureDetail(error));
  if (core) return core;
  const kind = classify(error, settings);
  return kind.startsWith('model_') ? 'unknown' : kind;
}

export function createDiagnosticsHub(deps: DiagnosticsHubDeps): DiagnosticsHub {
  const now = deps.now ?? Date.now;
  const store = deps.store ?? createDiagnosticsStore(deps.dir);
  const seenFile = join(deps.dir, 'diagnostics-seen.json');

  /** `dismissed` holds the entries cleared one at a time, each as `keyOf` names it. */
  interface Marks { seenAt: number; clearedAt: number; dismissed: string[] }
  const keyOf = (d: { at: number; kind: string }): string => `${d.at}:${d.kind}`;
  const marks = (): Marks => {
    try {
      const { seenAt, clearedAt, dismissed } = JSON.parse(readFileSync(seenFile, 'utf8')) as Partial<Record<keyof Marks, unknown>>;
      return {
        seenAt: typeof seenAt === 'number' ? seenAt : 0,
        clearedAt: typeof clearedAt === 'number' ? clearedAt : 0,
        dismissed: Array.isArray(dismissed) ? dismissed.filter((k): k is string => typeof k === 'string') : [],
      };
    } catch {
      return { seenAt: 0, clearedAt: 0, dismissed: [] };
    }
  };
  const seenAt = (): number => marks().seenAt;
  const saveMarks = (change: Partial<Marks>): void => {
    try {
      // The directory is only made when this app records a failure of its own. Without this, on a
      // machine where every entry so far came from core, nothing was saved and Clear did nothing.
      mkdirSync(deps.dir, { recursive: true });
      writeFileSync(seenFile, JSON.stringify({ ...marks(), ...change }), 'utf8');
    } catch {
      // Not saved is only a dot that stays, or a card that comes back.
    }
  };

  const merged = async (): Promise<Diagnostic[]> => {
    const theirs = await deps.fromCore().catch(() => [] as Diagnostic[]);
    const { clearedAt, dismissed } = marks();
    const after = Math.max(clearedAt, now() - DIAGNOSTIC_MAX_AGE);
    const gone = new Set(dismissed);
    return [...theirs, ...store.list()].filter((d) => d.at > after && !gone.has(keyOf(d))).sort((a, b) => b.at - a.at);
  };

  return {
    record(kind, error) {
      try {
        store.record({ at: now(), kind, error }, deps.settings());
      } catch {
        // Reporting a failure must not become one.
      }
    },
    async list(seen = false) {
      const all = await merged();
      if (seen && all[0] !== undefined) saveMarks({ seenAt: Math.max(all[0].at, seenAt()) });
      return all;
    },
    async hasUnseen() {
      const newest = (await merged())[0];
      return newest !== undefined && newest.at > seenAt();
    },
    clear(one) {
      if (one === undefined) return saveMarks({ clearedAt: now(), dismissed: [] });
      // Only what could still be listed is worth remembering: the rest is hidden by its age.
      const after = Math.max(marks().clearedAt, now() - DIAGNOSTIC_MAX_AGE);
      const kept = marks().dismissed.filter((k) => Number(k.split(':')[0]) > after);
      saveMarks({ dismissed: [...new Set([...kept, keyOf(one)])] });
    },
  };
}
