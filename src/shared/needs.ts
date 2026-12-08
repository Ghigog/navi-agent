/**
 * Her needs: what she tried, what stopped her, and whether she has said so.
 *
 * A need is what turns a number into behaviour without a script. When a skill fails, Power drops
 * and a need opens with the reason the skill gave. While it is open and unspoken, Power does not
 * heal by itself (`drift`'s hold). When she tells them what went wrong or what she needs, a little
 * comes back. When the same skill later works, the need is met and the rest comes back.
 *
 * Pure: the list goes in and comes out. The emotion store keeps it in `emotion.json` beside the
 * manner record, so it survives a restart and is wiped by the same reset.
 *
 * Only Power's needs are here so far. Courage's (an unanswered check) and Wisdom's (something she
 * wants to know) come with her unprompted bids.
 */

export interface Need {
  /** The skill that failed, by the name she called it. One open need per skill. */
  tool: string;
  /** What it said was wrong, in a few words, as she was told. */
  reason: string;
  /** When it first failed. */
  at: number;
  /** She has told them. A told need no longer holds Power down; it waits to be met. */
  told: boolean;
}

/** At most this many are kept; the oldest goes first. A list, not a ledger of every failure. */
export const MAX_NEEDS = 6;

/** A need nobody has met in this long is let go: the moment has passed. */
export const NEED_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** The most of a failure's reason that is kept and shown to her again. */
export const NEED_REASON_MAX_CHARS = 90;

/** A failure's reason as it is kept: no status prefix, one line, bounded. */
export const cleanReason = (reason: string): string => {
  const flat = reason.replace(/^FAILED:\s*/, '').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
  return flat.length <= NEED_REASON_MAX_CHARS ? flat : `${flat.slice(0, NEED_REASON_MAX_CHARS - 1).trimEnd()}…`;
};

export interface TurnTools {
  /** Skills that failed this turn, with what each said. */
  failed?: ReadonlyArray<{ tool: string; reason: string }>;
  /** Skills that worked this turn. */
  worked?: readonly string[];
  /** She told them, this turn, what went wrong or what she needs. */
  told?: boolean;
}

export interface NeedsUpdate {
  needs: Need[];
  /** A need that was unspoken is now told: worth `askedForHelp`. */
  askedForHelp: boolean;
  /** A skill that had failed worked: worth `needMet`. */
  needMet: boolean;
}

/** Drops needs too old to matter. */
export function current(needs: readonly Need[], now: number): Need[] {
  return needs.filter((n) => now - n.at < NEED_MAX_AGE_MS);
}

/**
 * One turn's effect on her needs. In order: a skill that worked meets its need; a skill that
 * failed opens one, or refreshes the reason of the one already open; and telling them marks every
 * unspoken need told, the ones opened this turn included, since that is usually when she says it.
 */
export function applyTurn(before: readonly Need[], turn: TurnTools, now: number): NeedsUpdate {
  let needs = current(before, now);
  const failedNow = new Set((turn.failed ?? []).map((f) => f.tool));

  // Worked, and did not also fail this turn: met.
  const met = new Set((turn.worked ?? []).filter((t) => !failedNow.has(t)));
  const needMet = needs.some((n) => met.has(n.tool));
  needs = needs.filter((n) => !met.has(n.tool));

  for (const f of turn.failed ?? []) {
    const reason = cleanReason(f.reason);
    const open = needs.find((n) => n.tool === f.tool);
    // The same failure again keeps what she has already said about it. A new reason is new.
    if (open) needs = needs.map((n) => (n === open ? { ...n, reason, told: n.told && n.reason === reason } : n));
    else needs = [...needs, { tool: f.tool, reason, at: now, told: false }];
  }
  if (needs.length > MAX_NEEDS) needs = needs.slice(needs.length - MAX_NEEDS);

  const askedForHelp = turn.told === true && needs.some((n) => !n.told);
  if (turn.told === true) needs = needs.map((n) => (n.told ? n : { ...n, told: true }));

  return { needs, askedForHelp, needMet };
}

/** Whether something she failed at is still unspoken: what holds Power down. */
export const hasUnspoken = (needs: readonly Need[]): boolean => needs.some((n) => !n.told);

/** The unspoken needs, newest first: what she has yet to tell them. */
export const unspoken = (needs: readonly Need[]): Need[] => needs.filter((n) => !n.told).reverse();

/** A tool's name as she would say it: "close_window" is "close window". */
const said = (tool: string): string => tool.replace(/[_-]+/g, ' ').trim();

/** One need in words, for a prompt: "close window (Accessibility is not granted)". */
export function needWords(n: Pick<Need, 'tool' | 'reason'>): string {
  return n.reason === '' ? said(n.tool) : `${said(n.tool)} (${n.reason})`;
}

/** Reads a stored list back, dropping anything that is not a need. */
export function coerceNeeds(stored: unknown): Need[] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((n): Need[] => {
    if (n === null || typeof n !== 'object') return [];
    const d = n as Record<string, unknown>;
    if (typeof d['tool'] !== 'string' || d['tool'] === '' || typeof d['at'] !== 'number' || !Number.isFinite(d['at'])) return [];
    return [{ tool: d['tool'], reason: typeof d['reason'] === 'string' ? cleanReason(d['reason']) : '', at: d['at'], told: d['told'] === true }];
  }).slice(-MAX_NEEDS);
}
