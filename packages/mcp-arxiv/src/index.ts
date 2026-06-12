#!/usr/bin/env node
/**
 * PaperDeck arXiv MCP server (stdio).
 *
 * Downloads arXiv papers (PDF + LaTeX source) and local PDFs into the
 * PaperDeck inbox directory (~/PaperDeck/inbox by default, overridable via
 * PAPERDECK_INBOX). The desktop app watches that folder and ingests anything
 * that appears there.
 *
 * arXiv parsing/metadata/search logic lives in @paperdeck/core
 * (packages/core/src/arxiv.ts) and is vendored at build time — see
 * scripts/vendor-core.mjs.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { execFile } from 'node:child_process';
import { mkdir, readdir, copyFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import {
  parseArxivId,
  fetchArxivMeta,
  searchArxiv,
  type ArxivMeta,
} from './vendor/arxiv.js';

const execFileP = promisify(execFile);

/** Inbox root the desktop app watches. Override with PAPERDECK_INBOX. */
function inboxRoot(): string {
  return process.env.PAPERDECK_INBOX ?? path.join(homedir(), 'PaperDeck', 'inbox');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

const textResult = (text: string) => ({
  content: [{ type: 'text' as const, text }],
});

/* ------------------------------------------------------------------ */
/* arXiv download                                                      */
/* ------------------------------------------------------------------ */

interface DownloadResult {
  dir: string;
  meta: ArxivMeta;
  latexNote: string;
}

/**
 * Fetches the e-print archive and extracts it into <dir>/source.
 * Handles both gzipped tarballs and single gzipped .tex files; reports
 * (rather than throws) when no usable source exists, so a missing LaTeX
 * source never fails the whole download.
 */
async function fetchLatexSource(meta: ArxivMeta, dir: string): Promise<string> {
  let archivePath: string | undefined;
  try {
    const res = await fetch(meta.sourceUrl);
    if (!res.ok) return `LaTeX source unavailable (HTTP ${res.status})`;
    const buf = Buffer.from(await res.arrayBuffer());
    const sourceDir = path.join(dir, 'source');
    await mkdir(sourceDir, { recursive: true });
    archivePath = path.join(dir, 'eprint.tar.gz');
    await writeFile(archivePath, buf);
    try {
      await execFileP('tar', ['-xzf', archivePath, '-C', sourceDir]);
      return `LaTeX source extracted to ${sourceDir}`;
    } catch {
      // Not a tarball — old single-file e-prints are just a gzipped .tex.
      try {
        const tex = gunzipSync(buf);
        const texPath = path.join(sourceDir, 'main.tex');
        await writeFile(texPath, tex);
        return `LaTeX source (single file) written to ${texPath}`;
      } catch {
        return 'LaTeX source skipped: e-print is neither a tarball nor gzipped TeX (likely PDF-only submission)';
      }
    }
  } catch (e) {
    return `LaTeX source failed: ${errMsg(e)}`;
  } finally {
    if (archivePath) await rm(archivePath, { force: true }).catch(() => {});
  }
}

async function downloadPaper(input: string, withLatex: boolean): Promise<DownloadResult> {
  const meta = await fetchArxivMeta(input);
  // Old-style ids like "cs/9901001" contain a slash; keep one dir per paper.
  const dir = path.join(inboxRoot(), meta.arxivId.replace(/\//g, '-'));
  await mkdir(dir, { recursive: true });

  const pdfRes = await fetch(meta.pdfUrl);
  if (!pdfRes.ok) throw new Error(`PDF download failed (HTTP ${pdfRes.status}) from ${meta.pdfUrl}`);
  await writeFile(path.join(dir, 'paper.pdf'), Buffer.from(await pdfRes.arrayBuffer()));

  const latexNote = withLatex ? await fetchLatexSource(meta, dir) : 'LaTeX source skipped (withLatex=false)';

  await writeFile(
    path.join(dir, 'meta.json'),
    JSON.stringify({ ...meta, downloadedAt: new Date().toISOString() }, null, 2),
  );

  return { dir, meta, latexNote };
}

function summarizeDownload(r: DownloadResult): string {
  const { meta } = r;
  return [
    `Downloaded "${meta.title}" (${meta.arxivId}${meta.year ? `, ${meta.year}` : ''})`,
    `Authors: ${meta.authors.join(', ')}`,
    `Saved to: ${r.dir}`,
    `  - meta.json, paper.pdf`,
    `  - ${r.latexNote}`,
    'PaperDeck will pick it up from the inbox automatically.',
  ].join('\n');
}

/* ------------------------------------------------------------------ */
/* Folder import                                                       */
/* ------------------------------------------------------------------ */

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'untitled'
  );
}

/* ------------------------------------------------------------------ */
/* Server                                                              */
/* ------------------------------------------------------------------ */

const server = new McpServer({ name: 'paperdeck-arxiv', version: '0.1.0' });

server.registerTool(
  'arxiv_download',
  {
    title: 'Download arXiv paper into PaperDeck',
    description:
      'Fetch metadata for an arXiv paper (by id or URL), download its PDF and, by default, ' +
      'its LaTeX e-print source, and place everything into the PaperDeck inbox folder ' +
      '(<inbox>/<arxivId>/ with meta.json, paper.pdf, source/). The PaperDeck desktop app ' +
      'watches the inbox and ingests it automatically.',
    inputSchema: {
      input: z.string().describe('arXiv id (e.g. 1706.03762) or URL (abs/pdf link)'),
      withLatex: z
        .boolean()
        .optional()
        .describe('Also download and extract the LaTeX e-print source (default true)'),
    },
  },
  async ({ input, withLatex }) => {
    const result = await downloadPaper(input, withLatex ?? true);
    return textResult(summarizeDownload(result));
  },
);

server.registerTool(
  'arxiv_search',
  {
    title: 'Search arXiv',
    description:
      'Search arXiv and return a formatted list of matches (id, title, authors, year, one-line abstract). ' +
      'Use arxiv_download or arxiv_import_list to pull results into PaperDeck.',
    inputSchema: {
      query: z.string().describe('Free-text search query'),
      max: z.number().int().min(1).max(50).optional().describe('Max results (default 10)'),
    },
  },
  async ({ query, max }) => {
    const results = await searchArxiv(query, max ?? 10);
    if (!results.length) return textResult(`No arXiv results for "${query}".`);
    const lines = results.map((r, i) => {
      const oneLine = r.abstract.length > 180 ? `${r.abstract.slice(0, 177)}...` : r.abstract;
      return [
        `${i + 1}. [${r.arxivId}] ${r.title}${r.year ? ` (${r.year})` : ''}`,
        `   ${r.authors.join(', ')}`,
        `   ${oneLine}`,
      ].join('\n');
    });
    return textResult(`arXiv results for "${query}":\n\n${lines.join('\n\n')}`);
  },
);

server.registerTool(
  'arxiv_import_list',
  {
    title: 'Batch-import arXiv papers',
    description:
      'Download a list of arXiv papers (ids or URLs) into the PaperDeck inbox, one at a time ' +
      'with a 3 second pause between requests (arXiv rate-limit etiquette). ' +
      'Returns a per-item success/failure summary.',
    inputSchema: {
      inputs: z.array(z.string()).min(1).describe('arXiv ids or URLs to import'),
    },
  },
  async ({ inputs }) => {
    const lines: string[] = [];
    let ok = 0;
    for (let i = 0; i < inputs.length; i++) {
      if (i > 0) await sleep(3000);
      const input = inputs[i];
      try {
        const r = await downloadPaper(input, true);
        ok++;
        lines.push(`OK   ${input} -> ${r.dir} ("${r.meta.title}"; ${r.latexNote})`);
      } catch (e) {
        lines.push(`FAIL ${input}: ${errMsg(e)}`);
      }
    }
    lines.push('', `${ok}/${inputs.length} imported into ${inboxRoot()}.`);
    return textResult(lines.join('\n'));
  },
);

server.registerTool(
  'folder_import',
  {
    title: 'Import local PDFs into PaperDeck',
    description:
      'Scan a local folder for *.pdf files and copy each into the PaperDeck inbox as ' +
      '<inbox>/local-<slug>/paper.pdf with a minimal meta.json, so the desktop app ingests them.',
    inputSchema: {
      path: z.string().describe('Absolute path of the folder to scan'),
    },
  },
  async ({ path: folder }) => {
    const entries = await readdir(folder, { withFileTypes: true });
    const pdfs = entries.filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.pdf'));
    if (!pdfs.length) return textResult(`No PDF files found in ${folder}.`);

    const imported: string[] = [];
    const usedSlugs = new Set<string>();
    for (const entry of pdfs) {
      const title = entry.name.replace(/\.pdf$/i, '');
      let slug = slugify(title);
      for (let n = 2; usedSlugs.has(slug); n++) slug = `${slugify(title)}-${n}`;
      usedSlugs.add(slug);

      const dir = path.join(inboxRoot(), `local-${slug}`);
      await mkdir(dir, { recursive: true });
      await copyFile(path.join(folder, entry.name), path.join(dir, 'paper.pdf'));
      await writeFile(
        path.join(dir, 'meta.json'),
        JSON.stringify(
          { title, importedFrom: 'folder', downloadedAt: new Date().toISOString() },
          null,
          2,
        ),
      );
      imported.push(dir);
    }
    return textResult(
      [`Imported ${imported.length} PDF(s) from ${folder}:`, ...imported.map((d) => `  ${d}`)].join('\n'),
    );
  },
);

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

async function main(): Promise<void> {
  if (process.argv.includes('--selftest')) {
    const id = parseArxivId('https://arxiv.org/abs/1706.03762');
    if (id !== '1706.03762') {
      console.error(`selftest FAILED: parseArxivId returned ${JSON.stringify(id)}`);
      process.exit(1);
    }
    console.log(`OK parseArxivId -> ${id} (inbox: ${inboxRoot()})`);
    return;
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  // stdout is reserved for JSON-RPC; log to stderr only.
  console.error(`paperdeck-arxiv MCP server running on stdio (inbox: ${inboxRoot()})`);
}

main().catch((e) => {
  console.error('Fatal:', e);
  process.exit(1);
});
