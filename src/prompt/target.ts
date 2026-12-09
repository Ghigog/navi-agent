/**
 * The second look before a click (9 December 2026). Asked to "click the save button" with no save
 * button near the pointer, gemma4:e2b clicked the nearest button anyway, 4 times in 4; with two
 * "+" side by side it picked one without asking. Told in the tool's description to ask instead, she
 * still clicked. So before a click goes out, the same model is asked once more, apart from the
 * turn, the one question that matters: which of these do they mean? Her pick goes ahead only when
 * that answer names it. It is her model deciding, not a list of words.
 */

export const TARGET_INSTRUCTIONS =
  'You check a click before it happens. You get what the user said, and a numbered list of what ' +
  'is on their screen near their pointer, nearest first. Reply with the id of the one item they ' +
  'mean, like e2. A button is named for what it does, not how it looks: the "+" that opens a tab ' +
  'is called "New Tab". Reply "none" if no item is what they mean, or "two" if more than one ' +
  'could be. One word only.';

export function targetPrompt(said: string, seen: string): string {
  return `They said: "${said.trim()}"\n\nOn their screen:\n${seen.trim()}`;
}

export type TargetVerdict = { kind: 'same' } | { kind: 'other'; id: string } | { kind: 'none' } | { kind: 'two' } | { kind: 'unread' };

/** What the read said about her pick. Anything it cannot be sure of is `unread`, which lets her pick stand. */
export function readTarget(raw: string | null, picked: string): TargetVerdict {
  if (raw === null) return { kind: 'unread' };
  const ids = [...new Set(raw.toLowerCase().match(/\be\d+\b/g) ?? [])];
  if (ids.length === 1) return ids[0] === picked.trim().toLowerCase() ? { kind: 'same' } : { kind: 'other', id: ids[0]! };
  if (ids.length > 1 || /\btwo\b|\bboth\b/i.test(raw)) return { kind: 'two' };
  if (/\bnone\b|\bno\b/i.test(raw)) return { kind: 'none' };
  return { kind: 'unread' };
}

/** What she is told when the read did not name her pick. Null: go ahead. */
export function targetRefusal(v: TargetVerdict, picked: string): string | null {
  switch (v.kind) {
    case 'none':
      return `Nothing was done: ${picked} is not what they asked for, and nothing near their pointer is. Tell them what you do see there and ask which one they mean`;
    case 'two':
      return 'Nothing was done: more than one thing there could be what they asked for. Ask them which one, naming the choices';
    case 'other':
      return `Nothing was done: they more likely mean ${v.id}, not ${picked}. Click ${v.id} if that is what they asked for; if you are not sure, ask them`;
    default:
      return null;
  }
}
