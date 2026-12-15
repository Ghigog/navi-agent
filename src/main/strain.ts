/**
 * What the Mac says about strain, read once a minute and sent to core (`shared/fatigue.ts`):
 * macOS's memory pressure level, the thermal state, battery and charging, Low Power Mode, whether
 * her body was on screen, and how much memory her app and her model hold. Also how busy the Mac is
 * and how much of that is her: CPU for the whole Mac and for her own processes (this app, her
 * core, Ollama), the GPU's utilisation, and the share of memory free. None of it needs admin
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

/** One row of `ps -axo pid=,ppid=,time=,rss=,command=`. */
export interface Proc {
  pid: number;
  ppid: number;
  /** CPU time used since it started, in milliseconds. */
  cpuMs: number;
  rssKb: number;
  command: string;
}

/** `ps`'s cumulative CPU time: `[[days-]hours:]minutes:seconds[.hundredths]`. Null when unreadable. */
export function parseCpuTime(s: string): number | null {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(s.trim());
  if (!m) return null;
  const [, d, h, min, sec] = m;
  return (((Number(d ?? 0) * 24 + Number(h ?? 0)) * 60 + Number(min)) * 60 + Number(sec)) * 1000;
}

/** `ps -axo pid=,ppid=,time=,rss=,command=`, one row per process it could read. */
export function parsePs(out: string): Proc[] {
  const rows: Proc[] = [];
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.+)$/.exec(line);
    const cpuMs = m ? parseCpuTime(m[3]!) : null;
    if (m && cpuMs !== null) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), cpuMs, rssKb: Number(m[4]), command: m[5]! });
  }
  return rows;
}

const isOllama = (p: Proc): boolean => /(^|\/)ollama$/i.test(p.command.split(/\s+/)[0]!);

/** MB held by Ollama's processes (its server and the runner with her model), as `ps` sees them. */
export function parseOllamaMb(rows: Proc[]): number {
  return Math.round(rows.filter(isOllama).reduce((kb, p) => kb + p.rssKb, 0) / 1024);
}

/** Her processes: this app and everything under it (her core, its players), and Ollama's. */
export function herPids(rows: Proc[], self: number): Set<number> {
  const hers = new Set<number>([self]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of rows) if (!hers.has(p.pid) && hers.has(p.ppid)) { hers.add(p.pid); grew = true; }
  }
  for (const p of rows) if (isOllama(p)) hers.add(p.pid);
  return hers;
}

/** `ioreg -r -d 1 -c IOAccelerator`: the GPU's utilisation now, 0 to 100, or null. */
export function parseGpu(out: string): number | null {
  const m = /"Device Utilization %"\s*=\s*(\d+)/.exec(out);
  return m ? Math.min(100, Number(m[1])) : null;
}

/** `sysctl -n kern.memorystatus_level`: the share of memory free, 0 to 100, or null. */
export function parseMemFree(out: string): number | null {
  const t = out.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n <= 100 ? n : null;
}

/** Every core's busy and total time, summed, in milliseconds (`os.cpus()`). */
export interface CpuTimes { busy: number; total: number }

export function cpuTimesOf(cpus: Array<{ times: { user: number; nice: number; sys: number; idle: number; irq: number } }>): CpuTimes {
  let busy = 0;
  let total = 0;
  for (const { times: t } of cpus) {
    busy += t.user + t.nice + t.sys + t.irq;
    total += t.user + t.nice + t.sys + t.irq + t.idle;
  }
  return { busy, total };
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
  /** This app's main process id. */
  pid: number;
  /** The Mac's memory, in MB (`os.totalmem()`). */
  totalMb: number;
  /** All cores' busy and total time so far (`cpuTimesOf(os.cpus())`). */
  cpuTimes(): CpuTimes;
  /** MB her loaded models take, from Ollama itself (`/api/ps`), or null when it cannot say. */
  loadedModelMb(): Promise<number | null>;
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
  // The previous reading's CPU counters, so each reading covers the time since it.
  let before: { cpu: CpuTimes; procs: Map<number, number> } | null = null;

  /** The Mac's busy share and hers since the previous reading, in percent of all cores. */
  function cpuShares(rows: Proc[]): { cpu: number | null; herCpu: number | null } {
    let cpu: CpuTimes | null = null;
    try { cpu = deps.cpuTimes(); } catch { /* left unknown */ }
    const hers = herPids(rows, deps.pid);
    const procs = new Map(rows.filter((p) => hers.has(p.pid)).map((p) => [p.pid, p.cpuMs]));
    const prev = before;
    before = cpu === null ? null : { cpu, procs };
    if (cpu === null || prev === null) return { cpu: null, herCpu: null };
    const total = cpu.total - prev.cpu.total;
    if (total <= 0) return { cpu: null, herCpu: null };
    // A process new since the last reading counts all it has used; one that ended is not seen.
    let herMs = 0;
    for (const [pid, ms] of procs) herMs += Math.max(0, ms - (prev.procs.get(pid) ?? 0));
    const pct = (x: number): number => Math.round(Math.min(100, Math.max(0, (x / total) * 100)));
    return { cpu: pct(cpu.busy - prev.cpu.busy), herCpu: rows.length === 0 ? null : pct(herMs) };
  }

  async function read(): Promise<StrainReport> {
    const [pressure, batt, pm, ps, gpu, free, loaded] = await Promise.all([
      quiet('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level']),
      quiet('/usr/bin/pmset', ['-g', 'batt']),
      quiet('/usr/bin/pmset', ['-g']),
      quiet('/bin/ps', ['-axo', 'pid=,ppid=,time=,rss=,command=']),
      quiet('/usr/sbin/ioreg', ['-r', '-d', '1', '-c', 'IOAccelerator']),
      quiet('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level']),
      deps.loadedModelMb().catch(() => null),
    ]);
    const rows = parsePs(ps);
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
      // Ollama's own count of her model: `ps` misses the weights it maps into the GPU's memory.
      modelMb: loaded ?? (ps === '' ? null : parseOllamaMb(rows)),
      ...cpuShares(rows),
      totalMb: Math.round(deps.totalMb),
      gpu: parseGpu(gpu),
      memFree: parseMemFree(free),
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
