import { describe, expect, it, vi } from 'vitest';
import { READS_AFTER_OPENING, readsAfterOpening } from '../src/agent/open-and-look.js';
import type { Tool } from '../src/agent/tools.js';

const tool = (name: string, run: Tool['run']): Tool => ({ schema: { name, description: `${name} does it.`, parameters: { type: 'object', properties: {}, required: [] } }, run });

describe('opening an app reads its window', () => {
  it('adds what the window shows to the open, and counts it as a look', async () => {
    const look = tool('look', vi.fn(async () => ({ content: 'e1 cell "Mum"' })));
    const open = readsAfterOpening(tool('open_app', async () => ({ content: 'WhatsApp is open.', settled: true })), look, 0);
    const out = await open.run({ name: 'WhatsApp' });
    expect(out).toEqual({ content: 'WhatsApp is open.\n\ne1 cell "Mum"', looked: true });
    expect(look.run).toHaveBeenCalledWith({ where: 'window' });
    expect(open.schema.description).toBe(`open_app does it.${READS_AFTER_OPENING}`);
  });

  it('reads nothing after a failed open', async () => {
    const look = tool('look', vi.fn(async () => ({ content: 'x' })));
    const open = readsAfterOpening(tool('open_app', async () => ({ content: 'No app called Nope.', isError: true })), look, 0);
    expect(await open.run({ name: 'Nope' })).toEqual({ content: 'No app called Nope.', isError: true });
    expect(look.run).not.toHaveBeenCalled();
  });

  it('keeps the open as it was when the window cannot be read', async () => {
    const look = tool('look', async () => ({ content: 'nothing readable', isError: true }));
    const open = readsAfterOpening(tool('open_app', async () => ({ content: 'Notes is open.' })), look, 0);
    expect(await open.run({ name: 'Notes' })).toEqual({ content: 'Notes is open.' });
  });
});
