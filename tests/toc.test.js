// tests/toc.test.js — TOC (目录) hierarchy
//
// The MOBI header toc (book.toc) is FLAT and often empty; the real
// hierarchy lives in the TOC CHAPTER itself: nested <ul><li> with filepos
// links (synthetic sample book, fixture toc-synth.html — regenerate via
// node tests/make-toc-fixture.js). The drawer must show that hierarchy
// (indented levels), not a flat soup of 870 entries.
'use strict';
const fs = require('fs');
const path = require('path');
const { test, assert, assertEq } = require('./harness');
const { createAppEnv } = require('./browser');

const FIX = (f) => path.join(__dirname, 'fixtures', f);

function setup() {
  const dom = createAppEnv();
  return { dom, w: dom.window };
}

test('extractTocTree: synthetic TOC chapter becomes a tree', () => {
  const { w } = setup();
  const html = fs.readFileSync(FIX('toc-synth.html'), 'utf8');
  const tree = w.extractTocTree(html);
  assertEq(tree.length, 18, '18 top-level volumes');
  assert(tree.every((n) => /^示例文库\.\d+$/.test(n.label)),
    'top level = 示例文库.1 … 示例文库.18: ' + tree.map((n) => n.label).join(','));
  const root = tree[0];
  assertEq(root.label, '示例文库.1', 'first volume');
  assert(root.pos > 0, 'root has a filepos');
  assertEq(root.children.length, 4, 'root has 4 children');
  assertEq(root.children.map((c) => c.label).join(','), '扉页,序言,插图集,正文',
    'root children in printed order');
  const body = root.children.find((c) => c.label === '正文');
  assert(body, '正文 is a child of the root');
  assertEq(body.children.length, 25, '正文 has 25 leaf entries');
  assertEq(body.children[0].label, '篇目.01', 'first entry');
  assertEq(body.children[body.children.length - 1].label, '篇目.25', 'last entry');
  assertEq(body.children[0].children.length, 0, '篇目.01 is a leaf');
  let total = 0, maxDepth = -1;
  (function cnt(ns, d) { for (const n of ns) { total++; maxDepth = Math.max(maxDepth, d); cnt(n.children, d + 1); } })(tree, 0);
  assertEq(total, 870, 'every linked entry appears exactly once (870 filepos links)');
  assert(maxDepth === 3, 'the book has a 4th level somewhere (maxDepth=' + maxDepth + ')');
});

test('extractTocTree: flat <ul> (no nesting) stays a flat list of leaves', () => {
  const { w } = setup();
  const tree = w.extractTocTree('<ul><li><a href="filepos:100">A</a></li><li><a href="filepos:200">B</a></li></ul>');
  assertEq(tree.length, 2);
  assertEq(tree[0].label, 'A'); assertEq(tree[0].pos, 100);
  assertEq(tree[1].label, 'B'); assertEq(tree[1].pos, 200);
  assertEq(tree[0].children.length, 0, 'flat entries have no children');
});

test('extractTocTree: nested <ul> inside <li> becomes children; empty <li> dropped', () => {
  const { w } = setup();
  const html = '<ul><li><a href="filepos:10">V</a><ul>' +
    '<li><a href="filepos:20">C1</a></li><li></li></ul></li></ul>';
  const tree = w.extractTocTree(html);
  assertEq(tree.length, 1);
  assertEq(tree[0].label, 'V');
  assertEq(tree[0].children.length, 1, 'the empty <li> is dropped');
  assertEq(tree[0].children[0].label, 'C1');
});

test('extractTocTree: no filepos links -> empty', () => {
  const { w } = setup();
  assertEq(w.extractTocTree('<p>hello world</p>').length, 0);
  assertEq(w.extractTocTree('').length, 0);
  assertEq(w.extractTocTree(null).length, 0);
});

test('renderToc: children render one level indented, in tree order', () => {
  const { w } = setup();
  w.renderToc([{ label: 'Root', pos: 1, children: [
    { label: 'Sub', pos: 2, children: [{ label: 'Leaf', pos: 3, children: [] }] },
  ] }]);
  const items = [...w.document.querySelectorAll('.toc-item')];
  assertEq(items.length, 3, 'all three nodes rendered');
  assertEq(items.map((b) => b.textContent).join('|'), 'Root1|Sub2|Leaf3', 'tree order (parent before children)');
  assertEq(items.map((b) => b.dataset.depth).join(','), '0,1,2', 'depth 0/1/2');
  assertEq(items.map((b) => b.style.paddingLeft).join(','), '18px,32px,46px',
    'each level indented (18px base + 14px/level)');
});

test('renderToc: empty list shows the empty state', () => {
  const { w } = setup();
  w.renderToc([]);
  assert(w.document.querySelector('.toc-empty'), '.toc-empty shown');
  assertEq(w.document.querySelectorAll('.toc-item').length, 0, 'no items');
});

// ---------- tasks_4#5: outside click closes the TOC drawer (jsdom createAppEnv behavior pins) ----------

test('O5A an outside click (body) closes the open TOC drawer', () => {
  const { w } = setup();
  const drawer = w.document.getElementById('toc-drawer');
  assert(drawer, '#toc-drawer must exist in the loaded DOM');
  assert(drawer.classList.contains('hidden'), 'the drawer starts hidden');
  w.document.getElementById('btn-menu').click();
  assert(!drawer.classList.contains('hidden'), 'the drawer is visible after opening it');
  w.document.body.click();   // a click inside the e-ink area but outside the drawer (B7 style)
  assert(drawer.classList.contains('hidden'), 'an outside click closes the TOC drawer');
});

test('O5B #btn-menu still toggles: the opening click is not swallowed by the outside-click handler', () => {
  const { w } = setup();
  const drawer = w.document.getElementById('toc-drawer');
  assert(drawer.classList.contains('hidden'), 'the drawer starts hidden');
  w.document.getElementById('btn-menu').click();
  assert(!drawer.classList.contains('hidden'),
    'an OPENING click must not be swallowed by the outside-click logic (self-lock guard)');
  w.document.getElementById('btn-menu').click();
  assert(drawer.classList.contains('hidden'), 'a second #btn-menu click closes it again (toggle semantics intact)');
});

test('O5C a click on #toc-drawer itself does not close the drawer', () => {
  const { w } = setup();
  const drawer = w.document.getElementById('toc-drawer');
  w.document.getElementById('btn-menu').click();
  assert(!drawer.classList.contains('hidden'), 'the drawer is visible after opening it');
  drawer.click();   // a click inside the drawer (e.g. its padding) must not close it
  assert(!drawer.classList.contains('hidden'), 'a click inside #toc-drawer keeps it open');
});
