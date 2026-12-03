/**
 * The window material for Navi Glass (src/renderer/glass.css). On macOS a vibrant window: the
 * desktop shows through frosted, and the page's translucent sky tints it. Everywhere else an
 * opaque window in the sky's own colour, so nothing flashes dark before the page paints.
 */

import type { BrowserWindowConstructorOptions } from 'electron';

export function glassWindow(platform: NodeJS.Platform = process.platform): BrowserWindowConstructorOptions {
  return platform === 'darwin'
    ? { vibrancy: 'under-window', visualEffectState: 'active', backgroundColor: '#00000000' }
    : { backgroundColor: '#dcefff' };
}
