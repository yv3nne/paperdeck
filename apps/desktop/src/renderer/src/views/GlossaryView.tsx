import React, { useEffect, useRef, useState } from 'react';
import { freshSrs, GlossaryEntry } from '@paperdeck/core';
import { useStore } from '../state/AppStore';
import { ipc, newId } from '../lib/ipc';
import { Latex } from '../components/Latex';
import { Icon } from '../components/Icon';
import { extractFullText } from '../lib/pdf';
import { makeGlossary } from '../lib/aiActions';

/**
 * Glossary: generated/updated from papers and from the web (Wikipedia),
 * every entry keeps backlinks to where it came from.
 */
export function GlossaryView() {
  const { data, mutate, toast, setBusy, openPaper, glossaryFocus, clearGlossaryFocus } = useStore();
  const [filter, setFilter] = useState('');
  const [marked, setMarked] = useState<string | null>(null);
  const rowEls = useRef(new Map<string, HTMLDivElement>());

  // Reader "Search in glossary": filter to the term, mark + scroll to the best match.
  useEffect(() => {
    if (!glossaryFocus || !data) return;
    const term = glossaryFocus.trim();
    setFilter(term);
    const lower = term.toLowerCase();
    const hit =
      data.glossary.find((g) => g.term.toLowerCase() === lower) ??
      data.glossary.find((g) => lower.includes(g.term.toLowerCase()) || g.term.toLowerCase().includes(lower));
    setMarked(hit?.id ?? null);
    if (hit) {
      setTimeout(() => rowEls.current.get(hit.id)?.scrollIntoView({ block: 'center' }), 60);
    } else {
      toast(`“${term}” isn’t in the glossary yet`);
    }
    clearGlossaryFocus();
  }, [glossaryFocus]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return null;

  const entries = data.glossary
    .filter((g) => g.term.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => a.term.localeCompare(b.term));

  const makeFlashcardFrom = (g: GlossaryEntry) => {
    mutate((d) => {
      d.flashcards.push({
        id: newId('fc'),
        projectId: d.project.id,
        front: g.term,
        back: g.definition,
        tags: ['glossary'],
        sourceRef: g.sources[0],
        srs: freshSrs(),
        createdAt: new Date().toISOString(),
      });
    });
    toast(`Flashcard created for “${g.term}”`);
  };

  const generateFromPapers = async () => {
    if (!data.papers.length) return toast('Import papers first');
    setBusy('Generating glossary from papers…');
    try {
      for (const paper of data.papers.slice(0, 6)) {
        const text = await extractFullText(paper.filePath, 10);
        const newEntries = await makeGlossary(data, text, { paperId: paper.id });
        mutate((d) => {
          for (const e of newEntries) {
            const existing = d.glossary.find((g) => g.term.toLowerCase() === e.term.toLowerCase());
            if (existing) {
              existing.sources.push(...e.sources);
              existing.updatedAt = e.updatedAt;
            } else d.glossary.push(e);
          }
        });
      }
      toast('Glossary updated from papers');
    } catch (e) {
      toast(String((e as Error).message ?? e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const updateFromWeb = async () => {
    setBusy('Updating definitions from the web…');
    try {
      let updated = 0;
      for (const g of data.glossary.slice(0, 30)) {
        const summary = await ipc.search.wiki(g.term);
        if (summary) {
          updated++;
          mutate((d) => {
            const target = d.glossary.find((x) => x.id === g.id);
            if (target) {
              target.definition = `${target.definition}\n\n🌐 ${summary.slice(0, 400)}`;
              target.sources.push({ url: `https://en.wikipedia.org/wiki/${encodeURIComponent(g.term)}`, locator: 'Wikipedia' });
              target.updatedAt = new Date().toISOString();
            }
          });
        }
      }
      toast(`${updated} definitions enriched from the web`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="toolbar">
        <input
          placeholder="Search terms…"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setMarked(null);
          }}
        />
        <button onClick={() => void generateFromPapers()}><Icon name="sparkles" size={14} /> Generate from papers</button>
        <button onClick={() => void updateFromWeb()}><Icon name="web" size={14} /> Update from web</button>
        {filter && (
          <button
            onClick={() => {
              if (!entries.length) return toast('No matching terms');
              entries.forEach(makeFlashcardFrom);
              toast(`${entries.length} flashcards created from results`);
            }}
          >
            <Icon name="cards" size={14} /> Cards from results ({entries.length})
          </button>
        )}
        <div className="grow" />
        <span className="muted small">{data.glossary.length} terms</span>
      </div>
      <div className="viewbody">
        <div className="rowlist">
          {entries.map((g) => (
            <div
              className={`row ${marked === g.id ? 'marked' : ''}`}
              key={g.id}
              ref={(el) => {
                if (el) rowEls.current.set(g.id, el);
                else rowEls.current.delete(g.id);
              }}
            >
              <strong style={{ minWidth: 200 }}>{g.term}</strong>
              <div className="grow">
                <Latex text={g.definition} />
                <div>
                  {g.sources.map((s, i) =>
                    s.paperId ? (
                      <span
                        key={i}
                        className="backlink"
                        style={{ color: 'var(--accent)', cursor: 'pointer', marginRight: 10, fontSize: 11.5 }}
                        onClick={() => openPaper(s.paperId!, s.page)}
                      >
                        <Icon name="arrowLeft" size={11} /> {data.papers.find((p) => p.id === s.paperId)?.title.slice(0, 40) ?? 'paper'}
                      </span>
                    ) : s.url ? (
                      <span
                        key={i}
                        className="backlink"
                        style={{ color: 'var(--accent)', cursor: 'pointer', marginRight: 10, fontSize: 11.5 }}
                        onClick={() => void ipc.shell.open(s.url!)}
                      >
                        <Icon name="reveal" size={11} /> {s.locator ?? s.url}
                      </span>
                    ) : null,
                  )}
                </div>
              </div>
              <button className="small iconbtn" title="Make a flashcard" onClick={() => makeFlashcardFrom(g)}>
                <Icon name="cards" size={14} />
              </button>
              <button
                className="small iconbtn"
                title="Delete term"
                onClick={() => mutate((d) => (d.glossary = d.glossary.filter((x) => x.id !== g.id)))}
              >
                <Icon name="trash" size={14} />
              </button>
            </div>
          ))}
          {!entries.length && (
            <div className="muted" style={{ padding: 30 }}>
              No glossary terms yet — generate from papers, or right-click a paper card.
            </div>
          )}
        </div>
      </div>
    </>
  );
}
