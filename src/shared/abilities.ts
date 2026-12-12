/**
 * What she can and cannot do right now (NAV-167).
 *
 * A model only knows the tools in front of it; it has no idea what is missing, so it invents an
 * ability or gives up without a reason. This is the list of what is missing, and why.
 *
 * Pure: the state goes in, the list comes out. Core holds the state (permissions the desktop
 * reports, connector status, the last speed check) and renders the list twice: into her static
 * prompt (`src/prompt/abilities.ts`) and into Settings (`abilityCopy`, the app's own voice).
 */

import type { BrainCheckResult } from './brain.js';
import type { PermissionState } from './onboarding.js';

export type AbilityStatus = 'can' | 'needs_setup' | 'not_built' | 'beyond_this_home';

/** The OS permissions that gate an ability. */
export type AbilityPermission = 'screen' | 'accessibility' | 'microphone';

/** What would change a `needs_setup`, and where Settings sends the user for it. */
export type AbilityFix =
  | { kind: 'permission'; permission: AbilityPermission }
  | { kind: 'connector'; connector: 'email' | 'calendar' }
  | { kind: 'setting'; setting: 'voiceInput' };

/**
 * Why a `beyond_this_home` ability is out of reach. Memory (RAM) is not here: nothing measures
 * it, and she should not claim a cause nobody checked.
 */
export type BeyondReason = 'speed' | 'reading';

export type AbilityId =
  | 'see' | 'point' | 'act' | 'notes' | 'reminders' | 'repeating' | 'routines'
  | 'email' | 'calendar' | 'documents' | 'thinking' | 'voice';

export interface Ability {
  id: AbilityId;
  status: AbilityStatus;
  fix?: AbilityFix;
  reason?: BeyondReason;
  /** `reading` only: about how many pages fit at once. */
  pages?: number;
}

export interface AbilityInputs {
  /** What the desktop last reported. A permission it has not reported is unknown, and unknown is not denied. */
  permissions?: Partial<Record<AbilityPermission | 'helperAccessibility', PermissionState>>;
  /** The MCP servers and how each is doing. */
  connectors: readonly { name: string; state: 'connecting' | 'connected' | 'failed' | 'off' }[];
  /** The last `brain:check`, or null if none has been run. */
  brain: BrainCheckResult | null;
  /** Whether her model runs on this side of the internet. A hosted model's window is not known here. */
  provider: 'local' | 'cloud';
  ollamaContext: number;
  voiceInput: boolean;
  /** The names of the tools registered, as the model sees them. */
  tools: ReadonlySet<string>;
}

/** Words per page, and how much of the window the prompt, the history and her reply keep for themselves. */
const WORDS_PER_PAGE = 500;
const TOKENS_PER_WORD = 4 / 3;
const WINDOW_RESERVE = 2500;
/** From this many pages up, "too long for me" is rarely true, so it is not said. */
export const READS_FINE_PAGES = 20;

/** How many pages fit in a window of `context` tokens, once her own prompt and reply are out of it. */
export function pagesFor(context: number): number {
  return Math.max(1, Math.round(((context - WINDOW_RESERVE) / TOKENS_PER_WORD) / WORDS_PER_PAGE));
}

/** The connectors she knows by kind, matched on the name the user gave the server. */
const KNOWN_CONNECTORS: Record<'email' | 'calendar', RegExp> = {
  email: /mail|imap|gmail/i,
  calendar: /calendar|gcal/i,
};

/** The tool that is there only while the Mac's own app is connected. Named here: `shared/` imports nothing from `agent/`. */
const MAC_TOOL_FOR: Record<'email' | 'calendar', string> = { email: 'send_email', calendar: 'read_calendar' };

const denied = (p: PermissionState | undefined): boolean => p === 'denied';

const has = (inputs: AbilityInputs, pattern: RegExp): boolean => [...inputs.tools].some((t) => pattern.test(t));

/** In a stable order: the order of her prompt lines and of Settings. */
export function abilities(inputs: AbilityInputs): Ability[] {
  const p = inputs.permissions ?? {};
  const out: Ability[] = [];
  const add = (a: Ability): void => { out.push(a); };

  const screen = (id: 'see' | 'point'): Ability =>
    denied(p.screen)
      ? { id, status: 'needs_setup', fix: { kind: 'permission', permission: 'screen' } }
      : { id, status: 'can' };
  add(screen('see'));
  add(screen('point'));
  add(denied(p.accessibility) || denied(p.helperAccessibility)
    ? { id: 'act', status: 'needs_setup', fix: { kind: 'permission', permission: 'accessibility' } }
    : { id: 'act', status: 'can' });

  const built = (id: AbilityId, tool: string): Ability => ({ id, status: inputs.tools.has(tool) ? 'can' : 'not_built' });
  add(built('notes', 'save_note'));
  add(built('reminders', 'set_reminder'));
  add(built('repeating', 'set_reminder'));
  add({ id: 'routines', status: has(inputs, /routine/i) ? 'can' : 'not_built' });

  for (const connector of ['email', 'calendar'] as const) {
    // A connector by its name, or the Mac's own Mail or Calendar (agent/mac-tools.ts), whose tools are offered only while allowed.
    const up = inputs.tools.has(MAC_TOOL_FOR[connector])
      || inputs.connectors.some((c) => c.state === 'connected' && KNOWN_CONNECTORS[connector].test(c.name));
    add(up ? { id: connector, status: 'can' } : { id: connector, status: 'needs_setup', fix: { kind: 'connector', connector } });
  }

  // Speed before reading: it is the one that changes how every answer feels.
  const slow = inputs.brain?.kind === 'local' && inputs.brain.verdict === 'too_slow';
  add(slow ? { id: 'thinking', status: 'beyond_this_home', reason: 'speed' } : { id: 'thinking', status: 'can' });

  const pages = pagesFor(inputs.ollamaContext);
  add(inputs.provider === 'local' && pages < READS_FINE_PAGES
    ? { id: 'documents', status: 'beyond_this_home', reason: 'reading', pages }
    : { id: 'documents', status: 'can' });

  add(denied(p.microphone) && inputs.voiceInput
    ? { id: 'voice', status: 'needs_setup', fix: { kind: 'permission', permission: 'microphone' } }
    : inputs.voiceInput
      ? { id: 'voice', status: 'can' }
      : { id: 'voice', status: 'needs_setup', fix: { kind: 'setting', setting: 'voiceInput' } });

  return out;
}

/** Only what she cannot do, in order. */
export const cannot = (list: readonly Ability[]): Ability[] => list.filter((a) => a.status !== 'can');

// --- Settings copy: the app's own plain voice ------------------------------------------------

const NAME: Record<AbilityId, string> = {
  see: 'Seeing your screen',
  point: 'Pointing at things',
  act: 'Acting in your apps',
  notes: 'Notes',
  reminders: 'Reminders',
  repeating: 'Repeating reminders',
  routines: 'Routines',
  email: 'Email',
  calendar: 'Calendar',
  documents: 'Reading long documents',
  thinking: 'Thinking quickly',
  voice: 'Hearing you',
};

const PERMISSION_NAME: Record<AbilityPermission, string> = {
  screen: 'Screen Recording',
  accessibility: 'Accessibility',
  microphone: 'Microphone',
};

export const abilityName = (a: Ability): string => NAME[a.id];

/** One plain sentence for Settings: what is missing and what would change it. */
export function abilityCopy(a: Ability): string {
  switch (a.status) {
    case 'can': return 'Works.';
    case 'not_built': return 'This version cannot do this yet.';
    case 'beyond_this_home':
      return a.reason === 'speed'
        ? 'This home is too slow for her to think quickly. She needs an online model, or a faster computer.'
        : `She can read about ${a.pages ?? 0} pages at once here. A larger reading window needs more memory.`;
    case 'needs_setup': {
      const fix = a.fix;
      if (fix?.kind === 'permission') return `Needs ${PERMISSION_NAME[fix.permission]} access.`;
      if (fix?.kind === 'connector') return `Connect ${fix.connector} in the connectors list.`;
      return 'Turn on voice input under Voice.';
    }
  }
}
