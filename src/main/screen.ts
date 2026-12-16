/**
 * Reading the screen, on Electron (NAV-103).
 *
 * Everything platform-shaped about seeing lives here and nothing else does: which display a
 * point is on, how to get its pixels, how to encode them, and how macOS says no. The decisions
 * that use any of it are in `agent/screen.ts`, behind the `ScreenPort` this file implements.
 *
 * No native helper is involved. `desktopCapturer` reads pixels perfectly well; NAV-90's helper
 * is for the accessibility tree and for synthesising input, neither of which this needs.
 */

import { desktopCapturer, screen, systemPreferences, shell } from 'electron';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CapturedImage, ScreenAccess, ScreenPort, ScreenReader } from '../agent/screen.js';
import type { HelperHandle, ScreenWindow } from './helper.js';
import type { KeptBanner } from './notifications.js';
import type { IconLooks } from './icon-looks.js';
import type { Rect, Size } from '../shared/capture.js';
import type { Bounds, Point } from '../shared/geometry.js';

/**
 * Longest side a capture is resized to before it reaches the model, in pixels.
 *
 * A 5K display is ~15 megapixels and several megabytes of JPEG, and no local 3B vision model
 * reads any of that; it costs latency and context and buys nothing. The crop keeps more detail
 * per unit of screen precisely because it covers less screen — which is the argument for
 * `look_near_cursor` over `look_at_screen` in the first place.
 */
export const FULL_MAX_EDGE = 1280;
export const CROP_MAX_EDGE = 768;

/** JPEG rather than PNG: a photograph of a desktop, not a diagram, and a third of the bytes. */
const JPEG_QUALITY = 80;

/**
 * macOS Screen Recording, as a yes or a no.
 *
 * `not-determined` is reported as `unknown` rather than `denied` on purpose: the first capture
 * attempt is what raises the system prompt, so a Navi that refused to try would never get
 * asked for. Let her try, and let the OS ask. Every other platform has no such gate and reports
 * `granted`.
 */
export function screenAccess(): ScreenAccess {
  if (process.platform !== 'darwin') return 'granted';
  const status = systemPreferences.getMediaAccessStatus('screen');
  if (status === 'granted') return 'granted';
  if (status === 'denied' || status === 'restricted') return 'denied';
  return 'unknown';
}

/** Opens the pane the user has to visit. There is no API to request this permission. */
export function openScreenRecordingSettings(): void {
  void shell.openExternal(
    'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  );
}

function fit(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function createScreenPort(): ScreenPort {
  return {
    access: screenAccess,

    displayAt(point: Point): Bounds {
      return screen.getDisplayNearestPoint(point).bounds;
    },

    pixelSize(display: Bounds): Size {
      const { scaleFactor } = screen.getDisplayNearestPoint({ x: display.x, y: display.y });
      return {
        width: Math.round(display.width * scaleFactor),
        height: Math.round(display.height * scaleFactor),
      };
    },

    async capture(display: Bounds, region?: Rect): Promise<CapturedImage> {
      const match = screen.getDisplayNearestPoint({ x: display.x, y: display.y });
      // Asked for at the display's real pixel size. Anything smaller here is detail that cannot
      // be recovered by the crop later, and the crop is the one that needs it.
      const thumbnailSize = {
        width: Math.round(display.width * match.scaleFactor),
        height: Math.round(display.height * match.scaleFactor),
      };

      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
      const source =
        sources.find((s) => s.display_id === String(match.id)) ?? sources[0];
      if (!source || source.thumbnail.isEmpty()) {
        // Reached when the OS returns an empty picture rather than an error, which is what a
        // just-revoked permission looks like. Saying so is the difference between a refusal and
        // a hallucination.
        throw new Error(
          'The screen capture came back empty. This usually means macOS Screen Recording ' +
            'permission is missing or was revoked while Navi was running.',
        );
      }

      let image = source.thumbnail;
      if (region) image = image.crop(region);

      const { width, height } = image.getSize();
      const target = fit(width, height, region ? CROP_MAX_EDGE : FULL_MAX_EDGE);
      if (target.width !== width || target.height !== height) {
        image = image.resize({ ...target, quality: 'good' });
      }

      const size = image.getSize();
      return {
        base64: image.toJPEG(JPEG_QUALITY).toString('base64'),
        width: size.width,
        height: size.height,
      };
    },
  };
}

/**
 * macOS reading the screen (NAV-160), through the helper (NAV-159). `helper` is read per call:
 * the helper is started after the screen tools are built, and may have exited since.
 *
 * OCR reads the capture Electron already took, written to a private temporary file and removed
 * straight after: the helper then needs no Screen Recording grant of its own, and `frame` puts the
 * lines in screen points so the deny list applies to them.
 */
/** The most of a page the helper walks: enough to reach where a long article is scrolled to. */
const PAGE_RUNS = 4000;

/** The same depth `observe_ui` reads to. */
const FOCUSED_WINDOW_DEPTH = 12;

export function createScreenReader(helper: () => HelperHandle | null, notifications?: () => KeptBanner[], icons?: IconLooks): ScreenReader {
  const live = (): HelperHandle => {
    const h = helper();
    if (!h) throw Object.assign(new Error('navi-helper is not running.'), { code: 'not_running' });
    return h;
  };
  /**
   * The user's front window, never hers; null when the list has none. Her windows sit above the
   * desktops (overlay-space.ts), off layer 0, so the helper's list usually leaves them out anyway.
   * Not the helper's "focused window" either: its idea of the app in front can be the one in front
   * when it started (14 December 2026: started while her chat had the keyboard, every look after
   * read her own chat, and asked about a mockup she described her Diagnostics button).
   */
  const theirs = async (): Promise<ScreenWindow | null> => {
    const all = await live().windows().catch(() => [] as ScreenWindow[]);
    return all.find((w) => w.pid !== process.pid) ?? null;
  };
  return {
    elementAt: (query) => live().elementAt(query),
    async ocr(image, frame, deny) {
      const h = live();
      const dir = await mkdtemp(join(tmpdir(), 'navi-look-'));
      const imagePath = join(dir, 'capture.jpg');
      try {
        await writeFile(imagePath, Buffer.from(image.base64, 'base64'), { mode: 0o600 });
        const result = await h.ocr({ imagePath, frame, deny });
        return { lines: result.lines, withheld: result.withheld };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    // While they talk to her, her own chat is the window in front; what they mean by "the
    // window" is the one behind it (10 December 2026: asked to type in Claude's text box, her look
    // read her own chat). So her own windows are passed over, here and in `focusedWindow`.
    frontmostApp: async () => (await theirs())?.app ?? live().port.frontmostApp(),
    async dockItems() {
      const items = await live().dockItems();
      const paths = items.flatMap((d) => (d.path !== undefined && d.kind === undefined ? [d.path] : []));
      // After the look, not in it: the ones not yet known are read in the background.
      icons?.learn(paths);
      return items.map(({ path, ...d }) => {
        const looks = path === undefined ? undefined : icons?.look(path);
        return looks === undefined ? d : { ...d, looks };
      });
    },
    menuBarItems: () => live().menuBarItems(),
    ...(notifications ? { notifications: async () => notifications().map((n) => ({ texts: n.texts, frame: n.frame, agoMs: Date.now() - n.at })) } : {}),
    // Her own windows (the chat, Settings) are not the user's, and pointing at them is nonsense.
    windows: async () => (await live().windows()).filter((w) => w.pid !== process.pid),
    selectedText: (deny) => live().selectedText(deny),
    // The page in their window, not in her chat: the same window `focusedWindow` reads.
    page: async (deny) => {
      const w = await theirs();
      const read = await live().page(w?.id ?? null, deny, PAGE_RUNS);
      if (read === null) return null;
      const app = w?.app ?? (await live().port.frontmostApp());
      return { app, title: read.title ?? null, main: read.main, frame: read.frame, runs: read.runs, more: read.more };
    },
    focusedWindow: async (depth?: number) => {
      const w = await theirs();
      // The helper stops at 40 levels whatever is asked.
      const levels = Math.min(depth ?? FOCUSED_WINDOW_DEPTH, 40);
      return w ? live().windowTree(w.id, levels) : live().port.focusedWindow(levels);
    },
  };
}
