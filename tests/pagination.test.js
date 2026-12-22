// tests/pagination.test.js — pagination unit tests (image-token mechanism)
//
// Loads the REAL renderer.js in jsdom (see tests/browser.js) with a synthetic
// layout model, and feeds it chapter HTML fragments built after the real PDB layout:
//   - spine idx 4  文前彩插: 3 consecutive block-level images — the bug case
//   - spine idx 5  题记:     inline footnote-marker images (must stay excluded)
//
// Everything under test is real code: fixInlineGlyphs, injectImageTokens,
// repaginateNow, computePageTops, buildDisplay, sliceTextNodes.
'use strict';
const { test, assert, assertEq } = require('./harness');
const { createAppEnv, installSyntheticLayout } = require('./browser');

// ---------- synthetic fragments in the real PDB style (srcs shortened) ----------
// spine idx 4 — 文前彩插: title, then 3 consecutive block images, then a caption
const IDX4 = [
  '<p height="1em" width="0pt" align="center"><font size="5"><b>文前彩插</b></font></p>',
  '<p height="1em" width="0pt" align="center"><img align="baseline" height="1283" src="530.jpg" width="1004"></img></p>',
  '<p height="1em" width="0pt" align="center"><img align="baseline" height="1067" src="547.jpg" width="820"></img></p>',
  '<p height="1em" width="0pt" align="center"><img align="baseline" height="1162" src="555.jpg" width="979"></img></p>',
  '<p height="1em" width="0pt" align="center"><font size="2"><font color="#146eb4">留学日本时摄（1903年）</font></font></p>',
].join('');

// spine idx 5 — 题记: title + inline footnote-marker image (height 15 => inline-glyph)
const IDX5 = '<p height="1em" width="0pt" align="center"><font size="4"><b>题记</b></font>' +
  '<img align="top" height="15" src="633.jpg" width="15"></img></p>';

// Long CJK text (no ASCII words, no spaces — keeps line-wrap math exact)
const T1 = '春风又绿江南岸明月何时照我还'.repeat(20);   // 280 chars
const T2 = '莫听穿林打叶声何妨吟啸且徐行'.repeat(10);   // 140 chars
const MIXED = '<p height="1em" width="0pt" align="justify">' + T1 + '</p>' +
  '<p height="1em" width="0pt" align="center"><img align="baseline" height="900" src="777.jpg" width="800"></img></p>' +
  '<p height="1em" width="0pt" align="justify">' + T2 + '</p>';

// Regression fixture (bad1.azw3 ch1): ONE top-level <p> that spans several pages
// with a block image in the middle — page cuts fall INSIDE it, so its display
// clones go through sliceTextNodes (the slicing path), never the whole-clone
// path. Before the IMG/HR guard, the empty-shell prune deleted in-range <img>s
// from sliced clones (an img has textContent === '' and querySelector('img,hr')
// only searches descendants), so 13 of the chapter's 21 images never rendered.
const SPAN_A = '回望过去岁月峥嵘征程漫漫'.repeat(14);   // 12*14 = 168 chars
const SPAN_B = '薪火相传接续奋斗'.repeat(10);           // 8*10 = 80 chars
const SPANIMG = '<p height="1em" width="0pt" align="justify">' + SPAN_A +
  '<img align="baseline" height="900" src="span.jpg" width="800"></img>' + SPAN_B + '</p>';

// ---------- helpers ----------
const DEFAULTS = { lineH: 28, charsPerLine: 14, imgH: 200, viewport: 220 };

function setup(html, opts) {
  const dom = createAppEnv();
  const model = installSyntheticLayout(dom, Object.assign({}, DEFAULTS, opts || {}));
  const w = dom.window;
  // run the REAL preprocessor (classifies small images as inline-glyph) before
  // the chapter enters the content DOM, exactly like the app does
  w.document.getElementById('page-content').innerHTML = w.fixInlineGlyphs(html);
  return { dom, w, model };
}

function pageText(w, k) {
  w.buildDisplay(k);
  const out = [];
  const tw = w.document.createTreeWalker(w.document.getElementById('page-display'), w.NodeFilter.SHOW_TEXT);
  let n;
  while ((n = tw.nextNode())) {
    if (!n.nodeValue) continue;
    // visible text only: the .img-token span is display:none — never paints
    const p = n.parentElement;
    if (p && p.closest && p.closest('.img-token')) continue;
    out.push(n.nodeValue);
  }
  return out.join('');
}

function pageImgSrcs(w, k) {
  w.buildDisplay(k);
  return [...w.document.querySelectorAll('#page-display img:not(.inline-glyph)')]
    .map((im) => im.getAttribute('src'));
}

// ---------- tests: token injection ----------
test('injectImageTokens: every block image gets exactly one 1-char token in front (idx 4 real HTML)', async () => {
  const { w } = setup(IDX4);
  await w.repaginateNow();
  const content = w.document.getElementById('page-content');
  const imgs = content.querySelectorAll('img:not(.inline-glyph)');
  assertEq(imgs.length, 3, '3 block images in idx 4 fragment');
  for (const img of imgs) {
    const prev = img.previousSibling;
    assert(prev && prev.nodeType === 1 && prev.classList.contains('img-token'),
      'token span immediately before <img ' + img.getAttribute('src') + '>');
    assertEq(prev.textContent, '\u200e', 'token is the invisible U+200E');
    assertEq(prev.textContent.length, 1, 'token length is exactly 1');
    assertEq(prev.style.display, 'none', 'token must not paint (display:none)');
  }
});

test('token makes the image paragraph a 1-char block (filteredTextLen)', async () => {
  const { w } = setup(IDX4);
  await w.repaginateNow();
  const content = w.document.getElementById('page-content');
  for (const p of content.querySelectorAll('p')) {
    if (p.querySelector('img:not(.inline-glyph)')) {
      assertEq(w.filteredTextLen(p), 1, 'image <p> counts as exactly 1 filtered char');
    }
  }
});

test('idempotent: repeated repaginateNow never duplicates tokens', async () => {
  const { w } = setup(IDX4);
  await w.repaginateNow();
  await w.repaginateNow();
  await w.repaginateNow();
  const content = w.document.getElementById('page-content');
  assertEq(content.querySelectorAll('.img-token').length, 3, 'still one token per image after 3 repaginations');
  for (const img of content.querySelectorAll('img:not(.inline-glyph)')) {
    assert(img.previousSibling && img.previousSibling.classList.contains('img-token'), 'token still immediately before image');
  }
});

test('inline glyphs (idx 5 real HTML) get NO token and keep their text length', async () => {
  const { w } = setup(IDX5);
  const img = w.document.querySelector('#page-content img');
  assert(img.classList.contains('inline-glyph'), 'fixInlineGlyphs classified height=15 img as inline-glyph');
  await w.repaginateNow();
  const content = w.document.getElementById('page-content');
  assertEq(content.querySelectorAll('.img-token').length, 0, 'no token for inline glyphs');
  assertEq(w.filteredTextLen(content.querySelector('p')), 2, '题记 = 2 chars, unaffected by the glyph');
  const cuts = w.__internals.pageCharCuts;
  assertEq(cuts.length, 2, 'tiny chapter = 1 page');
  const t = pageText(w, 0);
  assertEq(t, '题记', 'title text renders');
  assertEq(w.document.querySelectorAll('#page-display img.inline-glyph').length, 1, 'inline glyph renders inside the text');
});

test('repaginateNow waits for pending images; shows badge + no content until settled', async () => {
  const { w } = setup(IDX4);
  const badge = w.document.getElementById('loading-badge');
  const img = w.document.querySelector('#page-content img:not(.inline-glyph)');
  // Simulate an image that is still loading: complete=false until a load event fires.
  // (Own property shadows the test-env prototype patch that marks all imgs complete.)
  Object.defineProperty(img, 'complete', { configurable: true, value: false });
  const p = w.repaginateNow();   // async — must NOT have paginated yet
  assert(!badge.classList.contains('hidden'), 'loading badge visible while an image is pending');
  assertEq(w.__internals.pageCharCuts.length, 0, 'no page cuts before the pending image settles');
  assertEq(w.__internals.pageTops, null, 'no page table while waiting');
  assertEq(w.document.getElementById('page-display').innerHTML, '', 'page area empty while waiting');
  img.dispatchEvent(new w.Event('load'));   // image arrives
  await p;
  assert(badge.classList.contains('hidden'), 'badge hidden once pagination is done');
  assertEq(w.__internals.pageCharCuts.length, 6, 'pagination ran after the image settled (5 pages)');
});

// ---------- tests: the actual bug — consecutive images must be separable ----------
test('consecutive images: a page boundary between every two adjacent images (idx 4 real HTML)', async () => {
  const { w } = setup(IDX4);
  await w.repaginateNow();
  const cuts = w.__internals.pageCharCuts.slice();
  const pages = cuts.length - 1;
  assertEq(pages, 5, 'title | img1 | img2 | img3 | caption (viewport fits exactly one image)');
  assertEq(JSON.stringify(cuts), JSON.stringify([0, 4, 5, 6, 7, 20]), 'one cut per image boundary');

  const perPage = [];
  for (let k = 0; k < pages; k++) perPage.push(pageImgSrcs(w, k));
  for (let k = 0; k < pages; k++) {
    assert(perPage[k].length <= 1, 'page ' + k + ' has at most 1 block image (got ' + perPage[k].length + ')');
  }
  const flat = perPage.reduce((a, b) => a.concat(b), []);
  assertEq(JSON.stringify(flat), JSON.stringify(['530.jpg', '547.jpg', '555.jpg']),
    'each image appears exactly once, in original order');
});

test('image pages keep their token invisible; text pages carry no image', async () => {
  const { w } = setup(IDX4);
  await w.repaginateNow();
  const pages = w.__internals.pageCharCuts.length - 1;
  for (let k = 0; k < pages; k++) {
    w.buildDisplay(k);
    const disp = w.document.getElementById('page-display');
    const tokens = disp.querySelectorAll('span.img-token');
    for (const t of tokens) assertEq(t.style.display, 'none', 'token on page ' + k + ' stays display:none');
    const hasImg = disp.querySelectorAll('img:not(.inline-glyph)').length;
    assertEq(tokens.length, hasImg, 'page ' + k + ': one token per image it shows');
  }
});

// ---------- tests: no loss / no duplication across pages ----------
test('text+image mixed chapter: full text preserved, image exactly once, order kept', async () => {
  const { w } = setup(MIXED);
  await w.repaginateNow();
  const pages = w.__internals.pageCharCuts.length - 1;
  const allText = [];
  const allImgs = [];
  for (let k = 0; k < pages; k++) {
    allText.push(pageText(w, k));
    allImgs.push(...pageImgSrcs(w, k));
  }
  assertEq(allText.join(''), T1 + T2, 'concatenating pages in order reproduces the original text exactly');
  assertEq(JSON.stringify(allImgs), JSON.stringify(['777.jpg']), 'the single image appears exactly once');
});

test('pageCharCuts is monotone and covers the full chapter', async () => {
  const { w } = setup(IDX4);
  await w.repaginateNow();
  const cuts = w.__internals.pageCharCuts.slice();
  assert(cuts.length >= 2, 'at least one page');
  for (let k = 1; k < cuts.length; k++) assert(cuts[k] > cuts[k - 1], 'cut ' + k + ' strictly increasing');
  assertEq(cuts[0], 0, 'first cut is 0');
  assertEq(cuts[cuts.length - 1], w.filteredTextLen(w.document.getElementById('page-content')),
    'last cut = total filtered chars');
});

// ---------- regression: no phantom blank page at the end of the chapter ----------
// The page table (pageTops) is the page-count source of truth for the UI:
// pageCount() == pageTops.length. If it has one entry MORE than the pages, the
// UI offers a final "page" whose slice is [total, undefined) — buildDisplay
// renders nothing and the reader shows a blank page at every chapter end.
test('page table has one entry per page; every page (incl. the last) renders content', async () => {
  const { w } = setup(IDX4);
  await w.repaginateNow();
  const pages = w.__internals.pageCharCuts.length - 1;
  assertEq(w.__internals.pageTops.length, pages,
    'pageTops.length == number of pages (invariant: pageCharCuts.length == pageTops.length + 1)');
  assertEq(w.__internals.pageLineCounts.length, pages,
    'pageLineCounts.length == number of pages');
  for (let k = 0; k < pages; k++) {
    const hasText = pageText(w, k).replace(/\s+/g, '') !== '';
    const hasImg = pageImgSrcs(w, k).length > 0;
    assert(hasText || hasImg,
      'page ' + k + (k === pages - 1 ? ' (LAST)' : '') + ' renders visible content (not blank)');
  }
});

// ---------- regression: images inside a SPANNING child (bad1.azw3 ch1) ----------
// The whole chapter is ONE top-level <p>; with >1 page, every display clone of
// it is built by sliceTextNodes — the path whose empty-shell prune used to
// delete in-range <img>s (no textContent, no descendant img/hr => "empty shell").
test('spanning child: block image inside survives slicing exactly once, text kept', async () => {
  const { w } = setup(SPANIMG);
  await w.repaginateNow();
  const cuts = w.__internals.pageCharCuts.slice();
  const pages = cuts.length - 1;
  assert(pages >= 2, 'fixture spans multiple pages so a cut falls inside the child (got ' + pages + ')');
  const allText = [];
  const allImgs = [];
  for (let k = 0; k < pages; k++) {
    allText.push(pageText(w, k));
    allImgs.push(...pageImgSrcs(w, k));
  }
  assertEq(JSON.stringify(allImgs), JSON.stringify(['span.jpg']),
    'the image inside the spanning child appears exactly once across all pages');
  assertEq(allText.join(''), SPAN_A + SPAN_B,
    'text around the image is preserved in order (no slicing loss)');
});

test('sliceTextNodes: IMG/HR guard — in-range kept, out-of-range still dropped', async () => {
  const { w } = setup('<p>占位</p>');
  // Detached root in raw filtered-char coords: AAAA=[0,4), img@acc=4, hr, BBBB=[4,8)
  const mkRoot = () => {
    const d = w.document.createElement('div');
    d.innerHTML = '<span>AAAA</span><img src="a.jpg"></img><hr></hr><span>BBBB</span>';
    return d;
  };
  // Window covering the img position (acc=4 in [2,6)): must survive the prune.
  const r1 = mkRoot();
  w.sliceTextNodes(r1, 2, 6);
  assertEq(r1.querySelectorAll('img').length, 1, 'in-range IMG survives the empty-shell prune');
  assertEq(r1.querySelectorAll('hr').length, 1, 'HR survives (cloneFrom keeps it too)');
  assertEq([...r1.querySelectorAll('span')].map((s) => s.textContent).join(''), 'AABB',
    'text on both sides of the image is sliced to the window');
  // Window excluding the img (acc=4 >= hi=3): stray pass must still drop it.
  const r2 = mkRoot();
  w.sliceTextNodes(r2, 0, 3);
  assertEq(r2.querySelectorAll('img').length, 0, 'out-of-range IMG dropped by the stray pass');
  assertEq(r2.querySelectorAll('hr').length, 1, 'HR kept even on a page without the image');
  assertEq([...r2.querySelectorAll('span')].map((s) => s.textContent).join(''), 'AAA',
    'out-of-range text emptied and its shell pruned');
});

// (tests are registered into the shared harness; tests/run.js drives them)

