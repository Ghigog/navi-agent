import { describe, expect, it } from 'vitest';
import { createWikipediaReader, type Fetch } from '../src/agent/web.js';

const answer = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

function fake(pages: Record<string, string>, search: Record<string, string> = {}): { fetch: Fetch; asked: string[] } {
  const asked: string[] = [];
  const fetch: Fetch = async (url) => {
    asked.push(url);
    const u = new URL(url);
    if (u.pathname === '/w/api.php') {
      const title = u.searchParams.get('titles') ?? '';
      const extract = pages[title];
      return answer({ query: { pages: extract === undefined ? { '-1': { title, missing: '' } } : { '1': { title, extract } } } });
    }
    const q = u.searchParams.get('q') ?? '';
    const best = search[q];
    return answer({ pages: best === undefined ? [] : [{ key: best.replace(/ /g, '_'), title: best, excerpt: '' }] });
  };
  return { fetch, asked };
}

describe('read_wikipedia', () => {
  it('reads the article whose title fits', async () => {
    const { fetch } = fake({ Tardigrade: 'Tardigrades are a phylum of eight-legged micro-animals.' });
    const out = await createWikipediaReader({ fetch }).run({ topic: 'Tardigrade' });
    expect(out.isError).toBeUndefined();
    expect(out.content).toContain('The start of Tardigrade (en.wikipedia.org):');
    expect(out.content).toContain('eight-legged micro-animals');
  });

  it('reads Wikipedia\'s best match when no title fits', async () => {
    const { fetch, asked } = fake({ 'Flock (birds)': 'A flock is a gathering of birds.' }, { 'starling murmurations': 'Flock (birds)' });
    const out = await createWikipediaReader({ fetch }).run({ topic: 'starling murmurations' });
    expect(out.content).toContain('A flock is a gathering of birds.');
    expect(asked).toHaveLength(3);
  });

  it('says so when there is no article', async () => {
    const { fetch } = fake({});
    const out = await createWikipediaReader({ fetch }).run({ topic: 'zzqx' });
    expect(out.isError).toBe(true);
    expect(out.content).toBe('Wikipedia has no article about "zzqx"');
  });
});
