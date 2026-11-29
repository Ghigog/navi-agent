import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../src/core/runtime.js';
import { createEmotionStore } from '../src/core/stores/index.js';
import type { Runner } from '../src/main/voice.js';
import { DEFAULTS } from '../src/shared/settings.js';
import type { SurfaceFrame } from '../src/shared/protocol.js';
import { createBotApi } from '../src/telegram/bot-api.js';
import { CANT_HEAR_TEXT } from '../src/telegram/media.js';
import { createTelegramSurface, type TelegramSurface } from '../src/telegram/surface.js';
import { fakeProvider, textEvent } from './fake-provider.js';
import { startFakeTelegram, type FakeTelegram } from './fake-telegram.js';

const OWNER = 4242;
let fake: FakeTelegram;
let dir: string;
let running: TelegramSurface[];

beforeEach(async () => {
  fake = await startFakeTelegram();
  dir = mkdtempSync(join(tmpdir(), 'navi-telegram-media-'));
  running = [];
});
afterEach(async () => {
  await Promise.all(running.map((s) => s.stop()));
  await fake.close();
  rmSync(dir, { recursive: true, force: true });
});

const PATHS = { whisper: '/bin/whisper-cli', model: '/bin/model.bin', ffmpeg: '/usr/bin/ffmpeg' };

function fakeRunner(whisperOut: string): { runner: Runner; commands: string[] } {
  const commands: string[] = [];
  return {
    commands,
    runner: {
      async run(command) {
        commands.push(command);
        return { code: 0, stdout: command === PATHS.whisper ? whisperOut : '', stderr: '' };
      },
    },
  };
}

function setup(over: { runner?: Runner; present?: boolean } = {}) {
  const tg = createTelegramSurface({
    api: createBotApi({ token: fake.token, baseUrl: fake.url }),
    allowedUserId: OWNER,
    dataDir: dir,
    media: {
      ...(over.runner ? { runner: over.runner } : {}),
      paths: () => PATHS,
      exists: () => over.present ?? true,
    },
  });
  running.push(tg);
  const sent: SurfaceFrame[] = [];
  tg.surface.onFrame((f) => sent.push(f));
  tg.start();
  return { tg, sent };
}

const chat = { id: OWNER, type: 'private' };

describe('telegram photos', () => {
  it('sends the largest size as one jpeg image with the caption as text', async () => {
    const { sent } = setup();
    const bytes = new Uint8Array([0xff, 0xd8, 1, 2, 3]);
    const big = fake.addFile(bytes, 'photos/big.jpg');
    const small = fake.addFile(new Uint8Array([9]), 'photos/small.jpg');
    fake.queueUpdate({
      message: {
        message_id: 1, from: { id: OWNER }, chat, caption: 'what is this?',
        photo: [{ file_id: small, width: 90, height: 90 }, { file_id: big, width: 1280, height: 960 }],
      },
    });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const frame = sent[0] as Extract<SurfaceFrame, { t: 'send' }>;
    expect(frame.text).toBe('what is this?');
    expect(frame.images).toHaveLength(1);
    expect(frame.images![0]!.mime).toBe('image/jpeg');
    expect(Buffer.from(frame.images![0]!.data, 'base64')).toEqual(Buffer.from(bytes));
  });
});

describe('telegram voice notes', () => {
  it('converts with ffmpeg, transcribes with whisper, and sends the cleaned transcript', async () => {
    const { runner, commands } = fakeRunner('whisper_init_from_file: loading\nsystem_info: n_threads = 4\n remind me at five\n[BLANK_AUDIO]\n');
    const { sent } = setup({ runner });
    fake.queueUpdate({ message: { message_id: 1, from: { id: OWNER }, chat, voice: { file_id: fake.addFile('ogg'), duration: 2 } } });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ t: 'send', text: 'remind me at five' });
    expect(commands).toEqual([PATHS.ffmpeg, PATHS.whisper]);
  });

  it('tells her she could not hear it when whisper is missing, and she answers in the chat', async () => {
    const { runner, commands } = fakeRunner('never used');
    const { provider } = fakeProvider({ turns: [[textEvent("Sorry, I can't hear voice notes yet.")]] });
    const runtime = createRuntime({
      settings: () => DEFAULTS,
      createProvider: () => provider,
      registry: { schemas: () => [], run: () => { throw new Error('no tools'); } } as never,
      emotion: createEmotionStore(dir),
      memory: { recall: () => ({ lines: [], used: [] }), used: () => {}, episode: () => {}, prefer: () => {} },
    });
    const { tg } = setup({ runner, present: false });
    runtime.onSurface(tg.surface);
    fake.queueUpdate({ message: { message_id: 1, from: { id: OWNER }, chat, voice: { file_id: fake.addFile('ogg'), duration: 2 } } });
    await vi.waitFor(() => expect(fake.callsTo('editMessageText').at(-1)?.params.text).toMatch(/^Sorry, I can't hear/), { timeout: 5000 });
    expect(commands).toEqual([]);
  }, 10_000);

  it('also says so when whisper returns nothing', async () => {
    const { runner } = fakeRunner('[BLANK_AUDIO]');
    const { sent } = setup({ runner });
    fake.queueUpdate({ message: { message_id: 1, from: { id: OWNER }, chat, voice: { file_id: fake.addFile('ogg'), duration: 1 } } });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ t: 'send', text: CANT_HEAR_TEXT });
  });
});
