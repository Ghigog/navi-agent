/**
 * The fairy inside the Android overlay's transparent WebView (EPIC-9). The same `createFairy` and
 * `createLoop` as the desktop; this file is only the bridge the Kotlin side calls through
 * `window.naviAndroid`. It applies each event the way `main/surface-events.ts` does: the tint
 * passes straight through, an emoji floats when her emotion changes or she is spoken to kindly
 * or meanly, and that last also glows or dims her briefly (emotions.md §6).
 */

import { createFairy, emotionColor, type Fairy } from './fairy.js';
import { createLoop, type Loop } from './loop.js';
import { EMOJI_TRACK_START, trackEmoji } from '../shared/emoji.js';
import { DEFAULTS } from '../shared/settings.js';
import type { WireEvent } from '../shared/protocol.js';
import { isBodyEvent } from '../shared/body.js';
import { INITIAL_SKILL_LIGHT, reduceSkillLight, skillLight, skillLightExpiry, type SkillLightModel } from '../shared/skill-light.js';

export type LinkState = 'live' | 'connecting' | 'reconnecting';

export interface NaviAndroid {
  event(wireEventJson: string): void;
  linkState(state: LinkState): void;
  pointer(relative: { x: number; y: number } | null): void;
  rates(idle: number, active: number): void;
  visible(visible: boolean): void;
}

export interface BridgeDeps {
  fairy: Pick<Fairy, 'setTint' | 'setStatusLight' | 'setPointer' | 'showEmoji'> & Partial<Pick<Fairy, 'bodyEvent' | 'react'>>;
  loop: Pick<Loop, 'start' | 'stop' | 'markActive' | 'setRates'>;
  /** The element that dims; its CSS carries the 0.8s opacity transition. */
  canvas: { style: { opacity: string } };
}

/** Steady grey: she is away from core. */
export const AWAY_LIGHT = { r: 150, g: 150, b: 150, pulsing: false };
/** Pale pulse while a turn runs, as on desktop. */
export const WORKING_LIGHT = { r: 190, g: 210, b: 255, pulsing: true };
export const DIMMED_OPACITY = '0.45';

export function createBridge(deps: BridgeDeps): NaviAndroid {
  const { fairy, loop, canvas } = deps;
  let emoji = EMOJI_TRACK_START;
  let live = false;
  let busy = false;
  let skills: SkillLightModel = INITIAL_SKILL_LIGHT;
  let skillTimer: ReturnType<typeof setTimeout> | undefined;
  let shown = true;
  let idle = DEFAULTS.idleFps;
  let active = DEFAULTS.activeFps;

  const wake = (): void => {
    if (shown) loop.markActive();
  };
  const applyRates = (): void => {
    // Away from core she only needs the idle rate; markActive can no longer raise it.
    loop.setRates(idle, live ? active : idle);
  };
  const applyLight = (): void => {
    // Away beats all; a skill running or just ended (NAV-176) beats merely thinking.
    fairy.setStatusLight(!live ? AWAY_LIGHT : skillLight(skills, Date.now()) ?? (busy ? WORKING_LIGHT : null));
    clearTimeout(skillTimer);
    const expiry = skillLightExpiry(skills);
    if (expiry !== null) {
      skillTimer = setTimeout(() => {
        applyLight();
        wake();
      }, Math.max(0, expiry - Date.now()) + 20);
    }
  };
  const applyLink = (): void => {
    canvas.style.opacity = live ? '1' : DIMMED_OPACITY;
    applyLight();
    applyRates();
  };

  // Not live until core says so: she starts dimmed rather than claiming a link she lacks.
  applyLink();

  return {
    event(json) {
      let event: WireEvent;
      try {
        event = JSON.parse(json) as WireEvent;
      } catch {
        return;
      }
      // Asleep, waking, thinking, looking and dazed are drawn by the fairy from the same events (NAV-158).
      if (isBodyEvent(event)) {
        fairy.bodyEvent?.(event);
        wake();
      }
      const skillsNext = reduceSkillLight(skills, event, Date.now());
      if (skillsNext !== skills) {
        skills = skillsNext;
        applyLight();
        wake();
      }
      // One emoji a turn at most; `trackEmoji` decides which (emotions.md §9.2).
      const tracked = trackEmoji(emoji, event);
      emoji = tracked.track;
      switch (event.type) {
        case 'emotion': {
          fairy.setTint(event.tint);
          if (event.reaction) fairy.react?.(event.reaction);
          if (tracked.char !== null) fairy.showEmoji(tracked.char);
          wake();
          break;
        }
        case 'start':
          busy = true;
          applyLight();
          wake();
          break;
        case 'done':
        case 'error':
          busy = false;
          applyLight();
          wake();
          break;
      }
    },
    linkState(state) {
      live = state === 'live';
      applyLink();
      wake();
    },
    pointer(relative) {
      fairy.setPointer(relative);
      wake();
    },
    rates(i, a) {
      idle = i;
      active = a;
      applyRates();
    },
    visible(v) {
      if (v === shown) return;
      shown = v;
      if (v) {
        loop.start();
        loop.markActive();
      } else loop.stop();
    },
  };
}

/** The overlay window's size in CSS px: `FairyWindow.CANVAS_DP` on the phone. */
const WINDOW_CSS_PX = 160;

declare global {
  interface Window {
    naviAndroid?: NaviAndroid;
  }
}

if (typeof document !== 'undefined') {
  const canvas = document.getElementById('fairy') as HTMLCanvasElement;
  // Drawn at the window's own size, so she sits in its middle: a canvas larger than the window put
  // her body in its bottom-right corner, clipped, and kept her off the screen's left and top edges.
  const fairy = createFairy(canvas, { size: Math.min(innerWidth, innerHeight) || WINDOW_CSS_PX });
  fairy.setTint(emotionColor(0, 0, 0, 0));
  const loop = createLoop({
    idleFps: DEFAULTS.idleFps,
    activeFps: DEFAULTS.activeFps,
    render: (t, dt) => fairy.draw(t, dt),
    resting: () => fairy.resting(),
  });
  window.naviAndroid = createBridge({ fairy, loop, canvas });
  loop.start();
}
