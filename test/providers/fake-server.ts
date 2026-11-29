import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** One request the server saw. */
export interface Recorded {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, any>;
}

/** What to answer with: SSE `data:` events for chat-completions, or a raw body. */
export type Reply = { sse: unknown[] } | { raw: string; status?: number; contentType?: string };

export interface FakeServer {
  /** `http://127.0.0.1:<port>` */
  url: string;
  requests: Recorded[];
  close(): Promise<void>;
}

/**
 * A loopback-only HTTP server that records each request and replays one scripted reply per call
 * (the last repeats when `repeatLast` is set). Nothing leaves 127.0.0.1 and no key is real.
 */
export async function startFakeServer(script: Reply[], opts: { repeatLast?: boolean } = {}): Promise<FakeServer> {
  const requests: Recorded[] = [];
  let n = 0;

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      requests.push({
        method: req.method ?? '',
        path: req.url ?? '',
        headers: req.headers,
        body: text === '' ? {} : JSON.parse(text),
      });

      const index = opts.repeatLast ? Math.min(n, script.length - 1) : n;
      n++;
      const reply = script[index];
      if (reply === undefined) {
        res.writeHead(500).end('no scripted reply');
      } else if ('sse' in reply) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const event of reply.sse) res.write(`data: ${JSON.stringify(event)}\n\n`);
        res.end('data: [DONE]\n\n');
      } else {
        res.writeHead(reply.status ?? 200, { 'content-type': reply.contentType ?? 'application/json' }).end(reply.raw);
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** Chat-completions chunks for text delivered in the given pieces. */
export const textReply = (...pieces: string[]): Reply => ({
  sse: pieces.map((content) => ({ choices: [{ delta: { content } }] })),
});

/** A tool call whose arguments arrive split over the given fragments. */
export const toolCallReply = (name: string, fragments: string[], id = 'call_1'): Reply => ({
  sse: fragments.map((arguments_, i) => ({
    choices: [
      {
        delta: {
          tool_calls: [
            { index: 0, ...(i === 0 ? { id, type: 'function' } : {}), function: { ...(i === 0 ? { name } : {}), arguments: arguments_ } },
          ],
        },
      },
    ],
  })),
});
