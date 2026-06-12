import { promises as fs, createWriteStream } from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { Paper, fetchArxivMeta } from '@paperdeck/core';
import { inboxDir, papersDir } from './store.js';

const execFileP = promisify(execFile);

/**
 * Paper ingestion: arXiv links (PDF + LaTeX source), local folders/files,
 * and the MCP inbox (~/PaperDeck/inbox) written by @paperdeck/mcp-arxiv.
 */

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

async function download(url: string, dest: string): Promise<void> {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Download failed ${res.status}: ${url}`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(dest));
}

/** arXiv e-prints are either a gzipped tarball or a single gzipped .tex. */
async function extractLatexSource(archive: string, destDir: string): Promise<boolean> {
  await fs.mkdir(destDir, { recursive: true });
  try {
    await execFileP('tar', ['-xzf', archive, '-C', destDir]);
    return true;
  } catch {
    try {
      const { stdout } = await execFileP('gunzip', ['-c', archive], {
        maxBuffer: 64 * 1024 * 1024,
      });
      await fs.writeFile(path.join(destDir, 'main.tex'), stdout, 'utf8');
      return true;
    } catch {
      return false;
    }
  }
}

export async function addArxivPaper(projectId: string, idOrUrl: string): Promise<Paper> {
  const meta = await fetchArxivMeta(idOrUrl);
  const dir = path.join(papersDir(), meta.arxivId.replace('/', '_'));
  await fs.mkdir(dir, { recursive: true });
  const pdfPath = path.join(dir, 'paper.pdf');
  await download(meta.pdfUrl, pdfPath);

  let latexDir: string | null = null;
  try {
    const archive = path.join(dir, 'source.tar.gz');
    await download(meta.sourceUrl, archive);
    const srcDir = path.join(dir, 'source');
    if (await extractLatexSource(archive, srcDir)) latexDir = srcDir;
    await fs.rm(archive, { force: true });
  } catch {
    /* source not available for all papers — PDF still imported */
  }

  return {
    id: newId('pap'),
    projectId,
    title: meta.title,
    authors: meta.authors,
    year: meta.year,
    abstract: meta.abstract,
    keyTerms: [],
    arxivId: meta.arxivId,
    doi: meta.doi,
    filePath: pdfPath,
    latexDir,
    importedFrom: 'arxiv',
    addedAt: new Date().toISOString(),
  };
}

export async function scanFolderForPdfs(folder: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 3) return;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && !e.name.startsWith('.')) await walk(p, depth + 1);
      else if (e.isFile() && e.name.toLowerCase().endsWith('.pdf')) out.push(p);
    }
  };
  await walk(folder, 0);
  return out;
}

export function paperFromPdfPath(
  projectId: string,
  filePath: string,
  importedFrom: Paper['importedFrom'],
): Paper {
  return {
    id: newId('pap'),
    projectId,
    title: path.basename(filePath, '.pdf').replace(/[_-]+/g, ' '),
    authors: [],
    keyTerms: [],
    filePath,
    importedFrom,
    addedAt: new Date().toISOString(),
  };
}

interface InboxMeta {
  arxivId?: string;
  title?: string;
  authors?: string[];
  year?: number;
  abstract?: string;
  doi?: string;
  importedFrom?: string;
}

/** Ingest entries dropped into the inbox by the MCP server; moves them into papersDir. */
export async function ingestInbox(projectId: string): Promise<Paper[]> {
  const entries = await fs.readdir(inboxDir(), { withFileTypes: true }).catch(() => []);
  const papers: Paper[] = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const src = path.join(inboxDir(), e.name);
    const pdf = path.join(src, 'paper.pdf');
    try {
      await fs.access(pdf);
    } catch {
      continue; // still downloading or malformed
    }
    let meta: InboxMeta = {};
    try {
      meta = JSON.parse(await fs.readFile(path.join(src, 'meta.json'), 'utf8'));
    } catch {
      /* minimal import */
    }
    const dest = path.join(papersDir(), e.name);
    await fs.rm(dest, { recursive: true, force: true });
    await fs.rename(src, dest).catch(async () => {
      await fs.cp(src, dest, { recursive: true });
      await fs.rm(src, { recursive: true, force: true });
    });
    const srcDir = path.join(dest, 'source');
    const hasLatex = await fs
      .access(srcDir)
      .then(() => true)
      .catch(() => false);
    papers.push({
      id: newId('pap'),
      projectId,
      title: meta.title ?? e.name,
      authors: meta.authors ?? [],
      year: meta.year,
      abstract: meta.abstract,
      keyTerms: [],
      arxivId: meta.arxivId,
      doi: meta.doi,
      filePath: path.join(dest, 'paper.pdf'),
      latexDir: hasLatex ? srcDir : null,
      importedFrom: meta.arxivId ? 'arxiv' : 'folder',
      addedAt: new Date().toISOString(),
    });
  }
  return papers;
}

/** Read the main .tex of a paper's extracted LaTeX source (heuristic pick). */
export async function readLatexMain(latexDir: string): Promise<string | null> {
  const files = await fs.readdir(latexDir).catch(() => [] as string[]);
  const texs = files.filter((f) => f.endsWith('.tex'));
  if (!texs.length) return null;
  let best = texs[0];
  for (const t of texs) {
    const content = await fs.readFile(path.join(latexDir, t), 'utf8').catch(() => '');
    if (content.includes('\\documentclass')) {
      best = t;
      break;
    }
  }
  return fs.readFile(path.join(latexDir, best), 'utf8').catch(() => null);
}
