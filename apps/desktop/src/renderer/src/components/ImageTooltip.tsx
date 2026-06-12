import React, { useEffect, useRef, useState } from 'react';
import { ipc } from '../lib/ipc';
import { useStore } from '../state/AppStore';

/**
 * Visual mode: when enabled in settings, hovering a term (or invoking
 * "Visual lookup" from a right-click menu) for longer than the configured
 * dwell time opens a tooltip with the top 12 image-search results.
 */

interface TipState {
  query: string;
  x: number;
  y: number;
}

let openTip: ((t: TipState) => void) | null = null;

export function showImageTooltip(query: string, x: number, y: number): void {
  openTip?.({ query, x, y });
}

/** Attach to any container: hovering a selected word starts the dwell timer. */
export function useVisualHover(enabled: boolean, dwellMs: number) {
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onMove = (e: MouseEvent) => {
      if (timer) clearTimeout(timer);
      const sel = window.getSelection()?.toString().trim();
      if (sel && sel.length > 2 && sel.length < 80) {
        const { clientX, clientY } = e;
        timer = setTimeout(() => showImageTooltip(sel, clientX, clientY), dwellMs);
      }
    };
    window.addEventListener('mousemove', onMove);
    return () => {
      window.removeEventListener('mousemove', onMove);
      if (timer) clearTimeout(timer);
    };
  }, [enabled, dwellMs]);
}

export function ImageTooltipHost() {
  const [tip, setTip] = useState<TipState | null>(null);
  const [results, setResults] = useState<{ thumb: string; url: string; title: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { toast } = useStore();

  useEffect(() => {
    openTip = (t) => {
      setTip(t);
      setResults([]);
      setLoading(true);
      void ipc.search
        .images(t.query)
        .then((r) => {
          setResults(r.slice(0, 12));
          if (!r.length) toast(`No images found for “${t.query}”`);
        })
        .finally(() => setLoading(false));
    };
    return () => {
      openTip = null;
    };
  }, [toast]);

  useEffect(() => {
    if (!tip) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setTip(null);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [tip]);

  if (!tip) return null;
  const x = Math.min(tip.x, window.innerWidth - 440);
  const y = Math.min(tip.y + 12, window.innerHeight - 260);
  return (
    <div className="imgtooltip" style={{ left: x, top: y }} ref={ref}>
      <div style={{ gridColumn: '1 / -1' }} className="small muted">
        {loading ? 'Searching images…' : `Images: ${tip.query}`}
      </div>
      {results.map((r, i) => (
        <img
          key={i}
          src={r.thumb}
          title={r.title}
          onClick={() => void ipc.shell.open(r.url)}
          onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')}
        />
      ))}
    </div>
  );
}
