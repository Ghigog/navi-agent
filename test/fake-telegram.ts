/**
 * A scripted fake of the Telegram Bot API on a loopback port (127.0.0.1:0). Serves
 * /bot<token>/<method> and /file/bot<token>/<path>, queues updates for getUpdates, records every
 * call in order, assigns message ids, and can fail the next call of a method. Nothing leaves the machine.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TelegramUpdate } from '../src/telegram/bot-api.js';

export interface FakeCall { method: string; params: Record<string, any> }

export interface FakeTelegram {
  readonly url: string;
  readonly token: string;
  /** Every Bot API call received, in order, with its parameters. */
  readonly calls: FakeCall[];
  callsTo(method: string): FakeCall[];
  /** Queue an update (update_id is assigned); wakes a held getUpdates. Returns the update. */
  queueUpdate(update: Omit<TelegramUpdate, 'update_id'>): TelegramUpdate;
  /** Fail the next call of `method` with Telegram's error shape. */
  failNext(method: string, error_code: number, description: string, retry_after?: number): void;
  /** Register downloadable bytes; returns the file_id. */
  addFile(bytes: Uint8Array | string, filePath?: string): string;
  close(): Promise<void>;
}

export async function startFakeTelegram(token = '123456:fake-token-ABC'): Promise<FakeTelegram> {
  const calls: FakeCall[] = [];
  const updates: TelegramUpdate[] = [];
  const failures = new Map<string, { error_code: number; description: string; retry_after?: number | undefined }[]>();
  const files = new Map<string, { path: string; bytes: Buffer }>();
  const waiters = new Set<() => void>();
  let nextUpdateId = 1;
  let nextMessageId = 1;
  let nextFile = 1;

  const wake = () => { for (const w of [...waiters]) w(); };
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  async function readBody(req: IncomingMessage): Promise<Record<string, any>> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const text = Buffer.concat(chunks).toString();
    return text ? JSON.parse(text) : {};
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const fileBase = `/file/bot${token}/`;
    if (url.pathname.startsWith(fileBase)) {
      const path = url.pathname.slice(fileBase.length);
      const file = [...files.values()].find((f) => f.path === path);
      if (!file) return json(res, 404, { ok: false, error_code: 404, description: 'Not Found' });
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      return void res.end(file.bytes);
    }
    const apiBase = `/bot${token}/`;
    if (!url.pathname.startsWith(apiBase)) return json(res, 401, { ok: false, error_code: 401, description: 'Unauthorized' });
    const method = url.pathname.slice(apiBase.length);
    const params = await readBody(req);
    calls.push({ method, params });

    const failure = failures.get(method)?.shift();
    if (failure) {
      const { retry_after, ...rest } = failure;
      return json(res, failure.error_code, { ok: false, ...rest, ...(retry_after ? { parameters: { retry_after } } : {}) });
    }

    switch (method) {
      case 'getUpdates': {
        const offset = Number(params.offset ?? 0);
        const timeoutMs = Number(params.timeout ?? 0) * 1000;
        const ready = () => updates.filter((u) => u.update_id >= offset);
        if (ready().length === 0 && timeoutMs > 0) {
          await new Promise<void>((resolve) => {
            const done = () => { clearTimeout(timer); waiters.delete(done); resolve(); };
            const timer = setTimeout(done, timeoutMs);
            waiters.add(done);
            res.on('close', done);
          });
        }
        return json(res, 200, { ok: true, result: res.destroyed ? [] : ready() });
      }
      case 'sendMessage':
        return json(res, 200, { ok: true, result: { message_id: nextMessageId++, chat: { id: params.chat_id }, text: params.text, date: 0 } });
      case 'editMessageText':
        return json(res, 200, { ok: true, result: { message_id: params.message_id, chat: { id: params.chat_id }, text: params.text, date: 0 } });
      case 'getFile': {
        const file = files.get(params.file_id);
        if (!file) return json(res, 400, { ok: false, error_code: 400, description: 'Bad Request: invalid file_id' });
        return json(res, 200, { ok: true, result: { file_id: params.file_id, file_size: file.bytes.length, file_path: file.path } });
      }
      case 'deleteMessage':
      case 'sendChatAction':
      case 'answerCallbackQuery':
      case 'setMessageReaction':
        return json(res, 200, { ok: true, result: true });
      default:
        return json(res, 404, { ok: false, error_code: 404, description: 'Not Found' });
    }
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((e) => json(res, 500, { ok: false, error_code: 500, description: String(e) }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;

  return {
    url: `http://127.0.0.1:${port}`,
    token,
    calls,
    callsTo: (m) => calls.filter((c) => c.method === m),
    queueUpdate(update) {
      const u = { ...update, update_id: nextUpdateId++ } as TelegramUpdate;
      updates.push(u);
      wake();
      return u;
    },
    failNext(method, error_code, description, retry_after) {
      const list = failures.get(method) ?? [];
      list.push({ error_code, description, retry_after });
      failures.set(method, list);
    },
    addFile(bytes, filePath) {
      const id = `file-${nextFile++}`;
      files.set(id, { path: filePath ?? `files/${id}.bin`, bytes: Buffer.from(bytes) });
      return id;
    },
    async close() {
      wake();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
