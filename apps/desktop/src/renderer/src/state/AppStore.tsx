import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AppSettings,
  DEFAULT_SETTINGS,
  Project,
  ProjectData,
  syncCitations,
} from '@paperdeck/core';
import { ipc } from '../lib/ipc';

/**
 * One store for the whole renderer: settings, open project, autosave.
 * mutate() applies a change to ProjectData, keeps the BibTeX backend in
 * sync with the papers list, and debounces persistence to disk.
 */

export type ViewName =
  | 'library'
  | 'reader'
  | 'workspace'
  | 'mindmaps'
  | 'glossary'
  | 'flashcards'
  | 'quiz'
  | 'settings';

interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
}

interface StoreShape {
  settings: AppSettings;
  setSettings: (s: AppSettings) => void;
  projects: Project[];
  refreshProjects: () => Promise<void>;
  data: ProjectData | null;
  openProject: (id: string) => Promise<void>;
  createProject: (name: string) => Promise<void>;
  mutate: (fn: (d: ProjectData) => void) => void;
  view: ViewName;
  setView: (v: ViewName) => void;
  /** Paper currently open in the reader. */
  readerPaperId: string | null;
  openPaper: (paperId: string, page?: number) => void;
  readerTargetPage: number | null;
  toasts: Toast[];
  toast: (text: string, kind?: 'info' | 'error') => void;
  busy: string | null;
  setBusy: (label: string | null) => void;
}

const Ctx = createContext<StoreShape | null>(null);

export function useStore(): StoreShape {
  const v = useContext(Ctx);
  if (!v) throw new Error('store not mounted');
  return v;
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettingsState] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [projects, setProjects] = useState<Project[]>([]);
  const [data, setData] = useState<ProjectData | null>(null);
  const [view, setView] = useState<ViewName>('library');
  const [readerPaperId, setReaderPaperId] = useState<string | null>(null);
  const [readerTargetPage, setReaderTargetPage] = useState<number | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dataRef = useRef<ProjectData | null>(null);
  dataRef.current = data;

  const toast = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  const refreshProjects = useCallback(async () => {
    setProjects(await ipc.projects.list());
  }, []);

  useEffect(() => {
    void (async () => {
      setSettingsState(await ipc.settings.get());
      const list = await ipc.projects.list();
      setProjects(list);
      if (list.length) {
        const d = await ipc.projects.open(list[0].id);
        if (d) setData(d);
      } else {
        const d = await ipc.projects.create('My Research');
        setProjects([d.project]);
        setData(d);
      }
    })();
  }, []);

  const setSettings = useCallback((s: AppSettings) => {
    setSettingsState(s);
    void ipc.settings.set(s);
  }, []);

  const scheduleSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      if (dataRef.current) void ipc.projects.save(dataRef.current);
    }, 600);
  }, []);

  const mutate = useCallback(
    (fn: (d: ProjectData) => void) => {
      setData((prev) => {
        if (!prev) return prev;
        const next: ProjectData = structuredClone(prev);
        fn(next);
        // Citation backend stays consistent with the papers list on every change.
        next.citations = syncCitations(next.project.id, next.papers, next.citations);
        return next;
      });
      scheduleSave();
    },
    [scheduleSave],
  );

  const openProject = useCallback(async (id: string) => {
    const d = await ipc.projects.open(id);
    if (d) {
      setData(d);
      setReaderPaperId(null);
      setView('library');
    }
  }, []);

  const createProject = useCallback(
    async (name: string) => {
      const d = await ipc.projects.create(name);
      await refreshProjects();
      setData(d);
      setView('library');
    },
    [refreshProjects],
  );

  const openPaper = useCallback((paperId: string, page?: number) => {
    setReaderPaperId(paperId);
    setReaderTargetPage(page ?? null);
    setView('reader');
  }, []);

  const value = useMemo<StoreShape>(
    () => ({
      settings,
      setSettings,
      projects,
      refreshProjects,
      data,
      openProject,
      createProject,
      mutate,
      view,
      setView,
      readerPaperId,
      openPaper,
      readerTargetPage,
      toasts,
      toast,
      busy,
      setBusy,
    }),
    [
      settings,
      setSettings,
      projects,
      refreshProjects,
      data,
      openProject,
      createProject,
      mutate,
      view,
      readerPaperId,
      openPaper,
      readerTargetPage,
      toasts,
      toast,
      busy,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
