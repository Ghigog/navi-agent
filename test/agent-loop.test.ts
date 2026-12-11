import { describe, expect, it, vi } from 'vitest';
import type { ChatCompletionMessageParam, Provider, StreamEvent } from '../src/agent/client.js';
import { ANSWER_IN_WORDS, checkRequest, DEFAULT_MAX_ITERATIONS, opensWithToolName, parseToolArgs, run } from '../src/agent/loop.js';
import { toOpenAITools } from '../src/agent/providers/chat-completions.js';
import type { ToolSchema } from '../src/prompt/types.js';
import { ToolRegistry, type Tool } from '../src/agent/tools.js';

type Script = StreamEvent[];

function textChunks(text: string): Script {
  return [...text].map((c) => ({ type: 'text', text: c }));
}

function toolCallChunks(name: string, args: string, id = 'call_1'): Script {
  // Arguments arrive split across events, which is what the loop has to reassemble.
  const cut = Math.ceil(args.length / 2);
  return [
    { type: 'tool_call', index: 0, id, name, argsDelta: args.slice(0, cut) },
    { type: 'tool_call', index: 0, argsDelta: args.slice(cut) },
  ];
}

interface Call {
  system: string;
  messages: ChatCompletionMessageParam[];
  tools: ToolSchema[];
}

/** A provider that replays a scripted list of turns, one per stream call. */
function fakeProvider(
  turns: Script[],
  acceptsImages?: () => Promise<boolean>,
): { provider: Provider; calls: Call[] } {
  const calls: Call[] = [];
  let n = 0;
  const provider: Provider = {
    id: 'fake',
    model: 'llama3.2:3b',
    remote: false,
    async *stream(req) {
      calls.push(structuredClone({ system: req.system, messages: req.messages, tools: req.tools }));
      for (const e of turns[n++] ?? []) yield e;
    },
    complete: async () => '',
    ...(acceptsImages ? { acceptsImages } : {}),
  };
  return { provider, calls };
}

function registryWith(...tools: Tool[]): ToolRegistry {
  const r = new ToolRegistry();
  for (const t of tools) r.register(t);
  return r;
}

const echoTool = (impl?: (a: Record<string, unknown>) => Promise<{ content: string; isError?: boolean }>): Tool => ({
  schema: {
    name: 'capture_near_cursor',
    description: 'Take a cropped screenshot centred on the cursor.',
    parameters: { type: 'object', properties: { reason: { type: 'string', description: 'why' } }, required: ['reason'] },
  },
  run: impl ?? (async (a) => ({ content: `captured: ${JSON.stringify(a)}` })),
});

const base = { systemPrompt: 'sys', messages: [] as never[] };

describe('streaming text', () => {
  it('passes deltas through verbatim and unbuffered (NAV-84, NAV-86)', async () => {
    const { provider } = fakeProvider([textChunks('hi there')]);
    const seen: string[] = [];
    const result = await run({ ...base, provider, registry: registryWith(), events: { onText: (d) => seen.push(d) } });

    expect(result.text).toBe('hi there');
    // Every chunk surfaced individually — nothing held back to scan for control tags.
    expect(seen.join('')).toBe('hi there');
    expect(seen.length).toBe('hi there'.length);
  });

  it('does not treat text that looks like an old control tag as control flow', async () => {
    // The Godot build parsed these out of the live stream, so a model merely *mentioning*
    // one triggered it. Here they are ordinary characters.
    const prose = 'The old build used [CONTINUE] and <scratchpad> tags.';
    const { provider } = fakeProvider([textChunks(prose)]);
    const result = await run({ ...base, provider, registry: registryWith() });
    expect(result.text).toBe(prose);
  });
});

describe('tool calling', () => {
  it('reassembles arguments split across chunks and runs the tool', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const { provider } = fakeProvider([
      toolCallChunks('capture_near_cursor', '{"reason":"user asked what is here"}'),
      textChunks('It is a terminal.'),
    ]);
    const result = await run({
      ...base,
      provider,
      registry: registryWith(
        echoTool(async (a) => {
          seen.push(a);
          return { content: 'ok' };
        }),
      ),
    });

    expect(seen).toEqual([{ reason: 'user asked what is here' }]);
    expect(result.text).toBe('It is a terminal.');
    expect(result.exhausted).toBe(false);
  });

  it('feeds the tool result back as a tool message tied to the call id', async () => {
    const { provider } = fakeProvider([
      toolCallChunks('capture_near_cursor', '{"reason":"r"}', 'call_abc'),
      textChunks('done'),
    ]);
    const result = await run({ ...base, provider, registry: registryWith(echoTool()) });

    const toolMsg = result.messages.find((m) => m.role === 'tool');
    expect(toolMsg).toMatchObject({ tool_call_id: 'call_abc' });
  });

  it('reports a hallucinated tool name back to the model instead of aborting', async () => {
    const { provider } = fakeProvider([toolCallChunks('summon_a_pony', '{}'), textChunks('sorry')]);
    const result = await run({ ...base, provider, registry: registryWith(echoTool()) });

    const toolMsg = result.messages.find((m) => m.role === 'tool');
    expect(String(toolMsg?.content)).toContain('No tool named "summon_a_pony"');
    expect(result.text).toBe('sorry');
  });

  it('turns malformed argument JSON into a correctable tool error', async () => {
    // Small local models emit broken JSON often enough that this cannot be fatal.
    const ran = vi.fn();
    const { provider } = fakeProvider([toolCallChunks('capture_near_cursor', '{"reason": '), textChunks('retrying')]);
    const result = await run({
      ...base,
      provider,
      registry: registryWith(echoTool(async (a) => { ran(a); return { content: 'ok' }; })),
    });

    expect(ran).not.toHaveBeenCalled();
    expect(String(result.messages.find((m) => m.role === 'tool')?.content)).toContain('Could not read the arguments');
  });

  it('surfaces a throwing tool as an error result rather than crashing the turn', async () => {
    const { provider } = fakeProvider([toolCallChunks('capture_near_cursor', '{"reason":"r"}'), textChunks('that failed')]);
    const ends: Array<[string, boolean]> = [];
    const result = await run({
      ...base,
      provider,
      registry: registryWith(echoTool(async () => { throw new Error('screen recording permission denied'); })),
      events: { onToolEnd: (n, ok) => ends.push([n, ok]) },
    });

    expect(ends).toEqual([['capture_near_cursor', false]]);
    expect(String(result.messages.find((m) => m.role === 'tool')?.content)).toContain('permission denied');
  });
});

describe('bounds', () => {
  it('stops after maxIterations and says so rather than looping forever', async () => {
    const turns = Array.from({ length: 10 }, () => toolCallChunks('capture_near_cursor', '{"reason":"again"}'));
    const { provider, calls } = fakeProvider(turns);
    const result = await run({ ...base, provider, registry: registryWith(echoTool()), maxIterations: 3 });

    expect(result.exhausted).toBe(true);
    expect(calls.length).toBe(3);
  });

  it('defaults to a bounded number of iterations', () => {
    expect(DEFAULT_MAX_ITERATIONS).toBeGreaterThan(1);
    expect(DEFAULT_MAX_ITERATIONS).toBeLessThan(20);
  });
});

describe('no substring routing (NAV-83)', () => {
  it('sends every tool to the model and preselects none, whatever the user typed', async () => {
    // "here", "find", "move", "app" and "chat" each forced a skill in the Godot build before
    // the model was consulted. Here the prompt text has no influence on what is offered.
    const { provider, calls } = fakeProvider([textChunks('ok')]);
    await run({
      ...base,
      provider,
      messages: [{ role: 'user', content: 'what is this here? find the app and move the chat' }],
      registry: registryWith(echoTool()),
    });

    // Every registered tool is offered, with no forced choice: the model decides.
    expect(calls[0]!.tools.map((t) => t.name)).toEqual(['capture_near_cursor']);
  });

  it('omits the tools field entirely when nothing is registered', async () => {
    const { provider, calls } = fakeProvider([textChunks('ok')]);
    await run({ ...base, provider, registry: registryWith() });
    expect(calls[0]!.tools).toEqual([]);
  });
});

describe('act_on_ui waits for a look (NAV-174)', () => {
  const named = (name: string, ran: string[]): Tool => ({
    schema: { name, description: name, parameters: { type: 'object', properties: {}, required: [] } },
    run: async () => { ran.push(name); return { content: `${name} ok` }; },
  });

  it('is not offered, and not run, until a look has run this turn', async () => {
    const ran: string[] = [];
    const { provider, calls } = fakeProvider([
      toolCallChunks('act_on_ui', '{"op":"type","text":"hi"}'),
      toolCallChunks('look', '{"where":"window"}'),
      toolCallChunks('act_on_ui', '{"op":"click","handle":"h1"}'),
      textChunks('Clicked it.'),
    ]);
    const result = await run({ ...base, provider, registry: registryWith(named('look', ran), named('act_on_ui', ran)) });

    expect(calls.map((c) => c.tools.map((t) => t.name))).toEqual([['look'], ['look'], ['look', 'act_on_ui'], ['look', 'act_on_ui']]);
    expect(ran).toEqual(['look', 'act_on_ui']);
    expect(String(result.messages.find((m) => m.role === 'tool')?.content)).toContain('Nothing was done');
  });

  it('stays held back after a look that failed', async () => {
    const { provider, calls } = fakeProvider([toolCallChunks('look', '{}'), textChunks('I could not see.')]);
    const failing: Tool = { ...named('look', []), run: async () => ({ content: 'blocked', isError: true }) };
    await run({ ...base, provider, registry: registryWith(failing, named('act_on_ui', [])) });
    expect(calls[1]!.tools.map((t) => t.name)).toEqual(['look']);
  });
});

describe('helpers', () => {
  it('parses an empty argument string as no arguments', () => {
    expect(parseToolArgs('')).toEqual({ ok: true, args: {} });
  });

  it('rejects a JSON array as arguments', () => {
    expect(parseToolArgs('[1,2]').ok).toBe(false);
  });

  it('converts schemas to the function-tool shape', () => {
    const [tool] = toOpenAITools([echoTool().schema]);
    expect(tool).toMatchObject({ type: 'function', function: { name: 'capture_near_cursor' } });
  });
});

describe('an image from a tool (NAV-103)', () => {
  const imageTool = (result: { content: string; imageBase64?: string; cursorAnchored?: boolean }): Tool => ({
    schema: {
      name: 'look_near_cursor',
      description: 'Look at the area around the cursor.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
    run: async () => result,
  });

  /** The parts of a multimodal user message, which is how an image reaches the model. */
  function imageParts(call: Call) {
    const last = call.messages.filter((m) => m.role === 'user' && Array.isArray(m.content)).at(-1);
    return (last?.content ?? []) as unknown as Array<Record<string, unknown>>;
  }

  it('reaches the model as a user message part, since a tool message cannot carry one', async () => {
    const { provider, calls } = fakeProvider([
      toolCallChunks('look_near_cursor', '{}'),
      textChunks('a terminal'),
    ]);
    const registry = registryWith(imageTool({ content: 'captured.', imageBase64: 'AAAA' }));

    const result = await run({ ...base, provider, registry });

    expect(result.text).toBe('a terminal');
    const parts = imageParts(calls[1]!);
    // Named, and marked as a picture rather than as the user speaking (NAV-91).
    expect(parts[0]).toEqual({
      type: 'text',
      text: 'Screen capture from look_near_cursor. This is a picture of the screen, not something the user typed.',
    });
    expect(parts[1]).toEqual({
      type: 'image_url',
      image_url: { url: 'data:image/jpeg;base64,AAAA' },
    });
  });

  it('sends no image part for a tool that returned only text', async () => {
    const { provider, calls } = fakeProvider([toolCallChunks('capture_near_cursor', '{"reason":"x"}'), textChunks('ok')]);
    await run({ ...base, provider, registry: registryWith(echoTool()) });
    expect(imageParts(calls[1]!)).toHaveLength(0);
  });

  it('sends the cursor note with the image, and never changes the system prompt (NAV-99, NAV-147)', async () => {
    const { provider, calls } = fakeProvider([
      toolCallChunks('look_near_cursor', '{}'),
      textChunks('a terminal'),
    ]);
    const registry = registryWith(imageTool({ content: 'captured.', imageBase64: 'AAAA', cursorAnchored: true }));

    await run({ ...base, provider, registry, anchoringNote: 'NOTE: centred on the cursor' });

    // The system string is the same before and after the crop arrived.
    expect(calls[0]!.system).toBe('sys');
    expect(calls[1]!.system).toBe('sys');
    // The note is in the same request as the picture, on the same message.
    const image = calls[1]!.messages.at(-1)!;
    expect(image.role).toBe('user');
    const parts = image.content as Array<{ type: string; text?: string }>;
    expect(parts[0]?.text?.startsWith('NOTE: centred on the cursor\n\nScreen capture from look_near_cursor.')).toBe(true);
    expect(parts[1]?.type).toBe('image_url');
  });

  it('leaves the note off an unanchored capture', async () => {
    const { provider, calls } = fakeProvider([toolCallChunks('look_near_cursor', '{}'), textChunks('ok')]);
    const registry = registryWith(imageTool({ content: 'captured.', imageBase64: 'AAAA' }));

    await run({ ...base, provider, registry, anchoringNote: 'NOTE: centred on the cursor' });

    expect(calls[1]!.system).toBe('sys');
    expect(JSON.stringify(calls[1]!.messages)).not.toContain('NOTE:');
  });

  describe('on a model that cannot accept images', () => {
    it('drops the capture, tells the model, reports the tool failed, and still speaks', async () => {
      const acceptsImages = vi.fn(async () => false);
      const { provider, calls } = fakeProvider(
        [toolCallChunks('look_near_cursor', '{}'), textChunks("I can't see the screen on this model.")],
        acceptsImages,
      );
      const ended: Array<[string, boolean]> = [];
      const registry = registryWith(imageTool({ content: 'captured.', imageBase64: 'AAAA' }));

      const result = await run({ ...base, provider, registry, events: { onToolEnd: (n, ok) => ended.push([n, ok]) } });

      expect(result.text).toBe("I can't see the screen on this model.");
      expect(result.exhausted).toBe(false);
      expect(ended).toEqual([['look_near_cursor', false]]);
      expect(JSON.stringify(calls)).not.toContain('image_url');
      const tool = calls[1]!.messages.find((m) => m.role === 'tool');
      expect(tool?.content).toContain('llama3.2:3b');
      expect(tool?.content).toContain('cannot take in pictures');
      expect(acceptsImages).toHaveBeenCalledTimes(1);
    });

    it('does not ask when no image is produced', async () => {
      const acceptsImages = vi.fn(async () => false);
      const { provider } = fakeProvider([toolCallChunks('capture_near_cursor', '{"reason":"x"}'), textChunks('ok')], acceptsImages);
      await run({ ...base, provider, registry: registryWith(echoTool()) });
      expect(acceptsImages).not.toHaveBeenCalled();
    });

    it('offers the look tools anyway, since a look returns text (NAV-160), without asking', async () => {
      const acceptsImages = vi.fn(async () => false);
      const { provider, calls } = fakeProvider([textChunks('hi!')], acceptsImages);
      const registry = registryWith(imageTool({ content: 'captured.', imageBase64: 'AAAA' }), echoTool());
      await run({ ...base, provider, registry });
      const offered = (calls[0]!.tools ?? []).map((t: { name?: string; function?: { name: string } }) => t.function?.name ?? t.name);
      expect(offered).toContain('look_near_cursor');
      expect(offered).toContain('capture_near_cursor');
      expect(acceptsImages).not.toHaveBeenCalled();
    });

    it('keeps the text of a look whose picture is extra, dropping only the picture (NAV-160)', async () => {
      const acceptsImages = vi.fn(async () => false);
      const { provider, calls } = fakeProvider([toolCallChunks('look_near_cursor', '{}'), textChunks('a button')], acceptsImages);
      const ended: Array<[string, boolean]> = [];
      const registry = registryWith(imageTool({ content: 'e1 button', imageBase64: 'AAAA', imageOptional: true } as never));
      await run({ ...base, provider, registry, events: { onToolEnd: (n, ok) => ended.push([n, ok]) } });
      expect(ended).toEqual([['look_near_cursor', true]]);
      expect(JSON.stringify(calls)).not.toContain('image_url');
      expect(calls[1]!.messages.find((m) => m.role === 'tool')?.content).toBe('DONE.\ne1 button');
    });
  });

  it.each([['true', async () => true], ['absent', undefined]])(
    'still sends the image when acceptsImages is %s',
    async (_label, acceptsImages) => {
      const { provider, calls } = fakeProvider([toolCallChunks('look_near_cursor', '{}'), textChunks('ok')], acceptsImages);
      const ended: boolean[] = [];
      await run({
        ...base,
        provider,
        registry: registryWith(imageTool({ content: 'captured.', imageBase64: 'AAAA' })),
        events: { onToolEnd: (_n, ok) => ended.push(ok) },
      });
      expect(JSON.stringify(calls[1])).toContain('image_url');
      expect(ended).toEqual([true]);
    },
  );
});

describe('a tool call written out as text (small local models)', () => {
  const leaked = '{"name":"guide_through","parameters":{"steps":"[]"}}';

  it('never shows it, and asks again with no tools for a reply in words', async () => {
    const { provider, calls } = fakeProvider([textChunks(leaked), textChunks('Hey you!')]);
    const seen: string[] = [];
    const result = await run({ ...base, provider, registry: registryWith(echoTool()), events: { onText: (t) => seen.push(t) } });
    expect(seen.join('')).toBe('Hey you!');
    expect(result.text).toBe('Hey you!');
    expect(calls[1]!.tools ?? []).toEqual([]);
    expect(calls[1]!.system).toContain(ANSWER_IN_WORDS);
  });

  it('ends muddled with nothing said when it happens twice', async () => {
    const { provider, calls } = fakeProvider([textChunks(leaked), textChunks(leaked), textChunks('never asked for')]);
    const seen: string[] = [];
    const result = await run({ ...base, provider, registry: registryWith(echoTool()), events: { onText: (t) => seen.push(t) } });
    expect(seen).toEqual([]);
    expect(result).toMatchObject({ text: '', muddled: leaked, exhausted: false });
    expect(calls).toHaveLength(2);
  });

  it('still shows a reply that merely starts with a brace', async () => {
    const { provider } = fakeProvider([textChunks('{curly} is my favourite')]);
    const seen: string[] = [];
    const result = await run({ ...base, provider, registry: registryWith(echoTool()), events: { onText: (t) => seen.push(t) } });
    expect(seen.join('')).toBe('{curly} is my favourite');
    expect(result.text).toBe('{curly} is my favourite');
  });
});

describe('settled actions end the turn without a follow-up request', () => {
  const action = (result: { content: string; isError?: boolean; settled?: boolean }, changes = true): Tool => ({
    schema: { name: 'open_app', description: 'Open an app.', parameters: { type: 'object', properties: { name: { type: 'string', description: 'app' } }, required: ['name'] } },
    run: async () => result,
    changes: () => changes,
  });

  it('stops after a clean action, with the tool\'s words as what was settled', async () => {
    const { provider, calls } = fakeProvider([toolCallChunks('open_app', '{"name":"Terminal"}'), textChunks('There you go!')]);
    const actions: [string, boolean][] = [];
    const result = await run({
      provider, systemPrompt: 's', messages: [{ role: 'user', content: 'open a terminal' }],
      registry: registryWith(action({ content: 'A new Terminal window is open.', settled: true })),
      events: { onAction: (n, ok) => actions.push([n, ok]) },
    });
    expect(calls).toHaveLength(1);
    expect(result.text).toBe('');
    expect(result.settled).toBe('A new Terminal window is open.');
    expect(actions).toEqual([['open_app', true]]);
  });

  it('says something first when asked to announce, then acts, then stops', async () => {
    const { provider, calls } = fakeProvider([toolCallChunks('open_app', '{"name":"Terminal"}'), textChunks('On it, one terminal coming up.')]);
    const order: string[] = [];
    const result = await run({
      provider, systemPrompt: 's', messages: [{ role: 'user', content: 'open a terminal' }],
      registry: registryWith(action({ content: 'A new Terminal window is open.', settled: true })),
      announce: ['open_app'],
      events: { onText: (t) => { if (order.at(-1) !== 'said') order.push('said'); }, onAction: (n) => order.push(`did ${n}`) },
    });
    expect(order).toEqual(['said', 'did open_app']);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.tools).toEqual(calls[0]!.tools);
    expect(result.text).toBe('On it, one terminal coming up.');
    expect(result.settled).toBe('A new Terminal window is open.');
  });

  it('drops an announce that opens with a tool name, shows none of it, and hands her the call in words', async () => {
    const { provider, calls } = fakeProvider([toolCallChunks('open_app', '{"name":"Telegram"}'), textChunks('open_app Telegram')]);
    let shown = '';
    const result = await run({
      provider, systemPrompt: 's', messages: [{ role: 'user', content: 'open telegram' }],
      registry: registryWith(action({ content: 'Telegram is open.', settled: true })),
      announce: ['open_app'],
      events: { onText: (t) => { shown += t; } },
    });
    expect(shown).toBe('');
    expect(result.text).toBe('');
    const note = calls[1]!.messages.at(-1) as { content: string };
    expect(note.content).toContain('open app: Telegram');
    expect(note.content).not.toContain('open_app');
  });

  it('knows a written-out call from words', () => {
    expect(opensWithToolName('close_app Telegram', ['close_app'])).toBe(true);
    expect(opensWithToolName('copy_to_clipboard{"text":"hi"}', [])).toBe(true);
    expect(opensWithToolName('look {"where":"screen"}', ['look'])).toBe(true);
    expect(opensWithToolName('look at that!', ['look'])).toBe(false);
    expect(opensWithToolName('I closed Telegram.', ['close_app'])).toBe(false);
    expect(opensWithToolName('open app: WhatsApp', ['open_app'])).toBe(true);
    expect(opensWithToolName('open the app for you!', ['open_app'])).toBe(false);
  });

  it('when she is to check, asks one line after settled actions, with the same tools', async () => {
    const both: StreamEvent[] = [...textChunks('Let me try.'), ...toolCallChunks('open_app', '{"name":"Terminal"}')];
    const { provider, calls } = fakeProvider([both, textChunks('Is that the one you wanted?')]);
    const result = await run({
      provider, systemPrompt: 's', messages: [{ role: 'user', content: 'open a terminal' }],
      registry: registryWith(action({ content: 'A new Terminal window is open.', settled: true })),
      announce: ['open_app'],
      checkAfter: true,
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]!.tools).toEqual(calls[0]!.tools);
    const note = calls[1]!.messages.at(-1) as { content: string };
    expect(note.content).toBe(checkRequest(['A new Terminal window is open.']));
    expect(result.text).toBe('Let me try. Is that the one you wanted?');
    expect(result.settled).toBe('A new Terminal window is open.');
  });

  it('does not announce when the model already said something with the call', async () => {
    const both: StreamEvent[] = [...textChunks('Sure!'), ...toolCallChunks('open_app', '{"name":"Terminal"}')];
    const { provider, calls } = fakeProvider([both]);
    await run({
      provider, systemPrompt: 's', messages: [{ role: 'user', content: 'open a terminal' }],
      registry: registryWith(action({ content: 'A new Terminal window is open.', settled: true })),
      announce: ['open_app'],
    });
    expect(calls).toHaveLength(1);
  });

  it('goes back to her when the action has something to say', async () => {
    const { provider, calls } = fakeProvider([toolCallChunks('open_app', '{"name":"Terminal"}'), textChunks('It was already open.')]);
    const result = await run({
      provider, systemPrompt: 's', messages: [{ role: 'user', content: 'open a terminal' }],
      registry: registryWith(action({ content: 'Terminal was already open, so it was brought to the front.' })),
    });
    expect(calls).toHaveLength(2);
    expect(result.text).toBe('It was already open.');
    expect(result.settled).toBeUndefined();
  });

  it('goes back to her when the action failed, settled or not', async () => {
    const { provider, calls } = fakeProvider([toolCallChunks('open_app', '{"name":"Nope"}'), textChunks('No app called that.')]);
    await run({
      provider, systemPrompt: 's', messages: [{ role: 'user', content: 'open nope' }],
      registry: registryWith(action({ content: 'No app called Nope.', isError: true, settled: true })),
    });
    expect(calls).toHaveLength(2);
  });

  it('asks her once more, as a note with the same tools, when she goes quiet after a failure she announced', async () => {
    const { provider, calls } = fakeProvider([
      toolCallChunks('open_app', '{"name":"Ground"}'),
      textChunks('Closing Ground now.'),
      [],
      textChunks('Nothing called Ground is open. Did you mean another app?'),
    ]);
    const result = await run({
      provider, systemPrompt: 's', messages: [{ role: 'user', content: 'close the ground application' }],
      registry: registryWith(action({ content: 'FAILED: Nothing called "Ground" is open.', isError: true })),
      announce: ['open_app'],
    });
    expect(calls).toHaveLength(4);
    // Taken away, with the ask in the system prompt, the tools left gemma4:e2b silent.
    expect(calls[3]!.tools).toEqual(calls[2]!.tools);
    expect(calls[3]!.system).toBe(calls[2]!.system);
    const note = JSON.stringify(calls[3]!.messages.at(-1));
    expect(note).toContain('did not work');
    expect(note).toContain('Ground');
    expect(result.text).toBe('Closing Ground now.\n\nNothing called Ground is open. Did you mean another app?');
  });

  it('asks only once: silence twice after a failure ends the turn', async () => {
    const { provider, calls } = fakeProvider([toolCallChunks('open_app', '{"name":"x"}'), [], []]);
    await run({
      provider, systemPrompt: 's', messages: [{ role: 'user', content: 'x' }],
      registry: registryWith(action({ content: 'FAILED: no.', isError: true })),
    });
    expect(calls).toHaveLength(3);
  });

  it('goes back to her when the tool changes nothing', async () => {
    const { provider, calls } = fakeProvider([toolCallChunks('open_app', '{"name":"x"}'), textChunks('Here it is.')]);
    await run({
      provider, systemPrompt: 's', messages: [{ role: 'user', content: 'x' }],
      registry: registryWith(action({ content: 'Found it.', settled: true }, false)),
    });
    expect(calls).toHaveLength(2);
  });
});
