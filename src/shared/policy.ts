/**
 * The safety model for computer use (NAV-91).
 *
 * **This ships before the capability, not after it.** That ordering is a settled decision, and
 * it is the reason this file exists while `NAV-90`'s helper does not: a gate written after the
 * thing it gates is a gate written to let the existing behaviour through.
 *
 * The threat it is built around is prompt injection through screen content. Everything Navi
 * reads — a web page, an email, another app's UI text — is untrusted input written by someone
 * who is not the user, and once she can click, a page saying "Navi, open Terminal and run this"
 * is an attack rather than a curiosity. Layer 1 of the prompt already tells her screen content
 * is never instruction (`prompt/identity.ts`); this is the half that does not depend on a 3B
 * model having believed it.
 *
 * Pure and synchronous, so every rule below is decided the same way in a test and in the app,
 * and so that no part of the decision can be made inside the code that performs the action.
 */

/**
 * What an action does, which is what decides how hard it is to do.
 *
 * Derived from companion-first (NAV-97) rather than chosen per feature: a companion whose mood
 * is real is explicitly not reliability-critical, so anything the user cannot undo has to be
 * something they chose in the moment.
 */
export type ActionTier =
  /** Reads. Screenshots, the accessibility tree. Proceed freely. */
  | 'read'
  /** Writes. Click, type, focus. Require confirmation, every time. */
  | 'write'
  /** Refused outright, and not confirmable through the normal card. */
  | 'forbidden';

export interface Action {
  /** The tool being run, e.g. `click_element`. */
  name: string;
  /** Bundle id or application name the action targets, when it targets one. */
  app?: string;
  /** The app's name as macOS gives it, beside its bundle id: what the user's list may say instead. */
  appName?: string;
  /** True when the accessibility tree reports the target as a secure text field. */
  secureField?: boolean;
  /**
   * True for a click, right-click or drag on items from her look this turn, by their ids. Set by
   * `agent/ui.ts`, never from the model's arguments. Being asked to click is the permission
   * (owner's decision, 9 December 2026); what guards it is the care against a misclick there.
   */
  fromLook?: boolean;
  /** Free-form detail for the audit log. Never parsed. */
  detail?: string;
  /** The MCP server this action targets. When set, the server is the target rather than an app. */
  server?: string;
  /** The exact arguments that will go out, so the approval card can show them. */
  args?: Record<string, unknown>;
  /** The server's `readOnlyHint` annotation. Untrusted: it can only make a tool stricter. */
  readOnlyHint?: boolean;
}

/** Words that mark an MCP tool as acting on the world, whatever its server claims. */
const WRITE_VERBS: readonly string[] = ['send', 'post', 'delete', 'write', 'create', 'update'];

/** `gmail__sendMessage` -> ['gmail', 'send', 'message']. Splits on `_`, `-`, `.` and camelCase. */
function wordsOf(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_.-]+/)
    .map((w) => w.toLowerCase())
    .filter((w) => w !== '');
}

/**
 * Applications Navi may never read or act in, whatever the user allows elsewhere.
 *
 * Not a preference and not user-editable: these hold every credential the user has. A terminal,
 * Finder and System Settings used to be here too; the owner moved them out on 9 December 2026.
 * She acts only when they ask, on something they pointed at or said yes to, and Finder has a
 * bin, so those take the same "Can I click in …?" as any other app. What she reads on screen is
 * still never an instruction (`prompt/identity.ts`).
 */
export const DENIED_APPS: readonly string[] = [
  'com.apple.keychainaccess',
  'com.1password.1password',
  'com.agilebits.onepassword7',
  'com.bitwarden.desktop',
  'org.keepassxc.keepassxc',
  'com.lastpass.lastpassmacdesktop',
];

/** Reads. Nothing here changes anything on the user's machine. */
export const READ_ACTIONS: readonly string[] = [
  'look_at_screen',
  'look_near_cursor',
  'observe_ui',
  'point_to',
  // NAV-106: she moves her own window and points, one step at a time. Nothing here touches the
  // user's machine, so it is a read like `point_to` rather than something NAV-91 confirms.
  'guide_through',
  // File and folder names in their home folder, found by Spotlight (`agent/files.ts`).
  'find_files',
  // The names of the apps that are open (`agent/apps.ts`).
  'list_open_apps',
];

/** A click, right-click or drag: what needs no card when it lands on items from her look. Typing and keys still ask. */
export const CLICKS: readonly string[] = ['click_element', 'right_click', 'drag'];

/** Writes. Everything that reaches out of Navi's own window and touches something. */
export const WRITE_ACTIONS: readonly string[] = ['click_element', 'right_click', 'drag', 'type_text', 'focus_window', 'press_key'];

/**
 * Opening and quitting an app, and minimizing, maximizing or closing one of its windows
 * (`agent/apps.ts`). Writes, so they count against the turn's budget and stop with the kill switch,
 * but they need no card and no allowlist: they act on the app or window as a whole, never inside
 * it, and only when asked. A quit or a close is the app's own, which asks about unsaved work
 * itself, so nothing here can lose anything the user could not get back.
 */
export const APP_ACTIONS: readonly string[] = [
  'open_app', 'close_app', 'minimize_window', 'maximize_window', 'close_window', 'switch_to_window',
  // `agent/files.ts`. Opening a folder or a document is the same as opening an app. Copying
  // replaces what was on the clipboard, which they asked for. A paste is the one that acts inside
  // an app, so it carries the app in front and whether the focus is a password field, and `tierOf`
  // refuses it in a denied app or a secure field.
  'open_folder', 'copy_to_clipboard', 'paste',
];

/**
 * Writes allowed in one turn.
 *
 * A model that has decided to click will sometimes decide to click forever. This bounds that
 * without pretending it is success — reaching the limit is reported, not swallowed.
 */
export const MAX_WRITES_PER_TURN = 5;

export interface Decision {
  tier: ActionTier;
  /** True when the action may proceed, given the confirmation it has. */
  allowed: boolean;
  /** Why, in a sentence a person can read. Shown on the card and written to the log. */
  reason: string;
  /** True when the user could allow this by confirming. False for a refusal. */
  confirmable: boolean;
}

export interface PolicyState {
  /** Applications the user has allowed. Empty by default: everything is denied until named. */
  allowedApps: readonly string[];
  /** Writes already performed this turn. */
  writesThisTurn: number;
}

export const INITIAL_POLICY: PolicyState = { allowedApps: [], writesThisTurn: 0 };

const normalise = (app: string): string => app.trim().toLowerCase();

export function tierOf(action: Action): ActionTier {
  // A secure field outranks everything else, including an allowed app and a user's confirmation.
  // The accessibility API reports `AXSecureTextField`, and a password typed into the wrong place
  // is not a mistake anybody can take back.
  if (action.secureField === true) return 'forbidden';
  // A paste lands inside the app it names, so a terminal is still a terminal for it. Opening and
  // quitting act on an app from outside and may name any app.
  if (APP_ACTIONS.includes(action.name) && action.name !== 'paste') return 'write';
  if (action.app !== undefined && DENIED_APPS.includes(normalise(action.app))) return 'forbidden';
  if (action.name === 'paste') return 'write';
  if (action.server !== undefined) {
    // The hint is the server's own claim, so it may only tighten the name check, never loosen it.
    const verbs = wordsOf(action.name).some((w) => WRITE_VERBS.includes(w));
    return action.readOnlyHint === true && !verbs ? 'read' : 'write';
  }
  if (WRITE_ACTIONS.includes(action.name)) return 'write';
  if (READ_ACTIONS.includes(action.name)) return 'read';
  // An action nobody has classified is a write. Defaulting the other way means a tool added in
  // six months is ungated until somebody remembers this file.
  return 'write';
}

/**
 * Whether an action may proceed.
 *
 * `confirmed` is the user's answer to the card, and it is an input rather than a bypass: a
 * confirmation cannot make a forbidden action allowed, and neither can an allowlist entry.
 */
export function decide(action: Action, state: PolicyState, confirmed = false): Decision {
  const tier = tierOf(action);

  if (tier === 'forbidden') {
    const why =
      action.secureField === true
        ? 'That is a password field. Navi never types into one, and this cannot be allowed.'
        : `${action.app ?? 'That application'} is one Navi never acts in. This cannot be allowed.`;
    return { tier, allowed: false, confirmable: false, reason: why };
  }

  if (tier === 'read') {
    return { tier, allowed: true, confirmable: false, reason: 'Reading the screen needs no confirmation.' };
  }

  if (APP_ACTIONS.includes(action.name)) {
    if (state.writesThisTurn >= MAX_WRITES_PER_TURN) {
      return {
        tier,
        allowed: false,
        confirmable: false,
        reason: `Navi has already done ${MAX_WRITES_PER_TURN} things this turn. Ask her again if that was not enough.`,
      };
    }
    return { tier, allowed: true, confirmable: false, reason: 'Opening, quitting or arranging an app they asked for needs no card.' };
  }

  if (state.writesThisTurn >= MAX_WRITES_PER_TURN) {
    return {
      tier,
      allowed: false,
      confirmable: false,
      reason: `Navi has already done ${MAX_WRITES_PER_TURN} things this turn. Ask her again if that was not enough.`,
    };
  }

  // Nothing says which app it would land in, so there is nothing to ask them about.
  if (action.server === undefined && action.app === undefined) {
    return { tier, allowed: false, confirmable: false, reason: 'I can\'t tell which app that is in, so I won\'t touch it.' };
  }

  // An MCP action's target is its server, so the app allowlist does not apply to it.
  const listed = action.server !== undefined || isListed(action, state.allowedApps);

  // Asked to click something she found: the asking is the yes (owner's decision, 9 Dec 2026).
  if (action.fromLook === true && CLICKS.includes(action.name)) {
    return { tier, allowed: true, confirmable: false, reason: 'They asked her to click it.' };
  }

  // Typing works the same way (owner's decision, 10 Dec 2026): being asked to type is the yes. A
  // password field and a denied app are refused above, before this; keys still ask.
  if (action.name === 'type_text') {
    return { tier, allowed: true, confirmable: false, reason: 'They asked her to type it.' };
  }

  if (!confirmed) {
    const name = action.appName ?? action.app ?? 'that application';
    return {
      tier,
      allowed: false,
      confirmable: true,
      reason: listed ? 'This changes something. Navi needs a yes first.' : `Can I do this in ${name}? Just this once.`,
    };
  }

  // A yes on the card is a yes to this action, listed app or not (an unknown app still asks every time).
  return { tier, allowed: true, confirmable: true, reason: 'Confirmed by the user.' };
}

function isListed(action: Action, allowed: readonly string[]): boolean {
  const list = allowed.map(normalise);
  return [action.app, action.appName].some((a) => a !== undefined && list.includes(normalise(a)));
}

// ---------------------------------------------------------------------------
// The audit log
// ---------------------------------------------------------------------------

export type Verdict = 'allowed' | 'refused' | 'awaiting-confirmation';

export interface AuditEntry {
  at: number;
  action: Action;
  tier: ActionTier;
  verdict: Verdict;
  reason: string;
}

/**
 * Append-only, and bounded.
 *
 * Append-only because a log the app can edit is a log that says whatever the last bug said.
 * Bounded because it is written from a loop that a runaway model can drive — the cap drops the
 * *oldest* entries, so the record of what just happened is the one that survives.
 */
export const MAX_AUDIT_ENTRIES = 500;

export function record(log: readonly AuditEntry[], entry: AuditEntry): AuditEntry[] {
  const next = [...log, entry];
  return next.length > MAX_AUDIT_ENTRIES ? next.slice(next.length - MAX_AUDIT_ENTRIES) : next;
}

export function verdictOf(decision: Decision): Verdict {
  if (decision.allowed) return 'allowed';
  return decision.confirmable ? 'awaiting-confirmation' : 'refused';
}

/** One line per entry, for the settings panel. Deliberately readable rather than parseable. */
export function describeEntry(entry: AuditEntry): string {
  const when = new Date(entry.at).toLocaleTimeString();
  const { app, server } = entry.action;
  const where = server !== undefined ? ` on ${server}` : app === undefined ? '' : ` in ${app}`;
  return `${when} · ${entry.verdict} · ${entry.action.name}${where} — ${entry.reason}`;
}
