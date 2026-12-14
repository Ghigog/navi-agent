/**
 * The fatigue meter (`shared/fatigue.ts`): counts what she spends each day and keeps what the
 * desktop reads of the Mac's strain. It changes nothing she says; the one thing it decides is
 * the hard stop, which the runtime carries out (`runtime.ts`, `rest`).
 *
 * Plain Node: no Electron.
 */

import type { StreamStats } from '../agent/client.js';
import {
  addMinute, addUsage, budgetTiredness, dayEndMinute, dayOf, describeDay, describeStrain, emptyDay, hardStop, strainTiredness, usageOf,
  type FatigueDay, type StrainReport, type Tiredness,
} from '../shared/fatigue.js';
import type { Settings } from '../shared/settings.js';
import type { FatigueStore } from './stores/fatigue-store.js';

/** How often spend alone is written, when no minute from the desktop is coming to write it. */
const SAVE_EVERY_MS = 60_000;

/** What Diagnostics shows: today first, then the days before it, newest first. */
export interface FatigueView {
  now: string;
  days: string[];
}

export interface FatigueMeter {
  /** One finished request to her model, with Ollama's timings. */
  spent(stats: StreamStats): void;
  /** One minute of the desktop's readings. Says which hard stop, if any, the Mac calls for now. */
  minute(report: StrainReport): 'short_of_memory' | 'too_hot' | null;
  /** The hard stop put her to sleep. */
  stopped(): void;
  today(): FatigueDay;
  view(): FatigueView;
  /** The worse of the day's spend and the Mac's strain now: sleepy wins over restless. */
  tiredness(): Tiredness;
  /**
   * Whether the Mac has room for play (`shared/play.ts`): she is rested by both the day's spend
   * and the Mac's strain, and whether it is on mains power (null before the first reading).
   */
  room(): { rested: boolean; plugged: boolean | null };
}

export interface FatigueDeps {
  store: FatigueStore;
  settings: () => Pick<Settings, 'quietHoursStart' | 'quietHoursEnd'>;
  now?: () => number;
  log?: (line: string) => void;
  /**
   * usage.log: only the meter's raw values, one compact line each (`req`, `min`, `stop`, `day`),
   * so a few days of them can be read on their own to set the real thresholds.
   */
  usage?: (kind: string, text: string) => void;
}

export function createFatigueMeter(deps: FatigueDeps): FatigueMeter {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => {});
  const usage = deps.usage ?? (() => {});
  let days = deps.store.load();
  let last: StrainReport | null = null;
  /** When `last` came. A reading older than a few minutes says nothing about the Mac now. */
  let lastAt = -Infinity;
  let savedAt = 0;

  /** Today's entry, starting a new one (and saying how the last went) when the day has turned. */
  const current = (): FatigueDay => {
    const key = dayOf(now(), dayEndMinute(deps.settings()));
    const newest = days.at(-1);
    if (newest?.day === key) return newest;
    if (newest !== undefined) {
      log(`fatigue: day ended ${describeDay(newest)}`);
      usage('day', describeDay(newest));
    }
    const fresh = emptyDay(key);
    days = [...days, fresh];
    return fresh;
  };

  const put = (day: FatigueDay, force: boolean): void => {
    days = [...days.slice(0, -1), day];
    if (!force && now() - savedAt < SAVE_EVERY_MS) return;
    savedAt = now();
    try {
      deps.store.save(days);
    } catch (err) {
      // A meter that cannot write must not stop her: the day is still held in memory.
      log(`fatigue: could not save: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  /** The worse of the day's spend and the Mac's strain now. */
  const tiredness = (): Tiredness => {
      const rank: Tiredness[] = ['rested', 'sleepy', 'asleep'];
      const fromDay = budgetTiredness(current());
      const fromMac = last !== null && now() - lastAt <= 3 * 60_000 ? strainTiredness(last) : 'rested';
      return rank[Math.max(rank.indexOf(fromDay), rank.indexOf(fromMac))]!;
    };

  return {
    spent(stats) {
      const cost = usageOf(stats);
      usage('req', `think=${Math.round(cost.thinkingMs)}ms load=${Math.round(cost.loadMs)}ms in=${stats.promptEvalCount ?? '?'} out=${stats.evalCount ?? '?'}`);
      put(addUsage(current(), cost, last?.onBattery === true), false);
    },
    minute(report) {
      const before = last;
      last = report;
      lastAt = now();
      if (before?.memory !== report.memory && report.memory !== null) log(`fatigue: memory pressure ${report.memory}`);
      if (before?.thermal !== report.thermal && report.thermal !== null) log(`fatigue: thermal state ${report.thermal}`);
      if (before?.lowPower !== report.lowPower && report.lowPower !== null) log(`fatigue: Low Power Mode ${report.lowPower ? 'on' : 'off'}`);
      const v = (x: unknown): string => (x === null ? '?' : String(x));
      usage('min', `mem=${v(report.memory)} heat=${v(report.thermal)} power=${report.onBattery === null ? '?' : report.onBattery ? 'battery' : 'ac'} charge=${v(report.battery)} lpm=${report.lowPower === null ? '?' : report.lowPower ? 1 : 0} screen=${report.onScreen ? 1 : 0} appMb=${v(report.appMb)} modelMb=${v(report.modelMb)} cpu=${v(report.cpu)} herCpu=${v(report.herCpu)} gpu=${v(report.gpu)} memFree=${v(report.memFree)}`);
      put(addMinute(current(), report), true);
      return hardStop(report);
    },
    stopped() {
      usage('stop', 'hard stop: she sleeps, her model unloaded');
      const day = current();
      put({ ...day, hardStops: day.hardStops + 1 }, true);
    },
    today: current,
    tiredness,
    room() {
      const rested = tiredness() === 'rested';
      return { rested, plugged: last === null || last.onBattery === null ? null : !last.onBattery };
    },
    view() {
      current();
      return { now: describeStrain(last), days: [...days].reverse().slice(0, 7).map(describeDay) };
    },
  };
}
