import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Block, WorkspaceDoc, bibFileFor, extractJson } from '@paperdeck/core';
import { useStore } from '../state/AppStore';
import { ipc, newId } from '../lib/ipc';
import { Latex } from '../components/Latex';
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
      label: '✂️ Shorten',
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
      label: '💡 Clarify',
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
      label: '🗒 Look for source from notes',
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
      label: '🛰 Look for source from arXiv',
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
      label: '🕸 Transfer into graph',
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
      label: '🃏 Flashcards from selection',
      onClick: () =>
        void runBusy('Generating flashcards…', async () => {
          const cards = await makeFlashcards(data, text, { workspaceDocId: doc.id, blockId });
          mutate((d) => d.flashcards.push(...cards));
          toast(`${cards.length} flashcards created`);
        }),
    },
    {
      label: '❓ Quiz from selection',
      onClick: () =>
        void runBusy('Generating quiz…', async () => {
          const qs = await makeQuiz(data, text, { workspaceDocId: doc.id, blockId });
          mutate((d) => d.quizQuestions.push(...qs));
          toast(`${qs.length} questions created`);
        }),
    },
    { sep: true },
    { label: '⌨️ Convert pseudocode (selection)', onClick: () => setCodeModal(text) },
    { label: '🖼 Visual lookup', onClick: () => showImageTooltip(text.slice(0, 60), x, y) },
  ];

  const blockEntries = (b: Block): MenuEntry[] => [
    { heading: 'Block' },
    {
      label: selected.has(b.id) ? '☑ Deselect block' : '☐ Select block',
      onClick: () => toggleSelect(b.id),
    },
    ...(selected.size >= 2
      ? [
          { label: `🔗 Merge ${selected.size} selected`, onClick: () => mergeSelected() },
          { label: `🗑 Delete ${selected.size} selected`, onClick: () => deleteSelected() },
        ]
      : []),
    { sep: true },
    {
      label: '↑ Make heading / change level',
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
      label: '¶ Make paragraph',
      onClick: () =>
        updateDoc((w) => {
          const blk = w.blocks.find((x) => x.id === b.id);
          if (blk) blk.type = 'paragraph';
        }),
    },
    {
      label: '∑ Make LaTeX block',
      onClick: () =>
        updateDoc((w) => {
          const blk = w.blocks.find((x) => x.id === b.id);
          if (blk) blk.type = 'latex';
        }),
    },
    { sep: true },
    {
      label: '🗑 Delete block',
      onClick: () => updateDoc((w) => (w.blocks = w.blocks.filter((x) => x.id !== b.id))),
    },
  ];

  const exportBib = async () => {
    const path = await ipc.dialog.saveFile('references.bib', bibFileFor(data.citations));
    if (path) toast(`BibTeX exported → ${path}`);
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
          ＋ doc
        </button>
        <button className="small" onClick={() => addBlock('heading', 1)}>＋ heading</button>
        <button className="small" onClick={() => addBlock('paragraph')}>＋ paragraph</button>
        <button className="small" onClick={() => addBlock('latex')}>＋ LaTeX</button>
        <div className="grow" />
        <button className="small" onClick={() => void generateTakeaways()}>✨ takeaways</button>
        <button className={coherence ? 'small primary' : 'small'} onClick={() => setCoherence(!coherence)}>
          Coherence panel
        </button>
        <button className="small" onClick={() => void exportBib()}>Export BibTeX ({data.citations.length})</button>
      </div>

      <div className="workspace" style={{ flex: 1, minHeight: 0 }}>
        {selected.size > 0 && (
          <div className="selbar">
            <span className="small">{selected.size} block{selected.size > 1 ? 's' : ''} selected</span>
            <button className="small primary" disabled={selected.size < 2} onClick={mergeSelected}>
              🔗 Merge
            </button>
            <button className="small" onClick={deleteSelected}>
              🗑 Delete
            </button>
            <button className="small" onClick={() => setSelected(new Set())}>
              Clear
            </button>
          </div>
        )}
        <div className="wsmain">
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
                <input
                  type="checkbox"
                  className="blocksel"
                  checked={selected.has(b.id)}
                  onChange={() => toggleSelect(b.id)}
                  title="Select block (for merge / delete)"
                />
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
                    ↩ {data.papers.find((p) => p.id === b.sourceRef!.paperId)?.title.slice(0, 50) ?? 'source'}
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
                    {b.takeaway ?? <em className="muted">— run ✨ takeaways —</em>}
                  </div>
                );
              })}
            {!doc.blocks.some((b) => b.takeaway) && (
              <div className="muted small">
                One-sentence takeaways per sub/subsub/subsubsection appear here, color-coded by
                nesting level. Click ✨ takeaways to generate.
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
