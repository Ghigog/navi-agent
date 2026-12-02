import { describe, expect, it } from 'vitest';
import { createSettingsHintTool } from '../src/agent/settings-hint.js';
import { DESKTOP_TOOLS } from '../src/core/desktop-tools.js';
import { PAGE_PIECE } from '../src/shared/triforce.js';

describe('showing them where to set something up', () => {
  it('is a desktop tool that needs the setup capability', () => {
    expect(DESKTOP_TOOLS.find((t) => t.schema.name === 'show_settings')?.needs).toBe('setup');
  });

  it('lights the page named; connections are Actions, the red piece', async () => {
    const shown: string[] = [];
    const tool = createSettingsHintTool({ show: (p) => shown.push(p) });
    const out = await tool.run({ page: 'Actions' });
    expect(shown).toEqual(['actions']);
    expect(PAGE_PIECE['actions']).toBe('power');
    expect(out.content).toContain('red');
  });

  it('refuses anything else without lighting anything', async () => {
    const shown: string[] = [];
    const tool = createSettingsHintTool({ show: (p) => shown.push(p) });
    expect((await tool.run({ page: 'memory' })).isError).toBe(true);
    expect(shown).toEqual([]);
  });
});
