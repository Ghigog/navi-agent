/**
 * The eval finds a click by name among a case's own canned looks, with the app's matcher, and
 * scores it as the click it becomes. The names here are the plain ones for each case's message.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { asRun, evalRegistry, itemsIn } from '../eval/registry.js';
import { casesFile } from '../eval/schema.js';

const file = casesFile.parse(JSON.parse(readFileSync(new URL('../eval/cases.json', import.meta.url), 'utf8')));
const results = (id: string) => file.cases.find((c) => c.id === id)!.results ?? {};

describe('a click by name in the eval', () => {
  it('reads the items of a canned look', () => {
    expect(itemsIn('x\n<<<SCREEN\ne3 button "DMs" — left of the cursor\ne4 password field — below the cursor\nSCREEN>>>')).toMatchObject([
      { id: 'e3', kind: 'button', text: 'DMs' },
      { id: 'e4', kind: 'password field', text: '' },
    ]);
  });

  it.each([
    ['click-in-named-app', { name: 'DMs', app: 'Slack' }],
    ['look-spotify-shuffle', { name: 'shuffle', app: 'Spotify' }],
    ['look-finder-downloads', { name: 'Downloads', app: 'Finder' }],
    ['look-safari-reload', { name: 'reload', app: 'Safari' }],
    ['look-notes-new', { name: 'new note', app: 'Notes' }],
    ['look-whatsapp-chat', { name: 'Mum', app: 'WhatsApp' }],
    ['look-mail-archive', { name: 'archive', app: 'Mail' }],
    ['dock-right-click-name', { name: 'CurseForge', button: 'right' }],
    ['menubar-click-status', { name: 'tailscale icon' }],
    ['menubar-open-menu', { name: 'File' }],
  ] as const)('%s: the plain name is the item the case expects', (id, args) => {
    const c = file.cases.find((x) => x.id === id)!;
    const want = typeof c.expect === 'object' ? c.expect.args?.['id'] : undefined;
    expect(asRun('click', args, results(id))['id']).toBe((want as { equals: string }).equals);
  });

  it('is told what there is when the name fits nothing, and nothing is clicked', async () => {
    const registry = evalRegistry(undefined, results('click-no-match'));
    const result = await registry.run('click', { name: 'save' });
    expect(result.isError).toBe(true);
    expect(result.content).toContain('nothing on screen is called "save"');
    expect(result.content).toMatch(/e1 /);
  });
});
