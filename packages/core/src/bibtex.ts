import type { CitationEntry, Paper } from './types.js';

/**
 * Citation management: BibTeX entries are derived from paper metadata and
 * regenerated whenever a paper changes, so the .bib stays consistent no
 * matter how sections are dragged around or pulled into the workspace.
 */

function stripDiacritics(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

export function citeKeyFor(paper: Paper, taken: Set<string>): string {
  const first = paper.authors[0] ?? 'anon';
  const lastName = stripDiacritics(first.split(/\s+/).pop() ?? 'anon')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  const word =
    stripDiacritics(paper.title)
      .toLowerCase()
      .split(/\s+/)
      .find((w) => w.length > 3 && /^[a-z]/.test(w)) ?? 'paper';
  let base = `${lastName}${paper.year ?? ''}${word.replace(/[^a-z]/g, '')}`;
  let key = base;
  let n = 2;
  while (taken.has(key)) key = `${base}${n++}`;
  return key;
}

function bibEscape(s: string): string {
  return s.replace(/[{}]/g, '').replace(/([&%$#_])/g, '\\$1');
}

export function bibtexFor(paper: Paper, citeKey: string): string {
  const isArxiv = !!paper.arxivId;
  const lines: string[] = [];
  lines.push(`@${isArxiv ? 'article' : 'misc'}{${citeKey},`);
  lines.push(`  title = {${bibEscape(paper.title)}},`);
  if (paper.authors.length)
    lines.push(`  author = {${paper.authors.map(bibEscape).join(' and ')}},`);
  if (paper.year) lines.push(`  year = {${paper.year}},`);
  if (paper.arxivId) {
    lines.push(`  journal = {arXiv preprint arXiv:${paper.arxivId}},`);
    lines.push(`  eprint = {${paper.arxivId}},`);
    lines.push(`  archivePrefix = {arXiv},`);
  }
  if (paper.doi) lines.push(`  doi = {${paper.doi}},`);
  lines.push('}');
  return lines.join('\n');
}

/** Rebuild the full citation list for a project from its papers. */
export function syncCitations(
  projectId: string,
  papers: Paper[],
  existing: CitationEntry[],
): CitationEntry[] {
  const taken = new Set<string>();
  const byPaper = new Map(existing.map((c) => [c.paperId, c]));
  return papers.map((p) => {
    const prev = byPaper.get(p.id);
    const citeKey = prev?.citeKey ?? citeKeyFor(p, taken);
    taken.add(citeKey);
    return {
      id: prev?.id ?? `cit_${p.id}`,
      projectId,
      paperId: p.id,
      citeKey,
      bibtex: bibtexFor(p, citeKey),
      updatedAt: new Date().toISOString(),
    };
  });
}

export function bibFileFor(citations: CitationEntry[]): string {
  return citations.map((c) => c.bibtex).join('\n\n') + '\n';
}
