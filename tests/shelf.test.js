// tests/shelf.test.js — the library (shelf / 首页) header controls:
//   - the title reads 我的图书馆 (not 我的书籍);
//   - the shelf shows NO font / size / weight adjust controls — those are
//     reader-only (they live in the top bar and the size panel);
//   - the shelf DOES show the front-light (背光灯) control;
//   - the light panel's TOP GAP follows the view: on the shelf it must clear
//     the in-flow #lib-header, in the reader it clears the top bar
//     (renderer.js syncInLibraryClass <-> CSS #app.in-library #light-panel).
'use strict';
const fs = require('fs');
const path = require('path');
const { test, assert, assertEq } = require('./harness');
const { createAppEnv } = require('./browser');

function setup() {
  const dom = createAppEnv();
  return { dom, w: dom.window };
}
function readHtml() { return fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'); }
function readCss() { return fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8'); }
// First `sel {` rule whose body matches `filter` (same shape as the helper in
// tests/size.test.js — the test env strips <link>, so CSS is pinned at source).
function cssRuleBody(css, sel, filter) {
  filter = filter || /position:/;
  let i = -1;
  for (;;) {
    i = css.indexOf(sel + ' {', i + 1);
    if (i < 0) throw new Error('CSS rule not found: ' + sel);
    const open = css.indexOf('{', i);
    const body = css.slice(open + 1, css.indexOf('}', open));
    if (filter.test(body)) return body;
  }
}

test('shelf title is 我的图书馆 (the old 我的书籍 is gone)', () => {
  const html = readHtml();
  // i18n: the header text now rides on data-i18n="lib.title"; the literal in
  // the markup AND the zh-CN pack value must both still read 我的图书馆.
  assert(/<h1[^>]*data-i18n="lib\.title"[^>]*>我的图书馆<\/h1>/.test(html), 'the shelf header reads 我的图书馆');
  require('../locales/zh-CN.js');   // UMD: populates globalThis.I18N_PACKS in Node
  assertEq(globalThis.I18N_PACKS['zh-CN']['lib.title'], '我的图书馆', "the zh-CN pack's lib.title reads 我的图书馆");
  assert(!/我的书籍/.test(html), 'the old title 我的书籍 no longer appears');
});

test('shelf shows NO font / size / weight controls; the 背光灯 control IS shown', () => {
  const html = readHtml();
  assert(!/btn-font-lib/.test(html), 'the shelf has no font-adjust button');
  assert(!/btn-size-lib/.test(html), 'the shelf has no 字号/字重 button (reader-only)');
  const btn = (html.match(/<button[^>]*id="btn-light-lib"[^>]*>/) || [])[0];
  assert(btn, 'the shelf shows a 背光灯 control');
  assert(btn && /class="icon-btn"/.test(btn), 'the control uses the standard icon button');
  assert(btn && /背光灯/.test(btn), 'the control is labelled 背光灯');
});

test('clicking the shelf 背光灯 button opens the light panel', () => {
  const { w } = setup();
  const panel = w.document.getElementById('light-panel');
  assert(panel.classList.contains('hidden'), 'the panel starts hidden');
  w.document.getElementById('btn-light-lib').click();
  assert(!panel.classList.contains('hidden'), 'the light panel opens from the shelf');
});

test('light panel TOP GAP follows the view: shelf clears the header, reader clears the top bar', () => {
  const css = readCss();
  // READER half: the base rule's top must be exactly the variable form that ties
  // the panel to the toolbar bottom (pinned in tests/panel-align.test.js T1) — no raw px.
  const base = cssRuleBody(css, '#light-panel');
  assert(/top:\s*calc\(var\(--bezel\) \+ var\(--topbar-h\)\)/.test(base),
    'reader gap: top must be exactly calc(var(--bezel) + var(--topbar-h)) (below the top bar, no raw px)');
  // SHELF half: #app.in-library override = bezel + clearance N measured from the SCREEN
  // top; it must clear MORE than the toolbar height does (decoupled from the bezel width).
  const shelf = cssRuleBody(css, '#app.in-library #light-panel', /top:/);
  const m = shelf.match(/top:\s*calc\(var\(--bezel\) \+ (\d+)px\)/);
  assert(m, 'shelf gap: top must be calc(var(--bezel) + Npx), got: ' + ((shelf.match(/top:\s*[^;]+/) || ['none'])[0]));
  const n = parseInt(m[1], 10);
  const mT = css.match(/--topbar-h:\s*(\d+)px/);
  assert(mT, ':root must declare --topbar-h (the toolbar border-box height)');
  assert(n > parseInt(mT[1], 10),
    'shelf clearance (' + n + 'px from the screen top) must exceed the toolbar height (--topbar-h = ' + mT[1] +
    'px): on the shelf the panel clears #lib-header, in the reader only the top bar');
});

test('syncInLibraryClass tracks which view is visible', () => {
  const { w } = setup();
  const app = w.document.getElementById('app');
  const lib = w.document.getElementById('library');
  w.syncInLibraryClass();
  assert(app.classList.contains('in-library'), 'library visible -> #app.in-library (shelf gap)');
  lib.classList.add('hidden');
  w.syncInLibraryClass();
  assert(!app.classList.contains('in-library'), 'library hidden -> class removed (reader gap)');
});

// ---------- shelf card right-click menu: 另存为… / 打开所在目录 ----------
// "另存为…" copies the ORIGINAL file (the shelf entry's path) to a location
// chosen in a native save dialog; "打开所在目录" opens the system file browser
// at that file. main.js/preload.js run outside jsdom, so their wiring is
// pinned at source level (same pattern as the declaration guards).
function seedBooks(w) {
  w.reader.getLibrary = async () => ({
    ok: true,
    books: [{ path: 'C:\\books\\sample-book-a.mobi', title: '测试书', author: '作者', lastOpened: 0, chapter: 0, frac: 0 }],
  });
}
function rightClick(el) {
  const w = el.ownerDocument.defaultView;
  const e = new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 140 });
  el.dispatchEvent(e);
  return e;
}

test('right-click menu markup: 另存为… and 打开所在目录 items', () => {
  const html = readHtml();
  const menu = (html.match(/<div id="lib-menu"[\s\S]*?<\/div>/) || [])[0];
  assert(menu, 'the shelf right-click menu exists');
  assert(/id="lib-menu-save"[^>]*>另存为…/.test(menu), 'the menu has a 另存为… item');
  assert(/id="lib-menu-reveal"[^>]*>打开所在目录/.test(menu), 'the menu has a 打开所在目录 item');
});

test('preload exposes saveAs/revealInFolder; main handles the IPC and uses the OS APIs', () => {
  const pre = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  assert(/saveAs:\s*\(p\)\s*=>\s*ipcRenderer\.invoke\('library:save-as',\s*p\)/.test(pre),
    'preload.saveAs invokes library:save-as with the path');
  assert(/revealInFolder:\s*\(p\)\s*=>\s*ipcRenderer\.invoke\('library:reveal',\s*p\)/.test(pre),
    'preload.revealInFolder invokes library:reveal with the path');
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert(/ipcMain\.handle\('library:save-as'/.test(main), 'main registers library:save-as');
  assert(/ipcMain\.handle\('library:reveal'/.test(main), 'main registers library:reveal');
  assert(/dialog\.showSaveDialog/.test(main), 'save-as uses the native save dialog');
  assert(/copyFileSync/.test(main), 'save-as COPIES the original file (the shelf copy is untouched)');
  assert(/shell\.showItemInFolder/.test(main), 'reveal uses the OS file browser (shell.showItemInFolder)');
});

test('right-clicking a book card opens the menu and suppresses the browser default', async () => {
  const { w } = setup();
  seedBooks(w);
  await w.renderLibrary();
  const card = w.document.querySelector('.lib-card');
  assert(card, 'the book card rendered');
  const menu = w.document.getElementById('lib-menu');
  assert(menu.classList.contains('hidden'), 'the menu starts hidden');
  const e = rightClick(card);
  assert(e.defaultPrevented, 'the browser default context menu is suppressed');
  assert(!menu.classList.contains('hidden'), 'the menu opens on the card');
});

test('另存为…: the ORIGINAL file path is passed to the bridge; the menu closes', async () => {
  const { w } = setup();
  seedBooks(w);
  await w.renderLibrary();
  const calls = [];
  w.reader.saveAs = async (p) => { calls.push(p); return { ok: true, out: 'C:\\out.mobi' }; };
  rightClick(w.document.querySelector('.lib-card'));
  w.document.getElementById('lib-menu-save').click();
  assertEq(calls.length, 1, 'saveAs is called exactly once');
  assertEq(calls[0], 'C:\\books\\sample-book-a.mobi', 'the original file path is what gets saved');
  assert(w.document.getElementById('lib-menu').classList.contains('hidden'), 'the menu closes after the action');
});

test('打开所在目录: the bridge is called with the ORIGINAL file path; the menu closes', async () => {
  const { w } = setup();
  seedBooks(w);
  await w.renderLibrary();
  const calls = [];
  w.reader.revealInFolder = async (p) => { calls.push(p); return { ok: true }; };
  rightClick(w.document.querySelector('.lib-card'));
  w.document.getElementById('lib-menu-reveal').click();
  assertEq(calls.length, 1, 'revealInFolder is called exactly once');
  assertEq(calls[0], 'C:\\books\\sample-book-a.mobi', 'the file browser locates the original file');
  assert(w.document.getElementById('lib-menu').classList.contains('hidden'), 'the menu closes after the action');
});

test('clicking outside the menu closes it', async () => {
  const { w } = setup();
  seedBooks(w);
  await w.renderLibrary();
  rightClick(w.document.querySelector('.lib-card'));
  assert(!w.document.getElementById('lib-menu').classList.contains('hidden'), 'the menu is open');
  w.document.getElementById('lib-header')
    .dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  assert(w.document.getElementById('lib-menu').classList.contains('hidden'), 'an outside click closes the menu');
});
