/**
 * Which glass in the chat window takes a click.
 *
 * Her words sit beside her and she sits beside the pointer, so a click meant for the app under
 * them often lands on them. Taking it would activate Navi and give her window the keyboard. So
 * while her window does not have the keyboard, her words take a click only once the pointer has
 * rested on them for `WORDS_DWELL_MS`: a pointer passing over on its way to a click goes through,
 * a pointer that stopped to read and then clicks (to select and copy them) reaches her (Nico,
 * 14 Dec 2026). With the keyboard (you are typing to her) they take one at once. The pill, her
 * cards and the goal list are things you click on purpose, and always take one.
 */
export const WORDS_DWELL_MS = 500;

export function takesClick(kind: 'words' | 'other', windowHasKeyboard: boolean, restedMs = 0): boolean {
  return kind === 'other' || windowHasKeyboard || restedMs >= WORDS_DWELL_MS;
}
