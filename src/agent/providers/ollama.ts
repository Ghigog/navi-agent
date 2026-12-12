/**
 * Ollama's native `POST /api/chat` (NDJSON stream) over plain fetch. The OpenAI-compatible `/v1`
 * endpoint cannot set the context window or how long the model stays loaded, so a long prompt
 * was cut from the top without a word. The history arrives in the chat-completions shape; this
 * module translates it.
 */

import type { ChatCompletionMessageParam, CompleteRequest, Provider, StreamEvent, StreamRequest, StreamStats, TokenOdds, Weighed } from '../client.js';
import type { Settings } from '../../shared/settings.js';
import type { ProviderDeps } from './index.js';
import { toOpenAITools } from './chat-completions.js';

interface OllamaToolCall {
  function: { name: string; arguments: Record<string, unknown> };
}

interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  images?: string[];
  tool_calls?: OllamaToolCall[];
  tool_name?: string;
}

/** One line of the stream, or the whole body of a non-streamed reply. Only what is read here. */
interface Chunk {
  message?: {
    content?: string;
    tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: unknown } }>;
  };
  done?: boolean;
  error?: unknown;
  prompt_eval_count?: number;
  prompt_eval_duration?: number;
  load_duration?: number;
  eval_count?: number;
  eval_duration?: number;
  logprobs?: unknown;
}

/** How many candidates are asked for at each token: enough for "yes", "Yes", " no" and their kin. */
const TOP_CANDIDATES = 10;

/**
 * Ollama's `logprobs` as probabilities: for each token of the reply, its candidates. The chosen
 * token is added when Ollama left it out of its own list. Anything of another shape is skipped.
 */
export function oddsOf(logprobs: unknown): TokenOdds[][] {
  if (!Array.isArray(logprobs)) return [];
  const one = (v: unknown): TokenOdds | null => {
    const o = v as { token?: unknown; logprob?: unknown } | null;
    return o !== null && typeof o === 'object' && typeof o.token === 'string' && typeof o.logprob === 'number'
      ? { token: o.token, p: Math.exp(o.logprob) }
      : null;
  };
  return logprobs.flatMap((entry: unknown) => {
    const chosen = one(entry);
    if (chosen === null) return [];
    const top = (entry as { top_logprobs?: unknown }).top_logprobs;
    const others = Array.isArray(top) ? top.flatMap((t: unknown) => one(t) ?? []) : [];
    return [others.some((t) => t.token === chosen.token) ? others : [chosen, ...others]];
  });
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(raw);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    // The loop has already told the model its arguments were unreadable.
    return {};
  }
}

/** Splits chat-completions content into Ollama's two fields: the text, and bare base64 images. */
function splitContent(content: unknown): { content: string; images?: string[] } {
  if (typeof content === 'string') return { content };
  if (!Array.isArray(content)) return { content: '' };
  const texts: string[] = [];
  const images: string[] = [];
  for (const part of content as Array<Record<string, any>>) {
    if (part['type'] === 'text') texts.push(String(part['text']));
    else if (part['type'] === 'image_url') {
      const m = /^data:[^,]*;base64,(.*)$/s.exec(String(part['image_url']?.url ?? ''));
      if (m) images.push(m[1]!);
    }
  }
  return { content: texts.join('\n'), ...(images.length > 0 ? { images } : {}) };
}

/** Pure: the system prompt and chat-completions history to Ollama's messages. */
function toMessages(system: string, history: readonly ChatCompletionMessageParam[]): OllamaMessage[] {
  const messages: OllamaMessage[] = [{ role: 'system', content: system }];
  // A result names its call by id; Ollama wants the tool's name.
  const names = new Map<string, string>();

  for (const m of history) {
    if (m.role === 'user') messages.push({ role: 'user', ...splitContent(m.content) });
    else if (m.role === 'system' || m.role === 'developer') messages.push({ role: 'system', ...splitContent(m.content) });
    else if (m.role === 'tool') {
      const name = names.get(m.tool_call_id);
      messages.push({ role: 'tool', ...splitContent(m.content), ...(name !== undefined ? { tool_name: name } : {}) });
    } else if (m.role === 'assistant') {
      const calls: OllamaToolCall[] = [];
      for (const tc of m.tool_calls ?? []) {
        if (tc.type !== 'function') continue;
        names.set(tc.id, tc.function.name);
        calls.push({ function: { name: tc.function.name, arguments: parseArgs(tc.function.arguments) } });
      }
      messages.push({ role: 'assistant', ...splitContent(m.content), ...(calls.length > 0 ? { tool_calls: calls } : {}) });
    }
  }
  return messages;
}

function statsOf(c: Chunk): StreamStats {
  return {
    ...(c.prompt_eval_count !== undefined ? { promptEvalCount: c.prompt_eval_count } : {}),
    ...(c.prompt_eval_duration !== undefined ? { promptEvalDuration: c.prompt_eval_duration } : {}),
    ...(c.load_duration !== undefined ? { loadDuration: c.load_duration } : {}),
    ...(c.eval_count !== undefined ? { evalCount: c.eval_count } : {}),
    ...(c.eval_duration !== undefined ? { evalDuration: c.eval_duration } : {}),
  };
}

/** Ollama's own words, taken out of `{"error": …}` when that is what came back. */
function errorText(error: unknown): string {
  return typeof error === 'string' ? error : JSON.stringify(error);
}

async function httpError(res: Response): Promise<Error> {
  const body = await res.text();
  let message = body;
  try {
    const parsed = JSON.parse(body) as Chunk;
    if (parsed.error !== undefined) message = errorText(parsed.error);
  } catch {
    // Not JSON: the raw body is the message.
  }
  return new Error(`${res.status} ${message || res.statusText}`);
}

/** The body's non-blank lines, however the network happened to cut them. */
async function* lines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffered = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffered += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const parts = buffered.split('\n');
      buffered = done ? '' : parts.pop()!;
      for (const line of parts) if (line.trim() !== '') yield line;
      if (done) return;
    }
  } finally {
    // A caller that stops early, or a mid-stream error, closes the connection so Ollama stops
    // generating. A no-op once the stream has ended; on an errored one it rejects, harmlessly.
    reader.cancel().catch(() => {});
  }
}

export function ollamaProvider(settings: Settings, deps: ProviderDeps = {}): Provider {
  const baseUrl = (deps.baseUrl ?? settings.ollamaBaseUrl).replace(/\/+$/, '');
  const model = settings.ollamaModel;

  const post = (path: string, body: unknown, signal?: AbortSignal): Promise<Response> =>
    (deps.fetch ?? fetch)(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });

  // On every chat request: a different `num_ctx` would make Ollama reload the model, and one left
  // out would fall back to its short default window and five-minute unload. Thinking is off
  // because nobody sees it and it delays the first word.
  const chat = async (
    body: { model: string; messages: OllamaMessage[]; stream: boolean; tools?: unknown; logprobs?: boolean; top_logprobs?: number },
    options: Record<string, number>,
    signal?: AbortSignal,
  ): Promise<Response> => {
    const res = await post(
      '/api/chat',
      {
        ...body,
        think: false,
        keep_alive: settings.ollamaKeepAlive,
        options: { num_ctx: settings.ollamaContext, ...options },
      },
      signal,
    );
    if (!res.ok) throw await httpError(res);
    return res;
  };

  const ask = async (signal?: AbortSignal): Promise<boolean> => {
    try {
      const res = await post('/api/show', { model }, signal);
      if (!res.ok) return false;
      const info = (await res.json()) as { capabilities?: unknown };
      // Older Ollama reports no capabilities: keep today's behaviour and assume it can see.
      return Array.isArray(info.capabilities) ? info.capabilities.includes('vision') : true;
    } catch {
      return false;
    }
  };

  /** One non-streamed reply. `weighed` asks for each token's likeliest candidates as well. */
  const once = async (req: CompleteRequest, weighed = false): Promise<Chunk> => {
    const res = await chat(
      {
        model: req.model ?? model,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
        stream: false,
        ...(weighed ? { logprobs: true, top_logprobs: TOP_CANDIDATES } : {}),
      },
      { temperature: req.temperature, num_predict: req.maxTokens },
      req.signal,
    );
    const reply = (await res.json()) as Chunk;
    if (reply.error !== undefined) throw new Error(errorText(reply.error));
    deps.onUsage?.(statsOf(reply));
    return reply;
  };

  let vision: Promise<boolean> | undefined;

  return {
    id: 'ollama',
    model,
    remote: false,

    async *stream(req: StreamRequest): AsyncGenerator<StreamEvent> {
      const tools = toOpenAITools(req.tools);
      const res = await chat(
        { model, messages: toMessages(req.system, req.messages), stream: true, ...(tools.length > 0 ? { tools } : {}) },
        {},
        req.signal,
      );
      if (res.body === null) throw new Error('Ollama sent an empty reply.');

      // Ollama sends each call whole, so each gets its own index and the loop has nothing to join.
      let index = 0;
      for await (const line of lines(res.body)) {
        const chunk = JSON.parse(line) as Chunk;
        if (chunk.error !== undefined) throw new Error(errorText(chunk.error));
        if (chunk.message?.content) yield { type: 'text', text: chunk.message.content };
        for (const tc of chunk.message?.tool_calls ?? []) {
          yield {
            type: 'tool_call',
            index: index++,
            // Older Ollama gives calls no id, and results are matched to calls by it.
            id: tc.id || `call_${crypto.randomUUID()}`,
            ...(tc.function?.name !== undefined ? { name: tc.function.name } : {}),
            argsDelta: JSON.stringify(tc.function?.arguments ?? {}),
          };
        }
        if (chunk.done === true) {
          req.onStats?.(statsOf(chunk));
          deps.onUsage?.(statsOf(chunk));
        }
      }
    },

    async complete(req: CompleteRequest): Promise<string> {
      return (await once(req)).message?.content ?? '';
    },

    async weigh(req: CompleteRequest): Promise<Weighed> {
      const reply = await once(req, true);
      return { text: reply.message?.content ?? '', tokens: oddsOf(reply.logprobs) };
    },

    // An empty generate with no keep-alive is Ollama's own way to drop a model from memory.
    async unload(): Promise<void> {
      const res = await post('/api/generate', { model, keep_alive: 0 });
      if (!res.ok) throw await httpError(res);
      await res.body?.cancel();
    },

    // Asked at most once per provider, and only when an image is about to be sent.
    acceptsImages: (signal) => (vision ??= ask(signal)),
  };
}
