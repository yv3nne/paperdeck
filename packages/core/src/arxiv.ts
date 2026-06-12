/**
 * arXiv helpers shared by the desktop app and the MCP server:
 * id parsing, metadata via the export API, PDF + LaTeX source URLs.
 * Dependency-free (fetch + tiny XML pulls).
 */

export interface ArxivMeta {
  arxivId: string;
  title: string;
  authors: string[];
  year?: number;
  abstract: string;
  doi?: string;
  pdfUrl: string;
  sourceUrl: string;
}

export function parseArxivId(input: string): string | null {
  const s = input.trim();
  const m =
    s.match(/arxiv\.org\/(?:abs|pdf|src)\/([0-9]{4}\.[0-9]{4,5})(v[0-9]+)?/i) ??
    s.match(/^(?:arxiv:)?([0-9]{4}\.[0-9]{4,5})(v[0-9]+)?$/i) ??
    s.match(/arxiv\.org\/(?:abs|pdf)\/([a-z-]+\/[0-9]{7})(v[0-9]+)?/i);
  if (!m) return null;
  return m[1] + (m[2] ?? '');
}

function tag(xml: string, name: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'g');
  let m;
  while ((m = re.exec(xml))) out.push(m[1].trim());
  return out;
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function fetchArxivMeta(idOrUrl: string): Promise<ArxivMeta> {
  const id = parseArxivId(idOrUrl);
  if (!id) throw new Error(`Not an arXiv id or link: ${idOrUrl}`);
  const res = await fetch(`https://export.arxiv.org/api/query?id_list=${id}&max_results=1`);
  if (!res.ok) throw new Error(`arXiv API error ${res.status}`);
  const xml = await res.text();
  const entry = tag(xml, 'entry')[0];
  if (!entry || !tag(entry, 'id').length) throw new Error(`arXiv entry not found for ${id}`);
  const title = unescapeXml(tag(entry, 'title')[0] ?? id);
  const abstract = unescapeXml(tag(entry, 'summary')[0] ?? '');
  const authors = tag(entry, 'author').map((a) => unescapeXml(tag(a, 'name')[0] ?? ''));
  const published = tag(entry, 'published')[0];
  const doi = tag(entry, 'arxiv:doi')[0];
  return {
    arxivId: id,
    title,
    authors,
    year: published ? new Date(published).getFullYear() : undefined,
    abstract,
    doi: doi ? unescapeXml(doi) : undefined,
    pdfUrl: `https://arxiv.org/pdf/${id}`,
    sourceUrl: `https://arxiv.org/src/${id}`,
  };
}

export async function searchArxiv(query: string, max = 10): Promise<ArxivMeta[]> {
  const res = await fetch(
    `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&max_results=${max}`,
  );
  if (!res.ok) throw new Error(`arXiv API error ${res.status}`);
  const xml = await res.text();
  return tag(xml, 'entry')
    .map((entry) => {
      const idUrl = tag(entry, 'id')[0] ?? '';
      const id = parseArxivId(idUrl) ?? '';
      const published = tag(entry, 'published')[0];
      return {
        arxivId: id,
        title: unescapeXml(tag(entry, 'title')[0] ?? ''),
        authors: tag(entry, 'author').map((a) => unescapeXml(tag(a, 'name')[0] ?? '')),
        year: published ? new Date(published).getFullYear() : undefined,
        abstract: unescapeXml(tag(entry, 'summary')[0] ?? ''),
        pdfUrl: `https://arxiv.org/pdf/${id}`,
        sourceUrl: `https://arxiv.org/src/${id}`,
      };
    })
    .filter((e) => e.arxivId);
}
