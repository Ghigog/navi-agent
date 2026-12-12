/**
 * The provider seam.
 *
 * The agent loop, sentiment and summary talk to this small interface and nothing else; each
 * vendor's wire format lives in its own module under `providers/`. Ollama is the daily driver
 * and must work with no cloud account and no network beyond localhost (ADR 0001); cloud
 * vendors sit behind the same seam. Adding one is a module plus an entry in
 * `shared/providers.ts`.
 *
 * The history type stays the chat-completions message shape so `conversation.ts` and its
 * transcript do not change; each module translates from it.
 */

import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { ToolSchema } from '../prompt/types.js';

export type { ChatCompletionMessageParam };

export interface StreamRequest {
  system: string;
  messages: ChatCompletionMessageParam[];
  tools: ToolSchema[];
  signal?: AbortSignal;
  /** Called once with the reply's counters, by providers that report them (Ollama only). */
  onStats?: (stats: StreamStats) => void;
}

/** What a finished reply cost. Durations are in nanoseconds; an absent field was not reported. */
export interface StreamStats {
  promptEvalCount?: number;
  promptEvalDuration?: number;
  loadDuration?: number;
  evalCount?: number;
  evalDuration?: number;
}

/** Vendor-neutral stream events. Tool-call fragments are reassembled by `index` in the loop. */
export type StreamEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; index: number; id?: string; name?: string; argsDelta: string };

export interface CompleteRequest {
  system: string;
  user: string;
  /** Overrides the provider's own model, e.g. a small fast one for classification. */
  model?: string;
  temperature: number;
  maxTokens: number;
  signal?: AbortSignal;
}

/** One candidate for a token of a reply, and how likely the model held it (0 to 1). */
export interface TokenOdds {
  token: string;
  p: number;
}

/** A reply and, for each token of it, the likeliest candidates. `tokens` is empty when none were reported. */
export interface Weighed {
  text: string;
  tokens: TokenOdds[][];
}

export interface Provider {
  id: string;
  model: string;
  /** True when requests leave the machine. The UI says so; the user should never be unsure. */
  remote: boolean;
  stream(req: StreamRequest): AsyncIterable<StreamEvent>;
  /** One non-streamed reply, resolved to its text. */
  complete(req: CompleteRequest): Promise<string>;
  /**
   * `complete`, with how sure the model was of each token: what a one-word read needs to be a
   * number instead of a word. Only where the vendor reports it (Ollama); a caller without it has
   * the word alone. Used by the replay script's measurements only: on `gemma4:e2b` the numbers
   * sit at 0 or 1 and add nothing to the word (emotions.md §11).
   */
  weigh?(req: CompleteRequest): Promise<Weighed>;
  /**
   * Whether the active model can take image input. Left out, it is treated as true, so a
   * provider only implements this when it can know otherwise.
   */
  acceptsImages?(signal?: AbortSignal): Promise<boolean>;
  /** Frees the memory a local model holds, until it is next asked for. Only where that means something (Ollama). */
  unload?(): Promise<void>;
}

export { createProvider } from './providers/index.js';
