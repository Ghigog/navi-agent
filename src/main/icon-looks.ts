/**
 * What each Dock icon looks like, in a few words, kept on disk (10 December 2026). "The one that
 * looks like an anvil" names nothing accessibility can read, so each icon's picture is read once
 * by her own model (`prompt/icon.ts`, through core) and the phrase is kept by the file it is drawn
 * from. Learning runs in the background, one icon at a time, after a Dock look: never during one,
 * and core declines while she is in a turn, so it never slows her answer.
 */

export interface IconLooksDeps {
  load(): Record<string, string>;
  save(looks: Record<string, string>): void;
  /** The icon of the file at `path`, as PNG base64, or null. */
  icon(path: string): Promise<string | null>;
  /** Her phrase for the picture, or null (no reading, she was busy, the model cannot see). */
  describe(png: string): Promise<string | null>;
}

export interface IconLooks {
  /** The phrase kept for this file, if any. */
  look(path: string): string | undefined;
  /** Reads the ones not yet known, in the background. Returns at once. */
  learn(paths: readonly string[]): void;
  /** Resolves when the background reading in progress is done. For tests. */
  settled(): Promise<void>;
}

/** At most this many tries per icon per run of the app, so a model that cannot see is not asked forever. */
export const ICON_TRIES = 2;

export function createIconLooks(deps: IconLooksDeps): IconLooks {
  let looks: Record<string, string> | null = null;
  const known = (): Record<string, string> => (looks ??= { ...deps.load() });
  const tries = new Map<string, number>();
  let queue: string[] = [];
  let running: Promise<void> = Promise.resolve();
  let busy = false;

  async function drain(): Promise<void> {
    busy = true;
    try {
      while (queue.length > 0) {
        const path = queue.shift()!;
        if (known()[path] !== undefined) continue;
        tries.set(path, (tries.get(path) ?? 0) + 1);
        const png = await deps.icon(path).catch(() => null);
        const said = png === null ? null : await deps.describe(png).catch(() => null);
        if (said === null) continue;
        looks = { ...known(), [path]: said };
        deps.save(looks);
      }
    } finally {
      busy = false;
    }
  }

  return {
    look: (path) => known()[path],
    learn(paths) {
      const todo = paths.filter((p) => known()[p] === undefined && (tries.get(p) ?? 0) < ICON_TRIES && !queue.includes(p));
      if (todo.length === 0) return;
      queue.push(...todo);
      if (!busy) running = drain();
    },
    settled: () => running,
  };
}
