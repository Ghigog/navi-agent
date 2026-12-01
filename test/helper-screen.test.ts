/**
 * `element_at` and `ocr` through the real client (NAV-159), against a fake `navi-helper`: a real
 * child process speaking the real line protocol, so framing and decoding are exercised too.
 */

import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

const bin = vi.hoisted(() => ({ dir: '' }));
vi.mock('../src/main/exec.js', () => ({ binDir: () => bin.dir }));

const { startHelper, parseElementAtResult, parseOcrResult } = await import('../src/main/helper.js');

bin.dir = mkdtempSync(join(tmpdir(), 'navi-fake-helper-'));
const requestsFile = join(bin.dir, 'requests.jsonl');
const replyFile = join(bin.dir, 'reply.json');

// Logs each request, then answers it with whatever `reply.json` says. The reply is written in two
// pieces split inside a multi-byte character, which is what a large result can do over a pipe.
writeFileSync(
  join(bin.dir, 'navi-helper'),
  `#!/usr/bin/env node
const fs = require('node:fs');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  fs.appendFileSync(${JSON.stringify(requestsFile)}, line + '\\n');
  const reply = JSON.parse(fs.readFileSync(${JSON.stringify(replyFile)}, 'utf8'));
  const out = Buffer.from(JSON.stringify({ id: JSON.parse(line).id, ...reply }) + '\\n');
  const accent = out.indexOf(0xc3);
  if (accent === -1) return process.stdout.write(out);
  process.stdout.write(out.subarray(0, accent + 1));
  setTimeout(() => process.stdout.write(out.subarray(accent + 1)), 30);
});
`,
);
chmodSync(join(bin.dir, 'navi-helper'), 0o755);

let helper: ReturnType<typeof startHelper> | null = null;
const replyWith = (reply: Record<string, unknown>) => {
  writeFileSync(replyFile, JSON.stringify(reply));
  writeFileSync(requestsFile, '');
  helper = startHelper();
  return helper;
};
const sent = () => JSON.parse(readFileSync(requestsFile, 'utf8').trim()) as { op: string; params: unknown };

afterEach(() => helper?.stop());
afterAll(() => rmSync(bin.dir, { recursive: true, force: true }));

const frame = { x: -1440, y: 22.5, width: 120, height: 18 };
const button = {
  role: 'button',
  title: 'Save',
  value: null,
  description: 'Saves the file',
  frame,
  app: { bundleId: 'com.example.editor', name: 'Editor' },
  window: { title: 'Untitled', frame: { x: -1500, y: 0, width: 800, height: 600 } },
};
const secure = { role: 'secureField', frame };
const found = { element: button, neighbours: [secure, { ...button, role: 'text', title: null, value: 'Café', window: null, app: null }] };
const read = {
  space: 'screen',
  bounds: { x: 0, y: 0, width: 400, height: 300 },
  lines: [{ text: 'Déjà vu', frame: { x: 10, y: 12, width: 60, height: 14 }, confidence: 0.5 }],
  withheld: 2,
};

describe('elementAt', () => {
  it('sends the query and returns the typed result', async () => {
    const h = replyWith({ ok: true, result: found });
    await expect(h.elementAt({ x: -1400, y: 30, radius: 80, deny: ['com.apple.terminal'] })).resolves.toEqual(found);
    expect(sent()).toMatchObject({ op: 'element_at', params: { x: -1400, y: 30, radius: 80, deny: ['com.apple.terminal'] } });
  });

  it('accepts nothing under the point', async () => {
    const empty = { element: null, neighbours: [] };
    await expect(replyWith({ ok: true, result: empty }).elementAt({ x: 0, y: 0, radius: 0, deny: [] })).resolves.toEqual(empty);
  });

  it("passes on the helper's refusal with its code", async () => {
    const h = replyWith({ ok: false, error: 'Terminal is on the deny list and is not read.', code: 'app_denied' });
    await expect(h.elementAt({ x: 0, y: 0, radius: 10, deny: ['Terminal'] })).rejects.toMatchObject({ code: 'app_denied' });
  });

  it('rejects a malformed result from the process', async () => {
    const h = replyWith({ ok: true, result: { element: button } });
    await expect(h.elementAt({ x: 0, y: 0, radius: 10, deny: [] })).rejects.toMatchObject({
      name: 'HelperOpError',
      code: 'bad_result',
    });
  });

  it.each([
    ['no result', undefined],
    ['neighbours that are not a list', { element: null, neighbours: {} }],
    ['an unknown role', { element: { ...button, role: 'AXButton' }, neighbours: [] }],
    ['a missing frame', { element: { ...button, frame: undefined }, neighbours: [] }],
    ['a frame of strings', { element: { ...button, frame: { ...frame, x: '1' } }, neighbours: [] }],
    ['a negative size', { element: { ...button, frame: { ...frame, width: -1 } }, neighbours: [] }],
    ['a missing title key', { element: { ...button, title: undefined }, neighbours: [] }],
    ['a numeric value', { element: { ...button, value: 1 }, neighbours: [] }],
    ['an app without a bundle id', { element: { ...button, app: { name: 'Editor' } }, neighbours: [] }],
    ['a bad neighbour', { element: null, neighbours: [button, { role: 'button' }] }],
  ])('rejects %s', (_name, result) => {
    expect(() => parseElementAtResult(result)).toThrow(/malformed element_at result/);
  });

  it.each([
    ['a value', { value: 'hunter2' }],
    ['a null value', { value: null }],
    ['a title', { title: 'Password' }],
    ['a description', { description: 'hunter2' }],
  ])('rejects a secure field carrying %s, without repeating it', (_name, extra) => {
    for (const result of [
      { element: { ...secure, ...extra }, neighbours: [] },
      { element: null, neighbours: [{ ...button, ...secure, ...extra }] },
    ]) {
      expect(() => parseElementAtResult(result)).toThrow(/malformed/);
      expect(() => parseElementAtResult(result)).not.toThrow(/hunter2/);
    }
  });
});

describe('ocr', () => {
  it('reads a screen region, keeping text that arrives split mid-character', async () => {
    const h = replyWith({ ok: true, result: read });
    const rect = { x: 0, y: 0, width: 400, height: 300 };
    await expect(h.ocr({ rect, deny: [] })).resolves.toEqual(read);
    expect(sent()).toMatchObject({ op: 'ocr', params: { rect, deny: [] } });
  });

  it('reads an image file', async () => {
    const result = { ...read, space: 'image', withheld: 0 };
    const h = replyWith({ ok: true, result });
    await expect(h.ocr({ imagePath: '/tmp/crop.png', frame: read.bounds, deny: ['Vault'] })).resolves.toEqual(result);
    expect(sent()).toMatchObject({ op: 'ocr', params: { imagePath: '/tmp/crop.png', frame: read.bounds, deny: ['Vault'] } });
  });

  it("passes on the helper's refusal with its code", async () => {
    const h = replyWith({ ok: false, error: 'Screen Recording is not granted.', code: 'capture_denied' });
    await expect(h.ocr({ rect: read.bounds, deny: [] })).rejects.toMatchObject({ code: 'capture_denied' });
  });

  it('rejects a malformed result from the process', async () => {
    const h = replyWith({ ok: true, result: { lines: 'none' } });
    await expect(h.ocr({ rect: read.bounds, deny: [] })).rejects.toMatchObject({ code: 'bad_result' });
  });

  const line = read.lines[0]!;
  it.each([
    ['no result', null],
    ['an unknown space', { ...read, space: 'pixels' }],
    ['no bounds', { ...read, bounds: undefined }],
    ['no withheld count', { ...read, withheld: undefined }],
    ['a fractional withheld count', { ...read, withheld: 0.5 }],
    ['lines that are not a list', { ...read, lines: {} }],
    ['a line without text', { ...read, lines: [{ ...line, text: undefined }] }],
    ['a line without a frame', { ...read, lines: [{ ...line, frame: null }] }],
    ['a confidence above one', { ...read, lines: [{ ...line, confidence: 1.2 }] }],
    ['a confidence that is text', { ...read, lines: [{ ...line, confidence: 'high' }] }],
  ])('rejects %s', (_name, result) => {
    expect(() => parseOcrResult(result)).toThrow(/malformed ocr result/);
  });
});
