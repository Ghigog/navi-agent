/**
 * What the Mac says about strain, read once a minute and sent to core (`shared/fatigue.ts`):
 * macOS's memory pressure level, the thermal state, battery and charging, Low Power Mode, whether
 * her body was on screen, and how much memory her app and her model hold. None of it needs admin
 * rights. Battery and Low Power Mode come from `pmset`, so the Swift helper is not involved.
 *
 * Once an hour it also writes today's line from core to desktop.log, and logs it if her app or
 * her loaded model has grown by more than half since it was first measured (a leak). Nothing
 * acts on that yet.
 *
 * No Electron here: the window, power monitor and commands are passed in, so this is testable.
 */

import type { MemoryPressure, StrainReport, Thermal } from '../shared/fatigue.js';

export const STRAIN_EVERY_MS = 60_000;
export const HOURLY_MS = 60 * 60_000;
/** Grown by more than this since first measured: logged as a possible leak. */
export const LEAK_GROWTH = 1.5;
/** Ollama holding more than this has a model loaded; less is its server alone. */
const LOADED_MB = 500;

/** `sysctl -n kern.memorystatus_vm_pressure_level`: 1 normal, 2 warning, 4 critical. */
export function parsePressure(out: string): MemoryPressure | null {
  switch (out.trim()) {
    case '1': return 'normal';
    case '2': return 'warning';
    case '4': return 'critical';
    default: return null;
  }
}

/** `pmset -g batt`: the charge, and whether it is drawing from the battery. Null battery with none. */
export function parseBattery(out: string): { onBattery: boolean | null; battery: number | null } {
  const source = /drawing from '([^']+)'/.exec(out)?.[1];
  const percent = /InternalBattery[^\n]*?\t(\d{1,3})%/.exec(out)?.[1] ?? /(\d{1,3})%/.exec(out)?.[1];
  return {
    onBattery: source === undefined ? null : source === 'Battery Power',
    battery: percent === undefined ? null : Math.min(100, Number(percent)),
  };
}

/** `pmset -g`: the `lowpowermode` line, or null on a Mac that has none. */
export function parseLowPower(out: string): boolean | null {
  const m = /^\s*lowpowermode\s+(\d)/m.exec(out);
  return m === null ? null : m[1] === '1';
}

/** `ps -axo rss=,command=`: MB held by Ollama's processes (its server and the runner with her model). */
export function parseOllamaMb(out: string): number {
  let kb = 0;
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\S+)/.exec(line);
    if (m && /(^|\/)ollama$/i.test(m[2]!)) kb += Number(m[1]);
  }
  return Math.round(kb / 1024);
}

const THERMAL: readonly string[] = ['unknown', 'nominal', 'fair', 'serious', 'critical'];

export interface StrainDeps {
  /** Runs a command and resolves with its stdout; rejects when it fails. */
  run(command: string, args: string[]): Promise<string>;
  /** Electron's `powerMonitor.getCurrentThermalState()`. */
  thermal(): string;
  /** Electron's `powerMonitor.isOnBatteryPower()`, used when `pmset` says nothing. */
  onBatteryPower(): boolean;
  /** Her body is shown and the screen is not locked. */
  onScreen(): boolean;
  /** MB the app's own processes hold (`app.getAppMetrics()`). */
  appMb(): number;
  send(report: StrainReport): Promise<void>;
  /** Today's line from core (`fatigue:view`), or null when core has none. */
  today(): Promise<string | null>;
  log(line: string): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface Strain {
  start(): void;
  stop(): void;
  /** One reading, now. */
  read(): Promise<StrainReport>;
}

export function createStrain(deps: StrainDeps): Strain {
  const quiet = (command: string, args: string[]): Promise<string> => deps.run(command, args).catch(() => '');
  let timers: unknown[] = [];
  let firstApp = 0;
  let firstModel = 0;
  let last: StrainReport | null = null;

  async function read(): Promise<StrainReport> {
    const [pressure, batt, pm, ps] = await Promise.all([
      quiet('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level']),
      quiet('/usr/bin/pmset', ['-g', 'batt']),
      quiet('/usr/bin/pmset', ['-g']),
      quiet('/bin/ps', ['-axo', 'rss=,command=']),
    ]);
    const battery = parseBattery(batt);
    const thermal = deps.thermal();
    let appMb: number | null = null;
    try { appMb = Math.round(deps.appMb()); } catch { /* left unknown */ }
    return {
      memory: parsePressure(pressure),
      thermal: THERMAL.includes(thermal) ? (thermal as Thermal) : null,
      onBattery: battery.onBattery ?? deps.onBatteryPower(),
      battery: battery.battery,
      lowPower: parseLowPower(pm),
      onScreen: deps.onScreen(),
      appMb,
      modelMb: ps === '' ? null : parseOllamaMb(ps),
    };
  }

  async function minute(): Promise<void> {
    const report = await read();
    last = report;
    if (firstApp === 0 && report.appMb !== null && report.appMb > 0) firstApp = report.appMb;
    if (firstModel === 0 && report.modelMb !== null && report.modelMb > LOADED_MB) firstModel = report.modelMb;
    await deps.send(report).catch(() => undefined);
  }

  async function hourly(): Promise<void> {
    const line = await deps.today().catch(() => null);
    if (line !== null) deps.log(`fatigue: today ${line}`);
    if (last === null) return;
    const { appMb, modelMb } = last;
    if (appMb !== null && firstApp > 0) {
      if (appMb > firstApp * LEAK_GROWTH) deps.log(`fatigue: her app holds ${appMb} MB, up from ${firstApp} MB when first measured`);
    }
    // Her model is a step, on when loaded and off when not: only a loaded one is compared.
    if (modelMb !== null && modelMb > LOADED_MB && firstModel > 0) {
      if (modelMb > firstModel * LEAK_GROWTH) deps.log(`fatigue: her model holds ${modelMb} MB, up from ${firstModel} MB when first measured`);
    }
  }

  return {
    start() {
      if (timers.length > 0) return;
      void minute();
      timers = [
        deps.setInterval(() => void minute(), STRAIN_EVERY_MS),
        deps.setInterval(() => void hourly(), HOURLY_MS),
      ];
    },
    stop() {
      for (const t of timers) deps.clearInterval(t);
      timers = [];
    },
    read,
  };
}
