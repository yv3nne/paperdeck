import {
  Flashcard,
  GlossaryEntry,
  Highlight,
  HighlightKey,
  Mindmap,
  Paper,
  ProjectData,
  QuizQuestion,
  SourceRef,
  extractJson,
  freshSrs,
} from '@paperdeck/core';
import { ipc, newId } from './ipc';
import { extractFullText, findQuoteRects } from './pdf';

/**
 * Shared right-click AI actions. Each returns data; views apply it via
 * mutate() so persistence and citation sync stay centralized.
 */

/** Snippets ordered by priority: highlights > extracts already in workspace > abstracts. */
export function prioritizedSnippets(d: ProjectData): { id: string; text: string; ref: SourceRef }[] {
  const out: { id: string; text: string; ref: SourceRef }[] = [];
  for (const h of d.highlights) {
    if (h.text)
      out.push({ id: h.id, text: h.text, ref: { paperId: h.paperId, highlightId: h.id } });
  }
  for (const doc of d.workspaceDocs) {
    for (const b of doc.blocks) {
      if (b.type === 'extract' && b.sourceRef)
        out.push({ id: b.id, text: b.text, ref: b.sourceRef });
    }
  }
  for (const p of d.papers) {
    if (p.abstract)
      out.push({ id: p.id, text: `${p.title}: ${p.abstract}`, ref: { paperId: p.id } });
  }
  return out;
}

export async function shorten(text: string): Promise<string> {
  return ipc.ai('shorten', text);
}

export async function clarify(d: ProjectData, text: string): Promise<string> {
  const ctx = prioritizedSnippets(d)
    .slice(0, 25)
    .map((s, i) => `[${i + 1}] ${s.text.slice(0, 400)}`)
    .join('\n');
  return ipc.ai('clarify', `SOURCE SNIPPETS (priority order):\n${ctx}\n\nPASSAGE:\n${text}`);
}

export interface SourceMatch {
  label: string;
  detail: string;
  ref?: SourceRef;
  url?: string;
}

export async function lookForSourceInNotes(d: ProjectData, claim: string): Promise<SourceMatch[]> {
  const snippets = prioritizedSnippets(d).slice(0, 60);
  if (!snippets.length) return [];
  const listing = snippets.map((s) => `id=${s.id}: ${s.text.slice(0, 300)}`).join('\n');
  const reply = await ipc.ai(
    'sourceLookupNotes',
    `CLAIM: ${claim}\n\nSNIPPETS:\n${listing}`,
  );
  const { matches } = extractJson<{ matches: { id: string; reason: string }[] }>(reply);
  return matches
    .map((m) => {
      const s = snippets.find((x) => x.id === m.id);
      if (!s) return null;
      const paper = d.papers.find((p) => p.id === s.ref.paperId);
      return {
        label: paper ? paper.title : 'Workspace extract',
        detail: m.reason,
        ref: s.ref,
      } as SourceMatch;
    })
    .filter((m): m is SourceMatch => !!m);
}

export async function lookForSourceOnArxiv(claim: string): Promise<SourceMatch[]> {
  const results = await ipc.search.web(claim.slice(0, 250));
  return results
    .filter((r) => r.provider === 'arxiv')
    .map((r) => ({ label: r.title, detail: r.snippet, url: r.url }));
}

export async function makeFlashcards(
  d: ProjectData,
  text: string,
  ref?: SourceRef,
): Promise<Flashcard[]> {
  const spec = await ipc.spec.read('flashcards');
  const reply = await ipc.ai('flashcards', `FLASHCARD SPEC:\n${spec}\n\nMATERIAL:\n${text.slice(0, 16000)}`);
  const { cards } = extractJson<{ cards: { front: string; back: string; tags?: string[] }[] }>(reply);
  return cards.map((c) => ({
    id: newId('fc'),
    projectId: d.project.id,
    front: c.front,
    back: c.back,
    tags: c.tags ?? [],
    sourceRef: ref,
    srs: freshSrs(),
    createdAt: new Date().toISOString(),
  }));
}

export async function makeQuiz(
  d: ProjectData,
  material: string,
  ref?: SourceRef,
): Promise<QuizQuestion[]> {
  const spec = await ipc.spec.read('quiz');
  const reply = await ipc.ai('quiz', `QUIZ SPEC:\n${spec}\n\nMATERIAL:\n${material.slice(0, 20000)}`);
  const { questions } = extractJson<{
    questions: { question: string; answer: string; choices?: string[]; difficulty?: number }[];
  }>(reply);
  return questions.map((q) => ({
    id: newId('qq'),
    projectId: d.project.id,
    question: q.question,
    answer: q.answer,
    choices: q.choices,
    difficulty: (Math.min(5, Math.max(1, q.difficulty ?? 3)) as 1 | 2 | 3 | 4 | 5),
    sourceRef: ref,
    srs: freshSrs(),
    stats: { asked: 0, correct: 0 },
    createdAt: new Date().toISOString(),
  }));
}

export async function adjustQuiz(
  questions: QuizQuestion[],
  instruction: 'harder' | 'easier' | 'longer' | 'shorter',
): Promise<QuizQuestion[]> {
  const payload = JSON.stringify({
    questions: questions.map((q) => ({
      id: q.id,
      question: q.question,
      answer: q.answer,
      choices: q.choices,
      difficulty: q.difficulty,
    })),
  });
  const reply = await ipc.ai('quizAdjust', `INSTRUCTION: make these ${instruction}.\n\n${payload}`);
  const parsed = extractJson<{
    questions: { id?: string; question: string; answer: string; choices?: string[]; difficulty?: number }[];
  }>(reply);
  return parsed.questions.map((nq, i) => {
    const orig = questions.find((q) => q.id === nq.id) ?? questions[i] ?? questions[0];
    return {
      ...orig,
      question: nq.question,
      answer: nq.answer,
      choices: nq.choices,
      difficulty: (Math.min(5, Math.max(1, nq.difficulty ?? orig.difficulty)) as 1 | 2 | 3 | 4 | 5),
    };
  });
}

export async function makeGlossary(
  d: ProjectData,
  text: string,
  ref?: SourceRef,
): Promise<GlossaryEntry[]> {
  const reply = await ipc.ai('glossary', text.slice(0, 20000));
  const { entries } = extractJson<{ entries: { term: string; definition: string }[] }>(reply);
  const now = new Date().toISOString();
  return entries.map((e) => ({
    id: newId('gl'),
    projectId: d.project.id,
    term: e.term,
    definition: e.definition,
    sources: ref ? [ref] : [],
    updatedAt: now,
  }));
}

export async function transferToGraph(
  d: ProjectData,
  text: string,
  name: string,
  ref?: SourceRef,
): Promise<Mindmap> {
  const reply = await ipc.ai('mindmap', text.slice(0, 16000));
  const parsed = extractJson<{
    nodes: { id: string; label: string; kind?: string }[];
    edges: { source: string; target: string; label?: string }[];
  }>(reply);
  // Simple ring layout; user refines by dragging in the Mindmaps space.
  const n = parsed.nodes.length || 1;
  const R = 90 + n * 16;
  return {
    id: newId('mm'),
    projectId: d.project.id,
    name,
    nodes: parsed.nodes.map((node, i) => ({
      id: node.id,
      label: node.label,
      kind: node.kind,
      x: Math.round(R * Math.cos((2 * Math.PI * i) / n) + R + 60),
      y: Math.round(R * Math.sin((2 * Math.PI * i) / n) + R + 60),
      sourceRef: ref,
    })),
    edges: parsed.edges.map((e2) => ({ id: newId('me'), ...e2 })),
    createdAt: new Date().toISOString(),
  };
}

/**
 * AI auto-highlighting: the model picks load-bearing passages and assigns
 * colors per the legend (key claim / method / result / definition); each
 * quote is located in the PDF to produce real positioned highlights.
 */
export async function autoHighlightPaper(
  paper: Paper,
  meanings: Record<HighlightKey, string>,
): Promise<{ highlights: Highlight[]; missed: number }> {
  const text = await extractFullText(paper.filePath, 15);
  const legend = (Object.keys(meanings) as HighlightKey[])
    .map((k) => `${k} = ${meanings[k]}`)
    .join(', ');
  const reply = await ipc.ai(
    'autoHighlight',
    `COLOR LEGEND: ${legend}\n\nPAPER TEXT:\n${text.slice(0, 22000)}`,
  );
  const { highlights } = extractJson<{ highlights: { quote: string; color: string }[] }>(reply);
  const out: Highlight[] = [];
  let missed = 0;
  for (const h of highlights) {
    const colorKey = (['u', 'i', 'o', 'p'].includes(h.color) ? h.color : 'u') as HighlightKey;
    const rects = await findQuoteRects(paper.filePath, h.quote);
    if (!rects.length) {
      missed++;
      continue;
    }
    out.push({
      id: newId('hl'),
      paperId: paper.id,
      colorKey,
      rects,
      text: h.quote,
      createdAt: new Date().toISOString(),
    });
  }
  return { highlights: out, missed };
}

export async function pseudocodeToCode(
  text: string,
  language: 'py' | 'c' | 'rs' | 'cpp',
  paperTitle: string,
): Promise<string> {
  const langName = { py: 'Python', c: 'C', rs: 'Rust', cpp: 'C++' }[language];
  return ipc.ai(
    'pseudocode',
    `TARGET LANGUAGE: ${langName}\nPAPER: ${paperTitle}\n\nPSEUDOCODE:\n${text}`,
  );
}
