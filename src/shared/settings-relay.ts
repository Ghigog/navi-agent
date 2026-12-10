/**
 * Her Settings on the phone. The phone shows the desktop's own settings page, and every read or
 * change it makes is carried to the desktop that owns those settings: the phone sends core a
 * `settings:relay` query, core hands it to the connected desktop as a `call` for the `settings`
 * tool, and the desktop answers it with the very handler its own Settings window uses.
 *
 * Pure: names and the list of what may cross, shared by core, the desktop and the phone's page.
 */

/** The query a phone sends core: `{ channel, args }`. */
export const SETTINGS_RELAY_QUERY = 'settings:relay';
/** What a desktop offers in its capabilities when it answers relayed settings. */
export const SETTINGS_CAPABILITY = 'settings';
/** The tool name of the `call` core sends that desktop. */
export const SETTINGS_TOOL = 'settings';

/**
 * The Settings window's channels that may be asked for from another device: everything the page
 * reads or changes. Opening a file, the first-run guide or the clipboard stay on the device that
 * shows the page.
 */
export const RELAYED_CHANNELS: readonly string[] = [
  'settings:get', 'settings:save', 'settings:access', 'settings:request',
  'prompt:last',
  'memory:get', 'memory:forget', 'memory:remember', 'memory:reset',
  'notes:get', 'notes:delete', 'sessions:get',
  'calendar:status', 'calendar:connect', 'calendar:disconnect',
  'ambient:deleteData', 'ambient:snapshot',
  'outcomes:get', 'outcomes:unmuteSubject', 'outcomes:unmuteActivity', 'outcomes:muteActivity',
  'mcp:list', 'mcp:save', 'mcp:remove',
  'emotion:get', 'emotion:reset',
  'diagnostics:list', 'diagnostics:clear', 'diagnostics:wake',
  'touch:recent',
  'brain:check', 'brain:facts', 'abilities:list',
  'phone:details', 'devices:list', 'app:relaunch',
  'mind:status', 'mind:setup',
  'policy:log',
];

const ALLOWED = new Set(RELAYED_CHANNELS);

export interface RelayRequest {
  channel: string;
  args: unknown[];
}

/** The query's args as a request, or null when they are not one a desktop may answer. */
export function relayRequest(x: unknown): RelayRequest | null {
  if (x === null || typeof x !== 'object') return null;
  const { channel, args } = x as { channel?: unknown; args?: unknown };
  if (typeof channel !== 'string' || !ALLOWED.has(channel)) return null;
  return { channel, args: Array.isArray(args) ? args : [] };
}

/** A relayed call can wait on a person: the model download, or allowing something on the Mac. */
export const RELAY_DEADLINE_MS = 15 * 60_000;
