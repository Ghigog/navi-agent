import { describe, expect, it } from 'vitest';
import { coversADisplay } from '../src/shared/out-of-sight.js';

const MAIN = { x: 0, y: 0, width: 1470, height: 956 };
const SECOND = { x: 1470, y: -124, width: 1920, height: 1080 };

describe('coversADisplay', () => {
  it('is true for a window that fills a display, menu bar and all', () => {
    expect(coversADisplay({ x: 0, y: 0, width: 1470, height: 956 }, [MAIN, SECOND])).toBe(true);
    expect(coversADisplay({ x: 1470, y: -124, width: 1920, height: 1080 }, [MAIN, SECOND])).toBe(true);
    expect(coversADisplay({ x: 0, y: 1, width: 1470, height: 955 }, [MAIN])).toBe(true);
  });

  it('is false for a maximised window, which stops under the menu bar', () => {
    expect(coversADisplay({ x: 0, y: 33, width: 1470, height: 923 }, [MAIN, SECOND])).toBe(false);
  });

  it('is false for an ordinary window, and for no window at all', () => {
    expect(coversADisplay({ x: 200, y: 120, width: 900, height: 600 }, [MAIN])).toBe(false);
    expect(coversADisplay(null, [MAIN])).toBe(false);
    expect(coversADisplay({ x: Number.NaN, y: 0, width: 1470, height: 956 }, [MAIN])).toBe(false);
    expect(coversADisplay(MAIN, [])).toBe(false);
  });
});
