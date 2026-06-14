# PaperDeck
by Yvonne Creter, Radu-Matei Vasilache

A research-paper workbench for Apple Silicon Macs: import papers (folders, arXiv, Zotero,
Apple Preview), read + highlight, extract into a LaTeX-native workspace, and generate
mindmaps, glossaries, flashcards and quizzes — with every AI feature routed through
configurable models per effort level.

> `npm run dist:mac` produces an unsigned arm64 `.dmg` + `.zip`.

Licensed under the [MIT License](LICENSE).

## Layout

```
packages/core        shared data model, BibTeX engine, SM-2 scheduler, LLM client, arXiv API
packages/mcp-arxiv   MCP server: arxiv_download / arxiv_search / arxiv_import_list / folder_import
apps/desktop         Electron + React app (electron-vite)
server               self-hosting stack: Express + Postgres + Caddy TLS (docker compose)
```

## Quick start (dev)

```sh
npm install
npm run dev          # launches the Electron app with hot reload
```

If launching from a shell where `ELECTRON_RUN_AS_NODE` is set, unset it first.

## Build the Mac app (arm64)

```sh
npm run dist:mac     # → apps/desktop/release/PaperDeck-0.1.0-arm64.dmg
```

The build is unsigned (`identity: null`); for distribution add your Developer ID and
notarization in `apps/desktop/electron-builder.yml`.

## Configure models first

Settings → Models: add provider (`anthropic`, `openai`, `mistral`, `gemini`, `ollama`),
model name and API key for each **effort level**:

| level    | used for |
|----------|----------|
| quick    | definitions, shorten, source matching |
| standard | summaries, flashcards, quiz, glossary, coherence, mindmaps, chat |
| deep     | fact checking, pseudocode → code |

One configured level is enough — others fall back to it. Ollama needs no key.

## Feature map

- **Add folder of papers / arXiv links, MCP auto-download** — Library toolbar; the
  `@paperdeck/mcp-arxiv` server downloads PDF + LaTeX source into `~/PaperDeck/inbox`,
  which the app watches and auto-imports. Register it:
  `claude mcp add paperdeck-arxiv -- node <repo>/packages/mcp-arxiv/dist/index.js`
- **Drag-move paper cards** — blurred page-1 cover + authors + year + summary + key terms
  (right-click → Generate summary). Positions persist.
- **LaTeX everywhere** — KaTeX renders `$…$` / `$$…$$` in workspace blocks, chat,
  flashcards, quiz, glossary. arXiv imports keep the full extracted LaTeX source
  (Reader → “TeX source”).
- **Double-click any block** → side-by-side code edit + rendered preview.
- **Move paragraphs** — drag the ⠿ grip.
- **Coherence panel** — Workspace → ✨ takeaways: one sentence per block, color-coded by
  sub/subsub/subsubsection nesting level.
- **“Look for source from notes / from arXiv”** — right-click any selection while writing.
- **Highlight keys `u i o p`** while reading (remappable; colors configurable).
- **Extract highlights by color / all, Transfer notes** — Reader toolbar; arrive in the
  workspace as blocks with backlinks (click ↩ to jump to the page).
- **Imports** — PDFs (incl. Apple-Preview-annotated: embedded highlights/notes are pulled
  in), folder scan, Zotero storage folder.
- **Shortcut settings menu** — Settings → Keyboard shortcuts, click + press to remap.
- **Transfer into graph** — right-click selection → mindmap (nodes = terms/claims/methods),
  stored per project under Mindmaps; node double-click jumps to the source paper.
- **Shorten / Clarify** — right-click; clarify pulls definitions from sources with
  highlighted + cited material prioritized.
- **BibTeX continuously managed** — citations regenerate automatically as papers change;
  Workspace → Export BibTeX.
- **Flashcard config spec (Anki / RemNote)** — editable instruction file (Flashcards →
  ⚙ Edit generation spec) plus TSV/text export; same pattern for the **quiz spec**.
- **Quiz** — generate from glossary / paper / workspace / selection; buttons for harder,
  easier, longer, shorter; questions cached and ranked by retrieval capability with the
  SM-2 (Anki) scheduler.
- **Glossary** — generated from papers, enriched from the web, every entry backlinked.
- **Visual mode** — toggle in Settings: hover a selection >6 s (configurable) → top-12
  image results in a tooltip; also right-click → Visual lookup.
- **Fact check (not realtime)** — Reader → Fact check: per-paragraph verdicts with
  explanation + fact basis on the right, evidence from web search + your project sources.
- **Pseudocode → code** — press `ctrl+s` (remappable), drag over pseudocode (OCR via
  tesseract.js) or just select text → right-click → convert to `.py/.c/.rs/.cpp`,
  appended to a file in the linked code folder (linkable beforehand or during first
  generation; folder then shows in the workspace).
- **Chat field** below every paper and workspace doc.
- **Generate graph from paper** — right-click a library card.
- **AI auto-highlighting** — right-click a library card → Auto-highlight: the model picks
  load-bearing passages and colors them by the legend (key claim / method / result /
  definition — meanings editable in Settings, shown as a legend in the reader).
- **🎓 Explain** — reader toolbar button or right-click a selection: "I want to learn
  about X" → explanation (AI + optional Wikipedia, toggle in Settings), a step-by-step
  learning track, and curated resources — YouTube videos, web pages, and arXiv papers
  rated intro/intermediate/advanced with one-click download into the library.

## Self-hosting (VPS)

```sh
cd server && cp .env.example .env   # set DOMAIN, JWT_SECRET, POSTGRES_PASSWORD…
docker compose up -d
```

Caddy terminates TLS with **P-384 elliptic-curve certificates from Buypass (EU CA)**
(Let's Encrypt fallback documented in the Caddyfile). `ONBOARDING_ENABLED=false` locks
registration after the first (owner) account. The domain is globally changeable via
`.env` and in app Settings → Hosting. See `server/README.md`.

## Known limitations (v0.1)

- Server sync API exists, but the desktop client doesn't push/pull yet (Settings → Hosting
  is plumbing; local JSON store is the source of truth — same blob shape the server stores).
- Zotero import reads PDFs + embedded annotations from the storage folder; it does not
  parse `zotero.sqlite` notes yet.
- Web search providers are keyless (Wikipedia + arXiv; Openverse for images) — swap in
  Brave/SerpAPI keys in `apps/desktop/src/main/search.ts` for stronger fact-checking.
- Quiz "from highlighted area" = select text → right-click → Quiz from selection.
- OCR is English-only by default (`tesseract.js` language packs are pluggable).
