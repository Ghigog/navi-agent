/**
 * Settings rooted at a data directory. Mirrors src/main/settings-store.ts, with one addition
 * for a headless host: OPENAI_API_KEY from the environment wins over settings.json and is never
 * written back to disk. The only place settings reach disk or a log.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { applyUpdate, coerce, DEFAULTS, type Settings } from '../../shared/settings.js';
import { redact } from '../../shared/redact.js';

export interface SettingsStore {
  /** Settings as in effect: the environment's API key, if set, overrides the stored one. */
  load(): Settings;
  save(next: unknown): Settings;
}

export function createSettingsStore(dir: string, env: NodeJS.ProcessEnv = process.env): SettingsStore {
  const file = join(dir, 'settings.json');
  // What settings.json holds. Kept apart from the effective value so the env key cannot leak to disk.
  let stored: Settings | null = null;

  const readStored = (): Settings => {
    if (stored) return stored;
    try {
      stored = coerce(JSON.parse(readFileSync(file, 'utf8')));
    } catch {
      // Missing or unreadable file is the normal first-run case.
      stored = { ...DEFAULTS };
    }
    return stored;
  };

  const effective = (s: Settings): Settings => (env.OPENAI_API_KEY ? { ...s, openaiApiKey: env.OPENAI_API_KEY } : s);

  // A caller that saves what load() returned echoes the env key back; it must not reach disk.
  const withoutEnvKey = (patch: unknown): unknown => {
    if (!env.OPENAI_API_KEY || patch === null || typeof patch !== 'object') return patch;
    const { openaiApiKey, ...rest } = patch as Record<string, unknown>;
    return openaiApiKey === env.OPENAI_API_KEY ? rest : patch;
  };

  return {
    load() {
      const result = effective(readStored());
      console.log('settings loaded:', redact(result));
      return result;
    },
    save(next) {
      stored = applyUpdate(readStored(), withoutEnvKey(next));
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify(stored, null, 2), 'utf8');
      const result = effective(stored);
      console.log('settings saved:', redact(result));
      return result;
    },
  };
}
