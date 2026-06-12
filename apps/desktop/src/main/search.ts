import { searchArxiv } from '@paperdeck/core';

/**
 * Keyless search providers used by "look for source from arxiv", the
 * fact-checking pipeline and visual mode. Modular: add providers here.
 */

export interface WebResult {
  title: string;
  url: string;
  snippet: string;
  provider: 'wikipedia' | 'arxiv';
}

export async function webSearch(query: string, max = 6): Promise<WebResult[]> {
  const out: WebResult[] = [];
  try {
    const res = await fetch(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
        query,
      )}&srlimit=${Math.min(max, 8)}&format=json&origin=*`,
      { headers: { 'user-agent': 'PaperDeck/0.1 (research app)' } },
    );
    if (res.ok) {
      const data = (await res.json()) as any;
      for (const r of data.query?.search ?? []) {
        out.push({
          title: r.title,
          url: `https://en.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, '_'))}`,
          snippet: String(r.snippet ?? '').replace(/<[^>]+>/g, ''),
          provider: 'wikipedia',
        });
      }
    }
  } catch {
    /* provider down — continue with others */
  }
  try {
    const papers = await searchArxiv(query, Math.min(max, 5));
    for (const p of papers) {
      out.push({
        title: p.title,
        url: `https://arxiv.org/abs/${p.arxivId}`,
        snippet: p.abstract.slice(0, 240),
        provider: 'arxiv',
      });
    }
  } catch {
    /* ignore */
  }
  return out;
}

/** Wikipedia page summary — used for glossary "update from web". */
export async function wikiSummary(title: string): Promise<string | null> {
  try {
    const res = await fetch(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
      { headers: { 'user-agent': 'PaperDeck/0.1 (research app)' } },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as any;
    return data.extract ?? null;
  } catch {
    return null;
  }
}

export interface ImageResult {
  thumb: string;
  url: string;
  title: string;
}

/** Openverse: free image search API, no key required for basic queries. */
export async function imageSearch(query: string, max = 12): Promise<ImageResult[]> {
  try {
    const res = await fetch(
      `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=${max}`,
      { headers: { 'user-agent': 'PaperDeck/0.1 (research app)' } },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as any;
    return (data.results ?? []).map((r: any) => ({
      thumb: r.thumbnail ?? r.url,
      url: r.foreign_landing_url ?? r.url,
      title: r.title ?? '',
    }));
  } catch {
    return [];
  }
}
