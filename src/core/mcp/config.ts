/** MCP server configuration, as stored in settings. */

export interface McpServerConfig {
  /** Namespace for the server's tools: `<name>__<tool>`. */
  name: string;
  transport: 'stdio' | 'http';
  /** stdio: the program to spawn. */
  command?: string;
  args?: string[];
  /** stdio: extra environment for the child process. */
  env?: Record<string, string>;
  /** http: the streamable HTTP endpoint. */
  url?: string;
  /** http: extra request headers, e.g. an Authorization token. */
  headers?: Record<string, string>;
  enabled: boolean;
}

const strings = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;

const stringMap = (v: unknown): Record<string, string> | undefined => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) if (typeof val === 'string') out[k] = val;
  return out;
};

/**
 * Turns whatever settings holds into valid server configs. Anything unusable is dropped rather
 * than thrown on: a hand-edited settings file must not stop Navi starting. Names are limited to
 * `[A-Za-z0-9-]` (no underscores, so `__` separates unambiguously) and must be unique.
 */
export function coerceMcpConfig(raw: unknown): McpServerConfig[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: McpServerConfig[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const r = item as Record<string, unknown>;
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    if (!/^[A-Za-z0-9-]+$/.test(name) || seen.has(name)) continue;
    const enabled = r.enabled !== false;
    if (r.transport === 'stdio' && typeof r.command === 'string' && r.command.trim() !== '') {
      out.push({ name, transport: 'stdio', command: r.command, args: strings(r.args) ?? [], env: stringMap(r.env) ?? {}, enabled });
    } else if (r.transport === 'http' && typeof r.url === 'string' && URL.canParse(r.url)) {
      out.push({ name, transport: 'http', url: r.url, headers: stringMap(r.headers) ?? {}, enabled });
    } else continue;
    seen.add(name);
  }
  return out;
}
