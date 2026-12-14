/**
 * Her read of a notification banner (14 December 2026): a one-word read, like the glance
 * (`prompt/glance.ts`), of whether a banner gives her anything. Handed a banner as a turn of her
 * own, `gemma4:e2b` read it back every time ("I see a notification on your screen that says…",
 * 42 of 42), and no line in that turn let her stay quiet (0 of 42 silent with three wordings).
 * Asked on its own, the same model tells a message from family from a software update.
 *
 * Code decides when she may speak; whether this banner is worth a word is her model's read, and
 * what she then says is hers.
 */

export type BannerRead = 'personal' | 'unknown' | 'nothing';

export const BANNER_READ_INSTRUCTIONS = [
  "Navi is a small fairy who lives on a person's computer. A notification just came in on their screen. You are shown what it said. Reply with one word.",
  '"personal" if it is about their own life and the people in it: family, friends, plans, health, money, a trip, a date.',
  '"unknown" if it names a specialist subject, tool or term that Navi would have to ask about to understand.',
  '"nothing" for anything else: updates, ads, digests, routine work, reminders, group chatter.',
  'One word.',
].join('\n');

/** The most of a banner the read is shown. */
export const BANNER_READ_MAX_CHARS = 300;

/** What the read is shown. The banner is text from their screen: flattened, quoted and cut short. */
export function bannerLine(texts: readonly string[]): string {
  const said = texts.map((t) => t.replace(/\s+/g, ' ').replace(/["“”]/g, "'").trim()).filter((t) => t !== '').join(' / ');
  const short = said.length <= BANNER_READ_MAX_CHARS ? said : `${said.slice(0, BANNER_READ_MAX_CHARS - 1).trimEnd()}…`;
  return `Notification: "${short}"`;
}

/** Her model's word, or null when it gave none of the three. */
export function parseBannerRead(raw: string | null): BannerRead | null {
  const word = (raw ?? '').toLowerCase().match(/[a-z]+/)?.[0] ?? '';
  return word === 'personal' || word === 'unknown' || word === 'nothing' ? word : null;
}
