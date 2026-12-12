/**
 * The settings window's boundary.
 *
 * Everything here is request/response, so it is `invoke` rather than `send`: the window asks
 * for the current settings, the last prompt or the emotional state and gets an answer, instead
 * of listening for one to arrive.
 *
 * Note what is not exposed: nothing that reads the API key. `settings:get` answers with the
 * `SettingsView` shape, which says whether a key is set and never what it is (NAV-81).
 */

import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('naviSettings', {
  get: () => ipcRenderer.invoke('settings:get'),
  /** A patch, not a whole Settings. Keys left out keep whatever is stored. */
  save: (patch: Record<string, unknown>) => ipcRenderer.invoke('settings:save', patch),
  lastPrompt: () => ipcRenderer.invoke('prompt:last'),
  /** The memory viewer (NAV-93). Anything she remembers, the user can see and remove. */
  memory: () => ipcRenderer.invoke('memory:get'),
  memoryForget: (id: string) => ipcRenderer.invoke('memory:forget', id),
  memoryRemember: (text: string) => ipcRenderer.invoke('memory:remember', text),
  memoryReset: () => ipcRenderer.invoke('memory:reset'),
  /** Notes and reminders (NAV-100), shown in the same viewer and deleted one at a time. */
  notes: () => ipcRenderer.invoke('notes:get'),
  /** The chat log: kept conversations, whole, newest first. Forgotten through `memoryForget`. */
  sessions: () => ipcRenderer.invoke('sessions:get'),
  noteDelete: (id: string) => ipcRenderer.invoke('notes:delete', id),
  /** The safety gate (NAV-91). The log is read-only from here; nothing may edit the record. */
  /** MCP servers and their status, from core. */
  policyLog: () => ipcRenderer.invoke('policy:log'),
  /** Section 5's presence controls (NAV-113): the calendar connection and its own data. */
  calendarStatus: () => ipcRenderer.invoke('calendar:status'),
  calendarConnect: () => ipcRenderer.invoke('calendar:connect'),
  calendarDisconnect: () => ipcRenderer.invoke('calendar:disconnect'),
  /** The Mac's own Mail, Calendar, Contacts and Messages: macOS asks once per app. */
  macConnect: () => ipcRenderer.invoke('mac:connect'),
  macAutomationSettings: () => ipcRenderer.invoke('mac:automation-settings'),
  ambientDeleteData: () => ipcRenderer.invoke('ambient:deleteData'),
  /** The "what Navi sees" panel (NAV-118). Read-only: a snapshot of what section 5 already has. */
  ambientSnapshot: () => ipcRenderer.invoke('ambient:snapshot'),
  /** The outcome log's mutes (NAV-115): who has been told to stop, and by subject or by activity. */
  outcomes: () => ipcRenderer.invoke('outcomes:get'),
  outcomesUnmuteSubject: (subject: string) => ipcRenderer.invoke('outcomes:unmuteSubject', subject),
  outcomesUnmuteActivity: (activity: string) => ipcRenderer.invoke('outcomes:unmuteActivity', activity),
  outcomesMuteActivity: (activity: string) => ipcRenderer.invoke('outcomes:muteActivity', activity),
  /** MCP servers (EPIC-6): list, add or edit, remove — core answers with the fresh list. Secrets come back blank. */
  mcpList: () => ipcRenderer.invoke('mcp:list'),
  mcpSave: (server: Record<string, unknown>) => ipcRenderer.invoke('mcp:save', server),
  mcpRemove: (name: string) => ipcRenderer.invoke('mcp:remove', name),
  onMcpServers: (cb: (servers: unknown) => void) => {
    ipcRenderer.on('mcp:servers', (_e, servers: unknown) => cb(servers));
  },
  emotion: () => ipcRenderer.invoke('emotion:get'),
  resetEmotion: () => ipcRenderer.invoke('emotion:reset'),
  /** How she feels now, as numbers: emotion, Love Meter, Courage, Wisdom, Power, colour. */
  feelings: () => ipcRenderer.invoke('feelings:get'),
  /** Her four restless clocks, one line each. Null when her mind cannot be reached. */
  restless: () => ipcRenderer.invoke('restless:view'),
  /** Her numbers whenever core says how she feels has changed. */
  onFeelings: (cb: (guide: unknown) => void) => {
    ipcRenderer.on('feelings:changed', (_e, guide: unknown) => cb(guide));
  },
  /** Everything that has reached her since the app started, and each new entry as it comes. */
  senses: () => ipcRenderer.invoke('senses:list'),
  onSense: (cb: (entry: unknown) => void) => {
    ipcRenderer.on('senses:entry', (_e, entry: unknown) => cb(entry));
  },
  /** The renderer has no reliable clipboard on a file:// page; the main process does. */
  /** Core's failures and this app's, newest first (NAV-157). `seen` marks them looked at. */
  diagnostics: (seen: boolean) => ipcRenderer.invoke('diagnostics:list', seen),
  /** What she spent each day and how strained the Mac is now: today first. Null with no core here. */
  fatigue: () => ipcRenderer.invoke('fatigue:view'),
  /** Hides every card listed so far. */
  clearDiagnostics: (one?: { at: number; kind: string }) => ipcRenderer.invoke('diagnostics:clear', one),
  /** The runs of touches she has felt since the app started, newest first (emotions.md §14). */
  touches: () => ipcRenderer.invoke('touch:recent'),
  /** Where her brain lives (NAV-165): the speed check and the facts the statement is built from. */
  brainCheck: () => ipcRenderer.invoke('brain:check'),
  brainFacts: () => ipcRenderer.invoke('brain:facts'),
  /** What to type into the Navi app on the phone: this Mac's Tailscale address, the port, the token. */
  phoneDetails: () => ipcRenderer.invoke('phone:details'),
  /** Everything connected to her right now: this computer, the phone, another computer. */
  devices: () => ipcRenderer.invoke('devices:list'),
  /** Starts her again, so a new answer to where she lives takes effect now. */
  relaunch: () => ipcRenderer.invoke('app:relaunch'),
  /** What she cannot do right now (NAV-167). */
  abilities: () => ipcRenderer.invoke('abilities:list'),
  wake: () => ipcRenderer.invoke('diagnostics:wake'),
  /** Opens navi.log: what was said, what she said, her tool calls and errors. */
  openLog: () => ipcRenderer.invoke('diagnostics:open-log'),
  copy: (text: string) => ipcRenderer.invoke('clipboard:write', text),
  /** Reopens the first-run guide. The local-path instructions have to stay findable (NAV-92). */
  openOnboarding: () => ipcRenderer.send('onboarding:open'),
  close: () => ipcRenderer.send('settings:close'),
  /** In a triforce panel: holding its glass drags it with the pill; main reads the cursor. */
  drag: (phase: 'start' | 'move' | 'end') => ipcRenderer.send('panel:drag', phase),
  /** In a triforce panel: the page's height, so the panel fits it. */
  panelSize: (height: number) => ipcRenderer.send('panel:size', height),
  /** The panel grows out of (and folds back into) the triforce piece at this point. */
  onPanelMotion: (fn: (kind: 'emerge' | 'recede', from: { x: number; y: number } | null) => void) => {
    ipcRenderer.on('panel:emerge', (_e, from: { x: number; y: number } | null) => fn('emerge', from));
    ipcRenderer.on('panel:recede', (_e, from: { x: number; y: number } | null) => fn('recede', from));
  },
  /** Asks macOS for the microphone or screen recording, as voice or Vision turns on. */
  request: (kind: 'screen' | 'microphone') => ipcRenderer.invoke('settings:request', kind),
  /** What macOS allows right now, so a switch is only on when it works. */
  access: () => ipcRenderer.invoke('settings:access'),
  /** Her mind on this computer: what is missing, and fetching it on the person's yes. */
  mindStatus: () => ipcRenderer.invoke('mind:status'),
  mindSetup: (scope: 'mind' | 'voice') => ipcRenderer.invoke('mind:setup', scope),
  onMindProgress: (cb: (p: unknown) => void) => {
    ipcRenderer.on('mind:progress', (_e, p: unknown) => cb(p));
  },
  /** The main process opening a particular page: the summon key before her mind is connected. */
  onPage: (cb: (page: string) => void) => {
    ipcRenderer.on('settings:page', (_e, page: unknown) => {
      if (typeof page === 'string') cb(page);
    });
  },
});
