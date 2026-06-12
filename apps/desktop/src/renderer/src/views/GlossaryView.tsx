import React, { useState } from 'react';
import { useStore } from '../state/AppStore';
import { ipc } from '../lib/ipc';
import { Latex } from '../components/Latex';
import { extractFullText } from '../lib/pdf';
import { makeGlossary } from '../lib/aiActions';

/**
 * Glossary: generated/updated from papers and from the web (Wikipedia),
 * every entry keeps backlinks to where it came from.
 */
export function GlossaryView() {
  const { data, mutate, toast, setBusy, openPaper } = useStore();
  const [filter, setFilter] = useState('');

  if (!data) return null;

  const entries = data.glossary
    .filter((g) => g.term.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => a.term.localeCompare(b.term));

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
        <input placeholder="Filter terms…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button onClick={() => void generateFromPapers()}>✨ Generate from papers</button>
        <button onClick={() => void updateFromWeb()}>🌐 Update from web</button>
        <div className="grow" />
        <span className="muted small">{data.glossary.length} terms</span>
      </div>
      <div className="viewbody">
        <div className="rowlist">
          {entries.map((g) => (
            <div className="row" key={g.id}>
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
                        ↩ {data.papers.find((p) => p.id === s.paperId)?.title.slice(0, 40) ?? 'paper'}
                      </span>
                    ) : s.url ? (
                      <span
                        key={i}
                        className="backlink"
                        style={{ color: 'var(--accent)', cursor: 'pointer', marginRight: 10, fontSize: 11.5 }}
                        onClick={() => void ipc.shell.open(s.url!)}
                      >
                        ↗ {s.locator ?? s.url}
                      </span>
                    ) : null,
                  )}
                </div>
              </div>
              <button
                className="small"
                onClick={() => mutate((d) => (d.glossary = d.glossary.filter((x) => x.id !== g.id)))}
              >
                ✕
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
