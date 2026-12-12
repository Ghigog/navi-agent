import { describe, expect, it } from 'vitest';
import { PAGE_CHARS, PAGE_LINE_CHARS, PAGE_LINES, pageLines, pageStart, pageWindow, shows, type PageRun } from '../src/shared/page.js';

const run = (kind: string, text: string, block: number, y = 0): PageRun => ({ kind, text, block, frame: { x: 0, y, width: 100, height: 20 } });

describe('pageLines', () => {
  it('joins text and its links in one container, with no space put in beside punctuation', () => {
    const lines = pageLines([run('text', 'See', 1), run('link', 'the docs', 1), run('text', ', then go.', 1)]);
    expect(lines.map((l) => `${l.kind}:${l.text}`)).toEqual(['text:See the docs, then go.']);
  });

  it('keeps links with no text between them a line each', () => {
    expect(pageLines([run('link', 'src', 1), run('link', 'docs', 1)]).map((l) => l.text)).toEqual(['src', 'docs']);
  });

  it('never joins across containers, headings, buttons or fields', () => {
    const lines = pageLines([run('heading', 'Title', 1), run('text', 'One.', 1), run('text', 'Two.', 2), run('button', 'Save', 2), run('text', 'Three.', 2)]);
    expect(lines.map((l) => l.text)).toEqual(['Title', 'One.', 'Two.', 'Save', 'Three.']);
  });

  it('drops what says nothing and spans the place of what it joined', () => {
    const lines = pageLines([run('text', '  ', 1), run('text', 'a', 2, 10), run('link', 'b', 2, 50)]);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.rect).toEqual({ x: 0, y: 10, width: 100, height: 60 });
  });
});

describe('where reading starts and how much one look carries', () => {
  const view = { x: 0, y: 100, width: 800, height: 600 };

  it('starts at the first line not wholly above what shows', () => {
    const lines = pageLines([run('text', 'gone', 1, 0), run('text', 'half', 2, 90), run('text', 'in', 3, 300)]);
    expect(pageStart(lines, view)).toBe(1);
    expect(pageStart([], view)).toBe(0);
  });

  it('knows what shows', () => {
    expect(shows({ x: 0, y: 300, width: 10, height: 10 }, view)).toBe(true);
    expect(shows({ x: 0, y: 900, width: 10, height: 10 }, view)).toBe(false);
    expect(shows({ x: 0, y: 300, width: 0, height: 0 }, view)).toBe(false);
  });

  it('stops at the line count, the text budget, and cuts one long line', () => {
    const many = pageLines(Array.from({ length: 60 }, (_, i) => run('link', `l${i}`, i)));
    expect(pageWindow(many, 0)).toHaveLength(PAGE_LINES);
    const wordy = pageLines(Array.from({ length: 10 }, (_, i) => run('text', 'x'.repeat(300), i)));
    expect(pageWindow(wordy, 0).reduce((n, l) => n + l.text.length, 0)).toBeLessThanOrEqual(PAGE_CHARS);
    const long = pageWindow(pageLines([run('text', 'y'.repeat(2000), 1)]), 0);
    expect(long).toHaveLength(1);
    expect(long[0]!.text.length).toBe(PAGE_LINE_CHARS);
  });
});
