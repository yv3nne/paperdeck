import { app, safeStorage } from 'electron';
import { promises as fs } from 'fs';
import path from 'path';
import {
  AppSettings,
  DEFAULT_SETTINGS,
  EffortLevel,
  Project,
  ProjectData,
  emptyProjectData,
} from '@paperdeck/core';

/**
 * Local persistence: one JSON file per project plus settings.json, all under
 * userData. Atomic writes (tmp + rename). The same ProjectData blob is what
 * the hosted server stores per user, so sync is a straight PUT.
 */

function dataDir(): string {
  return path.join(app.getPath('userData'), 'projects');
}

export function paperdeckHome(): string {
  return process.env.PAPERDECK_HOME ?? path.join(app.getPath('home'), 'PaperDeck');
}

export function inboxDir(): string {
  return process.env.PAPERDECK_INBOX ?? path.join(paperdeckHome(), 'inbox');
}

export function papersDir(): string {
  return path.join(paperdeckHome(), 'papers');
}

export function specsDir(): string {
  return path.join(app.getPath('userData'), 'specs');
}

async function ensureDirs(): Promise<void> {
  for (const d of [dataDir(), inboxDir(), papersDir(), specsDir()]) {
    await fs.mkdir(d, { recursive: true });
  }
}

async function writeAtomic(file: string, content: string): Promise<void> {
  const tmp = file + '.tmp';
  await fs.writeFile(tmp, content, 'utf8');
  await fs.rename(tmp, file);
}

export async function initStore(): Promise<void> {
  await ensureDirs();
  await ensureDefaultSpecs();
}

/* ------------------------------------------------------------------ */
/* Secret-at-rest encryption for API keys.                             */
/*                                                                      */
/* Provider API keys never touch disk in plaintext. We encrypt them    */
/* with Electron safeStorage (macOS Keychain-backed) before writing    */
/* settings.json, and decrypt on load so the in-memory copy the app    */
/* uses for requests is usable. Values carry a version prefix so we can */
/* tell encrypted from legacy-plaintext and migrate transparently.     */
/* ------------------------------------------------------------------ */

const ENC_PREFIX = 'enc:v1:';
const EFFORTS: EffortLevel[] = ['quick', 'standard', 'deep'];

function encryptSecret(plain: string | undefined): string | undefined {
  if (!plain || plain.startsWith(ENC_PREFIX)) return plain;
  if (!safeStorage.isEncryptionAvailable()) return plain; // no keychain — leave as-is
  return ENC_PREFIX + safeStorage.encryptString(plain).toString('base64');
}

function decryptSecret(stored: string | undefined): string | undefined {
  if (!stored || !stored.startsWith(ENC_PREFIX)) return stored;
  try {
    return safeStorage.decryptString(Buffer.from(stored.slice(ENC_PREFIX.length), 'base64'));
  } catch {
    return ''; // unreadable on this machine (e.g. copied profile) — drop it
  }
}

/** Return a copy of settings with each model API key transformed. */
function mapKeys(s: AppSettings, fn: (k: string | undefined) => string | undefined): AppSettings {
  const models = { ...s.models };
  for (const level of EFFORTS) {
    const slot = models[level];
    if (slot) models[level] = { ...slot, apiKey: fn(slot.apiKey) };
  }
  return { ...s, models };
}

export async function loadSettings(): Promise<AppSettings> {
  try {
    const raw = await fs.readFile(path.join(app.getPath('userData'), 'settings.json'), 'utf8');
    const loaded = JSON.parse(raw) as Partial<AppSettings>;
    const merged: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...loaded,
      keybindings: { ...DEFAULT_SETTINGS.keybindings, ...loaded.keybindings },
      highlightColors: { ...DEFAULT_SETTINGS.highlightColors, ...loaded.highlightColors },
      highlightMeanings: { ...DEFAULT_SETTINGS.highlightMeanings, ...loaded.highlightMeanings },
      models: { ...DEFAULT_SETTINGS.models, ...loaded.models },
      hosting: { ...DEFAULT_SETTINGS.hosting, ...loaded.hosting },
    };
    return mapKeys(merged, decryptSecret);
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export async function saveSettings(s: AppSettings): Promise<void> {
  // Encrypt API keys before they hit disk.
  const onDisk = mapKeys(s, encryptSecret);
  await writeAtomic(
    path.join(app.getPath('userData'), 'settings.json'),
    JSON.stringify(onDisk, null, 2),
  );
}

export async function listProjects(): Promise<Project[]> {
  const files = await fs.readdir(dataDir()).catch(() => [] as string[]);
  const projects: Project[] = [];
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    try {
      const raw = await fs.readFile(path.join(dataDir(), f), 'utf8');
      projects.push((JSON.parse(raw) as ProjectData).project);
    } catch {
      /* skip corrupt file */
    }
  }
  return projects.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function loadProject(id: string): Promise<ProjectData | null> {
  try {
    const raw = await fs.readFile(path.join(dataDir(), `${id}.json`), 'utf8');
    const data = JSON.parse(raw) as ProjectData;
    // Backfill collections added in newer versions so older project files load.
    const empty = emptyProjectData(data.project);
    return { ...empty, ...data };
  } catch {
    return null;
  }
}

export async function saveProject(data: ProjectData): Promise<void> {
  await writeAtomic(path.join(dataDir(), `${data.project.id}.json`), JSON.stringify(data));
}

export async function createProject(name: string): Promise<ProjectData> {
  const project: Project = {
    id: `prj_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    name,
    createdAt: new Date().toISOString(),
    codeFolder: null,
  };
  const data = emptyProjectData(project);
  await saveProject(data);
  return data;
}

export async function deleteProject(id: string): Promise<void> {
  await fs.rm(path.join(dataDir(), `${id}.json`), { force: true });
}

/* ------------------------------------------------------------------ */
/* Spec files: editable instruction files driving flashcard/quiz gen.  */
/* ------------------------------------------------------------------ */

const DEFAULT_FLASHCARD_SPEC = `# Flashcard generation spec
# Edit freely — this whole file is given to the model verbatim.

target: anki            # anki | remnote
style: qa               # qa | cloze | mixed
max_cards_per_request: 12

rules:
- One atomic fact per card, no "list three things" cards.
- Front is a question or cue, never a copied sentence.
- Back is the minimal complete answer; formulas in LaTeX ($...$).
- Tag every card with the source paper's citeKey when known.

# Export formats
# anki:    TSV "front<TAB>back<TAB>tags" — File > Import in Anki.
# remnote: "front >> back" lines, one per card.
`;

const DEFAULT_QUIZ_SPEC = `# Quiz generation spec
# Edit freely — this whole file is given to the model verbatim.

default_count: 8
mix:
  recall: 0.4        # direct factual questions
  application: 0.4   # apply the concept to a new mini-scenario
  multiple_choice: 0.2

rules:
- Difficulty 1-5 must be honest: 5 means synthesis across sections.
- Multiple choice gets exactly 4 choices, one correct, plausible distractors.
- Prefer questions whose answers appear in highlighted or cited material.
- Answers must be self-contained (gradable without the paper open).
`;

async function ensureDefaultSpecs(): Promise<void> {
  const flash = path.join(specsDir(), 'flashcards.md');
  const quiz = path.join(specsDir(), 'quiz.md');
  try {
    await fs.access(flash);
  } catch {
    await fs.writeFile(flash, DEFAULT_FLASHCARD_SPEC, 'utf8');
  }
  try {
    await fs.access(quiz);
  } catch {
    await fs.writeFile(quiz, DEFAULT_QUIZ_SPEC, 'utf8');
  }
}

export async function readSpec(kind: 'flashcards' | 'quiz'): Promise<string> {
  return fs.readFile(path.join(specsDir(), `${kind}.md`), 'utf8');
}

export async function writeSpec(kind: 'flashcards' | 'quiz', content: string): Promise<void> {
  await writeAtomic(path.join(specsDir(), `${kind}.md`), content);
}
