/**
 * The MCP client (EPIC-6).
 *
 * Each connected server's tools join the ToolRegistry as `<server>__<tool>` with the server's
 * own schema, so the model sees them as native tools. Nothing here chooses a tool from the
 * user's words (NAV-83). Every call goes through the NAV-91 gate before it reaches the server,
 * and what comes back is fenced as untrusted content (Layer 1).
 *
 * A server that dies fails only the call in flight and its own tools; the turn and the other
 * servers carry on. No Electron import.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import type { ToolRegistry, ToolResult } from '../../agent/tools.js';
import type { ToolSchema } from '../../prompt/types.js';
import type { Action } from '../../shared/policy.js';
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

export const SEPARATOR = '__';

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

interface Entry {
  config: McpServerConfig;
  state: McpServerStatus['state'];
  reason?: string | undefined;
  client?: Client | undefined;
  toolNames: string[];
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
    const tools = e.toolNames.length;
    const text =
      e.state === 'connected' ? `connected (${tools} tool${tools === 1 ? '' : 's'})`
      : e.state === 'failed' ? `failed: ${e.reason ?? 'unknown'}`
      : e.state;
    return { name: e.config.name, state: e.state, tools, reason: e.reason, text };
  };
  const status = (): McpServerStatus[] => [...entries.values()].map(statusOf);
  const emit = (): void => deps.onStatus?.(status());

  const dropTools = (e: Entry): void => {
    for (const n of e.toolNames) registry.unregister(n);
    e.toolNames = [];
  };

  const closeClient = async (e: Entry): Promise<void> => {
    const client = e.client;
    e.client = undefined;
    dropTools(e);
    await client?.close().catch(() => undefined);
  };

  const fail = (e: Entry, client: Client, reason: string): void => {
    if (e.client !== client) return; // already replaced or failed
    e.state = 'failed';
    e.reason = reason;
    e.failures++;
    e.failedAt = now();
    void closeClient(e);
    emit();
  };

  const toolFor = (e: Entry, client: Client, t: { name: string; description?: string | undefined; inputSchema: unknown; annotations?: { readOnlyHint?: boolean | undefined } | undefined }) => {
    const server = e.config.name;
    const name = `${server}${SEPARATOR}${t.name}`;
    const schema: ToolSchema = {
      name,
      description: t.description ?? t.name,
      parameters: t.inputSchema as ToolSchema['parameters'],
    };
    return {
      schema,
      async run(args: Record<string, unknown>): Promise<ToolResult> {
        const { proceed } = await gate.attempt({
          name,
          server,
          args,
          ...(t.annotations?.readOnlyHint === undefined ? {} : { readOnlyHint: t.annotations.readOnlyHint }),
          detail: `${t.name} on ${server}`,
        });
        if (!proceed) {
          return { content: 'Not done: the user said no. Nothing was sent; do not say it was.', isError: true };
        }
        try {
          const res = await client.callTool({ name: t.name, arguments: args }, undefined, { timeout });
          const content = Array.isArray(res.content) ? res.content : [];
          const text = content.map((c) => (c.type === 'text' ? String(c.text) : `[${String(c.type)} content omitted]`)).join('\n');
          return { content: fence(server, text), isError: res.isError === true };
        } catch (err) {
          const reason = reasonOf(err);
          fail(e, client, reason);
          return { content: `Not done: the ${server} server failed (${reason}). Nothing was confirmed; do not say it was.`, isError: true };
        }
      },
    };
  };

  const refreshTools = async (e: Entry, client: Client): Promise<void> => {
    const { tools } = await client.listTools(undefined, { timeout });
    if (e.client !== client) return;
    dropTools(e);
    for (const t of tools) {
      const tool = toolFor(e, client, t);
      registry.register(tool);
      e.toolNames.push(tool.schema.name);
    }
  };

  const start = async (e: Entry): Promise<void> => {
    e.state = 'connecting';
    e.reason = undefined;
    emit();
    const client = new Client({ name: 'navi', version: '0.1.0' });
    e.client = client;
    try {
      client.onclose = () => fail(e, client, 'connection closed');
      client.onerror = () => undefined;
      client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
        try {
          await refreshTools(e, client);
          emit();
        } catch (err) {
          fail(e, client, reasonOf(err));
        }
      });
      await client.connect(await connect(e.config), { timeout });
      await refreshTools(e, client);
      if (e.client !== client) return;
      e.state = 'connected';
      e.failures = 0;
      emit();
    } catch (err) {
      if (e.client === client) fail(e, client, reasonOf(err));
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
          e = { config, state: 'off', toolNames: [], failures: 0, failedAt: 0 };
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
      emit();
    },
  };
}
