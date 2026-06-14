import React, { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import { Block, WorkspaceDoc, bibFileFor, extractJson } from '@paperdeck/core';
import { useStore } from '../state/AppStore';
import { ipc, newId } from '../lib/ipc';
import { Latex } from '../components/Latex';
import { Icon } from '../components/Icon';
import { ContextMenu, MenuEntry } from '../components/ContextMenu';
import { ChatPanel } from '../components/ChatPanel';
import { showImageTooltip, useVisualHover } from '../components/ImageTooltip';
import {
  clarify,
  lookForSourceInNotes,
  lookForSourceOnArxiv,
  makeFlashcards,
  makeQuiz,
  shorten,
  transferToGraph,
} from '../lib/aiActions';
import { ensureWorkspaceDoc, PseudocodeModal } from './ReaderView';

/**
 * Workspace: block editor. Paragraphs drag-reorder, every block renders
 * LaTeX, double-click opens code-edit + rendered preview side by side.
 * The coherence panel shows one takeaway sentence per block, color-coded
 * by heading nesting level.
 */

const LEVEL_COLORS = ['var(--lvl1)', 'var(--lvl2)', 'var(--lvl3)', 'var(--lvl4)'];

/* ------------------------------------------------------------------ */
/* synthesis export (.tex / .pdf)                                      */
/* ------------------------------------------------------------------ */

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'synthesis';
}

/** Escape characters that are special in LaTeX text mode (outside math). */
function escapeTexText(s: string): string {
  return s
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_{}])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');
}

/** Convert a block's markdown-ish text to LaTeX, preserving $...$ math spans. */
function inlineToTex(text: string): string {
  // Split on math so we only escape the prose, leaving math verbatim.
  const re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    out += inlineProseToTex(text.slice(last, m.index));
    out += m[1] != null ? `\\[${m[1]}\\]` : `$${m[2]}$`;
    last = m.index + m[0].length;
  }
  out += inlineProseToTex(text.slice(last));
  return out;
}

function inlineProseToTex(s: string): string {
  return escapeTexText(s)
    .replace(/\*\*([^*]+)\*\*/g, '\\textbf{$1}')
    .replace(/\*([^*\n]+)\*/g, '\\emph{$1}');
}

function docToLatex(title: string, blocks: Block[]): string {
  const SECTION = ['section', 'subsection', 'subsubsection', 'paragraph'];
  const body = blocks
    .map((b) => {
      const t = b.text.trim();
      if (!t) return '';
      if (b.type === 'heading') {
        const cmd = SECTION[Math.min(3, Math.max(1, b.level ?? 1)) - 1];
        return `\\${cmd}{${inlineProseToTex(t)}}`;
      }
      if (b.type === 'latex') {
        // Already math/LaTeX; if it lacks delimiters wrap as display math.
        return /\$|\\\[|\\begin/.test(t) ? inlineToTex(t) : `\\[\n${t}\n\\]`;
      }
      if (b.type === 'code') return `\\begin{verbatim}\n${t}\n\\end{verbatim}`;
      return inlineToTex(t);
    })
    .filter(Boolean)
    .join('\n\n');

  return `\\documentclass[11pt]{article}
\\usepackage[utf8]{inputenc}
\\usepackage{amsmath,amssymb}
\\usepackage[margin=1in]{geometry}
\\usepackage{hyperref}
\\title{${inlineProseToTex(title)}}
\\date{}
\\begin{document}
\\maketitle

${body}

\\end{document}
`;
}

/** Render math to static HTML so the PDF export needs no client JS. */
function texToHtml(text: string): string {
  const re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    out += escInline(text.slice(last, m.index));
    try {
      out += katex.renderToString(m[1] ?? m[2], {
        displayMode: m[1] != null,
        throwOnError: false,
      });
    } catch {
      out += esc(m[0]);
    }
    last = m.index + m[0].length;
  }
  out += escInline(text.slice(last));
  return out;

  function escInline(s: string): string {
    return esc(s)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
      .replace(/\n/g, '<br/>');
  }
}

function docToHtml(title: string, blocks: Block[]): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const body = blocks
    .map((b) => {
      const t = b.text.trim();
      if (!t) return '';
      if (b.type === 'heading') {
        const lvl = Math.min(4, Math.max(1, b.level ?? 1));
        return `<h${lvl}>${texToHtml(t)}</h${lvl}>`;
      }
      if (b.type === 'code') return `<pre>${esc(t)}</pre>`;
      return `<p>${texToHtml(t)}</p>`;
    })
    .filter(Boolean)
    .join('\n');
  // Inline KaTeX stylesheet so the offscreen renderer styles math correctly.
  const katexCss = `https://cdn.jsdelivr.net/npm/katex@${(katex as { version?: string }).version ?? '0.16.9'}/dist/katex.min.css`;
  return `<!doctype html><html><head><meta charset="utf-8"/>
<link rel="stylesheet" href="${katexCss}"/>
<style>
  body { font-family: Georgia, 'Times New Roman', serif; line-height: 1.5; color: #111; max-width: 720px; margin: 0 auto; padding: 24px; }
  h1 { font-size: 1.7em; } h2 { font-size: 1.35em; } h3 { font-size: 1.15em; } h4 { font-size: 1em; }
  pre { background: #f4f4f6; padding: 10px 12px; border-radius: 6px; overflow-x: auto; font-size: 0.9em; }
  p { margin: 0 0 0.8em; }
</style></head><body>
<h1>${esc(title)}</h1>
${body}
</body></html>`;
}

export function WorkspaceView() {
  const { data, mutate, toast, setBusy, openPaper, settings, setView, prompt } = useStore();
  const [docId, setDocId] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [coherence, setCoherence] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<{ x: number; y: number; entries: MenuEntry[] } | null>(null);
  const [codeModal, setCodeModal] = useState<string | null>(null);
  const [codeView, setCodeView] = useState<{ name: string; content: string } | null>(null);
  const [codeFiles, setCodeFiles] = useState<string[]>([]);
  const dragId = useRef<string | null>(null);
  const blockEls = useRef(new Map<string, HTMLDivElement>());
  const wsmainRef = useRef<HTMLDivElement>(null);
  const marqueeStart = useRef<{ x: number; y: number } | null>(null);
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  useVisualHover(settings.visualMode, settings.visualModeDwellMs);

  useEffect(() => {
    if (!data) return;
    if (!data.workspaceDocs.length) {
      mutate((d) => void ensureWorkspaceDoc(d));
      return;
    }
    if (!docId || !data.workspaceDocs.some((w) => w.id === docId)) {
      setDocId(data.workspaceDocs[0].id);
    }
  }, [data, docId, mutate]);

  const folder = data?.project.codeFolder ?? null;
  useEffect(() => {
    if (folder) void ipc.code.list(folder).then(setCodeFiles);
    else setCodeFiles([]);
  }, [folder]);

  const doc: WorkspaceDoc | undefined = data?.workspaceDocs.find((w) => w.id === docId);

  /** Nesting level per block: headings use their level, bodies inherit. */
  const levels = useMemo(() => {
    const out = new Map<string, number>();
    let current = 1;
    for (const b of doc?.blocks ?? []) {
      if (b.type === 'heading') current = Math.min(4, Math.max(1, b.level ?? 1));
      out.set(b.id, current);
    }
    return out;
  }, [doc?.blocks]);

  if (!data || !doc) return null;

  const updateDoc = (fn: (w: WorkspaceDoc) => void) =>
    mutate((d) => {
      const w = d.workspaceDocs.find((x) => x.id === doc.id);
      if (w) {
        fn(w);
        w.updatedAt = new Date().toISOString();
      }
    });

  const addBlock = (type: Block['type'], level?: number) =>
    updateDoc((w) =>
      w.blocks.push({
        id: newId('blk'),
        type,
        level,
        text:
          type === 'heading'
            ? 'New section'
            : type === 'latex'
              ? '$$\\nabla_\\theta J(\\theta) = \\mathbb{E}[\\ldots]$$'
              : '',
      }),
    );

  /* ---------------- drag reorder ---------------- */

  const onDrop = (targetId: string, before: boolean) => {
    const from = dragId.current;
    dragId.current = null;
    if (!from || from === targetId) return;
    updateDoc((w) => {
      const moving = w.blocks.find((b) => b.id === from);
      if (!moving) return;
      w.blocks = w.blocks.filter((b) => b.id !== from);
      const idx = w.blocks.findIndex((b) => b.id === targetId);
      w.blocks.splice(before ? idx : idx + 1, 0, moving);
    });
  };

  /* ---------------- multi-select + merge ---------------- */

  const toggleSelect = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  /**
   * Marquee selection: drag a rectangle over blocks to select them (replaces
   * per-block checkboxes). Starts only on empty canvas or a block's gutter so
   * selecting text inside a block still works for the AI right-click actions.
   */
  const onMarqueeDown = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    if (e.button !== 0) return;
    if (!(t.classList.contains('wsmain') || t.classList.contains('block'))) return;
    e.preventDefault();
    const host = wsmainRef.current!;
    const r = host.getBoundingClientRect();
    const sx = e.clientX - r.left + host.scrollLeft;
    const sy = e.clientY - r.top + host.scrollTop;
    marqueeStart.current = { x: sx, y: sy };

    const onMove = (ev: MouseEvent) => {
      if (!marqueeStart.current) return;
      const cx = ev.clientX - r.left + host.scrollLeft;
      const cy = ev.clientY - r.top + host.scrollTop;
      const rect = {
        x: Math.min(sx, cx),
        y: Math.min(sy, cy),
        w: Math.abs(cx - sx),
        h: Math.abs(cy - sy),
      };
      setMarquee(rect);
      const next = new Set<string>();
      for (const [id, el] of blockEls.current) {
        const br = el.getBoundingClientRect();
        const bx = br.left - r.left + host.scrollLeft;
        const by = br.top - r.top + host.scrollTop;
        if (bx < rect.x + rect.w && bx + br.width > rect.x && by < rect.y + rect.h && by + br.height > rect.y)
          next.add(id);
      }
      setSelected(next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      marqueeStart.current = null;
      setMarquee(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  /** Merge the selected blocks (in document order) into one paragraph. */
  const mergeSelected = () => {
    if (selected.size < 2) return;
    updateDoc((w) => {
      const chosen = w.blocks.filter((b) => selected.has(b.id));
      if (chosen.length < 2) return;
      const merged = chosen.map((b) => b.text.trim()).filter(Boolean).join('\n\n');
      const firstIdx = w.blocks.findIndex((b) => selected.has(b.id));
      const keep = w.blocks[firstIdx];
      keep.text = merged;
      keep.type = 'paragraph';
      keep.takeaway = undefined;
      // Remove the other selected blocks.
      w.blocks = w.blocks.filter((b) => b.id === keep.id || !selected.has(b.id));
    });
    setSelected(new Set());
  };

  const deleteSelected = () => {
    if (!selected.size) return;
    updateDoc((w) => (w.blocks = w.blocks.filter((b) => !selected.has(b.id))));
    setSelected(new Set());
  };

  /* ---------------- coherence ---------------- */

  const generateTakeaways = async () => {
    setBusy('Generating coherence takeaways…');
    try {
      const listing = doc.blocks
        .filter((b) => b.text.trim())
        .map((b) => `${b.id} [${b.type}${b.level ? ' L' + b.level : ''}]: ${b.text.slice(0, 500)}`)
        .join('\n');
      const reply = await ipc.ai('coherence', listing);
      const { takeaways } = extractJson<{ takeaways: Record<string, string> }>(reply);
      updateDoc((w) => {
        for (const b of w.blocks) if (takeaways[b.id]) b.takeaway = takeaways[b.id];
      });
      setCoherence(true);
    } catch (e) {
      toast(String((e as Error).message ?? e), 'error');
    } finally {
      setBusy(null);
    }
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

  const selectionEntries = (x: number, y: number, text: string, blockId?: string): MenuEntry[] => [
    {
      label: 'Shorten',
      icon: 'scissors',
      onClick: () =>
        void runBusy('Shortening…', async () => {
          const short = await shorten(text);
          if (blockId)
            updateDoc((w) => {
              const b = w.blocks.find((bb) => bb.id === blockId);
              if (b) b.text = b.text.replace(text, short);
            });
          else toast(short);
        }),
    },
    {
      label: 'Clarify',
      icon: 'lightbulb',
      onClick: () =>
        void runBusy('Clarifying…', async () => {
          const clear = await clarify(data, text);
          if (blockId)
            updateDoc((w) => {
              const b = w.blocks.find((bb) => bb.id === blockId);
              if (b) b.text = b.text.replace(text, clear);
            });
        }),
    },
    { sep: true },
    {
      label: 'Look for source from notes',
      icon: 'note',
      onClick: () =>
        void runBusy('Searching notes…', async () => {
          const matches = await lookForSourceInNotes(data, text);
          if (!matches.length) return toast('No supporting source found in your notes');
          const m = matches[0];
          toast(`Best match: ${m.label} — ${m.detail}`);
          if (m.ref?.paperId) openPaper(m.ref.paperId, m.ref.page);
        }),
    },
    {
      label: 'Look for source from arXiv',
      icon: 'web',
      onClick: () =>
        void runBusy('Searching arXiv…', async () => {
          const matches = await lookForSourceOnArxiv(text);
          if (!matches.length) return toast('Nothing found on arXiv');
          toast(`${matches[0].label}`);
          if (matches[0].url) void ipc.shell.open(matches[0].url);
        }),
    },
    { sep: true },
    {
      label: 'Transfer into graph',
      icon: 'mindmap',
      onClick: () =>
        void runBusy('Building mindmap…', async () => {
          const mm = await transferToGraph(data, text, `${doc.title} — selection`, {
            workspaceDocId: doc.id,
            blockId,
          });
          mutate((d) => d.mindmaps.push(mm));
          setView('mindmaps');
        }),
    },
    {
      label: 'Flashcards from selection',
      icon: 'cards',
      onClick: () =>
        void runBusy('Generating flashcards…', async () => {
          const cards = await makeFlashcards(data, text, { workspaceDocId: doc.id, blockId });
          mutate((d) => d.flashcards.push(...cards));
          toast(`${cards.length} flashcards created`);
        }),
    },
    {
      label: 'Quiz from selection',
      icon: 'quiz',
      onClick: () =>
        void runBusy('Generating quiz…', async () => {
          const qs = await makeQuiz(data, text, { workspaceDocId: doc.id, blockId });
          mutate((d) => d.quizQuestions.push(...qs));
          toast(`${qs.length} questions created`);
        }),
    },
    { sep: true },
    { label: 'Convert pseudocode (selection)', icon: 'code', onClick: () => setCodeModal(text) },
    { label: 'Visual lookup', icon: 'image', onClick: () => showImageTooltip(text.slice(0, 60), x, y) },
  ];

  const blockEntries = (b: Block): MenuEntry[] => [
    { heading: 'Block' },
    {
      label: selected.has(b.id) ? 'Deselect block' : 'Select block',
      icon: selected.has(b.id) ? 'close' : 'check',
      onClick: () => toggleSelect(b.id),
    },
    ...(selected.size >= 2
      ? [
          { label: `Merge ${selected.size} selected`, icon: 'merge' as const, onClick: () => mergeSelected() },
          { label: `Delete ${selected.size} selected`, icon: 'trash' as const, danger: true, onClick: () => deleteSelected() },
        ]
      : []),
    { sep: true },
    {
      label: 'Make heading / change level',
      icon: 'synthesis',
      onClick: () =>
        updateDoc((w) => {
          const blk = w.blocks.find((x) => x.id === b.id);
          if (!blk) return;
          if (blk.type !== 'heading') {
            blk.type = 'heading';
            blk.level = 2;
          } else blk.level = ((blk.level ?? 1) % 4) + 1;
        }),
    },
    {
      label: 'Make paragraph',
      icon: 'list',
      onClick: () =>
        updateDoc((w) => {
          const blk = w.blocks.find((x) => x.id === b.id);
          if (blk) blk.type = 'paragraph';
        }),
    },
    {
      label: 'Make LaTeX block',
      icon: 'tex',
      onClick: () =>
        updateDoc((w) => {
          const blk = w.blocks.find((x) => x.id === b.id);
          if (blk) blk.type = 'latex';
        }),
    },
    { sep: true },
    {
      label: 'Delete block',
      icon: 'trash',
      danger: true,
      onClick: () => updateDoc((w) => (w.blocks = w.blocks.filter((x) => x.id !== b.id))),
    },
  ];

  const exportBib = async () => {
    const path = await ipc.dialog.saveFile('references.bib', bibFileFor(data.citations));
    if (path) toast(`BibTeX exported → ${path}`);
  };

  const exportTex = async () => {
    const tex = docToLatex(doc.title, doc.blocks);
    const path = await ipc.dialog.saveFile(`${slugify(doc.title)}.tex`, tex);
    if (path) toast(`LaTeX exported → ${path}`);
  };

  const exportPdf = async () => {
    setBusy('Rendering PDF…');
    try {
      const html = docToHtml(doc.title, doc.blocks);
      const path = await ipc.dialog.savePdf(`${slugify(doc.title)}.pdf`, html);
      if (path) toast(`PDF exported → ${path}`);
    } catch (e) {
      toast(String((e as Error).message ?? e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const fullText = () =>
    Promise.resolve(
      doc.blocks
        .map((b) => (b.type === 'heading' ? `${'#'.repeat(b.level ?? 1)} ${b.text}` : b.text))
        .join('\n\n'),
    );

  return (
    <>
      <div className="toolbar">
        <select
          value={doc.id}
          onChange={(e) => setDocId(e.target.value)}
          style={{ maxWidth: 200 }}
        >
          {data.workspaceDocs.map((w) => (
            <option key={w.id} value={w.id}>
              {w.title}
            </option>
          ))}
        </select>
        <button
          className="small"
          onClick={() => {
            void prompt('New document title:', 'Chapter draft').then((name) => {
              if (name)
                mutate((d) => {
                  d.workspaceDocs.push({
                    id: newId('ws'),
                    projectId: d.project.id,
                    title: name,
                    blocks: [],
                    updatedAt: new Date().toISOString(),
                  });
                });
            });
          }}
        >
          <Icon name="plus" size={13} /> doc
        </button>
        <button className="small" onClick={() => addBlock('heading', 1)}><Icon name="plus" size={13} /> heading</button>
        <button className="small" onClick={() => addBlock('paragraph')}><Icon name="plus" size={13} /> paragraph</button>
        <button className="small" onClick={() => addBlock('latex')}><Icon name="plus" size={13} /> LaTeX</button>
        <div className="grow" />
        <button className="small" onClick={() => void generateTakeaways()}><Icon name="sparkles" size={14} /> takeaways</button>
        <button className={coherence ? 'small primary' : 'small'} onClick={() => setCoherence(!coherence)}>
          Coherence panel
        </button>
        <button className="small" onClick={() => void exportTex()}><Icon name="tex" size={14} /> .tex</button>
        <button className="small" onClick={() => void exportPdf()}><Icon name="pdf" size={14} /> .pdf</button>
        <button className="small" onClick={() => void exportBib()}><Icon name="bib" size={14} /> BibTeX ({data.citations.length})</button>
      </div>

      <div className="workspace" style={{ flex: 1, minHeight: 0 }}>
        {selected.size > 0 && (
          <div className="selbar">
            <span className="small">{selected.size} block{selected.size > 1 ? 's' : ''} selected</span>
            <button className="small primary" disabled={selected.size < 2} onClick={mergeSelected}>
              <Icon name="merge" size={13} /> Merge
            </button>
            <button className="small danger" onClick={deleteSelected}>
              <Icon name="trash" size={13} /> Delete
            </button>
            <button className="small" onClick={() => setSelected(new Set())}>
              Clear
            </button>
          </div>
        )}
        <div className="wsmain" ref={wsmainRef} onMouseDown={onMarqueeDown}>
          {marquee && (
            <div
              className="marquee"
              style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }}
            />
          )}
          {doc.blocks.map((b) => {
            const lvl = levels.get(b.id) ?? 1;
            const isEditing = editing === b.id;
            return (
              <div
                key={b.id}
                ref={(el) => {
                  if (el) blockEls.current.set(b.id, el);
                  else blockEls.current.delete(b.id);
                }}
                className={`block ${b.type === 'heading' ? `h${b.level ?? 1}` : ''} ${b.type === 'extract' ? 'extract' : ''} ${b.type === 'code' ? 'code' : ''} ${selected.has(b.id) ? 'selected' : ''}`}
                onDoubleClick={() => setEditing(b.id)}
                onDragOver={(e) => {
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  e.currentTarget.classList.toggle('dragover-top', e.clientY < r.top + r.height / 2);
                  e.currentTarget.classList.toggle('dragover-bottom', e.clientY >= r.top + r.height / 2);
                }}
                onDragLeave={(e) => {
                  e.currentTarget.classList.remove('dragover-top', 'dragover-bottom');
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  e.currentTarget.classList.remove('dragover-top', 'dragover-bottom');
                  onDrop(b.id, e.clientY < r.top + r.height / 2);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  const sel = window.getSelection()?.toString().replace(/\s+/g, ' ').trim();
                  setMenu({
                    x: e.clientX,
                    y: e.clientY,
                    entries: sel
                      ? [...selectionEntries(e.clientX, e.clientY, sel, b.id), { sep: true }, ...blockEntries(b)]
                      : blockEntries(b),
                  });
                }}
              >
                <span
                  className="grip"
                  draggable
                  onDragStart={(e) => {
                    dragId.current = b.id;
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                >
                  ⠿
                </span>
                {isEditing ? (
                  <div className="blockedit">
                    <textarea
                      autoFocus
                      value={b.text}
                      onChange={(e) =>
                        updateDoc((w) => {
                          const blk = w.blocks.find((x) => x.id === b.id);
                          if (blk) blk.text = e.target.value;
                        })
                      }
                      onBlur={() => setEditing(null)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape' || (e.key === 'Enter' && e.metaKey)) setEditing(null);
                      }}
                    />
                    <div className="preview">
                      <Latex text={b.text} />
                    </div>
                  </div>
                ) : b.type === 'code' ? (
                  <pre>{b.text}</pre>
                ) : (
                  <Latex text={b.text || '· · ·'} />
                )}
                {b.sourceRef?.paperId && (
                  <span
                    className="backlink"
                    onClick={() => openPaper(b.sourceRef!.paperId!, b.sourceRef!.page)}
                  >
                    <Icon name="arrowLeft" size={12} />
                    {data.papers.find((p) => p.id === b.sourceRef!.paperId)?.title.slice(0, 50) ?? 'source'}
                    {b.sourceRef.page ? ` · p.${b.sourceRef.page}` : ''}
                  </span>
                )}
              </div>
            );
          })}
          {!doc.blocks.length && (
            <div className="muted">
              Empty document. Add blocks above, or extract highlights from a paper — they arrive
              here with backlinks. Double-click any block for code-edit + rendered LaTeX preview.
              Drag the ⠿ grip to move paragraphs around.
            </div>
          )}

          {folder && (
            <div className="card" style={{ marginTop: 30 }}>
              <h3>Linked code folder</h3>
              <div className="small muted">{folder}</div>
              {codeFiles.map((f) => (
                <button
                  key={f}
                  className="small"
                  style={{ margin: '4px 6px 0 0' }}
                  onClick={() =>
                    void ipc.code.read(folder, f).then((content) => setCodeView({ name: f, content }))
                  }
                >
                  {f}
                </button>
              ))}
            </div>
          )}
        </div>

        {coherence && (
          <div className="coherence">
            <h3>Coherence</h3>
            {doc.blocks
              .filter((b) => b.takeaway || b.type === 'heading')
              .map((b) => {
                const lvl = levels.get(b.id) ?? 1;
                return (
                  <div
                    key={b.id}
                    className="cohitem"
                    style={{ borderLeftColor: LEVEL_COLORS[lvl - 1] }}
                    onClick={() => blockEls.current.get(b.id)?.scrollIntoView({ block: 'center' })}
                  >
                    <span className="sec" style={{ color: LEVEL_COLORS[lvl - 1] }}>
                      {b.type === 'heading' ? `${'§'.repeat(lvl)} ${b.text.slice(0, 40)}` : `· level ${lvl}`}
                    </span>
                    {b.takeaway ?? <em className="muted">— run takeaways —</em>}
                  </div>
                );
              })}
            {!doc.blocks.some((b) => b.takeaway) && (
              <div className="muted small">
                One-sentence takeaways per sub/subsub/subsubsection appear here, color-coded by
                nesting level. Click takeaways to generate.
              </div>
            )}
          </div>
        )}
      </div>

      <ChatPanel attachedTo={{ kind: 'workspace', id: doc.id }} getContext={fullText} />

      {menu && <ContextMenu x={menu.x} y={menu.y} entries={menu.entries} onClose={() => setMenu(null)} />}
      {codeModal && (
        <PseudocodeModal text={codeModal} paperTitle={doc.title} onClose={() => setCodeModal(null)} />
      )}
      {codeView && (
        <div className="modal-backdrop" onClick={() => setCodeView(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{codeView.name}</h2>
            <pre style={{ background: 'var(--bg3)', padding: 12, borderRadius: 8, overflow: 'auto' }}>
              {codeView.content}
            </pre>
          </div>
        </div>
      )}
    </>
  );
}
