/**
 * Asking for a macOS permission, in conversation.
 *
 * She learns what she lacks from her abilities section ("seeing the screen: needs Screen
 * Recording access"). Rather than a checklist in a setup window, she asks for it herself when it
 * fits, and when the person says yes she calls this, which puts up macOS's own prompt or opens
 * the pane it is granted in. Nothing here grants anything: macOS only lets the person do that.
 *
 * Runs on the desktop (ADR 0002 § 5): core offers the schema, `main/tool-host.ts` runs it.
 */

import type { Tool } from './tools.js';

export type AskablePermission = 'screen' | 'accessibility' | 'microphone';
export type AskedState = 'granted' | 'denied' | 'unknown' | 'not-required';

export interface PermissionToolDeps {
  /** Shows the prompt or opens the pane, and says where things stand afterwards. */
  request(permission: AskablePermission): Promise<AskedState>;
}

const ASKABLE: readonly AskablePermission[] = ['screen', 'accessibility', 'microphone'];

/** What each one is called in System Settings, so she can tell them where to look. */
const PANE: Record<AskablePermission, string> = {
  screen: 'Screen Recording',
  accessibility: 'Accessibility',
  microphone: 'Microphone',
};

export function createPermissionTool(deps: PermissionToolDeps): Tool {
  return {
    schema: {
      name: 'ask_permission',
      description:
        'Ask macOS for a permission you lack (see what you can’t do right now). Call it only once ' +
        'they have said yes to you asking. It shows macOS’s prompt or opens System Settings; they ' +
        'switch it on there, you cannot.',
      parameters: {
        type: 'object',
        properties: {
          permission: { type: 'string', description: 'One of: screen, accessibility, microphone.' },
        },
        required: ['permission'],
      },
    },
    async run(args) {
      const permission = String(args['permission'] ?? '').trim().toLowerCase() as AskablePermission;
      if (!ASKABLE.includes(permission)) {
        return { content: 'permission must be screen, accessibility or microphone', isError: true };
      }
      const state = await deps.request(permission);
      if (state === 'granted' || state === 'not-required') return { content: `${PANE[permission]} is allowed.` };
      if (state === 'denied' && permission === 'microphone') {
        return { content: 'They said no to the microphone. Respect it; it can be changed in System Settings › Privacy & Security › Microphone.' };
      }
      return {
        content: `System Settings is open at ${PANE[permission]}. They need to switch Navi on there; it may take a restart of Navi to apply.`,
      };
    },
  };
}
