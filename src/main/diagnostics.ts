/**
 * The desktop's side of diagnostics (NAV-157). Core keeps what went wrong while she was thinking;
 * this app keeps what went wrong on this machine (the microphone, her voice, a reply that was
 * really JSON, a core it could not start), and Settings shows both as one list, newest first.
 * It also remembers when the owner last looked, so the fairy's menu can show a dot on Settings
 * while something is unseen.
 *
 * No Electron: the core's list and the clock arrive as dependencies, so it runs under test.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDiagnosticsStore, type Diagnostic, type DiagnosticsStore } from '../core/stores/diagnostics-store.js';
import { classify, coreKind, failureDetail, type FailureKind } from '../shared/failures.js';
import type { Settings } from '../shared/settings.js';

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

  const seenAt = (): number => {
    try {
      const n = (JSON.parse(readFileSync(seenFile, 'utf8')) as { seenAt?: unknown }).seenAt;
      return typeof n === 'number' ? n : 0;
    } catch {
      return 0;
    }
  };
  const markSeen = (at: number): void => {
    try {
      writeFileSync(seenFile, JSON.stringify({ seenAt: at }), 'utf8');
    } catch {
      // Not seen is only a dot that stays.
    }
  };

  const merged = async (): Promise<Diagnostic[]> => {
    const theirs = await deps.fromCore().catch(() => [] as Diagnostic[]);
    return [...theirs, ...store.list()].sort((a, b) => b.at - a.at);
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
      if (seen && all[0] !== undefined) markSeen(Math.max(all[0].at, seenAt()));
      return all;
    },
    async hasUnseen() {
      const newest = (await merged())[0];
      return newest !== undefined && newest.at > seenAt();
    },
  };
}
