// main.js — Electron main process
// Thin shell over book-loader.js (the MOBI parse chain) and the library store.
// Serves metadata + per-chapter HTML to the renderer over IPC, and manages the
// library (shelf): book records, persistent covers, reading position.
const { app, BrowserWindow, ipcMain, dialog, protocol, shell, screen, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bookLoader = require('./book-loader');

// ---------- interface language (locale packs shared with the renderer) ----------
// The packs are UMD: requiring them populates globalThis.I18N_PACKS. Default is
// zh-CN; the renderer sends its actual choice via 'ui:set-lang' at startup and on
// every change, so dialogs/tray follow the interface language live.
require('./locales/zh-CN');
require('./locales/en-US');
let uiLang = 'zh-CN';
function t(key) {
  const packs = globalThis.I18N_PACKS || {};
  const args = Array.prototype.slice.call(arguments, 1);
  let s = (packs[uiLang] || {})[key];
  if (s == null && uiLang !== 'zh-CN') s = (packs['zh-CN'] || {})[key];
  if (s == null) return key;
  for (let i = 0; i < args.length; i++) {
    s = s.split('{' + i + '}').join(String(args[i]));
  }
  return s;
}

// In headless / remote / CI sessions the GPU compositor can block app 'ready'.
// Disabling hardware acceleration makes startup deterministic here (harmless otherwise).
try { app.disableHardwareAcceleration(); } catch (e) { /* ignore */ }
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');
// NOTE: do NOT add 'disable-software-rasterizer' — it blanks capturePage in headless sessions.

// Custom scheme that serves a book's inline resources (footnote glyphs, formula
// symbols) on demand. Must be declared before 'ready'.
try {
  protocol.registerSchemesAsPrivileged([{
    scheme: 'mobi-res',
    privileges: { secure: true, corsEnabled: true, supportFetchAPI: true },
  }]);
} catch (e) { /* already registered */ }

let win = null;
let currentBook = null;   // live Mobi instance (from book-loader.open)
// PLAN TWO: the window is a STATIC fullscreen transparent canvas. It is
// created ONCE at display size and never moved or resized again, so normal mode
// vs zen mode are just two CSS states of the SAME renderer — no geometry
// mutation calls, no capturePage snapshotting, no landing signals. The F11 toggle is owned
// entirely by renderer.js; main holds no zen state (isFullScreen() is also
// unreliable on Windows + Electron 28 — another reason not to ask it).

// ---------- persistent storage (library / covers / per-book resources) ----------
const DATA_DIR = path.join(app.getPath('userData'), 'mobi-reader');
const LIB_FILE = path.join(DATA_DIR, 'library.json');
const COVERS_DIR = path.join(DATA_DIR, 'covers');
const RES_DIR = path.join(DATA_DIR, 'res');
function ensureDirs() {
  for (const d of [DATA_DIR, COVERS_DIR, RES_DIR]) {
    try { fs.mkdirSync(d, { recursive: true }); } catch (e) { /* ignore */ }
  }
}
const bookKey = (p) => crypto.createHash('sha1').update(path.resolve(p)).digest('hex').slice(0, 16);

function loadLibrary() {
  try { return JSON.parse(fs.readFileSync(LIB_FILE, 'utf8')); } catch (e) { return []; }
}
function saveLibrary(list) {
  ensureDirs();
  try { fs.writeFileSync(LIB_FILE, JSON.stringify(list, null, 1)); } catch (e) { /* ignore */ }
}
function coverFileFor(key) {
  for (const ext of ['.jpg', '.jpeg', '.png', '.gif']) {
    const f = path.join(COVERS_DIR, key + ext);
    if (fs.existsSync(f)) return f;
  }
  return null;
}
function coverDataUrlFor(key) {
  const f = coverFileFor(key);
  if (!f) return null;
  const ext = path.extname(f).slice(1).toLowerCase();
  const mime = ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
  try { return 'data:' + mime + ';base64,' + fs.readFileSync(f).toString('base64'); } catch (e) { return null; }
}
function upsertLibraryEntry(entry) {
  const list = loadLibrary();
  const i = list.findIndex(b => b.path === entry.path);
  if (i >= 0) list[i] = Object.assign(list[i], entry);
  else list.push(entry);
  saveLibrary(list);
}
function removeLibraryEntry(p) {
  const list = loadLibrary().filter(b => b.path !== p);
  saveLibrary(list);
  const key = bookKey(p);
  for (const ext of ['.jpg', '.jpeg', '.png', '.gif']) {
    try { fs.unlinkSync(path.join(COVERS_DIR, key + ext)); } catch (e) { /* ignore */ }
  }
  try { fs.rmSync(path.join(RES_DIR, key), { recursive: true, force: true }); } catch (e) { /* ignore */ }
}

// ---------- book lifecycle ----------
function closeBook() {
  try { if (currentBook) currentBook.destroy(); } catch (e) { /* ignore */ }
  currentBook = null;
}

// The "ingest" half of opening a book: parse via book-loader, persist the cover,
// upsert the shelf entry. Returns the live parser handle under `book` plus the
// payload fields openBook() serves over IPC (field-for-field). It does NOT touch
// currentBook — the caller decides what to do with the returned handle.
async function ingestBook(filePath) {
  ensureDirs();
  const key = bookKey(filePath);
  const resDir = path.join(RES_DIR, key);
  fs.mkdirSync(resDir, { recursive: true });

  // Parse chain lives in book-loader (pure Node): initMobiFile + metadata/spine/toc.
  const loaded = await bookLoader.open(filePath, resDir);
  const book = loaded.book;

  const meta = loaded.meta;
  const spineMeta = loaded.spine;
  const toc = loaded.toc;
  const title = meta.title || path.basename(filePath);
  const author = Array.isArray(meta.author) ? meta.author[0] : (meta.author || '');

  // --- persistent cover (destroy() deletes the parser's temp files, so copy now) ---
  let coverSaved = false;
  try {
    const coverPath = book.getCoverImage();
    if (coverPath && fs.existsSync(coverPath)) {
      const ext = path.extname(coverPath).slice(1).toLowerCase() || 'jpg';
      fs.copyFileSync(coverPath, path.join(COVERS_DIR, key + '.' + ext));
      coverSaved = true;
    }
  } catch (e) { /* no cover */ }

  // --- record / update the shelf entry (keep existing position if any) ---
  const existing = loadLibrary().find(b => b.path === filePath);
  upsertLibraryEntry({
    path: filePath,
    title,
    author,
    lastOpened: Date.now(),
    chapter: (existing && typeof existing.chapter === 'number') ? existing.chapter : 0,
    frac: (existing && typeof existing.frac === 'number') ? existing.frac : 0,
  });

  return {
    book,
    meta,
    ok: true,
    path: filePath,
    title,
    author,
    language: meta.language || '',
    chapterCount: spineMeta.length,
    spine: spineMeta,
    mode: loaded.mode,
    toc: (toc || []).map(t => ({ label: t.label, href: t.href || '' })),
    cover: coverSaved || !!coverFileFor(key) ? coverDataUrlFor(key) : null,
    chapter: (existing && typeof existing.chapter === 'number') ? existing.chapter : 0,
    frac: (existing && typeof existing.frac === 'number') ? existing.frac : 0,
  };
}

async function openBook(filePath) {
  closeBook();
  const r = await ingestBook(filePath);
  currentBook = r.book;
  // Payload is field-for-field identical to the pre-refactor return value.
  return {
    ok: true,
    path: r.path,
    title: r.title,
    author: r.author,
    language: r.language,
    chapterCount: r.chapterCount,
    spine: r.spine,
    mode: r.mode,
    toc: r.toc,
    cover: r.cover,
    chapter: r.chapter,
    frac: r.frac,
  };
}

// Register a book on the shelf WITHOUT touching currentBook (directory import):
// ingest (parse + persist cover + upsert), then release the parser handle. The
// cover is already on disk by this point, so destroying has no side effects.
async function registerBook(filePath) {
  const r = await ingestBook(filePath);
  try { if (r.book && typeof r.book.destroy === 'function') r.book.destroy(); } catch (e) { /* ignore */ }
}

function createWindow() {
  // PLAN TWO — the window is created ONCE at full-display size and never moves
  // or resizes again (zero geometry calls for life: no bounds/position/size). NORMAL
  // MODE: the device (#app) floats in the MIDDLE of this transparent canvas,
  // positioned/sized by --dev-* CSS variables; everything else is click-through
  // to the desktop (setIgnoreMouseEvents + forward — see window:set-ignore-
  // mouse below). ZEN MODE (F11): pure renderer state — #zen-bg expands over
  // the whole canvas with a CSS transition. Because the window bounds and the
  // device's screen coordinates never change, a mode switch is one GPU commit
  // in the same render process: a jump/flicker is physically impossible.
  const disp = (() => { try { return screen.getPrimaryDisplay().bounds; } catch (e) { return { x: 0, y: 0, width: 1920, height: 1080 }; } })();
  win = new BrowserWindow({
    x: disp.x,
    y: disp.y,
    width: disp.width,
    height: disp.height,
    useContentSize: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    title: 'PaperWhite Reader',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // Tray app: this window spends its life minimized / behind other windows.
      // With throttling ON Chromium STOPS producing frames while occluded/minimized,
      // which halts requestAnimationFrame callbacks AND ResizeObserver delivery —
      // the renderer's repagination triggers (RO on #page/#page-content) would then
      // never fire for height changes made while hidden, and settleAndSnap's frame-
      // yield await could stall until the window reappeared. Keep frames alive so a
      // device resize or restore settles deterministically. No render loop runs
      // continuously (nothing animates when idle), so the cost is near zero.
      backgroundThrottling: false,
    },
  });
  // Start click-through (normal mode): the pointer is unknown until the first
  // forwarded mousemove, and with forward:true Chromium still receives mouse
  // moves while ignoring — so the renderer re-arms capture the moment the
  // cursor enters the device.
  try { win.setIgnoreMouseEvents(true, { forward: true }); } catch (e) { /* ignore */ }
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('closed', () => { win = null; });

  // F11 = zen mode. The RENDERER owns it entirely (renderer.js keydown ->
  // local CSS state change; no IPC at all). Main must NOT add its own input
  // hook for F11 — a second flip would double-toggle.

  const cliFile = cliFilePath();
  if (cliFile) {
    win.webContents.once('did-finish-load', async () => {
      try {
        const res = await openBook(cliFile);
        if (!res || !res.ok) {
          win.webContents.send('book:auto-open-error', (res && res.error) || 'open failed');
          return;
        }
        win.webContents.send('book:auto-open', res);
      } catch (e) {
        win.webContents.send('book:auto-open-error', String(e && e.message || e));
      }
    });
  }
}

// Accept a file path passed on the command line: `electron . book.mobi`
function cliFilePath() {
  for (const a of process.argv.slice(1)) {
    if (a && /\.(mobi|azw3?|prc)$/i.test(a) && fs.existsSync(a)) return path.resolve(a);
  }
  return null;
}

// ---- IPC ----
ipcMain.handle('dialog:open', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Open MOBI book',
    filters: [{ name: 'MOBI / Kindle', extensions: ['mobi', 'azw', 'azw3', 'prc'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('dialog:open-dir', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: t('main.dialog.openDir'),
    properties: ['openDirectory'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('book:open', async (_e, filePath) => {
  try { return await openBook(filePath); }
  catch (e) { return { ok: false, error: String(e && e.message || e) }; }
});

ipcMain.handle('book:drop', (_e, paths) => bookLoader.selectDropTarget(paths));

ipcMain.handle('book:chapter', (_e, id, filepos) => bookLoader.getChapter(currentBook, id, filepos));

// Resolve a TOC href (kindle:pos / filepos:) to a chapter id + CSS selector.
ipcMain.handle('book:href', (_e, href) => {
  if (!currentBook) return { ok: false, error: 'no book open' };
  try {
    const r = currentBook.resolveHref(href);
    if (r && r.id != null) return { ok: true, id: r.id, selector: r.selector || '' };
    return { ok: false, error: 'href not resolved: ' + href };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
});
ipcMain.handle('book:close', () => { closeBook(); return { ok: true }; });

// ---- library ----
ipcMain.handle('library:get', () => {
  const list = loadLibrary()
    .map(b => Object.assign({}, b, {
      cover: coverDataUrlFor(bookKey(b.path)),
    }))
    .sort((a, b) => (b.lastOpened || 0) - (a.lastOpened || 0));
  return { ok: true, books: list };
});

// "打开目录" import (S2): recursively scan the whole directory tree for supported
// formats and add every book not already on the shelf. Sequential; one bad file never aborts
// the batch ({path, error} lands in failed[]). Never touches currentBook — each
// book is registered via registerBook() (ingest + destroy handle).
ipcMain.handle('library:add-dir', async (_e, dir) => {
  if (typeof dir !== 'string' || !dir) return { ok: false, error: t('main.err.missingDirParam') };
  let st = null;
  try { st = fs.statSync(dir); } catch (e) { /* missing/unreadable */ }
  if (!fs.existsSync(dir) || !st || !st.isDirectory()) {
    return { ok: false, dir, error: t('main.err.dirUnreadable') };
  }

  const scan = bookLoader.scanDirForBooks(dir);
  if (!scan.ok) {
    return { ok: false, dir, error: scan.reason === 'not-a-directory' ? t('main.err.notADirectory') : t('main.err.cannotReadDir') };
  }

  // Dedup pre-check by shelf key (sha1 of the resolved path — same identity as
  // covers/res dirs): books already on the shelf are skipped WITHOUT re-parsing
  // and without touching their lastOpened/position.
  const existingKeys = new Set(loadLibrary().map(b => bookKey(b.path)));
  return await bookLoader.importTopLevelBooks(dir, scan.files, { registerBook, existingKeys, keyOf: bookKey });
});

ipcMain.handle('library:remove', (_e, p) => {
  removeLibraryEntry(p);
  return { ok: true };
});

// Shelf-card right-click menu: "另存为…" — copy the ORIGINAL book file to a
// location chosen in the native save dialog (the shelf entry and the original
// are left untouched).
ipcMain.handle('library:save-as', async (_e, p) => {
  if (!p || !fs.existsSync(p)) return { ok: false, error: t('main.err.fileMissing') };
  const res = await dialog.showSaveDialog(win, {
    title: t('main.dialog.saveAs'),
    defaultPath: path.basename(p),
    filters: [
      { name: 'MOBI / Kindle', extensions: ['mobi', 'azw', 'azw3', 'prc'] },
      { name: t('main.dialog.allFiles'), extensions: ['*'] },
    ],
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
    fs.copyFileSync(p, res.filePath);
    return { ok: true, out: res.filePath };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
});

// "打开所在目录" — open the system file browser with the original file selected.
ipcMain.handle('library:reveal', (_e, p) => {
  if (!p) return { ok: false, error: t('main.err.missingFilePath') };
  try {
    shell.showItemInFolder(p);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
});

function savePositionEntry(entry) {
  if (!entry || !entry.path) return;
  upsertLibraryEntry({
    path: entry.path,
    chapter: (typeof entry.chapter === 'number') ? Math.max(0, entry.chapter) : 0,
    frac: (typeof entry.frac === 'number') ? Math.max(0, Math.min(1, entry.frac)) : 0,
    lastOpened: Date.now(),
  });
}
ipcMain.handle('library:save', (_e, entry) => {
  savePositionEntry(entry);
  return { ok: true };
});
// fire-and-forget variant, used on window close (must not block shutdown)
ipcMain.on('library:flush', (_e, entry) => {
  savePositionEntry(entry);
});

// Window frame — PLAN TWO. The window is a static fullscreen transparent
// canvas and NEVER moves or resizes, so there is no drag/resize IPC and no
// zen-toggle IPC: normal mode vs zen are CSS states inside the renderer only.
// The ONE window-level thing left is click-through (normal mode): the renderer
// tracks where the cursor is (forwarded mousemoves) and asks main to set or
// clear ignore-mouse so clicks on transparent areas fall through to the
// desktop while the device itself stays interactive. forward:true keeps mouse
// moves flowing into the page even while ignoring — that is how the renderer
// knows when the cursor re-enters the device and must re-arm capture.
ipcMain.on('window:set-ignore-mouse', (_e, ignore) => {
  if (!win) return;
  try { win.setIgnoreMouseEvents(!!ignore, { forward: true }); } catch (e) { /* ignore */ }
});

// ZEN must cover the Windows taskbar too — Shell_TrayWnd always paints above
// NORMAL windows, even when they span the full display. Topmost (WS_EX_TOPMOST)
// alone proved UNRELIABLE on this transparent layered window: in practice the
// tray still wins z-order. The mechanism that actually hides Shell_TrayWnd is
// OS-level IMMERSIVE FULL SCREEN (setFullScreen) — Windows itself hides the
// taskbar while a window is full screen. Topmost is kept only as a stacking
// safety net under it. Main applies both flags; the renderer decides WHEN
// (enterZen / exit finalize), same pattern as click-through.
ipcMain.on('window:set-always-on-top', (_e, v) => {
  if (!win) return;
  try { win.setAlwaysOnTop(!!v); } catch (e) { /* ignore */ }
});
ipcMain.on('window:set-fullscreen', (_e, v) => {
  if (!win) return;
  try { win.setFullScreen(!!v); } catch (e) { /* ignore */ }
});
ipcMain.on('window:quit', () => { app.quit(); });

// ---------- tray (tasks_3#5): "最小化到托盘" — main owns the Tray; renderer only asks ----------
let tray = null;
const TRAY_ICON_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAARUlEQVR4nGNgGAWjYBRQCLQ1FP4j4+HjAGINHlkOIFZs1AED7gCqOGrUAaMOGHXAqANGHTBgDkDXTG086gCSomMUjAgAAPPf1FhjY0lwAAAAAElFTkSuQmCC';   // 32×32 inline PNG — zero deps, no asset file
function buildTrayMenu() {   // rebuilt on language change so labels follow the interface language
  return Menu.buildFromTemplate([
    { label: t('main.tray.show'), click: () => { if (win) { win.show(); win.focus(); } } },
    { label: t('menu.quit'), click: () => app.quit() },
  ]);
}
function ensureTray() {   // lazy: created on first minimize request
  if (tray) return tray;
  tray = new Tray(nativeImage.createFromDataURL(TRAY_ICON_DATA_URL));
  tray.setToolTip('PaperWhite Reader');
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', () => { if (win) { win.show(); win.focus(); } });   // left click restores the window
  return tray;
}
ipcMain.on('window:minimize', () => { ensureTray(); if (!win) return; try { win.hide(); } catch (e) { /* ignore */ } });

// Renderer language sync: sent at startup and on every settings change.
ipcMain.on('ui:set-lang', (_e, lang) => {
  if (lang !== 'zh-CN' && lang !== 'en-US') return;
  uiLang = lang;
  if (tray) tray.setContextMenu(buildTrayMenu());   // live-update the tray menu if it exists
});

// E-ink flip: capture the current window frame as a dataURL (renderer animates
// a per-pixel transition from this frame to the next).
ipcMain.handle('ui:capture', async () => {
  try {
    const img = await win.webContents.capturePage();
    return img.toDataURL('image/png');
  } catch (e) {
    return null;
  }
});

app.whenReady().then(() => {
  // Serve a book's inline resources over mobi-res://<bookKey>/<file>
  protocol.handle('mobi-res', (req) => {
    try {
      const u = new URL(req.url);
      const key = u.host;
      const file = decodeURIComponent(u.pathname.replace(/^\/+/, ''));
      if (!/^[0-9a-f]{16}$/.test(key) || !file) return new Response('forbidden', { status: 403 });
      const base = path.resolve(RES_DIR, key);
      const target = path.resolve(base, file);
      if (!target.startsWith(base + path.sep)) return new Response('forbidden', { status: 403 });
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return new Response('not found', { status: 404 });
      const ext = path.extname(target).slice(1).toLowerCase();
      const mime = bookLoader.MIME_BY_EXT[ext] || 'application/octet-stream';
      return new Response(fs.readFileSync(target), {
        headers: { 'content-type': mime, 'cache-control': 'public, max-age=31536000' },
      });
    } catch (e) {
      return new Response('error: ' + (e && e.message || e), { status: 500 });
    }
  });

  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { closeBook(); if (process.platform !== 'darwin') app.quit(); });

// Minimal testability export (S2): lets a watchdog script grab the live window.
module.exports = { getWin: () => win };
