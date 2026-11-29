/**
 * The chat-completions wire format, shared by every provider that speaks it (OpenAI, and
 * Ollama's `/v1` endpoint). A vendor module only supplies the client, model and where it runs.
 */

import type OpenAI from 'openai';
import type { ChatCompletionTool } from 'openai/resources/chat/completions';
import type { CompleteRequest, Provider, StreamEvent, StreamRequest } from '../client.js';
import type { ToolSchema } from '../../prompt/types.js';

export function toOpenAITools(schemas: readonly ToolSchema[]): ChatCompletionTool[] {
  return schemas.map((s) => ({
    type: 'function',
    function: { name: s.name, description: s.description, parameters: s.parameters },
  }));
}

export function chatCompletionsProvider(opts: {
  id: string;
  client: OpenAI;
  model: string;
  remote: boolean;
}): Provider {
  const { client, model } = opts;
  return {
    id: opts.id,
    model,
    remote: opts.remote,

    async *stream(req: StreamRequest): AsyncGenerator<StreamEvent> {
      const tools = toOpenAITools(req.tools);
      const stream = await client.chat.completions.create(
        {
          model,
          messages: [{ role: 'system', content: req.system }, ...req.messages],
          stream: true,
          ...(tools.length > 0 ? { tools } : {}),
        },
        req.signal ? { signal: req.signal } : {},
      );

      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta;
        if (!delta) continue;
        if (delta.content) yield { type: 'text', text: delta.content };
        for (const tc of delta.tool_calls ?? []) {
          yield {
            type: 'tool_call',
            index: tc.index,
            ...(tc.id !== undefined ? { id: tc.id } : {}),
            ...(tc.function?.name !== undefined ? { name: tc.function.name } : {}),
            argsDelta: tc.function?.arguments ?? '',
          };
        }
      }
    },

    async complete(req: CompleteRequest): Promise<string> {
      const res = await client.chat.completions.create(
        {
          model: req.model ?? model,
          messages: [
            { role: 'system', content: req.system },
            { role: 'user', content: req.user },
          ],
          stream: false,
          temperature: req.temperature,
          max_tokens: req.maxTokens,
        },
        req.signal ? { signal: req.signal } : {},
      );
      return res.choices[0]?.message?.content ?? '';
    },
  };
}
