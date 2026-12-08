/**
 * What she cannot do right now, held in core (NAV-167).
 *
 * The inputs live in different places: the desktop knows the OS permissions and tells core, the
 * MCP manager knows the connectors, the settings know the window, and the last `brain:check`
 * knows the speed. This gathers them, hands the list to the prompt and to Settings, and says when
 * the prompt's text changed so the model can be warmed on the new prefix.
 */

import { abilitiesBody } from '../prompt/abilities.js';
import type { ToolRegistry } from '../agent/tools.js';
import { abilities, type Ability, type AbilityInputs } from '../shared/abilities.js';
import type { BrainCheckResult } from '../shared/brain.js';
import { providerById } from '../shared/providers.js';
import type { Settings } from '../shared/settings.js';
import type { McpServerStatus } from './mcp/manager.js';

export interface AbilityState {
  /** The list as it stands now. */
  list(): Ability[];
  /** The desktop's report: the OS permissions and whether voice input is on. A field it leaves out keeps what was last said. */
  setDesktop(next: unknown): void;
  /** The result of the last speed check. */
  setBrain(result: BrainCheckResult): void;
  /** Something the list depends on may have changed (a connector, a setting): calls `onChange` if the prompt text did. */
  refresh(): void;
}

export interface AbilityStateDeps {
  settings(): Settings;
  registry: ToolRegistry;
  connectors(): readonly McpServerStatus[];
  /** The prompt prefix is different now: warm the model on it. */
  onChange(): void;
  /** The desktop's last report, so a start-up warm-up reads the abilities the first turn will. */
  remembered?: { load(): unknown; save(report: unknown): void };
}

const STATES = new Set(['granted', 'denied', 'unknown', 'not-required']);
const KEYS = ['screen', 'accessibility', 'microphone', 'helperAccessibility'] as const;

export function createAbilityState(deps: AbilityStateDeps): AbilityState {
  let permissions: NonNullable<AbilityInputs['permissions']> = {};
  let brain: BrainCheckResult | null = null;
  /** Voice is the desktop's setting; core's own copy of settings never hears of it. */
  let voiceInput = false;

  /** Merges a report in; false if it was not one. A field it leaves out keeps what was last said. */
  const take = (next: unknown): boolean => {
    if (next === null || typeof next !== 'object') return false;
    const merged = { ...permissions };
    for (const key of KEYS) {
      const value = (next as Record<string, unknown>)[key];
      if (typeof value === 'string' && STATES.has(value)) merged[key] = value as never;
    }
    permissions = merged;
    const voice = (next as Record<string, unknown>)['voiceInput'];
    if (typeof voice === 'boolean') voiceInput = voice;
    return true;
  };
  // Until the desktop reports this run, the last run's report stands in for it.
  take(deps.remembered?.load() ?? null);

  const list = (): Ability[] => {
    const s = deps.settings();
    return abilities({
      permissions,
      connectors: deps.connectors(),
      brain,
      provider: providerById(s.provider)?.kind === 'cloud' ? 'cloud' : 'local',
      ollamaContext: s.ollamaContext,
      voiceInput,
      tools: new Set(deps.registry.schemas().map((t) => t.name)),
    });
  };

  /** The text last rendered; null until first looked at, since core builds this before its MCP manager. */
  let shown: string | null = null;
  const refresh = (): void => {
    const now = abilitiesBody(list());
    const before = shown;
    shown = now;
    if (before !== null && before !== now) deps.onChange();
  };

  return {
    list,
    refresh,
    setDesktop(next) {
      if (!take(next)) return;
      deps.remembered?.save({ ...permissions, voiceInput });
      refresh();
    },
    setBrain(result) {
      brain = result;
      refresh();
    },
  };
}
