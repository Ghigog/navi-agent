import { describe, expect, it } from 'vitest';
import { isOverFairy } from '../src/shared/geometry.js';

// A 100px window whose top-left is at (550, 350), so its centre is (600, 400).
const BOUNDS = { x: 550, y: 350, width: 100, height: 100 };

describe('isOverFairy', () => {
  it('is true at the centre', () => {
    expect(isOverFairy({ x: 600, y: 400 }, BOUNDS)).toBe(true);
  });

  it('is true just inside the interactive radius', () => {
    expect(isOverFairy({ x: 600 + 22, y: 400 }, BOUNDS)).toBe(true);
  });

  it('is false just outside it', () => {
    expect(isOverFairy({ x: 600 + 24, y: 400 }, BOUNDS)).toBe(false);
  });

  it('is false in the window corners', () => {
    // The window is mostly transparent aura. Taking clicks across all 100px would drag a dead
    // zone around the desktop behind the cursor, which is the failure this guards.
    expect(isOverFairy({ x: 550, y: 350 }, BOUNDS)).toBe(false);
    expect(isOverFairy({ x: 650, y: 450 }, BOUNDS)).toBe(false);
  });

  it('measures radially, not per-axis', () => {
    // (16, 16) from centre is 22.6 away — inside a 23 radius but outside a naive box test.
    expect(isOverFairy({ x: 616, y: 416 }, BOUNDS)).toBe(true);
    // (17, 17) is 24.0 away — outside.
    expect(isOverFairy({ x: 617, y: 417 }, BOUNDS)).toBe(false);
  });
});
