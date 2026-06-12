import React, { useEffect, useRef } from 'react';

export interface MenuEntry {
  label?: string;
  onClick?: () => void;
  sep?: boolean;
  heading?: string;
}

export function ContextMenu({
  x,
  y,
  entries,
  onClose,
}: {
  x: number;
  y: number;
  entries: MenuEntry[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  // Keep the menu on screen.
  const maxX = Math.max(8, Math.min(x, window.innerWidth - 250));
  const maxY = Math.max(8, Math.min(y, window.innerHeight - entries.length * 32 - 20));

  return (
    <div className="ctxmenu" style={{ left: maxX, top: maxY }} ref={ref}>
      {entries.map((e, i) =>
        e.sep ? (
          <div className="sep" key={i} />
        ) : e.heading ? (
          <div className="label" key={i}>
            {e.heading}
          </div>
        ) : (
          <button
            key={i}
            onClick={() => {
              onClose();
              e.onClick?.();
            }}
          >
            {e.label}
          </button>
        ),
      )}
    </div>
  );
}
