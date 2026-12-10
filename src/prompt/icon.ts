/**
 * What an icon looks like, in a few words (10 December 2026). Asked to right-click "the one that
 * looks like an anvil", she had only the Dock's names to go on. Accessibility names an icon; only
 * a picture says what it looks like. Read once per icon by her own model and kept.
 */

export const ICON_INSTRUCTIONS =
  'You get a picture of one app icon. Say what it shows in two to six plain words, like ' +
  '"a black anvil" or "a green speech bubble with a phone". Only what is drawn: no app names, ' +
  'no guesses about what the app does. If you cannot tell, reply "unclear".';

export const ICON_ASK = 'What does this icon show?';

/** At most this long; a longer answer is cut at a word. */
export const ICON_LOOK_MAX = 48;

/** Her answer tidied into a short phrase, or null when it says nothing usable. */
export function iconLook(raw: string | null): string | null {
  if (raw === null) return null;
  const line = (raw.split('\n').find((l) => l.trim() !== '') ?? '')
    .replace(/^["'“”\s]+|["'“”.!\s]+$/g, '')
    .replace(/^(it|this|the icon)\s+(shows|is)\s+/i, '')
    .replace(/[<>]/g, '')
    .trim();
  if (line === '' || /^unclear\b/i.test(line) || /^(i|sorry)\b/i.test(line)) return null;
  if (line.length <= ICON_LOOK_MAX) return line;
  const cut = line.slice(0, ICON_LOOK_MAX);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 1)).trim();
}
