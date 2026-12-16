/**
 * The desktop's tool host (ADR 0002 § 5): the tools only this machine can run — seeing the
 * screen, pointing, walking through steps, reading and acting on the UI — registered by the
 * desktop surface and executed here when core routes a `call` frame to it.
 *
 * Electron-free. The tools are the existing ones (agent/screen.ts, guidance.ts, ui.ts) passed in;
 * `act_on_ui` keeps `gate.attempt` as its gate dependency, so every routed write is still checked,
 * confirmed and stopped by halt (NAV-91) — nothing here decides safety.
 */

import type { Tool, ToolResult } from '../agent/tools.js';
import type { Point } from '../shared/geometry.js';
import type { CallFrame } from '../shared/protocol.js';

/**
 * `setup`: asking macOS for a permission, or lighting a piece of the triforce, which only this
 * machine can do. `apps`: opening and quitting apps on it. `mail`, `mac-calendar`, `messages`: the
 * Mac's own apps, each once macOS allowed it (`shared/mac-connector.ts`).
 */
export type Capability = 'screen' | 'pointing' | 'ui' | 'setup' | 'apps' | 'web' | 'mail' | 'mac-calendar' | 'messages' | 'claude';

export interface HostedTool {
  capability: Capability;
  tool: Tool;
}

export interface ToolHostDeps {
  tools: HostedTool[];
  /** Capabilities this desktop currently offers (settings, permissions). Read per call. */
  enabled(): readonly Capability[];
  /** NAV-99: the sample the call carried, or nothing, in which case the cursor is frozen now. */
  freeze(sample?: Point): void;
  /** The gate's per-turn write budget starts again. */
  beginTurn(): void;
  /** core-link's `result`. */
  result(callId: string, outcome: { ok: boolean; data?: unknown; reason?: string }): void;
  /** The call's context (her turn, their words), just before the tool runs. */
  context?(context: Record<string, unknown>): void;
  /** Told what each call came to, for the senses log (`shared/senses-log.ts`). */
  observed?(tool: string, ok: boolean, content: string): void;
}

export interface ToolHost {
  /** For core-link's hello and `caps`: the enabled capabilities that have a tool behind them. */
  capabilities(): Capability[];
  /** core-link's `onCall`. Always answers, never rejects. */
  handleCall(call: CallFrame): Promise<void>;
}

const isPoint = (x: unknown): x is Point => {
  if (x === null || typeof x !== 'object') return false;
  const p = x as Record<string, unknown>;
  return typeof p['x'] === 'number' && Number.isFinite(p['x']) && typeof p['y'] === 'number' && Number.isFinite(p['y']);
};

const asArgs = (x: unknown): Record<string, unknown> =>
  x !== null && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {};

export function createToolHost(deps: ToolHostDeps): ToolHost {
  const byName = new Map(deps.tools.map((t) => [t.tool.schema.name, t]));
  let lastTurn: number | null = null;

  const capabilities = (): Capability[] => {
    const on = new Set(deps.enabled());
    return [...new Set(deps.tools.map((t) => t.capability))].filter((c) => on.has(c));
  };

  return {
    capabilities,

    async handleCall(call) {
      const answer = (r: ToolResult): void => {
        try { deps.observed?.(call.tool, r.isError !== true, r.content); } catch { /* a log must not fail a call */ }
        if (r.isError) { deps.result(call.callId, { ok: false, reason: r.content }); return; }
        const { isError: _unused, ...data } = r;
        deps.result(call.callId, { ok: true, data });
      };
      try {
        const hosted = byName.get(call.tool);
        if (!hosted) return answer({ content: `The desktop has no tool named "${call.tool}".`, isError: true });
        if (!capabilities().includes(hosted.capability)) {
          return answer({ content: `${call.tool} is not available on the desktop right now.`, isError: true });
        }

        const turn = call.context?.['turn'];
        const newTurn = typeof turn !== 'number' || turn !== lastTurn;
        if (typeof turn === 'number') lastTurn = turn;
        if (newTurn) deps.beginTurn();

        const cursor = call.context?.['cursor'];
        if (isPoint(cursor)) deps.freeze({ x: cursor.x, y: cursor.y });
        else if (newTurn) deps.freeze();

        deps.context?.(call.context ?? {});
        answer(await hosted.tool.run(asArgs(call.args)));
      } catch (err) {
        deps.result(call.callId, { ok: false, reason: `${call.tool} failed: ${err instanceof Error ? err.message : String(err)}` });
      }
    },
  };
}
