/**
 * The last failures, for Settings to show (NAV-156), rooted at a data directory. Every detail is
 * redacted before it is held or written: a key never reaches this file.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { explainFailure, FAILURE_KINDS, failureDetail, type FailureKind } from '../../shared/failures.js';
import { PROVIDERS, type ProviderEntry } from '../../shared/providers.js';
import { redactText } from '../../shared/redact.js';
import type { Settings } from '../../shared/settings.js';

export const MAX_DIAGNOSTICS = 50;
/** Long enough for a provider's message; a whole error page is cut. */
export const MAX_DETAIL = 1000;

export interface Diagnostic {
  /** Epoch milliseconds. */
  at: number;
  kind: FailureKind;
  /** The raw error, redacted. */
  detail: string;
  /** The app's words for Settings, as the settings stood when it failed. */
  cause: string;
  fix: string;
}

export interface DiagnosticsStore {
  /** Newest first. */
  list(): Diagnostic[];
  record(failure: { at: number; kind: FailureKind; error: unknown }, settings: Settings): void;
}

const secretsOf = (s: Settings): string[] => [
  ...(PROVIDERS as readonly ProviderEntry[]).flatMap((p) => (p.keySetting ? [String(s[p.keySetting])] : [])),
  s.coreToken,
];

const isDiagnostic = (x: unknown): x is Diagnostic => {
  const d = x as Partial<Diagnostic> | null;
  return typeof d?.at === 'number' && (FAILURE_KINDS as readonly string[]).includes(d.kind as string) &&
    typeof d.detail === 'string' && typeof d.cause === 'string' && typeof d.fix === 'string';
};

export function createDiagnosticsStore(dir: string, log: (line: string) => void = (l) => console.error(l)): DiagnosticsStore {
  const file = join(dir, 'diagnostics.json');
  let cached: Diagnostic[] | null = null;

  const list = (): Diagnostic[] => {
    if (cached) return cached;
    try {
      const stored: unknown = JSON.parse(readFileSync(file, 'utf8'));
      cached = Array.isArray(stored) ? stored.filter(isDiagnostic).slice(0, MAX_DIAGNOSTICS) : [];
    } catch {
      cached = [];
    }
    return cached;
  };

  return {
    list,
    record({ at, kind, error }, settings) {
      // Redacted before it is cut, so a key cannot be left half-showing at the edge.
      const detail = redactText(failureDetail(error), secretsOf(settings)).slice(0, MAX_DETAIL);
      cached = [{ at, kind, detail, ...explainFailure(kind, settings) }, ...list()].slice(0, MAX_DIAGNOSTICS);
      try {
        mkdirSync(dir, { recursive: true });
        writeFileSync(file, JSON.stringify(cached, null, 2), 'utf8');
      } catch (err) {
        // Reporting a failure must not become one: the list is still held in memory.
        log(`navi-core: could not save diagnostics: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  };
}
