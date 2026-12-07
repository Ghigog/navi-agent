/**
 * Opening and quitting apps, when they ask.
 *
 * Two flat tools rather than one with an action switch: NAV-173 measured that a small model
 * almost never calls a tool whose first argument picks what it does. They sit outside
 * `merged-tools.ts`'s ten for the same reason the goal tools do: they route to no old tool.
 *
 * Every call goes through the gate, so the kill switch stops it and the audit log records it.
 * The policy lets both through without a card (`shared/policy.ts`, APP_ACTIONS): they asked for
 * it, opening changes nothing inside an app, and a quit is the app's own quit, which asks about
 * unsaved work itself.
 *
 * Runs on the desktop (ADR 0002 § 5): core offers the schemas, `main/tool-host.ts` runs them, and
 * `main/apps.ts` is the Mac half.
 */

import type { Action } from '../shared/policy.js';
import type { Tool, ToolResult } from './tools.js';

export const OPEN_APP = 'open_app';
export const QUIT_APP = 'quit_app';
export const APP_TOOLS: readonly string[] = [OPEN_APP, QUIT_APP];

/** What an attempt came to. `name` is the app's real name, which is what she says back. */
export type AppOutcome = { ok: true; name: string } | { ok: false; reason: string };

export interface AppPort {
  open(said: string): Promise<AppOutcome>;
  quit(said: string): Promise<AppOutcome>;
}

/** The part of `main/gate.ts`'s `Gate` these need, duck-typed as in `agent/ui.ts`. */
export interface AppGate {
  attempt(action: Action): Promise<{ proceed: boolean; decision: { reason: string } }>;
}

export interface AppToolsDeps {
  port: AppPort;
  gate: AppGate;
}

const nameArg = { type: 'string', description: 'The app, as they called it, e.g. "Spotify".' };

export function createAppTools(deps: AppToolsDeps): Tool[] {
  const run = async (tool: string, args: Record<string, unknown>): Promise<ToolResult> => {
    const said = typeof args['name'] === 'string' ? args['name'].trim() : '';
    if (said === '') return { content: 'the "name" field is missing', isError: true };

    const gated = await deps.gate.attempt({ name: tool, detail: said, args: { name: said } });
    if (!gated.proceed) return { content: gated.decision.reason, isError: true };

    try {
      const out = tool === OPEN_APP ? await deps.port.open(said) : await deps.port.quit(said);
      if (!out.ok) return { content: out.reason, isError: true };
      return {
        content: tool === OPEN_APP
          ? `${out.name} is open.`
          : `${out.name} was asked to quit. If it has unsaved work it will ask them first.`,
      };
    } catch (err) {
      return { content: err instanceof Error ? err.message : String(err), isError: true };
    }
  };

  return [
    {
      schema: {
        name: OPEN_APP,
        description: 'Open an app on their Mac, or bring it to the front, when they ask.',
        parameters: { type: 'object', properties: { name: nameArg }, required: ['name'] },
      },
      run: (args) => run(OPEN_APP, args),
      changes: () => true,
    },
    {
      schema: {
        name: QUIT_APP,
        description: 'Quit an app on their Mac, when they ask you to close it.',
        parameters: { type: 'object', properties: { name: nameArg }, required: ['name'] },
      },
      run: (args) => run(QUIT_APP, args),
      changes: () => true,
    },
  ];
}
