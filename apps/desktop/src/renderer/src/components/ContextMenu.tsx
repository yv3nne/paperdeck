import React, { useEffect, useRef } from 'react';
import { Icon, IconName } from './Icon';

export interface MenuEntry {
  label?: string;
  icon?: IconName;
  onClick?: () => void;
  sep?: boolean;
  heading?: string;
  /** Optional swatch color shown before the label (e.g. highlight colors). */
  swatch?: string;
  danger?: boolean;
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
            className={e.danger ? 'danger' : ''}
            onClick={() => {
              onClose();
              e.onClick?.();
            }}
          >
            {e.swatch ? (
              <span className="ctxswatch" style={{ background: e.swatch }} />
            ) : e.icon ? (
              <Icon name={e.icon} />
            ) : (
              <span className="ctxico-blank" />
            )}
            <span>{e.label}</span>
          </button>
        ),
      )}
    </div>
  );
}
