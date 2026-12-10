import { describe, expect, it } from 'vitest';
import { createIconLooks, ICON_TRIES } from '../src/main/icon-looks.js';
import { iconLook } from '../src/prompt/icon.js';

describe('what a Dock icon looks like (10 December 2026)', () => {
  it('is read once per file in the background and kept', async () => {
    const saved: Array<Record<string, string>> = [];
    const asked: string[] = [];
    const looks = createIconLooks({
      load: () => ({ '/Applications/Finder.app': 'a blue smiling face' }),
      save: (l) => saved.push(l),
      icon: async (path) => `png:${path}`,
      describe: async (png) => { asked.push(png); return png.includes('CurseForge') ? 'a black anvil' : null; },
    });
    looks.learn(['/Applications/Finder.app', '/Applications/CurseForge.app', '/Applications/Odd.app']);
    await looks.settled();
    expect(asked).toEqual(['png:/Applications/CurseForge.app', 'png:/Applications/Odd.app']);
    expect(looks.look('/Applications/CurseForge.app')).toBe('a black anvil');
    expect(saved.at(-1)).toEqual({ '/Applications/Finder.app': 'a blue smiling face', '/Applications/CurseForge.app': 'a black anvil' });
    // One that gave nothing is tried again, but not forever.
    for (let i = 0; i < ICON_TRIES + 2; i++) {
      looks.learn(['/Applications/Odd.app']);
      await looks.settled();
    }
    expect(asked.filter((a) => a.includes('Odd'))).toHaveLength(ICON_TRIES);
  });

  it('keeps her answer short and drops one that says nothing', () => {
    expect(iconLook('It shows a black anvil.')).toBe('a black anvil');
    expect(iconLook('"A green speech bubble with a phone"')).toBe('A green speech bubble with a phone');
    expect(iconLook('unclear')).toBeNull();
    expect(iconLook('I cannot see an image.')).toBeNull();
    expect(iconLook(null)).toBeNull();
    expect(iconLook('a '.repeat(60))!.length).toBeLessThanOrEqual(48);
  });
});
