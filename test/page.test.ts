import { describe, expect, it } from 'vitest';
import { PAGE_CHARS, PAGE_LINE_CHARS, PAGE_LINES, pageColumn, pageLines, pageRead, pageStart, pageWindow, shows, type PageRun } from '../src/shared/page.js';

const run = (kind: string, text: string, block: number, y = 0, x = 0, width = 100): PageRun => ({ kind, text, block, frame: { x, y, width, height: 20 } });

describe('pageLines', () => {
  it('joins text and its links in one container, with no space put in beside punctuation', () => {
    const lines = pageLines([run('text', 'See', 1, 0, 0, 30), run('link', 'the docs', 1, 0, 32, 60), run('text', ', then go.', 1, 0, 92, 60)]);
    expect(lines.map((l) => `${l.kind}:${l.text}`)).toEqual(['text:See the docs, then go.']);
  });

  it('keeps links with no text between them a line each', () => {
    expect(pageLines([run('link', 'src', 1), run('link', 'docs', 1)]).map((l) => l.text)).toEqual(['src', 'docs']);
  });

  it('never joins across rows, headings, buttons or fields', () => {
    const lines = pageLines([run('heading', 'Title', 1, 0), run('text', 'One.', 1, 30), run('text', 'Two.', 2, 60), run('button', 'Save', 2, 90), run('text', 'Three.', 2, 120)]);
    expect(lines.map((l) => l.text)).toEqual(['Title', 'One.', 'Two.', 'Save', 'Three.']);
  });

  it('carries a sentence on across containers when the next run starts where the last stopped (Chrome)', () => {
    const lines = pageLines([run('text', 'Accessibility', 71, 0, 0, 90), run('text', ' is the design of things.', 70, 0, 0, 600)]);
    expect(lines.map((l) => l.text)).toEqual(['Accessibility is the design of things.']);
    // Cells of one row, far apart, stay apart.
    expect(pageLines([run('text', 'README.md', 5, 0, 0, 80), run('text', '2 days ago', 6, 0, 600, 80)])).toHaveLength(2);
  });

  it('puts back the space the page had between two runs on a row', () => {
    const lines = pageLines([run('link', '7 hours ago', 1, 0, 0, 60), run('text', '| 164 comments', 1, 0, 64, 90)]);
    expect(lines[0]!.text).toBe('7 hours ago | 164 comments');
  });

  it('leaves out a line that only says the last one again, and what says nothing', () => {
    const lines = pageLines([run('text', '  ', 1), run('checkbox', 'Small', 2, 30), run('text', 'Small', 3, 60)]);
    expect(lines.map((l) => `${l.kind}:${l.text}`)).toEqual(['checkbox:Small']);
  });
});

describe('where reading starts and how much one look carries', () => {
  const view = { x: 0, y: 100, width: 800, height: 600 };
  const prose = 'p'.repeat(100);

  it('starts at the first line not wholly above what shows, when nothing has a place on screen', () => {
    const lines = pageLines([run('text', 'gone', 1, 0), run('text', 'half', 2, 90), run('text', 'in', 3, 300)]);
    expect(pageStart(lines, view)).toBe(1);
    expect(pageStart([], view)).toBe(0);
  });

  it('knows what shows', () => {
    expect(shows({ x: 0, y: 300, width: 10, height: 10 }, view)).toBe(true);
    expect(shows({ x: 0, y: 900, width: 10, height: 10 }, view)).toBe(false);
    expect(shows({ x: 0, y: 300, width: 0, height: 0 }, view)).toBe(false);
  });

  it('finds the column from the longest prose that shows, and none on a page of links', () => {
    const lines = pageLines([run('text', prose, 1, 200, 50, 500), run('text', 'short', 2, 240, 600, 100)]);
    expect(pageColumn(lines, view)).toEqual({ x: 50, width: 500 });
    expect(pageColumn(pageLines([run('link', 'a', 1, 200), run('link', 'b', 2, 220)]), view)).toBeNull();
  });

  it('reads from what shows in that column, keeping what is further down', () => {
    const lines = pageLines([
      run('heading', 'Panel', 1, 110, 650, 120), run('text', 'Top', 2, -500, 50, 500),
      run('text', prose, 3, 200, 50, 500), run('link', 'Next', 4, 260, 50, 80), run('text', 'Below', 5, 2000, 50, 500),
    ]);
    const read = pageRead(lines, view);
    expect(read.lines.map((l) => l.text)).toEqual([prose, 'Next', 'Below']);
    expect(read.start).toBe(1);
    expect(read.rest).toBe(0);
  });

  it('stops at the line count, the text budget, and cuts one long line', () => {
    const many = pageLines(Array.from({ length: 60 }, (_, i) => run('link', `l${i}`, i, i * 30)));
    expect(pageWindow(many, 0)).toHaveLength(PAGE_LINES);
    const wordy = pageLines(Array.from({ length: 10 }, (_, i) => run('text', `${i}${'x'.repeat(300)}`, i, i * 30)));
    expect(pageWindow(wordy, 0).reduce((n, l) => n + l.text.length, 0)).toBeLessThanOrEqual(PAGE_CHARS);
    const long = pageWindow(pageLines([run('text', 'y'.repeat(2000), 1)]), 0);
    expect(long).toHaveLength(1);
    expect(long[0]!.text.length).toBe(PAGE_LINE_CHARS);
  });
});
