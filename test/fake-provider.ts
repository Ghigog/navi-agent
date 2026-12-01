import type { ChatCompletionMessageParam, CompleteRequest, Provider, StreamEvent, StreamRequest } from '../src/agent/client.js';

/** What a stream call carried, as it was at the time (the loop mutates its history after). */
export interface RecordedStream {
  system: string;
  messages: ChatCompletionMessageParam[];
  /** Names of the tools offered natively with the request. */
  tools: string[];
  /** The request in chat-completions order: the system message, then the history. */
  body: { messages: ChatCompletionMessageParam[] };
}

export const textEvent = (text: string): StreamEvent => ({ type: 'text', text });

export const toolCallEvent = (name: string, args = '{}', id = 'c1'): StreamEvent => ({
  type: 'tool_call',
  index: 0,
  id,
  name,
  argsDelta: args,
});

/**
 * A Provider with no network. `turns` is one list of events per `stream` call; `stream` replaces
 * that when a test needs control over timing; `complete` answers the non-streamed calls.
 */
export function fakeProvider(
  opts: {
    turns?: StreamEvent[][];
    stream?: (req: StreamRequest, call: number) => AsyncIterable<StreamEvent>;
    complete?: (req: CompleteRequest) => Promise<string>;
    model?: string;
    remote?: boolean;
    acceptsImages?: () => Promise<boolean>;
  } = {},
) {
  const streams: RecordedStream[] = [];
  const completes: CompleteRequest[] = [];
  let n = 0;
  const provider: Provider = {
    id: 'fake',
    model: opts.model ?? 'm',
    remote: opts.remote ?? false,
    ...(opts.acceptsImages ? { acceptsImages: opts.acceptsImages } : {}),
    stream(req) {
      const messages = structuredClone(req.messages);
      streams.push({
        system: req.system,
        messages,
        tools: req.tools.map((t) => t.name),
        body: { messages: [{ role: 'system', content: req.system }, ...messages] },
      });
      const call = n++;
      if (opts.stream) return opts.stream(req, call);
      const events = opts.turns?.[call] ?? [];
      return (async function* () {
        for (const e of events) yield e;
      })();
    },
    complete: async (req) => {
      completes.push(req);
      return opts.complete ? opts.complete(req) : '';
    },
  };
  return { provider, streams, completes };
}
