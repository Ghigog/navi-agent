import { describe, expect, it } from 'vitest';
import { lookUp, MAX_FOUND } from '../src/shared/lookup.js';
import { addNote, EMPTY_NOTES } from '../src/shared/notes.js';
import { EMPTY, newSession, recordEpisode, type Memory } from '../src/shared/memory.js';

const NOW = Date.UTC(2026, 11, 1);

const memory = (over: Partial<Memory> = {}): Memory => ({
  ...structuredClone(EMPTY),
  facts: [
    { id: 'f1', text: 'They live in Leeds.', at: NOW },
    { id: 'f2', text: 'They have a cat called Biscuit.', at: NOW },
  ],
  ...over,
});

describe('the search made for her before she replies (emotions.md §7)', () => {
  it('finds a fact that shares a word with the message', () => {
    expect(lookUp({ memory: memory() }, "What's my cat called?", NOW)).toEqual(['They have a cat called Biscuit.']);
  });

  it('matches through a possessive', () => {
    const m = memory({ facts: [{ id: 'f3', text: 'Their sister is called Hannah.', at: NOW }] });
    expect(lookUp({ memory: m }, 'What’s my sister’s name?', NOW)).toEqual(['Their sister is called Hannah.']);
  });

  it('finds nothing when nothing matches', () => {
    expect(lookUp({ memory: memory() }, "What's my sister's name?", NOW)).toEqual([]);
    expect(lookUp({ memory: structuredClone(EMPTY) }, 'What is the capital of Australia?', NOW)).toEqual([]);
  });

  it('finds nothing in a message with no words worth matching', () => {
    expect(lookUp({ memory: memory() }, 'what is it?', NOW)).toEqual([]);
    expect(lookUp({ memory: memory() }, '', NOW)).toEqual([]);
  });

  it('labels a preference, so it does not read as a fact about the world', () => {
    const m = memory({ relationship: { likes: ['short answers'], dislikes: ['long preambles'] } });
    expect(lookUp({ memory: m }, 'do I like short answers?', NOW)).toEqual(['They like: short answers']);
    expect(lookUp({ memory: m }, 'what about preambles?', NOW)).toEqual(['They dislike: long preambles']);
  });

  it('searches her notes', () => {
    const { store } = addNote(EMPTY_NOTES, 'The spare key for the cabin is under the blue plant pot', [], NOW);
    expect(lookUp({ memory: memory(), notes: store }, 'where is the cabin key?', NOW)).toEqual([
      'Note: The spare key for the cabin is under the blue plant pot',
    ]);
  });

  it('searches session summaries and kept transcripts', () => {
    const withEpisode = recordEpisode(structuredClone(EMPTY), 'Talked about the dentist appointment on Friday.', NOW);
    const session = newSession(['User: my landlord is called Priya', 'Navi: Noted.'], NOW)!;
    const dentist = lookUp({ memory: withEpisode }, 'when is my dentist appointment?', NOW);
    expect(dentist).toHaveLength(1);
    expect(dentist[0]).toContain('dentist appointment on Friday');
    expect(dentist[0]?.startsWith('- ')).toBe(false);
    expect(lookUp({ memory: structuredClone(EMPTY), sessions: [session] }, "what is my landlord's name?", NOW)[0]).toContain('landlord is called Priya');
  });

  it('puts facts first, then notes, then the past, and hands back a few at most', () => {
    const { store } = addNote(EMPTY_NOTES, 'Biscuit the cat goes to the vet in March', [], NOW);
    const m = recordEpisode(memory(), 'They talked about the cat being unwell.', NOW);
    const found = lookUp({ memory: m, notes: store }, 'how is my cat?', NOW);
    expect(found[0]).toBe('They have a cat called Biscuit.');
    expect(found[1]).toBe('Note: Biscuit the cat goes to the vet in March');
    expect(found[2]).toContain('cat being unwell');
    expect(found.length).toBeLessThanOrEqual(MAX_FOUND);
  });

  it('changes nothing it reads', () => {
    const m = recordEpisode(memory(), 'They talked about the cat.', NOW);
    const before = JSON.stringify(m);
    lookUp({ memory: m }, 'the cat', NOW);
    expect(JSON.stringify(m)).toBe(before);
  });
});
