/**
 * "Show me" (Nico, 16 Dec 2026): what they did while showing her, as steps her own tools do
 * again. Every action maps to one of her tools or is kept as a gap, never dropped (his words:
 * "having a way to check tools to the users actions is really important").
 */
import type { ShownStep } from '../shared/ui-protocol.js';

/** A step of a route she was shown, in her tools' terms. */
export type RouteStep =
  /** act_on_ui press on the item with this text. */
  | { tool: 'press'; text: string }
  /** act_on_ui press on the row that shows the words asked for: the chain's own pick. */
  | { tool: 'press-name' }
  /** A key, as the chain's own keys are pressed. */
  | { tool: 'key'; combo: string }
  /** The words asked for, typed where the keyboard is (in the field with this name, when known). */
  | { tool: 'type-name'; field?: string }
  /** Something none of her tools does; kept so it is seen, not replayed. */
  | { tool: 'gap'; what: string };

const fold = (t: string): string => t.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Their steps as hers. Clicks in another app than the one shown (her own window, the Dock) are
 * gaps; typing that was not the words asked for is a gap with no text in it; Escape ends it.
 */
export function routeFrom(steps: readonly ShownStep[], app: string, words: string): RouteStep[] {
  const want = fold(words);
  const inApp = (a?: { name: string }): boolean => a === undefined || fold(a.name) === fold(app);
  const out: RouteStep[] = [];
  for (const s of steps) {
    if (s.kind === 'key') {
      if (s.combo === 'escape') continue;
      out.push({ tool: 'key', combo: s.combo });
    } else if (s.kind === 'typed') {
      if (s.secure) out.push({ tool: 'gap', what: 'typing in a password field' });
      else if (!inApp(s.app)) out.push({ tool: 'gap', what: `typing in ${s.app!.name}` });
      else if (s.matches) out.push({ tool: 'type-name', ...(s.name ? { field: s.name } : {}) });
      else out.push({ tool: 'gap', what: 'typing something other than the name' });
    } else if (!s.name) {
      out.push({ tool: 'gap', what: `a click on something with no name${s.app ? ` in ${s.app.name}` : ''}` });
    } else if (!inApp(s.app)) {
      out.push({ tool: 'gap', what: `a click on "${s.name}" in ${s.app!.name}` });
    } else if (want !== '' && fold(s.name).includes(want)) {
      out.push({ tool: 'press-name' });
    } else {
      out.push({ tool: 'press', text: s.name });
    }
  }
  return out;
}

/**
 * Only what led to their row: the keys right before the name was typed, the typing, and what
 * came after. Clicks before it were finding the window or a stray click (trial 21: "Conversation
 * with Alejandro Pérez", the chat open before, which no later replay can find).
 */
export function routeToKeep(route: readonly RouteStep[]): RouteStep[] {
  const typedAt = route.findIndex((s) => s.tool === 'type-name');
  if (typedAt < 0) return [...route];
  let from = typedAt;
  while (from > 0 && route[from - 1]!.tool === 'key') from--;
  // One key is enough when the same was pressed twice to open what it opens.
  const keys = route.slice(from, typedAt);
  const lastKey = keys[keys.length - 1];
  return [...(lastKey ? [lastKey] : []), ...route.slice(typedAt)];
}

/** The route in a line for her and the log: "cmd+k, type the name, press their row". */
export function describeRoute(route: readonly RouteStep[]): string {
  return route.map((s) =>
    s.tool === 'press' ? `press "${s.text}"`
    : s.tool === 'press-name' ? 'press their row'
    : s.tool === 'key' ? s.combo
    : s.tool === 'type-name' ? `type the name${s.field ? ` into "${s.field}"` : ''}`
    : `(${s.what}: none of your tools does this)`).join(', ');
}

/** A route worth keeping: something she can do again, ending at their row or a key after the name. */
export function replayable(route: readonly RouteStep[]): boolean {
  return route.some((s) => s.tool !== 'gap') && route.some((s) => s.tool === 'press-name' || s.tool === 'type-name');
}
