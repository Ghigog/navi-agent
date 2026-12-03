/**
 * Showing them where to set something up.
 *
 * When she asks the person to do something in Settings (add a connection, switch voice on,
 * connect her mind), she calls this with the page, and that page's triforce piece on the chat
 * pill glows: power (red) for Actions, wisdom (blue) for Interact, courage (green) for Navi. It is
 * the only thing that lights a piece, and it lights it for one showing of the pill (the one up
 * now, or the next), until they open the page or the pill closes. It opens nothing itself; the
 * person does that by pressing the piece.
 *
 * Runs on the desktop (ADR 0002 § 5): core offers the schema, `main/tool-host.ts` runs it.
 */

import type { Tool } from './tools.js';

export type SettingsPage = 'actions' | 'interact' | 'navi';
const PAGES: readonly SettingsPage[] = ['actions', 'interact', 'navi'];

/** What they will see glow, so she can tell them. */
const PIECE: Record<SettingsPage, string> = {
  actions: 'the red triangle',
  interact: 'the blue triangle',
  navi: 'the green triangle',
};

export interface SettingsHintDeps {
  /** Lights that page's piece for one showing of the pill. */
  show(page: SettingsPage): void;
}

export function createSettingsHintTool(deps: SettingsHintDeps): Tool {
  return {
    schema: {
      name: 'show_settings',
      description:
        'When you ask them to set something up, light the place to do it on their chat bar. ' +
        'actions: connections (calendar, email, apps, tools). interact: voice, keys, vision (seeing the screen). ' +
        'navi: your model and mind.',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'string', description: 'One of: actions, interact, navi.' },
        },
        required: ['page'],
      },
    },
    async run(args) {
      const page = String(args['page'] ?? '').trim().toLowerCase() as SettingsPage;
      if (!PAGES.includes(page)) return { content: 'page must be actions, interact or navi', isError: true };
      deps.show(page);
      return { content: `${PIECE[page]} on their chat bar is glowing; pressing it opens the place.` };
    },
  };
}
