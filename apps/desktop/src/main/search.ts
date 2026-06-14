import { searchArxiv } from '@paperdeck/core';

/**
 * Keyless search providers used by "look for source from arxiv", the Explain
 * panel, the fact-checking pipeline and visual mode. Modular: add providers here.
 */

const UA = {
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
};

const STOPWORDS = new Set(
  ('the a an of to in on for with and or is are was were be been by from as at this that these ' +
    'those it its we our their his her they them he she you your i not no but if then than so ' +
    'such can could may might will would shall should into over under between about which who ' +
    'whom whose what when where how why all any each both more most other some only own same ' +
    'very just also there here our us using used use show shows shown paper propose proposed ' +
    'present results result method methods approach via towards toward new novel').split(/\s+/),
);

/**
 * Whole selected sentences make terrible queries (arXiv ANDs every term and
 * returns nothing) — reduce free text to its most distinctive keywords.
 */
export function keywordize(q: string, max = 5): string {
  const words = q.toLowerCase().match(/[a-z][a-z0-9-]{2,}/g) ?? [];
  const seen = new Set<string>();
  const picked: string[] = [];
  for (const w of words) {
    if (STOPWORDS.has(w) || seen.has(w)) continue;
    seen.add(w);
    picked.push(w);
    if (picked.length >= max) break;
  }
  return picked.length ? picked.join(' ') : q.split(/\s+/).slice(0, max).join(' ');
}

export interface WebResult {
  title: string;
  url: string;
  snippet: string;
  provider: 'wikipedia' | 'arxiv' | 'web';
}

export async function webSearch(query: string, max = 6): Promise<WebResult[]> {
  const q = keywordize(query, 6);
  const out: WebResult[] = [];
  try {
    const res = await fetch(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
        q,
      )}&srlimit=${Math.min(max, 5)}&format=json&origin=*`,
      { headers: UA },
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
    const papers = await searchArxiv(q, Math.min(max, 5));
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
  try {
    out.push(...(await duckduckgo(q, Math.min(max, 6))));
  } catch {
    /* ignore */
  }
  return out;
}

/** General web results via DuckDuckGo's HTML endpoint (keyless). */
async function duckduckgo(q: string, max: number): Promise<WebResult[]> {
  const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, {
    headers: UA,
  });
  if (!res.ok) return [];
  const html = await res.text();
  const out: WebResult[] = [];
  const re =
    /class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < max) {
    let url = m[1];
    const uddg = url.match(/uddg=([^&]+)/);
    if (uddg) url = decodeURIComponent(uddg[1]);
    if (url.startsWith('//')) url = 'https:' + url;
    out.push({
      title: m[2].replace(/<[^>]+>/g, '').trim(),
      url,
      snippet: m[3].replace(/<[^>]+>/g, '').trim().slice(0, 240),
      provider: 'web',
    });
  }
  return out;
}

export interface VideoResult {
  title: string;
  url: string;
  videoId: string;
}

/** YouTube search by scraping the results page (no API key). */
export async function youtubeSearch(query: string, max = 6): Promise<VideoResult[]> {
  try {
    const q = keywordize(query, 6);
    const res = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
      { headers: UA },
    );
    if (!res.ok) return [];
    const html = await res.text();
    const re = /"videoRenderer":\{"videoId":"(.{11})",.*?"title":\{"runs":\[\{"text":"(.*?)"\}\]/g;
    const out: VideoResult[] = [];
    const seen = new Set<string>();
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) && out.length < max) {
      if (seen.has(m[1])) continue;
      seen.add(m[1]);
      out.push({
        videoId: m[1],
        title: JSON.parse(`"${m[2]}"`),
        url: `https://www.youtube.com/watch?v=${m[1]}`,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** Wikipedia page summary — used for glossary "update from web" and Explain. */
export async function wikiSummary(title: string): Promise<string | null> {
  try {
    const res = await fetch(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
      { headers: UA },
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

/**
 * Image search. Primary provider is DuckDuckGo (general web images — the same
 * index a person would get searching the term), which actually understands
 * technical phrases like "optimal transport interpolant". Openverse (a
 * Creative-Commons media library) is only a last-resort fallback since it
 * returns loosely-matched stock photos for scientific queries.
 */
export async function imageSearch(query: string, max = 12): Promise<ImageResult[]> {
  // Keep more of the phrase for images — distinctive multi-word terms matter.
  const q = keywordize(query, 6);
  const ddg = await duckduckgoImages(q, max).catch(() => [] as ImageResult[]);
  if (ddg.length) return ddg;
  return openverseImages(q, max).catch(() => [] as ImageResult[]);
}

/** DuckDuckGo image search (keyless): fetch the vqd token, then the i.js JSON. */
async function duckduckgoImages(q: string, max: number): Promise<ImageResult[]> {
  // 1. Grab the per-query `vqd` token from the search page.
  const tokenRes = await fetch(`https://duckduckgo.com/?q=${encodeURIComponent(q)}&iax=images&ia=images`, {
    headers: UA,
  });
  const tokenHtml = await tokenRes.text();
  const vqd =
    tokenHtml.match(/vqd=["']([\d-]+)["']/)?.[1] ??
    tokenHtml.match(/vqd=([\d-]+)&/)?.[1];
  if (!vqd) return [];

  // 2. Call the image JSON endpoint with the token + a matching referer.
  const res = await fetch(
    `https://duckduckgo.com/i.js?l=us-en&o=json&q=${encodeURIComponent(q)}&vqd=${vqd}&f=,,,,,&p=1`,
    { headers: { ...UA, referer: 'https://duckduckgo.com/', 'x-requested-with': 'XMLHttpRequest' } },
  );
  if (!res.ok) return [];
  const data = (await res.json()) as any;
  return (data.results ?? [])
    .slice(0, max)
    .map((r: any) => ({
      thumb: r.thumbnail ?? r.image,
      url: r.url ?? r.image,
      title: r.title ?? '',
    }))
    .filter((r: ImageResult) => r.thumb);
}

/** Openverse: free CC image API, no key required. Fallback provider only. */
async function openverseImages(q: string, max: number): Promise<ImageResult[]> {
  const res = await fetch(
    `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=${max}`,
    { headers: UA },
  );
  if (!res.ok) return [];
  const data = (await res.json()) as any;
  return (data.results ?? []).map((r: any) => ({
    thumb: r.thumbnail ?? r.url,
    url: r.foreign_landing_url ?? r.url,
    title: r.title ?? '',
  }));
}
