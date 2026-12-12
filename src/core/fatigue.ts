/**
 * The fatigue meter (`shared/fatigue.ts`): counts what she spends each day and keeps what the
 * desktop reads of the Mac's strain. It changes nothing she says; the one thing it decides is
 * the hard stop, which the runtime carries out (`runtime.ts`, `rest`).
 *
 * Plain Node: no Electron.
 */

import type { StreamStats } from '../agent/client.js';
import {
  addMinute, addUsage, dayEndMinute, dayOf, describeDay, describeStrain, emptyDay, hardStop, usageOf,
  type FatigueDay, type StrainReport,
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
}

export interface FatigueDeps {
  store: FatigueStore;
  settings: () => Pick<Settings, 'quietHoursStart' | 'quietHoursEnd'>;
  now?: () => number;
  log?: (line: string) => void;
}

export function createFatigueMeter(deps: FatigueDeps): FatigueMeter {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => {});
  let days = deps.store.load();
  let last: StrainReport | null = null;
  let savedAt = 0;

  /** Today's entry, starting a new one (and saying how the last went) when the day has turned. */
  const current = (): FatigueDay => {
    const key = dayOf(now(), dayEndMinute(deps.settings()));
    const newest = days.at(-1);
    if (newest?.day === key) return newest;
    if (newest !== undefined) log(`fatigue: day ended ${describeDay(newest)}`);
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

  return {
    spent(stats) {
      put(addUsage(current(), usageOf(stats), last?.onBattery === true), false);
    },
    minute(report) {
      const before = last;
      last = report;
      if (before?.memory !== report.memory && report.memory !== null) log(`fatigue: memory pressure ${report.memory}`);
      if (before?.thermal !== report.thermal && report.thermal !== null) log(`fatigue: thermal state ${report.thermal}`);
      if (before?.lowPower !== report.lowPower && report.lowPower !== null) log(`fatigue: Low Power Mode ${report.lowPower ? 'on' : 'off'}`);
      put(addMinute(current(), report), true);
      return hardStop(report);
    },
    stopped() {
      const day = current();
      put({ ...day, hardStops: day.hardStops + 1 }, true);
    },
    today: current,
    view() {
      current();
      return { now: describeStrain(last), days: [...days].reverse().slice(0, 7).map(describeDay) };
    },
  };
}
