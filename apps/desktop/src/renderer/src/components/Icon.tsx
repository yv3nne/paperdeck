import React from 'react';

/**
 * Lightweight inline-SVG icon set (lucide-style, 24×24, stroke = currentColor)
 * so the UI uses consistent line icons instead of emoji. Add new glyphs to
 * PATHS keyed by a short name; <Icon name="..."/> renders it at the current
 * text color and a size that matches the surrounding font by default.
 */

export type IconName =
  | 'start' | 'library' | 'reader' | 'synthesis' | 'mindmap' | 'glossary'
  | 'flashcards' | 'quiz' | 'settings' | 'sparkles' | 'highlighter' | 'audio'
  | 'factcheck' | 'search' | 'image' | 'scissors' | 'lightbulb' | 'note'
  | 'trash' | 'plus' | 'minus' | 'folder' | 'file' | 'export' | 'link'
  | 'reset' | 'sun' | 'moon' | 'close' | 'play' | 'pause' | 'prev' | 'next'
  | 'check' | 'arrowLeft' | 'code' | 'merge' | 'eye' | 'reveal' | 'web'
  | 'video' | 'book' | 'graph' | 'cards' | 'list' | 'chevronDown' | 'tex'
  | 'pdf' | 'bib' | 'wiki' | 'speaker' | 'import';

/** Each entry is the inner SVG markup (paths use stroke=currentColor). */
const PATHS: Record<IconName, React.ReactNode> = {
  start: <><path d="M5 3l14 9-14 9V3z" /></>,
  library: <><rect x="3" y="4" width="7" height="16" rx="1" /><rect x="14" y="4" width="7" height="16" rx="1" /></>,
  reader: <><path d="M12 7c-1.5-1-4-1.8-6.5-1.8C4 5.2 3 5.4 3 6v12c0 .4 1 .2 2.5.2 2.5 0 5 .8 6.5 1.8m0-14c1.5-1 4-1.8 6.5-1.8 1.5 0 2.5.2 2.5.8v12c0 .4-1 .2-2.5.2-2.5 0-5 .8-6.5 1.8m0-14v14" /></>,
  synthesis: <><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></>,
  mindmap: <><circle cx="18" cy="5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="19" r="2.5" /><path d="M15.6 6.2L8.4 10.8M8.4 13.2l7.2 4.6" /></>,
  glossary: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></>,
  flashcards: <><rect x="3" y="5" width="13" height="13" rx="2" /><path d="M8 5V3.5A1.5 1.5 0 0 1 9.5 2H20a1.5 1.5 0 0 1 1.5 1.5V14a1.5 1.5 0 0 1-1.5 1.5H19" /></>,
  cards: <><rect x="3" y="5" width="13" height="13" rx="2" /><path d="M8 5V3.5A1.5 1.5 0 0 1 9.5 2H20a1.5 1.5 0 0 1 1.5 1.5V14a1.5 1.5 0 0 1-1.5 1.5H19" /></>,
  quiz: <><circle cx="12" cy="12" r="9" /><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4" /><circle cx="12" cy="17" r="0.6" fill="currentColor" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 0 1-4 0v-.1A1.6 1.6 0 0 0 7 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.1-2.7H1a2 2 0 0 1 0-4h.1A1.6 1.6 0 0 0 2.6 7a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 7 2.6h.1A1.6 1.6 0 0 0 9 1.1V1a2 2 0 0 1 4 0v.1A1.6 1.6 0 0 0 15 2.6a1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V7a1.6 1.6 0 0 0 1.5 1H23a2 2 0 0 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z" transform="scale(0.85) translate(2.1 2.1)" /></>,
  sparkles: <><path d="M12 3l1.8 4.7L18.5 9.5 13.8 11.3 12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3z" /><path d="M19 14l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z" /></>,
  highlighter: <><path d="M9 11l-4 4v4h4l4-4" /><path d="M13 15l6.5-6.5a2.1 2.1 0 0 0-3-3L10 12" /></>,
  audio: <><path d="M3 14v-2a9 9 0 0 1 18 0v2" /><rect x="3" y="14" width="4" height="6" rx="1.5" /><rect x="17" y="14" width="4" height="6" rx="1.5" /></>,
  speaker: <><path d="M11 5L6 9H2v6h4l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /></>,
  factcheck: <><path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" /><path d="M9 12l2 2 4-4" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></>,
  image: <><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="M21 15l-5-5L5 21" /></>,
  scissors: <><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M20 4L8.1 16M14.5 14.5L20 20M8.1 8L12 12" /></>,
  lightbulb: <><path d="M9 18h6" /><path d="M10 21h4" /><path d="M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.2 1 2.5h6c0-1.3.3-1.8 1-2.5A6 6 0 0 0 12 3z" /></>,
  note: <><path d="M15 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9l-6-6z" /><path d="M15 3v6h6" /></>,
  trash: <><path d="M3 6h18" /><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  minus: <><path d="M5 12h14" /></>,
  folder: <><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" /></>,
  file: <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6z" /><path d="M14 3v6h6" /></>,
  export: <><path d="M12 3v12" /><path d="M8 7l4-4 4 4" /><path d="M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" /></>,
  import: <><path d="M12 15V3" /><path d="M8 11l4 4 4-4" /><path d="M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" /></>,
  link: <><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.5 1.5" /><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1.5-1.5" /></>,
  reset: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  moon: <><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></>,
  close: <><path d="M18 6L6 18M6 6l12 12" /></>,
  play: <><path d="M6 4l14 8-14 8V4z" /></>,
  pause: <><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></>,
  prev: <><path d="M19 5v14L9 12zM5 5v14" /></>,
  next: <><path d="M5 5v14l10-7zM19 5v14" /></>,
  check: <><path d="M20 6L9 17l-5-5" /></>,
  arrowLeft: <><path d="M19 12H5M12 19l-7-7 7-7" /></>,
  code: <><path d="M16 18l6-6-6-6M8 6l-6 6 6 6" /></>,
  merge: <><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="12" r="3" /><path d="M6 9v6M9 18h3a3 3 0 0 0 3-3v-1" /></>,
  eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></>,
  reveal: <><path d="M14 3h7v7" /><path d="M10 14L21 3" /><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5" /></>,
  web: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18z" /></>,
  video: <><rect x="2" y="5" width="14" height="14" rx="2" /><path d="M22 8l-6 4 6 4V8z" /></>,
  book: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14z" /></>,
  graph: <><circle cx="5" cy="6" r="2" /><circle cx="19" cy="6" r="2" /><circle cx="12" cy="18" r="2" /><path d="M6.7 7.3L10.6 16M17.3 7.3L13.4 16M7 6h10" /></>,
  list: <><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></>,
  chevronDown: <><path d="M6 9l6 6 6-6" /></>,
  tex: <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6z" /><path d="M14 3v6h6" /><path d="M8.5 13h4M10.5 13v4" /></>,
  pdf: <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6z" /><path d="M14 3v6h6" /><path d="M8 17v-4h1.2a1 1 0 0 1 0 2H8M14 13v4M13 13h2" /></>,
  bib: <><path d="M6 4h11a1 1 0 0 1 1 1v15l-6.5-3L5 20V5a1 1 0 0 1 1-1z" /></>,
  wiki: <><path d="M3 5l3.5 14L12 9l5.5 10L21 5" /></>,
};

export function Icon({
  name,
  size,
  className,
  style,
}: {
  name: IconName;
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <svg
      className={`icon ${className ?? ''}`}
      width={size ?? '1.05em'}
      height={size ?? '1.05em'}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
    >
      {PATHS[name]}
    </svg>
  );
}
