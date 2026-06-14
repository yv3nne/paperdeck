import React, { useEffect, useState } from 'react';
import { extractJson, parseArxivId } from '@paperdeck/core';
import { useStore } from '../state/AppStore';
import { ipc, newId } from '../lib/ipc';
import { Latex } from './Latex';
import { Icon, IconName } from './Icon';

/**
 * "Explain" popup: type a topic (or arrive via right-click on a selection)
 * and get an explanation, a step-by-step learning track, and curated
 * resources — YouTube videos, web pages, and arXiv papers rated by
 * difficulty that can be downloaded straight into the library (backlinked
 * like any other paper).
 */

interface Resource {
  kind: 'video' | 'paper' | 'web' | 'wikipedia';
  title: string;
  url: string;
  snippet?: string;
  why?: string;
  difficulty?: string;
}

interface ExplainResult {
  explanation: string;
  learningTrack: string[];
  resources: Resource[];
}

const DIFF_COLORS: Record<string, string> = {
  intro: '#5fd0a5',
  intermediate: '#f0b35f',
  advanced: '#e07ab8',
};

export function ExplainPanel({ topic, onClose }: { topic: string; onClose: () => void }) {
  const { data, mutate, settings, toast } = useStore();
  const [query, setQuery] = useState(topic);
  const [phase, setPhase] = useState<string | null>(null);
  const [result, setResult] = useState<ExplainResult | null>(null);
  const [followUp, setFollowUp] = useState('');
  const [followUps, setFollowUps] = useState<{ q: string; a: string }[]>([]);
  const [downloading, setDownloading] = useState<string | null>(null);

  const run = async (q: string) => {
    setResult(null);
    setFollowUps([]);
    setPhase('Gathering resources…');
    try {
      const [web, videos, wiki] = await Promise.all([
        ipc.search.web(q),
        ipc.search.youtube(q),
        settings.explainIncludeWikipedia ? ipc.search.wiki(q) : Promise.resolve(null),
      ]);
      const pool: Resource[] = [
        ...videos.map((v) => ({ kind: 'video' as const, title: v.title, url: v.url })),
        ...web.map((w) => ({
          kind: w.provider === 'arxiv' ? ('paper' as const) : ('web' as const),
          title: w.title,
          url: w.url,
          snippet: w.snippet,
        })),
      ];
      setPhase('Building explanation + learning track…');
      const listing = pool
        .map((r, i) => `${i + 1}. [${r.kind}] ${r.title} — ${r.snippet ?? ''} (${r.url})`)
        .join('\n');
      const reply = await ipc.ai(
        'explain',
        `TOPIC: ${q}\n\n${wiki ? `WIKIPEDIA EXTRACT:\n${wiki}\n\n` : ''}RESOURCES:\n${listing}`,
      );
      const parsed = extractJson<{
        explanation: string;
        learningTrack: string[];
        resources: { index: number; why?: string; difficulty?: string }[];
      }>(reply);
      const picked: Resource[] = [];
      for (const r of parsed.resources ?? []) {
        const res = pool[r.index - 1];
        if (res) picked.push({ ...res, why: r.why, difficulty: r.difficulty });
      }
      setResult({
        explanation: parsed.explanation,
        learningTrack: parsed.learningTrack ?? [],
        resources: picked.length ? picked : pool.slice(0, 8),
      });
    } catch (e) {
      toast(String((e as Error).message ?? e), 'error');
    } finally {
      setPhase(null);
    }
  };

  useEffect(() => {
    if (topic.trim()) void run(topic);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const download = async (r: Resource) => {
    if (!data) return;
    const id = parseArxivId(r.url);
    if (!id) return toast('Not an arXiv link', 'error');
    setDownloading(r.url);
    try {
      const paper = await ipc.import.arxiv(data.project.id, id);
      mutate((d) => {
        const i = d.papers.length;
        paper.pos = { x: 20 + (i % 4) * 260, y: 20 + Math.floor(i / 4) * 250 };
        d.papers.push(paper);
      });
      toast(`“${paper.title.slice(0, 50)}” added to library (citation managed)`);
    } catch (e) {
      toast(String((e as Error).message ?? e), 'error');
    } finally {
      setDownloading(null);
    }
  };

  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = followUp.trim();
    if (!q || !result) return;
    setFollowUp('');
    setPhase('Answering…');
    try {
      const a = await ipc.ai(
        'chat',
        `DOCUMENT CONTEXT:\nTopic: ${query}\n${result.explanation}\n\nUSER: ${q}`,
      );
      setFollowUps((f) => [...f, { q, a }]);
    } catch (err) {
      toast(String((err as Error).message ?? err), 'error');
    } finally {
      setPhase(null);
    }
  };

  const saveTrack = () => {
    if (!data || !result) return;
    const now = new Date().toISOString();
    mutate((d) => {
      (d.learningTracks ??= []).unshift({
        id: newId('lt'),
        projectId: d.project.id,
        term: query,
        explanation: result.explanation,
        steps: result.learningTrack.map((text) => ({ text, done: false })),
        resources: result.resources.map(({ kind, title, url, why, difficulty }) => ({
          kind,
          title,
          url,
          why,
          difficulty,
        })),
        createdAt: now,
        updatedAt: now,
      });
    });
    toast('Saved to learning tracks (Start tab)');
  };

  const groups: { label: string; icon: IconName; kinds: Resource['kind'][] }[] = [
    { label: 'Videos', icon: 'video', kinds: ['video'] },
    { label: 'Papers', icon: 'file', kinds: ['paper'] },
    { label: 'Web', icon: 'web', kinds: ['web', 'wikipedia'] },
  ];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: 'min(960px, 94vw)' }}>
        <h2 className="backlink"><Icon name="sparkles" size={16} /> Explain &amp; learn</h2>
        <form
          style={{ display: 'flex', gap: 8, marginBottom: 12 }}
          onSubmit={(e) => {
            e.preventDefault();
            void run(query);
          }}
        >
          <input
            style={{ flex: 1 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="I want to learn about…"
          />
          <button className="primary" disabled={!!phase}>
            Explain
          </button>
        </form>
        {phase && <div className="muted">{phase}…</div>}

        {result && (
          <>
            <div className="card">
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
                <button className="small" onClick={saveTrack}>
                  <Icon name="sparkles" size={13} /> Save as learning track
                </button>
              </div>
              <Latex text={result.explanation} />
            </div>

            {result.learningTrack.length > 0 && (
              <div className="card">
                <h3>Learning track</h3>
                <ol style={{ margin: 0, paddingLeft: 20 }}>
                  {result.learningTrack.map((s, i) => (
                    <li key={i} style={{ marginBottom: 4 }}>
                      <Latex text={s} />
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {groups.map((g) => {
              const items = result.resources.filter((r) => g.kinds.includes(r.kind));
              if (!items.length) return null;
              return (
                <div className="card" key={g.label}>
                  <h3 className="backlink"><Icon name={g.icon} size={13} /> {g.label}</h3>
                  {items.map((r, i) => (
                    <div className="row" key={i} style={{ display: 'flex', gap: 8, padding: '6px 0', alignItems: 'flex-start' }}>
                      <div className="grow" style={{ flex: 1 }}>
                        <strong style={{ fontSize: 13 }}>{r.title}</strong>{' '}
                        {r.difficulty && (
                          <span
                            className="verdict"
                            style={{ background: 'transparent', border: `1px solid ${DIFF_COLORS[r.difficulty] ?? 'var(--line)'}`, color: DIFF_COLORS[r.difficulty] ?? 'var(--fg-dim)' }}
                          >
                            {r.difficulty}
                          </span>
                        )}
                        {r.why && <div className="muted small">{r.why}</div>}
                      </div>
                      <button className="small" onClick={() => void ipc.shell.open(r.url)}>
                        Open ↗
                      </button>
                      {r.kind === 'paper' && parseArxivId(r.url) && (
                        <button
                          className="small primary"
                          disabled={downloading === r.url}
                          onClick={() => void download(r)}
                        >
                          {downloading === r.url ? '…' : '↓ to library'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              );
            })}

            {followUps.map((f, i) => (
              <div className="card" key={i}>
                <div className="muted small">You: {f.q}</div>
                <Latex text={f.a} />
              </div>
            ))}
            <form style={{ display: 'flex', gap: 8 }} onSubmit={ask}>
              <input
                style={{ flex: 1 }}
                value={followUp}
                onChange={(e) => setFollowUp(e.target.value)}
                placeholder="Follow-up question…"
              />
              <button disabled={!!phase}>Ask</button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
