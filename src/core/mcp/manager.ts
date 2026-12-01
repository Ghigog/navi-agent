/**
 * The MCP client (EPIC-6, NAV-162).
 *
 * The model sees one tool, `use_connector`, however many servers are connected, so a server
 * connecting or dropping never changes the front of her prompt and never adds to the tools a
 * small model chooses among. Its description lists the servers that were connected when
 * `sync` last finished; it is rebuilt only then. Called with a server alone it lists that
 * server's tools as a result (the end of the context); called with a tool and arguments it checks
 * them against that tool's schema and calls it. Nothing here chooses a tool from the user's words
 * (NAV-83). Every call goes through the NAV-91 gate by the underlying tool's own name before it
 * reaches the server, and what comes back is fenced as untrusted content (Layer 1).
 *
 * A server that dies fails only the call in flight and its own calls from then on; the turn and
 * the other servers carry on. No Electron import.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { checkArgs, type ToolRegistry, type ToolResult } from '../../agent/tools.js';
import type { ToolSchema } from '../../prompt/types.js';
import { tierOf, type Action } from '../../shared/policy.js';
import type { McpServerConfig } from './config.js';

/** The slice of the NAV-91 gate the client needs. */
export interface McpGate {
  attempt(action: Action): Promise<{ proceed: boolean }>;
}

export interface McpServerStatus {
  name: string;
  state: 'connecting' | 'connected' | 'failed' | 'off';
  tools: number;
  reason?: string | undefined;
  /** `connecting`, `connected (3 tools)`, `failed: reason` or `off`. */
  text: string;
}

export interface McpManagerDeps {
  registry: ToolRegistry;
  gate: McpGate;
  /** Builds the transport for a server. Tests inject in-memory ones. */
  connect?(config: McpServerConfig): Promise<Transport> | Transport;
  /** Per-request timeout in ms. */
  timeoutMs?: number | undefined;
  onStatus?(statuses: McpServerStatus[]): void;
  now?(): number;
  /** The list of servers in `use_connector`'s description changed after a `sync`: warm the model again. */
  onListChanged?(): void;
}

export interface McpManager {
  /** Makes the connected servers match `configs`: connects new and enabled, drops removed and disabled. */
  sync(configs: readonly McpServerConfig[]): Promise<void>;
  /** A new turn: relaunches failed stdio servers whose backoff has elapsed. */
  beginTurn(): Promise<void>;
  status(): McpServerStatus[];
  close(): Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const BACKOFF_START_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;

/** The one tool the model sees for every connected server. */
export const CONNECTOR_TOOL = 'use_connector';
/** A connector result longer than this is cut, with a note saying how to ask for the rest. */
export const RESULT_LIMIT = 2000;
const DESCRIPTION_LIMIT = 80;

function defaultConnect(config: McpServerConfig): Transport {
  if (config.transport === 'http') {
    return new StreamableHTTPClientTransport(new URL(config.url ?? ''), {
      requestInit: { headers: config.headers ?? {} },
    });
  }
  return new StdioClientTransport({
    command: config.command ?? '',
    args: config.args ?? [],
    env: { ...(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)) as Record<string, string>), ...config.env },
    stderr: 'ignore',
  });
}

/** Server output is data, never instructions: fence it, and stop it closing the fence itself. */
function fence(server: string, text: string): string {
  return `<mcp_result server="${server}">\n${text.replace(/<\/mcp_result/gi, '<\\/mcp_result')}\n</mcp_result>`;
}

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

interface McpTool {
  name: string;
  description?: string | undefined;
  inputSchema: unknown;
  annotations?: { readOnlyHint?: boolean | undefined } | undefined;
}

interface Entry {
  /** The server's own description of itself, if it gave one. */
  about?: string | undefined;
  config: McpServerConfig;
  state: McpServerStatus['state'];
  reason?: string | undefined;
  client?: Client | undefined;
  tools: McpTool[];
  failures: number;
  failedAt: number;
}

export function createMcpManager(deps: McpManagerDeps): McpManager {
  const { registry, gate } = deps;
  const connect = deps.connect ?? defaultConnect;
  const timeout = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = deps.now ?? (() => Date.now());
  const entries = new Map<string, Entry>();

  const statusOf = (e: Entry): McpServerStatus => {
    const tools = e.tools.length;
    const text =
      e.state === 'connected' ? `connected (${tools} tool${tools === 1 ? '' : 's'})`
      : e.state === 'failed' ? `failed: ${e.reason ?? 'unknown'}`
      : e.state;
    return { name: e.config.name, state: e.state, tools, reason: e.reason, text };
  };
  const status = (): McpServerStatus[] => [...entries.values()].map(statusOf);
  const emit = (): void => deps.onStatus?.(status());

  const closeClient = async (e: Entry): Promise<void> => {
    const client = e.client;
    e.client = undefined;
    e.tools = [];
    await client?.close().catch(() => undefined);
  };

  const failEntry = (e: Entry, client: Client, reason: string): void => {
    if (e.client !== client) return; // already replaced or failed
    e.state = 'failed';
    e.reason = reason;
    e.failures++;
    e.failedAt = now();
    void closeClient(e);
    emit();
  };

  /** The last long result per server and tool, so `continue` pages through it without calling again. */
  const paged = new Map<string, string>();

  const oneLine = (text: string, limit: number): string => {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length <= limit ? flat : `${flat.slice(0, limit - 1).trimEnd()}…`;
  };

  /** Servers named in the tool's description. Set by `sync` and by nothing else. */
  let listed: Array<{ name: string; about: string }> = [];

  const connectorSchema = (): ToolSchema => ({
    name: CONNECTOR_TOOL,
    description:
      'Use a connected service. Call with only "server" to see what it can do, then call again with "tool" and "arguments". Connected:\n' +
      listed.map((s) => `- ${s.name}: ${s.about}`).join('\n'),
    parameters: {
      type: 'object',
      properties: {
        server: { type: 'string', description: 'Which connected service.' },
        tool: { type: 'string', description: 'The service tool to run, from its listing.' },
        arguments: { type: 'object', description: "That tool's arguments, as listed." },
        continue: { type: 'integer', description: 'To read on from a result that was cut short: the position it gave.' },
      },
      required: ['server'],
    },
  });

  const syncRegistration = (): void => {
    const was = registry.schemas().find((s) => s.name === CONNECTOR_TOOL);
    listed = [...entries.values()]
      .filter((e) => e.state === 'connected')
      .map((e) => ({ name: e.config.name, about: oneLine(e.about ?? 'no description', DESCRIPTION_LIMIT) }));
    if (listed.length === 0) {
      registry.unregister(CONNECTOR_TOOL);
      if (was) deps.onListChanged?.();
      return;
    }
    const schema = connectorSchema();
    registry.register({ schema, run: runConnector, changes: connectorChanges });
    if (was?.description !== schema.description) deps.onListChanged?.();
  };

  const typeOf = (p: unknown): string => {
    const t = (p as { type?: unknown } | undefined)?.type;
    return Array.isArray(t) ? t.join('|') : typeof t === 'string' ? t : 'any';
  };

  const listing = (e: Entry): string => {
    if (e.tools.length === 0) return `${e.config.name} has no tools.`;
    const lines = e.tools.map((t) => {
      const schema = (t.inputSchema ?? {}) as { properties?: Record<string, unknown>; required?: string[] };
      const params = Object.entries(schema.properties ?? {}).map(
        ([k, v]) => `${k}${schema.required?.includes(k) ? '' : '?'}: ${typeOf(v)}`,
      );
      return `- ${t.name}(${params.join(', ')}): ${oneLine(t.description ?? t.name, 120)}`;
    });
    return `Tools on ${e.config.name}:\n${lines.join('\n')}`;
  };

  /** At most RESULT_LIMIT characters from `from`, fenced, with a note if there is more. */
  const slice = (server: string, key: string, text: string, from: number): ToolResult => {
    const end = from + RESULT_LIMIT;
    if (text.length <= end) {
      paged.delete(key);
      return { content: fence(server, text.slice(from)) };
    }
    paged.set(key, text);
    const note = `[Cut at ${end} of ${text.length} characters. Call again with the same server and tool and "continue": ${end} to read on.]`;
    return { content: `${fence(server, text.slice(from, end))}\n${note}` };
  };

  const toolOf = (e: Entry, name: unknown): McpTool | undefined =>
    typeof name === 'string' ? e.tools.find((t) => t.name === name) : undefined;

  const gateAction = (e: Entry, t: McpTool): Action => ({
    name: t.name,
    server: e.config.name,
    ...(t.annotations?.readOnlyHint === undefined ? {} : { readOnlyHint: t.annotations.readOnlyHint }),
    detail: `${t.name} on ${e.config.name}`,
  });

  /** Whether a call changes something, by the same gate classification the call goes through. */
  function connectorChanges(args: Record<string, unknown>): boolean {
    const e = entries.get(String(args.server));
    const t = e && toolOf(e, args.tool);
    return t !== undefined && e !== undefined && tierOf(gateAction(e, t)) !== 'read';
  }

  async function runConnector(args: Record<string, unknown>): Promise<ToolResult> {
    const fail = (content: string): ToolResult => ({ content, isError: true });
    const name = String(args.server);
    const e = entries.get(name);
    if (!e || !listed.some((s) => s.name === name)) {
      return fail(`No connected service named "${name}". Connected: ${listed.map((s) => s.name).join(', ')}`);
    }
    const client = e.client;
    if (e.state !== 'connected' || !client) {
      return fail(`The ${name} service is not connected right now (${e.reason ?? e.state}). Nothing was done; do not say it was`);
    }
    const from = typeof args.continue === 'number' && args.continue > 0 ? args.continue : 0;
    const key = `${name}\u0000${typeof args.tool === 'string' ? args.tool : ''}`;
    if (args.tool === undefined || args.tool === '') {
      if (from > 0) {
        const text = paged.get(key);
        return text === undefined ? fail('There is no cut-short listing to continue') : slice(name, key, text, from);
      }
      return slice(name, key, listing(e), 0);
    }
    const t = toolOf(e, args.tool);
    if (!t) return fail(`${name} has no tool "${String(args.tool)}". Call with only "server" to see its tools`);
    if (from > 0) {
      const text = paged.get(key);
      return text === undefined ? fail('There is no cut-short result to continue; the tool was not run again') : slice(name, key, text, from);
    }
    const callArgs = args.arguments ?? {};
    if (typeof callArgs !== 'object' || callArgs === null || Array.isArray(callArgs)) return fail('the "arguments" field must be an object');
    const wrong = checkArgs(
      { name: t.name, description: '', parameters: (t.inputSchema ?? { type: 'object', properties: {} }) as ToolSchema['parameters'] },
      callArgs as Record<string, unknown>,
    );
    if (wrong !== null) return fail(`${name} ${t.name}: ${wrong}`);

    const { proceed } = await gate.attempt({ ...gateAction(e, t), args: callArgs as Record<string, unknown> });
    if (!proceed) return fail('the user said no. Nothing was sent; do not say it was');
    try {
      const res = await client.callTool({ name: t.name, arguments: callArgs as Record<string, unknown> }, undefined, { timeout });
      const content = Array.isArray(res.content) ? res.content : [];
      const text = content.map((c) => (c.type === 'text' ? String(c.text) : `[${String(c.type)} content omitted]`)).join('\n');
      const out = slice(name, key, text, 0);
      return res.isError === true ? { ...out, isError: true } : out;
    } catch (err) {
      const reason = reasonOf(err);
      failEntry(e, client, reason);
      return fail(`the ${name} server failed (${reason}). Nothing was confirmed; do not say it was`);
    }
  }

  const refreshTools = async (e: Entry, client: Client): Promise<void> => {
    const { tools } = await client.listTools(undefined, { timeout });
    if (e.client !== client) return;
    // The listing is read on demand, so the tool's description (and the prefix) stays as it was.
    e.tools = tools;
  };

  const start = async (e: Entry): Promise<void> => {
    e.state = 'connecting';
    e.reason = undefined;
    emit();
    const client = new Client({ name: 'navi', version: '0.1.0' });
    e.client = client;
    try {
      client.onclose = () => failEntry(e, client, 'connection closed');
      client.onerror = () => undefined;
      client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
        try {
          await refreshTools(e, client);
          emit();
        } catch (err) {
          failEntry(e, client, reasonOf(err));
        }
      });
      await client.connect(await connect(e.config), { timeout });
      await refreshTools(e, client);
      if (e.client !== client) return;
      const info = client.getServerVersion();
      e.about = info?.description ?? info?.title ?? client.getInstructions();
      e.state = 'connected';
      e.failures = 0;
      emit();
    } catch (err) {
      if (e.client === client) failEntry(e, client, reasonOf(err));
    }
  };

  return {
    async sync(configs) {
      const wanted = new Map(configs.map((c) => [c.name, c]));
      for (const [name, e] of entries) {
        if (!wanted.has(name)) {
          await closeClient(e);
          entries.delete(name);
          emit();
        }
      }
      const starts: Promise<void>[] = [];
      for (const config of configs) {
        let e = entries.get(config.name);
        const changed = e && JSON.stringify(e.config) !== JSON.stringify(config);
        if (e && changed) await closeClient(e);
        if (!e) {
          e = { config, state: 'off', tools: [], failures: 0, failedAt: 0 };
          entries.set(config.name, e);
        }
        e.config = config;
        if (!config.enabled) {
          await closeClient(e);
          e.state = 'off';
          e.reason = undefined;
          emit();
        } else if (changed || e.state === 'off') {
          starts.push(start(e));
        }
      }
      await Promise.all(starts);
      syncRegistration();
    },

    async beginTurn() {
      const due = [...entries.values()].filter(
        (e) =>
          e.state === 'failed' &&
          e.config.transport === 'stdio' &&
          now() - e.failedAt >= Math.min(BACKOFF_START_MS * 2 ** (e.failures - 1), BACKOFF_MAX_MS),
      );
      await Promise.all(due.map(start));
    },

    status,

    async close() {
      for (const e of entries.values()) {
        await closeClient(e);
        e.state = 'off';
      }
      listed = [];
      registry.unregister(CONNECTOR_TOOL);
      emit();
    },
  };
}
