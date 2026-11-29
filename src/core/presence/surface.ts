/** Where a remark can be spoken. The desktop bubble and the Telegram adapter each implement this. */

import type { RemarkAction } from '../../shared/protocol.js';

export type SurfaceKind = 'desktop' | 'telegram';

export interface PresenceRemark {
  id: string;
  text: string;
  /** Always Thanks, Not now, Stop bringing this up. */
  choices: readonly { id: RemarkAction; label: string }[];
}

export interface PresenceSurface {
  kind: SurfaceKind;
  deliver(remark: PresenceRemark): void;
}

export const REMARK_CHOICES: PresenceRemark['choices'] = [
  { id: 'ack', label: 'Thanks' },
  { id: 'dismiss', label: 'Not now' },
  { id: 'mute', label: 'Stop bringing this up' },
];
