/**
 * Routes they showed her ("show me", 16 Dec 2026), one per app: how a chat is opened there, as
 * her tools' steps. Kept beside chat-picks.json; a route that later fails is forgotten.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { RouteStep } from '../agent/show-me.js';

const fold = (t: string): string => t.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').toLowerCase().trim();

export interface ChatRoutes {
  get(app: string): RouteStep[] | null;
  set(app: string, route: RouteStep[] | null): void;
}

export function createChatRoutes(file: string): ChatRoutes {
  let routes: Record<string, RouteStep[]> = {};
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (raw && typeof raw === 'object') routes = raw as Record<string, RouteStep[]>;
  } catch { /* none yet */ }
  const save = (): void => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(routes));
    } catch { /* kept in memory only */ }
  };
  return {
    get: (app) => routes[fold(app)] ?? null,
    set: (app, route) => {
      if (route === null) delete routes[fold(app)];
      else routes[fold(app)] = route;
      save();
    },
  };
}
