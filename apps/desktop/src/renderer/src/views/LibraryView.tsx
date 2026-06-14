import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Paper, extractJson } from '@paperdeck/core';
import { useStore } from '../state/AppStore';
import { ipc } from '../lib/ipc';
import { renderCover, extractFullText, importEmbeddedAnnotations } from '../lib/pdf';
import { ContextMenu, MenuEntry } from '../components/ContextMenu';
import { Icon } from '../components/Icon';
import {
  autoHighlightPaper,
  makeFlashcards,
  makeGlossary,
  makeQuiz,
  transferToGraph,
} from '../lib/aiActions';

/**
 * Library: papers as draggable cards on a board. Cards show a slightly
 * blurred page-1 cover + authors + year + summary + key terms.
 * Double-click opens the reader.
 */
export function LibraryView() {
  const { data, mutate, openPaper, toast, setBusy, settings, setView } = useStore();
  const [arxivInput, setArxivInput] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; paper: Paper } | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);

  const addPapers = useCallback(
    async (papers: Paper[]) => {
      if (!papers.length) return;
      mutate((d) => {
        let i = d.papers.length;
        for (const p of papers) {
          p.pos = p.pos ?? { x: 20 + (i % 4) * 260, y: 20 + Math.floor(i / 4) * 250 };
          d.papers.push(p);
          i++;
        }
      });
      toast(`Imported ${papers.length} paper${papers.length > 1 ? 's' : ''}`);
      // Covers render lazily after import.
      for (const p of papers) {
        try {
          const thumb = await renderCover(p.filePath);
          mutate((d) => {
            const target = d.papers.find((x) => x.id === p.id);
            if (target) target.coverThumb = thumb;
          });
        } catch {
          /* corrupt or locked pdf — card still works */
        }
      }
    },
    [mutate, toast],
  );

  /* Auto-ingest papers dropped into the MCP inbox. */
  useEffect(() => {
    if (!data) return;
    const off = window.paperdeck.onInboxChanged(() => {
      void ipc.import.inbox(data.project.id).then((papers) => {
        if (papers.length) void addPapers(papers);
      });
    });
    void ipc.import.inbox(data.project.id).then((papers) => {
      if (papers.length) void addPapers(papers);
    });
    return off;
  }, [data?.project.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return null;

  const importFolder = async (from: 'folder' | 'zotero') => {
    const folder = await ipc.dialog.pickFolder();
    if (!folder) return;
    setBusy('Scanning folder…');
    try {
      const papers = await ipc.import.folder(data.project.id, folder, from);
      await addPapers(papers);
      if (from === 'zotero') {
        // Pull embedded highlight/note annotations out of each PDF.
        let count = 0;
        for (const p of papers) {
          const hls = await importEmbeddedAnnotations(p.id, p.filePath, 'zotero');
          if (hls.length) {
            count += hls.length;
            mutate((d) => d.highlights.push(...hls));
          }
        }
        toast(`Imported ${count} highlights/notes from PDFs`);
      }
    } finally {
      setBusy(null);
    }
  };

  const importPdfs = async () => {
    const files = await ipc.dialog.pickPdfs();
    if (!files.length) return;
    const papers = await ipc.import.files(data.project.id, files);
    await addPapers(papers);
    for (const p of papers) {
      const hls = await importEmbeddedAnnotations(p.id, p.filePath, 'preview');
      if (hls.length) {
        mutate((d) => d.highlights.push(...hls));
        toast(`${hls.length} embedded annotations imported from ${p.title}`);
      }
    }
  };

  const addArxiv = async () => {
    const input = arxivInput.trim();
    if (!input) return;
    setArxivInput('');
    setBusy(`Downloading from arXiv…`);
    try {
      const paper = await ipc.import.arxiv(data.project.id, input);
      await addPapers([paper]);
      if (paper.latexDir) toast('LaTeX source downloaded and extracted ✓');
    } catch (e) {
      toast(String((e as Error).message ?? e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const summarize = async (paper: Paper) => {
    setBusy('Summarizing…');
    try {
      const text = await extractFullText(paper.filePath, 12);
      const reply = await ipc.ai(
        'summarizePaper',
        `FILENAME TITLE (unreliable): ${paper.title}\n\n${text.slice(0, 18000)}`,
      );
      const parsed = extractJson<{
        title?: string;
        authors?: string[];
        summary: string;
        keyTerms: string[];
      }>(reply);
      mutate((d) => {
        const p = d.papers.find((x) => x.id === paper.id);
        if (p) {
          // Replace filename-derived metadata with what the model recovered.
          if (parsed.title?.trim()) p.title = parsed.title.trim();
          if (parsed.authors?.length) p.authors = parsed.authors;
          p.summary = parsed.summary;
          p.keyTerms = parsed.keyTerms ?? [];
        }
      });
    } catch (e) {
      toast(String((e as Error).message ?? e), 'error');
    } finally {
      setBusy(null);
    }
  };

  /* ---- card dragging (board coordinates persisted on the paper) ---- */
  const onCardMouseDown = (e: React.MouseEvent, paper: Paper) => {
    if (e.button !== 0) return;
    const board = boardRef.current!.getBoundingClientRect();
    drag.current = {
      id: paper.id,
      dx: e.clientX - board.left - (paper.pos?.x ?? 0),
      dy: e.clientY - board.top - (paper.pos?.y ?? 0),
    };
    const onMove = (ev: MouseEvent) => {
      if (!drag.current) return;
      const x = Math.max(0, ev.clientX - board.left - drag.current.dx);
      const y = Math.max(0, ev.clientY - board.top - drag.current.dy);
      const el = document.getElementById(`card-${paper.id}`);
      if (el) {
        el.style.left = `${x}px`;
        el.style.top = `${y}px`;
      }
    };
    const onUp = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (!drag.current) return;
      const x = Math.max(0, ev.clientX - board.left - drag.current.dx);
      const y = Math.max(0, ev.clientY - board.top - drag.current.dy);
      const id = drag.current.id;
      drag.current = null;
      mutate((d) => {
        const p = d.papers.find((pp) => pp.id === id);
        if (p) p.pos = { x, y };
      });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const cardMenu = (paper: Paper): MenuEntry[] => [
    { label: 'Open in reader', icon: 'reader', onClick: () => openPaper(paper.id) },
    { label: 'Analyze — title, authors, summary, key terms', icon: 'sparkles', onClick: () => void summarize(paper) },
    {
      label: 'Auto-highlight (AI, color-coded)',
      icon: 'highlighter',
      onClick: () =>
        void (async () => {
          setBusy('Auto-highlighting…');
          try {
            const { highlights, missed } = await autoHighlightPaper(
              paper,
              settings.highlightMeanings,
            );
            mutate((d) => d.highlights.push(...highlights));
            const legend = (Object.keys(settings.highlightMeanings) as Array<'u' | 'i' | 'o' | 'p'>)
              .map((k) => `${settings.highlightMeanings[k].toLowerCase()}`)
              .join(' / ');
            toast(
              `${highlights.length} highlights placed (${legend})${missed ? ` — ${missed} quotes not located` : ''}`,
            );
            openPaper(paper.id);
          } catch (e) {
            toast(String((e as Error).message ?? e), 'error');
          } finally {
            setBusy(null);
          }
        })(),
    },
    {
      label: 'Generate graph from paper',
      icon: 'mindmap',
      onClick: () =>
        void (async () => {
          setBusy('Building mindmap from paper…');
          try {
            const text = await extractFullText(paper.filePath, 15);
            const mm = await transferToGraph(data, text, paper.title.slice(0, 48), {
              paperId: paper.id,
            });
            mutate((d) => d.mindmaps.push(mm));
            toast('Mindmap created — see Mindmaps space');
            setView('mindmaps');
          } catch (e) {
            toast(String((e as Error).message ?? e), 'error');
          } finally {
            setBusy(null);
          }
        })(),
    },
    {
      label: 'Flashcards from paper',
      icon: 'cards',
      onClick: () =>
        void (async () => {
          setBusy('Generating flashcards…');
          try {
            const text = await extractFullText(paper.filePath, 15);
            const cards = await makeFlashcards(data, text, { paperId: paper.id });
            mutate((d) => d.flashcards.push(...cards));
            toast(`${cards.length} flashcards created`);
          } catch (e) {
            toast(String((e as Error).message ?? e), 'error');
          } finally {
            setBusy(null);
          }
        })(),
    },
    {
      label: 'Quiz from paper',
      icon: 'quiz',
      onClick: () =>
        void (async () => {
          setBusy('Generating quiz…');
          try {
            const text = await extractFullText(paper.filePath, 15);
            const qs = await makeQuiz(data, text, { paperId: paper.id });
            mutate((d) => d.quizQuestions.push(...qs));
            toast(`${qs.length} quiz questions created`);
          } catch (e) {
            toast(String((e as Error).message ?? e), 'error');
          } finally {
            setBusy(null);
          }
        })(),
    },
    {
      label: 'Glossary from paper',
      icon: 'glossary',
      onClick: () =>
        void (async () => {
          setBusy('Extracting glossary…');
          try {
            const text = await extractFullText(paper.filePath, 15);
            const entries = await makeGlossary(data, text, { paperId: paper.id });
            mutate((d) => {
              for (const e of entries) {
                const existing = d.glossary.find(
                  (g) => g.term.toLowerCase() === e.term.toLowerCase(),
                );
                if (existing) {
                  existing.definition = e.definition;
                  existing.sources.push(...e.sources);
                  existing.updatedAt = e.updatedAt;
                } else d.glossary.push(e);
              }
            });
            toast(`${entries.length} glossary terms`);
          } catch (e) {
            toast(String((e as Error).message ?? e), 'error');
          } finally {
            setBusy(null);
          }
        })(),
    },
    { sep: true },
    {
      label: 'Reveal PDF in Finder',
      icon: 'folder',
      onClick: () => void ipc.shell.reveal(paper.filePath),
    },
    {
      label: 'Remove from library',
      icon: 'trash',
      danger: true,
      onClick: () =>
        mutate((d) => {
          d.papers = d.papers.filter((p) => p.id !== paper.id);
          d.highlights = d.highlights.filter((h) => h.paperId !== paper.id);
        }),
    },
  ];

  return (
    <>
      <div className="toolbar">
        <button onClick={() => void importFolder('folder')}><Icon name="folder" size={14} /> Add folder</button>
        <button onClick={() => void importPdfs()}><Icon name="plus" size={14} /> Add PDFs</button>
        <button onClick={() => void importFolder('zotero')}><Icon name="import" size={14} /> Zotero</button>
        <input
          style={{ width: 280 }}
          placeholder="arXiv link or id (e.g. 2401.12345)…"
          value={arxivInput}
          onChange={(e) => setArxivInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void addArxiv()}
        />
        <button className="primary" onClick={() => void addArxiv()}>
          Add arXiv
        </button>
        <div className="grow" />
        <span className="muted small">
          {data.papers.length} papers · MCP inbox auto-imports here
        </span>
      </div>
      <div className="viewbody">
        <div className="board" ref={boardRef}>
          {data.papers.map((p) => (
            <div
              key={p.id}
              id={`card-${p.id}`}
              className="papercard"
              style={{ left: p.pos?.x ?? 20, top: p.pos?.y ?? 20 }}
              onMouseDown={(e) => onCardMouseDown(e, p)}
              onDoubleClick={() => openPaper(p.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ x: e.clientX, y: e.clientY, paper: p });
              }}
            >
              <div className="cover">
                {p.coverThumb ? (
                  <img src={p.coverThumb} draggable={false} />
                ) : (
                  <div style={{ padding: 16, color: '#666', fontSize: 12 }}>rendering…</div>
                )}
                {p.year && <span className="badge">{p.year}</span>}
                {p.latexDir && <span className="badge" style={{ top: 28 }}>TeX</span>}
              </div>
              <div className="body">
                <div className="title">{p.title}</div>
                <div className="meta">
                  {p.authors.slice(0, 3).join(', ')}
                  {p.authors.length > 3 ? ' et al.' : ''}
                </div>
                {p.summary ? (
                  <div className="summary">{p.summary}</div>
                ) : (
                  <div className="summary muted">Right-click → Generate summary</div>
                )}
                {p.keyTerms.length > 0 && (
                  <div className="terms">
                    {p.keyTerms.slice(0, 5).map((t) => (
                      <span key={t}>{t}</span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
          {!data.papers.length && (
            <div className="muted" style={{ padding: 40 }}>
              Add a folder of PDFs, paste an arXiv link, or let the MCP server drop papers into
              ~/PaperDeck/inbox.
            </div>
          )}
        </div>
      </div>
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} entries={cardMenu(menu.paper)} onClose={() => setMenu(null)} />
      )}
    </>
  );
}
