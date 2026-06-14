import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import * as pdfjs from 'pdfjs-dist';
import {
  Block,
  Highlight,
  HighlightKey,
  HighlightRect,
  Paper,
  WorkspaceDoc,
} from '@paperdeck/core';
import { useStore } from '../state/AppStore';
import { ipc, newId } from '../lib/ipc';
import { loadPdf, extractFullText } from '../lib/pdf';
import { ContextMenu, MenuEntry } from '../components/ContextMenu';
import { ChatPanel } from '../components/ChatPanel';
import { FactCheckPanel } from '../components/FactCheckPanel';
import { ExplainPanel } from '../components/ExplainPanel';
import { Latex, clampLatex } from '../components/Latex';
import { Icon } from '../components/Icon';
import { showImageTooltip, useVisualHover } from '../components/ImageTooltip';
import {
  clarify,
  generateAudiobook,
  lookForSourceInNotes,
  lookForSourceOnArxiv,
  makeFlashcards,
  makeQuiz,
  pseudocodeToCode,
  shorten,
  transferToGraph,
  SourceMatch,
} from '../lib/aiActions';

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

export function ensureWorkspaceDoc(d: {
  workspaceDocs: WorkspaceDoc[];
  project: { id: string };
}): WorkspaceDoc {
  if (!d.workspaceDocs.length) {
    d.workspaceDocs.push({
      id: newId('ws'),
      projectId: d.project.id,
      title: 'Workspace',
      blocks: [],
      updatedAt: new Date().toISOString(),
    });
  }
  return d.workspaceDocs[0];
}

function matchKey(e: KeyboardEvent, combo: string): boolean {
  const parts = combo.toLowerCase().split('+');
  const key = parts[parts.length - 1];
  const need = {
    ctrl: parts.includes('ctrl'),
    meta: parts.includes('meta') || parts.includes('cmd'),
    alt: parts.includes('alt'),
    shift: parts.includes('shift'),
  };
  return (
    e.key.toLowerCase() === key &&
    e.ctrlKey === need.ctrl &&
    e.metaKey === need.meta &&
    e.altKey === need.alt &&
    e.shiftKey === need.shift
  );
}

/** Selection → normalized rects per page + selected text. */
function selectionRects(pageEls: Map<number, HTMLDivElement>): {
  text: string;
  rects: HighlightRect[];
} {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return { text: '', rects: [] };
  const text = sel.toString().replace(/\s+/g, ' ').trim();
  const rects: HighlightRect[] = [];
  for (let r = 0; r < sel.rangeCount; r++) {
    for (const cr of Array.from(sel.getRangeAt(r).getClientRects())) {
      if (cr.width < 2 || cr.height < 2) continue;
      for (const [page, el] of pageEls) {
        const pr = el.getBoundingClientRect();
        if (cr.left >= pr.left - 2 && cr.right <= pr.right + 2 && cr.top >= pr.top - 2 && cr.bottom <= pr.bottom + 2) {
          rects.push({
            page,
            x: (cr.left - pr.left) / pr.width,
            y: (cr.top - pr.top) / pr.height,
            w: cr.width / pr.width,
            h: cr.height / pr.height,
          });
          break;
        }
      }
    }
  }
  return { text, rects };
}

/* ------------------------------------------------------------------ */
/* single page                                                         */
/* ------------------------------------------------------------------ */

function PdfPage({
  doc,
  pageNum,
  width,
  highlights,
  colors,
  areaMode,
  onAreaSelect,
  onHighlightContext,
  register,
}: {
  doc: PDFDocumentProxy;
  pageNum: number;
  width: number;
  highlights: Highlight[];
  colors: Record<HighlightKey, string>;
  areaMode: boolean;
  onAreaSelect: (dataUrl: string) => void;
  onHighlightContext: (e: React.MouseEvent, h: Highlight) => void;
  register: (page: number, el: HTMLDivElement | null) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: width, h: width * 1.32 });
  const [rendered, setRendered] = useState(false);
  const [visible, setVisible] = useState(pageNum <= 3);
  const area = useRef<{ x0: number; y0: number } | null>(null);
  const [areaRect, setAreaRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  // Re-rasterize at the new scale when the zoom (page width) changes.
  useEffect(() => {
    setRendered(false);
  }, [width]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => entries.forEach((en) => en.isIntersecting && setVisible(true)),
      { rootMargin: '600px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || rendered) return;
    let cancelled = false;
    void (async () => {
      const page = await doc.getPage(pageNum);
      if (cancelled) return;
      const vp1 = page.getViewport({ scale: 1 });
      const scale = width / vp1.width;
      const viewport = page.getViewport({ scale });
      setSize({ w: viewport.width, h: viewport.height });
      const canvas = hostRef.current?.querySelector('canvas');
      if (!canvas) return;
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      const ctx = canvas.getContext('2d')!;
      await page.render({
        canvasContext: ctx,
        viewport,
        transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
      }).promise;
      if (cancelled) return;

      // Custom text layer: positioned spans so native selection works.
      const layer = hostRef.current?.querySelector('.textlayer') as HTMLDivElement | null;
      if (layer) {
        layer.innerHTML = '';
        const content = await page.getTextContent();
        const measure = document.createElement('canvas').getContext('2d')!;
        for (const item of content.items as any[]) {
          if (!item.str) continue;
          const t = pdfjs.Util.transform(viewport.transform, item.transform);
          const fontHeight = Math.hypot(t[2], t[3]);
          const span = document.createElement('span');
          span.textContent = item.str;
          span.style.left = `${t[4]}px`;
          span.style.top = `${t[5] - fontHeight}px`;
          span.style.fontSize = `${fontHeight}px`;
          span.style.fontFamily = 'sans-serif';
          measure.font = `${fontHeight}px sans-serif`;
          const w = measure.measureText(item.str).width;
          if (w > 0 && item.width) {
            span.style.transform = `scaleX(${(item.width * viewport.scale) / w})`;
          }
          layer.appendChild(span);
        }
      }
      setRendered(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, rendered, doc, pageNum, width]);

  /* area selection (pseudocode OCR) */
  const onMouseDown = (e: React.MouseEvent) => {
    if (!areaMode || e.button !== 0) return;
    e.preventDefault();
    const pr = hostRef.current!.getBoundingClientRect();
    area.current = { x0: e.clientX - pr.left, y0: e.clientY - pr.top };
    setAreaRect({ x: area.current.x0, y: area.current.y0, w: 0, h: 0 });
  };
  const onMouseMove = (e: React.MouseEvent) => {
    if (!areaMode || !area.current) return;
    const pr = hostRef.current!.getBoundingClientRect();
    const x1 = e.clientX - pr.left;
    const y1 = e.clientY - pr.top;
    setAreaRect({
      x: Math.min(area.current.x0, x1),
      y: Math.min(area.current.y0, y1),
      w: Math.abs(x1 - area.current.x0),
      h: Math.abs(y1 - area.current.y0),
    });
  };
  const onMouseUp = () => {
    if (!areaMode || !area.current || !areaRect) return;
    area.current = null;
    if (areaRect.w > 12 && areaRect.h > 12) {
      const canvas = hostRef.current!.querySelector('canvas')!;
      const ratio = canvas.width / canvas.clientWidth;
      const crop = document.createElement('canvas');
      crop.width = areaRect.w * ratio;
      crop.height = areaRect.h * ratio;
      crop
        .getContext('2d')!
        .drawImage(
          canvas,
          areaRect.x * ratio,
          areaRect.y * ratio,
          areaRect.w * ratio,
          areaRect.h * ratio,
          0,
          0,
          crop.width,
          crop.height,
        );
      onAreaSelect(crop.toDataURL('image/png'));
    }
    setAreaRect(null);
  };

  return (
    <div
      className="pdfpage"
      style={{ width: size.w, height: size.h, cursor: areaMode ? 'crosshair' : undefined }}
      ref={(el) => {
        (hostRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
        register(pageNum, el);
      }}
      data-page={pageNum}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
    >
      <canvas />
      <div className="textlayer" style={{ userSelect: areaMode ? 'none' : 'text' }} />
      {highlights.map((h) =>
        h.rects
          .filter((r) => r.page === pageNum)
          .map((r, i) => (
            <div
              key={h.id + i}
              className="hlrect"
              title={h.note ? `Note: ${h.note}` : h.text.slice(0, 120)}
              style={{
                left: `${r.x * 100}%`,
                top: `${r.y * 100}%`,
                width: `${r.w * 100}%`,
                height: `${r.h * 100}%`,
                background: colors[h.colorKey],
                opacity: 0.45,
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onHighlightContext(e, h);
              }}
            />
          )),
      )}
      {areaRect && (
        <div
          className="areaselect"
          style={{ left: areaRect.x, top: areaRect.y, width: areaRect.w, height: areaRect.h }}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* reader view                                                         */
/* ------------------------------------------------------------------ */

type SideTab = 'highlights' | 'latex' | 'factcheck';

export function ReaderView() {
  const { data, mutate, settings, setSettings, readerPaperId, readerTargetPage, toast, setBusy, setView, playAudiobook, searchInGlossary } =
    useStore();
  const paper: Paper | undefined = data?.papers.find((p) => p.id === readerPaperId);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; entries: MenuEntry[] } | null>(null);
  const [areaMode, setAreaMode] = useState(false);
  const [sideTab, setSideTab] = useState<SideTab>('highlights');
  const [latexSource, setLatexSource] = useState<string | null>(null);
  const [resultModal, setResultModal] = useState<{ title: string; text: string } | null>(null);
  const [sourcesModal, setSourcesModal] = useState<{ title: string; matches: SourceMatch[] } | null>(null);
  const [codeModal, setCodeModal] = useState<{ text: string } | null>(null);
  const [explain, setExplain] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const pageEls = useRef(new Map<number, HTMLDivElement>());
  const pagesRef = useRef<HTMLDivElement>(null);

  useVisualHover(settings.visualMode, settings.visualModeDwellMs);

  useEffect(() => {
    setDoc(null);
    pageEls.current.clear();
    if (paper) void loadPdf(paper.filePath).then(setDoc);
    if (paper?.latexDir) {
      void ipc.latex.readMain(paper.latexDir).then(setLatexSource);
    } else setLatexSource(null);
  }, [paper?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (readerTargetPage && doc) {
      setTimeout(() => {
        pageEls.current.get(readerTargetPage)?.scrollIntoView({ block: 'start' });
      }, 300);
    }
  }, [readerTargetPage, doc]);

  const highlightSelection = useCallback(
    (colorKey: HighlightKey) => {
      if (!paper) return;
      const { text, rects } = selectionRects(pageEls.current);
      if (!rects.length) return;
      const h: Highlight = {
        id: newId('hl'),
        paperId: paper.id,
        colorKey,
        rects,
        text,
        createdAt: new Date().toISOString(),
      };
      mutate((d) => d.highlights.push(h));
      window.getSelection()?.removeAllRanges();
    },
    [paper, mutate],
  );

  /* global keys: u/i/o/p highlight + ctrl+s area mode (remappable) */
  useEffect(() => {
    const kb = settings.keybindings;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
        return;
      if (matchKey(e, kb.pseudocodeSelect)) {
        e.preventDefault();
        setAreaMode((m) => !m);
        return;
      }
      const map: [string, HighlightKey][] = [
        [kb.highlightU, 'u'],
        [kb.highlightI, 'i'],
        [kb.highlightO, 'o'],
        [kb.highlightP, 'p'],
      ];
      for (const [combo, key] of map) {
        if (matchKey(e, combo)) {
          e.preventDefault();
          highlightSelection(key);
          return;
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settings.keybindings, highlightSelection]);

  const highlights = useMemo(
    () => (data && paper ? data.highlights.filter((h) => h.paperId === paper.id) : []),
    [data, paper],
  );

  if (!data) return null;
  if (!paper)
    return (
      <div className="viewbody">
        <div className="muted">Open a paper from the Library (double-click a card).</div>
      </div>
    );

  /* ---------------- extraction into workspace ---------------- */

  const extractHighlights = (colorKey?: HighlightKey) => {
    const hs = highlights.filter((h) => !colorKey || h.colorKey === colorKey);
    if (!hs.length) return toast('No highlights to extract');
    mutate((d) => {
      const ws = ensureWorkspaceDoc(d);
      for (const h of hs) {
        const block: Block = {
          id: newId('blk'),
          type: 'extract',
          text: h.text || '(image highlight)',
          sourceRef: { paperId: paper.id, highlightId: h.id, page: h.rects[0]?.page },
        };
        ws.blocks.push(block);
      }
      ws.updatedAt = new Date().toISOString();
    });
    toast(`${hs.length} highlights pulled into workspace (with backlinks)`);
  };

  const transferNotes = () => {
    const hs = highlights.filter((h) => h.note);
    if (!hs.length) return toast('No notes on highlights yet');
    mutate((d) => {
      const ws = ensureWorkspaceDoc(d);
      for (const h of hs) {
        ws.blocks.push({
          id: newId('blk'),
          type: 'extract',
          text: h.note!,
          sourceRef: { paperId: paper.id, highlightId: h.id, page: h.rects[0]?.page },
        });
      }
      ws.updatedAt = new Date().toISOString();
    });
    toast(`${hs.length} notes transferred to workspace`);
  };

  /* ---------------- context menus ---------------- */

  const runBusy = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      toast(String((e as Error).message ?? e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const selectionMenu = (x: number, y: number, text: string): MenuEntry[] => [
    {
      label: 'Explain — learning track, videos, papers',
      icon: 'sparkles',
      onClick: () => setExplain(text),
    },
    {
      label: 'Search in glossary',
      icon: 'search',
      onClick: () => searchInGlossary(text),
    },
    { sep: true },
    { heading: 'Highlight' },
    {
      label: `${settings.highlightMeanings.u} (${settings.keybindings.highlightU})`,
      swatch: settings.highlightColors.u,
      onClick: () => highlightSelection('u'),
    },
    {
      label: `${settings.highlightMeanings.i} (${settings.keybindings.highlightI})`,
      swatch: settings.highlightColors.i,
      onClick: () => highlightSelection('i'),
    },
    {
      label: `${settings.highlightMeanings.o} (${settings.keybindings.highlightO})`,
      swatch: settings.highlightColors.o,
      onClick: () => highlightSelection('o'),
    },
    {
      label: `${settings.highlightMeanings.p} (${settings.keybindings.highlightP})`,
      swatch: settings.highlightColors.p,
      onClick: () => highlightSelection('p'),
    },
    { sep: true },
    {
      label: 'Shorten',
      icon: 'scissors',
      onClick: () =>
        void runBusy('Shortening…', async () =>
          setResultModal({ title: 'Shortened', text: await shorten(text) }),
        ),
    },
    {
      label: 'Clarify',
      icon: 'lightbulb',
      onClick: () =>
        void runBusy('Clarifying…', async () =>
          setResultModal({ title: 'Clarified', text: await clarify(data, text) }),
        ),
    },
    { sep: true },
    {
      label: 'Look for source from notes',
      icon: 'note',
      onClick: () =>
        void runBusy('Searching your notes…', async () =>
          setSourcesModal({ title: 'Sources in your notes', matches: await lookForSourceInNotes(data, text) }),
        ),
    },
    {
      label: 'Look for source from arXiv',
      icon: 'web',
      onClick: () =>
        void runBusy('Searching arXiv…', async () =>
          setSourcesModal({ title: 'Sources on arXiv', matches: await lookForSourceOnArxiv(text) }),
        ),
    },
    { sep: true },
    {
      label: 'Transfer into graph',
      icon: 'mindmap',
      onClick: () =>
        void runBusy('Building mindmap…', async () => {
          const mm = await transferToGraph(data, text, `${paper.title.slice(0, 32)} — selection`, {
            paperId: paper.id,
          });
          mutate((d) => d.mindmaps.push(mm));
          toast('Mindmap created — see Mindmaps space');
          setView('mindmaps');
        }),
    },
    {
      label: 'Flashcards from selection',
      icon: 'cards',
      onClick: () =>
        void runBusy('Generating flashcards…', async () => {
          const cards = await makeFlashcards(data, text, { paperId: paper.id });
          mutate((d) => d.flashcards.push(...cards));
          toast(`${cards.length} flashcards created`);
        }),
    },
    {
      label: 'Quiz from selection',
      icon: 'quiz',
      onClick: () =>
        void runBusy('Generating quiz…', async () => {
          const qs = await makeQuiz(data, text, { paperId: paper.id });
          mutate((d) => d.quizQuestions.push(...qs));
          toast(`${qs.length} quiz questions created`);
        }),
    },
    { sep: true },
    {
      label: 'Convert pseudocode (selection)',
      icon: 'code',
      onClick: () => setCodeModal({ text }),
    },
    {
      label: paper.keyTerms.length ? 'Visual lookup (+ paper key terms)' : 'Visual lookup',
      icon: 'image',
      onClick: () => {
        // If the paper was summarised, bias image search with its key terms.
        const terms = paper.keyTerms.slice(0, 3).join(' ');
        const query = terms ? `${text.slice(0, 50)} ${terms}` : text.slice(0, 60);
        showImageTooltip(query, x, y);
      },
    },
  ];

  /** Hit-test highlight rects under a screen point (rects are pointer-transparent). */
  const highlightAtPoint = (clientX: number, clientY: number): Highlight | null => {
    for (const h of highlights) {
      for (const r of h.rects) {
        const pageEl = pageEls.current.get(r.page);
        if (!pageEl) continue;
        const pr = pageEl.getBoundingClientRect();
        const x = pr.left + r.x * pr.width;
        const y = pr.top + r.y * pr.height;
        if (
          clientX >= x &&
          clientX <= x + r.w * pr.width &&
          clientY >= y &&
          clientY <= y + r.h * pr.height
        )
          return h;
      }
    }
    return null;
  };

  const onReaderContext = (e: React.MouseEvent) => {
    e.preventDefault();
    const text = window.getSelection()?.toString().replace(/\s+/g, ' ').trim() ?? '';
    if (text) {
      setMenu({ x: e.clientX, y: e.clientY, entries: selectionMenu(e.clientX, e.clientY, text) });
      return;
    }
    // No selection: if the right-click landed on a highlight, show its menu.
    const h = highlightAtPoint(e.clientX, e.clientY);
    if (h) onHighlightContext(e, h);
  };

  const onHighlightContext = (e: React.MouseEvent, h: Highlight) => {
    setMenu({
      x: e.clientX,
      y: e.clientY,
      entries: [
        {
          label: 'Add / edit note',
          icon: 'note',
          onClick: () => {
            const note = window.prompt('Note for this highlight:', h.note ?? '');
            if (note !== null)
              mutate((d) => {
                const target = d.highlights.find((x) => x.id === h.id);
                if (target) target.note = note || undefined;
              });
          },
        },
        {
          label: 'Cycle color',
          icon: 'highlighter',
          onClick: () =>
            mutate((d) => {
              const target = d.highlights.find((x) => x.id === h.id);
              if (target) {
                const order: HighlightKey[] = ['u', 'i', 'o', 'p'];
                target.colorKey = order[(order.indexOf(target.colorKey) + 1) % 4];
              }
            }),
        },
        {
          label: 'Delete highlight',
          icon: 'trash',
          danger: true,
          onClick: () => mutate((d) => (d.highlights = d.highlights.filter((x) => x.id !== h.id))),
        },
      ],
    });
  };

  /* ---------------- pseudocode OCR ---------------- */

  const onAreaSelect = async (dataUrl: string) => {
    setAreaMode(false);
    setBusy('OCR…');
    try {
      const Tesseract = await import('tesseract.js');
      const res = await Tesseract.recognize(dataUrl, 'eng');
      setCodeModal({ text: res.data.text.trim() });
    } catch (e) {
      toast('OCR failed: ' + String((e as Error).message ?? e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const makeAudiobook = async (mode: 'narration' | 'dialogue') => {
    if (!data || !paper) return;
    try {
      const book = await generateAudiobook(data, paper, mode, settings, (p) => setBusy(p));
      mutate((d) => {
        (d.audiobooks ??= []).unshift(book);
      });
      playAudiobook(book);
      toast(`Audiobook ready — ${book.segments.length} segments. Playing now.`);
    } catch (e) {
      toast(String((e as Error).message ?? e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const pageWidth = Math.round(760 * zoom);
  const zoomBy = (delta: number) => setZoom((z) => Math.min(2.5, Math.max(0.5, Math.round((z + delta) * 100) / 100)));

  return (
    <>
      <div className="toolbar">
        <strong style={{ maxWidth: 480, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {paper.title}
        </strong>
        <span className="muted small">
          {areaMode ? '◉ area select — drag over pseudocode' : ''}
        </span>
        <div className="grow" />
        <div className="zoomctl" title="Zoom (also ⌘/Ctrl + scroll over the page)">
          <button className="small iconbtn" onClick={() => zoomBy(-0.1)} aria-label="Zoom out"><Icon name="minus" size={14} /></button>
          <button className="small" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <button className="small iconbtn" onClick={() => zoomBy(0.1)} aria-label="Zoom in"><Icon name="plus" size={14} /></button>
        </div>
        <select
          className="small"
          title="Reading mode"
          value={settings.readerPaperMode}
          onChange={(e) =>
            setSettings({ ...settings, readerPaperMode: e.target.value as typeof settings.readerPaperMode })
          }
        >
          <option value="normal">Paper: normal</option>
          <option value="dark">Paper: dark</option>
          <option value="sepia">Paper: sepia</option>
        </select>
        <button className="small" onClick={() => extractHighlights()}>
          <Icon name="export" size={14} /> Extract all
        </button>
        {(['u', 'i', 'o', 'p'] as HighlightKey[]).map((k) => (
          <button
            key={k}
            className="small iconbtn"
            title={`Extract ${settings.highlightMeanings[k]}`}
            onClick={() => extractHighlights(k)}
          >
            <span className="swatch" style={{ background: settings.highlightColors[k], margin: 0 }} />
          </button>
        ))}
        <button className="small" onClick={transferNotes}>
          Transfer notes
        </button>
        <button className="small" onClick={() => setExplain('')}>
          <Icon name="sparkles" size={14} /> Explain
        </button>
        <button
          className="small"
          onClick={(e) =>
            setMenu({
              x: e.clientX,
              y: e.clientY + 14,
              entries: [
                { heading: 'Generate audiobook' },
                {
                  label: 'Listenable narration',
                  icon: 'speaker',
                  onClick: () => void makeAudiobook('narration'),
                },
                {
                  label: 'Two-host podcast (NotebookLM-style)',
                  icon: 'audio',
                  onClick: () => void makeAudiobook('dialogue'),
                },
              ],
            })
          }
        >
          <Icon name="audio" size={14} /> Audiobook
        </button>
        <button
          className={`small ${sideTab === 'factcheck' ? 'primary' : ''}`}
          onClick={() => setSideTab(sideTab === 'factcheck' ? 'highlights' : 'factcheck')}
        >
          <Icon name="factcheck" size={14} /> Fact check
        </button>
        {latexSource && (
          <button className={`small ${sideTab === 'latex' ? 'primary' : ''}`} onClick={() => setSideTab(sideTab === 'latex' ? 'highlights' : 'latex')}>
            <Icon name="tex" size={14} /> TeX source
          </button>
        )}
      </div>

      <div className="reader" style={{ flex: 1, minHeight: 0 }}>
        <div
          className={`pages read-${settings.readerPaperMode}`}
          ref={pagesRef}
          onContextMenu={onReaderContext}
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              zoomBy(e.deltaY < 0 ? 0.1 : -0.1);
            }
          }}
        >
          {doc ? (
            Array.from({ length: doc.numPages }, (_, i) => (
              <PdfPage
                key={i + 1}
                doc={doc}
                pageNum={i + 1}
                width={pageWidth}
                highlights={highlights}
                colors={settings.highlightColors}
                areaMode={areaMode}
                onAreaSelect={(u) => void onAreaSelect(u)}
                onHighlightContext={onHighlightContext}
                register={(p, el) => {
                  if (el) pageEls.current.set(p, el);
                  else pageEls.current.delete(p);
                }}
              />
            ))
          ) : (
            <div className="muted">Loading PDF…</div>
          )}
        </div>

        <div className="sidepanel">
          {sideTab === 'highlights' && (
            <>
              <h3>
                Highlights ({highlights.length}) — keys{' '}
                <kbd>{settings.keybindings.highlightU}</kbd> <kbd>{settings.keybindings.highlightI}</kbd>{' '}
                <kbd>{settings.keybindings.highlightO}</kbd> <kbd>{settings.keybindings.highlightP}</kbd>
              </h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                {(['u', 'i', 'o', 'p'] as HighlightKey[]).map((k) => (
                  <span key={k} className="small" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <span className="swatch" style={{ background: settings.highlightColors[k] }} />
                    <kbd>{settings.keybindings[`highlight${k.toUpperCase()}`] ?? k}</kbd>{' '}
                    {settings.highlightMeanings[k]}
                  </span>
                ))}
              </div>
              {/* Grouped by color, each group titled with its configurable meaning. */}
              {(['u', 'i', 'o', 'p'] as HighlightKey[]).map((k) => {
                const group = highlights.filter((h) => h.colorKey === k);
                if (!group.length) return null;
                return (
                  <div key={k} className="hlgroup">
                    <div
                      className="hlgroup-head small"
                      style={{ borderLeft: `3px solid ${settings.highlightColors[k]}` }}
                    >
                      {settings.highlightMeanings[k] || `Color ${k.toUpperCase()}`}{' '}
                      <span className="muted">({group.length})</span>
                    </div>
                    {group.map((h) => (
                      <div
                        key={h.id}
                        className="hlitem"
                        style={{ cursor: 'pointer' }}
                        onClick={() =>
                          h.rects[0] && pageEls.current.get(h.rects[0].page)?.scrollIntoView({ block: 'center' })
                        }
                      >
                        <span className="swatch" style={{ background: settings.highlightColors[h.colorKey] }} />
                        <span className="small">
                          {h.text ? <Latex text={clampLatex(h.text, 220)} /> : '(area)'}
                        </span>
                        {h.note && (
                          <div className="small backlink" style={{ color: 'var(--accent)' }}>
                            <Icon name="note" size={12} /> {h.note}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })}
              {!highlights.length && (
                <div className="muted small">
                  Select text and press <kbd>u</kbd> <kbd>i</kbd> <kbd>o</kbd> <kbd>p</kbd> to
                  highlight in different colors. Right-click a highlight to attach a note.
                  Press <kbd>{settings.keybindings.pseudocodeSelect}</kbd> for pseudocode area-select.
                </div>
              )}
            </>
          )}
          {sideTab === 'latex' && latexSource && (
            <>
              <h3>arXiv LaTeX source</h3>
              <pre
                style={{ whiteSpace: 'pre-wrap', fontSize: 11.5, fontFamily: 'Menlo, monospace' }}
              >
                {latexSource.slice(0, 60000)}
              </pre>
            </>
          )}
          {sideTab === 'factcheck' && (
            <>
              <h3>Fact check</h3>
              <FactCheckPanel paper={paper} />
            </>
          )}
        </div>
      </div>

      <ChatPanel
        attachedTo={{ kind: 'paper', id: paper.id }}
        getContext={() => extractFullText(paper.filePath, 25)}
      />

      {menu && <ContextMenu x={menu.x} y={menu.y} entries={menu.entries} onClose={() => setMenu(null)} />}

      {resultModal && (
        <div className="modal-backdrop" onClick={() => setResultModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{resultModal.title}</h2>
            <div style={{ marginBottom: 14 }}>
              <Latex text={resultModal.text} />
            </div>
            <button
              className="primary"
              onClick={() => {
                mutate((d) => {
                  const ws = ensureWorkspaceDoc(d);
                  ws.blocks.push({
                    id: newId('blk'),
                    type: 'paragraph',
                    text: resultModal.text,
                    sourceRef: { paperId: paper.id },
                  });
                });
                setResultModal(null);
                toast('Inserted into workspace');
              }}
            >
              Insert into workspace
            </button>{' '}
            <button onClick={() => navigator.clipboard.writeText(resultModal.text)}>Copy</button>
          </div>
        </div>
      )}

      {sourcesModal && (
        <div className="modal-backdrop" onClick={() => setSourcesModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{sourcesModal.title}</h2>
            {sourcesModal.matches.map((m, i) => (
              <div className="card" key={i}>
                <strong>{m.label}</strong>
                <div className="small muted">{m.detail}</div>
                {m.url && (
                  <button className="small" onClick={() => void ipc.shell.open(m.url!)}>
                    Open ↗
                  </button>
                )}
              </div>
            ))}
            {!sourcesModal.matches.length && <div className="muted">No matches found.</div>}
          </div>
        </div>
      )}

      {codeModal && (
        <PseudocodeModal
          text={codeModal.text}
          paperTitle={paper.title}
          onClose={() => setCodeModal(null)}
        />
      )}

      {explain !== null && <ExplainPanel topic={explain} onClose={() => setExplain(null)} />}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* pseudocode → code modal                                             */
/* ------------------------------------------------------------------ */

export function PseudocodeModal({
  text,
  paperTitle,
  onClose,
}: {
  text: string;
  paperTitle: string;
  onClose: () => void;
}) {
  const { data, mutate, toast, setBusy } = useStore();
  const [src, setSrc] = useState(text);
  const [lang, setLang] = useState<'py' | 'c' | 'rs' | 'cpp'>('py');
  const [files, setFiles] = useState<string[]>([]);
  const [target, setTarget] = useState<string>('');
  const [newName, setNewName] = useState('');
  const folder = data?.project.codeFolder ?? null;

  useEffect(() => {
    if (folder) void ipc.code.list(folder).then(setFiles);
  }, [folder]);

  if (!data) return null;

  const linkFolder = async () => {
    const f = await ipc.dialog.pickFolder();
    if (f) {
      mutate((d) => (d.project.codeFolder = f));
      setFiles(await ipc.code.list(f));
      toast('Code folder linked — it now shows in the workspace too');
    }
  };

  const convert = async () => {
    if (!folder) return toast('Link a code folder first', 'error');
    const name = target || newName;
    if (!name) return toast('Pick a target file or name a new one', 'error');
    setBusy('Converting pseudocode…');
    try {
      const code = await pseudocodeToCode(src, lang, paperTitle);
      const file = await ipc.code.append(folder, name, code);
      toast(`Code appended to ${file}`);
      onClose();
    } catch (e) {
      toast(String((e as Error).message ?? e), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Pseudocode → code</h2>
        <textarea value={src} onChange={(e) => setSrc(e.target.value)} style={{ width: '100%', minHeight: 160 }} />
        <div style={{ display: 'flex', gap: 8, margin: '12px 0', alignItems: 'center', flexWrap: 'wrap' }}>
          <label>Language:</label>
          <select value={lang} onChange={(e) => setLang(e.target.value as never)}>
            <option value="py">Python (.py)</option>
            <option value="c">C (.c)</option>
            <option value="rs">Rust (.rs)</option>
            <option value="cpp">C++ (.cpp)</option>
          </select>
          {folder ? (
            <>
              <label>Append to:</label>
              <select value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">— new file —</option>
                {files.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
              {!target && (
                <input
                  placeholder={`newfile.${lang}`}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              )}
            </>
          ) : (
            <button onClick={() => void linkFolder()}>Link code folder…</button>
          )}
        </div>
        <button className="primary" onClick={() => void convert()}>
          Convert & append
        </button>{' '}
        <button onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
