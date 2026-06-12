# @paperdeck/mcp-arxiv

MCP (Model Context Protocol) server that lets any MCP client (Claude Desktop,
Claude Code, the PaperDeck app's agent) search arXiv and drop papers into the
**PaperDeck inbox**, where the desktop app picks them up automatically.

It runs over **stdio** and exposes four tools:

| Tool | Arguments | What it does |
| --- | --- | --- |
| `arxiv_download` | `{ input: string, withLatex?: boolean = true }` | Resolves an arXiv id/URL, fetches metadata, downloads the PDF and (by default) the LaTeX e-print source, and writes everything into the inbox. |
| `arxiv_search` | `{ query: string, max?: number = 10 }` | Searches arXiv; returns id, title, authors, year and a one-line abstract per match. |
| `arxiv_import_list` | `{ inputs: string[] }` | Batch `arxiv_download`, sequential with a 3 s delay between requests (arXiv rate-limit etiquette). Returns per-item success/failure. |
| `folder_import` | `{ path: string }` | Scans a local folder for `*.pdf` and copies each into the inbox with a minimal `meta.json`. |

The arXiv id parsing / metadata / search logic is shared with the desktop app:
it lives in `@paperdeck/core` (`packages/core/src/arxiv.ts`) and is vendored
into `src/vendor/arxiv.ts` at build time by `scripts/vendor-core.mjs`
(never edit the vendored copy — it is regenerated on every `npm run build`).

## The inbox contract

The inbox root is `~/PaperDeck/inbox` by default and can be overridden with
the **`PAPERDECK_INBOX`** environment variable. The PaperDeck desktop app
watches this directory; each immediate subdirectory is one paper to ingest.

### arXiv downloads — `<inbox>/<arxivId>/`

(old-style ids like `cs/9901001` have the slash replaced with `-`)

```
<inbox>/1706.03762/
├── meta.json     # ArxivMeta + downloadedAt, see below
├── paper.pdf     # the arXiv PDF
└── source/       # extracted LaTeX e-print (when withLatex, if available);
                  # single-file e-prints are written as source/main.tex
```

`meta.json` is the `ArxivMeta` shape from `@paperdeck/core` plus a timestamp:

```json
{
  "arxivId": "1706.03762",
  "title": "Attention Is All You Need",
  "authors": ["Ashish Vaswani", "..."],
  "year": 2017,
  "abstract": "The dominant sequence transduction models ...",
  "doi": "10.48550/arXiv.1706.03762",
  "pdfUrl": "https://arxiv.org/pdf/1706.03762",
  "sourceUrl": "https://arxiv.org/src/1706.03762",
  "downloadedAt": "2026-06-12T12:00:00.000Z"
}
```

`year`, `doi` are optional and omitted when arXiv does not report them.
If the e-print is unavailable or PDF-only, `source/` may be absent; the tool
result says why, and `meta.json` + `paper.pdf` are still written.

### Folder imports — `<inbox>/local-<slug>/`

```
<inbox>/local-deep-learning-notes/
├── meta.json
└── paper.pdf
```

with a minimal `meta.json`:

```json
{
  "title": "Deep Learning Notes",
  "importedFrom": "folder",
  "downloadedAt": "2026-06-12T12:00:00.000Z"
}
```

(`title` is the PDF filename without the extension; `<slug>` is the
lower-cased, dash-separated filename.)

## Build & run

```sh
# from the repo root (npm workspaces)
npm install
npm run build -w @paperdeck/mcp-arxiv

# sanity check (does not start the server)
node packages/mcp-arxiv/dist/index.js --selftest

# run the stdio server
node packages/mcp-arxiv/dist/index.js
```

## Registering the server

### Claude Code

```sh
claude mcp add paperdeck-arxiv -- node /ABS/PATH/TO/repo/packages/mcp-arxiv/dist/index.js
```

To use a non-default inbox:

```sh
claude mcp add paperdeck-arxiv --env PAPERDECK_INBOX=/custom/inbox -- node /ABS/PATH/TO/repo/packages/mcp-arxiv/dist/index.js
```

### Claude Desktop

Add to `claude_desktop_config.json` (Settings → Developer → Edit Config):

```json
{
  "mcpServers": {
    "paperdeck-arxiv": {
      "command": "node",
      "args": ["/ABS/PATH/TO/repo/packages/mcp-arxiv/dist/index.js"],
      "env": { "PAPERDECK_INBOX": "/Users/you/PaperDeck/inbox" }
    }
  }
}
```

(`env` is optional — omit it to use the default `~/PaperDeck/inbox`.)

### PaperDeck app

Point the app's MCP server configuration at the same command
(`node <abs path>/dist/index.js`) and make sure the inbox path the app watches
matches `PAPERDECK_INBOX` (or leave both at the default `~/PaperDeck/inbox`).
