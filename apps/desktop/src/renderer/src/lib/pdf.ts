import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import PdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Highlight, HighlightRect } from '@paperdeck/core';
import { paperUrl, newId } from './ipc';

pdfjs.GlobalWorkerOptions.workerSrc = PdfWorker;

const cache = new Map<string, Promise<PDFDocumentProxy>>();

export function loadPdf(filePath: string): Promise<PDFDocumentProxy> {
  let p = cache.get(filePath);
  if (!p) {
    p = pdfjs.getDocument({ url: paperUrl(filePath) }).promise;
    cache.set(filePath, p);
  }
  return p;
}

/** PNG data-URL of page 1 — the library card blurs it with CSS. */
export async function renderCover(filePath: string, width = 280): Promise<string> {
  const doc = await loadPdf(filePath);
  const page = await doc.getPage(1);
  const vp1 = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / vp1.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d')!;
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas.toDataURL('image/png');
}

/** Full text grouped into rough paragraphs (used for AI features). */
export async function extractParagraphs(filePath: string, maxPages = 60): Promise<string[]> {
  const doc = await loadPdf(filePath);
  const paras: string[] = [];
  let current = '';
  const pages = Math.min(doc.numPages, maxPages);
  for (let i = 1; i <= pages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let lastY: number | null = null;
    for (const item of content.items as any[]) {
      if (typeof item.str !== 'string') continue;
      const y = item.transform?.[5] ?? 0;
      const gap = lastY !== null ? Math.abs(lastY - y) : 0;
      if (lastY !== null && gap > (item.height || 10) * 1.8 && current.trim().length > 0) {
        if (current.trim().length > 80) paras.push(current.trim());
        else current += ' ';
        if (current.trim().length > 80) current = '';
      }
      current += item.str + (item.hasEOL ? ' ' : ' ');
      lastY = y;
    }
  }
  if (current.trim().length > 80) paras.push(current.trim());
  return paras.filter((p) => p.length > 0);
}

export async function extractFullText(filePath: string, maxPages = 40): Promise<string> {
  return (await extractParagraphs(filePath, maxPages)).join('\n\n');
}

/**
 * Locate a verbatim quote in the PDF and return normalized highlight rects
 * (used by AI auto-highlighting). Matching ignores case and punctuation.
 */
export async function findQuoteRects(
  filePath: string,
  quote: string,
  maxPages = 60,
): Promise<HighlightRect[]> {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const q = norm(quote);
  if (q.length < 8) return [];
  const doc = await loadPdf(filePath);
  const pages = Math.min(doc.numPages, maxPages);
  for (let p = 1; p <= pages; p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items = (content.items as any[]).filter((it) => it.str && it.str.trim());
    let pageNorm = '';
    const owner: number[] = [];
    items.forEach((it, idx) => {
      const n = norm(it.str);
      pageNorm += n;
      for (let k = 0; k < n.length; k++) owner.push(idx);
    });
    const at = pageNorm.indexOf(q);
    if (at === -1) continue;
    const rects: HighlightRect[] = [];
    for (let i = owner[at]; i <= owner[at + q.length - 1]; i++) {
      const it = items[i];
      const t = it.transform;
      const h = it.height || Math.hypot(t[2], t[3]);
      // PDF user space is bottom-left origin; flip to top-based normalized.
      rects.push({
        page: p,
        x: t[4] / vp.width,
        y: 1 - (t[5] + h) / vp.height,
        w: (it.width || 1) / vp.width,
        h: (h * 1.15) / vp.height,
      });
    }
    return rects;
  }
  return [];
}

/**
 * Import highlights/notes embedded as PDF annotations — covers Apple
 * Preview markups and Zotero PDFs exported with annotations.
 */
export async function importEmbeddedAnnotations(
  paperId: string,
  filePath: string,
  from: 'zotero' | 'preview',
): Promise<Highlight[]> {
  const doc = await loadPdf(filePath);
  const out: Highlight[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const annots = await page.getAnnotations();
    for (const a of annots as any[]) {
      if (a.subtype !== 'Highlight' && a.subtype !== 'Underline' && a.subtype !== 'Squiggly')
        continue;
      const rects: HighlightRect[] = [];
      const qp = a.quadPoints;
      const pushRect = (xs: number[], ys: number[]) => {
        const x0 = Math.min(...xs);
        const x1 = Math.max(...xs);
        const y0 = Math.min(...ys);
        const y1 = Math.max(...ys);
        rects.push({
          page: i,
          x: x0 / vp.width,
          y: 1 - y1 / vp.height,
          w: (x1 - x0) / vp.width,
          h: (y1 - y0) / vp.height,
        });
      };
      if (qp && qp.length) {
        // quadPoints come either flat [x1,y1,...] or as [{x,y}...] groups of 4
        if (typeof qp[0] === 'number') {
          for (let k = 0; k + 7 < qp.length; k += 8) {
            pushRect([qp[k], qp[k + 2], qp[k + 4], qp[k + 6]], [qp[k + 1], qp[k + 3], qp[k + 5], qp[k + 7]]);
          }
        } else {
          for (let k = 0; k + 3 < qp.length; k += 4) {
            const grp = qp.slice(k, k + 4) as { x: number; y: number }[];
            pushRect(grp.map((p) => p.x), grp.map((p) => p.y));
          }
        }
      } else if (a.rect) {
        pushRect([a.rect[0], a.rect[2]], [a.rect[1], a.rect[3]]);
      }
      if (!rects.length) continue;
      out.push({
        id: newId('hl'),
        paperId,
        colorKey: 'u',
        rects,
        text: a.contentsObj?.str || a.contents || '',
        note: a.contentsObj?.str || a.contents || undefined,
        createdAt: new Date().toISOString(),
        importedFrom: from,
      });
    }
  }
  return out;
}
