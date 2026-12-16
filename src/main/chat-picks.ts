/**
 * What opened a chat before (step 2 of the clicks plan, 16 December 2026): for an app and the
 * words asked with, the text of the item whose press opened it. Kept in a small JSON file in her
 * data folder, so it outlives a restart. A pick that later opens another chat is forgotten.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const fold = (t: string): string => t.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

export interface ChatPicks {
  get(app: string, words: string): string | null;
  set(app: string, words: string, text: string | null): void;
}

/** At most this many kept; the oldest go first. */
const MAX = 200;

export function createChatPicks(file: string): ChatPicks {
  let picks: Record<string, string> = {};
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (raw && typeof raw === 'object') picks = Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  } catch { /* none yet */ }
  const key = (app: string, words: string): string => `${fold(app)}|${fold(words)}`;
  const save = (): void => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(picks));
    } catch { /* kept in memory only */ }
  };
  return {
    get: (app, words) => picks[key(app, words)] ?? null,
    set: (app, words, text) => {
      const k = key(app, words);
      delete picks[k];
      if (text !== null) picks[k] = text;
      const keys = Object.keys(picks);
      if (keys.length > MAX) for (const old of keys.slice(0, keys.length - MAX)) delete picks[old];
      save();
    },
  };
}
