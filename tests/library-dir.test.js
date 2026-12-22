// tests/library-dir.test.js — 「打开目录」(open dir) feature, sectioned test file.
//   A 段: scanDirForBooks pure-function direct tests — RECURSIVE full-tree scan of real temp dirs (fs.mkdtempSync), dot-prefixed names skipped at every level.
//   C 段-main: static source pins on main.js (S2: ingest chain + two IPC handlers).
//   B 段: jsdom renderer behavior for #btn-open-dir (createAppEnv, per-test bridge overrides).
//   C 段-preload: static source pins on preload.js's two new bridges.
//   D 段: non-blocking orchestration (real fixture parses + event-loop probe)
//   E 段: renderer 5s progress refresh (jsdom, captured interval)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { test, assert, assertEq } = require('./harness');
const bookLoader = require('../book-loader');

// Same cleanup precedent as books.test: Windows may hold handles briefly; if the dir
// still survives after retries, leave it in %TEMP% rather than failing over cleanup.
async function rmDirSafe(dir) {
  for (let i = 0; i < 10; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch (e) { /* retry */ }
    await new Promise((res) => setTimeout(res, 200));
  }
}

// Element-wise list equality with a readable failure message.
function sameList(actual, expected, msg) {
  assert(Array.isArray(actual), (msg || 'list') + ': actual is not an array: ' + JSON.stringify(actual));
  if (actual.length !== expected.length) {
    throw new Error((msg ? msg + ' — ' : '') + 'length mismatch — actual=' + JSON.stringify(actual)
      + ' expected=' + JSON.stringify(expected));
  }
  for (let i = 0; i < expected.length; i++) {
    assertEq(actual[i], expected[i], (msg || 'list') + ': element ' + i);
  }
}

// A 段: full fixture — top-level books, non-book file, hidden dot-prefixed name, a real
// subdirectory containing e.mobi, and a SUBDIRECTORY literally named x.mobi holding g.mobi.
test('library-dir A1: scanDirForBooks returns exactly ALL book files recursively (dot-prefixed/hidden/non-book skipped), sorted ascending', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-libdir-a-'));
  try {
    for (const f of ['a.mobi', 'B.AZW3', 'c.prc', 'd.txt', '.hidden.mobi']) {
      fs.writeFileSync(path.join(dir, f), 'x');   // d.txt/.hidden.mobi must NOT appear — pinned by the exact sameList below
    }
    fs.mkdirSync(path.join(dir, 'sub'));
    fs.writeFileSync(path.join(dir, 'sub', 'e.mobi'), 'x'); // must be picked up (recursion)
    fs.mkdirSync(path.join(dir, 'x.mobi'));                  // subdir named like a book — treated as a plain dir now
    fs.writeFileSync(path.join(dir, 'x.mobi', 'g.mobi'), 'x'); // its book must be scanned in

    const r = bookLoader.scanDirForBooks(dir);
    assertEq(r.ok, true, 'scan ok flag');
    assert(Array.isArray(r.files), 'files is an array');
    sameList(r.files, [
      path.resolve(dir, 'B.AZW3'),
      path.resolve(dir, 'a.mobi'),
      path.resolve(dir, 'c.prc'),
      path.resolve(dir, 'sub', 'e.mobi'),
      path.resolve(dir, 'x.mobi', 'g.mobi'),
    ],
      'exactly the five book files across all levels (code-unit ascending: B < a < c < s < x)');
  } finally {
    await rmDirSafe(dir);
  }
});

// A 段: empty directory → success with zero files.
test('library-dir A: scanDirForBooks on an empty directory → {ok:true, files:[]}', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-libdir-empty-'));
  try {
    const r = bookLoader.scanDirForBooks(dir);
    assertEq(r.ok, true, 'scan ok flag');
    sameList(r.files || [], [], 'files is empty');
  } finally {
    await rmDirSafe(dir);
  }
});

// A 段: nonexistent path → no-such-path.
test('library-dir A: scanDirForBooks on a missing path → {ok:false, reason:"no-such-path"}', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-libdir-missing-'));
  try {
    const r = bookLoader.scanDirForBooks(path.join(base, 'definitely-not-there'));
    assertEq(r.ok, false, 'scan ok flag');
    assertEq(r.reason, 'no-such-path', 'reason');
  } finally {
    await rmDirSafe(base);
  }
});

// A 段: a regular file passed as the "directory" → not-a-directory.
test('library-dir A: scanDirForBooks on a file masquerading as dir → {ok:false, reason:"not-a-directory"}', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-libdir-file-'));
  try {
    const f = path.join(base, 'f.mobi');
    fs.writeFileSync(f, 'x');
    const r = bookLoader.scanDirForBooks(f);
    assertEq(r.ok, false, 'scan ok flag');
    assertEq(r.reason, 'not-a-directory', 'reason');
  } finally {
    await rmDirSafe(base);
  }
});

// A 段: multi-depth recursion — depth-1 and depth-2 books are both reached; a dot-prefixed
// directory prunes its ENTIRE subtree at every level; a dot-prefixed file inside a visible
// dir is skipped in place. The result is the flat, cross-level code-unit-sorted list.
test('library-dir A5: scanDirForBooks reaches depth 2 (dot-prefixed dir prunes whole subtree, dot file skipped), flat sorted', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-libdir-a5-'));
  try {
    fs.writeFileSync(path.join(dir, 'Z.mobi'), 'x');                 // top level — uppercase Z (90) sorts before lowercase a/b
    fs.mkdirSync(path.join(dir, 'a'));
    fs.writeFileSync(path.join(dir, 'a', 'x.mobi'), 'x');           // depth 1
    fs.mkdirSync(path.join(dir, 'b', 'deep'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'b', 'deep', 'y.prc'), 'x');    // depth 2 — must be reachable
    fs.mkdirSync(path.join(dir, '.hiddendir'));
    fs.writeFileSync(path.join(dir, '.hiddendir', 'i.mobi'), 'x');  // dot-prefixed dir: entire subtree absent from the result
    fs.mkdirSync(path.join(dir, 'open'));
    fs.writeFileSync(path.join(dir, 'open', '.inner.mobi'), 'x');   // dot-prefixed FILE in a visible dir — skipped

    const r = bookLoader.scanDirForBooks(dir);
    assertEq(r.ok, true, 'scan ok flag');
    assert(Array.isArray(r.files), 'files is an array');
    sameList(r.files, [
      path.resolve(dir, 'Z.mobi'),
      path.resolve(dir, 'a', 'x.mobi'),
      path.resolve(dir, 'b', 'deep', 'y.prc'),
    ],
      'exactly the three visible books across levels (flat code-unit ascending: Z < a \\ x < b \\ deep \\ y; .hiddendir subtree and .inner.mobi absent)');
  } finally {
    await rmDirSafe(dir);
  }
});

// A 段: reparse-point safety pin — a directory symlink/junction must NEVER be followed.
// A self-loop junction (loop -> scan root) must terminate the scan with no duplicates, and an
// outward junction (ext -> dir outside the root) must keep its target out of BOTH the scan
// result and any rm of the scan root.
test('library-dir A6: scanDirForBooks never follows reparse points — self-loop terminates, external target survives scan+rm', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-libdir-a6-'));
  const extTarget = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-libdir-a6ext-'));
  try {
    fs.writeFileSync(path.join(base, 'a.mobi'), 'x');
    fs.mkdirSync(path.join(base, 'sub'));
    fs.writeFileSync(path.join(base, 'sub', 'e.mobi'), 'x'); // depth 1 — must be picked up (recursion)
    fs.writeFileSync(path.join(extTarget, 'ext-book.mobi'), 'x'); // lives OUTSIDE the scan root

    // Junction creation: try symlinkSync first; on EPERM machines fall back to `mklink /J`
    // (this machine is verified to need exactly that fallback).
    const makeDirLink = (link, target) => {
      try { fs.symlinkSync(target, link, 'dir'); return 'symlinkSync'; }
      catch (e) {
        if (!e || e.code !== 'EPERM') throw e;
        execFileSync(process.env.comspec || 'cmd.exe', ['/c', 'mklink', '/J', link, target]);
        return 'mklink /J fallback (symlinkSync EPERM)';
      }
    };
    console.log('[A6] junction base\\loop -> base created via: ' + makeDirLink(path.join(base, 'loop'), base));
    console.log('[A6] junction base\\ext  -> extTarget created via: ' + makeDirLink(path.join(base, 'ext'), extTarget));

    const r = bookLoader.scanDirForBooks(base);
    assertEq(r.ok, true, 'scan ok flag');
    sameList(r.files, [
      path.resolve(base, 'a.mobi'),
      path.resolve(base, 'sub', 'e.mobi'),
    ],
      'exactly the two real books — nothing under loop\\ or ext\\ (no following, no duplicate counts)');

    // Removing the scan root must not cross the reparse points either.
    fs.rmSync(base, { recursive: true, force: true });
    assert(fs.existsSync(extTarget), 'extTarget dir still exists after rm of the scan root');
    assert(fs.existsSync(path.join(extTarget, 'ext-book.mobi')), 'ext-book.mobi survives — rm did not cross the ext junction');
  } finally {
    await rmDirSafe(base);       // no-op when already removed above; keeps RED-phase cleanup safe too
    await rmDirSafe(extTarget);
  }
});

// A 段: a FILE symlink named like a book is never counted (a symlink dirent has isFile()=false).
// On machines without SeCreateSymbolicLinkPrivilege the link cannot be created — the pin is
// vacuous there and passes, taking effect in privileged environments.
test('library-dir A7: a file symlink named like a book is not counted as a book (vacuous on EPERM machines)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-libdir-a7-'));
  try {
    fs.writeFileSync(path.join(dir, 'real.mobi'), 'x'); // the real file the link points at
    let linked;
    try {
      fs.symlinkSync(path.join(dir, 'real.mobi'), path.join(dir, 'linkfile.mobi'));
      linked = true;
    } catch (e) {
      if (!e || e.code !== 'EPERM') throw e;
      console.log('[A7] file symlink creation EPERM on this machine — no SeCreateSymbolicLinkPrivilege/Developer Mode; pin is vacuous here and takes effect in privileged environments');
      linked = false;
    }
    if (linked) {
      const r = bookLoader.scanDirForBooks(dir);
      assertEq(r.ok, true, 'scan ok flag');
      sameList(r.files, [path.resolve(dir, 'real.mobi')],
        'only the real file is counted — linkfile.mobi (a symlink dirent, isFile()=false) is absent');
    }
  } finally {
    await rmDirSafe(dir);
  }
});

// ---------- C 段-main: static source pins on main.js (S2) ----------
const mainSrc = () => fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

test('library-dir C(main): both new channels are registered — dialog:open-dir + library:add-dir', () => {
  const src = mainSrc();
  assert(/ipcMain\.handle\(\s*'dialog:open-dir'\s*,/.test(src),
    "main registers ipcMain.handle('dialog:open-dir')");
  assert(/ipcMain\.handle\(\s*'library:add-dir'\s*,/.test(src),
    "main registers ipcMain.handle('library:add-dir')");
});

test('library-dir C(main): the dir dialog uses properties:[\'openDirectory\'] with the pinned title', () => {
  const src = mainSrc();
  // i18n: the title now rides on t('main.dialog.openDir'); pin the call AND
  // that the zh-CN pack still carries the original 「选择书籍目录」.
  assert(/ipcMain\.handle\(\s*'dialog:open-dir'[\s\S]{0,500}?title:\s*t\(\s*'main\.dialog\.openDir'\s*\)/.test(src),
    "the dir dialog carries title t('main.dialog.openDir')");
  require('../locales/zh-CN.js');   // UMD: populates globalThis.I18N_PACKS in Node
  assertEq(globalThis.I18N_PACKS['zh-CN']['main.dialog.openDir'], '选择书籍目录', "the zh-CN pack's main.dialog.openDir reads 选择书籍目录");
  assert(/ipcMain\.handle\(\s*'dialog:open-dir'[\s\S]{0,500}?properties:\s*\[\s*'openDirectory'\s*\]/.test(src),
    "the dir dialog uses properties:['openDirectory'] (a folder picker, not a file filter)");
});

test('library-dir C(main): dir import reuses book-loader — require(\'./book-loader\') AND scanDirForBooks call', () => {
  const src = mainSrc();
  assert(/require\('\.\/book-loader'\)/.test(src), "main requires './book-loader'");
  assert(/\bbookLoader\.scanDirForBooks\s*\(/.test(src), 'main calls bookLoader.scanDirForBooks');
});

test('library-dir C(main): module.exports exposes getWin (watchdog testability)', () => {
  const src = mainSrc();
  assert(/module\.exports\s*=\s*\{\s*getWin:\s*\(\)\s*=>\s*win\s*\}/.test(src),
    'main exports { getWin: () => win }');
});

// Batch self-check (the frame.test PLAN TWO pins are independent): the three
// geometry tokens must not appear ANYWHERE in main.js — code or comments.
test('library-dir C(main): no setBounds/setPosition/setSize anywhere in main.js', () => {
  const src = mainSrc();
  assert(!/setBounds/.test(src), 'token setBounds is absent from main.js');
  assert(!/setPosition/.test(src), 'token setPosition is absent from main.js');
  assert(!/setSize/.test(src), 'token setSize is absent from main.js');
});

// ---------- B 段: renderer wiring for #btn-open-dir (real renderer.js in jsdom, S3) ----------
const { createAppEnv } = require('./browser');

// seedBooks precedent (shelf.test): one shelf entry so the grid renders; also
// counts getLibrary invocations for the "shelf refresh" assertion.
function seedShelf(w) {
  let calls = 0;
  w.reader.getLibrary = async () => {
    calls++;
    return {
      ok: true,
      books: [{ path: 'C:\\books\\sample-book-a.mobi', title: '测试书', author: '作者', lastOpened: 0, chapter: 0, frac: 0 }],
    };
  };
  return () => calls;
}

const settle = (ms) => new Promise((r) => setTimeout(r, ms));
function clickDirBtn(w) { w.document.getElementById('btn-open-dir').click(); }

test('library-dir B: clicking #btn-open-dir calls reader.openDir and forwards the chosen dir unchanged to addBooksFromDir', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  seedShelf(w);
  let openDirCalls = 0;
  const addedArgs = [];
  w.reader.openDir = async () => { openDirCalls++; return 'C:\\books\\mydir'; };
  w.reader.addBooksFromDir = async (d) => { addedArgs.push(d); return { ok: true, dir: d, total: 1, added: 1, skippedExisting: 0, failed: [] }; };
  clickDirBtn(w);
  await settle(80);   // settle the promise chain (macro task)
  assertEq(openDirCalls, 1, 'the folder-picker bridge is called exactly once');
  assert(Array.isArray(addedArgs) && addedArgs.length === 1, 'addBooksFromDir was called exactly once');
  assertEq(addedArgs[0], 'C:\\books\\mydir', 'the picked directory is forwarded verbatim (no rewriting)');
});

test('library-dir B: a successful import toasts 「已加入 N 本」 with the added count', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  seedShelf(w);
  w.reader.openDir = async () => 'C:\\books\\mydir';
  w.reader.addBooksFromDir = async (d) => ({ ok: true, dir: d, total: 3, added: 2, skippedExisting: 1, failed: [] });
  clickDirBtn(w);
  await settle(80);
  const t = w.document.getElementById('toast').textContent;
  assert(t.includes('已加入'), 'the toast reports books were added');
  assert(t.includes('已加入 2 本'), 'the added count is stated (added=2)');
});

test('library-dir B: a directory with zero supported files toasts 「没有支持格式」', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  seedShelf(w);
  w.reader.openDir = async () => 'C:\\books\\empty';
  w.reader.addBooksFromDir = async (d) => ({ ok: true, dir: d, total: 0, added: 0, skippedExisting: 0, failed: [] });
  clickDirBtn(w);
  await settle(80);
  const t = w.document.getElementById('toast').textContent;
  assert(t.includes('没有支持格式'), 'the toast says no supported-format books were found');
});

test('library-dir B: when some files fail, the toast names the FIRST failing file', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  seedShelf(w);
  w.reader.openDir = async () => 'C:\\books\\mixed';
  w.reader.addBooksFromDir = async (d) => ({
    ok: true, dir: d, total: 2, added: 1, skippedExisting: 0,
    failed: [{ path: 'C:\\books\\synth-broken.azw3', error: 'boom' }, { path: 'C:\\books\\x.mobi', error: 'bad' }],
  });
  clickDirBtn(w);
  await settle(80);
  const t = w.document.getElementById('toast').textContent;
  assert(t.includes('解析失败已跳过'), 'the toast reports the skipped failures');
  assert(t.includes('synth-broken.azw3'), 'the toast names the offending file (first of failed[])');
});

test('library-dir B: after the import finishes, getLibrary is called again (shelf refresh)', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  const count = seedShelf(w);
  w.reader.openDir = async () => 'C:\\books\\mydir';
  w.reader.addBooksFromDir = async (d) => ({ ok: true, dir: d, total: 1, added: 1, skippedExisting: 0, failed: [] });
  await w.renderLibrary();   // baseline shelf render before the import
  const before = count();
  clickDirBtn(w);
  await settle(80);
  assert(count() > before, 'the shelf was re-fetched after the import (getLibrary called again)');
});

test('library-dir B: #btn-open-lib regression — still opens via openFile, never touches the dir bridge', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  seedShelf(w);
  let fileCalls = 0;
  let dirCalls = 0;
  w.reader.openFile = async () => { fileCalls++; return null; };   // cancel → openBook returns early
  w.reader.openDir = async () => { dirCalls++; return 'C:\\x'; };
  w.document.getElementById('btn-open-lib').click();
  await settle(80);
  assertEq(fileCalls, 1, '#btn-open-lib still goes through the file-dialog bridge');
  assertEq(dirCalls, 0, 'the directory bridge is not involved in the old button');
});

// ---------- C 段-preload: static source pins on preload.js (S3) ----------
const preSrc = () => fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');

test('library-dir C(preload): the two new bridges are pinned exactly (channel names + arg shape)', () => {
  const src = preSrc();
  assert(/openDir:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('dialog:open-dir'\)/.test(src),
    "preload.openDir() -> ipcRenderer.invoke('dialog:open-dir')");
  assert(/addBooksFromDir:\s*\(d\)\s*=>\s*ipcRenderer\.invoke\('library:add-dir',\s*d\)/.test(src),
    "preload.addBooksFromDir(d) -> ipcRenderer.invoke('library:add-dir', d)");
});

// ---------- D 段: non-blocking orchestration (real fixture parses + event-loop probe) ----------
const FIXTURE_MOBI = path.join(__dirname, 'fixtures', 'synth-legacy-a.mobi');

// sha1-16 of the resolved source path — same identity as main's bookKey / shelf keys.
function keyOf(p) { return crypto.createHash('sha1').update(path.resolve(p)).digest('hex').slice(0, 16); }

// Event-loop probe: a self-sustaining setImmediate chain counts how many check-phase
// turns happen while `on` is true — the non-blocking contract. Without per-file
// macrotask boundaries the whole batch runs as ONE turn (probe-verified), so any
// queued IPC/timer starves for the entire scan; with them, turns >= number of files.
function startProbe() {
  const st = { turns: 0, on: false };
  st.on = true;
  (function p() { if (!st.on) return; st.turns++; setImmediate(p); })();
  return st;
}
// Stop the probe and let its last in-flight tick settle before reading `turns`.
async function stopProbe(probe) {
  probe.on = false;
  await new Promise((r) => setImmediate(r));
}

test('library-dir D1: per-file macrotask yield — a batch of 6 real parses interleaves with the event loop', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-libdir-d1-'));
  const resBase = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-libdir-d1res-'));
  try {
    for (let i = 0; i < 6; i++) fs.copyFileSync(FIXTURE_MOBI, path.join(dir, 'book' + i + '.mobi'));
    const files = bookLoader.scanDirForBooks(dir).files;
    assertEq(files.length, 6, 'six fixture copies are visible to the scan');

    // Real ingest (faithful to main's registerBook): full parse into a per-file res dir.
    let idx = 0;
    const registerBook = async (fp) => {
      const resDir = path.join(resBase, 'r' + idx++);
      fs.mkdirSync(resDir, { recursive: true });
      const l = await bookLoader.open(fp, resDir);
      if (typeof l.book.destroy === 'function') l.book.destroy();
    };

    const probe = startProbe();
    const res = await bookLoader.importTopLevelBooks(dir, files, { registerBook, existingKeys: new Set(), keyOf });
    await stopProbe(probe);

    assertEq(res.ok, true, 'result ok flag');
    assertEq(res.dir, dir, 'dir echoed back verbatim');
    assertEq(res.total, 6, 'total counts every scanned file');
    assertEq(res.added, 6, 'all six books were ingested');
    assertEq(res.failed.length, 0, 'no failures on a clean batch');
    assert(probe.turns >= 6, 'event loop got at least one check-phase turn per book (turns=' + probe.turns + ')');
  } finally {
    await rmDirSafe(dir);
    await rmDirSafe(resBase);
  }
});

test('library-dir D2: dedup pre-check + per-file failure tolerance stay field-for-field equivalent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-libdir-d2-'));
  try {
    for (const n of ['a1.mobi', 'a2.mobi', 'a3.mobi']) fs.copyFileSync(FIXTURE_MOBI, path.join(dir, n));
    fs.writeFileSync(path.join(dir, 'bad-file.mobi'), 'x'); // content irrelevant: the stub throws first
    const files = bookLoader.scanDirForBooks(dir).files;
    assertEq(files.length, 4, 'three good copies + one bad file');

    const calledWith = [];
    const registerBook = async (fp) => {
      if (path.basename(fp).startsWith('bad')) throw new Error('stub failure for ' + path.basename(fp));
      calledWith.push(fp); // no real parse needed — the equivalence is in the bookkeeping
    };
    const existingKeys = new Set([keyOf(files[0])]); // a1.mobi already on the shelf

    const res = await bookLoader.importTopLevelBooks(dir, files, { registerBook, existingKeys, keyOf });

    assertEq(res.total, 4, 'total counts every scanned file');
    assertEq(res.skippedExisting, 1, 'the pre-shelved book is skipped without re-parsing');
    assertEq(calledWith.length, 2, 'registerBook ran only for the two new books');
    assertEq(res.added, 2, 'two new books added');
    assertEq(res.failed.length, 1, 'one failure recorded — the batch did not abort');
    assertEq(res.failed[0].path, path.join(dir, 'bad-file.mobi'), 'failed[0] is the bad file');
    assert(typeof res.failed[0].error === 'string' && res.failed[0].error.length > 0, 'failure carries an error string');
  } finally {
    await rmDirSafe(dir);
  }
});

test('library-dir D3: an all-skipped batch still yields to the event loop (rescan keeps the refresh channel alive)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-libdir-d3-'));
  try {
    for (let i = 0; i < 6; i++) fs.copyFileSync(FIXTURE_MOBI, path.join(dir, 'book' + i + '.mobi'));
    const files = bookLoader.scanDirForBooks(dir).files;

    let calls = 0;
    const registerBook = async (fp) => { calls++; throw new Error('must not be called for pre-shelved books'); };
    const existingKeys = new Set(files.map(keyOf)); // the whole dir is already on the shelf

    const probe = startProbe();
    const res = await bookLoader.importTopLevelBooks(dir, files, { registerBook, existingKeys, keyOf });
    await stopProbe(probe);

    assertEq(res.added, 0, 'nothing added');
    assertEq(res.skippedExisting, files.length, 'every book skipped as pre-existing');
    assertEq(calls, 0, 'skipped books never reach registerBook');
    assert(probe.turns >= files.length, 'the yield still happens per file on a full-skip batch (turns=' + probe.turns + ')');
  } finally {
    await rmDirSafe(dir);
  }
});

// D5: real-parse orchestration under a RECURSIVE tree — the scan must see all 7 fixture copies
// across >=3 levels, importTopLevelBooks ingests them one by one with per-file macrotask yields,
// and the dedup key works for deep (nested) paths too.
test('library-dir D5: recursive tree of 7 real books — full orchestration (total=7, added=7, turns>=7), nested-path dedup skip', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-libdir-d5-'));
  const resBase = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-libdir-d5res-'));
  try {
    // 7 copies of the real fixture across three levels (top / depth1 / depth2):
    //   book0.mobi, book1.mobi          — top level
    //   sub/book2.mobi                  — depth 1
    //   sub/deep/book3.mobi             — depth 2
    //   mid/book6.mobi                  — depth 1
    //   z-dir/book4.mobi                — depth 1
    //   z-dir/inner/book5.mobi          — depth 2
    const layout = [
      'book0.mobi',
      'book1.mobi',
      path.join('sub', 'book2.mobi'),
      path.join('sub', 'deep', 'book3.mobi'),
      path.join('mid', 'book6.mobi'),
      path.join('z-dir', 'book4.mobi'),
      path.join('z-dir', 'inner', 'book5.mobi'),
    ];
    for (const rel of layout) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.copyFileSync(FIXTURE_MOBI, path.join(dir, rel));
    }

    const files = bookLoader.scanDirForBooks(dir).files;
    assertEq(files.length, 7, 'the scan sees all seven copies across the tree (got ' + JSON.stringify(files) + ')');

    // Real ingest (faithful to main's registerBook): full parse into a per-file res dir.
    let idx = 0;
    const registerBook = async (fp) => {
      const resDir = path.join(resBase, 'r' + idx++);
      fs.mkdirSync(resDir, { recursive: true });
      const l = await bookLoader.open(fp, resDir);
      if (typeof l.book.destroy === 'function') l.book.destroy();
    };

    const probe = startProbe();
    const res = await bookLoader.importTopLevelBooks(dir, files, { registerBook, existingKeys: new Set(), keyOf });
    await stopProbe(probe);

    assertEq(res.ok, true, 'result ok flag');
    assertEq(res.total, 7, 'total counts every scanned file across levels');
    assertEq(res.added, 7, 'all seven books were ingested');
    assertEq(res.failed.length, 0, 'no failures on a clean batch');
    assert(probe.turns >= 7, 'event loop got at least one check-phase turn per book (turns=' + probe.turns + ')');

    // Re-run the SAME files list with ONE nested path pre-shelved: dedup keys work for deep paths.
    const nested = path.resolve(path.join(dir, 'sub', 'deep', 'book3.mobi'));
    assert(files.indexOf(nested) !== -1, 'the pre-shelved nested path is part of the scanned list');
    const res2 = await bookLoader.importTopLevelBooks(dir, files, { registerBook, existingKeys: new Set([keyOf(nested)]), keyOf });

    assertEq(res2.total, 7, 'total still counts every scanned file on the re-run');
    assertEq(res2.skippedExisting, 1, 'the nested-path book is skipped as pre-existing');
    assertEq(res2.added, 6, 'six new books added on the re-run');
    assertEq(res2.failed.length, 0, 'no failures on the re-run');
  } finally {
    await rmDirSafe(dir);
    await rmDirSafe(resBase);
  }
});

// D4 main wiring static pin (C(main) style): the handler must delegate to the new
// orchestrator and the old inline loop must be gone — no dual-channel drift.
test('library-dir D(main): library:add-dir delegates to bookLoader.importTopLevelBooks; the inline for-loop is gone', () => {
  const src = mainSrc();
  assert(/\bbookLoader\.importTopLevelBooks\s*\(/.test(src), 'main calls bookLoader.importTopLevelBooks');
  assert(!/for \(const fp of scan\.files\)/.test(src), 'the old inline `for (const fp of scan.files)` loop is gone from main.js');
});

// ---------- E 段: renderer 5s progress refresh (jsdom, captured interval) ----------

// Wrapper around w.setInterval/w.clearInterval: records EVERY (fn, ms) pair and every
// cleared id. Only callbacks with ms === 5000 are of interest — renderer.js currently
// has zero other intervals, so a 5000ms timer can only come from this feature (D6).
function captureIntervals(w) {
  const sets = [];
  const clears = [];
  const origSet = w.setInterval.bind(w);
  const origClear = w.clearInterval.bind(w);
  w.setInterval = function (fn, ms) {
    const id = origSet(fn, ms);
    sets.push({ fn: fn, ms: ms, id: id });
    return id;
  };
  w.clearInterval = function (id) {
    clears.push(id);
    return origClear(id);
  };
  return {
    sets: sets,
    clears: clears,
    refresh5000: () => sets.filter((e) => e.ms === 5000),
  };
}

// Shelf with a MUTABLE books array — pushing during the scan simulates main's
// incremental upsert (books land one by one while the import is in flight).
function seedShelfLive(w, initialBooks) {
  const books = (initialBooks || []).slice();
  if (books.length === 0) {
    books.push({ path: 'C:\\books\\sample-book-a.mobi', title: '测试书', author: '作者', lastOpened: 0, chapter: 0, frac: 0 });
  }
  let calls = 0;
  w.reader.getLibrary = async () => { calls++; return { ok: true, books }; };
  return { count: () => calls, books: books };
}

// A promise whose resolve is controlled manually — addBooksFromDir stays pending
// until the test settles it (more deterministic than a fixed-delay stub).
function deferred() {
  let resolve;
  const p = new Promise((r) => { resolve = r; });
  return { p: p, resolve: resolve };
}

test('library-dir E1: while the import is pending, exactly one 5000ms interval refreshes the visible shelf incrementally', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  const cap = captureIntervals(w);
  const shelf = seedShelfLive(w);
  w.reader.openDir = async () => 'C:\\books\\mydir';
  const d = deferred();
  w.reader.addBooksFromDir = () => d.p;   // stays pending until we settle it

  clickDirBtn(w);
  await settle(80);

  assertEq(cap.refresh5000().length, 1, 'exactly one interval registered at ms===5000 (the "every 5 seconds" contract)');
  const tick = cap.refresh5000()[0].fn;

  const before = shelf.count();
  // Mid-scan upsert: main has already ingested a new book into the store.
  shelf.books.push({ path: 'C:\\books\\new-1.mobi', title: '新书一', author: '', lastOpened: 1, chapter: 0, frac: 0 });
  tick();   // manually trigger the captured callback twice
  tick();
  await settle(80);

  assert(shelf.count() >= before + 2, 'getLibrary was re-fetched at least once per triggered tick (count=' + shelf.count() + ', baseline=' + before + ')');
  const grid = w.document.getElementById('lib-grid');
  assert(grid.textContent.includes('新书一'), 'the newly shelved book is visible in the .lib-card DOM (incremental visibility)');

  d.resolve({ ok: true, dir: 'C:\\books\\mydir', total: 1, added: 1, skippedExisting: 0, failed: [] });
  await settle(80);   // let openDir finish; the finally clears the timer
});

test('library-dir E2: a tick skips while the shelf page is hidden and resumes when it comes back', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  const cap = captureIntervals(w);
  const shelf = seedShelfLive(w);
  w.reader.openDir = async () => 'C:\\books\\mydir';
  const d = deferred();
  w.reader.addBooksFromDir = () => d.p;

  clickDirBtn(w);
  await settle(80);
  assertEq(cap.refresh5000().length, 1, 'the 5000ms refresh is running while the import is pending');
  const tick = cap.refresh5000()[0].fn;
  const libPage = w.document.getElementById('library');

  libPage.classList.add('hidden');          // user opened a book mid-scan
  let c = shelf.count();
  tick();
  await settle(80);
  assertEq(shelf.count(), c, 'a hidden shelf page is NOT refreshed (no getLibrary on that tick)');

  libPage.classList.remove('hidden');       // back to the library
  c = shelf.count();
  tick();
  await settle(80);
  assertEq(shelf.count(), c + 1, 'the next tick refreshes again after returning (auto-resume)');

  d.resolve({ ok: true, dir: 'C:\\books\\mydir', total: 1, added: 1, skippedExisting: 0, failed: [] });
  await settle(80);
});

test('library-dir E3: after the import settles, clearInterval is called with the captured id and no tick fires on its own', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  const cap = captureIntervals(w);
  const shelf = seedShelfLive(w);
  w.reader.openDir = async () => 'C:\\books\\mydir';
  const d = deferred();
  let gotDir = null;
  w.reader.addBooksFromDir = (dir) => { gotDir = dir; return d.p; };

  clickDirBtn(w);
  await settle(80);
  assertEq(cap.refresh5000().length, 1, 'the 5000ms refresh is running while the import is pending');
  const id = cap.refresh5000()[0].id;

  d.resolve({ ok: true, dir: gotDir, total: 1, added: 1, skippedExisting: 0, failed: [] });
  await settle(80);   // let the promise chain + finally run

  assert(cap.clears.indexOf(id) !== -1, 'clearInterval was called with the captured id (wrapper record)');
  const c = shelf.count();
  await settle(80);
  assertEq(shelf.count(), c, 'no spontaneous tick after settle — the interval is really cleared (count=' + shelf.count() + ')');
});

test('library-dir E4: the search query and three-state logic survive mid-scan refreshes', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  const cap = captureIntervals(w);
  const shelf = seedShelfLive(w, [
    { path: 'C:\\books\\a.mobi', title: '测试书甲', author: '', lastOpened: 0, chapter: 0, frac: 0 },
    { path: 'C:\\books\\b.mobi', title: '测试书乙', author: '', lastOpened: 0, chapter: 0, frac: 0 },
    { path: 'C:\\books\\c.mobi', title: '测试书丙', author: '', lastOpened: 0, chapter: 0, frac: 0 },
  ]);

  const input = w.document.getElementById('lib-search-input');
  input.value = '测试书甲';
  await w.renderLibrary();   // baseline: one matching card under the active query
  assertEq(w.document.querySelectorAll('.lib-card').length, 1, 'baseline grid shows the single matching card');

  w.reader.openDir = async () => 'C:\\books\\mydir';
  const d = deferred();
  w.reader.addBooksFromDir = () => d.p;

  clickDirBtn(w);
  await settle(80);
  assertEq(cap.refresh5000().length, 1, 'the 5000ms refresh is running while the import is pending');
  const tick = cap.refresh5000()[0].fn;
  tick();   // two ticks under an active search query
  tick();
  await settle(80);

  assertEq(input.value, '测试书甲', 'the search input value survives mid-scan refreshes');
  const cards = w.document.querySelectorAll('.lib-card');
  assertEq(cards.length, 1, 'the grid still shows only the single matching card (no full-list redraw)');
  assert(cards[0] && cards[0].textContent.includes('测试书甲'), 'the surviving card is the matching one');

  d.resolve({ ok: true, dir: 'C:\\books\\mydir', total: 1, added: 1, skippedExisting: 0, failed: [] });
  await settle(80);
});

test('library-dir E5: canceling the folder picker registers no interval (no leak)', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  const cap = captureIntervals(w);
  seedShelfLive(w);
  w.reader.openDir = async () => null;   // user canceled the folder picker
  let addCalls = 0;
  w.reader.addBooksFromDir = () => { addCalls++; return Promise.resolve({ ok: true, dir: 'x', total: 0, added: 0, skippedExisting: 0, failed: [] }); };

  clickDirBtn(w);
  await settle(80);

  assertEq(cap.refresh5000().length, 0, 'no ms===5000 interval was registered for a canceled import');
  assertEq(addCalls, 0, 'addBooksFromDir is not even called when the picker is canceled');
});
