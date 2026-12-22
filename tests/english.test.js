// tests/english.test.js — pagination guardrails on synthetic deterministic
// English chapter fixtures (built by tests/make-synth-en.js, fixed-seed PRNG):
//
//   synth-en-a.html  short chapter — <hr>, <blockquote>, links, bare <br>,
//                    the "cross-examination?" page-boundary case
//   synth-en-b.html  long English prose: word-boundary and punctuation-start
//                    rules, one block-level image on its own page, footer nav
//
// The tests pin the CURRENT pagination result (pageCharCuts + per-page
// display) so an improved algorithm can be verified to produce identical
// pages. When an improvement intentionally changes the result, review the
// failing diff, then re-pin with:
//
//   node tests/make-expected.js
//
// Layout model (part of the pin, see tests/browser.js):
//   lineH=28, charsPerLine=14, block img=200px, viewport=220px
'use strict';
const fs = require('fs');
const path = require('path');
const { test, assert, assertEq } = require('./harness');
const { createAppEnv, installSyntheticLayout } = require('./browser');

const MODEL = { lineH: 28, charsPerLine: 14, imgH: 200, viewport: 220 };
const FIX = (f) => path.join(__dirname, 'fixtures', f);

function setup(fixtureFile) {
  const html = fs.readFileSync(FIX(fixtureFile), 'utf8');
  const dom = createAppEnv();
  installSyntheticLayout(dom, MODEL);
  const w = dom.window;
  w.document.getElementById('page-content').innerHTML = w.fixInlineGlyphs(html);
  return { dom, w };
}

// Visible text of page k (.img-token spans are display:none -> never count).
function pageText(w, k) {
  w.buildDisplay(k);
  const out = [];
  const tw = w.document.createTreeWalker(w.document.getElementById('page-display'), w.NodeFilter.SHOW_TEXT);
  let n;
  while ((n = tw.nextNode())) {
    if (!n.nodeValue) continue;
    const p = n.parentElement;
    if (p && p.closest && p.closest('.img-token')) continue;
    out.push(n.nodeValue);
  }
  return out.join('');
}

const stripWS = (s) => s.replace(/\s+/g, '');
const expected = (fixtureFile) =>
  JSON.parse(fs.readFileSync(FIX(fixtureFile.replace(/\.html$/, '.expected.json')), 'utf8'));

// Register the full pin for one fixture.
function pinFixture(label, fixtureFile) {
  const exp = expected(fixtureFile);

  test(label + ': exact pageCharCuts (' + (exp.cuts.length - 1) + ' pages)', async () => {
    const { w } = setup(fixtureFile);
    await w.repaginateNow();
    assertEq(JSON.stringify(w.__internals.pageCharCuts), JSON.stringify(exp.cuts), 'pageCharCuts');
  });

  test(label + ': every page displays exactly the expected visible text', async () => {
    const { w } = setup(fixtureFile);
    await w.repaginateNow();
    for (let k = 0; k < exp.pages.length; k++) {
      assertEq(stripWS(pageText(w, k)), exp.pages[k].text,
        'page ' + k + ' text (cuts ' + w.__internals.pageCharCuts[k] + '...' + w.__internals.pageCharCuts[k + 1] + ')');
    }
  });

  test(label + ': images and <hr> land on exactly the expected pages', async () => {
    const { w } = setup(fixtureFile);
    await w.repaginateNow();
    const pages = w.__internals.pageCharCuts.length - 1;
    const got = [];
    for (let k = 0; k < pages; k++) {
      w.buildDisplay(k);
      const disp = w.document.getElementById('page-display');
      got.push([
        [...disp.querySelectorAll('img')].map((i) => i.getAttribute('src')),
        disp.querySelectorAll('hr').length,
      ]);
    }
    assertEq(JSON.stringify(got), JSON.stringify(exp.pages.map((p) => [p.imgs, p.hrs])),
      'per-page img/hr distribution');
  });

  // NOTE: the former "no page starts with punctuation" generic pin was removed in this batch —
  // kinsoku contract ② (S2, punctStartFix pull-back deleted): under height forcing a page MAY
  // start with punctuation. Per-cut behavior is pinned by the data files instead.

  test(label + ': page table has one entry per page; no blank pages (incl. the last)', async () => {
    // pageCount() == pageTops.length drives the UI's last-page check; an
    // over-long table offers a phantom final page that renders blank.
    const { w } = setup(fixtureFile);
    await w.repaginateNow();
    const pages = exp.cuts.length - 1;
    assertEq(w.__internals.pageTops.length, pages, 'pageTops.length == number of pages');
    assertEq(w.__internals.pageLineCounts.length, pages, 'pageLineCounts.length == number of pages');
    for (let k = 0; k < pages; k++) {
      const hasText = stripWS(pageText(w, k)) !== '';
      w.buildDisplay(k);
      const hasImg = w.document.getElementById('page-display').querySelectorAll('img').length > 0;
      assert(hasText || hasImg,
        'page ' + k + (k === pages - 1 ? ' (LAST)' : '') + ' renders visible content (not blank)');
    }
  });

  test(label + ': image pages carry no text (model: 200px img + 28px line > 220px viewport)', async () => {
    const { w } = setup(fixtureFile);
    await w.repaginateNow();
    const pages = w.__internals.pageCharCuts.length - 1;
    for (let k = 0; k < pages; k++) {
      w.buildDisplay(k);
      const disp = w.document.getElementById('page-display');
      if (disp.querySelectorAll('img').length) assertEq(stripWS(pageText(w, k)), '', 'page ' + k + ' is image-only');
    }
  });
}

// ---------- TOC (filepos anchor) jumps land on the anchor's OWN page ----------
// Paged mode must map the anchor via pageCharCuts (char space). Mapping it via
// pixel offset + pageTops is wrong here: pageTops is a zero placeholder in
// paged mode, so pageIndexAt() resolves EVERY anchor to the chapter's LAST
// page — the reported "目录跳转位置不对" bug.
test('synth-en-a: TOC anchors land on the page containing them (not the last page)', async () => {
  const { w } = setup('synth-en-a.html');
  await w.repaginateNow();
  const cuts = w.__internals.pageCharCuts;
  const last = cuts.length - 2;
  // [anchor text, expected 0-based page] — positions from the pinned cuts:
  // "Weekly sketch" @20 -> [0,43) p0; "Related links" @1697 -> [1689,1767) p18;
  // "the builder notes" @1828 -> [1767,1845) p19. None of them is the last page (21).
  const cases = [['Weekly sketch', 0], ['Related links', 18], ['the builder notes', 19]];
  for (const [text, want] of cases) {
    w.__setPendingAnchor({ text, before: '', hint: 0 });
    const ok = w.scrollToAnchor();
    assert(ok, 'anchor [' + text + '] resolved (not the fraction fallback)');
    assertEq(w.__internals.curPage, want, 'anchor [' + text + '] lands on page ' + want);
    assert(w.__internals.curPage !== last, 'anchor [' + text + '] must not land on the last page (' + last + ')');
    assert(pageText(w, want).includes(text), 'page ' + want + ' displays [' + text + ']');
  }
});

// ---------- absolute reading position (persistent across re-pagination) ----------
// readingPos = { chapter, off } where off is a FILTERED-CHAR offset (the
// layout-independent char space pageCharCuts is built in). ONLY reading
// actions (page turn, jump, open/restore) SET it. A re-pagination (window
// resize, font size, font change) NEVER moves it — it only re-derives the
// page FROM the position (the page that now contains that content).
// The page NUMBER is layout-dependent (boundaries change with every layout);
// the absolute position is not: 220 -> 280 -> 220 must return to the ORIGINAL
// page, while a capture-at-re-pagination model would drift on every cycle.

test('pageAtFilteredOffset: every offset maps to the page whose range contains it', async () => {
  const { w } = setup('synth-en-a.html');
  await w.repaginateNow();
  const cuts = w.__internals.pageCharCuts;
  const total = cuts[cuts.length - 1];
  assertEq(w.pageAtFilteredOffset(0), 0, 'offset 0 -> page 0');
  for (let off = 1; off < total; off += 7) {
    const k = w.pageAtFilteredOffset(off);
    assert(cuts[k] <= off && off < cuts[k + 1],
      'offset ' + off + ' is inside page ' + k + ' [' + cuts[k] + ',' + cuts[k + 1] + ')');
  }
  assertEq(w.pageAtFilteredOffset(total), cuts.length - 2, 'offset past the end clamps to the last page');
});

test('page turn sets the absolute reading position; re-pagination never moves it', async () => {
  const M220 = { lineH: 28, charsPerLine: 14, imgH: 200, viewport: 220 };
  const M280 = { lineH: 28, charsPerLine: 14, imgH: 200, viewport: 280 };
  const { dom, w } = setup('synth-en-a.html');
  w.__setBook({ path: 'test', spine: [{ id: 'a' }] });
  await w.settleAndSnap();   // establish the v220 table (deterministic == the pin)
  const v220 = w.__internals.pageCharCuts.slice();
  assertEq(JSON.stringify(v220), JSON.stringify([0, 43, 141, 237, 332, 429, 524, 622, 720, 815, 912, 1010, 1107, 1203, 1301, 1397, 1494, 1591, 1689, 1767, 1845, 1926, 1954]),
    'v220 table (22 pages) as pinned');
  // [old page, new page that CONTAINS the old page's first line]:
  // v280 table = [0,82,219,355,493,630,768,907,1048,1188,1328,1466,1607,1736,1845,1943,1954]
  // (16 pages); the four cases below are measured from that table.
  const cases = [[5, 3], [11, 7], [16, 11], [19, 13]];
  for (const [oldP, wantNewP] of cases) {
    // v220 layout, READING action: the reader turns to old page oldP
    installSyntheticLayout(dom, M220);
    await w.settleAndSnap();
    w.goToPage(oldP);
    const off = v220[oldP];
    assertEq(w.__internals.readingPos.chapter, 0, 'page turn records the chapter');
    assertEq(w.__internals.readingPos.off, off,
      'page turn records the absolute position (first line of page ' + oldP + ', offset ' + off + ')');
    const oldText = stripWS(pageText(w, oldP)).slice(0, 12);
    // THE LAYOUT CHANGE (window resize / font change) settles
    installSyntheticLayout(dom, M280);
    await w.settleAndSnap();
    const cuts = w.__internals.pageCharCuts;
    assertEq(JSON.stringify(cuts), JSON.stringify([0, 82, 219, 355, 493, 630, 768, 907, 1048, 1188, 1328, 1466, 1607, 1736, 1845, 1943, 1954]),
      'layout change rebuilt the table (16 pages)');
    const k = w.__internals.curPage;
    assert(cuts[k] <= off && off < cuts[k + 1],
      'restored page ' + k + ' contains the reading position (offset ' + off + ')');
    assertEq(k, wantNewP, 'old page ' + oldP + ' -> new page ' + wantNewP + ' (by content, not by page number)');
    assert(stripWS(pageText(w, k)).includes(oldText),
      'the text the reader was on (' + JSON.stringify(oldText) + ') is on the displayed page');
    // THE ABSOLUTE POSITION DID NOT MOVE with the re-pagination:
    assertEq(w.__internals.readingPos.off, off,
      're-pagination does not move the absolute reading position');
    // ROUND TRIP: back to v220 -> the ORIGINAL page (a capture-at-re-pagination
    // model would re-anchor to the new page's top and drift away)
    installSyntheticLayout(dom, M220);
    await w.settleAndSnap();
    assertEq(JSON.stringify(w.__internals.pageCharCuts), JSON.stringify(v220),
      'round trip rebuilt the original table');
    assertEq(w.__internals.curPage, oldP,
      'round trip returns to the original page ' + oldP + ' (position stable across re-paginations)');
    assertEq(w.__internals.readingPos.off, off,
      'position still unchanged after the round trip');
  }
});

test('jump records the EXACT anchor as the position; a later re-pagination keeps it there', async () => {
  const M220 = { lineH: 28, charsPerLine: 14, imgH: 200, viewport: 220 };
  const M280 = { lineH: 28, charsPerLine: 14, imgH: 200, viewport: 280 };
  const { dom, w } = setup('synth-en-a.html');
  w.__setBook({ path: 'test', spine: [{ id: 'a' }] });
  await w.settleAndSnap();
  const v220 = w.__internals.pageCharCuts.slice();
  // "Related links" @1697 -> v220 page 18 [1689,1767) (see the anchor test above)
  w.__setPendingAnchor({ text: 'Related links', before: '', hint: 0 });
  assert(w.scrollToAnchor(), 'anchor resolved');
  assertEq(w.__internals.curPage, 18, 'jump lands on page 18');
  const off = w.__internals.readingPos.off;
  assert(off >= v220[18] && off < v220[19],
    'jump records the anchor offset inside page 18 [' + v220[18] + ',' + v220[19] + ')');
  assert(off > v220[4], 'the recorded position is the ANCHOR (offset ' + off + '), not just the page top (' + v220[4] + ')');
  // a LATER layout change keeps the reader on the page containing the anchor
  installSyntheticLayout(dom, M280);
  await w.settleAndSnap();
  const cuts = w.__internals.pageCharCuts;
  const k = w.__internals.curPage;
  assert(cuts[k] <= off && off < cuts[k + 1],
    'restored page ' + k + ' contains the anchor offset ' + off);
  assert(pageText(w, k).includes('Related links'),
    'the anchor text is on the displayed page after re-pagination');
  assertEq(w.__internals.readingPos.off, off, 're-pagination does not move the absolute reading position');
});

pinFixture('synth-en-a', 'synth-en-a.html');
pinFixture('synth-en-b', 'synth-en-b.html');

// ---------- explicit behavior pins (visible intent, beyond the data pin) ----------

test('synth-en-a: "cross-examination?" boundary — word stays whole (p1 ends the word, p2 starts "?")', async () => {
  // New contract after S2 removed the punctStartFix pull-back (kinsoku contract ②):
  // a height-forced page may start with punctuation, so the cut no longer gets yanked
  // back over the "?" into the middle of "cross-examination". The old split would have
  // broken the hyphenated word; it is gone: p1 keeps the complete word and p2 opens on
  // "?". (Expected files re-pinned with tests/make-expected.js.)
  const { w } = setup('synth-en-a.html');
  await w.repaginateNow();
  const p1 = pageText(w, 1);
  const p2 = pageText(w, 2);
  assert(p1.endsWith('cross-examination'), 'p1 ends with "cross-examination" (got …' + JSON.stringify(p1.slice(-30)) + ')');
  assert(p2.startsWith('?'), 'p2 starts with "?" (got ' + JSON.stringify(p2.slice(0, 8)) + ')');
});

test('synth-en-b: the image sits alone on page 3, between the tagline and the first body paragraph', async () => {
  const { w } = setup('synth-en-b.html');
  await w.repaginateNow();
  const pages = w.__internals.pageCharCuts.length - 1;
  assertEq(pages, 102, 'synth-en-b is 102 pages in the pinned model');
  for (let k = 0; k < pages; k++) {
    w.buildDisplay(k);
    const n = w.document.querySelectorAll('#page-display img').length;
    assertEq(n, k === 3 ? 1 : 0, 'page ' + k + ' has ' + (k === 3 ? '1 image' : 'no image'));
  }
});

test('synth-en-a/synth-en-b: full visible text preserved across pages (whitespace-insensitive), nothing lost, nothing duplicated', async () => {
  for (const f of ['synth-en-a.html', 'synth-en-b.html']) {
    const { w } = setup(f);
    const contentText = (() => {
      const out = [];
      const tw = w.document.createTreeWalker(w.document.getElementById('page-content'), w.NodeFilter.SHOW_TEXT);
      let n;
      while ((n = tw.nextNode())) {
        if (!n.nodeValue) continue;
        const p = n.parentElement;
        if (p && p.closest && p.closest('.img-token')) continue;
        out.push(n.nodeValue);
      }
      return stripWS(out.join(''));
    })();
    await w.repaginateNow();
    const pages = w.__internals.pageCharCuts.length - 1;
    let flat = '';
    for (let k = 0; k < pages; k++) flat += stripWS(pageText(w, k));
    assertEq(flat, contentText, f + ': concatenated pages === chapter text');
  }
});
