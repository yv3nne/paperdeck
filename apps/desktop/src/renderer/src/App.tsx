import React from 'react';
import { useStore, ViewName } from './state/AppStore';
import { StartView } from './views/StartView';
import { LibraryView } from './views/LibraryView';
import { ReaderView } from './views/ReaderView';
import { WorkspaceView } from './views/WorkspaceView';
import { MindmapsView } from './views/MindmapsView';
import { GlossaryView } from './views/GlossaryView';
import { FlashcardsView } from './views/FlashcardsView';
import { QuizView } from './views/QuizView';
import { SettingsView } from './views/SettingsView';
import { ImageTooltipHost } from './components/ImageTooltip';
import { AudioPlayerHost } from './components/AudioPlayer';
import { PromptModalHost } from './components/PromptModal';

const NAV: { view: ViewName; label: string }[] = [
  { view: 'start', label: '🚀 Start' },
  { view: 'library', label: '📚 Library' },
  { view: 'reader', label: '📖 Reader' },
  { view: 'workspace', label: '✍️ Synthesis' },
  { view: 'mindmaps', label: '🕸 Mindmaps' },
  { view: 'glossary', label: '📒 Glossary' },
  { view: 'flashcards', label: '🃏 Flashcards' },
  { view: 'quiz', label: '❓ Quiz' },
  { view: 'settings', label: '⚙️ Settings' },
];

export function App() {
  const { view, setView, projects, data, openProject, createProject, prompt, toasts, busy } =
    useStore();

  return (
    <div className="app">
      <div className="sidebar">
        <div className="brand">PaperDeck</div>
        <select
          value={data?.project.id ?? ''}
          onChange={(e) => {
            if (e.target.value === '__new__') {
              void prompt('New project name:').then((name) => {
                if (name) void createProject(name);
              });
            } else void openProject(e.target.value);
          }}
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          <option value="__new__">＋ New project…</option>
        </select>
        {NAV.map((n) => (
          <button
            key={n.view}
            className={`navitem ${view === n.view ? 'active' : ''}`}
            onClick={() => setView(n.view)}
          >
            {n.label}
          </button>
        ))}
        <div className="spacer" />
        <span className="muted small" style={{ padding: '0 10px 6px' }}>
          {data ? `${data.papers.length} papers · ${data.citations.length} citations` : ''}
        </span>
      </div>
      <div className="main">
        {view === 'start' && <StartView />}
        {view === 'library' && <LibraryView />}
        {view === 'reader' && <ReaderView />}
        {view === 'workspace' && <WorkspaceView />}
        {view === 'mindmaps' && <MindmapsView />}
        {view === 'glossary' && <GlossaryView />}
        {view === 'flashcards' && <FlashcardsView />}
        {view === 'quiz' && <QuizView />}
        {view === 'settings' && <SettingsView />}
      </div>
      <ImageTooltipHost />
      <AudioPlayerHost />
      <PromptModalHost />
      {busy && <div className="busy">⏳ {busy}</div>}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
