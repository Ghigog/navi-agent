import { describe, expect, it } from 'vitest';
import { STATIONARY, withStationary } from '../src/main/stationary.js';

describe('withStationary', () => {
  it('puts Stationary in place of Managed or Transient and keeps the rest', () => {
    // CanJoinAllSpaces (1) | Managed (4) | FullScreenAuxiliary (256), as Electron leaves her window.
    expect(withStationary(261n)).toBe(273n);
    expect(withStationary(withStationary(1n))).toBe(17n);
    expect(withStationary(9n)).toBe(17n);
  });
});
