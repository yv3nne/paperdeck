import React, { useState } from 'react';
import { Paper, extractJson } from '@paperdeck/core';
import { useStore } from '../state/AppStore';
import { ipc } from '../lib/ipc';
import { Latex } from '../components/Latex';
import { Icon, IconName } from '../components/Icon';
import { extractFullText } from '../lib/pdf';
import {
  autoHighlightPaper,
  makeFlashcards,
  makeGlossary,
  makeLearningTrack,
  makeQuiz,
  transferToGraph,
} from '../lib/aiActions';

/**
 * Start tab: the launchpad. Three things —
 *  1. Self-directed learning tracks (Explain pipeline, stored in the project).
 *  2. A batch "analysis pipeline" that runs several AI actions across many
 *     papers at once (checkbox list, all preselected).
 *  3. The library of generated audiobooks (played by the global player).
 */

type ActionKey = 'summary' | 'highlight' | 'flashcards' | 'quiz' | 'glossary' | 'mindmap';

const ACTIONS: { key: ActionKey; label: string; icon: IconName }[] = [
  { key: 'summary', label: 'Summary + key terms', icon: 'sparkles' },
  { key: 'highlight', label: 'Auto-highlight', icon: 'highlighter' },
  { key: 'flashcards', label: 'Flashcards', icon: 'cards' },
  { key: 'quiz', label: 'Quiz', icon: 'quiz' },
  { key: 'glossary', label: 'Glossary', icon: 'glossary' },
  { key: 'mindmap', label: 'Mindmap', icon: 'mindmap' },
];

export function StartView() {
  const { data, mutate, settings, toast, setBusy, openPaper, prompt } = useStore();
  const [term, setTerm] = useState('');
  const [building, setBuilding] = useState(false);

  // Pipeline selection: every action + every paper preselected.
  const [actions, setActions] = useState<Set<ActionKey>>(new Set(ACTIONS.map((a) => a.key)));
  const [papers, setPapers] = useState<Set<string> | null>(null);
  const [running, setRunning] = useState<string | null>(null);

  if (!data) return null;
  const tracks = data.learningTracks ?? [];
  const audiobooks = data.audiobooks ?? [];

  // Lazily default the paper selection to "all".
  const selectedPapers = papers ?? new Set(data.papers.map((p) => p.id));

  const toggle = <T,>(set: Set<T>, v: T): Set<T> => {
    const n = new Set(set);
    n.has(v) ? n.delete(v) : n.add(v);
    return n;
  };

  /* ---------------- learning tracks ---------------- */

  const buildTrack = async () => {
    const t = term.trim();
    if (!t) return;
    setTerm('');
    setBuilding(true);
    setBusy(`Building learning track for “${t}”…`);
    try {
      const track = await makeLearningTrack(data, t, settings.explainIncludeWikipedia);
      mutate((d) => {
        (d.learningTracks ??= []).unshift(track);
      });
    } catch (e) {
      toast(String((e as Error).message ?? e), 'error');
    } finally {
      setBuilding(false);
      setBusy(null);
    }
  };

  const toggleStep = (trackId: string, idx: number) =>
    mutate((d) => {
      const tr = d.learningTracks?.find((x) => x.id === trackId);
      if (tr) {
        tr.steps[idx].done = !tr.steps[idx].done;
        tr.updatedAt = new Date().toISOString();
      }
    });

  /* ---------------- analysis pipeline ---------------- */

  const runAction = async (key: ActionKey, paper: Paper) => {
    switch (key) {
      case 'summary': {
        const text = await extractFullText(paper.filePath, 12);
        const reply = await ipc.ai('summarizePaper', `TITLE: ${paper.title}\n\n${text.slice(0, 18000)}`);
        const parsed = extractJson<{ summary: string; keyTerms: string[] }>(reply);
        mutate((d) => {
          const p = d.papers.find((x) => x.id === paper.id);
          if (p) {
            p.summary = parsed.summary;
            p.keyTerms = parsed.keyTerms ?? [];
          }
        });
        break;
      }
      case 'highlight': {
        const { highlights } = await autoHighlightPaper(paper, settings.highlightMeanings);
        mutate((d) => d.highlights.push(...highlights));
        break;
      }
      case 'flashcards': {
        const text = await extractFullText(paper.filePath, 15);
        const cards = await makeFlashcards(data, text, { paperId: paper.id });
        mutate((d) => d.flashcards.push(...cards));
        break;
      }
      case 'quiz': {
        const text = await extractFullText(paper.filePath, 15);
        const qs = await makeQuiz(data, text, { paperId: paper.id });
        mutate((d) => d.quizQuestions.push(...qs));
        break;
      }
      case 'glossary': {
        const text = await extractFullText(paper.filePath, 15);
        const entries = await makeGlossary(data, text, { paperId: paper.id });
        mutate((d) => {
          for (const e of entries) {
            const existing = d.glossary.find((g) => g.term.toLowerCase() === e.term.toLowerCase());
            if (existing) {
              existing.definition = e.definition;
              existing.sources.push(...e.sources);
              existing.updatedAt = e.updatedAt;
            } else d.glossary.push(e);
          }
        });
        break;
      }
      case 'mindmap': {
        const text = await extractFullText(paper.filePath, 15);
        const mm = await transferToGraph(data, text, paper.title.slice(0, 48), { paperId: paper.id });
        mutate((d) => d.mindmaps.push(mm));
        break;
      }
    }
  };

  const runPipeline = async () => {
    const chosen = data.papers.filter((p) => selectedPapers.has(p.id));
    const acts = ACTIONS.filter((a) => actions.has(a.key));
    if (!chosen.length || !acts.length) return toast('Pick at least one paper and one action');
    let failures = 0;
    const total = chosen.length * acts.length;
    let done = 0;
    for (const paper of chosen) {
      for (const a of acts) {
        done++;
        setRunning(`${done}/${total} · ${a.label} — ${paper.title.slice(0, 40)}`);
        try {
          await runAction(a.key, paper);
        } catch {
          failures++;
        }
      }
    }
    setRunning(null);
    toast(`Analysis complete · ${total - failures}/${total} actions${failures ? `, ${failures} failed` : ''}`);
  };

  return (
    <>
      <div className="toolbar">
        <strong className="backlink"><Icon name="start" size={15} /> Start</strong>
        <span className="grow" />
        <span className="muted small">{data.papers.length} papers · {tracks.length} tracks</span>
      </div>

      <div className="viewbody startview">
        {/* Learning tracks */}
        <section className="card">
          <h3 className="backlink"><Icon name="sparkles" size={13} /> Learning tracks</h3>
          <div className="muted small" style={{ marginBottom: 8 }}>
            Propose a term you want to master. PaperDeck builds an explanation, an ordered
            learning track, and curated resources — stored here so you can tick off steps.
          </div>
          <form
            style={{ display: 'flex', gap: 8, marginBottom: 12 }}
            onSubmit={(e) => {
              e.preventDefault();
              void buildTrack();
            }}
          >
            <input
              style={{ flex: 1 }}
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="I want to learn about… (e.g. diffusion models)"
            />
            <button className="primary" disabled={building}>
              {building ? 'Building…' : 'Build track'}
            </button>
          </form>

          {tracks.map((tr) => {
            const doneCount = tr.steps.filter((s) => s.done).length;
            return (
              <div key={tr.id} className="card" style={{ background: 'var(--bg3)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <strong style={{ flex: 1 }}>{tr.term}</strong>
                  <span className="small muted">
                    {doneCount}/{tr.steps.length} steps
                  </span>
                  <button
                    className="small"
                    onClick={() =>
                      mutate((d) => {
                        d.learningTracks = (d.learningTracks ?? []).filter((x) => x.id !== tr.id);
                      })
                    }
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </div>
                <Latex text={tr.explanation} />
                {tr.steps.length > 0 && (
                  <ol className="tracksteps">
                    {tr.steps.map((s, i) => (
                      <li key={i} className={s.done ? 'done' : ''}>
                        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                          <input type="checkbox" checked={s.done} onChange={() => toggleStep(tr.id, i)} />
                          <span>
                            <Latex text={s.text} />
                          </span>
                        </label>
                      </li>
                    ))}
                  </ol>
                )}
                {tr.resources.length > 0 && (
                  <div className="small" style={{ marginTop: 6 }}>
                    {tr.resources.map((r, i) => (
                      <div key={i} style={{ padding: '2px 0' }}>
                        <a
                          href={r.url}
                          onClick={(e) => {
                            e.preventDefault();
                            void ipc.shell.open(r.url);
                          }}
                        >
                          <Icon name={r.kind === 'video' ? 'video' : r.kind === 'paper' ? 'file' : 'web'} size={12} /> {r.title}
                        </a>
                        {r.difficulty && <span className="muted"> · {r.difficulty}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {!tracks.length && <div className="muted small">No learning tracks yet.</div>}
        </section>

        {/* Analysis pipeline */}
        <section className="card">
          <h3 className="backlink"><Icon name="settings" size={13} /> Analysis pipeline</h3>
          <div className="muted small" style={{ marginBottom: 8 }}>
            Run multiple AI actions across many papers in one go. Everything is preselected —
            untick what you don't want.
          </div>
          <div className="pipegrid">
            <div>
              <div className="small" style={{ fontWeight: 600, marginBottom: 4 }}>Actions</div>
              {ACTIONS.map((a) => (
                <label key={a.key} className="checkrow">
                  <input
                    type="checkbox"
                    checked={actions.has(a.key)}
                    onChange={() => setActions(toggle(actions, a.key))}
                  />
                  <Icon name={a.icon} size={14} /> {a.label}
                </label>
              ))}
            </div>
            <div>
              <div className="small" style={{ fontWeight: 600, marginBottom: 4, display: 'flex', gap: 8 }}>
                Papers
                <a
                  href="#"
                  className="muted"
                  onClick={(e) => {
                    e.preventDefault();
                    setPapers(new Set(data.papers.map((p) => p.id)));
                  }}
                >
                  all
                </a>
                <a
                  href="#"
                  className="muted"
                  onClick={(e) => {
                    e.preventDefault();
                    setPapers(new Set());
                  }}
                >
                  none
                </a>
              </div>
              <div className="paperchecklist">
                {data.papers.map((p) => (
                  <label key={p.id} className="checkrow">
                    <input
                      type="checkbox"
                      checked={selectedPapers.has(p.id)}
                      onChange={() => setPapers(toggle(selectedPapers, p.id))}
                    />
                    {p.title.slice(0, 60)}
                  </label>
                ))}
                {!data.papers.length && <div className="muted small">No papers in the library yet.</div>}
              </div>
            </div>
          </div>
          <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 10 }}>
            <button className="primary" disabled={!!running} onClick={() => void runPipeline()}>
              {running ? 'Running…' : <><Icon name="play" size={13} /> Run analysis</>}
            </button>
            {running && <span className="muted small">{running}</span>}
          </div>
        </section>

        {/* Audiobooks */}
        <section className="card">
          <h3 className="backlink"><Icon name="audio" size={13} /> Audiobooks</h3>
          <div className="muted small" style={{ marginBottom: 8 }}>
            Generate audiobooks from the Reader (Audiobook button). They play in the global player and
            keep going as you move around the app.
          </div>
          {audiobooks.map((ab) => {
            const paper = data.papers.find((p) => p.id === ab.paperId);
            return (
              <div key={ab.id} className="checkrow" style={{ justifyContent: 'space-between' }}>
                <span className="small backlink">
                  <Icon name={ab.mode === 'dialogue' ? 'audio' : 'speaker'} size={13} /> {ab.title.slice(0, 60)}
                  <span className="muted"> · {ab.segments.length} segments</span>
                </span>
                <span style={{ display: 'flex', gap: 6 }}>
                  {paper && (
                    <button className="small" onClick={() => openPaper(paper.id)}>
                      reader
                    </button>
                  )}
                  <PlayButton id={ab.id} />
                  <button
                    className="small"
                    onClick={() =>
                      mutate((d) => {
                        d.audiobooks = (d.audiobooks ?? []).filter((x) => x.id !== ab.id);
                      })
                    }
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </span>
              </div>
            );
          })}
          {!audiobooks.length && <div className="muted small">No audiobooks generated yet.</div>}
        </section>
      </div>
    </>
  );
}

function PlayButton({ id }: { id: string }) {
  const { data, playAudiobook } = useStore();
  const ab = data?.audiobooks?.find((x) => x.id === id);
  if (!ab) return null;
  return (
    <button className="small primary" onClick={() => playAudiobook(ab)}>
      <Icon name="play" size={12} /> play
    </button>
  );
}
