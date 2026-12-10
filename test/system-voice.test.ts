import { describe, expect, it } from 'vitest';
import { femaleSystemVoice, systemVoices } from '../src/shared/system-voice.js';

const LISTING = [
  'Albert              en_US    # Hello! My name is Albert.',
  'Daniel              en_GB    # Hello! My name is Daniel.',
  'Eddy (English (US)) en_US    # Hello! My name is Eddy.',
  'Karen               en_AU    # Hello! My name is Karen.',
  'Samantha            en_US    # Hello! My name is Samantha.',
  'Samantha (Enhanced) en_US    # Hello! My name is Samantha.',
  '',
].join('\n');

describe('femaleSystemVoice', () => {
  it('reads names, including ones with spaces and brackets', () => {
    expect(systemVoices(LISTING)).toEqual(['Albert', 'Daniel', 'Eddy (English (US))', 'Karen', 'Samantha', 'Samantha (Enhanced)']);
  });

  it('picks Samantha first, and her best variant', () => {
    expect(femaleSystemVoice(LISTING)).toBe('Samantha (Enhanced)');
  });

  it('falls back to another woman’s voice when Samantha is missing', () => {
    expect(femaleSystemVoice(LISTING.replace(/^Samantha.*$/gm, ''))).toBe('Karen');
  });

  it('gives null when no woman’s voice is installed, so the Mac’s own is kept', () => {
    expect(femaleSystemVoice('Albert              en_US    # Hello!\nDaniel en_GB # Hi')).toBeNull();
    expect(femaleSystemVoice('')).toBeNull();
  });
});
