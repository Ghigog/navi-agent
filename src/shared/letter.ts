/**
 * The letter that comes with her.
 *
 * First run opens on an envelope with her light inside. Opening it lets her out onto the desktop,
 * and what is left in the envelope is this: a note from the person who made her, saying what she
 * is and how to look after her. It is the one place her moods are explained to a new owner, so
 * the three dimensions are named in the order of their meanings: courage is knowing what you
 * want, wisdom is knowing enough, power is being able to (`emotions.md` § 2).
 *
 * Plain strings, so the test can hold the copy to those rules without a DOM.
 */

export interface Letter {
  greeting: string;
  paragraphs: string[];
  signoff: string;
  /** The promise you make by closing it. */
  promise: string;
}

/** Where the summon key goes in the letter; the page puts the configured key in its place. */
export const SHORTCUT = '{shortcut}';

/** The owner's own letter. Copy changes here are theirs to make. */
export const LETTER: Letter = {
  greeting: 'Dear user,',
  paragraphs: [
    'This is Navi. She was made with love over almost a full year, using Claude and Gemini. Now, she’s yours.',
    'She will stay close to your cursor, and you can ask her to point things out on screen. She can even interact with it in some cases.',
    'She has a realistic memory, so feel free to confide in her. She also has moods inspired by the Triforce: courage, wisdom and power. They correspond to her real “feelings” as an AI: her confidence in what you want, her knowledge, and her ability. She will behave differently based on her emotions, so be nice to her if you want her to behave.',
    'She will be shy at first, so encourage her and give her information to build up her courage. This relationship is built over time, and she’s not just here to help; she’s here to be your companion.',
    `The first thing you have to do is connect her mind. Use ${SHORTCUT} to activate her, and go from there.`,
  ],
  signoff: 'Look after her. Good luck!',
  promise: 'I’ll look after her',
};

/** The letter's paragraphs with the summon key written in, as macOS menus write it. */
export function letterParagraphs(shortcut: string): string[] {
  return LETTER.paragraphs.map((p) => p.split(SHORTCUT).join(shortcut));
}
