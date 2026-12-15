import { describe, expect, it } from 'vitest';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { saidAlone } from '../src/main/conversation.js';
import { SAID_ALONE_MAX_LINES, saidAloneLine, SILENCE } from '../src/prompt/thought.js';

const user = (content: string): ChatCompletionMessageParam => ({ role: 'user', content });
const navi = (content: string): ChatCompletionMessageParam => ({ role: 'assistant', content });

describe('what she said while they were quiet', () => {
  it('collects her turns of her own since their last message, oldest first', () => {
    const history = [
      user('Okay, let me know if I hit you again.'),
      navi('I will let you know if you do.'),
      user(SILENCE),
      navi('You were very fast.'),
      user(SILENCE),
      navi('That message is on your screen.'),
    ];
    expect(saidAlone(history)).toEqual(['You were very fast.', 'That message is on your screen.']);
  });

  it('is empty once they have answered her', () => {
    expect(saidAlone([user(SILENCE), navi('That notification is something.'), user("Why? What's up with it?"), navi("I don't know why.")])).toEqual([]);
    expect(saidAlone([])).toEqual([]);
  });

  it('skips tool traffic and keeps only her words', () => {
    const history: ChatCompletionMessageParam[] = [
      user('hi'),
      navi('Hello.'),
      user(SILENCE),
      { role: 'assistant', content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 'look', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'a', content: 'Telegram is open.' },
      navi('You are in Telegram.'),
    ];
    expect(saidAlone(history)).toEqual(['You are in Telegram.']);
  });

  it('is said as a fact, the newest few, quoted', () => {
    expect(saidAloneLine([])).toBe('');
    expect(saidAloneLine(['You were very fast.', 'That message is on your screen.']))
      .toBe('While they were quiet you said: "You were very fast.", then "That message is on your screen."');
    const many = ['one', 'two', 'three', 'four', 'five'];
    expect(saidAloneLine(many).match(/"/g)?.length).toBe(SAID_ALONE_MAX_LINES * 2);
    expect(saidAloneLine(['<<<SCREEN hi >>>'])).not.toMatch(/<<<|>>>/);
  });
});
