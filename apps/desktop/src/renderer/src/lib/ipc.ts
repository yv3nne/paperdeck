import type {
  AiToolName,
  AppSettings,
  Paper,
  Project,
  ProjectData,
} from '@paperdeck/core';

/** Typed facade over the preload bridge. */
const inv = (channel: string, ...args: unknown[]) => window.paperdeck.invoke(channel, ...args);

export const ipc = {
  settings: {
    get: (): Promise<AppSettings> => inv('settings:get'),
    set: (s: AppSettings): Promise<void> => inv('settings:set', s),
  },
  projects: {
    list: (): Promise<Project[]> => inv('projects:list'),
    open: (id: string): Promise<ProjectData | null> => inv('project:open', id),
    create: (name: string): Promise<ProjectData> => inv('project:create', name),
    save: (data: ProjectData): Promise<void> => inv('project:save', data),
    remove: (id: string): Promise<void> => inv('project:delete', id),
  },
  dialog: {
    pickFolder: (): Promise<string | null> => inv('dialog:pickFolder'),
    pickPdfs: (): Promise<string[]> => inv('dialog:pickPdfs'),
    saveFile: (name: string, content: string): Promise<string | null> =>
      inv('dialog:saveFile', name, content),
    /** Render an HTML document to PDF (Electron printToPDF) and save it. */
    savePdf: (name: string, html: string): Promise<string | null> =>
      inv('dialog:savePdf', name, html),
  },
  import: {
    folder: (projectId: string, folder: string, from: 'folder' | 'zotero' | 'preview') =>
      inv('import:folder', projectId, folder, from) as Promise<Paper[]>,
    files: (projectId: string, files: string[]) =>
      inv('import:files', projectId, files) as Promise<Paper[]>,
    arxiv: (projectId: string, idOrUrl: string) =>
      inv('arxiv:add', projectId, idOrUrl) as Promise<Paper>,
    inbox: (projectId: string) => inv('inbox:ingest', projectId) as Promise<Paper[]>,
  },
  latex: {
    readMain: (dir: string): Promise<string | null> => inv('latex:readMain', dir),
    listFiles: (dir: string): Promise<string[]> => inv('latex:listFiles', dir),
    readFile: (dir: string, name: string): Promise<string> => inv('latex:readFile', dir, name),
  },
  ai: (tool: AiToolName, prompt: string): Promise<string> => inv('ai:run', tool, prompt),
  search: {
    web: (q: string): Promise<{ title: string; url: string; snippet: string; provider: string }[]> =>
      inv('search:web', q),
    images: (q: string): Promise<{ thumb: string; url: string; title: string }[]> =>
      inv('search:images', q),
    wiki: (title: string): Promise<string | null> => inv('search:wiki', title),
    youtube: (q: string): Promise<{ title: string; url: string; videoId: string }[]> =>
      inv('search:youtube', q),
  },
  spec: {
    read: (kind: 'flashcards' | 'quiz'): Promise<string> => inv('spec:read', kind),
    write: (kind: 'flashcards' | 'quiz', content: string): Promise<void> =>
      inv('spec:write', kind, content),
  },
  code: {
    list: (folder: string): Promise<string[]> => inv('code:list', folder),
    read: (folder: string, name: string): Promise<string> => inv('code:read', folder, name),
    append: (folder: string, name: string, code: string): Promise<string> =>
      inv('code:append', folder, name, code),
  },
  shell: {
    open: (url: string): Promise<void> => inv('shell:open', url),
    reveal: (p: string): Promise<void> => inv('shell:reveal', p),
  },
  tts: {
    voices: (): Promise<{ name: string; locale: string }[]> => inv('tts:voices'),
    speak: (key: string, text: string, voice: string): Promise<string> =>
      inv('tts:speak', key, text, voice),
  },
};

export function paperUrl(filePath: string): string {
  return `paperfile://local${filePath.startsWith('/') ? '' : '/'}${encodeURI(filePath)}`;
}

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}
