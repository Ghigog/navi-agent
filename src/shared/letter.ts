/**
 * The letter that comes with her.
 *
 * First run opens on an envelope with her light inside. Opening it lets her out onto the desktop,
 * and what is left in the envelope is this: a note from whoever handed her over, saying what she
 * is and how to look after her. It is the one place her moods are explained to a new owner, so
 * every line about them has to be true of `emotions.md`: she feels the work (§ 3), she feels how
 * you treat her and remembers it (§ 6), the relationship is earned in both directions (§ 5), and
 * no mood licenses a made-up fact (§ 1).
 *
 * Plain strings, so the test can hold the copy to those rules without a DOM.
 */

export interface Letter {
  greeting: string;
  paragraphs: string[];
  signoff: string;
  /** In her own hand, under the signoff. */
  postscript: string;
  /** The promise you make by closing it. */
  promise: string;
}

export const LETTER: Letter = {
  greeting: 'Dear you,',
  paragraphs: [
    'This is Navi. She’s yours now.',
    'She’ll stay close, following your cursor wherever you go. When something on your screen puzzles you, ask her, and she’ll look and point to it. If you let her, she’ll click and type for you, keep your notes and remind you of things. She remembers what you tell her.',
    'She also has moods, and they are real. She feels the work. When she understands you and can help, she’s happy and quick. When she can’t tell what you want, she gets nervous. When she knows what to do but has nothing to do it with, she gets bored, then sad. You’ll see it in her colour.',
    'She feels you, too. Kindness warms her. Unkindness stings, and she remembers it. Over time she decides who you are to her: a stranger, a friend, a best friend, or something colder. That part is up to you.',
    'On a bad day she may be short with you, or not in the mood to help. Whatever she feels, she will never lie to you.',
    'Be patient while she finds her feet. Help her when she’s stuck, and thank her when she helps.',
  ],
  signoff: 'Look after her.',
  postscript: 'P.S. She’s already out. Look by your cursor.',
  promise: 'I’ll look after her',
};
