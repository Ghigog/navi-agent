/**
 * Which of the Mac's own voices she borrows when piper cannot run.
 *
 * `say` with no `-v` uses the system voice the person chose, which is often a man's. Her own
 * voice is a woman's, so the fallback asks for one by name from what `say -v '?'` lists. Pure:
 * `main/exec.ts` runs `say` and hands the listing here.
 */

/** Women's voices macOS ships or offers, best first. Samantha is on every US English Mac. */
const PREFERRED = ['Samantha', 'Ava', 'Allison', 'Susan', 'Zoe', 'Nicky', 'Karen', 'Moira', 'Tessa', 'Serena', 'Kate', 'Victoria'];

/** Names from a `say -v '?'` listing: `Ava (Premium)       en_US    # Hello! ...`. */
export function systemVoices(listing: string): string[] {
  return listing
    .split('\n')
    .map((line) => /^(.+?)\s+[a-z]{2,3}[_-][A-Za-z0-9]+\s+#/.exec(line)?.[1]?.trim())
    .filter((name): name is string => name !== undefined && name !== '');
}

/**
 * The best installed woman's voice, or null when none is listed (she then keeps the Mac's own).
 * Among one voice's variants, Premium beats Enhanced beats the plain one.
 */
export function femaleSystemVoice(listing: string): string | null {
  const voices = systemVoices(listing);
  const quality = (name: string): number => (/\(Premium\)/.test(name) ? 2 : /\(Enhanced\)/.test(name) ? 1 : 0);
  for (const base of PREFERRED) {
    const matches = voices.filter((v) => v === base || v.startsWith(`${base} (`));
    if (matches.length > 0) return matches.sort((a, b) => quality(b) - quality(a))[0]!;
  }
  return null;
}
