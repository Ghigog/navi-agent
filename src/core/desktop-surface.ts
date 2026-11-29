/** Adapts a connected desktop socket to the presence loop's PresenceSurface: a remark is one `remark` frame. */

import type { Surface } from './server.js';
import type { PresenceSurface } from './presence/surface.js';

export function createDesktopSurface(surface: Surface): PresenceSurface {
  return {
    kind: 'desktop',
    deliver: (remark) => surface.send({ t: 'remark', id: remark.id, text: remark.text, choices: [...remark.choices] }),
  };
}
