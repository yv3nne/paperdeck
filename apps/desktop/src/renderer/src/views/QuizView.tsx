import React, { useState } from 'react';
import { Flashcard, QuizQuestion, isDue, retrievalRank, review } from '@paperdeck/core';
import { useStore } from '../state/AppStore';
import { ipc } from '../lib/ipc';
import { Latex } from '../components/Latex';
import { Icon } from '../components/Icon';
import { extractFullText } from '../lib/pdf';
import { adjustQuiz, gradeWrittenAnswer, makeQuiz } from '../lib/aiActions';

/**
 * Quiz: generate from glossary / paper / workspace (selection generation
 * lives in the right-click menus), adjust harder/easier/longer/shorter,
 * play sessions ranked by retrieval capability with the SM-2 scheduler.
 *
 * Questions come in three kinds — flashcard (reveal + self-grade), mcq
 * (auto-graded multiple choice) and written (AI-graded free text) — and a
 * session can optionally fold in due flashcards too.
 */

type SessionItem = { type: 'quiz'; id: string } | { type: 'card'; id: string };

const KIND_LABEL: Record<string, string> = {
  mcq: 'Multiple choice',
  written: 'Written answer',
  flashcard: 'Recall',
};

export function QuizView() {
  const { data, mutate, toast, setBusy, openPaper } = useStore();
  const [playing, setPlaying] = useState(false);
  const [queue, setQueue] = useState<SessionItem[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [hintShown, setHintShown] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [written, setWritten] = useState('');
  const [grade, setGrade] = useState<{ correct: boolean; score: number; feedback: string } | null>(null);
  const [grading, setGrading] = useState(false);
  const [includeCards, setIncludeCards] = useState(false);
  const [specOpen, setSpecOpen] = useState(false);
  const [spec, setSpec] = useState('');

  if (!data) return null;

  const head = queue[0];
  const current: QuizQuestion | undefined =
    head?.type === 'quiz' ? data.quizQuestions.find((q) => q.id === head.id) : undefined;
  const currentCard: Flashcard | undefined =
    head?.type === 'card' ? data.flashcards.find((c) => c.id === head.id) : undefined;
  const kind = current?.kind ?? (current?.choices?.length ? 'mcq' : 'flashcard');

  const resetItemState = () => {
    setRevealed(false);
    setHintShown(false);
    setPicked(null);
    setWritten('');
    setGrade(null);
  };

  const startSession = () => {
    const quiz = retrievalRank(data.quizQuestions).slice(0, 12);
    const items: SessionItem[] = quiz.map((q) => ({ type: 'quiz', id: q.id }));
    if (includeCards) {
      const dueCards = retrievalRank(data.flashcards.filter((c) => isDue(c.srs))).slice(0, 8);
      for (const c of dueCards) items.push({ type: 'card', id: c.id });
    }
    if (!items.length) return toast('Nothing to review — generate questions first');
    // Light shuffle so cards and questions interleave.
    items.sort(() => Math.random() - 0.5);
    setQueue(items);
    setPlaying(true);
    resetItemState();
  };

  const next = () => {
    setQueue((qs) => qs.slice(1));
    resetItemState();
  };

  /** Record a graded quiz answer (SM-2 + accuracy stats) and advance. */
  const recordQuiz = (correct: boolean) => {
    if (!current) return;
    mutate((d) => {
      const q = d.quizQuestions.find((x) => x.id === current.id);
      if (q) {
        q.stats.asked++;
        if (correct) q.stats.correct++;
        q.srs = review(q.srs, correct ? 4 : 1);
      }
    });
    next();
  };

  const gradeCard = (q: 0 | 3 | 4 | 5) => {
    if (!currentCard) return;
    mutate((d) => {
      const c = d.flashcards.find((x) => x.id === currentCard.id);
      if (c) c.srs = review(c.srs, q);
    });
    next();
  };

  const submitWritten = async () => {
    if (!current || !written.trim()) return;
    setGrading(true);
    try {
      const result = await gradeWrittenAnswer(current, written);
      setGrade(result);
    } catch (e) {
      toast(String((e as Error).message ?? e), 'error');
    } finally {
      setGrading(false);
    }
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
      const material = docs.map((w) => w.blocks.map((b) => b.text).join('\n')).join('\n\n');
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

  const hint = current?.hint;

  return (
    <>
      <div className="toolbar">
        <button className="primary" onClick={startSession}>
          <Icon name="play" size={14} /> Start session
        </button>
        <label className="small" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <input type="checkbox" checked={includeCards} onChange={(e) => setIncludeCards(e.target.checked)} />
          include due flashcards
        </label>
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
          <Icon name="settings" size={14} /> Quiz spec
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
              {queue.length} left · {KIND_LABEL[kind] ?? 'Recall'} · difficulty {current.difficulty}/5 · asked{' '}
              {current.stats.asked}×
            </div>
            <div className="flashcard-face" style={{ cursor: 'default' }}>
              <Latex text={current.question} />

              {/* Multiple choice */}
              {kind === 'mcq' && current.choices && (
                <div style={{ textAlign: 'left', marginTop: 16, display: 'grid', gap: 8 }}>
                  {current.choices.map((c, i) => {
                    const isCorrect = i === current.correctIndex;
                    const decided = picked !== null;
                    const cls = decided
                      ? isCorrect
                        ? 'choice correct'
                        : i === picked
                          ? 'choice wrong'
                          : 'choice'
                      : 'choice';
                    return (
                      <button
                        key={i}
                        className={cls}
                        disabled={decided}
                        onClick={() => setPicked(i)}
                      >
                        {String.fromCharCode(65 + i)}. <Latex text={c} />
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Written answer */}
              {kind === 'written' && (
                <div style={{ marginTop: 14, textAlign: 'left' }}>
                  <textarea
                    style={{ width: '100%', minHeight: 90 }}
                    placeholder="Type your answer…"
                    value={written}
                    disabled={!!grade}
                    onChange={(e) => setWritten(e.target.value)}
                  />
                  {grade && (
                    <div className="card" style={{ marginTop: 10 }}>
                      <strong style={{ color: grade.correct ? 'var(--ok)' : 'var(--danger)' }}>
                        {grade.correct ? 'Correct' : 'Not quite'} · {grade.score}/100
                      </strong>
                      <div className="small" style={{ marginTop: 4 }}>{grade.feedback}</div>
                      <div className="small muted" style={{ marginTop: 8 }}>
                        Reference: <Latex text={current.answer} />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Flashcard / recall */}
              {kind === 'flashcard' && revealed && (
                <div style={{ marginTop: 16, color: 'var(--accent)' }}>
                  <Latex text={current.answer} />
                </div>
              )}

              {hint && hintShown && (
                <div className="small muted backlink" style={{ marginTop: 12 }}><Icon name="lightbulb" size={13} /> {hint}</div>
              )}
            </div>

            {/* Hint control (hide once the answer is shown/decided) */}
            {hint && !hintShown && picked === null && !revealed && !grade && (
              <button className="small" style={{ marginBottom: 8 }} onClick={() => setHintShown(true)}>
                <Icon name="lightbulb" size={13} /> Show hint
              </button>
            )}

            {/* Per-kind action row */}
            {kind === 'mcq' ? (
              <div className="gradebtns">
                {picked === null ? (
                  <span className="muted small">Pick an answer above.</span>
                ) : (
                  <button className="primary" onClick={() => recordQuiz(picked === current.correctIndex)}>
                    Next →
                  </button>
                )}
              </div>
            ) : kind === 'written' ? (
              <div className="gradebtns">
                {!grade ? (
                  <button className="primary" disabled={grading || !written.trim()} onClick={() => void submitWritten()}>
                    {grading ? 'Grading…' : 'Submit answer'}
                  </button>
                ) : (
                  <button className="primary" onClick={() => recordQuiz(grade.correct)}>Next →</button>
                )}
              </div>
            ) : revealed ? (
              <div className="gradebtns">
                <button className="danger" onClick={() => recordQuiz(false)}><Icon name="close" size={13} /> Missed it</button>
                <button className="primary" onClick={() => recordQuiz(true)}><Icon name="check" size={13} /> Got it</button>
              </div>
            ) : (
              <div className="gradebtns">
                <button className="primary" onClick={() => setRevealed(true)}>Reveal answer</button>
              </div>
            )}
          </div>
        ) : playing && currentCard ? (
          <div className="flashcard-review">
            <div className="muted small" style={{ marginBottom: 8 }}>
              {queue.length} left · flashcard
            </div>
            <div className="flashcard-face" onClick={() => setRevealed(!revealed)}>
              <Latex text={revealed ? currentCard.back : currentCard.front} />
              <div className="muted small" style={{ marginTop: 14 }}>{revealed ? '' : 'click to flip'}</div>
            </div>
            {revealed && (
              <div className="gradebtns">
                <button onClick={() => gradeCard(0)}>Again</button>
                <button onClick={() => gradeCard(3)}>Hard</button>
                <button className="primary" onClick={() => gradeCard(4)}>Good</button>
                <button onClick={() => gradeCard(5)}>Easy</button>
              </div>
            )}
          </div>
        ) : playing ? (
          <div className="muted" style={{ padding: 40, textAlign: 'center' }}>
            Session complete — ranking updates with every answer.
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
                      <Icon name="arrowLeft" size={11} /> source
                    </span>
                  )}
                </div>
                <span className="muted small">
                  {KIND_LABEL[q.kind ?? (q.choices?.length ? 'mcq' : 'flashcard')]} · d{q.difficulty} ·{' '}
                  {q.stats.correct}/{q.stats.asked} · due {new Date(q.srs.due).toLocaleDateString()}
                </span>
                <button
                  className="small iconbtn"
                  title="Delete question"
                  onClick={() =>
                    mutate((d) => (d.quizQuestions = d.quizQuestions.filter((x) => x.id !== q.id)))
                  }
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            ))}
            {!data.quizQuestions.length && (
              <div className="muted" style={{ padding: 30 }}>
                Generate questions from the glossary, a paper, the workspace, or any highlighted
                selection (right-click). Questions come as multiple choice, written answers, or
                recall cards (set in the spec), include hints, and are ranked by retrieval
                capability with the SM-2 scheduler.
              </div>
            )}
          </div>
        )}
      </div>
      {specOpen && (
        <div className="modal-backdrop" onClick={() => setSpecOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Quiz generation spec</h2>
            <p className="muted small">
              Specify how many of each kind to generate (mcq / written / flashcard), difficulty mix,
              and hint style — the generator follows this exactly.
            </p>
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
