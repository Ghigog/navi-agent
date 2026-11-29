/** What surfaces see of MCP servers (secrets blanked), and how a save merges with what is stored. */

import type { McpSecretView, McpServerView } from '../../shared/protocol.js';
import { coerceMcpConfig, type McpServerConfig } from './config.js';
import type { McpServerStatus } from './manager.js';

const blank = (map: Record<string, string> | undefined): McpSecretView[] =>
  Object.entries(map ?? {}).map(([key, value]) => ({ key, value: '', hasValue: value !== '' }));

export function toViews(configs: readonly McpServerConfig[], statuses: readonly McpServerStatus[]): McpServerView[] {
  return configs.map((c) => {
    const s = statuses.find((x) => x.name === c.name);
    return {
      name: c.name,
      transport: c.transport,
      ...(c.command === undefined ? {} : { command: c.command }),
      args: c.args ?? [],
      ...(c.url === undefined ? {} : { url: c.url }),
      enabled: c.enabled,
      env: blank(c.env),
      headers: blank(c.headers),
      state: s?.state ?? 'off',
      tools: s?.tools ?? 0,
      text: s?.text ?? 'off',
    };
  });
}

/** A blank value for a key the stored config already has keeps the stored secret. */
const keepSecrets = (next: unknown, old: Record<string, string> | undefined): Record<string, string> | undefined => {
  if (typeof next !== 'object' || next === null) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(next)) {
    if (typeof v !== 'string') continue;
    out[k] = v === '' && old?.[k] !== undefined ? old[k] : v;
  }
  return out;
};

/** Adds or edits by name. Throws when the input is not a usable server config. */
export function mergeSave(stored: readonly McpServerConfig[], input: unknown): McpServerConfig[] {
  const raw = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
  const old = stored.find((c) => c.name === raw.name);
  const [next] = coerceMcpConfig([{ ...raw, env: keepSecrets(raw.env, old?.env), headers: keepSecrets(raw.headers, old?.headers) }]);
  if (!next) throw new Error('That is not a usable MCP server: it needs a name (letters, digits, dashes) and a command or URL.');
  return old ? stored.map((c) => (c.name === next.name ? next : c)) : [...stored, next];
}
