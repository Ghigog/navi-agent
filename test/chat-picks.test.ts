import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { createChatPicks } from '../src/main/chat-picks.js';

describe('what opened a chat before', () => {
  it('is kept per app and words, outlives a restart, and is forgotten when it led elsewhere', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'picks-')), 'chat-picks.json');
    const picks = createChatPicks(file);
    picks.set('Slack', 'Nora Alves', 'nora alves active nora alves');
    expect(createChatPicks(file).get('slack', ' nora  ALVES ')).toBe('nora alves active nora alves');
    expect(picks.get('WhatsApp', 'Nora Alves')).toBeNull();
    picks.set('Slack', 'Nora Alves', null);
    expect(createChatPicks(file).get('Slack', 'Nora Alves')).toBeNull();
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({});
  });
});
