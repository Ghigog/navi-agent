/**
 * The desktop's last report of OS permissions and voice input, kept across core restarts.
 *
 * Core warms the model on start-up before the desktop has reported. Without the last report the
 * warm-up reads abilities from defaults, the report then changes the prompt by a few tokens, and
 * the first message re-reads all of it: about 7 s on `gemma4:e2b`, whose sliding window keeps
 * Ollama from reusing a prefix past the first difference.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export interface DesktopReportStore {
  /** What was last reported, or null. Not checked here: `setDesktop` takes only what it knows. */
  load(): unknown;
  save(report: unknown): void;
}

export function createDesktopReportStore(dir: string): DesktopReportStore {
  const file = join(dir, 'desktop-report.json');
  return {
    load() {
      try {
        return JSON.parse(readFileSync(file, 'utf8')) as unknown;
      } catch {
        return null;
      }
    },
    save(report) {
      try {
        mkdirSync(dir, { recursive: true });
        writeFileSync(file, JSON.stringify(report, null, 2), 'utf8');
      } catch {
        // Only a start-up warm-up is worse without it.
      }
    },
  };
}
