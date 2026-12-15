import { describe, expect, it } from 'vitest';
import { createRoom, CPU_LINES, levelFor, MEMORY_LINES, MODEL_SHARE_GUESS, shedding } from '../src/shared/room.js';
import type { StrainReport } from '../src/shared/fatigue.js';

/** A quiet Mac like Nico's Air on 15 Dec: 21% CPU from others, her model loaded, 36% free. */
const calm: StrainReport = {
  memory: 'warning', thermal: 'nominal', onBattery: false, battery: 100, lowPower: false, onScreen: true,
  appMb: 400, modelMb: 3000, cpu: 25, herCpu: 4, gpu: 16, memFree: 36, totalMb: 16384,
};

const minutes = (room: ReturnType<typeof createRoom>, r: Partial<StrainReport>, n: number, thought = false) => {
  let last = room.add({ ...calm, ...r }, thought);
  for (let i = 1; i < n; i++) last = room.add({ ...calm, ...r }, thought);
  return last;
};

describe('room', () => {
  it('reads lines as cut back below, tired and asleep at or below', () => {
    expect(levelFor(20, CPU_LINES)).toBe('full');
    expect(levelFor(19, CPU_LINES)).toBe('cutBack');
    expect(levelFor(10, CPU_LINES)).toBe('tired');
    expect(levelFor(5, CPU_LINES)).toBe('asleep');
    expect(levelFor(21, MEMORY_LINES)).toBe('cutBack');
    expect(levelFor(15, MEMORY_LINES)).toBe('tired');
    expect(levelFor(8, MEMORY_LINES)).toBe('asleep');
  });

  it("leaves her full room on a day like 15 Dec, memory warning and all", () => {
    const r = minutes(createRoom(), {}, 5);
    expect(r.level).toBe('full');
    // Others' memory: 64% in use, less her model (the guess) and her app (about 2%).
    expect(r.others.memory).toBe(Math.round(100 - 36 - MODEL_SHARE_GUESS - (400 / 16384) * 100));
    expect(r.others.cpu).toBe(21);
    expect(r.cpu).toBe(20);
  });

  it('cuts back, tires and sleeps as others take the CPU', () => {
    expect(minutes(createRoom(), { cpu: 64, herCpu: 4 }, 5).level).toBe('cutBack');
    expect(minutes(createRoom(), { cpu: 69, herCpu: 4 }, 5).level).toBe('tired');
    const r = minutes(createRoom(), { cpu: 74, herCpu: 4 }, 5);
    expect(r).toMatchObject({ level: 'asleep', tightest: 'cpu' });
  });

  it('sleeps when others leave too little memory, and her model counts as hers, not theirs', () => {
    // 10% free with her model loaded: others hold about 68%, so 7% is left her.
    expect(minutes(createRoom(), { memFree: 10 }, 5)).toMatchObject({ level: 'asleep', tightest: 'memory' });
    // The same others with her model unloaded: the room is the same, so she stays asleep.
    expect(minutes(createRoom(), { memFree: 30, modelMb: 0 }, 5).level).toBe('asleep');
  });

  it('reads the GPU only in minutes she was not thinking', () => {
    expect(minutes(createRoom(), { gpu: 95 }, 5, true).level).toBe('full');
    expect(minutes(createRoom(), { gpu: 95 }, 5, false).level).toBe('asleep');
  });

  it('averages a few minutes, so one busy minute does not tire her', () => {
    const room = createRoom();
    minutes(room, {}, 4);
    expect(room.add({ ...calm, cpu: 90, herCpu: 4 }, false).level).toBe('full');
  });

  it('gets better only by a margin past the line', () => {
    const room = createRoom();
    expect(minutes(room, { cpu: 64, herCpu: 4 }, 5).level).toBe('cutBack');
    // Others at 54%: 21% room, past the line but not by the margin.
    expect(minutes(room, { cpu: 58, herCpu: 4 }, 5).level).toBe('cutBack');
    expect(minutes(room, { cpu: 50, herCpu: 4 }, 5).level).toBe('full');
  });

  it("learns her model's share from memory coming free as it unloads", () => {
    const room = createRoom();
    room.add({ ...calm, memFree: 40, modelMb: 3000 }, false);
    room.add({ ...calm, memFree: 59, modelMb: 0 }, false);
    expect(room.modelShare()).toBe(19);
    // A swing too small or too large to be her model is not learned.
    room.add({ ...calm, memFree: 57, modelMb: 3000 }, false);
    expect(room.modelShare()).toBe(19);
  });

  it('says what she gives up', () => {
    expect(shedding('cutBack')).toMatch(/no play/);
    expect(shedding('asleep')).toMatch(/unloaded/);
  });
});
