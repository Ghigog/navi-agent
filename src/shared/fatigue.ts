/**
 * Fatigue's first piece (design doc "Navi's fatigue and play", 12 Dec 2026): a meter of what she
 * uses each day, and one hard stop. Nothing here changes what she says.
 *
 * Two sources. The daily budget is what she spends: seconds her model spent reading and writing
 * (Ollama's own timings, so it is fair to fast and slow Macs) and minutes her body was on screen.
 * Live strain is what the Mac says now: memory pressure, heat, battery and Low Power Mode, read by
 * the desktop once a minute. Only the hard stop acts: critical memory pressure or critical heat
 * unloads her model and she sleeps until the Mac recovers. Every other level is recorded only.
 *
 * Pure: no Electron, no Node, no clock.
 */

import type { Settings } from './settings.js';

/** What one request to her model cost, from Ollama's timings, in milliseconds. */
export interface ModelUsage {
  /** Reading the prompt plus writing the reply. */
  thinkingMs: number;
  /** Loading the model first, when it had to. Counted apart. */
  loadMs: number;
}

export type MemoryPressure = 'normal' | 'warning' | 'critical';
/** Electron's `powerMonitor.getCurrentThermalState()`. */
export type Thermal = 'unknown' | 'nominal' | 'fair' | 'serious' | 'critical';

/** What the desktop reads from macOS each minute. A field it could not read is null. */
export interface StrainReport {
  memory: MemoryPressure | null;
  thermal: Thermal | null;
  onBattery: boolean | null;
  /** 0 to 100, or null with no battery. */
  battery: number | null;
  lowPower: boolean | null;
  /** Her body was drawn during the minute just gone. */
  onScreen: boolean;
  /** Resident memory, in MB: the app's processes, and Ollama's (her model, when loaded). */
  appMb: number | null;
  modelMb: number | null;
  /**
   * How much room the Mac leaves her, recorded only (nothing acts on it yet). In percent of all
   * cores since the previous reading: the whole Mac busy, and her share of that (this app, her
   * core, Ollama). Null on the first reading. The GPU's utilisation at the reading, and the share
   * of memory free (`kern.memorystatus_level`).
   */
  cpu: number | null;
  herCpu: number | null;
  gpu: number | null;
  memFree: number | null;
}

export type Tiredness = 'rested' | 'sleepy' | 'asleep';

/** One day of the meter. A day ends when quiet hours end, or at 5 am with none. */
export interface FatigueDay {
  /** The local date the day began on, YYYY-MM-DD. */
  day: string;
  requests: number;
  thinkingMs: number;
  loadMs: number;
  loads: number;
  screenMinutes: number;
  /** Weighed spend, in milliseconds of thinking: battery counts more, body time is converted. */
  energyMs: number;
  /** Minutes of each strain reading, so a week shows how often the Mac was strained. */
  minutes: {
    memoryWarning: number;
    memoryCritical: number;
    hot: number;
    critical: number;
    onBattery: number;
    lowPower: number;
  };
  /** Highest resident memory seen, in MB. */
  peakAppMb: number;
  peakModelMb: number;
  /** Times the hard stop put her to sleep. */
  hardStops: number;
}

// --- First guesses (design doc), recorded against, not acted on yet --------------------------

/** 45 minutes of thinking, body time included. */
export const BUDGET_MS = 45 * 60_000;
/** Sleepy from this share of the budget. */
export const SLEEPY_AT = 0.7;
/** One hour on screen costs as much as one minute of thinking. */
export const SCREEN_MINUTE_MS = 1000;
/** On battery everything she spends counts this much more. */
export const BATTERY_WEIGHT = 1.5;
/** With no quiet hours, a day ends at 5 am. */
export const DEFAULT_DAY_END_MINUTE = 5 * 60;
/** The hard stop holds at least this long, so a Mac at the edge does not wake and drop her each minute. */
export const HARD_STOP_HOLD_MS = 2 * 60_000;

export const emptyDay = (day: string): FatigueDay => ({
  day,
  requests: 0,
  thinkingMs: 0,
  loadMs: 0,
  loads: 0,
  screenMinutes: 0,
  energyMs: 0,
  minutes: { memoryWarning: 0, memoryCritical: 0, hot: 0, critical: 0, onBattery: 0, lowPower: 0 },
  peakAppMb: 0,
  peakModelMb: 0,
  hardStops: 0,
});

/** The minute of the day a day ends: when quiet hours end, else 5 am. */
export function dayEndMinute(settings: Pick<Settings, 'quietHoursStart' | 'quietHoursEnd'>): number {
  return settings.quietHoursStart === settings.quietHoursEnd ? DEFAULT_DAY_END_MINUTE : settings.quietHoursEnd;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** Which day `at` belongs to, in local time: before the day's end it is still yesterday. */
export function dayOf(at: number, endMinute: number): string {
  const d = new Date(at - endMinute * 60_000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** Ollama's nanosecond timings as one request's cost. Missing fields count as nothing. */
export function usageOf(stats: { promptEvalDuration?: number; evalDuration?: number; loadDuration?: number }): ModelUsage {
  return {
    thinkingMs: (num(stats.promptEvalDuration) + num(stats.evalDuration)) / 1e6,
    loadMs: num(stats.loadDuration) / 1e6,
  };
}

/** A model load shorter than this was the model already in memory answering, not a load. */
const LOAD_COUNTS_MS = 500;

export function addUsage(day: FatigueDay, usage: ModelUsage, onBattery: boolean): FatigueDay {
  const weight = onBattery ? BATTERY_WEIGHT : 1;
  const loaded = usage.loadMs >= LOAD_COUNTS_MS;
  return {
    ...day,
    requests: day.requests + 1,
    thinkingMs: day.thinkingMs + usage.thinkingMs,
    loadMs: day.loadMs + (loaded ? usage.loadMs : 0),
    loads: day.loads + (loaded ? 1 : 0),
    energyMs: day.energyMs + usage.thinkingMs * weight,
  };
}

/** One minute of the desktop's readings. */
export function addMinute(day: FatigueDay, r: StrainReport): FatigueDay {
  const m = day.minutes;
  const battery = r.onBattery === true;
  return {
    ...day,
    screenMinutes: day.screenMinutes + (r.onScreen ? 1 : 0),
    energyMs: day.energyMs + (r.onScreen ? SCREEN_MINUTE_MS * (battery ? BATTERY_WEIGHT : 1) : 0),
    minutes: {
      memoryWarning: m.memoryWarning + (r.memory === 'warning' ? 1 : 0),
      memoryCritical: m.memoryCritical + (r.memory === 'critical' ? 1 : 0),
      hot: m.hot + (r.thermal === 'serious' ? 1 : 0),
      critical: m.critical + (r.thermal === 'critical' ? 1 : 0),
      onBattery: m.onBattery + (battery ? 1 : 0),
      lowPower: m.lowPower + (r.lowPower === true ? 1 : 0),
    },
    peakAppMb: Math.max(day.peakAppMb, r.appMb ?? 0),
    peakModelMb: Math.max(day.peakModelMb, r.modelMb ?? 0),
  };
}

/** What the day's spend would make her, by the first-guess budget. Not acted on yet. */
export function budgetTiredness(day: FatigueDay): Tiredness {
  const share = day.energyMs / BUDGET_MS;
  return share >= 1 ? 'asleep' : share >= SLEEPY_AT ? 'sleepy' : 'rested';
}

/** What the Mac says now, by the design doc's table. Only `asleep` is acted on (the hard stop). */
export function strainTiredness(r: StrainReport): Tiredness {
  const lowBattery = (below: number): boolean => r.onBattery === true && r.battery !== null && r.battery < below;
  if (r.memory === 'critical' || r.thermal === 'critical' || lowBattery(10)) return 'asleep';
  if (r.memory === 'warning' || r.thermal === 'serious' || lowBattery(20) || r.lowPower === true) return 'sleepy';
  return 'rested';
}

/**
 * The hard stop: which sleep, if any, the Mac's state calls for right now. Only critical memory
 * pressure and critical heat: a low battery is recorded but does not unload her yet.
 */
export function hardStop(r: StrainReport): 'short_of_memory' | 'too_hot' | null {
  if (r.memory === 'critical') return 'short_of_memory';
  if (r.thermal === 'critical') return 'too_hot';
  return null;
}

const MEMORY: readonly string[] = ['normal', 'warning', 'critical'];
const THERMAL: readonly string[] = ['unknown', 'nominal', 'fair', 'serious', 'critical'];

/** The desktop's report, read defensively: anything of another shape is null. Null for no report. */
export function parseStrain(v: unknown): StrainReport | null {
  if (v === null || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const bool = (x: unknown): boolean | null => (typeof x === 'boolean' ? x : null);
  const mb = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
  const pct = (x: unknown): number | null => (typeof x === 'number' && x >= 0 && x <= 100 ? x : null);
  return {
    memory: MEMORY.includes(o['memory'] as string) ? (o['memory'] as MemoryPressure) : null,
    thermal: THERMAL.includes(o['thermal'] as string) ? (o['thermal'] as Thermal) : null,
    onBattery: bool(o['onBattery']),
    battery: typeof o['battery'] === 'number' && o['battery'] >= 0 && o['battery'] <= 100 ? o['battery'] : null,
    lowPower: bool(o['lowPower']),
    onScreen: o['onScreen'] === true,
    appMb: mb(o['appMb']),
    modelMb: mb(o['modelMb']),
    cpu: pct(o['cpu']),
    herCpu: pct(o['herCpu']),
    gpu: pct(o['gpu']),
    memFree: pct(o['memFree']),
  };
}

/** A day read back from disk, or null when it is not one. Missing counters are zero. */
export function parseDay(v: unknown): FatigueDay | null {
  if (v === null || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o['day'] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o['day'])) return null;
  const base = emptyDay(o['day']);
  const m = (o['minutes'] ?? {}) as Record<string, unknown>;
  return {
    day: base.day,
    requests: num(o['requests']),
    thinkingMs: num(o['thinkingMs']),
    loadMs: num(o['loadMs']),
    loads: num(o['loads']),
    screenMinutes: num(o['screenMinutes']),
    energyMs: num(o['energyMs']),
    minutes: {
      memoryWarning: num(m['memoryWarning']),
      memoryCritical: num(m['memoryCritical']),
      hot: num(m['hot']),
      critical: num(m['critical']),
      onBattery: num(m['onBattery']),
      lowPower: num(m['lowPower']),
    },
    peakAppMb: num(o['peakAppMb']),
    peakModelMb: num(o['peakModelMb']),
    hardStops: num(o['hardStops']),
  };
}

/** Her model counts as on this Mac when it is Ollama at a loopback address. */
export function modelIsLocal(settings: Pick<Settings, 'provider' | 'ollamaBaseUrl'>): boolean {
  if (settings.provider !== 'ollama') return false;
  try {
    return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(settings.ollamaBaseUrl).hostname.toLowerCase());
  } catch {
    return false;
  }
}

const minutes = (ms: number): string => `${(ms / 60_000).toFixed(1)} min`;
const hours = (min: number): string => (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`);
const gb = (mb: number): string => `${(mb / 1024).toFixed(1)} GB`;

/** The day in one line, for desktop.log, navi.log and Diagnostics. */
export function describeDay(d: FatigueDay): string {
  const share = Math.round((d.energyMs / BUDGET_MS) * 100);
  const parts = [
    `${d.day}: thinking ${minutes(d.thinkingMs)} over ${d.requests} requests`,
    `${d.loads} model loads (${(d.loadMs / 1000).toFixed(0)} s)`,
    `on screen ${hours(d.screenMinutes)}`,
    `${share}% of a first-guess budget (${budgetTiredness(d)})`,
  ];
  const strained = [
    d.minutes.memoryWarning > 0 ? `memory warning ${hours(d.minutes.memoryWarning)}` : '',
    d.minutes.memoryCritical > 0 ? `memory critical ${hours(d.minutes.memoryCritical)}` : '',
    d.minutes.hot > 0 ? `hot ${hours(d.minutes.hot)}` : '',
    d.minutes.critical > 0 ? `critical heat ${hours(d.minutes.critical)}` : '',
    d.minutes.onBattery > 0 ? `on battery ${hours(d.minutes.onBattery)}` : '',
    d.minutes.lowPower > 0 ? `Low Power Mode ${hours(d.minutes.lowPower)}` : '',
    d.hardStops > 0 ? `${d.hardStops} hard stop${d.hardStops === 1 ? '' : 's'}` : '',
  ].filter((s) => s !== '');
  parts.push(strained.length > 0 ? strained.join(', ') : 'no strain');
  if (d.peakModelMb > 0 || d.peakAppMb > 0) parts.push(`peak RAM app ${gb(d.peakAppMb)}, model ${gb(d.peakModelMb)}`);
  return parts.join('; ');
}

/** The Mac now, in a few words, for Diagnostics. */
export function describeStrain(r: StrainReport | null): string {
  if (r === null) return 'No reading from the Mac yet.';
  const bits = [
    `memory ${r.memory ?? 'unknown'}`,
    `heat ${r.thermal ?? 'unknown'}`,
    r.onBattery === null ? '' : r.onBattery ? `on battery${r.battery !== null ? ` ${r.battery}%` : ''}` : 'plugged in',
    r.lowPower === true ? 'Low Power Mode on' : '',
    r.cpu === null ? '' : `CPU ${r.cpu}%${r.herCpu === null ? '' : ` (hers ${r.herCpu}%)`}`,
    r.gpu === null ? '' : `GPU ${r.gpu}%`,
    r.memFree === null ? '' : `memory free ${r.memFree}%`,
  ].filter((s) => s !== '');
  return `Now: ${bits.join(', ')} (${strainTiredness(r)}).`;
}
