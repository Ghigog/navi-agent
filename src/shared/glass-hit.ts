/**
 * Which glass in the chat window takes a click.
 *
 * Her words sit beside her and she sits beside the pointer, so a click meant for the app under
 * them often lands on them. Taking it would activate Navi and give her window the keyboard: the
 * focus theft the never-steal-focus rule forbids. So her words take a click only while her window
 * already has the keyboard (you are typing to her). The pill, her cards and the goal list are
 * things you click on purpose, and always take one.
 */
export function takesClick(kind: 'words' | 'other', windowHasKeyboard: boolean): boolean {
  return kind === 'other' || windowHasKeyboard;
}
