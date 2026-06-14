import React, { useMemo } from 'react';
import katex from 'katex';
import { ipc } from '../lib/ipc';

/**
 * Rich renderer used everywhere model/markdown text is shown. Handles:
 *  - math: inline $...$ / \(...\) and display $$...$$ / \[...\] via KaTeX
 *  - markdown: headings, bold/italic, inline code, links, blockquotes,
 *    horizontal rules, ordered/unordered lists and pipe tables.
 */

interface Seg {
  kind: 'text' | 'inline' | 'display';
  value: string;
}

function splitMath(text: string): Seg[] {
  const segs: Seg[] = [];
  const re = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) segs.push({ kind: 'text', value: text.slice(last, m.index) });
    if (m[1] != null || m[2] != null) segs.push({ kind: 'display', value: m[1] ?? m[2] });
    else segs.push({ kind: 'inline', value: m[3] ?? m[4] });
    last = m.index + m[0].length;
  }
  if (last < text.length) segs.push({ kind: 'text', value: text.slice(last) });
  return segs;
}

function Math({ tex, display }: { tex: string; display: boolean }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(tex, { displayMode: display, throwOnError: false });
    } catch {
      return tex;
    }
  }, [tex, display]);
  return <span className="latexblock" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Inline markdown (bold/italic/code/link) interleaved with math. */
function renderInline(text: string, key: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  for (const [si, seg] of splitMath(text).entries()) {
    if (seg.kind !== 'text') {
      out.push(<Math key={`${key}-m${si}`} tex={seg.value} display={seg.kind === 'display'} />);
    } else {
      out.push(...renderMd(seg.value, `${key}-t${si}`));
    }
  }
  return out;
}

const INLINE_RULES: { re: RegExp; render: (m: RegExpExecArray, k: string) => React.ReactNode }[] = [
  { re: /\*\*([^*]+)\*\*/, render: (m, k) => <strong key={k}>{renderMd(m[1], k + 'b')}</strong> },
  { re: /__([^_]+)__/, render: (m, k) => <strong key={k}>{renderMd(m[1], k + 'b')}</strong> },
  { re: /`([^`]+)`/, render: (m, k) => <code key={k}>{m[1]}</code> },
  {
    re: /\[([^\]]+)\]\(([^)]+)\)/,
    render: (m, k) => (
      <a
        key={k}
        href={m[2]}
        onClick={(e) => {
          e.preventDefault();
          void ipc.shell.open(m[2]);
        }}
      >
        {m[1]}
      </a>
    ),
  },
  { re: /\*([^*\n]+)\*/, render: (m, k) => <em key={k}>{renderMd(m[1], k + 'i')}</em> },
  { re: /(?<![A-Za-z0-9])_([^_\n]+)_(?![A-Za-z0-9])/, render: (m, k) => <em key={k}>{renderMd(m[1], k + 'i')}</em> },
];

function renderMd(text: string, key: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let rest = text;
  let i = 0;
  while (rest) {
    let best: { idx: number; len: number; node: React.ReactNode } | null = null;
    for (const rule of INLINE_RULES) {
      const m = rule.re.exec(rest);
      if (m && (best === null || m.index < best.idx)) {
        best = { idx: m.index, len: m[0].length, node: rule.render(m, `${key}-${i}`) };
      }
    }
    if (!best) {
      out.push(<React.Fragment key={`${key}-${i}`}>{rest}</React.Fragment>);
      break;
    }
    if (best.idx > 0) out.push(<React.Fragment key={`${key}-${i}t`}>{rest.slice(0, best.idx)}</React.Fragment>);
    out.push(best.node);
    rest = rest.slice(best.idx + best.len);
    i++;
  }
  return out;
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());
}

/**
 * Make raw extracted text safe to feed the math renderer. PDF-extracted
 * excerpts (and slices of them) often contain an odd number of `$` — a real
 * one paired with a stray currency sign, or a `$...$` cut in half by slicing.
 * Left as-is, KaTeX swallows everything to the end of the string. We neutralize
 * any unbalanced `$` / `$$` so the surrounding text still renders.
 */
export function safeLatex(text: string): string {
  if (!text) return text;
  // Count unescaped single-$ delimiters (after removing $$ display pairs).
  const noDisplay = text.replace(/\$\$/g, '');
  const singles = (noDisplay.match(/(?<!\\)\$/g) ?? []).length;
  const displays = (text.match(/\$\$/g) ?? []).length;
  let out = text;
  if (displays % 2 !== 0) {
    // Drop the last $$ to balance display math.
    const idx = out.lastIndexOf('$$');
    out = out.slice(0, idx) + out.slice(idx + 2);
  }
  if (singles % 2 !== 0) {
    // Escape the last lone $ so it renders as a literal dollar sign.
    const idx = out.lastIndexOf('$');
    out = out.slice(0, idx) + '\\$' + out.slice(idx + 1);
  }
  return out;
}

/** Truncate to `max` chars without cutting a `$...$` math span in half. */
export function clampLatex(text: string, max: number): string {
  if (text.length <= max) return safeLatex(text);
  return safeLatex(text.slice(0, max).replace(/\s+\S*$/, '')) + '…';
}

export function Latex({ text }: { text: string }) {
  const blocks = useMemo(() => renderBlocks(text), [text]);
  return <div className="md">{blocks}</div>;
}

function renderBlocks(text: string): React.ReactNode[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: React.ReactNode[] = [];
  let i = 0;
  let key = 0;
  const k = () => `blk${key++}`;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    const fence = line.match(/^```(\w*)\s*$/);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) body.push(lines[i++]);
      i++; // closing fence
      out.push(<pre key={k()} className="mdcode">{body.join('\n')}</pre>);
      continue;
    }

    // Heading
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const key0 = k();
      out.push(React.createElement(`h${h[1].length}`, { key: key0 }, renderInline(h[2], key0)));
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push(<hr key={k()} />);
      i++;
      continue;
    }

    // Table: header row + separator row of dashes
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const header = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      const key0 = k();
      out.push(
        <table key={key0} className="mdtable">
          <thead>
            <tr>{header.map((c, ci) => <th key={ci}>{renderInline(c, `${key0}h${ci}`)}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri}>{r.map((c, ci) => <td key={ci}>{renderInline(c, `${key0}r${ri}c${ci}`)}</td>)}</tr>
            ))}
          </tbody>
        </table>,
      );
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) body.push(lines[i++].replace(/^>\s?/, ''));
      const key0 = k();
      out.push(<blockquote key={key0}>{renderInline(body.join('\n'), key0)}</blockquote>);
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*+]\s+/, ''));
      const key0 = k();
      out.push(
        <ul key={key0}>
          {items.map((it, ii) => <li key={ii}>{renderInline(it, `${key0}i${ii}`)}</li>)}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+\.\s+/, ''));
      const key0 = k();
      out.push(
        <ol key={key0}>
          {items.map((it, ii) => <li key={ii}>{renderInline(it, `${key0}i${ii}`)}</li>)}
        </ol>,
      );
      continue;
    }

    // Paragraph: gather consecutive plain lines, soft-break with <br/>
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !/^```/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^\s*\|.*\|\s*$/.test(lines[i])
    ) {
      para.push(lines[i++]);
    }
    const key0 = k();
    out.push(
      <p key={key0}>
        {para.map((ln, li) => (
          <React.Fragment key={li}>
            {li > 0 && <br />}
            {renderInline(ln, `${key0}l${li}`)}
          </React.Fragment>
        ))}
      </p>,
    );
  }

  return out;
}
