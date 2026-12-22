// tests/library-search.test.js — 图书馆页面顶部搜索栏（SUBTASKS S2）：
//   A 段钉 markup / CSS 源级契约；B 段用 jsdom + 真实 renderer.js 钉三态行为。
'use strict';
const fs = require('fs');
const path = require('path');
const { test, assert, assertEq } = require('./harness');
const { createAppEnv } = require('./browser');

function readHtml() { return fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'); }
function readCss() { return fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8'); }
// First `sel {` rule whose body matches `filter` (same shape as shelf.test).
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

// ---------- A 段：源级钉（markup / CSS） ----------
test('A: search row markup — #lib-search with input, between header and empty state', () => {
  const html = readHtml();
  assert(/<div id="lib-search" class="lib-search hidden">/.test(html), 'the search row exists and starts hidden');
  assert(/id="lib-search-input"[^>]*placeholder="按书名 \/ 作者搜索…"/.test(html),
    'the input placeholder mentions both 书名 (title) and 作者 (author)');
  const headerEnd = html.indexOf('</header>');
  const searchIdx = html.indexOf('id="lib-search"');
  const emptyIdx = html.indexOf('id="lib-empty"');
  assert(headerEnd > -1 && searchIdx > headerEnd && searchIdx < emptyIdx,
    'the row sits directly below #lib-header and above #lib-empty');
});

test('A: no-match block markup — after #lib-empty, before #lib-grid', () => {
  const html = readHtml();
  const m = (html.match(/<div id="lib-no-match"[\s\S]*?<\/div>/) || [])[0];
  assert(m, 'the no-match block exists');
  assert(/id="lib-nomatch-text"/.test(m), 'it has the text slot (#lib-nomatch-text)');
  assert(/id="btn-clear-search"[^>]*class="kindle-btn small"[^>]*>清除搜索/.test(m),
    'it has the clear button (small kindle style, labelled 清除搜索)');
  const emptyIdx = html.indexOf('id="lib-empty"');
  const nomatchIdx = html.indexOf('id="lib-no-match"');
  const gridIdx = html.indexOf('id="lib-grid"');
  assert(emptyIdx < nomatchIdx && nomatchIdx < gridIdx, 'block order: empty -> no-match -> grid');
});

test('A: CSS — .lib-search row + input on theme vars; shelf tops bezel-linked, populated clears the search row', () => {
  const css = readCss();
  const row = cssRuleBody(css, '.lib-search', /padding:/);
  assert(/flex:\s*none/.test(row) && /22px\s+12px|0\s+22px\s+12px/.test(row),
    'the row is flex:none with the header-aligned horizontal padding');
  const input = cssRuleBody(css, '#lib-search-input', /border:/);
  assert(/var\(--rule\)/.test(input) && /var\(--ink\)/.test(input) && /var\(--paper-2\)/.test(input),
    'the input uses var(--rule) border / var(--ink) text / var(--paper-2) background (three themes auto-adapt)');
  const base = cssRuleBody(css, '#app.in-library #light-panel', /top:/);
  assert(/top:\s*calc\(var\(--bezel\) \+ 50px\)/.test(base),
    'base shelf top is exactly calc(var(--bezel) + 50px): bezel-linked, clears the header');
  const pop = cssRuleBody(css, '#app.in-library.lib-populated #light-panel', /top:/);
  const m = pop.match(/top:\s*calc\(var\(--bezel\) \+ (\d+)px\)/);
  assert(m, 'populated top is calc(var(--bezel) + Npx): bezel-linked like the base');
  const n = parseInt(m[1], 10);
  assert(n > 50 && n - 50 <= 50,
    'populated gap (N=' + n + ') clears the search row: base 50 + its rendered height (' + (n - 50) + 'px ≤ 50)');
});

// ---------- B 段：jsdom 行为钉（真实 renderer.js） ----------
const settle = (ms) => new Promise((r) => setTimeout(r, ms));

// Mutable library: getLibrary returns the CURRENT array and removeBook shrinks
// it — main-side semantics (after a delete the shelf refreshes with latest data).
function seedMutable(w) {
  const books = [
    { path: 'C:\\books\\a.mobi', title: '测试书甲', author: '作者一', lastOpened: 3000, chapter: 0, frac: 0 },
    { path: 'C:\\books\\b.mobi', title: 'MOBI Guide', author: 'Author B', lastOpened: 2000, chapter: 1, frac: .5 },
    { path: 'C:\\books\\c.mobi', title: '测试书丙', author: '作者一', lastOpened: 1000, chapter: 0, frac: 0 },
  ];
  const removed = [];
  w.reader.getLibrary = async () => ({ ok: true, books });
  w.reader.removeBook = async (p) => {
    removed.push(p);
    const i = books.findIndex((b) => b.path === p);
    if (i >= 0) books.splice(i, 1);
    return { ok: true };
  };
  return { books, removed };
}

function setQuery(w, text) {
  const input = w.document.getElementById('lib-search-input');
  input.value = text;
  input.dispatchEvent(new w.Event('input', { bubbles: true }));   // instant filter (no debounce)
}
const cardsOf = (w) => Array.from(w.document.querySelectorAll('.lib-card'));

test('B(a): typing a title substring leaves only the matching card in the grid', async () => {
  const dom = createAppEnv(); const w = dom.window;
  seedMutable(w);
  await w.renderLibrary();
  assertEq(cardsOf(w).length, 3, 'the full list renders first');
  setQuery(w, '测试书甲');
  await settle(60);
  const cards = cardsOf(w);
  assertEq(cards.length, 1, 'only the matching card remains');
  assert(/测试书甲/.test(cards[0].textContent), 'the remaining card is the title match');
});

test('B(b): an author substring matches every book by that author', async () => {
  const dom = createAppEnv(); const w = dom.window;
  seedMutable(w);
  await w.renderLibrary();
  setQuery(w, '作者一');
  await settle(60);
  const cards = cardsOf(w);
  assertEq(cards.length, 2, 'both books by 作者一 remain (title OR author match)');
});

test('B(c): matching is case-insensitive for latin titles', async () => {
  const dom = createAppEnv(); const w = dom.window;
  seedMutable(w);
  await w.renderLibrary();
  setQuery(w, 'mobi');   // lowercase query vs title "MOBI Guide"
  await settle(60);
  const cards = cardsOf(w);
  assertEq(cards.length, 1, '"mobi" matches the latin title');
  assert(/MOBI Guide/.test(cards[0].textContent), 'the remaining card is MOBI Guide');
});

test('B(d): no match -> #lib-no-match visible (text carries the query); grid AND #lib-empty both hidden; clear restores', async () => {
  const dom = createAppEnv(); const w = dom.window;
  seedMutable(w);
  await w.renderLibrary();
  setQuery(w, 'zzz不存在');
  await settle(60);
  const nomatch = w.document.getElementById('lib-no-match');
  assert(!nomatch.classList.contains('hidden'), 'the no-match state is visible');
  assert(nomatch.textContent.includes('zzz不存在'), 'the copy carries the query term (injection-safe textContent)');
  assert(w.document.getElementById('lib-grid').classList.contains('hidden'), 'the grid is hidden in the no-match state');
  assert(w.document.getElementById('lib-empty').classList.contains('hidden'),
    '#lib-empty stays hidden while searching (the empty-state hero never appears)');
  w.document.getElementById('btn-clear-search').click();
  await settle(60);
  const input = w.document.getElementById('lib-search-input');
  assertEq(input.value, '', 'clearing empties the input');
  assert(nomatch.classList.contains('hidden'), 'the no-match state is gone after clearing');
  assertEq(cardsOf(w).length, 3, 'the full list is restored');
});

test('B(e): clearing the input restores the FULL list in original lastOpened-desc order', async () => {
  const dom = createAppEnv(); const w = dom.window;
  seedMutable(w);   // seed order IS lastOpened descending: 甲(3000) > MOBI Guide(2000) > 丙(1000)
  await w.renderLibrary();
  setQuery(w, '测试书');
  await settle(60);
  assertEq(cardsOf(w).length, 2, 'the filter narrows to two cards');
  setQuery(w, '');
  await settle(60);
  const titles = cardsOf(w).map((c) => c.querySelector('.lib-title').textContent);
  assertEq(JSON.stringify(titles), JSON.stringify(['测试书甲', 'MOBI Guide', '测试书丙']),
    'filter-only-never-sort: original main-side order is intact');
});

test('B(f): ✕ delete while filtered shrinks the grid; deleting everything -> empty state + cleared input', async () => {
  const dom = createAppEnv(); const w = dom.window;
  // jsdom has no confirm — stub it (first such pin in this suite).
  w.confirm = () => true;
  const { books, removed } = seedMutable(w);
  await w.renderLibrary();
  setQuery(w, '测试书');   // two cards: 甲 / 丙
  await settle(60);
  assertEq(cardsOf(w).length, 2, 'filter shows both matching cards');
  cardsOf(w)[0].querySelector('.lib-remove').click();
  await settle(80);        // confirm -> removeBook -> renderLibrary re-filter
  assertEq(cardsOf(w).length, 1, 'the grid shrinks after the delete (re-filtered with latest data)');
  assertEq(removed.length, 1, 'removeBook was called once for the deleted card');
  cardsOf(w)[0].querySelector('.lib-remove').click();   // delete the last FILTERED book
  await settle(80);
  assertEq(cardsOf(w).length, 0, 'no cards left under the filter…');
  assert(!w.document.getElementById('lib-no-match').classList.contains('hidden'),
    '…so the no-match state shows (the unfiltered MOBI Guide still exists)');
  setQuery(w, '');   // reveal the one book the filter was hiding
  await settle(60);
  assertEq(cardsOf(w).length, 1, 'clearing the query reveals the remaining book');
  cardsOf(w)[0].querySelector('.lib-remove').click();   // delete it too
  await settle(80);
  assertEq(books.length, 0, 'the underlying library is now empty');
  const input = w.document.getElementById('lib-search-input');
  assertEq(input.value, '', 'emptying the shelf clears the search input');
  assert(!w.document.getElementById('lib-empty').classList.contains('hidden'),
    'back to the original empty-state hero');
  assert(w.document.getElementById('lib-grid').classList.contains('hidden'), 'the grid is hidden in the empty state');
});

test('B(g): books=[] -> #lib-search hidden and lib-populated removed from #app', async () => {
  const dom = createAppEnv(); const w = dom.window;
  w.reader.getLibrary = async () => ({ ok: true, books: [] });
  await w.renderLibrary();
  assert(w.document.getElementById('lib-search').classList.contains('hidden'), 'the search row is hidden with no books');
  assert(!w.document.getElementById('app').classList.contains('lib-populated'), 'lib-populated removed (light panel back to the base shelf top: calc(var(--bezel) + 50px))');
});
