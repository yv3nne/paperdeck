"use strict";
const electron = require("electron");
const path = require("path");
const fs = require("fs");
const url = require("url");
const child_process = require("child_process");
const util = require("util");
const promises = require("stream/promises");
const stream = require("stream");
const DEFAULT_HIGHLIGHT_COLORS = {
  u: "#ffd54a",
  i: "#7ec8ff",
  o: "#ff9e80",
  p: "#b59bff"
};
const DEFAULT_KEYBINDINGS = {
  highlightU: "u",
  highlightI: "i",
  highlightO: "o",
  highlightP: "p",
  pseudocodeSelect: "ctrl+s",
  commandPalette: "meta+k"
};
const DEFAULT_HIGHLIGHT_MEANINGS = {
  u: "Key claim",
  i: "Method",
  o: "Result / number",
  p: "Definition / term"
};
const DEFAULT_SETTINGS = {
  models: { quick: null, standard: null, deep: null },
  keybindings: DEFAULT_KEYBINDINGS,
  highlightColors: DEFAULT_HIGHLIGHT_COLORS,
  highlightMeanings: DEFAULT_HIGHLIGHT_MEANINGS,
  explainIncludeWikipedia: true,
  visualMode: false,
  visualModeDwellMs: 6e3,
  ttsVoiceNarration: "Samantha",
  ttsVoiceHostA: "Samantha",
  ttsVoiceHostB: "Daniel",
  hosting: { domain: "", onboardingEnabled: false }
};
function emptyProjectData(project) {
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
    audiobooks: []
  };
}
class LlmError extends Error {
  constructor(msg, status) {
    super(msg);
    this.status = status;
  }
}
async function complete(slot, req) {
  const max = req.maxTokens ?? 2048;
  switch (slot.provider) {
    case "anthropic": {
      const res = await fetch((slot.baseUrl ?? "https://api.anthropic.com") + "/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": slot.apiKey ?? "",
          "anthropic-version": "2023-06-01"
        },
        body: JSON.stringify({
          model: slot.model,
          max_tokens: max,
          system: req.system,
          messages: [{ role: "user", content: req.prompt }]
        })
      });
      if (!res.ok) throw new LlmError(await res.text(), res.status);
      const data = await res.json();
      return data.content?.map((b) => b.text ?? "").join("") ?? "";
    }
    case "openai":
    case "mistral":
    case "ollama": {
      const base = slot.baseUrl ?? (slot.provider === "openai" ? "https://api.openai.com/v1" : slot.provider === "mistral" ? "https://api.mistral.ai/v1" : "http://localhost:11434/v1");
      const res = await fetch(base + "/chat/completions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...slot.apiKey ? { authorization: `Bearer ${slot.apiKey}` } : {}
        },
        body: JSON.stringify({
          model: slot.model,
          max_tokens: max,
          ...req.json ? { response_format: { type: "json_object" } } : {},
          messages: [
            ...req.system ? [{ role: "system", content: req.system }] : [],
            { role: "user", content: req.prompt }
          ]
        })
      });
      if (!res.ok) throw new LlmError(await res.text(), res.status);
      const data = await res.json();
      return data.choices?.[0]?.message?.content ?? "";
    }
    case "gemini": {
      const base = slot.baseUrl ?? "https://generativelanguage.googleapis.com";
      const res = await fetch(
        `${base}/v1beta/models/${slot.model}:generateContent?key=${slot.apiKey}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {},
            contents: [{ role: "user", parts: [{ text: req.prompt }] }],
            generationConfig: { maxOutputTokens: max }
          })
        }
      );
      if (!res.ok) throw new LlmError(await res.text(), res.status);
      const data = await res.json();
      return data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    }
  }
}
function pickSlot(models, level) {
  const order = level === "deep" ? ["deep", "standard", "quick"] : level === "standard" ? ["standard", "deep", "quick"] : ["quick", "standard", "deep"];
  for (const l of order) {
    const s = models[l];
    if (s) return s;
  }
  throw new LlmError(
    "No model configured. Add one under Settings → Models for at least one effort level."
  );
}
function parseArxivId(input) {
  const s = input.trim();
  const m = s.match(/arxiv\.org\/(?:abs|pdf|src)\/([0-9]{4}\.[0-9]{4,5})(v[0-9]+)?/i) ?? s.match(/^(?:arxiv:)?([0-9]{4}\.[0-9]{4,5})(v[0-9]+)?$/i) ?? s.match(/arxiv\.org\/(?:abs|pdf)\/([a-z-]+\/[0-9]{7})(v[0-9]+)?/i);
  if (!m) return null;
  return m[1] + (m[2] ?? "");
}
function tag(xml, name) {
  const out = [];
  const re = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "g");
  let m;
  while (m = re.exec(xml)) out.push(m[1].trim());
  return out;
}
function unescapeXml(s) {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}
async function fetchArxivMeta(idOrUrl) {
  const id = parseArxivId(idOrUrl);
  if (!id) throw new Error(`Not an arXiv id or link: ${idOrUrl}`);
  const res = await fetch(`https://export.arxiv.org/api/query?id_list=${id}&max_results=1`);
  if (!res.ok) throw new Error(`arXiv API error ${res.status}`);
  const xml = await res.text();
  const entry = tag(xml, "entry")[0];
  if (!entry || !tag(entry, "id").length) throw new Error(`arXiv entry not found for ${id}`);
  const title = unescapeXml(tag(entry, "title")[0] ?? id);
  const abstract = unescapeXml(tag(entry, "summary")[0] ?? "");
  const authors = tag(entry, "author").map((a) => unescapeXml(tag(a, "name")[0] ?? ""));
  const published = tag(entry, "published")[0];
  const doi = tag(entry, "arxiv:doi")[0];
  return {
    arxivId: id,
    title,
    authors,
    year: published ? new Date(published).getFullYear() : void 0,
    abstract,
    doi: doi ? unescapeXml(doi) : void 0,
    pdfUrl: `https://arxiv.org/pdf/${id}`,
    sourceUrl: `https://arxiv.org/src/${id}`
  };
}
async function searchArxiv(query, max = 10) {
  const res = await fetch(
    `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&max_results=${max}`
  );
  if (!res.ok) throw new Error(`arXiv API error ${res.status}`);
  const xml = await res.text();
  return tag(xml, "entry").map((entry) => {
    const idUrl = tag(entry, "id")[0] ?? "";
    const id = parseArxivId(idUrl) ?? "";
    const published = tag(entry, "published")[0];
    return {
      arxivId: id,
      title: unescapeXml(tag(entry, "title")[0] ?? ""),
      authors: tag(entry, "author").map((a) => unescapeXml(tag(a, "name")[0] ?? "")),
      year: published ? new Date(published).getFullYear() : void 0,
      abstract: unescapeXml(tag(entry, "summary")[0] ?? ""),
      pdfUrl: `https://arxiv.org/pdf/${id}`,
      sourceUrl: `https://arxiv.org/src/${id}`
    };
  }).filter((e) => e.arxivId);
}
const AI_TOOLS = {
  summarizePaper: {
    name: "summarizePaper",
    effort: "standard",
    system: 'You summarize research papers for a library card. Reply as JSON: {"summary": "<= 3 sentences", "keyTerms": ["4-8 short terms"]}. No prose outside JSON.'
  },
  shorten: {
    name: "shorten",
    effort: "quick",
    system: "Condense the given passage to roughly half its length. Keep LaTeX intact, keep citations like \\cite{...} or [12] intact, keep meaning. Reply with the condensed text only."
  },
  clarify: {
    name: "clarify",
    effort: "standard",
    system: "Clarify the given passage. Define technical terms inline using the provided source snippets first (they are ordered by priority: highlighted > cited > other). Reply with the clarified text only, LaTeX allowed."
  },
  coherence: {
    name: "coherence",
    effort: "standard",
    system: 'For each numbered section/paragraph given, produce exactly one takeaway sentence. Reply as JSON: {"takeaways": {"<blockId>": "sentence", ...}}.'
  },
  sourceLookupNotes: {
    name: "sourceLookupNotes",
    effort: "quick",
    system: `Given a claim and a list of candidate snippets from the user's notes/highlights, return JSON {"matches": [{"id": "<snippetId>", "reason": "..."}]} with the snippets that support the claim, best first. Empty list if none.`
  },
  glossary: {
    name: "glossary",
    effort: "standard",
    system: 'Extract glossary terms from the given text. Reply as JSON: {"entries": [{"term": "...", "definition": "1-2 sentences"}]}. Prefer terms a grad student would look up.'
  },
  flashcards: {
    name: "flashcards",
    effort: "standard",
    system: 'Create flashcards from the given text following the attached flashcard spec exactly. Reply as JSON: {"cards": [{"front": "...", "back": "...", "tags": ["..."]}]}.'
  },
  quiz: {
    name: "quiz",
    effort: "standard",
    system: 'Create quiz questions from the given material following the attached quiz spec exactly. Reply as JSON: {"questions": [{"question": "...", "answer": "...", "choices": ["..."] (optional), "difficulty": 1-5}]}.'
  },
  quizAdjust: {
    name: "quizAdjust",
    effort: "quick",
    system: 'Rewrite the given quiz questions per the instruction (harder | easier | longer | shorter). Keep JSON shape {"questions": [...]} identical.'
  },
  mindmap: {
    name: "mindmap",
    effort: "standard",
    system: 'Extract a concept graph from the given text. Reply as JSON: {"nodes": [{"id": "n1", "label": "...", "kind": "term|claim|method|paper"}], "edges": [{"source": "n1", "target": "n2", "label": "relation"}]}. 5-20 nodes.'
  },
  pseudocode: {
    name: "pseudocode",
    effort: "deep",
    system: "Convert the given paper pseudocode (possibly OCR-noisy) into clean, runnable code in the requested language. Reply with code only, no fences, with a short header comment citing the paper."
  },
  factCheck: {
    name: "factCheck",
    effort: "deep",
    system: 'You fact-check one paragraph of a paper against provided web-search results and source excerpts. Reply as JSON: {"verdict": "supported|contested|unverified", "explanation": "2-4 sentences", "evidence": [{"source": "...", "url": "...", "quote": "..."}]}.'
  },
  chat: {
    name: "chat",
    effort: "standard",
    system: "You are an assistant attached to a research document. Answer using the attached document context; say when something is not in the document. LaTeX allowed."
  },
  autoHighlight: {
    name: "autoHighlight",
    effort: "standard",
    system: 'You auto-highlight a research paper. Given its text, return JSON {"highlights": [{"quote": "verbatim contiguous quote of 5-20 words copied EXACTLY from the text", "color": "u|i|o|p"}]} using the color legend: u = key claim, i = method, o = result/number, p = definition/term. Pick 8-16 of the most load-bearing passages. Quotes must be exact substrings — no paraphrasing, no ellipses.'
  },
  audioNarration: {
    name: "audioNarration",
    effort: "standard",
    system: `You turn a research paper into clear spoken-word narration for an audiobook. Convert every LaTeX formula and math symbol into spoken English (e.g. "$E=mc^2$" → "E equals m c squared", "\\nabla" → "the gradient", "$\\alpha$" → "alpha"). Drop figure/table/citation references and raw markup. Use natural, flowing prose with short sentences a listener can follow, organized by the paper's sections. Reply with the narration text only — no JSON, no headings markup, no fences.`
  },
  audioDialogue: {
    name: "audioDialogue",
    effort: "standard",
    system: 'You turn a research paper into an engaging two-host podcast conversation that explains it, NotebookLM-style. Host A is curious and asks questions; Host B is the expert who explains clearly with analogies. Convert all math/LaTeX to spoken English. Keep it lively and accessible but accurate. 12-24 turns. Reply as JSON: {"turns": [{"speaker": "A"|"B", "text": "spoken line"}]}. No prose outside JSON.'
  },
  explain: {
    name: "explain",
    effort: "standard",
    system: 'You are a learning guide. Given a topic (or passage) plus a numbered list of resources (videos, papers, web pages, an optional Wikipedia extract), reply as JSON: {"explanation": "thorough but accessible explanation, LaTeX allowed", "learningTrack": ["ordered step 1", "step 2", ...], "resources": [{"index": <number from the list>, "why": "one line", "difficulty": "intro|intermediate|advanced"}]}. The learning track goes from zero to working understanding. Recommend 4-8 resources mixing types and difficulties; rate paper difficulty honestly.'
  }
};
function dataDir() {
  return path.join(electron.app.getPath("userData"), "projects");
}
function paperdeckHome() {
  return process.env.PAPERDECK_HOME ?? path.join(electron.app.getPath("home"), "PaperDeck");
}
function inboxDir() {
  return process.env.PAPERDECK_INBOX ?? path.join(paperdeckHome(), "inbox");
}
function papersDir() {
  return path.join(paperdeckHome(), "papers");
}
function specsDir() {
  return path.join(electron.app.getPath("userData"), "specs");
}
async function ensureDirs() {
  for (const d of [dataDir(), inboxDir(), papersDir(), specsDir()]) {
    await fs.promises.mkdir(d, { recursive: true });
  }
}
async function writeAtomic(file, content) {
  const tmp = file + ".tmp";
  await fs.promises.writeFile(tmp, content, "utf8");
  await fs.promises.rename(tmp, file);
}
async function initStore() {
  await ensureDirs();
  await ensureDefaultSpecs();
}
async function loadSettings() {
  try {
    const raw = await fs.promises.readFile(path.join(electron.app.getPath("userData"), "settings.json"), "utf8");
    const loaded = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...loaded,
      keybindings: { ...DEFAULT_SETTINGS.keybindings, ...loaded.keybindings },
      highlightColors: { ...DEFAULT_SETTINGS.highlightColors, ...loaded.highlightColors },
      highlightMeanings: { ...DEFAULT_SETTINGS.highlightMeanings, ...loaded.highlightMeanings },
      models: { ...DEFAULT_SETTINGS.models, ...loaded.models },
      hosting: { ...DEFAULT_SETTINGS.hosting, ...loaded.hosting }
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}
async function saveSettings(s) {
  await writeAtomic(path.join(electron.app.getPath("userData"), "settings.json"), JSON.stringify(s, null, 2));
}
async function listProjects() {
  const files = await fs.promises.readdir(dataDir()).catch(() => []);
  const projects = [];
  for (const f of files) {
    if (!f.endsWith(".json")) continue;
    try {
      const raw = await fs.promises.readFile(path.join(dataDir(), f), "utf8");
      projects.push(JSON.parse(raw).project);
    } catch {
    }
  }
  return projects.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
async function loadProject(id) {
  try {
    const raw = await fs.promises.readFile(path.join(dataDir(), `${id}.json`), "utf8");
    const data = JSON.parse(raw);
    const empty = emptyProjectData(data.project);
    return { ...empty, ...data };
  } catch {
    return null;
  }
}
async function saveProject(data) {
  await writeAtomic(path.join(dataDir(), `${data.project.id}.json`), JSON.stringify(data));
}
async function createProject(name) {
  const project = {
    id: `prj_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    name,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    codeFolder: null
  };
  const data = emptyProjectData(project);
  await saveProject(data);
  return data;
}
async function deleteProject(id) {
  await fs.promises.rm(path.join(dataDir(), `${id}.json`), { force: true });
}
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
async function ensureDefaultSpecs() {
  const flash = path.join(specsDir(), "flashcards.md");
  const quiz = path.join(specsDir(), "quiz.md");
  try {
    await fs.promises.access(flash);
  } catch {
    await fs.promises.writeFile(flash, DEFAULT_FLASHCARD_SPEC, "utf8");
  }
  try {
    await fs.promises.access(quiz);
  } catch {
    await fs.promises.writeFile(quiz, DEFAULT_QUIZ_SPEC, "utf8");
  }
}
async function readSpec(kind) {
  return fs.promises.readFile(path.join(specsDir(), `${kind}.md`), "utf8");
}
async function writeSpec(kind, content) {
  await writeAtomic(path.join(specsDir(), `${kind}.md`), content);
}
const execFileP = util.promisify(child_process.execFile);
function newId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}
async function download(url2, dest) {
  const res = await fetch(url2, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`Download failed ${res.status}: ${url2}`);
  await promises.pipeline(stream.Readable.fromWeb(res.body), fs.createWriteStream(dest));
}
async function extractLatexSource(archive, destDir) {
  await fs.promises.mkdir(destDir, { recursive: true });
  try {
    await execFileP("tar", ["-xzf", archive, "-C", destDir]);
    return true;
  } catch {
    try {
      const { stdout } = await execFileP("gunzip", ["-c", archive], {
        maxBuffer: 64 * 1024 * 1024
      });
      await fs.promises.writeFile(path.join(destDir, "main.tex"), stdout, "utf8");
      return true;
    } catch {
      return false;
    }
  }
}
async function addArxivPaper(projectId, idOrUrl) {
  const meta = await fetchArxivMeta(idOrUrl);
  const dir = path.join(papersDir(), meta.arxivId.replace("/", "_"));
  await fs.promises.mkdir(dir, { recursive: true });
  const pdfPath = path.join(dir, "paper.pdf");
  await download(meta.pdfUrl, pdfPath);
  let latexDir = null;
  try {
    const archive = path.join(dir, "source.tar.gz");
    await download(meta.sourceUrl, archive);
    const srcDir = path.join(dir, "source");
    if (await extractLatexSource(archive, srcDir)) latexDir = srcDir;
    await fs.promises.rm(archive, { force: true });
  } catch {
  }
  return {
    id: newId("pap"),
    projectId,
    title: meta.title,
    authors: meta.authors,
    year: meta.year,
    abstract: meta.abstract,
    keyTerms: [],
    arxivId: meta.arxivId,
    doi: meta.doi,
    filePath: pdfPath,
    latexDir,
    importedFrom: "arxiv",
    addedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
async function scanFolderForPdfs(folder) {
  const out = [];
  const walk = async (dir, depth) => {
    if (depth > 3) return;
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && !e.name.startsWith(".")) await walk(p, depth + 1);
      else if (e.isFile() && e.name.toLowerCase().endsWith(".pdf")) out.push(p);
    }
  };
  await walk(folder, 0);
  return out;
}
function paperFromPdfPath(projectId, filePath, importedFrom) {
  return {
    id: newId("pap"),
    projectId,
    title: path.basename(filePath, ".pdf").replace(/[_-]+/g, " "),
    authors: [],
    keyTerms: [],
    filePath,
    importedFrom,
    addedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
async function ingestInbox(projectId) {
  const entries = await fs.promises.readdir(inboxDir(), { withFileTypes: true }).catch(() => []);
  const papers = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const src = path.join(inboxDir(), e.name);
    const pdf = path.join(src, "paper.pdf");
    try {
      await fs.promises.access(pdf);
    } catch {
      continue;
    }
    let meta = {};
    try {
      meta = JSON.parse(await fs.promises.readFile(path.join(src, "meta.json"), "utf8"));
    } catch {
    }
    const dest = path.join(papersDir(), e.name);
    await fs.promises.rm(dest, { recursive: true, force: true });
    await fs.promises.rename(src, dest).catch(async () => {
      await fs.promises.cp(src, dest, { recursive: true });
      await fs.promises.rm(src, { recursive: true, force: true });
    });
    const srcDir = path.join(dest, "source");
    const hasLatex = await fs.promises.access(srcDir).then(() => true).catch(() => false);
    papers.push({
      id: newId("pap"),
      projectId,
      title: meta.title ?? e.name,
      authors: meta.authors ?? [],
      year: meta.year,
      abstract: meta.abstract,
      keyTerms: [],
      arxivId: meta.arxivId,
      doi: meta.doi,
      filePath: path.join(dest, "paper.pdf"),
      latexDir: hasLatex ? srcDir : null,
      importedFrom: meta.arxivId ? "arxiv" : "folder",
      addedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
  }
  return papers;
}
async function readLatexMain(latexDir) {
  const files = await fs.promises.readdir(latexDir).catch(() => []);
  const texs = files.filter((f) => f.endsWith(".tex"));
  if (!texs.length) return null;
  let best = texs[0];
  for (const t of texs) {
    const content = await fs.promises.readFile(path.join(latexDir, t), "utf8").catch(() => "");
    if (content.includes("\\documentclass")) {
      best = t;
      break;
    }
  }
  return fs.promises.readFile(path.join(latexDir, best), "utf8").catch(() => null);
}
const UA = {
  "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
};
const STOPWORDS = new Set(
  "the a an of to in on for with and or is are was were be been by from as at this that these those it its we our their his her they them he she you your i not no but if then than so such can could may might will would shall should into over under between about which who whom whose what when where how why all any each both more most other some only own same very just also there here our us using used use show shows shown paper propose proposed present results result method methods approach via towards toward new novel".split(/\s+/)
);
function keywordize(q, max = 5) {
  const words = q.toLowerCase().match(/[a-z][a-z0-9-]{2,}/g) ?? [];
  const seen = /* @__PURE__ */ new Set();
  const picked = [];
  for (const w of words) {
    if (STOPWORDS.has(w) || seen.has(w)) continue;
    seen.add(w);
    picked.push(w);
    if (picked.length >= max) break;
  }
  return picked.length ? picked.join(" ") : q.split(/\s+/).slice(0, max).join(" ");
}
async function webSearch(query, max = 6) {
  const q = keywordize(query, 6);
  const out = [];
  try {
    const res = await fetch(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
        q
      )}&srlimit=${Math.min(max, 5)}&format=json&origin=*`,
      { headers: UA }
    );
    if (res.ok) {
      const data = await res.json();
      for (const r of data.query?.search ?? []) {
        out.push({
          title: r.title,
          url: `https://en.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, "_"))}`,
          snippet: String(r.snippet ?? "").replace(/<[^>]+>/g, ""),
          provider: "wikipedia"
        });
      }
    }
  } catch {
  }
  try {
    const papers = await searchArxiv(q, Math.min(max, 5));
    for (const p of papers) {
      out.push({
        title: p.title,
        url: `https://arxiv.org/abs/${p.arxivId}`,
        snippet: p.abstract.slice(0, 240),
        provider: "arxiv"
      });
    }
  } catch {
  }
  try {
    out.push(...await duckduckgo(q, Math.min(max, 6)));
  } catch {
  }
  return out;
}
async function duckduckgo(q, max) {
  const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, {
    headers: UA
  });
  if (!res.ok) return [];
  const html = await res.text();
  const out = [];
  const re = /class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html)) && out.length < max) {
    let url2 = m[1];
    const uddg = url2.match(/uddg=([^&]+)/);
    if (uddg) url2 = decodeURIComponent(uddg[1]);
    if (url2.startsWith("//")) url2 = "https:" + url2;
    out.push({
      title: m[2].replace(/<[^>]+>/g, "").trim(),
      url: url2,
      snippet: m[3].replace(/<[^>]+>/g, "").trim().slice(0, 240),
      provider: "web"
    });
  }
  return out;
}
async function youtubeSearch(query, max = 6) {
  try {
    const q = keywordize(query, 6);
    const res = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
      { headers: UA }
    );
    if (!res.ok) return [];
    const html = await res.text();
    const re = /"videoRenderer":\{"videoId":"(.{11})",.*?"title":\{"runs":\[\{"text":"(.*?)"\}\]/g;
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    let m;
    while ((m = re.exec(html)) && out.length < max) {
      if (seen.has(m[1])) continue;
      seen.add(m[1]);
      out.push({
        videoId: m[1],
        title: JSON.parse(`"${m[2]}"`),
        url: `https://www.youtube.com/watch?v=${m[1]}`
      });
    }
    return out;
  } catch {
    return [];
  }
}
async function wikiSummary(title) {
  try {
    const res = await fetch(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
      { headers: UA }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data.extract ?? null;
  } catch {
    return null;
  }
}
async function imageSearch(query, max = 12) {
  try {
    const q = keywordize(query, 3);
    const res = await fetch(
      `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=${max}`,
      { headers: UA }
    );
    if (!res.ok) return [];
    const data = await res.json();
    return (data.results ?? []).map((r) => ({
      thumb: r.thumbnail ?? r.url,
      url: r.foreign_landing_url ?? r.url,
      title: r.title ?? ""
    }));
  } catch {
    return [];
  }
}
electron.protocol.registerSchemesAsPrivileged([
  {
    scheme: "paperfile",
    privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true }
  }
]);
const execFileAsync = util.promisify(child_process.execFile);
let win = null;
let settings;
function audiobookDir() {
  return path.join(electron.app.getPath("userData"), "audiobooks");
}
function createWindow() {
  win = new electron.BrowserWindow({
    width: 1480,
    height: 940,
    title: "PaperDeck",
    backgroundColor: "#14151a",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      sandbox: false
    }
  });
  win.on("closed", () => win = null);
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
}
function watchInbox() {
  try {
    fs.watch(inboxDir(), { persistent: false }, () => {
      win?.webContents.send("inbox:changed");
    });
  } catch {
  }
}
electron.app.whenReady().then(async () => {
  await initStore();
  settings = await loadSettings();
  electron.protocol.handle("paperfile", (req) => {
    const u = new URL(req.url);
    const filePath = decodeURIComponent(u.pathname);
    return electron.net.fetch(url.pathToFileURL(filePath).toString());
  });
  registerIpc();
  createWindow();
  watchInbox();
  electron.app.on("activate", () => {
    if (electron.BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
electron.app.on("window-all-closed", () => {
  if (process.platform !== "darwin") electron.app.quit();
});
function registerIpc() {
  electron.ipcMain.handle("settings:get", () => settings);
  electron.ipcMain.handle("settings:set", async (_e, s) => {
    settings = s;
    await saveSettings(s);
  });
  electron.ipcMain.handle("projects:list", () => listProjects());
  electron.ipcMain.handle("project:open", (_e, id) => loadProject(id));
  electron.ipcMain.handle("project:create", (_e, name) => createProject(name));
  electron.ipcMain.handle("project:save", (_e, data) => saveProject(data));
  electron.ipcMain.handle("project:delete", (_e, id) => deleteProject(id));
  electron.ipcMain.handle("dialog:pickFolder", async () => {
    const r = await electron.dialog.showOpenDialog({ properties: ["openDirectory"] });
    return r.canceled ? null : r.filePaths[0];
  });
  electron.ipcMain.handle("dialog:pickPdfs", async () => {
    const r = await electron.dialog.showOpenDialog({
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "PDF", extensions: ["pdf"] }]
    });
    return r.canceled ? [] : r.filePaths;
  });
  electron.ipcMain.handle("dialog:saveFile", async (_e, defaultName, content) => {
    const r = await electron.dialog.showSaveDialog({ defaultPath: defaultName });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, content, "utf8");
    return r.filePath;
  });
  electron.ipcMain.handle(
    "import:folder",
    async (_e, projectId, folder, from) => {
      const pdfs = await scanFolderForPdfs(folder);
      return pdfs.map((p) => paperFromPdfPath(projectId, p, from));
    }
  );
  electron.ipcMain.handle(
    "import:files",
    (_e, projectId, files) => files.map((f) => paperFromPdfPath(projectId, f, "preview"))
  );
  electron.ipcMain.handle(
    "arxiv:add",
    (_e, projectId, idOrUrl) => addArxivPaper(projectId, idOrUrl)
  );
  electron.ipcMain.handle("inbox:ingest", (_e, projectId) => ingestInbox(projectId));
  electron.ipcMain.handle("latex:readMain", (_e, latexDir) => readLatexMain(latexDir));
  electron.ipcMain.handle("latex:listFiles", async (_e, latexDir) => {
    const files = await fs.promises.readdir(latexDir).catch(() => []);
    return files.filter((f) => f.endsWith(".tex") || f.endsWith(".bib"));
  });
  electron.ipcMain.handle(
    "latex:readFile",
    (_e, latexDir, name) => fs.promises.readFile(path.join(latexDir, path.basename(name)), "utf8")
  );
  electron.ipcMain.handle("ai:run", async (_e, tool, prompt) => {
    const def = AI_TOOLS[tool];
    const slot = pickSlot(settings.models, def.effort);
    return complete(slot, { system: def.system, prompt, maxTokens: 4096 });
  });
  electron.ipcMain.handle("search:web", (_e, q) => webSearch(q));
  electron.ipcMain.handle("search:images", (_e, q) => imageSearch(q));
  electron.ipcMain.handle("search:wiki", (_e, title) => wikiSummary(title));
  electron.ipcMain.handle("search:youtube", (_e, q) => youtubeSearch(q));
  electron.ipcMain.handle("spec:read", (_e, kind) => readSpec(kind));
  electron.ipcMain.handle(
    "spec:write",
    (_e, kind, content) => writeSpec(kind, content)
  );
  electron.ipcMain.handle("code:list", async (_e, folder) => {
    const entries = await fs.promises.readdir(folder, { withFileTypes: true }).catch(() => []);
    return entries.filter((e) => e.isFile() && /\.(py|c|rs|cpp|ipynb|js|ts|h|hpp)$/.test(e.name)).map((e) => e.name);
  });
  electron.ipcMain.handle(
    "code:read",
    (_e, folder, name) => fs.promises.readFile(path.join(folder, path.basename(name)), "utf8")
  );
  electron.ipcMain.handle("code:append", async (_e, folder, name, code) => {
    const file = path.join(folder, path.basename(name));
    let existing = "";
    try {
      existing = await fs.promises.readFile(file, "utf8");
    } catch {
    }
    const sep = existing && !existing.endsWith("\n") ? "\n\n" : existing ? "\n" : "";
    await fs.promises.writeFile(file, existing + sep + code + "\n", "utf8");
    return file;
  });
  electron.ipcMain.handle("tts:voices", async () => {
    if (process.platform !== "darwin") return [];
    try {
      const { stdout } = await execFileAsync("say", ["-v", "?"]);
      return stdout.split("\n").map((line) => {
        const m = line.match(/^(.+?)\s{2,}([a-z]{2}_[A-Z]{2})/);
        return m ? { name: m[1].trim(), locale: m[2] } : null;
      }).filter((v) => !!v);
    } catch {
      return [];
    }
  });
  electron.ipcMain.handle("tts:speak", async (_e, key, text, voice) => {
    if (process.platform !== "darwin") throw new Error("Audiobook TTS requires macOS");
    await fs.promises.mkdir(audiobookDir(), { recursive: true });
    const out = path.join(audiobookDir(), `${key}.m4a`);
    const args = ["-o", out, "--file-format=m4af", "--data-format=aac"];
    if (voice) args.push("-v", voice);
    const txt = path.join(audiobookDir(), `${key}.txt`);
    await fs.promises.writeFile(txt, text, "utf8");
    args.push("-f", txt);
    await execFileAsync("say", args, { maxBuffer: 64 * 1024 * 1024 });
    await fs.promises.rm(txt, { force: true });
    return out;
  });
  electron.ipcMain.handle("shell:open", (_e, target) => electron.shell.openExternal(target));
  electron.ipcMain.handle("shell:reveal", (_e, p) => electron.shell.showItemInFolder(p));
  electron.ipcMain.handle("app:paths", () => ({ inbox: inboxDir() }));
}
