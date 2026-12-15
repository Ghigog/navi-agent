/**
 * How much room the Mac leaves her (Nico, 14 Dec 2026), from the meter's minutes
 * (`shared/fatigue.ts`, `main/strain.ts`). Tiredness comes from this, not from a daily budget.
 *
 * For each of CPU, GPU and memory: what everything else on the Mac uses, averaged over the last
 * few minutes, and so the room left to her under a ceiling. The tightest of the three says how
 * she is:
 *
 * - `full`: everything as usual.
 * - `cutBack`: no play, no restless bids, no words of her own; she reads a shorter history.
 * - `tired`: as cut back, and nothing of her own reaches her model; it is unloaded after each
 *   reply. She looks drowsy.
 * - `asleep`: her model is unloaded and stays so until there is room again.
 *
 * CPU and GPU: the room is 75% less what the others use, capped at her 20%. Memory: her model is
 * loaded or not, it cannot shrink by degrees, so the room is 75% less what the others use, and
 * she needs about 22% of it to be fully awake. The others are measured without her: her own CPU
 * is taken off the Mac's, the GPU is read only in minutes she was not thinking (her thinking
 * fills it), and her model's and app's memory are taken off what is in use. Her model's share is
 * learned from how much memory comes free when it unloads.
 *
 * Getting better needs the room to clear a line by a margin, so a Mac at the edge does not
 * flick her between two states each minute.
 *
 * Pure: no Electron, no Node, no clock.
 */

import type { StrainReport } from './fatigue.js';

export type RoomLevel = 'full' | 'cutBack' | 'tired' | 'asleep';

const RANK: readonly RoomLevel[] = ['full', 'cutBack', 'tired', 'asleep'];

/** What the whole Mac may be filled to, her included, in percent. */
export const CEILING = 75;
/** The most CPU or GPU she takes, in percent of the Mac. */
export const CPU_CAP = 20;
/** Room below which she cuts back, is tired and falls asleep, for CPU and GPU. */
export const CPU_LINES = { cutBack: 20, tired: 10, asleep: 5 } as const;
/** The same for memory: about what her model and app need to be fully awake, then less. */
export const MEMORY_LINES = { cutBack: 22, tired: 15, asleep: 8 } as const;
/** To get better, the room must clear the line by this much. */
export const MARGIN = 3;
/** Minutes averaged. */
export const WINDOW = 5;
/** Her model's share of memory, in percent, until it has been seen to unload. */
export const MODEL_SHARE_GUESS = 20;

type Lines = { cutBack: number; tired: number; asleep: number };

/** The state a room puts her in, by a set of lines. Cut back below its line; tired and asleep at or below theirs. */
export function levelFor(room: number, lines: Lines): RoomLevel {
  if (room <= lines.asleep) return 'asleep';
  if (room <= lines.tired) return 'tired';
  if (room < lines.cutBack) return 'cutBack';
  return 'full';
}

/** One minute as the room sees it: what the others use of each, or null when it could not tell. */
export interface Others {
  cpu: number | null;
  gpu: number | null;
  memory: number | null;
}

/** The room left on each, and which is tightest. */
export interface RoomReading {
  level: RoomLevel;
  cpu: number | null;
  gpu: number | null;
  memory: number | null;
  /** Which resource set the level, or null when all have room. */
  tightest: 'cpu' | 'gpu' | 'memory' | null;
  /** What the others use of each, averaged. */
  others: Others;
}

const mean = (xs: number[]): number | null => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);
const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};
const round = (x: number | null): number | null => (x === null ? null : Math.round(x));

export interface Room {
  /** One minute of the meter; `thought` says her model was working during it. Returns the room now. */
  add(report: StrainReport, thought: boolean): RoomReading;
  /** The last reading, or null before the first. */
  last(): RoomReading | null;
  /** Her model's share of memory, in percent: learned, or the guess. */
  modelShare(): number;
}

export function createRoom(): Room {
  const minutes: Others[] = [];
  let level: RoomLevel = 'full';
  let reading: RoomReading | null = null;
  let previous: StrainReport | null = null;
  const unloads: number[] = [];

  const modelShare = (): number => (unloads.length === 0 ? MODEL_SHARE_GUESS : median(unloads));
  const loaded = (r: StrainReport): boolean | null => (r.modelMb === null ? null : r.modelMb > 0);

  function others(r: StrainReport, thought: boolean): Others {
    const cpu = r.cpu !== null && r.herCpu !== null ? Math.max(0, r.cpu - r.herCpu) : null;
    const gpu = thought ? null : r.gpu;
    let memory: number | null = null;
    if (r.memFree !== null) {
      const app = r.appMb !== null && r.totalMb !== null && r.totalMb > 0 ? (r.appMb / r.totalMb) * 100 : 0;
      const model = loaded(r) === true ? modelShare() : 0;
      memory = Math.max(0, 100 - r.memFree - app - model);
    }
    return { cpu, gpu, memory };
  }

  /** Learns her model's share from memory coming free (or taken) as it unloads (or loads). */
  function learn(r: StrainReport): void {
    const before = previous;
    previous = r;
    if (before === null || before.memFree === null || r.memFree === null) return;
    const was = loaded(before);
    const is = loaded(r);
    if (was === null || is === null || was === is) return;
    const freed = Math.abs(r.memFree - before.memFree);
    if (freed < 5 || freed > 60) return;
    unloads.push(freed);
    if (unloads.length > 5) unloads.shift();
  }

  return {
    add(report, thought) {
      learn(report);
      minutes.push(others(report, thought));
      if (minutes.length > WINDOW) minutes.shift();
      const avg: Others = {
        cpu: mean(minutes.flatMap((m) => (m.cpu === null ? [] : [m.cpu]))),
        gpu: mean(minutes.flatMap((m) => (m.gpu === null ? [] : [m.gpu]))),
        memory: mean(minutes.flatMap((m) => (m.memory === null ? [] : [m.memory]))),
      };
      // Levels are read on the room before her cap: the cap is her first line, so a margin past
      // it can only be seen uncapped.
      const cpuRoom = avg.cpu === null ? null : CEILING - avg.cpu;
      const gpuRoom = avg.gpu === null ? null : CEILING - avg.gpu;
      const memRoom = avg.memory === null ? null : CEILING - avg.memory;

      const by = (margin: number): { level: RoomLevel; tightest: RoomReading['tightest'] } => {
        let out: RoomLevel = 'full';
        let tightest: RoomReading['tightest'] = null;
        const consider = (name: 'cpu' | 'gpu' | 'memory', room: number | null, lines: Lines): void => {
          if (room === null) return;
          const l = levelFor(room - margin, lines);
          if (l !== 'full' && RANK.indexOf(l) > RANK.indexOf(out)) {
            out = l;
            tightest = name;
          }
        };
        consider('memory', memRoom, MEMORY_LINES);
        consider('cpu', cpuRoom, CPU_LINES);
        consider('gpu', gpuRoom, CPU_LINES);
        return { level: out, tightest };
      };
      // Worse at once; better only as far as the lines less the margin allow.
      const plain = by(0);
      const cautious = by(MARGIN);
      const next = RANK.indexOf(plain.level) >= RANK.indexOf(level)
        ? plain
        : { level: RANK.indexOf(cautious.level) < RANK.indexOf(level) ? cautious.level : level, tightest: cautious.tightest ?? plain.tightest };
      level = next.level;
      reading = {
        level,
        cpu: round(cpuRoom === null ? null : Math.min(CPU_CAP, cpuRoom)),
        gpu: round(gpuRoom === null ? null : Math.min(CPU_CAP, gpuRoom)),
        memory: round(memRoom),
        tightest: level === 'full' ? null : next.tightest,
        others: { cpu: round(avg.cpu), gpu: round(avg.gpu), memory: round(avg.memory) },
      };
      return reading;
    },
    last: () => reading,
    modelShare,
  };
}

/** What she gives up at a level, in words for the logs. */
export function shedding(level: RoomLevel): string {
  switch (level) {
    case 'full': return 'everything as usual';
    case 'cutBack': return 'no play, restless bids or words of her own; a shorter history';
    case 'tired': return 'as cut back, nothing of her own reaches her model, and it is unloaded after each reply';
    case 'asleep': return 'her model is unloaded until there is room';
  }
}

/** The room in one line: `memory 18% (others 57%), CPU 20% (others 21%), GPU 20% (others 16%)`. */
export function describeRoom(r: RoomReading): string {
  const part = (name: string, room: number | null, others: number | null): string =>
    room === null ? '' : `${name} ${room}% (others ${others ?? '?'}%)`;
  return [part('memory', r.memory, r.others.memory), part('CPU', r.cpu, r.others.cpu), part('GPU', r.gpu, r.others.gpu)]
    .filter((s) => s !== '').join(', ') || 'no readings';
}
