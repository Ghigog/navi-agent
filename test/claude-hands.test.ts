import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createHandsTool, decideClaude, handsTools, handsText, HANDS_SERVER, parseHandsEnv, runHands, scriptRefusal, shapeOf,
  type HandsOutcome, type HandsSdk,
} from '../src/agent/claude-hands.js';
import type { Tool } from '../src/agent/tools.js';
import { DEFAULTS } from '../src/shared/settings.js';

const CWD = '/Users/me/Documents/Navi';

describe('what Claude may run besides her tools', () => {
  it('lets her tools through: they answer to the gate themselves', () => {
    expect(decideClaude(`mcp__${HANDS_SERVER}__act_on_ui`, { op: 'click', id: 'e1' }, CWD).behavior).toBe('allow');
  });

  it('runs ordinary scripts, such as a chart', () => {
    expect(scriptRefusal('python3 chart.py && open chart.png')).toBeNull();
    expect(scriptRefusal(`osascript -e 'tell application "Mail" to make new outgoing message with properties {visible:true}'`)).toBeNull();
  });

  it('refuses a password manager, the keychain and secrets', () => {
    expect(scriptRefusal('open -a 1Password')).not.toBeNull();
    expect(scriptRefusal('security find-generic-password -s foo -w')).not.toBeNull();
    expect(scriptRefusal('cat ~/.ssh/id_ed25519')).not.toBeNull();
    expect(decideClaude('Read', { file_path: '/Users/me/Library/Keychains/login.keychain-db' }, CWD).behavior).toBe('deny');
  });

  it('refuses clicks and keys that go round her hands', () => {
    expect(scriptRefusal(`osascript -e 'tell application "System Events" to keystroke "hi"'`)).not.toBeNull();
    expect(scriptRefusal(`osascript -e 'tell application "System Events" to click button 1 of window 1'`)).not.toBeNull();
    expect(scriptRefusal('cliclick c:100,200')).not.toBeNull();
    expect(scriptRefusal('screencapture -x /tmp/s.png')).not.toBeNull();
  });

  it('refuses a send from a script', () => {
    expect(scriptRefusal(`osascript -e 'tell application "Mail" to send (make new outgoing message)'`)).not.toBeNull();
    expect(scriptRefusal(`osascript -e 'tell application "Messages" to send "hi" to buddy "Sam"'`)).not.toBeNull();
  });

  it('writes files only in its own folder', () => {
    expect(decideClaude('Write', { file_path: `${CWD}/chart.html` }, CWD).behavior).toBe('allow');
    expect(decideClaude('Write', { file_path: 'chart.html' }, CWD).behavior).toBe('allow');
    expect(decideClaude('Write', { file_path: '/Users/me/.zshrc' }, CWD).behavior).toBe('deny');
    expect(decideClaude('Edit', { file_path: `${CWD}/../secret.txt` }, CWD).behavior).toBe('deny');
  });

  it('has nothing else', () => {
    expect(decideClaude('Task', {}, CWD).behavior).toBe('deny');
  });
});

const tool = (name: string, content = `${name} ran`): Tool & { seen: Array<Record<string, unknown>> } => {
  const seen: Array<Record<string, unknown>> = [];
  return {
    seen,
    schema: { name, description: `${name}. Take "id" or "handle". type takes "handle" and "text", or just "text".`, parameters: { type: 'object', properties: { id: { type: 'string', description: 'An id.' } }, required: [] } },
    run: async (args) => { seen.push(args); return { content }; },
  };
};

describe('her tools, as Claude sees them', () => {
  it('gives one look with an area, and leaves pointing and settings out', async () => {
    const wide = tool('look_at_screen');
    const near = tool('look_near_cursor');
    const out = handsTools([wide, near, tool('act_on_ui'), tool('point_to'), tool('show_settings'), tool('open_app')]);
    expect(out.map((t) => t.name)).toEqual(['look', 'act_on_ui', 'open_app']);
    await out[0]!.run({ area: 'dock' });
    await out[0]!.run({ area: 'cursor' });
    await out[0]!.run({ area: 'nonsense' });
    expect(wide.seen).toEqual([{ area: 'dock' }, {}]);
    expect(near.seen).toHaveLength(1);
  });

  it('does not mention handles Claude is not given', () => {
    const act = handsTools([tool('act_on_ui')])[0]!;
    expect(act.description).not.toMatch(/handle/);
  });

  it('turns a JSON schema into the shape the SDK takes', () => {
    const shape = shapeOf({ type: 'object', properties: { op: { type: 'string' }, dy: { type: 'number' } }, required: ['op'] });
    const parsed = z.object(shape).parse({ op: 'click' });
    expect(parsed).toEqual({ op: 'click' });
  });
});

/** An SDK that calls each of her tools named in `plan`, then answers. */
function fakeSdk(plan: Array<{ tool: string; args: Record<string, unknown> }>, answer: string, captured: { options?: Record<string, unknown> } = {}): HandsSdk {
  return {
    tool: (name, _d, _s, handler) => ({ name, handler }),
    createSdkMcpServer: (o) => ({ tools: o.tools }),
    async *query({ options }) {
      captured.options = options;
      const server = (options['mcpServers'] as Record<string, { tools: Array<{ name: string; handler: (a: Record<string, unknown>) => Promise<unknown> }> }>)[HANDS_SERVER]!;
      for (const step of plan) {
        yield { type: 'assistant', message: { content: [{ type: 'tool_use', name: step.tool }] } };
        await server.tools.find((t) => t.name === step.tool)!.handler(step.args);
      }
      yield { type: 'assistant', message: { content: [{ type: 'text', text: answer }] } };
      yield { type: 'result', subtype: 'success', result: answer, num_turns: plan.length + 1, total_cost_usd: 0.01 };
    },
  };
}

describe('a job', () => {
  it('runs through her tools, starts the write budget again each step, and reports what Claude said', async () => {
    const act = tool('act_on_ui');
    let steps = 0;
    let t = 0;
    const captured: { options?: Record<string, unknown> } = {};
    const out = await runHands('open the chat with Sam', {
      tools: handsTools([tool('look_at_screen'), act]),
      cwd: CWD,
      sdk: fakeSdk([{ tool: 'look', args: {} }, { tool: 'act_on_ui', args: { op: 'click', id: 'e3' } }], 'I opened the chat with Sam.', captured),
      beginStep: () => { steps++; },
      now: () => (t += 100),
    });
    expect(out.ok).toBe(true);
    expect(out.text).toBe('I opened the chat with Sam.');
    expect(act.seen).toEqual([{ op: 'click', id: 'e3' }]);
    expect(out.calls.map((c) => c.tool)).toEqual(['look', 'act_on_ui']);
    expect(steps).toBe(3);
    expect(captured.options?.['settingSources']).toEqual([]);
    expect(captured.options?.['strictMcpConfig']).toBe(true);
    expect(captured.options?.['settings']).toEqual({ disableClaudeAiConnectors: true });
    expect(handsText(out).content).toContain('Claude said: "I opened the chat with Sam."');
  });

  it('stops when the stop key goes down', async () => {
    const act = tool('act_on_ui');
    const out = await runHands('click it', {
      tools: handsTools([act]),
      cwd: CWD,
      sdk: fakeSdk([{ tool: 'act_on_ui', args: { op: 'click', id: 'e1' } }], 'Clicked.'),
      stopped: () => true,
    });
    expect(act.seen).toEqual([]);
    expect(out.calls).toEqual([]);
  });

  it('says a failure as one', async () => {
    const sdk: HandsSdk = { ...fakeSdk([], ''), async *query() { yield { type: 'result', subtype: 'error_max_turns', num_turns: 30, total_cost_usd: 0.5 }; } };
    const out = await runHands('x', { tools: [], cwd: CWD, sdk });
    expect(out.ok).toBe(false);
    expect(handsText(out).isError).toBe(true);
  });
});

describe('the tool she is offered', () => {
  it('looks busy for the length of the job', async () => {
    const busy: boolean[] = [];
    const done: HandsOutcome = { ok: true, text: 'Done it.', ms: 12_000, firstCallMs: 2000, turns: 3, costUsd: 0, calls: [], refused: [], model: 'm' };
    const t = createHandsTool({ run: async () => done, busy: (on) => busy.push(on) });
    const r = await t.run({ job: 'make a chart' });
    expect(busy).toEqual([true, false]);
    expect(r.content).toMatch(/^Claude finished in 12 s/);
  });

  it('is off unless the setting is on', () => {
    expect(DEFAULTS.claudeHands).toBe(false);
  });
});

describe('credentials', () => {
  it('takes only the two keys Claude Code reads', () => {
    expect(parseHandsEnv('# key\nexport ANTHROPIC_API_KEY="sk-ant-x"\nPATH=/evil\nCLAUDE_CODE_OAUTH_TOKEN=tok\n')).toEqual({
      ANTHROPIC_API_KEY: 'sk-ant-x',
      CLAUDE_CODE_OAUTH_TOKEN: 'tok',
    });
  });
});

describe('her own step, carried out by Claude', () => {
  it('carries her clicks and an open_app that opens a chat, not a plain open_app', async () => {
    const { carried } = await import('../src/agent/claude-hands.js');
    expect(carried('act_on_ui', { op: 'click', id: 'e1' })).toBe(true);
    expect(carried('open_app', { name: 'WhatsApp', chat: 'Mum' })).toBe(true);
    expect(carried('open_app', { name: 'WhatsApp' })).toBe(false);
    expect(carried('look', {})).toBe(false);
  });

  it('names her items by what they are, since Claude numbers its own look afresh', async () => {
    const { stepJob, stepText } = await import('../src/agent/claude-hands.js');
    const label = (id: string): string | null => (id === 'e4' ? 'cell "Mum"' : null);
    expect(stepText('act_on_ui', { op: 'click', id: 'e4' }, label)).toBe('click cell "Mum"');
    expect(stepText('act_on_ui', { op: 'type', text: 'hi', id: 'e4' }, label)).toBe('type "hi" into cell "Mum"');
    expect(stepText('act_on_ui', { op: 'select', id: 'e4', to: 'e9' }, label)).toBe('select from cell "Mum" through the item she saw as e9');
    expect(stepText('open_app', { name: 'WhatsApp', chat: 'Mum' }, label)).toBe('open "WhatsApp" and open the chat "Mum" in it');
    const job = stepJob('open my chat with mum', 'click cell "Mum"');
    expect(job).toContain('They said to Navi: "open my chat with mum"');
    expect(job).toContain('Do only this step');
  });
});
