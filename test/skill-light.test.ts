import { describe, expect, it } from 'vitest';
import type { WireEvent } from '../src/shared/protocol.js';
import {
  AWAY_LIGHT, INITIAL_SKILL_LIGHT, reduceSkillLight, resolveLight, skillLight, skillLightExpiry,
  SKILL_DONE_LIGHT, SKILL_FAILED_LIGHT, SKILL_HOLD_MS, SKILL_RUNNING_LIGHT, WORKING_LIGHT,
} from '../src/shared/skill-light.js';

const tool = (state: 'start' | 'ok' | 'fail'): WireEvent => ({ type: 'tool', name: 'notes', state });

describe('skill light', () => {
  it('shines on start, is held after an ok, then clears by itself', () => {
    let m = reduceSkillLight(INITIAL_SKILL_LIGHT, tool('start'), 0);
    expect(skillLight(m, 1)).toEqual(SKILL_RUNNING_LIGHT);
    m = reduceSkillLight(m, tool('ok'), 5);
    expect(skillLight(m, 6)).toEqual(SKILL_DONE_LIGHT);
    expect(skillLight(m, 5 + SKILL_HOLD_MS - 1)).toEqual(SKILL_DONE_LIGHT);
    expect(skillLight(m, 5 + SKILL_HOLD_MS)).toBeNull();
    expect(skillLightExpiry(m)).toBe(5 + SKILL_HOLD_MS);
  });

  it('a failure ends differently from a success, and not as text', () => {
    const m = reduceSkillLight(reduceSkillLight(INITIAL_SKILL_LIGHT, tool('start'), 0), tool('fail'), 5);
    expect(skillLight(m, 6)).toEqual(SKILL_FAILED_LIGHT);
    expect(SKILL_FAILED_LIGHT).not.toEqual(SKILL_DONE_LIGHT);
  });

  it('an end with no start (refused before it ran) shows nothing', () => {
    const m = reduceSkillLight(INITIAL_SKILL_LIGHT, tool('fail'), 5);
    expect(m).toBe(INITIAL_SKILL_LIGHT);
    expect(skillLight(m, 6)).toBeNull();
  });

  it('a turn that ends mid-skill does not shine for ever', () => {
    const m = reduceSkillLight(reduceSkillLight(INITIAL_SKILL_LIGHT, tool('start'), 0), { type: 'done', text: '', cancelled: true }, 3);
    expect(skillLight(m, 4)).toBeNull();
  });

  it('text events never light', () => {
    let m = INITIAL_SKILL_LIGHT;
    for (const e of [{ type: 'start' }, { type: 'delta', text: 'I set a reminder' }, { type: 'done', text: 'I set a reminder', cancelled: false }] as WireEvent[]) m = reduceSkillLight(m, e, 1);
    expect(skillLight(m, 2)).toBeNull();
    expect(skillLightExpiry(m)).toBeNull();
  });

  it('is distinct from the thinking and away lights, and the gate shares the one amber', () => {
    for (const l of [SKILL_RUNNING_LIGHT, SKILL_DONE_LIGHT, SKILL_FAILED_LIGHT]) {
      expect(l).not.toMatchObject({ r: WORKING_LIGHT.r, g: WORKING_LIGHT.g, b: WORKING_LIGHT.b });
      expect(l).not.toMatchObject({ r: AWAY_LIGHT.r, g: AWAY_LIGHT.g, b: AWAY_LIGHT.b });
    }
    expect(resolveLight({ busy: true, acting: true, skill: null })).toEqual(SKILL_RUNNING_LIGHT);
    expect(resolveLight({ busy: true, skill: SKILL_DONE_LIGHT })).toEqual(SKILL_DONE_LIGHT);
    expect(resolveLight({ busy: true, skill: null })).toEqual(WORKING_LIGHT);
    expect(resolveLight({ away: true, busy: true, skill: SKILL_DONE_LIGHT })).toEqual(AWAY_LIGHT);
    expect(resolveLight({ busy: false, skill: null })).toBeNull();
  });
});
