// tests/drop.test.js — A 段：拖拽目标选择纯函数（book-loader，无 electron/jsdom）
'use strict';
const { test, assert, assertEq } = require('./harness');
const loader = require('../book-loader');

test('isBookFile accepts all book extensions (case-insensitive)', () => {
  for (const p of ['a.mobi', 'A.MOBI', 'b.azw', 'c.AZW3', 'd.prc']) {
    assertEq(loader.isBookFile(p), true, p);
  }
});

test('isBookFile rejects non-book / empty / non-string inputs without throwing', () => {
  for (const p of ['e.az4', 'x.txt', 'plain', '', null, [1, 2], 42]) {
    // must not throw for any input; result must be false
    assertEq(loader.isBookFile(p), false, String(p));
  }
});

test('selectDropTarget: empty input -> reason=empty', () => {
  const r = loader.selectDropTarget([]);
  assertEq(r.ok, false);
  assertEq(r.reason, 'empty');
});

test('selectDropTarget: no valid exts -> bad-ext with basenames', () => {
  const r = loader.selectDropTarget(['x.txt', 'y.pdf']);
  assertEq(r.ok, false);
  assertEq(r.reason, 'bad-ext');
  assert(Array.isArray(r.names));
  assert(r.names.includes('x.txt'));
  assert(r.names.includes('y.pdf'));
});

test('selectDropTarget: first valid book wins', () => {
  const r = loader.selectDropTarget(['bad.txt', 'ok.mobi', 'other.azw3']);
  assertEq(r.ok, true);
  assertEq(r.path, 'ok.mobi');
});

test('selectDropTarget: .azw is a valid book ext', () => {
  const r = loader.selectDropTarget(['a.azw']);
  assertEq(r.ok, true);
  assertEq(r.path, 'a.azw');
});

test('selectDropTarget: dirty input (null/number) does not crash', () => {
  const r = loader.selectDropTarget([null, 42, 'z.mobi']);
  assertEq(r.ok, true);
  assertEq(r.path, 'z.mobi');
});

// ---------- B 段：renderer 拖拽接线（真实 renderer.js in jsdom） ----------
const { createAppEnv } = require('./browser');

test('drop: the dropped paths go through selectDrop; the selected book opens via loadBook', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  w.__setBook(null);   // nothing open yet: flushPosition must be a no-op
  let rec = null;
  const opened = [];
  w.reader.selectDrop = async (ps) => { rec = ps; return { ok: true, path: 'C:\\b\\ok.mobi' }; };
  w.reader.openBook = async (p) => { opened.push(p); return { ok: false, error: 'stub' }; };
  const ev = new w.Event('drop', { bubbles: 1, cancelable: 1 });
  ev.dataTransfer = { files: [{ path: 'C:\\b\\ok.mobi' }, { path: 'C:\\b\\skip.txt' }] };
  w.dispatchEvent(ev);
  await new Promise((r) => setTimeout(r, 60));   // settle the promise chain (macro task)
  assert(Array.isArray(rec), 'selectDrop received a paths array');
  assertEq(JSON.stringify(rec), JSON.stringify(['C:\\b\\ok.mobi', 'C:\\b\\skip.txt']),
    'both dropped paths are forwarded, order kept');
  assertEq(JSON.stringify(opened), JSON.stringify(['C:\\b\\ok.mobi']),
    'loadBook opened exactly the selected path (the .txt never reached openBook)');
});

test('drop: an invalid file never reaches openBook and toasts a friendly error', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  w.__setBook(null);
  const opened = [];
  w.reader.selectDrop = async (ps) => ({ ok: false, reason: 'bad-ext', names: ['a.txt'] });
  w.reader.openBook = async (p) => { opened.push(p); return { ok: false, error: 'stub' }; };
  const ev = new w.Event('drop', { bubbles: 1, cancelable: 1 });
  ev.dataTransfer = { files: [{ path: 'a.txt' }] };
  w.dispatchEvent(ev);
  await new Promise((r) => setTimeout(r, 60));   // settle the promise chain (macro task)
  assertEq(opened.length, 0, 'openBook must NOT be called for an invalid file');
  const toastEl = w.document.getElementById('toast');
  assert(toastEl.textContent.includes('不支持的文件格式'),
    'the toast reports the unsupported-format rejection');
  assert(toastEl.textContent.includes('a.txt'), 'the toast names the offending file (no crash)');
});

// ---------- C 段：源级钉子（preload/main 接线，frame.test.js 风格） ----------
const fs = require('fs');
const path = require('path');
const preSrc = () => fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
const mainSrc = () => fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

test("preload exposes selectDrop -> ipcRenderer.invoke('book:drop')", () => {
  assert(/selectDrop:\s*\(paths\)\s*=>\s*ipcRenderer\.invoke\('book:drop',\s*paths\)/.test(preSrc()),
    "preload.selectDrop bridges to the 'book:drop' channel");
});

test("main registers ipcMain.handle('book:drop')", () => {
  assert(/ipcMain\.handle\('book:drop'/.test(mainSrc()),
    "main handles 'book:drop' (S1 wiring still in place)");
});
