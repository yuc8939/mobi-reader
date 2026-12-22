// book-loader.js — MOBI parsing pipeline (pure Node; NO electron require).
// Extracted from main.js so the parse chain can run outside the app shell:
// open() does initMobiFile + metadata/spine/toc, getChapter()/anchorAt() serve
// per-chapter HTML with localized inline-resource paths. main.js is a thin
// shell that delegates to this module and keeps currentBook.

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { initMobiFile, initKf8File } = require('@lingo-reader/mobi-parser');

// .azw3/.az4 (case-insensitive) are the KF8/AZW3 container extensions.
function isKf8Ext(p) {
  const ext = path.extname(String(p)).toLowerCase();
  return ext === '.azw3' || ext === '.az4';
}

// ---------- inline resources (footnote glyphs, formula symbols) ----------
// The parser saves resources to local files and leaves absolute "D:\..." paths in the
// HTML; the renderer cannot load those. We rewrite them to `mobi-res://` URLs served
// on demand by the main process (protocol handler in whenReady). This keeps the HTML
// payload small — one chapter can reference a single tiny glyph 700+ times.
const MIME_BY_EXT = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  svg: 'image/svg+xml', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
};
// Matches absolute local paths only (Windows "D:\..." or "/..."); leaves data:/blob:/relative alone.
const ABS_PATH_ATTR = /(src|href)="((?:[A-Za-z]:)?[\\/][^"]+)"/g;

// key    = the book's shelf key (sha1-16 of the resolved source path) — also the
//          mobi-res:// URL host, and the subdirectory name under RES_DIR.
// resBase = that per-book resource directory itself (RES_DIR/key); the parser
//          already wrote this book's resources into it during open().
function localizeAssets(html, key, resBase) {
  if (!html || !key || !resBase) return html;
  return html.replace(ABS_PATH_ATTR, (m, attr, p) => {
    const file = path.basename(p.replace(/\\/g, '/'));
    if (!file || file === p) return m;
    const target = path.resolve(resBase, file);
    if (!target.startsWith(resBase + path.sep)) return m;
    if (!fs.existsSync(target)) return m;
    return attr + '="mobi-res://' + key + '/' + encodeURIComponent(file) + '"';
  });
}

// ---------- active-book context (set by open(); read by getChapter()) ----------
let activeKey = null;      // mobi-res:// host for the last opened book
let activeResBase = null;  // per-book resource dir for the last opened book

async function open(filePath, resDir) {
  // Entry selection by extension first; for other extensions a legacy open is
  // followed by an isKf8 sniff (KF8 content sometimes ships in .mobi files).
  let book = null;
  let mode = 'legacy';
  if (isKf8Ext(filePath)) {
    try {
      book = await initKf8File(filePath, resDir);
      mode = 'kf8';
    } catch (e) {
      // Misnamed legacy file: fall back to the legacy reader.
      book = await initMobiFile(filePath, resDir);
    }
  } else {
    book = await initMobiFile(filePath, resDir);
    if (book && book.mobiFile && book.mobiFile.isKf8) {
      try {
        const kf8 = await initKf8File(filePath, resDir);
        if (typeof book.destroy === 'function') book.destroy(); // release legacy handle
        book = kf8;
        mode = 'kf8';
      } catch (e) {
        // KF8 re-open failed: keep the still-live legacy object.
      }
    }
  }

  activeKey = crypto.createHash('sha1').update(path.resolve(filePath)).digest('hex').slice(0, 16);
  activeResBase = resDir;

  const meta = book.getMetadata() || {};
  const spine = book.getSpine() || [];
  let toc = [];
  try { toc = book.getToc() || []; } catch (e) { /* optional */ }

  // KF8 spine entries are {id, skel, frags, fragEnd, length, totalLength} — no
  // .text/.start/.end. Normalize both shapes to a flat id/index/start/end/size
  // with no undefined fields; anchorAt() reads the raw spine and is untouched.
  const kf8Mode = mode === 'kf8';
  const spineMeta = spine.map((s, i) => kf8Mode
    ? { id: s.id, index: i, start: 0, end: s.length ?? 0, size: s.length ?? 0 }
    : { id: s.id, index: i, start: s.start ?? 0, end: s.end ?? 0, size: s.size ?? 0 });

  return { book, meta, spine: spineMeta, toc, mode };
}

function getChapter(book, id, filepos) {
  if (!book) return { ok: false, error: 'no book open' };
  try {
    const ch = book.loadChapter(String(id));
    if (!ch) return { ok: false, error: 'chapter not found: ' + id };
    // KF8 loadChapter() returns css as [{id, href=absolute path}] (no <link> in the
    // chapter HTML); read each file back and hand the renderer inline text. A
    // missing/unreadable file is skipped, never thrown. Legacy books pass their
    // css through untouched (currently []). Shape-based: .href without .text.
    const rawCss = ch.css || [];
    const css = rawCss.map(entry => {
      if (!entry || typeof entry.href !== 'string' || typeof entry.text === 'string') return entry;
      try {
        return { id: entry.id, text: fs.readFileSync(entry.href, 'utf8') };
      } catch (e) {
        return null; // file missing or unreadable — skip this entry
      }
    }).filter(Boolean);
    const out = { ok: true, html: localizeAssets(ch.html || '', activeKey, activeResBase), css };
    if (filepos) {
      const a = anchorAt(book, id, +filepos);
      if (a) { out.anchor = a.text; out.anchorBefore = a.before; out.hint = a.hint; }
    }
    return out;
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
}

// filepos is a byte offset into the chapter's RAW source (the spine `text`,
// which still carries recindex attrs), NOT into the loaded HTML — so a
// byte-fraction of the rendered chapter is not a reliable visual proxy.
// Instead: convert the byte offset to a char index in the raw text and
// extract a short visible anchor (the text right after it) for the renderer
// to locate in the rendered DOM. Returns { text, before, hint } or null.
function anchorAt(book, id, filepos) {
  const spine = book.getSpine() || [];
  const s = spine.find(x => String(x.id) === String(id));
  if (!s || !s.text) return null;
  const raw = s.text;
  const rawBytes = Buffer.byteLength(raw, 'utf8');
  const off = filepos - s.start;
  if (off < 0 || off > rawBytes) return null;
  let bytes = 0, c = 0;
  while (c < raw.length && bytes < off) {
    const cc = raw.charCodeAt(c);
    bytes += cc < 0x80 ? 1 : cc < 0x800 ? 2 : (cc >= 0xd800 && cc < 0xdc00) ? 4 : 3;
    c++;
  }
  // If we landed INSIDE a tag, snap forward to just after its '>'; the anchor
  // before-text must end at the tag's opening '<' so no attribute junk leaks in.
  let ins = c, tagStart = -1;
  const pre = raw.slice(Math.max(0, c - 300), c);
  if (pre.lastIndexOf('<') > pre.lastIndexOf('>')) {
    tagStart = c - pre.length + pre.lastIndexOf('<');
    const gt = raw.indexOf('>', c);
    if (gt >= 0) ins = gt + 1;
  }
  const anchorEnd = tagStart >= 0 ? tagStart : c;
  const visible = (str) => str
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n))
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ').trim();
  const before = visible(raw.slice(Math.max(0, anchorEnd - 500), anchorEnd)).slice(-16);
  const after = visible(raw.slice(ins, ins + 800)).slice(0, 24);
  if (!after && !before) return null;
  return { text: after || before, before, hint: rawBytes > 0 ? off / rawBytes : 0 };
}

// ---------- drop-target selection (pure; no fs access) ----------
const BOOK_EXTS = ['mobi', 'azw', 'azw3', 'prc'];

function isBookFile(p) {
  if (typeof p !== 'string' || !p) return false;
  const ext = path.extname(String(p)).toLowerCase().replace(/^\./, '');
  return BOOK_EXTS.includes(ext);
}

// Normalize a drop payload to book paths and pick the first valid one.
function selectDropTarget(paths) {
  const list = (Array.isArray(paths) ? paths : [])
    .map((p) => String(p))
    .filter((p) => p !== '' && typeof p === 'string');
  if (!list.length) return { ok: false, reason: 'empty' };
  for (const p of list) {
    if (isBookFile(p)) return { ok: true, path: p };
  }
  return { ok: false, reason: 'bad-ext', names: list.map((p) => path.basename(String(p))) };
}

// ---------- directory scan for "open dir" import (pure fs; deterministic) ----------
// Recursive walk of the WHOLE tree — every subdirectory is descended into. No
// depth cap: the walk is an iterative explicit stack (not function recursion),
// so arbitrary depth costs O(depth) memory and carries no call-stack risk.
// Hidden dot-prefixed names (.xxx.mobi, .DS_Store, .git/…) are skipped at EVERY
// level — a dot dir's entire subtree is pruned; extension filter reuses
// isBookFile (case-insensitive). Reparse points (symlinks/junctions) are NEVER
// followed: traversal keys off Dirent types only and never statSync/lstat/follow,
// so a reparse point — which reports isDirectory()=false AND isFile()=false —
// is excluded from both the file and directory paths (no cycles, no escape past
// the scan root, broken links never throw). All collected absolute paths are
// sorted once, ascending (code-unit order → platform-independent determinism);
// absolute paths returned.
// Error style mirrors selectDropTarget: {ok:false, reason:'no-such-path'|'not-a-directory', path}.
function scanDirForBooks(dirPath) {
  const p = String(dirPath);
  let st;
  try {
    st = fs.statSync(p); // follows symlinks at the ROOT only: a symlinked directory still counts
  } catch (e) {
    return { ok: false, reason: 'no-such-path', path: p };
  }
  if (!st.isDirectory()) return { ok: false, reason: 'not-a-directory', path: p };
  let entries;
  try {
    entries = fs.readdirSync(p, { withFileTypes: true });
  } catch (e) {
    // stat passed but readdir failed (race / platform quirk): classify by code.
    return { ok: false, reason: e && e.code === 'ENOTDIR' ? 'not-a-directory' : 'no-such-path', path: p };
  }
  const base = path.resolve(p);
  const files = [];
  const stack = [base]; // iterative explicit stack — no recursion, no depth cap
  while (stack.length) {
    const cur = stack.pop();
    let level;
    try {
      level = fs.readdirSync(cur, { withFileTypes: true });
    } catch (e) {
      // A nested dir became unreadable mid-walk (permissions/race): skip that
      // subtree instead of aborting the whole batch — same per-item failure
      // tolerance as importTopLevelBooks. No test pin: plain-node Windows cannot
      // reliably manufacture an EACCES subdir.
      continue;
    }
    for (const d of level) {
      if (/^\./.test(d.name)) continue; // hidden dot-prefixed names — pruned at every level
      const full = path.join(cur, d.name);
      if (d.isFile()) {
        if (isBookFile(d.name)) files.push(full); // case-insensitive extension filter (shared with drop/dialog)
      } else if (d.isDirectory()) {
        stack.push(full); // descend; reparse points have neither bit set → never followed
      }
    }
  }
  files.sort(); // one flat code-unit sort over the whole cross-level list
  return { ok: true, files };
}

// macrotask yield: let the event loop service IPC/timers between books.
const yieldToEventLoop = () => new Promise((r) => setImmediate(r));

// Sequential top-level import orchestrator (pure Node; main injects its store).
// Yields to the event loop BEFORE each file so a batch never holds the loop:
// every await in the ingest chain resolves via microtasks only, and without
// this explicit macrotask boundary the whole directory scan runs as one
// uninterrupted sync+microtask stretch (probe-verified: 0 interleaved turns).
async function importTopLevelBooks(dirPath, files, { registerBook, existingKeys, keyOf }) {
  let added = 0;
  let skippedExisting = 0;
  const failed = [];
  for (const fp of files) {
    await yieldToEventLoop();   // one macrotask boundary per file — the non-blocking contract
    if (existingKeys.has(keyOf(fp))) { skippedExisting++; continue; }
    try {
      await registerBook(fp);
      existingKeys.add(keyOf(fp));
      added++;
    } catch (e) {
      failed.push({ path: fp, error: String(e && e.message || e) });
    }
  }
  return { ok: true, dir: dirPath, total: files.length, added, skippedExisting, failed };
}

module.exports = { open, getChapter, localizeAssets, anchorAt, MIME_BY_EXT, BOOK_EXTS, isBookFile, selectDropTarget, scanDirForBooks, yieldToEventLoop, importTopLevelBooks };
