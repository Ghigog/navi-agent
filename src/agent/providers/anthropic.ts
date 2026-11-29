/**
 * Anthropic's native Messages API over plain fetch (not the OpenAI-compat shim). The history
 * arrives in the chat-completions shape; this module translates it to Messages blocks.
 */

import type { ChatCompletionMessageParam, CompleteRequest, Provider, StreamEvent, StreamRequest } from '../client.js';
import type { ToolSchema } from '../../prompt/types.js';
import type { Settings } from '../../shared/settings.js';
import type { ProviderDeps } from './index.js';

const DEFAULT_BASE_URL = 'https://api.anthropic.com';
const API_VERSION = '2023-06-01';
/** The Messages API requires a cap on every request. */
const STREAM_MAX_TOKENS = 4096;

type Block = Record<string, unknown>;
interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: Block[];
}

const text = (t: string): Block => ({ type: 'text', text: t });

function parseInput(args: string): unknown {
  try {
    const v: unknown = JSON.parse(args);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

function userBlocks(content: unknown): Block[] {
  if (typeof content === 'string') return content === '' ? [] : [text(content)];
  if (!Array.isArray(content)) return [];
  const out: Block[] = [];
  for (const part of content as Array<Record<string, any>>) {
    if (part['type'] === 'text') out.push(text(String(part['text'])));
    else if (part['type'] === 'image_url') {
      const m = /^data:([^;,]+);base64,(.*)$/s.exec(String(part['image_url']?.url ?? ''));
      if (m) out.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
    }
  }
  return out;
}

function plainText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return (content as Array<Record<string, any>>).map((p) => (p['type'] === 'text' ? String(p['text']) : '')).join('');
}

/** Pure: chat-completions history to the Messages `{ system, messages }`. Exported for tests. */
export function toMessages(system: string, history: readonly ChatCompletionMessageParam[]): { system: string; messages: AnthropicMessage[] } {
  const messages: AnthropicMessage[] = [];
  const push = (role: AnthropicMessage['role'], blocks: Block[]): void => {
    if (blocks.length === 0) return;
    const last = messages[messages.length - 1];
    if (role === 'user' && last?.role === 'user') {
      // One user turn: tool_result blocks lead, everything else follows in order.
      const merged = [...last.content, ...blocks];
      last.content = [...merged.filter((b) => b['type'] === 'tool_result'), ...merged.filter((b) => b['type'] !== 'tool_result')];
    } else messages.push({ role, content: blocks });
  };

  for (const m of history) {
    if (m.role === 'user') push('user', userBlocks(m.content));
    else if (m.role === 'tool') {
      push('user', [{ type: 'tool_result', tool_use_id: m.tool_call_id, content: plainText(m.content) }]);
    } else if (m.role === 'assistant') {
      const blocks: Block[] = [];
      const t = plainText(m.content);
      if (t !== '') blocks.push(text(t));
      for (const tc of m.tool_calls ?? []) {
        if (tc.type !== 'function') continue;
        blocks.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input: parseInput(tc.function.arguments) });
      }
      push('assistant', blocks);
    }
  }
  return { system, messages };
}

export const toAnthropicTools = (schemas: readonly ToolSchema[]) =>
  schemas.map((s) => ({ name: s.name, description: s.description, input_schema: s.parameters }));

async function apiError(res: Response): Promise<Error> {
  const body = await res.text();
  let message = body;
  try {
    message = JSON.parse(body)?.error?.message ?? body;
  } catch {
    /* not JSON: use the raw body */
  }
  return new Error(`Anthropic API error (${res.status}): ${message || res.statusText}`);
}

/** Yields the JSON payload of each SSE `data:` line. */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, any>> {
  const decoder = new TextDecoder();
  let buf = '';
  const drain = function* (final: boolean): Generator<Record<string, any>> {
    const parts = buf.split(/\r?\n\r?\n/);
    buf = final ? '' : (parts.pop() ?? '');
    for (const ev of parts) {
      const data = ev
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n');
      if (data === '' || data === '[DONE]') continue;
      yield JSON.parse(data);
    }
  };
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true });
    yield* drain(false);
  }
  buf += decoder.decode();
  yield* drain(true);
}

export function anthropicProvider(settings: Settings, deps: ProviderDeps = {}): Provider {
  const model = settings.anthropicModel;
  const baseUrl = (deps.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  const doFetch = deps.fetch ?? globalThis.fetch;

  const post = async (body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> => {
    const res = await doFetch(`${baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': settings.anthropicApiKey, 'anthropic-version': API_VERSION },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) throw await apiError(res);
    return res;
  };

  return {
    id: 'anthropic',
    model,
    remote: true,

    async *stream(req: StreamRequest): AsyncGenerator<StreamEvent> {
      const tools = toAnthropicTools(req.tools);
      const res = await post(
        {
          model,
          max_tokens: STREAM_MAX_TOKENS,
          stream: true,
          ...toMessages(req.system, req.messages),
          ...(tools.length > 0 ? { tools } : {}),
        },
        req.signal,
      );
      if (!res.body) throw new Error('Anthropic returned no response body.');

      for await (const ev of sseData(res.body)) {
        if (ev['type'] === 'error') throw new Error(`Anthropic API error: ${ev['error']?.message ?? 'unknown error'}`);
        if (ev['type'] === 'content_block_start' && ev['content_block']?.type === 'tool_use') {
          yield { type: 'tool_call', index: ev['index'], id: ev['content_block'].id, name: ev['content_block'].name, argsDelta: '' };
        } else if (ev['type'] === 'content_block_delta') {
          const d = ev['delta'];
          if (d?.type === 'text_delta' && d.text) yield { type: 'text', text: d.text };
          else if (d?.type === 'input_json_delta') yield { type: 'tool_call', index: ev['index'], argsDelta: d.partial_json ?? '' };
        }
      }
    },

    async complete(req: CompleteRequest): Promise<string> {
      const res = await post(
        {
          model: req.model ?? model,
          max_tokens: req.maxTokens,
          temperature: req.temperature,
          stream: false,
          system: req.system,
          messages: [{ role: 'user', content: [text(req.user)] }],
        },
        req.signal,
      );
      const json = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
      return (json.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
    },
  };
}
