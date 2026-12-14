/**
 * Fatigue's first piece: the meter (what she spends each day, what the Mac says) and the hard
 * stop's rule. Pure parts, the store, the meter, the Mac's readings, and Ollama's timings.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addMinute, addUsage, BATTERY_WEIGHT, budgetTiredness, BUDGET_MS, dayEndMinute, dayOf, describeDay, emptyDay, hardStop,
  modelIsLocal, parseDay, parseStrain, SCREEN_MINUTE_MS, strainTiredness, usageOf, type StrainReport,
} from '../src/shared/fatigue.js';
import { createFatigueStore } from '../src/core/stores/fatigue-store.js';
import { createFatigueMeter } from '../src/core/fatigue.js';
import {
  cpuTimesOf, createStrain, herPids, parseBattery, parseCpuTime, parseGpu, parseLowPower, parseMemFree, parseOllamaMb, parsePressure, parsePs,
  STRAIN_EVERY_MS, HOURLY_MS,
} from '../src/main/strain.js';
import { ollamaProvider } from '../src/agent/providers/ollama.js';
import type { StreamStats } from '../src/agent/client.js';
import { DEFAULTS } from '../src/shared/settings.js';

const calm: StrainReport = {
  memory: 'normal', thermal: 'nominal', onBattery: false, battery: 80, lowPower: false, onScreen: true, appMb: 700, modelMb: 5000,
  cpu: null, herCpu: null, gpu: null, memFree: null,
};

/** A local time on 12 Dec 2026. */
const at = (hour: number, minute = 0): number => new Date(2026, 11, 12, hour, minute).getTime();

describe('the day', () => {
  it('ends at 5 am with no quiet hours, and when quiet hours end otherwise', () => {
    expect(dayEndMinute({ quietHoursStart: 0, quietHoursEnd: 0 })).toBe(300);
    expect(dayEndMinute({ quietHoursStart: 23 * 60, quietHoursEnd: 7 * 60 })).toBe(420);
  });

  it('belongs to yesterday before it ends', () => {
    expect(dayOf(at(4, 59), 300)).toBe('2026-12-11');
    expect(dayOf(at(5, 0), 300)).toBe('2026-12-12');
    expect(dayOf(at(23, 30), 300)).toBe('2026-12-12');
  });
});

describe('spending', () => {
  it('counts reading and writing as thinking, and a load apart', () => {
    expect(usageOf({ promptEvalDuration: 2e9, evalDuration: 3e9, loadDuration: 4e9 })).toEqual({ thinkingMs: 5000, loadMs: 4000 });
    expect(usageOf({})).toEqual({ thinkingMs: 0, loadMs: 0 });
  });

  it('counts a load only when the model really loaded', () => {
    let day = addUsage(emptyDay('2026-12-12'), { thinkingMs: 1000, loadMs: 40 }, false);
    day = addUsage(day, { thinkingMs: 1000, loadMs: 4000 }, false);
    expect(day).toMatchObject({ requests: 2, thinkingMs: 2000, loads: 1, loadMs: 4000, energyMs: 2000 });
  });

  it('weighs battery more, and an hour on screen as a minute of thinking', () => {
    const day = addUsage(emptyDay('d'), { thinkingMs: 1000, loadMs: 0 }, true);
    expect(day.energyMs).toBe(1000 * BATTERY_WEIGHT);
    let screen = emptyDay('2026-12-12');
    for (let i = 0; i < 60; i++) screen = addMinute(screen, calm);
    expect(screen.screenMinutes).toBe(60);
    expect(screen.energyMs).toBe(60 * SCREEN_MINUTE_MS);
  });

  it('is sleepy at 70% of the budget and asleep at all of it, by the first guesses', () => {
    expect(budgetTiredness({ ...emptyDay('d'), energyMs: BUDGET_MS * 0.69 })).toBe('rested');
    expect(budgetTiredness({ ...emptyDay('d'), energyMs: BUDGET_MS * 0.7 })).toBe('sleepy');
    expect(budgetTiredness({ ...emptyDay('d'), energyMs: BUDGET_MS })).toBe('asleep');
  });
});

describe('strain', () => {
  it('follows the design table', () => {
    expect(strainTiredness(calm)).toBe('rested');
    expect(strainTiredness({ ...calm, memory: 'warning' })).toBe('sleepy');
    expect(strainTiredness({ ...calm, thermal: 'serious' })).toBe('sleepy');
    expect(strainTiredness({ ...calm, lowPower: true })).toBe('sleepy');
    expect(strainTiredness({ ...calm, onBattery: true, battery: 15 })).toBe('sleepy');
    expect(strainTiredness({ ...calm, onBattery: true, battery: 5 })).toBe('asleep');
    expect(strainTiredness({ ...calm, onBattery: false, battery: 5 })).toBe('rested');
    expect(strainTiredness({ ...calm, memory: 'critical' })).toBe('asleep');
  });

  it('stops hard only for critical memory pressure or critical heat', () => {
    expect(hardStop(calm)).toBeNull();
    expect(hardStop({ ...calm, onBattery: true, battery: 5 })).toBeNull();
    expect(hardStop({ ...calm, memory: 'critical' })).toBe('short_of_memory');
    expect(hardStop({ ...calm, thermal: 'critical' })).toBe('too_hot');
  });

  it('counts minutes of each strain', () => {
    let day = emptyDay('d');
    day = addMinute(day, { ...calm, memory: 'warning', onBattery: true, lowPower: true, onScreen: false, modelMb: 5200 });
    day = addMinute(day, { ...calm, thermal: 'critical' });
    expect(day.minutes).toEqual({ memoryWarning: 1, memoryCritical: 0, hot: 0, critical: 1, onBattery: 1, lowPower: 1 });
    expect(day.screenMinutes).toBe(1);
    expect(day.peakModelMb).toBe(5200);
  });

  it('reads a report defensively', () => {
    expect(parseStrain(null)).toBeNull();
    expect(parseStrain({ memory: 'awful', thermal: 3, battery: 140, onScreen: 'yes', appMb: -1, cpu: 140, gpu: '5' })).toEqual({
      memory: null, thermal: null, onBattery: null, battery: null, lowPower: null, onScreen: false, appMb: null, modelMb: null,
      cpu: null, herCpu: null, gpu: null, memFree: null,
    });
    expect(parseStrain({ ...calm, cpu: 60, herCpu: 12, gpu: 40, memFree: 30 })).toMatchObject({ cpu: 60, herCpu: 12, gpu: 40, memFree: 30 });
    expect(parseStrain(calm)).toEqual(calm);
  });

  it('applies only to Ollama on this Mac', () => {
    expect(modelIsLocal(DEFAULTS)).toBe(true);
    expect(modelIsLocal({ ...DEFAULTS, ollamaBaseUrl: 'http://127.0.0.1:11434' })).toBe(true);
    expect(modelIsLocal({ ...DEFAULTS, ollamaBaseUrl: 'http://nuc.tail:11434' })).toBe(false);
    expect(modelIsLocal({ ...DEFAULTS, provider: 'anthropic' })).toBe(false);
  });

  it('says the day in one line', () => {
    let day = addUsage(emptyDay('2026-12-12'), { thinkingMs: 90_000, loadMs: 4000 }, false);
    day = addMinute(day, { ...calm, memory: 'warning' });
    const line = describeDay(day);
    expect(line).toMatch(/^2026-12-12: thinking 1\.5 min over 1 requests; 1 model loads \(4 s\); on screen 1 min; \d+% of a first-guess budget \(rested\); memory warning 1 min; peak RAM app 0\.7 GB, model 4\.9 GB$/);
  });
});

describe('the store and the meter', () => {
  let dir = '';
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'navi-fatigue-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it('keeps days across a restart, and skips what is not one', () => {
    writeFileSync(join(dir, 'fatigue.json'), JSON.stringify({ days: [{ day: 'nope' }, { day: '2026-12-11', requests: 3 }] }));
    expect(createFatigueStore(dir).load()).toEqual([{ ...emptyDay('2026-12-11'), requests: 3 }]);
    expect(parseDay({ day: '2026-12-11', minutes: { hot: 2 } })?.minutes.hot).toBe(2);
  });

  it('counts each request, starts a new day when quiet hours end, and logs the old one', () => {
    let now = at(22);
    const lines: string[] = [];
    const store = createFatigueStore(dir);
    const meter = createFatigueMeter({ store, settings: () => ({ quietHoursStart: 23 * 60, quietHoursEnd: 7 * 60 }), now: () => now, log: (l) => lines.push(l) });
    const stats: StreamStats = { promptEvalDuration: 1e9, evalDuration: 2e9 };
    meter.spent(stats);
    meter.spent(stats);
    expect(meter.today()).toMatchObject({ day: '2026-12-12', requests: 2, thinkingMs: 6000 });
    now = at(6, 59) + 24 * 3600_000;
    meter.spent(stats);
    expect(meter.today().day).toBe('2026-12-12');
    now = at(7) + 24 * 3600_000;
    expect(meter.minute(calm)).toBeNull();
    expect(meter.today()).toMatchObject({ day: '2026-12-13', requests: 0, screenMinutes: 1 });
    expect(lines).toContainEqual(expect.stringMatching(/^fatigue: day ended 2026-12-12: thinking 0.1 min over 3 requests/));
    // A minute is written at once: a restart keeps both days.
    expect(store.load().map((d) => d.day)).toEqual(['2026-12-12', '2026-12-13']);
    expect(meter.view().days.map((d) => d.slice(0, 10))).toEqual(['2026-12-13', '2026-12-12']);
  });

  it('writes its raw values to usage.log, one line each', () => {
    const lines: string[] = [];
    let now = at(12);
    const meter = createFatigueMeter({ store: createFatigueStore(dir), settings: () => DEFAULTS, now: () => now, usage: (k, t) => lines.push(`${k} ${t}`) });
    meter.spent({ promptEvalDuration: 1.5e9, evalDuration: 2e9, loadDuration: 4e9, promptEvalCount: 900, evalCount: 40 });
    meter.minute({ ...calm, battery: null, lowPower: null });
    meter.stopped();
    now = at(12) + 24 * 3600_000;
    meter.today();
    expect(lines).toEqual([
      'req think=3500ms load=4000ms in=900 out=40',
      'min mem=normal heat=nominal power=ac charge=? lpm=? screen=1 appMb=700 modelMb=5000 cpu=? herCpu=? gpu=? memFree=?',
      'stop hard stop: she sleeps, her model unloaded',
      expect.stringMatching(/^day 2026-12-12: thinking 0\.1 min over 1 requests; 1 model loads/),
    ]);
  });

  it('counts on battery when the Mac last said so, and logs a change of strain', () => {
    const lines: string[] = [];
    const meter = createFatigueMeter({ store: createFatigueStore(dir), settings: () => DEFAULTS, now: () => at(12), log: (l) => lines.push(l) });
    meter.minute({ ...calm, onBattery: true, onScreen: false });
    meter.spent({ promptEvalDuration: 1e9 });
    expect(meter.today().energyMs).toBe(1000 * BATTERY_WEIGHT);
    expect(meter.minute({ ...calm, memory: 'critical' })).toBe('short_of_memory');
    meter.stopped();
    expect(meter.today().hardStops).toBe(1);
    expect(lines).toContain('fatigue: memory pressure critical');
    expect(meter.view().now).toBe('Now: memory critical, heat nominal, plugged in (asleep).');
  });
});

describe("the Mac's readings", () => {
  it('reads macOS output', () => {
    expect(parsePressure('1\n')).toBe('normal');
    expect(parsePressure('2')).toBe('warning');
    expect(parsePressure('4')).toBe('critical');
    expect(parsePressure('')).toBeNull();
    expect(parseBattery("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=4653155)\t62%; discharging; 4:12 remaining present: true\n"))
      .toEqual({ onBattery: true, battery: 62 });
    expect(parseBattery("Now drawing from 'AC Power'\n")).toEqual({ onBattery: false, battery: null });
    expect(parseLowPower('System-wide power settings:\nCurrently in use:\n standby              1\n lowpowermode         1\n')).toBe(true);
    expect(parseLowPower(' lowpowermode         0\n')).toBe(false);
    expect(parseLowPower('')).toBeNull();
    expect(parseOllamaMb(parsePs([
      '  300     1   0:12.50   40960 /Applications/Ollama.app/Contents/Resources/ollama serve',
      '  301   300  12:03.00 5120000 /Applications/Ollama.app/Contents/Resources/ollama runner --model /x',
      '  302   200   0:00.01   10240 /usr/bin/grep ollama',
    ].join('\n')))).toBe(5040);
  });

  it('reads how busy the Mac is and how much memory is free', () => {
    expect(parseCpuTime('0:01.25')).toBe(1250);
    expect(parseCpuTime('75:00.00')).toBe(4_500_000);
    expect(parseCpuTime('1:02:03')).toBe(3_723_000);
    expect(parseCpuTime('2-00:00:00')).toBe(172_800_000);
    expect(parseCpuTime('soon')).toBeNull();
    expect(parseGpu('"PerformanceStatistics" = {"In use system memory"=123,"Device Utilization %"=37,"Renderer Utilization %"=30}')).toBe(37);
    expect(parseGpu('')).toBeNull();
    expect(parseMemFree('42\n')).toBe(42);
    expect(parseMemFree('')).toBeNull();
    expect(parseMemFree('140')).toBeNull();
    expect(cpuTimesOf([
      { times: { user: 100, nice: 0, sys: 50, idle: 800, irq: 50 } },
      { times: { user: 300, nice: 0, sys: 0, idle: 700, irq: 0 } },
    ])).toEqual({ busy: 500, total: 2000 });
  });

  it('counts this app, everything under it and Ollama as hers', () => {
    const rows = parsePs([
      '   10     1   0:01.00  100 /Applications/Navi.app/Contents/MacOS/Navi',
      '   11    10   0:01.00  100 Navi Helper (Renderer)',
      '   12    10   0:01.00  100 node core/main.js',
      '   13    12   0:01.00  100 piper --model x',
      '   20     1   0:01.00  100 /Applications/Safari.app/Contents/MacOS/Safari',
      '   30     1   0:01.00  100 /usr/local/bin/ollama serve',
    ].join('\n'));
    expect([...herPids(rows, 10)].sort()).toEqual([10, 11, 12, 13, 30]);
  });

  it('sends a reading each minute, and logs today and a leak each hour', async () => {
    const sent: StrainReport[] = [];
    const lines: string[] = [];
    const timers: Array<{ fn: () => void; ms: number }> = [];
    let app = 700;
    let cpu = { busy: 1000, total: 4000 };
    let ps = '   10 1 0:01.00 1000 Navi\n   40 1 0:00.50 5120000 /usr/local/bin/ollama runner';
    const strain = createStrain({
      run: async (command, args) => {
        if (command.endsWith('sysctl') && args.includes('kern.memorystatus_vm_pressure_level')) return '2';
        if (command.endsWith('ps')) return ps;
        if (command.endsWith('ioreg')) return '"Device Utilization %"=12';
        if (command.endsWith('sysctl') && args.includes('kern.memorystatus_level')) return '35';
        return args.includes('batt') ? "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t90%; charged;" : ' lowpowermode 0';
      },
      thermal: () => 'fair',
      onBatteryPower: () => false,
      onScreen: () => true,
      appMb: () => app,
      pid: 10,
      cpuTimes: () => cpu,
      loadedModelMb: async () => null,
      send: async (r) => { sent.push(r); },
      today: async () => '2026-12-12: thinking 1.0 min',
      log: (l) => lines.push(l),
      setInterval: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
      clearInterval: () => {},
    });
    strain.start();
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual([{
      memory: 'warning', thermal: 'fair', onBattery: false, battery: 90, lowPower: false, onScreen: true, appMb: 700, modelMb: 5000,
      cpu: null, herCpu: null, gpu: 12, memFree: 35,
    }]);
    expect(timers.map((t) => t.ms)).toEqual([STRAIN_EVERY_MS, HOURLY_MS]);
    app = 1200;
    // A minute later: 10 s of 40 s of core time busy; she used 1 s in the app and 1 s in Ollama.
    cpu = { busy: 11_000, total: 44_000 };
    ps = '   10 1 0:02.00 1000 Navi\n   40 1 0:01.50 5120000 /usr/local/bin/ollama runner';
    timers[0]!.fn();
    await new Promise((r) => setTimeout(r, 0));
    expect(sent[1]).toMatchObject({ cpu: 25, herCpu: 5 });
    timers[1]!.fn();
    await new Promise((r) => setTimeout(r, 0));
    expect(lines).toEqual(['fatigue: today 2026-12-12: thinking 1.0 min', 'fatigue: her app holds 1200 MB, up from 700 MB when first measured']);
  });

  it('leaves out what a command could not read', async () => {
    const strain = createStrain({
      run: async () => { throw new Error('no'); },
      thermal: () => 'unknown', onBatteryPower: () => true, onScreen: () => false, appMb: () => { throw new Error('gone'); },
      pid: 1, cpuTimes: () => { throw new Error('no'); }, loadedModelMb: async () => { throw new Error('no'); },
      send: async () => {}, today: async () => null, log: () => {},
      setInterval: () => 0, clearInterval: () => {},
    });
    expect(await strain.read()).toEqual({ memory: null, thermal: 'unknown', onBattery: true, battery: null, lowPower: null, onScreen: false, appMb: null, modelMb: null, cpu: null, herCpu: null, gpu: null, memFree: null });
  });
});

describe("Ollama's timings", () => {
  const ok = (body: unknown): Response => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });

  it('reports what each request cost, streamed or not', async () => {
    const used: StreamStats[] = [];
    const done = { done: true, prompt_eval_duration: 1e9, eval_duration: 2e9, load_duration: 3e9, eval_count: 40 };
    const provider = ollamaProvider(DEFAULTS, {
      onUsage: (s) => used.push(s),
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { stream: boolean };
        return body.stream
          ? ok(`${JSON.stringify({ message: { content: 'hi' } })}\n${JSON.stringify(done)}\n`)
          : ok({ message: { content: 'yes' }, ...done });
      },
    });
    for await (const _ of provider.stream({ system: 's', messages: [], tools: [] })) { /* drain */ }
    await provider.complete({ system: 's', user: 'u', temperature: 0, maxTokens: 4 });
    expect(used).toHaveLength(2);
    expect(usageOf(used[0]!)).toEqual({ thinkingMs: 3000, loadMs: 3000 });
    expect(used[1]).toMatchObject({ evalDuration: 2e9 });
  });

  it('unloads her model with an empty generate and no keep-alive', async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const provider = ollamaProvider(DEFAULTS, {
      fetch: async (url, init) => { calls.push({ url: String(url), body: JSON.parse(String(init?.body)) }); return ok({ done: true }); },
    });
    await provider.unload!();
    expect(calls).toEqual([{ url: 'http://localhost:11434/api/generate', body: { model: DEFAULTS.ollamaModel, keep_alive: 0 } }]);
  });
});
