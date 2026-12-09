/**
 * Her needs (`shared/needs.ts`), the reads after her reply (`agent/sentiment.ts`), and what the
 * two do to Power: a failure opens a need, an unspoken need stops Power healing, saying it earns
 * a little, and the same skill working earns the rest.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Provider } from '../src/agent/client.js';
import { afterReply, parseAnswer, parseYes } from '../src/agent/sentiment.js';
import { createEmotionStore } from '../src/core/stores/emotion-store.js';
import { behaviourLine, NEED_LEAD, needLine } from '../src/prompt/behaviour.js';
import { ANSWER_INSTRUCTIONS, ASKED_INSTRUCTIONS, CORRECTS_INSTRUCTIONS } from '../src/prompt/sentiment.js';
import { drift, DRIFT_HALF_LIFE_MS, EVENTS, makeState } from '../src/shared/emotion.js';
import { applyTurn, coerceNeeds, hasUnspoken, MAX_NEEDS, NEED_MAX_AGE_MS, needWords, unspoken, type Need } from '../src/shared/needs.js';

const T0 = 1_800_000_000_000;
const need = (tool: string, told = false, at = T0): Need => ({ tool, reason: 'Accessibility is not granted', at, told });

describe('applyTurn', () => {
  it('opens a need when a skill fails, with what the skill said', () => {
    const { needs, askedForHelp, needMet } = applyTurn([], { failed: [{ tool: 'close_window', reason: 'FAILED: Accessibility is\n not granted.' }] }, T0);
    expect(needs).toEqual([need('close_window')]);
    expect(askedForHelp).toBe(false);
    expect(needMet).toBe(false);
  });

  it('keeps one need per skill, and what she already said about it', () => {
    const again = applyTurn([need('close_window', true)], { failed: [{ tool: 'close_window', reason: 'Accessibility is not granted' }] }, T0 + 5);
    expect(again.needs).toEqual([need('close_window', true)]);
    // A different reason is news she has not told them.
    const other = applyTurn([need('close_window', true)], { failed: [{ tool: 'close_window', reason: 'no such window' }] }, T0 + 5);
    expect(other.needs[0]).toMatchObject({ reason: 'no such window', told: false });
  });

  it('marks every unspoken need told when she says so, this turn\'s failure included', () => {
    const update = applyTurn([need('look')], { failed: [{ tool: 'open_app', reason: 'not found' }], told: true }, T0);
    expect(update.askedForHelp).toBe(true);
    expect(hasUnspoken(update.needs)).toBe(false);
    // Saying it again earns nothing more.
    expect(applyTurn(update.needs, { told: true }, T0).askedForHelp).toBe(false);
  });

  it('meets a need when the skill works, and not when it both worked and failed', () => {
    const met = applyTurn([need('close_window', true)], { worked: ['close_window'] }, T0);
    expect(met).toMatchObject({ needs: [], needMet: true });
    const mixed = applyTurn([need('close_window')], { worked: ['close_window'], failed: [{ tool: 'close_window', reason: 'Accessibility is not granted' }] }, T0);
    expect(mixed.needMet).toBe(false);
    expect(mixed.needs).toHaveLength(1);
  });

  it('lets a need go after a week, and keeps only the newest few', () => {
    expect(applyTurn([need('look')], {}, T0 + NEED_MAX_AGE_MS).needs).toEqual([]);
    const many = Array.from({ length: MAX_NEEDS + 3 }, (_, i) => ({ tool: `t${i}`, reason: 'x' }));
    const kept = applyTurn([], { failed: many }, T0).needs;
    expect(kept).toHaveLength(MAX_NEEDS);
    expect(kept.at(-1)?.tool).toBe(`t${MAX_NEEDS + 2}`);
  });

  it('says a need in words, newest unspoken first', () => {
    expect(needWords(need('close_window'))).toBe('close window (Accessibility is not granted)');
    expect(unspoken([need('a'), need('b', true), need('c')]).map((n) => n.tool)).toEqual(['c', 'a']);
  });

  it('reads a stored list back and drops what is not a need', () => {
    expect(coerceNeeds([need('look'), { tool: 3 }, null, 'x'])).toEqual([need('look')]);
    expect(coerceNeeds('nope')).toEqual([]);
  });
});

describe('Power while a need is unspoken', () => {
  it('does not heal by itself, and still heals once she has said it', () => {
    const hurt = { ...makeState({ power: -6 }), at: T0 };
    const later = T0 + 4 * DRIFT_HALF_LIFE_MS;
    expect(drift(hurt, later, { power: true }).power).toBe(-6);
    expect(drift(hurt, later).power).toBeGreaterThan(-1);
  });

  it('still sinks toward rest when held: the hold stops healing, not cooling', () => {
    const proud = { ...makeState({ power: 8 }), at: T0 };
    expect(drift(proud, T0 + DRIFT_HALF_LIFE_MS, { power: true }).power).toBeLessThan(8);
  });

  it('pays more for a need met than the failure cost', () => {
    expect(EVENTS.askedForHelp.delta + EVENTS.needMet.delta + EVENTS.skillWorked.delta).toBeGreaterThan(-EVENTS.skillFailed.delta);
  });
});

describe('the emotion store keeps her needs', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'navi-needs-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('fails, holds, tells, succeeds: Power goes down, stays, and comes back', () => {
    let clock = T0;
    const store = createEmotionStore(dir, () => clock);
    store.load();
    const start = store.load().power;

    const failed = store.record({ skillsFailed: 1 }, { failed: [{ tool: 'close_window', reason: 'Accessibility is not granted' }] });
    expect(failed.state.power).toBe(start - 3);
    expect(store.needs()).toHaveLength(1);

    // A day alone with it unsaid: no healing. A fresh store reads the same need back.
    clock += 24 * 60 * 60 * 1000;
    expect(store.load().power).toBeLessThanOrEqual(start - 3);
    expect(createEmotionStore(dir, () => clock).needs()).toHaveLength(1);

    const held = store.load().power;
    const told = store.record({}, { told: true });
    expect(told.events.map((e) => e.name)).toEqual(['askedForHelp']);
    expect(told.state.power).toBe(held + 1);

    const met = store.record({ skillsWorked: 1 }, { worked: ['close_window'] });
    expect(met.events.map((e) => e.name)).toEqual(['skillWorked', 'needMet']);
    expect(store.needs()).toEqual([]);

    store.reset();
    expect(store.needs()).toEqual([]);
  });
});

describe('the behaviour line for an unspoken need', () => {
  const levels = { courage: 'high', wisdom: 'high', power: 'high' } as const;

  it('tells her what failed and that she has not said so, on any kind of message', () => {
    const line = behaviourLine({ levels, type: 'chat', unspoken: ['close window (Accessibility is not granted)'] });
    expect(line).toBe(needLine(['close window (Accessibility is not granted)']));
    expect(line.startsWith(NEED_LEAD)).toBe(true);
  });

  it('adds nothing when there is none', () => {
    expect(behaviourLine({ levels, type: 'chat', unspoken: [] })).toBe('');
  });
});

describe('afterReply', () => {
  /** Answers each read by its instruction; counts what was asked. */
  function provider(answers: { corrects?: string; asked?: string; told?: string; answer?: string }): { provider: Provider; asked: string[] } {
    const asked: string[] = [];
    const p = {
      model: 'm',
      complete: async (req: { system: string }) => {
        asked.push(req.system);
        if (req.system === CORRECTS_INSTRUCTIONS) return answers.corrects ?? 'no';
        if (req.system === ASKED_INSTRUCTIONS) return answers.asked ?? 'no';
        if (req.system === ANSWER_INSTRUCTIONS) return answers.answer ?? 'none';
        return answers.told ?? 'no';
      },
    } as unknown as Provider;
    return { provider: p, asked };
  }

  it('asks nothing when there is nothing to ask about', async () => {
    const { provider: p, asked } = provider({});
    expect(await afterReply({ provider: p, model: 'm', message: 'hi', reply: 'Hello.' })).toEqual({ corrected: false, askedQuestion: false, told: false });
    expect(asked).toEqual([]);
  });

  it('asks each read only when it has something to be about', async () => {
    const { provider: p, asked } = provider({ corrects: 'Yes.', asked: 'yes', told: 'yes' });
    const result = await afterReply({
      provider: p,
      model: 'm',
      message: 'no, the other one',
      before: ['User: close it', 'Navi: Closing Safari.'],
      reply: 'I could not close it. Which one did you mean?',
      needs: ['close window (Accessibility is not granted)'],
    });
    expect(result).toEqual({ corrected: true, askedQuestion: true, told: true });
    expect(asked).toHaveLength(3);
  });

  it('reads their answer only when she was checking something she did', async () => {
    const { provider: p, asked } = provider({ answer: 'Yes' });
    const before = ['User: minimize my terminal windows', 'Navi did: minimize_window(app: Terminal) - done', 'Navi: Done! Is that what you wanted?'];
    expect((await afterReply({ provider: p, model: 'm', message: 'great job', before, reply: 'Thanks!' })).answer).toBeUndefined();
    expect(asked).not.toContain(ANSWER_INSTRUCTIONS);
    expect((await afterReply({ provider: p, model: 'm', message: 'great job', before, reply: 'Thanks!', checking: true })).answer).toBe('yes');
    expect(asked).toContain(ANSWER_INSTRUCTIONS);
  });

  it('takes yes, no, and nothing else as an answer', () => {
    expect(parseAnswer('yes')).toBe('yes');
    expect(parseAnswer('No.')).toBe('no');
    expect(parseAnswer('none')).toBeNull();
    expect(parseAnswer('yes or no')).toBeNull();
    expect(parseAnswer(null)).toBeNull();
  });

  it('is false for anything but a plain yes, and when the read fails', async () => {
    expect(parseYes('yes')).toBe(true);
    expect(parseYes('Yes, no')).toBe(false);
    expect(parseYes('maybe')).toBe(false);
    expect(parseYes(null)).toBe(false);
    const broken = { model: 'm', complete: async () => { throw new Error('down'); } } as unknown as Provider;
    expect(await afterReply({ provider: broken, model: 'm', message: 'x', before: ['Navi: hi'], reply: 'What?' })).toEqual({ corrected: false, askedQuestion: false, told: false });
  });
});
