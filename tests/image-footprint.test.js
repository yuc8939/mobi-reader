// tests/image-footprint.test.js — normalizeImageFootprints settle-loop tests
//
// Real bug (some large-image chapter of a real PDB book, selftest log 2026-12-20): one chapter image
// (102.jpg, rendered 501px wide) has a NON-integer intrinsic height
// (~376.35px). The browser quantizes layout to 1/64px, so
// `getBoundingClientRect().height - currentPadding` jitters by ±1/64px
// depending on the padding that is currently set (log: 376.359375 ↔
// 376.34375). normalizeImageFootprints then computed a padding that FLIPPED
// by 1/64px every pass (7.640625 ↔ 7.65625). Every rewrite changed the
// content-box height by that sliver → the ResizeObserver fired (it observes
// subpixel changes too) → re-pagination → flip again: a perpetual loop —
// the "重新分页中…" badge forever, the page count oscillating 27↔28.
//
// The model below reproduces the logged oscillation exactly:
//   measured height = intrinsic + currentPadding + wobble(currentPadding)
// where the wobble is ±1/64px correlated with the written padding — the
// same ±1/64px alternation the real Chromium layout produced.
//
// Requirement under test: one settle pass must be a FIXED POINT of the
// feedback loop — after the first pass, a further pass (the one the RO
// would have scheduled) must leave every image padding UNCHANGED, or the
// reader re-paginates forever.
'use strict';
const { test, assert, assertEq } = require('./harness');
const { createAppEnv } = require('./browser');

const INTRINSIC0 = 376.3515625;   // off the 1/64px grid — like the real 102.jpg
const EPS = 1 / 64;               // browser subpixel quantum

function wobblyHeight(intrinsic, cur) {
  // ±1/64px measurement jitter correlated with the current padding —
  // reproduces the selftest.log alternation exactly.
  const w = (Math.round(cur * 64) % 2) === 0 ? EPS : -EPS;
  return intrinsic + cur + w;
}

function makeChapter(dom) {
  const win = dom.window;
  const content = win.document.getElementById('page-content');
  content.innerHTML = '<p><img src="102.jpg"></p>';
  const img = content.querySelector('img');
  let intrinsic = INTRINSIC0;
  const rect = () => {
    const cur = parseFloat(img.style.paddingBottom) || 0;
    const h = wobblyHeight(intrinsic, cur);
    return { top: 0, bottom: h, height: h, left: 0, right: 501, width: 501 };
  };
  img.getBoundingClientRect = rect;
  return {
    img,
    // intrinsic height jumps (font-size / zoom change): the guard must NOT
    // freeze a legitimate re-normalization.
    setIntrinsic(v) { intrinsic = v; },
    cur: () => parseFloat(img.style.paddingBottom) || 0,
  };
}

test('footprint: settle pass is a fixed point under RO feedback (no infinite re-pagination)', () => {
  const dom = createAppEnv();
  const win = dom.window;
  const ch = makeChapter(dom);

  // lhInt = round(fontSize*1.8) — jsdom computed fontSize is 16px → 29.
  const lhInt = 29;

  // Simulate the feedback loop: every pass that CHANGES a padding changes
  // the content-box height by the sliver → the ResizeObserver fires → one
  // more settle pass. A correct implementation settles in ONE pass.
  let roFires = 0;
  for (let i = 0; i < 8; i++) {
    const before = ch.img.style.paddingBottom;
    win.applyPagedGrid();
    if (ch.img.style.paddingBottom !== before) roFires++;
  }
  assertEq(roFires, 1,
    'padding must stop changing after the first pass (it fired ' + roFires +
    '/8 passes — the ResizeObserver feedback loop never settles)');
});

test('footprint: settled image total stays within the snap tolerance of the line lattice', () => {
  const dom = createAppEnv();
  const win = dom.window;
  const ch = makeChapter(dom);
  const lhInt = 29;

  for (let i = 0; i < 3; i++) win.applyPagedGrid();   // let it settle
  const total = INTRINSIC0 + ch.cur();
  const mod = total % lhInt;
  const dist = Math.min(mod, lhInt - mod);
  assert(dist <= 0.5 + 1e-9,
    'total image footprint ' + total + ' is ' + dist +
    'px from the ' + lhInt + 'px lattice (snap tolerance is 0.5px)');
});

test('footprint: a real layout change (font size) still re-normalizes', () => {
  const dom = createAppEnv();
  const win = dom.window;
  const ch = makeChapter(dom);

  win.applyPagedGrid();
  const p0 = ch.cur();

  ch.setIntrinsic(INTRINSIC0 + 40);   // e.g. a font-size step: rendered height +40px
  win.applyPagedGrid();
  assert(Math.abs(ch.cur() - p0) >= 0.5,
    'padding must track the new intrinsic height (was ' + p0 +
    ', now ' + ch.cur() + ' — the idempotency guard froze a legitimate update)');
});
