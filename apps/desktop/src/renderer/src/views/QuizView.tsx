import React, { useMemo, useState } from 'react';
import { QuizQuestion, retrievalRank, review } from '@paperdeck/core';
import { useStore } from '../state/AppStore';
import { ipc } from '../lib/ipc';
import { Latex } from '../components/Latex';
import { extractFullText } from '../lib/pdf';
import { adjustQuiz, makeQuiz } from '../lib/aiActions';

/**
 * Quiz: generate from glossary / paper / workspace (selection generation
 * lives in the right-click menus), adjust harder/easier/longer/shorter,
 * play sessions ranked by retrieval capability with the SM-2 scheduler.
 */
export function QuizView() {
  const { data, mutate, toast, setBusy, openPaper } = useStore();
  const [playing, setPlaying] = useState(false);
  const [queue, setQueue] = useState<string[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [specOpen, setSpecOpen] = useState(false);
  const [spec, setSpec] = useState('');

  if (!data) return null;

  const current: QuizQuestion | undefined = data.quizQuestions.find((q) => q.id === queue[0]);

  const startSession = () => {
    const ranked = retrievalRank(data.quizQuestions).slice(0, 12);
    if (!ranked.length) return toast('No questions yet — generate some first');
    setQueue(ranked.map((q) => q.id));
    setPlaying(true);
    setRevealed(false);
  };

  const answer = (correct: boolean) => {
    if (!current) return;
    mutate((d) => {
      const q = d.quizQuestions.find((x) => x.id === current.id);
      if (q) {
        q.stats.asked++;
        if (correct) q.stats.correct++;
        q.srs = review(q.srs, correct ? 4 : 1);
      }
    });
    setQueue((qs) => qs.slice(1));
    setRevealed(false);
  };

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

  const genFromGlossary = () =>
    runBusy('Quiz from glossary…', async () => {
      if (!data.glossary.length) throw new Error('Glossary is empty');
      const material = data.glossary.map((g) => `${g.term}: ${g.definition}`).join('\n');
      const qs = await makeQuiz(data, material);
      mutate((d) => d.quizQuestions.push(...qs));
      toast(`${qs.length} questions added`);
    });

  const genFromPaper = () =>
    runBusy('Quiz from paper…', async () => {
      const paper = data.papers[0];
      if (!paper) throw new Error('No papers in library');
      const pick = window.prompt(
        `Quiz from which paper? (number)\n${data.papers.map((p, i) => `${i + 1}. ${p.title.slice(0, 60)}`).join('\n')}`,
        '1',
      );
      const idx = pick ? parseInt(pick, 10) - 1 : 0;
      const chosen = data.papers[idx] ?? paper;
      const text = await extractFullText(chosen.filePath, 15);
      const qs = await makeQuiz(data, text, { paperId: chosen.id });
      mutate((d) => d.quizQuestions.push(...qs));
      toast(`${qs.length} questions from “${chosen.title.slice(0, 40)}”`);
    });

  const genFromWorkspace = () =>
    runBusy('Quiz from workspace…', async () => {
      const docs = data.workspaceDocs;
      if (!docs.length || !docs.some((w) => w.blocks.length)) throw new Error('Workspace is empty');
      const material = docs
        .map((w) => w.blocks.map((b) => b.text).join('\n'))
        .join('\n\n');
      const qs = await makeQuiz(data, material, { workspaceDocId: docs[0].id });
      mutate((d) => d.quizQuestions.push(...qs));
      toast(`${qs.length} questions added`);
    });

  const adjust = (instruction: 'harder' | 'easier' | 'longer' | 'shorter') =>
    runBusy(`Making quiz ${instruction}…`, async () => {
      const targets = data.quizQuestions.slice(-12);
      if (!targets.length) throw new Error('No questions to adjust');
      const adjusted = await adjustQuiz(targets, instruction);
      mutate((d) => {
        for (const a of adjusted) {
          const i = d.quizQuestions.findIndex((q) => q.id === a.id);
          if (i >= 0) d.quizQuestions[i] = a;
        }
      });
      toast(`Quiz adjusted: ${instruction}`);
    });

  return (
    <>
      <div className="toolbar">
        <button className="primary" onClick={startSession}>
          ▶ Start session
        </button>
        <button onClick={() => void genFromGlossary()}>From glossary</button>
        <button onClick={() => void genFromPaper()}>From paper</button>
        <button onClick={() => void genFromWorkspace()}>From workspace</button>
        <button
          onClick={() =>
            void (async () => {
              setSpec(await ipc.spec.read('quiz'));
              setSpecOpen(true);
            })()
          }
        >
          ⚙ Quiz spec
        </button>
        <div className="grow" />
        <span className="muted small">adjust last batch:</span>
        <button className="small" onClick={() => void adjust('harder')}>harder</button>
        <button className="small" onClick={() => void adjust('easier')}>easier</button>
        <button className="small" onClick={() => void adjust('longer')}>longer</button>
        <button className="small" onClick={() => void adjust('shorter')}>shorter</button>
      </div>
      <div className="viewbody">
        {playing && current ? (
          <div className="flashcard-review">
            <div className="muted small" style={{ marginBottom: 8 }}>
              {queue.length} left · difficulty {current.difficulty}/5 · asked {current.stats.asked}×
            </div>
            <div className="flashcard-face">
              <Latex text={current.question} />
              {current.choices && (
                <div style={{ textAlign: 'left', marginTop: 14 }}>
                  {current.choices.map((c, i) => (
                    <div key={i}>
                      {String.fromCharCode(65 + i)}. <Latex text={c} />
                    </div>
                  ))}
                </div>
              )}
              {revealed && (
                <div style={{ marginTop: 16, color: 'var(--accent)' }}>
                  <Latex text={current.answer} />
                </div>
              )}
            </div>
            {revealed ? (
              <div className="gradebtns">
                <button onClick={() => answer(false)}>✗ Missed it</button>
                <button className="primary" onClick={() => answer(true)}>✓ Got it</button>
              </div>
            ) : (
              <div className="gradebtns">
                <button className="primary" onClick={() => setRevealed(true)}>Reveal answer</button>
              </div>
            )}
          </div>
        ) : playing ? (
          <div className="muted" style={{ padding: 40, textAlign: 'center' }}>
            Session done ✓ — ranking updates with every answer.
            <div style={{ marginTop: 10 }}>
              <button onClick={() => setPlaying(false)}>Back to list</button>
            </div>
          </div>
        ) : (
          <div className="rowlist">
            {retrievalRank(data.quizQuestions).map((q) => (
              <div className="row" key={q.id}>
                <div className="grow">
                  <Latex text={q.question} />
                  <div className="muted small">
                    <Latex text={q.answer} />
                  </div>
                  {q.sourceRef?.paperId && (
                    <span
                      className="backlink"
                      style={{ color: 'var(--accent)', cursor: 'pointer', fontSize: 11.5 }}
                      onClick={() => openPaper(q.sourceRef!.paperId!, q.sourceRef!.page)}
                    >
                      ↩ source
                    </span>
                  )}
                </div>
                <span className="muted small">
                  d{q.difficulty} · {q.stats.correct}/{q.stats.asked} · due{' '}
                  {new Date(q.srs.due).toLocaleDateString()}
                </span>
                <button
                  className="small"
                  onClick={() =>
                    mutate((d) => (d.quizQuestions = d.quizQuestions.filter((x) => x.id !== q.id)))
                  }
                >
                  ✕
                </button>
              </div>
            ))}
            {!data.quizQuestions.length && (
              <div className="muted" style={{ padding: 30 }}>
                Generate questions from the glossary, a paper, the workspace, or any highlighted
                selection (right-click). Questions are cached and ranked by retrieval capability
                with the SM-2 scheduler.
              </div>
            )}
          </div>
        )}
      </div>
      {specOpen && (
        <div className="modal-backdrop" onClick={() => setSpecOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Quiz generation spec</h2>
            <textarea
              style={{ width: '100%', minHeight: 320, fontFamily: 'Menlo, monospace', fontSize: 12.5 }}
              value={spec}
              onChange={(e) => setSpec(e.target.value)}
            />
            <div style={{ marginTop: 10 }}>
              <button
                className="primary"
                onClick={() => {
                  void ipc.spec.write('quiz', spec);
                  setSpecOpen(false);
                  toast('Spec saved');
                }}
              >
                Save spec
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
