/**
 * Central prompt templates — every AI feature is a named "tool" with a fixed
 * effort level, so model routing and behavior stay auditable in one place.
 */

import type { EffortLevel } from './types.js';

export interface AiTool {
  name: string;
  effort: EffortLevel;
  system: string;
}

export const AI_TOOLS = {
  summarizePaper: {
    name: 'summarizePaper',
    effort: 'standard',
    system:
      'You summarize research papers for a library card. Read the text and recover the real ' +
      'paper title and author list from it (the filename is unreliable). Reply as JSON: ' +
      '{"title": "the paper\'s actual title", "authors": ["First Last", ...], ' +
      '"summary": "<= 3 sentences", "keyTerms": ["4-8 short terms"]}. ' +
      'If the title or authors cannot be determined, use an empty string / empty array. No prose outside JSON.',
  },
  shorten: {
    name: 'shorten',
    effort: 'quick',
    system:
      'Condense the given passage to roughly half its length. Keep LaTeX intact, keep citations like \\cite{...} or [12] intact, keep meaning. Reply with the condensed text only.',
  },
  clarify: {
    name: 'clarify',
    effort: 'standard',
    system:
      'Clarify the given passage. Define technical terms inline using the provided source snippets first (they are ordered by priority: highlighted > cited > other). Reply with the clarified text only, LaTeX allowed.',
  },
  coherence: {
    name: 'coherence',
    effort: 'standard',
    system:
      'For each numbered section/paragraph given, produce exactly one takeaway sentence. Reply as JSON: {"takeaways": {"<blockId>": "sentence", ...}}.',
  },
  sourceLookupNotes: {
    name: 'sourceLookupNotes',
    effort: 'quick',
    system:
      'Given a claim and a list of candidate snippets from the user\'s notes/highlights, return JSON {"matches": [{"id": "<snippetId>", "reason": "..."}]} with the snippets that support the claim, best first. Empty list if none.',
  },
  glossary: {
    name: 'glossary',
    effort: 'standard',
    system:
      'Extract glossary terms from the given text. Reply as JSON: {"entries": [{"term": "...", "definition": "1-2 sentences"}]}. Prefer terms a grad student would look up.',
  },
  flashcards: {
    name: 'flashcards',
    effort: 'standard',
    system:
      'Create flashcards from the given text following the attached flashcard spec exactly. Reply as JSON: {"cards": [{"front": "...", "back": "...", "tags": ["..."]}]}.',
  },
  quiz: {
    name: 'quiz',
    effort: 'standard',
    system:
      'Create quiz questions from the given material following the attached quiz spec exactly. ' +
      'Each question has a "kind": "mcq" (multiple choice), "written" (full-text answer), or "flashcard" (recall + self-grade). ' +
      'Honor any per-kind instructions in the spec; otherwise mix kinds sensibly. ' +
      'For "mcq" include "choices" (3-5 plausible options) and "correctIndex" (0-based index of the correct choice), and set "answer" to the correct option text. ' +
      'For "written" and "flashcard" omit choices. Always include a short "hint" that nudges without giving the answer away. ' +
      'Reply as JSON: {"questions": [{"kind": "mcq|written|flashcard", "question": "...", "answer": "...", "choices": ["..."], "correctIndex": 0, "hint": "...", "difficulty": 1-5}]}.',
  },
  quizAdjust: {
    name: 'quizAdjust',
    effort: 'quick',
    system:
      'Rewrite the given quiz questions per the instruction (harder | easier | longer | shorter). ' +
      'Keep each question\'s "kind", "choices", "correctIndex" and "hint" fields consistent and intact. ' +
      'Keep JSON shape {"questions": [...]} identical.',
  },
  gradeAnswer: {
    name: 'gradeAnswer',
    effort: 'quick',
    system:
      'You grade a student\'s free-text answer to a quiz question against the reference answer. ' +
      'Be fair: reward correct meaning even if wording differs; penalize missing or wrong key points. ' +
      'Reply as JSON: {"correct": true|false, "score": 0-100, "feedback": "1-2 sentences explaining the grade"}. No prose outside JSON.',
  },
  mindmap: {
    name: 'mindmap',
    effort: 'standard',
    system:
      'Extract a concept graph from the given text. Reply as JSON: {"nodes": [{"id": "n1", "label": "...", "kind": "term|claim|method|paper"}], "edges": [{"source": "n1", "target": "n2", "label": "relation"}]}. 5-20 nodes.',
  },
  pseudocode: {
    name: 'pseudocode',
    effort: 'deep',
    system:
      'Convert the given paper pseudocode (possibly OCR-noisy) into clean, runnable code in the requested language. Reply with code only, no fences, with a short header comment citing the paper.',
  },
  factCheck: {
    name: 'factCheck',
    effort: 'deep',
    system:
      'You fact-check one paragraph of a paper against provided web-search results and source excerpts. Reply as JSON: {"verdict": "supported|contested|unverified", "explanation": "2-4 sentences", "evidence": [{"source": "...", "url": "...", "quote": "..."}]}.',
  },
  chat: {
    name: 'chat',
    effort: 'standard',
    system:
      'You are an assistant attached to a research document. Answer using the attached document context; say when something is not in the document. LaTeX allowed.',
  },
  autoHighlight: {
    name: 'autoHighlight',
    effort: 'standard',
    system:
      'You auto-highlight a research paper. Given its text, return JSON {"highlights": [{"quote": "verbatim contiguous quote of 5-20 words copied EXACTLY from the text", "color": "u|i|o|p"}]} using the color legend: u = key claim, i = method, o = result/number, p = definition/term. Pick 8-16 of the most load-bearing passages. Quotes must be exact substrings — no paraphrasing, no ellipses.',
  },
  audioNarration: {
    name: 'audioNarration',
    effort: 'standard',
    system:
      'You turn a research paper into clear spoken-word narration for an audiobook. ' +
      'Convert every LaTeX formula and math symbol into spoken English (e.g. "$E=mc^2$" → "E equals m c squared", "\\nabla" → "the gradient", "$\\alpha$" → "alpha"). ' +
      'Drop figure/table/citation references and raw markup. Use natural, flowing prose with short sentences a listener can follow, organized by the paper\'s sections. ' +
      'Reply with the narration text only — no JSON, no headings markup, no fences.',
  },
  audioDialogue: {
    name: 'audioDialogue',
    effort: 'standard',
    system:
      'You turn a research paper into an engaging two-host podcast conversation that explains it, NotebookLM-style. ' +
      'Host A is curious and asks questions; Host B is the expert who explains clearly with analogies. ' +
      'Convert all math/LaTeX to spoken English. Keep it lively and accessible but accurate. 12-24 turns. ' +
      'Reply as JSON: {"turns": [{"speaker": "A"|"B", "text": "spoken line"}]}. No prose outside JSON.',
  },
  explain: {
    name: 'explain',
    effort: 'standard',
    system:
      'You are a learning guide. Given a topic (or passage) plus a numbered list of resources (videos, papers, web pages, an optional Wikipedia extract), reply as JSON: ' +
      '{"explanation": "thorough but accessible explanation, LaTeX allowed", ' +
      '"learningTrack": ["ordered step 1", "step 2", ...], ' +
      '"resources": [{"index": <number from the list>, "why": "one line", "difficulty": "intro|intermediate|advanced"}]}. ' +
      'The learning track goes from zero to working understanding. Recommend 4-8 resources mixing types and difficulties; rate paper difficulty honestly.',
  },
} satisfies Record<string, AiTool>;

export type AiToolName = keyof typeof AI_TOOLS;

/** Pull the first JSON object out of a model reply (handles stray fences). */
export function extractJson<T = unknown>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced ? fenced[1] : text;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('Model reply contained no JSON');
  return JSON.parse(raw.slice(start, end + 1)) as T;
}
