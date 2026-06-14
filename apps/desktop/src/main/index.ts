import { app, BrowserWindow, ipcMain, dialog, protocol, net, shell } from 'electron';
import path from 'path';
import { promises as fs, watch } from 'fs';
import { pathToFileURL } from 'url';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  AI_TOOLS,
  AiToolName,
  AppSettings,
  ProjectData,
  complete,
  pickSlot,
} from '@paperdeck/core';
import {
  initStore,
  loadSettings,
  saveSettings,
  listProjects,
  loadProject,
  saveProject,
  createProject,
  deleteProject,
  readSpec,
  writeSpec,
  inboxDir,
} from './store.js';
import {
  addArxivPaper,
  ingestInbox,
  paperFromPdfPath,
  readLatexMain,
  scanFolderForPdfs,
} from './ingest.js';
import { imageSearch, webSearch, wikiSummary, youtubeSearch } from './search.js';

/**
 * Local PDFs are served over the privileged paperfile:// scheme so the
 * renderer (and pdf.js fetch) can stream them without disabling webSecurity.
 */
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'paperfile',
    privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true },
  },
]);

const execFileAsync = promisify(execFile);

let win: BrowserWindow | null = null;
let settings: AppSettings;

/** Where generated audiobook audio files live. */
function audiobookDir(): string {
  return path.join(app.getPath('userData'), 'audiobooks');
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1480,
    height: 940,
    title: 'PaperDeck',
    backgroundColor: '#14151a',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: false,
    },
  });
  win.on('closed', () => (win = null));
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
}

function watchInbox(): void {
  try {
    watch(inboxDir(), { persistent: false }, () => {
      win?.webContents.send('inbox:changed');
    });
  } catch {
    /* inbox dir may not exist yet on first run */
  }
}

app.whenReady().then(async () => {
  await initStore();
  settings = await loadSettings();

  protocol.handle('paperfile', (req) => {
    const u = new URL(req.url);
    const filePath = decodeURIComponent(u.pathname);
    return net.fetch(pathToFileURL(filePath).toString());
  });

  registerIpc();
  createWindow();
  watchInbox();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

function registerIpc(): void {
  /* ---------- settings ---------- */
  ipcMain.handle('settings:get', () => settings);
  ipcMain.handle('settings:set', async (_e, s: AppSettings) => {
    settings = s;
    await saveSettings(s);
  });

  /* ---------- projects ---------- */
  ipcMain.handle('projects:list', () => listProjects());
  ipcMain.handle('project:open', (_e, id: string) => loadProject(id));
  ipcMain.handle('project:create', (_e, name: string) => createProject(name));
  ipcMain.handle('project:save', (_e, data: ProjectData) => saveProject(data));
  ipcMain.handle('project:delete', (_e, id: string) => deleteProject(id));

  /* ---------- import ---------- */
  ipcMain.handle('dialog:pickFolder', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('dialog:pickPdfs', async () => {
    const r = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('dialog:saveFile', async (_e, defaultName: string, content: string) => {
    const r = await dialog.showSaveDialog({ defaultPath: defaultName });
    if (r.canceled || !r.filePath) return null;
    await fs.writeFile(r.filePath, content, 'utf8');
    return r.filePath;
  });
  ipcMain.handle('dialog:savePdf', async (_e, defaultName: string, html: string) => {
    const r = await dialog.showSaveDialog({ defaultPath: defaultName });
    if (r.canceled || !r.filePath) return null;
    // Render the supplied HTML in an offscreen window, then print it to PDF.
    const offscreen = new BrowserWindow({
      show: false,
      webPreferences: { offscreen: true, sandbox: true },
    });
    try {
      await offscreen.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
      // Give web fonts / KaTeX a beat to lay out before snapshotting.
      await new Promise((res) => setTimeout(res, 250));
      const pdf = await offscreen.webContents.printToPDF({
        printBackground: true,
        margins: { marginType: 'default' },
      });
      await fs.writeFile(r.filePath, pdf);
      return r.filePath;
    } finally {
      offscreen.destroy();
    }
  });
  ipcMain.handle(
    'import:folder',
    async (_e, projectId: string, folder: string, from: 'folder' | 'zotero' | 'preview') => {
      const pdfs = await scanFolderForPdfs(folder);
      return pdfs.map((p) => paperFromPdfPath(projectId, p, from));
    },
  );
  ipcMain.handle('import:files', (_e, projectId: string, files: string[]) =>
    files.map((f) => paperFromPdfPath(projectId, f, 'preview')),
  );
  ipcMain.handle('arxiv:add', (_e, projectId: string, idOrUrl: string) =>
    addArxivPaper(projectId, idOrUrl),
  );
  ipcMain.handle('inbox:ingest', (_e, projectId: string) => ingestInbox(projectId));
  ipcMain.handle('latex:readMain', (_e, latexDir: string) => readLatexMain(latexDir));
  ipcMain.handle('latex:listFiles', async (_e, latexDir: string) => {
    const files = await fs.readdir(latexDir).catch(() => [] as string[]);
    return files.filter((f) => f.endsWith('.tex') || f.endsWith('.bib'));
  });
  ipcMain.handle('latex:readFile', (_e, latexDir: string, name: string) =>
    fs.readFile(path.join(latexDir, path.basename(name)), 'utf8'),
  );

  /* ---------- AI (modular tools, routed per effort level) ---------- */
  ipcMain.handle('ai:run', async (_e, tool: AiToolName, prompt: string) => {
    const def = AI_TOOLS[tool];
    const slot = pickSlot(settings.models, def.effort);
    return complete(slot, { system: def.system, prompt, maxTokens: 4096 });
  });

  /* ---------- search providers ---------- */
  ipcMain.handle('search:web', (_e, q: string) => webSearch(q));
  ipcMain.handle('search:images', (_e, q: string) => imageSearch(q));
  ipcMain.handle('search:wiki', (_e, title: string) => wikiSummary(title));
  ipcMain.handle('search:youtube', (_e, q: string) => youtubeSearch(q));

  /* ---------- specs ---------- */
  ipcMain.handle('spec:read', (_e, kind: 'flashcards' | 'quiz') => readSpec(kind));
  ipcMain.handle('spec:write', (_e, kind: 'flashcards' | 'quiz', content: string) =>
    writeSpec(kind, content),
  );

  /* ---------- linked code folder ---------- */
  ipcMain.handle('code:list', async (_e, folder: string) => {
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
    return entries
      .filter((e) => e.isFile() && /\.(py|c|rs|cpp|ipynb|js|ts|h|hpp)$/.test(e.name))
      .map((e) => e.name);
  });
  ipcMain.handle('code:read', (_e, folder: string, name: string) =>
    fs.readFile(path.join(folder, path.basename(name)), 'utf8'),
  );
  ipcMain.handle('code:append', async (_e, folder: string, name: string, code: string) => {
    const file = path.join(folder, path.basename(name));
    let existing = '';
    try {
      existing = await fs.readFile(file, 'utf8');
    } catch {
      /* new file */
    }
    const sep = existing && !existing.endsWith('\n') ? '\n\n' : existing ? '\n' : '';
    await fs.writeFile(file, existing + sep + code + '\n', 'utf8');
    return file;
  });

  /* ---------- text-to-speech (macOS `say`) ---------- */
  ipcMain.handle('tts:voices', async () => {
    if (process.platform !== 'darwin') return [] as { name: string; locale: string }[];
    try {
      const { stdout } = await execFileAsync('say', ['-v', '?']);
      return stdout
        .split('\n')
        .map((line) => {
          // Format: "Samantha           en_US    # comment"
          const m = line.match(/^(.+?)\s{2,}([a-z]{2}_[A-Z]{2})/);
          return m ? { name: m[1].trim(), locale: m[2] } : null;
        })
        .filter((v): v is { name: string; locale: string } => !!v);
    } catch {
      return [] as { name: string; locale: string }[];
    }
  });
  // Synthesize one audio segment to an m4a file and return its absolute path.
  ipcMain.handle('tts:speak', async (_e, key: string, text: string, voice: string) => {
    if (process.platform !== 'darwin') throw new Error('Audiobook TTS requires macOS');
    await fs.mkdir(audiobookDir(), { recursive: true });
    const out = path.join(audiobookDir(), `${key}.m4a`);
    const args = ['-o', out, '--file-format=m4af', '--data-format=aac'];
    if (voice) args.push('-v', voice);
    // Feed text via stdin-free temp file to avoid argv length limits.
    const txt = path.join(audiobookDir(), `${key}.txt`);
    await fs.writeFile(txt, text, 'utf8');
    args.push('-f', txt);
    await execFileAsync('say', args, { maxBuffer: 64 * 1024 * 1024 });
    await fs.rm(txt, { force: true });
    return out;
  });

  /* ---------- misc ---------- */
  ipcMain.handle('shell:open', (_e, target: string) => shell.openExternal(target));
  ipcMain.handle('shell:reveal', (_e, p: string) => shell.showItemInFolder(p));
  ipcMain.handle('app:paths', () => ({ inbox: inboxDir() }));
}
