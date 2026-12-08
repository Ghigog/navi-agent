import { describe, expect, it } from 'vitest';
import { progress, TEST_CHECKLIST, UPDATED } from '../src/shared/test-checklist.js';

describe('test checklist', () => {
  it('gives every step and section a unique id, since ticks are kept by id', () => {
    const steps = TEST_CHECKLIST.flatMap((s) => s.steps.map((step) => step.id));
    const sections = TEST_CHECKLIST.map((s) => s.id);
    expect(new Set(steps).size).toBe(steps.length);
    expect(new Set(sections).size).toBe(sections.length);
  });

  it('has no empty section or blank step', () => {
    for (const section of TEST_CHECKLIST) {
      expect(section.steps.length).toBeGreaterThan(0);
      for (const step of section.steps) expect(step.do.trim()).not.toBe('');
    }
  });

  it('says when it was last updated', () => {
    expect(UPDATED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('counts ticks only for steps that still exist', () => {
    const first = TEST_CHECKLIST[0]!;
    const total = TEST_CHECKLIST.reduce((n, s) => n + s.steps.length, 0);
    expect(progress(TEST_CHECKLIST, new Set([first.steps[0]!.id, 'gone']))).toEqual({ done: 1, total });
  });
});
