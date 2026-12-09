/**
 * An error nobody caught in this app must not stop it.
 *
 * Left alone, Electron answers one with a modal box, "A JavaScript error occurred in the main
 * process". Her windows float above everything, so that box can open behind them, and while it is
 * up macOS gives this app's every click and key press a beep and nothing else: no way to close the
 * box you cannot see, and no way to quit her from her own menu. That is the worst thing she can do
 * to someone's afternoon, for an error that was usually one bad frame.
 *
 * So it is written to the log and to Diagnostics, and she carries on. The same error over and
 * over (a timer that throws on every tick) is written once and then counted, not once per tick.
 *
 * No Electron: the log, Diagnostics and the clock arrive as dependencies.
 */

/** The same error is written again only after this long. */
export const SAME_ERROR_QUIET_MS = 60_000;

export interface CrashGuardDeps {
  log(line: string): void;
  /** Diagnostics. May not exist yet at startup, and must not be trusted not to throw. */
  record(error: unknown): void;
  now?(): number;
}

const textOf = (error: unknown): string =>
  error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error);

export function createCrashGuard(deps: CrashGuardDeps): (error: unknown, origin?: string) => void {
  const now = deps.now ?? Date.now;
  const seen = new Map<string, { at: number; more: number }>();
  return (error, origin = 'uncaughtException') => {
    try {
      const text = textOf(error);
      const t = now();
      const last = seen.get(text);
      if (last !== undefined && t - last.at < SAME_ERROR_QUIET_MS) {
        last.more++;
        return;
      }
      const again = last !== undefined && last.more > 0 ? ` (and ${last.more} more times since it was last written)` : '';
      seen.set(text, { at: t, more: 0 });
      // Not kept for ever: a long run with many different errors must not grow without end.
      if (seen.size > 50) seen.delete(seen.keys().next().value as string);
      deps.log(`navi: ${origin}, carried on${again}: ${text}`);
      deps.record(error);
    } catch {
      // Reporting a failure must not become one: this is the last handler there is.
    }
  };
}
