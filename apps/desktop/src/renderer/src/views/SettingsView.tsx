import React, { useEffect, useState } from 'react';
import { EffortLevel, HighlightKey, ModelSlot, Provider } from '@paperdeck/core';
import { useStore } from '../state/AppStore';
import { ipc } from '../lib/ipc';

/**
 * Settings: model management per effort level (provider + model + API key),
 * global keybinding remapping (click a field, press the new combo),
 * highlight colors, visual mode, and hosting (domain + onboarding).
 */

const EFFORTS: { level: EffortLevel; hint: string }[] = [
  { level: 'quick', hint: 'simple tool calls — definitions, shorten, source match' },
  { level: 'standard', hint: 'summaries, flashcards, quiz, glossary, mindmaps' },
  { level: 'deep', hint: 'long context — fact checking, pseudocode → code' },
];

const PROVIDERS: Provider[] = ['anthropic', 'openai', 'mistral', 'gemini', 'ollama'];

const KEYBIND_LABELS: Record<string, string> = {
  highlightU: 'Highlight color 1',
  highlightI: 'Highlight color 2',
  highlightO: 'Highlight color 3',
  highlightP: 'Highlight color 4',
  pseudocodeSelect: 'Pseudocode area-select',
  commandPalette: 'Command palette',
};

function KeyCapture({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [recording, setRecording] = useState(false);
  return (
    <button
      className={recording ? 'primary' : ''}
      onClick={() => setRecording(true)}
      onKeyDown={(e) => {
        if (!recording) return;
        e.preventDefault();
        e.stopPropagation();
        if (['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) return;
        const combo = [
          e.ctrlKey ? 'ctrl' : '',
          e.metaKey ? 'meta' : '',
          e.altKey ? 'alt' : '',
          e.shiftKey ? 'shift' : '',
          e.key.toLowerCase(),
        ]
          .filter(Boolean)
          .join('+');
        onChange(combo);
        setRecording(false);
      }}
      onBlur={() => setRecording(false)}
    >
      {recording ? 'press keys…' : <kbd>{value}</kbd>}
    </button>
  );
}

export function SettingsView() {
  const { settings, setSettings, toast, data, mutate } = useStore();
  const [voices, setVoices] = useState<{ name: string; locale: string }[]>([]);
  const [resetPaperId, setResetPaperId] = useState('');

  useEffect(() => {
    void ipc.tts.voices().then(setVoices);
  }, []);

  /** Wipe all generated/derived data but keep the papers and their PDF files. */
  const resetProject = () => {
    if (!data) return;
    if (!window.confirm(
      `Reset “${data.project.name}”?\n\nThis deletes ALL highlights, synthesis docs, mindmaps, ` +
        `glossary, flashcards, quizzes, chats, fact-checks, learning tracks and audiobooks ` +
        `in this project. Papers and their PDF files are kept. This cannot be undone.`,
    )) return;
    mutate((d) => {
      d.highlights = [];
      d.workspaceDocs = [];
      d.mindmaps = [];
      d.glossary = [];
      d.flashcards = [];
      d.quizQuestions = [];
      d.chats = [];
      d.factChecks = [];
      d.learningTracks = [];
      d.audiobooks = [];
      // Reset per-paper derived metadata but keep title/authors/file.
      for (const p of d.papers) {
        p.summary = undefined;
        p.keyTerms = [];
      }
    });
    toast('Project reset — papers and files kept');
  };

  /** Remove a single paper's derived data (highlights, cards, quiz, …); keep the file. */
  const resetPaper = () => {
    if (!data || !resetPaperId) return;
    const paper = data.papers.find((p) => p.id === resetPaperId);
    if (!paper) return;
    if (!window.confirm(
      `Reset data for “${paper.title.slice(0, 60)}”?\n\nDeletes its highlights, fact-checks, ` +
        `audiobooks, summary and key terms, and removes it as a source from glossary/cards/quiz. ` +
        `The PDF file is kept. This cannot be undone.`,
    )) return;
    mutate((d) => {
      d.highlights = d.highlights.filter((h) => h.paperId !== resetPaperId);
      d.factChecks = d.factChecks.filter((f) => f.paperId !== resetPaperId);
      d.audiobooks = d.audiobooks.filter((a) => a.paperId !== resetPaperId);
      d.flashcards = d.flashcards.filter((c) => c.sourceRef?.paperId !== resetPaperId);
      d.quizQuestions = d.quizQuestions.filter((q) => q.sourceRef?.paperId !== resetPaperId);
      for (const g of d.glossary) g.sources = g.sources.filter((s) => s.paperId !== resetPaperId);
      d.glossary = d.glossary.filter((g) => g.sources.length);
      const p = d.papers.find((x) => x.id === resetPaperId);
      if (p) {
        p.summary = undefined;
        p.keyTerms = [];
      }
    });
    toast(`Reset “${paper.title.slice(0, 40)}” — file kept`);
  };

  const setSlot = (level: EffortLevel, patch: Partial<ModelSlot> | null) => {
    const prev = settings.models[level];
    const next =
      patch === null
        ? null
        : ({ provider: 'anthropic', model: '', ...prev, ...patch } as ModelSlot);
    setSettings({ ...settings, models: { ...settings.models, [level]: next } });
  };

  return (
    <div className="viewbody" style={{ maxWidth: 860 }}>
      <h2>Appearance</h2>
      <div className="card">
        <div className="formgrid">
          <label>Theme</label>
          <select value={settings.theme} onChange={(e) => setSettings({ ...settings, theme: e.target.value as typeof settings.theme })}>
            <option value="dark">Dark</option>
            <option value="light">Light (easy on the eyes)</option>
          </select>
          <label>Reader page mode</label>
          <select
            value={settings.readerPaperMode}
            onChange={(e) => setSettings({ ...settings, readerPaperMode: e.target.value as typeof settings.readerPaperMode })}
          >
            <option value="normal">Normal (white paper)</option>
            <option value="dark">Dark (inverted)</option>
            <option value="sepia">Sepia (beige paper)</option>
          </select>
        </div>
        <p className="muted small">
          Theme also toggles from the sidebar. Reader page mode recolors the PDF for long reading
          sessions — also switchable from the reader toolbar.
        </p>
      </div>

      <h2 style={{ marginTop: 28 }}>Models</h2>
      <p className="muted small">
        Each task type is routed to an effort level depending on its difficulty / reasoning
        requirement. Configure any subset — levels fall back to whatever is configured.
        Local models via ollama need no key (base URL defaults to http://localhost:11434/v1).
      </p>
      {EFFORTS.map(({ level, hint }) => {
        const slot = settings.models[level];
        return (
          <div className="card" key={level}>
            <h3>
              {level} <span style={{ textTransform: 'none' }} className="muted">— {hint}</span>
            </h3>
            <div className="formgrid">
              <label>Provider</label>
              <select
                value={slot?.provider ?? ''}
                onChange={(e) =>
                  e.target.value
                    ? setSlot(level, { provider: e.target.value as Provider })
                    : setSlot(level, null)
                }
              >
                <option value="">— not configured —</option>
                {PROVIDERS.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
              {slot && (
                <>
                  <label>Model name</label>
                  <input
                    placeholder={
                      slot.provider === 'anthropic'
                        ? 'claude-sonnet-4-6'
                        : slot.provider === 'ollama'
                          ? 'llama3.3'
                          : 'model id'
                    }
                    value={slot.model}
                    onChange={(e) => setSlot(level, { model: e.target.value })}
                  />
                  <label>API key</label>
                  <input
                    type="password"
                    placeholder={slot.provider === 'ollama' ? 'not needed' : 'sk-…'}
                    value={slot.apiKey ?? ''}
                    onChange={(e) => setSlot(level, { apiKey: e.target.value })}
                  />
                  <label>Base URL (optional)</label>
                  <input
                    placeholder="override endpoint"
                    value={slot.baseUrl ?? ''}
                    onChange={(e) => setSlot(level, { baseUrl: e.target.value || undefined })}
                  />
                </>
              )}
            </div>
          </div>
        );
      })}

      <h2 style={{ marginTop: 28 }}>Keyboard shortcuts</h2>
      <p className="muted small">Click a binding and press the new key combination — applies globally.</p>
      <div className="card">
        <div className="formgrid">
          {Object.entries(settings.keybindings).map(([action, combo]) => (
            <React.Fragment key={action}>
              <label>{KEYBIND_LABELS[action] ?? action}</label>
              <div>
                <KeyCapture
                  value={combo}
                  onChange={(v) =>
                    setSettings({
                      ...settings,
                      keybindings: { ...settings.keybindings, [action]: v },
                    })
                  }
                />
              </div>
            </React.Fragment>
          ))}
        </div>
      </div>

      <h2 style={{ marginTop: 28 }}>Highlight colors</h2>
      <div className="card">
        <div className="formgrid">
          {(Object.keys(settings.highlightColors) as HighlightKey[]).map((k) => (
            <React.Fragment key={k}>
              <label>
                Key <kbd>{settings.keybindings[`highlight${k.toUpperCase()}`] ?? k}</kbd>
              </label>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  type="color"
                  value={settings.highlightColors[k]}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      highlightColors: { ...settings.highlightColors, [k]: e.target.value },
                    })
                  }
                />
                <input
                  style={{ flex: 1 }}
                  placeholder="meaning (e.g. Key claim)"
                  value={settings.highlightMeanings[k]}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      highlightMeanings: { ...settings.highlightMeanings, [k]: e.target.value },
                    })
                  }
                />
              </div>
            </React.Fragment>
          ))}
        </div>
      </div>

      <p className="muted small">
        Meanings show as the legend in the reader and steer AI auto-highlighting
        (Library → right-click a paper → Auto-highlight).
      </p>

      <h2 style={{ marginTop: 28 }}>Explanations</h2>
      <div className="card">
        <div className="formgrid">
          <label>Include Wikipedia</label>
          <input
            type="checkbox"
            checked={settings.explainIncludeWikipedia}
            onChange={(e) =>
              setSettings({ ...settings, explainIncludeWikipedia: e.target.checked })
            }
          />
        </div>
        <p className="muted small">
          The Explain popup (reader toolbar, or right-click a selection) builds its
          explanation from AI plus gathered resources — Wikipedia, web search, YouTube and
          arXiv. Recommended papers can be downloaded straight into the library.
        </p>
      </div>

      <h2 style={{ marginTop: 28 }}>Audiobook voices</h2>
      <div className="card">
        <div className="formgrid">
          {([
            ['ttsVoiceNarration', 'Narration voice'],
            ['ttsVoiceHostA', 'Podcast host A'],
            ['ttsVoiceHostB', 'Podcast host B'],
          ] as const).map(([keyName, label]) => (
            <React.Fragment key={keyName}>
              <label>{label}</label>
              {voices.length ? (
                <select
                  value={settings[keyName]}
                  onChange={(e) => setSettings({ ...settings, [keyName]: e.target.value })}
                >
                  {voices.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name} ({v.locale})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={settings[keyName]}
                  onChange={(e) => setSettings({ ...settings, [keyName]: e.target.value })}
                />
              )}
            </React.Fragment>
          ))}
        </div>
        <p className="muted small">
          Audiobooks use the built-in macOS <kbd>say</kbd> voices (System Settings →
          Accessibility → Spoken Content → System Voice to add more). Generate from the Reader
          (Audiobook): a listenable narration or a two-host NotebookLM-style podcast. Math and
          LaTeX are converted to spoken English. Playback (with speed control + transcript) keeps
          going as you move between tabs.
        </p>
      </div>

      <h2 style={{ marginTop: 28 }}>Visual mode</h2>
      <div className="card">
        <div className="formgrid">
          <label>Enable hover image lookup</label>
          <input
            type="checkbox"
            checked={settings.visualMode}
            onChange={(e) => setSettings({ ...settings, visualMode: e.target.checked })}
          />
          <label>Hover dwell (seconds)</label>
          <input
            type="number"
            min={1}
            max={20}
            value={Math.round(settings.visualModeDwellMs / 1000)}
            onChange={(e) =>
              setSettings({ ...settings, visualModeDwellMs: Number(e.target.value) * 1000 })
            }
          />
        </div>
        <p className="muted small">
          With a text selection hovered for the dwell time (default 6 s), the top 12 image results
          appear in a tooltip. Also available instantly via right-click → Visual lookup.
        </p>
      </div>

      <h2 style={{ marginTop: 28 }}>Hosting / sync</h2>
      <div className="card">
        <div className="formgrid">
          <label>Server domain</label>
          <input
            placeholder="papers.example.org"
            value={settings.hosting.domain}
            onChange={(e) =>
              setSettings({ ...settings, hosting: { ...settings.hosting, domain: e.target.value } })
            }
          />
          <label>Onboarding enabled</label>
          <input
            type="checkbox"
            checked={settings.hosting.onboardingEnabled}
            onChange={(e) =>
              setSettings({
                ...settings,
                hosting: { ...settings.hosting, onboardingEnabled: e.target.checked },
              })
            }
          />
        </div>
        <p className="muted small">
          Self-host with the bundled docker-compose (Postgres + API + Caddy TLS with an EU CA,
          EC certificates). The domain is globally changeable here and in the server .env. See
          server/README.md.
        </p>
        <button className="small" onClick={() => toast('Sync runs on save once a server is configured')}>
          Test connection
        </button>
      </div>

      <h2 style={{ marginTop: 28 }}>Danger zone</h2>
      <div className="card danger">
        <div className="formgrid">
          <label>Reset a paper</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <select style={{ flex: 1 }} value={resetPaperId} onChange={(e) => setResetPaperId(e.target.value)}>
              <option value="">— choose a paper —</option>
              {(data?.papers ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title.slice(0, 70)}
                </option>
              ))}
            </select>
            <button className="danger" disabled={!resetPaperId} onClick={resetPaper}>
              Reset paper
            </button>
          </div>
          <label>Reset project</label>
          <div>
            <button className="danger" onClick={resetProject}>
              Reset “{data?.project.name ?? 'project'}”
            </button>
          </div>
        </div>
        <p className="muted small">
          Resets delete generated data — highlights, synthesis docs, mindmaps, glossary, flashcards,
          quizzes, chats, fact-checks, learning tracks, audiobooks, summaries and key terms.
          Papers stay in the library and the PDF files on disk are never touched.
        </p>
      </div>
    </div>
  );
}
