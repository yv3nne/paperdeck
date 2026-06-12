import React, { useMemo } from 'react';
import katex from 'katex';

/**
 * LaTeX everywhere: renders mixed text with inline $...$ / \( \) and
 * display $$...$$ / \[ \] math via KaTeX. Plain segments keep newlines.
 */

interface Seg {
  kind: 'text' | 'inline' | 'display';
  value: string;
}

function split(text: string): Seg[] {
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

export function Latex({ text }: { text: string }) {
  const segs = useMemo(() => split(text), [text]);
  return (
    <span style={{ whiteSpace: 'pre-wrap' }}>
      {segs.map((s, i) =>
        s.kind === 'text' ? (
          <React.Fragment key={i}>{s.value}</React.Fragment>
        ) : (
          <Math key={i} tex={s.value} display={s.kind === 'display'} />
        ),
      )}
    </span>
  );
}
