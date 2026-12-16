import { describe, expect, it } from 'vitest';
import { dropEcho, unquoteWhole } from '../src/shared/text.js';

describe('a reply wrapped in quotes', () => {
  it('comes out without them', () => {
    expect(unquoteWhole('"That was a bit sudden."')).toBe('That was a bit sudden.');
    expect(unquoteWhole('\u201cThat was... gentle.\u201d')).toBe('That was... gentle.');
  });
  it('keeps quotes inside a reply, and two quoted parts', () => {
    expect(unquoteWhole('She said "no."')).toBe('She said "no."');
    expect(unquoteWhole('"Hi," I said, "there."')).toBe('"Hi," I said, "there."');
    expect(unquoteWhole('"')).toBe('"');
  });
});

describe('their words said back at the start of her reply', () => {
  it('come out', () => {
    expect(dropEcho('Open my chat with Jamila in Slack. I see that it did not work.', 'Open my chat with Jamila in Slack')).toBe('I see that it did not work.');
    expect(dropEcho('open my chat with Jamila in Slack\nI will try.', 'Open my chat with Jamila in Slack.')).toBe('I will try.');
  });
  it('leave the rest alone', () => {
    expect(dropEcho('I will open your chat with Jamila.', 'Open my chat with Jamila in Slack')).toBe('I will open your chat with Jamila.');
    expect(dropEcho('Open my chat with Jamila in Slack', 'Open my chat with Jamila in Slack')).toBe('Open my chat with Jamila in Slack');
    expect(dropEcho('Hi there', 'Hi')).toBe('Hi there');
  });
});
