/**
 * The schemas of the desktop-only tools (ADR 0002 § 5) and the capability each needs. They are read
 * from the real tool factories so there is one definition; the stub dependencies never run, because
 * core only offers the schema and a desktop surface executes the call (src/main/tool-host.ts).
 *
 * Plain Node: no Electron.
 */

import { createAppTools } from '../agent/apps.js';
import { createFileTools } from '../agent/files.js';
import { createGuidanceTool } from '../agent/guidance.js';
import { createMacTools, MAC_TOOL_APP } from '../agent/mac-tools.js';
import { createPermissionTool } from '../agent/permission.js';
import { createSettingsHintTool } from '../agent/settings-hint.js';
import { createScreenTools } from '../agent/screen.js';
import { createUiTools } from '../agent/ui.js';
import { createWebTools, SEARCH_WEB } from '../agent/web.js';
import { MAC_CAPABILITY } from '../shared/mac-connector.js';
import type { ToolSchema } from '../prompt/types.js';

const never = (): never => { throw new Error('runs on the desktop, not in core'); };
const stub = <T>(): T => new Proxy({}, { get: () => never }) as T;

const NEEDS: Record<string, string> = {
  look_at_screen: 'screen',
  look_near_cursor: 'screen',
  point_to: 'pointing',
  guide_through: 'pointing',
  observe_ui: 'ui',
  act_on_ui: 'ui',
  ask_permission: 'setup',
  show_settings: 'setup',
  list_open_apps: 'apps',
  open_app: 'apps',
  close_app: 'apps',
  minimize_window: 'apps',
  maximize_window: 'apps',
  close_window: 'apps',
  switch_to_window: 'apps',
  find_files: 'apps',
  open_folder: 'apps',
  copy_to_clipboard: 'apps',
  paste: 'apps',
  // On the desktop, so DuckDuckGo's check can be shown to them in a window with the same cookies.
  search_web: 'web',
  // The Mac's own Mail, Calendar and Messages (agent/mac-tools.ts): each needs its own app allowed.
  ...Object.fromEntries(Object.entries(MAC_TOOL_APP).map(([tool, app]) => [tool, MAC_CAPABILITY[app]])),
};

const tools = [
  ...createScreenTools(stub()).tools,
  createGuidanceTool(stub()),
  ...createUiTools(stub()),
  createPermissionTool(stub()),
  createSettingsHintTool(stub()),
  ...createAppTools(stub()),
  ...createFileTools(stub()),
  ...createWebTools().filter((t) => t.schema.name === SEARCH_WEB),
  ...createMacTools(stub()),
];

export const DESKTOP_TOOLS: Array<{ schema: ToolSchema; needs: string }> = tools.map((t) => ({
  schema: t.schema,
  needs: NEEDS[t.schema.name] ?? never(),
}));
