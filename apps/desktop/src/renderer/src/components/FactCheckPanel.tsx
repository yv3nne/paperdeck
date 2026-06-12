import React, { useState } from 'react';
import { FactCheckResult, Paper, extractJson } from '@paperdeck/core';
import { useStore } from '../state/AppStore';
import { ipc, newId } from '../lib/ipc';
import { extractParagraphs } from '../lib/pdf';
import { prioritizedSnippets } from '../lib/aiActions';

/**
 * Recursive fact-checking: loads the paper's paragraphs, gathers evidence
 * per paragraph (web search + grep over project sources), and asks the
 * deep-effort model for a verdict. Explicitly not realtime — runs as a
 * batch with progress, results cached in the project.
 */

const MAX_PARAGRAPHS = 14;

function grepSources(d: ReturnType<typeof prioritizedSnippets>, claim: string): string[] {
  const words = [...new Set(claim.toLowerCase().match(/[a-z]{5,}/g) ?? [])];
  const scored = d
    .map((s) => ({
      s,
      score: words.filter((w) => s.text.toLowerCase().includes(w)).length,
    }))
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
  return scored.map((x) => x.s.text.slice(0, 400));
}

export function FactCheckPanel({ paper }: { paper: Paper }) {
  const { data, mutate, toast } = useStore();
  const [progress, setProgress] = useState<string | null>(null);

  if (!data) return null;
  const results = data.factChecks
    .filter((f) => f.paperId === paper.id)
    .sort((a, b) => a.paragraphIndex - b.paragraphIndex);

  const run = async () => {
    setProgress('Extracting paragraphs…');
    try {
      const paras = (await extractParagraphs(paper.filePath, 30)).slice(0, MAX_PARAGRAPHS);
      const snippets = prioritizedSnippets(data);
      const out: FactCheckResult[] = [];
      for (let i = 0; i < paras.length; i++) {
        setProgress(`Checking paragraph ${i + 1}/${paras.length}…`);
        const para = paras[i];
        const web = await ipc.search.web(para.slice(0, 220));
        const local = grepSources(snippets, para);
        try {
          const reply = await ipc.ai(
            'factCheck',
            `PARAGRAPH:\n${para}\n\nWEB RESULTS:\n${web
              .map((w) => `- ${w.title} (${w.url}): ${w.snippet}`)
              .join('\n')}\n\nPROJECT SOURCE EXCERPTS:\n${local.map((l) => `- ${l}`).join('\n') || '(none)'}`,
          );
          const parsed = extractJson<{
            verdict: FactCheckResult['verdict'];
            explanation: string;
            evidence: FactCheckResult['evidence'];
          }>(reply);
          out.push({
            id: newId('fact'),
            paperId: paper.id,
            paragraphIndex: i,
            snippet: para.slice(0, 360),
            verdict: parsed.verdict,
            explanation: parsed.explanation,
            evidence: parsed.evidence ?? [],
            checkedAt: new Date().toISOString(),
          });
        } catch {
          out.push({
            id: newId('fact'),
            paperId: paper.id,
            paragraphIndex: i,
            snippet: para.slice(0, 360),
            verdict: 'unverified',
            explanation: 'Model reply could not be parsed for this paragraph.',
            evidence: [],
            checkedAt: new Date().toISOString(),
          });
        }
        // Cache incrementally so partial runs survive.
        mutate((d) => {
          d.factChecks = d.factChecks.filter((f) => f.paperId !== paper.id);
          d.factChecks.push(...out);
        });
      }
      toast('Fact check finished');
    } catch (e) {
      toast(String((e as Error).message ?? e), 'error');
    } finally {
      setProgress(null);
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        <button className="primary" onClick={() => void run()} disabled={!!progress}>
          {progress ?? (results.length ? 'Re-run fact check' : 'Run fact check')}
        </button>
        <span className="muted small">first {MAX_PARAGRAPHS} paragraphs</span>
      </div>
      {results.map((r) => (
        <div className="factrow" key={r.id}>
          <div className="para muted">{r.snippet}…</div>
          <div className="verdictbox">
            <span className={`verdict ${r.verdict}`}>{r.verdict}</span>
            <div style={{ marginTop: 4 }}>{r.explanation}</div>
            {r.evidence.map((ev, i) => (
              <div key={i} className="small">
                ↳{' '}
                {ev.url ? (
                  <a
                    href="#"
                    style={{ color: 'var(--accent)' }}
                    onClick={(e) => {
                      e.preventDefault();
                      void ipc.shell.open(ev.url!);
                    }}
                  >
                    {ev.source}
                  </a>
                ) : (
                  ev.source
                )}
                {ev.quote ? ` — “${ev.quote.slice(0, 140)}”` : ''}
              </div>
            ))}
          </div>
        </div>
      ))}
      {!results.length && !progress && (
        <div className="muted small">
          No results yet. Running checks each paragraph against web search and your project
          sources, then shows the fact basis on the right.
        </div>
      )}
    </div>
  );
}
