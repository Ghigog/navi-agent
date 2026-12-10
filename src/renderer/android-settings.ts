/**
 * Her Settings in the phone app: settings.html and settings.ts run unforked in a WebView, and this
 * file installs the `window.naviSettings` they expect, with the same methods as
 * `main/settings-preload.ts`. Every read or change is carried to the Mac that owns her settings
 * (shared/settings-relay.ts): Kotlin sends it to core, core asks the Mac, the Mac answers with the
 * handler its own Settings window uses. So a switch here is the same switch as on the Mac.
 *
 * What only makes sense where the page is shown stays on the phone: copying uses the phone's
 * clipboard, Done closes the screen, and the log file and the first-run guide are the Mac's own.
 */

/** What the page asks Kotlin, as JSON through `NaviSettingsBridge.post`. */
export type SettingsBridgeMessage =
  | { t: 'invoke'; id: number; channel: string; args: unknown[] }
  | { t: 'copy'; text: string }
  | { t: 'close' };

/** What Kotlin calls back on: the Mac's answer to one invoke. */
export interface NaviSettingsHost {
  reply(id: number, ok: boolean, dataJson: string | null, reason: string | null): void;
}

/** Each relayed method of `window.naviSettings` and the channel it is on the Mac (settings-preload.ts). */
export const METHOD_CHANNELS = {
  get: 'settings:get',
  save: 'settings:save',
  lastPrompt: 'prompt:last',
  memory: 'memory:get',
  memoryForget: 'memory:forget',
  memoryRemember: 'memory:remember',
  memoryReset: 'memory:reset',
  notes: 'notes:get',
  sessions: 'sessions:get',
  noteDelete: 'notes:delete',
  policyLog: 'policy:log',
  calendarStatus: 'calendar:status',
  calendarConnect: 'calendar:connect',
  calendarDisconnect: 'calendar:disconnect',
  ambientDeleteData: 'ambient:deleteData',
  ambientSnapshot: 'ambient:snapshot',
  outcomes: 'outcomes:get',
  outcomesUnmuteSubject: 'outcomes:unmuteSubject',
  outcomesUnmuteActivity: 'outcomes:unmuteActivity',
  outcomesMuteActivity: 'outcomes:muteActivity',
  mcpList: 'mcp:list',
  mcpSave: 'mcp:save',
  mcpRemove: 'mcp:remove',
  emotion: 'emotion:get',
  resetEmotion: 'emotion:reset',
  diagnostics: 'diagnostics:list',
  clearDiagnostics: 'diagnostics:clear',
  touches: 'touch:recent',
  brainCheck: 'brain:check',
  brainFacts: 'brain:facts',
  phoneDetails: 'phone:details',
  devices: 'devices:list',
  relaunch: 'app:relaunch',
  abilities: 'abilities:list',
  wake: 'diagnostics:wake',
  request: 'settings:request',
  access: 'settings:access',
  mindStatus: 'mind:status',
  mindSetup: 'mind:setup',
} as const;

export const OPEN_LOG_ELSEWHERE = 'Her log is on your Mac: Settings › Diagnostics › Open log there.';

export interface SettingsShimDeps {
  post(json: string): void;
  /** A read or change the Mac could not answer, with why. */
  failed?(reason: string): void;
}

type Listener<T> = (value: T) => void;

export function createSettingsShim(deps: SettingsShimDeps) {
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let nextId = 1;
  const post = (m: SettingsBridgeMessage): void => deps.post(JSON.stringify(m));
  const noop = (..._args: unknown[]): void => {};

  const invoke = (channel: string, args: unknown[]): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      // JSON drops a trailing undefined argument, as Electron's structured clone keeps it: send null-free.
      post({ t: 'invoke', id, channel, args: args.filter((a) => a !== undefined) });
    });

  const relayed = Object.fromEntries(
    Object.entries(METHOD_CHANNELS).map(([method, channel]) => [method, (...args: unknown[]) => invoke(channel, args)]),
  ) as Record<keyof typeof METHOD_CHANNELS, (...args: unknown[]) => Promise<unknown>>;

  const naviSettings = {
    ...relayed,
    copy: (text: string) => {
      post({ t: 'copy', text });
      return Promise.resolve();
    },
    openLog: () => Promise.resolve(OPEN_LOG_ELSEWHERE),
    openOnboarding: noop,
    close: () => post({ t: 'close' }),
    // Pushed from the Mac's main process on the desktop; here the page reads them when it opens.
    onMcpServers: noop as (cb: Listener<unknown>) => void,
    onMindProgress: noop as (cb: Listener<unknown>) => void,
    onPage: noop as (cb: Listener<string>) => void,
    onPanelMotion: noop,
    drag: noop,
    panelSize: noop,
  };

  const host: NaviSettingsHost = {
    reply(id, ok, dataJson, reason) {
      const w = waiting.get(id);
      if (!w) return;
      waiting.delete(id);
      if (!ok) {
        const why = reason ?? 'Your Mac could not do that.';
        deps.failed?.(why);
        w.reject(new Error(why));
        return;
      }
      let data: unknown = undefined;
      try {
        data = dataJson === null || dataJson === '' ? undefined : JSON.parse(dataJson);
      } catch {
        data = undefined;
      }
      w.resolve(data);
    },
  };

  return { naviSettings, host };
}

declare global {
  interface Window {
    NaviSettingsBridge?: { post(json: string): void };
    naviSettingsHost?: NaviSettingsHost;
  }
}

if (typeof document !== 'undefined') {
  document.body.classList.add('phone');
  const style = document.createElement('style');
  style.textContent = `
    body.phone { flex-direction: column; height: auto; min-height: 100%; }
    body.phone nav {
      position: sticky; top: 0; z-index: 2; width: auto; flex-direction: row; align-items: center;
      gap: 4px; padding: 10px 10px 8px; overflow-x: auto; border-right: 0;
      border-bottom: 1px solid var(--hairline); background: inherit;
      -webkit-backdrop-filter: blur(20px); backdrop-filter: blur(20px);
    }
    body.phone nav .who { display: none; }
    body.phone nav .spacer { display: none; }
    body.phone nav button { flex: none; padding: 8px 9px; gap: 6px; }
    body.phone main { width: auto; height: auto; overflow: visible; padding: 16px 14px 40px; }
    body.phone #phone-trouble {
      margin: 10px 14px 0; padding: 10px 12px; border-radius: 12px;
      background: rgba(255, 170, 60, 0.18); font-size: 14px;
    }
  `;
  document.head.append(style);

  const trouble = document.createElement('div');
  trouble.id = 'phone-trouble';
  trouble.hidden = true;
  document.querySelector('nav')?.after(trouble);
  let clear: ReturnType<typeof setTimeout> | null = null;

  const { naviSettings, host } = createSettingsShim({
    post: (json) => window.NaviSettingsBridge?.post(json),
    failed(reason) {
      trouble.textContent = reason;
      trouble.hidden = false;
      if (clear !== null) clearTimeout(clear);
      clear = setTimeout(() => { trouble.hidden = true; }, 8000);
    },
  });
  (window as unknown as { naviSettings: typeof naviSettings }).naviSettings = naviSettings;
  window.naviSettingsHost = host;
  // settings.ts reads window.naviSettings as it loads, so it can only be loaded once the shim is in.
  void import('./settings.js');
}
