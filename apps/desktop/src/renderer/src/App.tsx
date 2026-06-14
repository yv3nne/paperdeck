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
import { Icon, IconName } from './components/Icon';
import { Logo } from './components/Logo';

const NAV: { view: ViewName; label: string; icon: IconName }[] = [
  { view: 'start', label: 'Start', icon: 'start' },
  { view: 'library', label: 'Library', icon: 'library' },
  { view: 'reader', label: 'Reader', icon: 'reader' },
  { view: 'workspace', label: 'Synthesis', icon: 'synthesis' },
  { view: 'mindmaps', label: 'Mindmaps', icon: 'mindmap' },
  { view: 'glossary', label: 'Glossary', icon: 'glossary' },
  { view: 'flashcards', label: 'Flashcards', icon: 'flashcards' },
  { view: 'quiz', label: 'Quiz', icon: 'quiz' },
  { view: 'settings', label: 'Settings', icon: 'settings' },
];

export function App() {
  const { view, setView, projects, data, openProject, createProject, prompt, toasts, busy, settings, setSettings } =
    useStore();

  return (
    <div className="app">
      <div className="sidebar">
        <div className="brand"><Logo size={22} /> PaperDeck</div>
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
            <Icon name={n.icon} size={16} />
            {n.label}
          </button>
        ))}
        <div className="spacer" />
        <span className="muted small" style={{ padding: '0 10px 8px' }}>
          {data ? `${data.papers.length} papers · ${data.citations.length} citations` : ''}
        </span>
        <div className="themetoggle">
          <button
            className={settings.theme === 'light' ? 'on' : ''}
            title="Light mode"
            onClick={() => setSettings({ ...settings, theme: 'light' })}
          >
            <Icon name="sun" size={15} /> Light
          </button>
          <button
            className={settings.theme === 'dark' ? 'on' : ''}
            title="Dark mode"
            onClick={() => setSettings({ ...settings, theme: 'dark' })}
          >
            <Icon name="moon" size={15} /> Dark
          </button>
        </div>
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
      {busy && <div className="busy"><span className="spinner" /> {busy}</div>}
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
