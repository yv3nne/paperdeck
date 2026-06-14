import React, { useMemo, useState } from 'react';
import { Flashcard, isDue, review } from '@paperdeck/core';
import { useStore } from '../state/AppStore';
import { ipc } from '../lib/ipc';
import { Latex } from '../components/Latex';
import { Icon } from '../components/Icon';

/**
 * Flashcards: SM-2 review queue + export per the editable spec file
 * (Anki TSV / RemNote text). Cards are created from right-click menus.
 */
export function FlashcardsView() {
  const { data, mutate, toast, openPaper } = useStore();
  const [reviewing, setReviewing] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [specOpen, setSpecOpen] = useState(false);
  const [spec, setSpec] = useState('');

  const due = useMemo(
    () => (data ? data.flashcards.filter((c) => isDue(c.srs)) : []),
    [data],
  );
  const current: Flashcard | undefined = due[0];

  if (!data) return null;

  const grade = (q: 0 | 3 | 4 | 5) => {
    if (!current) return;
    mutate((d) => {
      const c = d.flashcards.find((x) => x.id === current.id);
      if (c) c.srs = review(c.srs, q);
    });
    setFlipped(false);
  };

  const exportCards = async (target: 'anki' | 'remnote') => {
    const cards = data.flashcards;
    if (!cards.length) return toast('No cards yet');
    const content =
      target === 'anki'
        ? cards.map((c) => [c.front, c.back, c.tags.join(' ')].join('\t')).join('\n')
        : cards.map((c) => `${c.front} >> ${c.back}`).join('\n');
    const file = await ipc.dialog.saveFile(
      target === 'anki' ? 'paperdeck-anki.tsv' : 'paperdeck-remnote.txt',
      content,
    );
    if (file) toast(`Exported ${cards.length} cards → ${file}`);
  };

  const openSpec = async () => {
    setSpec(await ipc.spec.read('flashcards'));
    setSpecOpen(true);
  };

  return (
    <>
      <div className="toolbar">
        <button className="primary" onClick={() => setReviewing(!reviewing)}>
          {reviewing ? 'Stop review' : `Review due (${due.length})`}
        </button>
        <button onClick={() => void exportCards('anki')}><Icon name="export" size={14} /> Anki TSV</button>
        <button onClick={() => void exportCards('remnote')}><Icon name="export" size={14} /> RemNote</button>
        <button onClick={() => void openSpec()}><Icon name="settings" size={14} /> Generation spec</button>
        <div className="grow" />
        <span className="muted small">{data.flashcards.length} cards · SM-2 scheduled</span>
      </div>
      <div className="viewbody">
        {reviewing ? (
          current ? (
            <div className="flashcard-review">
              <div className="flashcard-face" onClick={() => setFlipped(!flipped)}>
                <Latex text={flipped ? current.back : current.front} />
                <div className="muted small" style={{ marginTop: 14 }}>
                  {flipped ? '' : 'click to flip'}
                </div>
              </div>
              {flipped && (
                <div className="gradebtns">
                  <button onClick={() => grade(0)}>Again</button>
                  <button onClick={() => grade(3)}>Hard</button>
                  <button className="primary" onClick={() => grade(4)}>Good</button>
                  <button onClick={() => grade(5)}>Easy</button>
                </div>
              )}
            </div>
          ) : (
            <div className="muted" style={{ padding: 40, textAlign: 'center' }}>
              No cards due. Come back later — SM-2 schedules the next reviews.
            </div>
          )
        ) : (
          <div className="rowlist">
            {data.flashcards.map((c) => (
              <div className="row" key={c.id}>
                <div className="grow">
                  <Latex text={c.front} />
                  <div className="muted small">
                    <Latex text={c.back} />
                  </div>
                  {c.sourceRef?.paperId && (
                    <span
                      className="backlink"
                      style={{ color: 'var(--accent)', cursor: 'pointer', fontSize: 11.5 }}
                      onClick={() => openPaper(c.sourceRef!.paperId!, c.sourceRef!.page)}
                    >
                      <Icon name="arrowLeft" size={11} /> source
                    </span>
                  )}
                </div>
                <span className="muted small">
                  due {new Date(c.srs.due).toLocaleDateString()} · ease {c.srs.ease.toFixed(1)}
                </span>
                <button
                  className="small iconbtn"
                  title="Delete card"
                  onClick={() => mutate((d) => (d.flashcards = d.flashcards.filter((x) => x.id !== c.id)))}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            ))}
            {!data.flashcards.length && (
              <div className="muted" style={{ padding: 30 }}>
                Right-click selected text in a paper or workspace → “Flashcards from selection”,
                or right-click a paper card.
              </div>
            )}
          </div>
        )}
      </div>
      {specOpen && (
        <div className="modal-backdrop" onClick={() => setSpecOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Flashcard generation spec (Anki / RemNote)</h2>
            <textarea
              style={{ width: '100%', minHeight: 320, fontFamily: 'Menlo, monospace', fontSize: 12.5 }}
              value={spec}
              onChange={(e) => setSpec(e.target.value)}
            />
            <div style={{ marginTop: 10 }}>
              <button
                className="primary"
                onClick={() => {
                  void ipc.spec.write('flashcards', spec);
                  setSpecOpen(false);
                  toast('Spec saved — used for all future generations');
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
