import { describe, expect, it } from 'vitest';
import { createPermissionTool } from '../src/agent/permission.js';
import { ABILITIES_ASK, abilitiesBody } from '../src/prompt/abilities.js';
import { DESKTOP_TOOLS } from '../src/core/desktop-tools.js';

describe('asking for a permission in conversation', () => {
  it('is a desktop tool that needs the setup capability', () => {
    expect(DESKTOP_TOOLS.find((t) => t.schema.name === 'ask_permission')?.needs).toBe('setup');
  });

  it('asks macOS for exactly the permission named', async () => {
    const asked: string[] = [];
    const tool = createPermissionTool({ request: async (p) => (asked.push(p), 'unknown') });
    const out = await tool.run({ permission: 'Screen' });
    expect(asked).toEqual(['screen']);
    expect(out.content).toContain('Screen Recording');
    expect(out.isError).toBeUndefined();
  });

  it('refuses anything else without asking', async () => {
    const asked: string[] = [];
    const tool = createPermissionTool({ request: async (p) => (asked.push(p), 'granted') });
    expect((await tool.run({ permission: 'camera' })).isError).toBe(true);
    expect(asked).toEqual([]);
  });

  it('tells her she may ask only while a permission is missing', () => {
    const missingScreen = [{ id: 'see' as const, status: 'needs_setup' as const, fix: { kind: 'permission' as const, permission: 'screen' as const } }];
    const missingKey = [{ id: 'email' as const, status: 'needs_setup' as const, fix: { kind: 'connector' as const } }];
    expect(abilitiesBody(missingScreen)).toContain(ABILITIES_ASK);
    expect(abilitiesBody(missingKey as never)).not.toContain(ABILITIES_ASK);
  });
});
