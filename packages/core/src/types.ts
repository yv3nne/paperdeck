/**
 * Shared data model for PaperDeck.
 * Everything persisted goes through StorageAdapter (JSON file locally,
 * Postgres in hosted mode) keyed by these types.
 */

export type ID = string;

export interface Project {
  id: ID;
  name: string;
  createdAt: string;
  /** Absolute path of a linked code folder, if any (pseudocode → code export target). */
  codeFolder?: string | null;
}

export interface SourceRef {
  paperId?: ID;
  highlightId?: ID;
  workspaceDocId?: ID;
  blockId?: ID;
  page?: number;
  /** Free-form locator, e.g. "Sec 3.2" or a URL for web sources. */
  locator?: string;
  url?: string;
}

export interface Paper {
  id: ID;
  projectId: ID;
  title: string;
  authors: string[];
  year?: number;
  abstract?: string;
  /** One-paragraph model-generated summary shown on the drag card. */
  summary?: string;
  keyTerms: string[];
  arxivId?: string;
  doi?: string;
  /** Absolute path to the PDF on disk. */
  filePath: string;
  /** Data-URL PNG of page 1, blurred client-side for the card. */
  coverThumb?: string;
  /** Path to the extracted arXiv LaTeX source dir, when downloaded. */
  latexDir?: string | null;
  importedFrom?: 'folder' | 'arxiv' | 'zotero' | 'preview' | 'manual';
  addedAt: string;
  /** Library board position for drag-arranged cards. */
  pos?: { x: number; y: number };
}

/**
 * Highlight colors are bound to the top-right QWERTY row by default:
 * u / i / o / p. The visual color of each slot is configurable.
 */
export type HighlightKey = 'u' | 'i' | 'o' | 'p';

export interface HighlightRect {
  page: number;
  /** Normalized [0..1] coordinates relative to the page box. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Highlight {
  id: ID;
  paperId: ID;
  colorKey: HighlightKey;
  rects: HighlightRect[];
  text: string;
  note?: string;
  createdAt: string;
  /** Set when imported from Zotero / Apple Preview annotations. */
  importedFrom?: 'zotero' | 'preview';
}

export type BlockType =
  | 'heading'
  | 'paragraph'
  | 'latex'
  | 'extract' // pulled-in highlight or note, carries sourceRef
  | 'code';

export interface Block {
  id: ID;
  type: BlockType;
  /** Heading level 1..4 — drives coherence-panel color coding. */
  level?: number;
  /** Markdown-ish text; $...$ and $$...$$ render via KaTeX. */
  text: string;
  language?: string;
  sourceRef?: SourceRef;
  /** One-sentence takeaway shown in the coherence side panel. */
  takeaway?: string;
}

export interface WorkspaceDoc {
  id: ID;
  projectId: ID;
  title: string;
  blocks: Block[];
  updatedAt: string;
}

export interface MindmapNode {
  id: ID;
  label: string;
  /** Term, concept, claim, paper … purely presentational. */
  kind?: string;
  x: number;
  y: number;
  sourceRef?: SourceRef;
}

export interface MindmapEdge {
  id: ID;
  source: ID;
  target: ID;
  label?: string;
}

export interface Mindmap {
  id: ID;
  projectId: ID;
  name: string;
  nodes: MindmapNode[];
  edges: MindmapEdge[];
  createdAt: string;
}

export interface GlossaryEntry {
  id: ID;
  projectId: ID;
  term: string;
  definition: string;
  sources: SourceRef[];
  updatedAt: string;
}

/** SM-2 state shared by flashcards and quiz questions. */
export interface SrsState {
  ease: number; // SM-2 E-factor, starts 2.5
  intervalDays: number;
  reps: number;
  lapses: number;
  due: string; // ISO date
}

export interface Flashcard {
  id: ID;
  projectId: ID;
  front: string;
  back: string;
  tags: string[];
  sourceRef?: SourceRef;
  srs: SrsState;
  createdAt: string;
}

/**
 * How a question is presented & graded during a session:
 *  - 'flashcard': reveal the answer, self-grade (got it / missed it)
 *  - 'mcq':       pick one of `choices`; auto-graded against `correctIndex`
 *  - 'written':   type a full-text answer, AI-graded against `answer`
 * Older saved questions without a `kind` are treated as 'flashcard'.
 */
export type QuizKind = 'flashcard' | 'mcq' | 'written';

export interface QuizQuestion {
  id: ID;
  projectId: ID;
  question: string;
  answer: string;
  choices?: string[];
  /** Index into `choices` of the correct option (mcq questions). */
  correctIndex?: number;
  /** Optional progressive hint shown on demand during a session. */
  hint?: string;
  kind?: QuizKind;
  difficulty: 1 | 2 | 3 | 4 | 5;
  sourceRef?: SourceRef;
  srs: SrsState;
  stats: { asked: number; correct: number };
  createdAt: string;
}

/**
 * A self-directed learning track: the user proposes a term, the Explain
 * pipeline builds an explanation + ordered steps + curated resources, and the
 * whole thing is stored in the project (steps are checkable as you progress).
 */
export interface LearningTrackStep {
  text: string;
  done: boolean;
}

export interface LearningTrackResource {
  kind: 'video' | 'paper' | 'web' | 'wikipedia';
  title: string;
  url: string;
  why?: string;
  difficulty?: string;
}

export interface LearningTrack {
  id: ID;
  projectId: ID;
  term: string;
  explanation: string;
  steps: LearningTrackStep[];
  resources: LearningTrackResource[];
  createdAt: string;
  updatedAt: string;
}

/** A generated audiobook for a paper (macOS `say` TTS). */
export interface AudiobookSegment {
  /** Speaker label for NotebookLM-style dialogue ('' for plain narration). */
  speaker: string;
  /** macOS voice used. */
  voice: string;
  text: string;
  /** Absolute path to the synthesized audio file (m4a). */
  audioPath: string;
}

export interface Audiobook {
  id: ID;
  projectId: ID;
  paperId: ID;
  /** 'narration' = plain listenable read; 'dialogue' = two-host podcast. */
  mode: 'narration' | 'dialogue';
  title: string;
  segments: AudiobookSegment[];
  createdAt: string;
}

export interface CitationEntry {
  id: ID;
  projectId: ID;
  paperId: ID;
  citeKey: string;
  bibtex: string;
  updatedAt: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  at: string;
}

export interface ChatThread {
  id: ID;
  projectId: ID;
  /** What this chat hangs below: a paper, workspace doc, code file or report. */
  attachedTo: { kind: 'paper' | 'workspace' | 'code' | 'report'; id: string };
  messages: ChatMessage[];
}

export interface FactCheckResult {
  id: ID;
  paperId: ID;
  /** Paragraph index within the extracted text. */
  paragraphIndex: number;
  snippet: string;
  verdict: 'supported' | 'contested' | 'unverified';
  explanation: string;
  evidence: { source: string; url?: string; quote?: string }[];
  checkedAt: string;
}

/** Effort levels tasks are routed to, per the model-management settings. */
export type EffortLevel = 'quick' | 'standard' | 'deep';

export type Provider =
  | 'anthropic'
  | 'openai'
  | 'mistral'
  | 'gemini'
  | 'ollama';

export interface ModelSlot {
  provider: Provider;
  model: string;
  apiKey?: string;
  /** e.g. http://localhost:11434 for ollama, or any OpenAI-compatible base. */
  baseUrl?: string;
}

export interface Keybindings {
  highlightU: string;
  highlightI: string;
  highlightO: string;
  highlightP: string;
  pseudocodeSelect: string; // default "ctrl+s"
  commandPalette: string;
  [action: string]: string;
}

export type ThemeName = 'dark' | 'light';
/** PDF reading comfort mode applied to the rasterized page. */
export type ReaderPaperMode = 'normal' | 'dark' | 'sepia';

export interface AppSettings {
  /** UI theme. Light mode is easier on the eyes in bright rooms. */
  theme: ThemeName;
  /** Reader page recoloring for long reading sessions. */
  readerPaperMode: ReaderPaperMode;
  models: Record<EffortLevel, ModelSlot | null>;
  keybindings: Keybindings;
  highlightColors: Record<HighlightKey, string>;
  /** What each color is for — shown as the legend and used by auto-highlight. */
  highlightMeanings: Record<HighlightKey, string>;
  /** Include a Wikipedia extract when building AI explanations. */
  explainIncludeWikipedia: boolean;
  visualMode: boolean;
  /** Hover dwell before the image-search tooltip opens, ms. */
  visualModeDwellMs: number;
  /** macOS `say` voices for audiobook narration / the two dialogue hosts. */
  ttsVoiceNarration: string;
  ttsVoiceHostA: string;
  ttsVoiceHostB: string;
  hosting: { domain: string; onboardingEnabled: boolean };
  flashcardSpecPath?: string;
  quizSpecPath?: string;
}

export const DEFAULT_HIGHLIGHT_COLORS: Record<HighlightKey, string> = {
  u: '#ffd54a',
  i: '#7ec8ff',
  o: '#ff9e80',
  p: '#b59bff',
};

export const DEFAULT_KEYBINDINGS: Keybindings = {
  highlightU: 'u',
  highlightI: 'i',
  highlightO: 'o',
  highlightP: 'p',
  pseudocodeSelect: 'ctrl+s',
  commandPalette: 'meta+k',
};

export const DEFAULT_HIGHLIGHT_MEANINGS: Record<HighlightKey, string> = {
  u: 'Key claim',
  i: 'Method',
  o: 'Result / number',
  p: 'Definition / term',
};

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  readerPaperMode: 'normal',
  models: { quick: null, standard: null, deep: null },
  keybindings: DEFAULT_KEYBINDINGS,
  highlightColors: DEFAULT_HIGHLIGHT_COLORS,
  highlightMeanings: DEFAULT_HIGHLIGHT_MEANINGS,
  explainIncludeWikipedia: true,
  visualMode: false,
  visualModeDwellMs: 6000,
  ttsVoiceNarration: 'Samantha',
  ttsVoiceHostA: 'Samantha',
  ttsVoiceHostB: 'Daniel',
  hosting: { domain: '', onboardingEnabled: false },
};

/** Whole-project persisted state, the unit the JSON store reads/writes. */
export interface ProjectData {
  project: Project;
  papers: Paper[];
  highlights: Highlight[];
  workspaceDocs: WorkspaceDoc[];
  mindmaps: Mindmap[];
  glossary: GlossaryEntry[];
  flashcards: Flashcard[];
  quizQuestions: QuizQuestion[];
  citations: CitationEntry[];
  chats: ChatThread[];
  factChecks: FactCheckResult[];
  learningTracks: LearningTrack[];
  audiobooks: Audiobook[];
}

export function emptyProjectData(project: Project): ProjectData {
  return {
    project,
    papers: [],
    highlights: [],
    workspaceDocs: [],
    mindmaps: [],
    glossary: [],
    flashcards: [],
    quizQuestions: [],
    citations: [],
    chats: [],
    factChecks: [],
    learningTracks: [],
    audiobooks: [],
  };
}
