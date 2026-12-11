import { describe, expect, it } from 'vitest';

import { likeness, matchByName } from '../src/shared/name-match.js';

const SLACK = [
  { kind: 'window title', text: 'general (Channel) - Acme - Slack' },
  { kind: 'button', text: 'Home' },
  { kind: 'button', text: 'DMs' },
  { kind: 'button', text: 'Activity' },
  { kind: 'text', text: 'general' },
  { kind: 'text field', text: 'Message #general' },
  { kind: 'dock icon', text: 'Slack' },
  { kind: 'dock icon', text: 'CurseForge, looks like an anvil on a dark square' },
  { kind: 'menu bar icon', text: 'Wi-Fi (Control Center)' },
  { kind: 'Safari menu', text: 'File' },
];
const names = (name: string) => matchByName(name, SLACK).map((i) => `${i.kind} ${i.text}`);

describe('finding an item by its name', () => {
  it('finds the one called that, whatever the case', () => {
    expect(names('dms')).toEqual(['button DMs']);
    expect(names('Home')).toEqual(['button Home']);
  });

  it('takes the kind said with it', () => {
    expect(names('the DMs button')).toEqual(['button DMs']);
    expect(names('Slack icon')).toEqual(['dock icon Slack']);
    expect(names('file menu')).toEqual(['Safari menu File']);
  });

  it('reads past an aside', () => {
    expect(names('wifi')).toEqual([]);
    expect(names('Wi-Fi')).toEqual(['menu bar icon Wi-Fi (Control Center)']);
    expect(names('curseforge')).toEqual(['dock icon CurseForge, looks like an anvil on a dark square']);
  });

  it('prefers a control to text that says the same', () => {
    expect(names('general')).toEqual(['text general']);
    expect(matchByName('Save', [{ kind: 'text', text: 'Save' }, { kind: 'button', text: 'Save' }])).toEqual([{ kind: 'button', text: 'Save' }]);
  });

  it('gives every one that fits as well as another', () => {
    const two = [{ kind: 'button', text: '+' }, { kind: 'button', text: 'New Tab' }, { kind: 'button', text: 'New Tab' }];
    expect(matchByName('new tab', two)).toHaveLength(2);
    expect(matchByName('Save', [{ kind: 'button', text: 'Save' }, { kind: 'button', text: 'Save As…' }])).toEqual([{ kind: 'button', text: 'Save' }]);
  });

  it('finds nothing for a name that is not there, or for no name', () => {
    expect(names('save')).toEqual([]);
    expect(names('this')).toEqual([]);
    expect(names('')).toEqual([]);
    expect(likeness('a', { kind: 'button', text: 'Activity' })).toBe(0);
  });
});
