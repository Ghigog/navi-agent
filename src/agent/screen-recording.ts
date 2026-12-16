/**
 * Recorded screens (16 December 2026): what the helper read of a real window, kept so the code that
 * acts on it can be run again without the screen. A trial on the Mac records; tests replay.
 *
 * A recording holds the window's own words (names, messages), so it stays on the Mac that made it.
 * One that becomes a test fixture has its names changed first.
 */
import type { AppInfo, UiNode } from '../shared/ui-protocol.js';
import type { OcrLines, ScreenReader } from './screen.js';

/** One read of the window in front, as the helper gave it. */
export interface RecordedScreen {
  /** When it was read, ms since the epoch. */
  at: number;
  app: AppInfo | null;
  window: UiNode;
  /** Text read off the picture of it, when that was read too. */
  ocr?: OcrLines['lines'];
}

/**
 * The same reader, with every window read and every OCR of one handed to `keep`. The OCR that
 * follows a window read is joined to it. Nothing about what the reader returns changes.
 */
export function recordingReader(reader: ScreenReader, keep: (screen: RecordedScreen) => void): ScreenReader {
  let pending: RecordedScreen | null = null;
  let app: AppInfo | null = null;
  const flush = (): void => {
    if (pending) keep(pending);
    pending = null;
  };
  return {
    ...reader,
    frontmostApp: async () => {
      app = await reader.frontmostApp();
      return app;
    },
    focusedWindow: async (depth) => {
      flush();
      const window = await reader.focusedWindow(depth);
      pending = { at: Date.now(), app, window };
      // Kept straight away when no OCR comes after it (no screen access): a later read flushes it,
      // and so does the next tick.
      setTimeout(flush, 2000);
      return window;
    },
    ocr: async (image, frame, deny) => {
      const out = await reader.ocr(image, frame, deny);
      if (pending) {
        pending.ocr = out.lines;
        flush();
      }
      return out;
    },
  };
}

/**
 * A reader that plays recorded screens: `show(i)` puts screen i in front. Everything a look needs
 * beyond the window is empty.
 */
export function replayReader(screens: readonly RecordedScreen[]): ScreenReader & { show(i: number): void } {
  let now = 0;
  return {
    show: (i) => { now = Math.max(0, Math.min(i, screens.length - 1)); },
    elementAt: async () => ({ element: null, neighbours: [] }),
    ocr: async () => ({ lines: screens[now]?.ocr ?? [], withheld: 0 }),
    frontmostApp: async () => screens[now]?.app ?? null,
    focusedWindow: async () => {
      const s = screens[now];
      if (!s) throw new Error('no recorded screen');
      return s.window;
    },
  };
}
