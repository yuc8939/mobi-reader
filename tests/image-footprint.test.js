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

// --- noodle-mode regression (bad1.azw3, selftest 2026-12-24) ---------------
// The noodle easter egg shrinks the page hard (real app: lhInt 12, cap 138px).
// 138 is NOT a multiple of 12, and with a border-box max-height cap the capped
// image's CONTENT height is cap - paddingBottom, so the pad walk computed
// 138%12=6 → pad 6 → content 132 → mod 0 → pad 0 → content 138 → pad 6 …: a
// 0↔6px cycle on EVERY capped image. Each pad write changed #content's height
// → the ResizeObserver on #content fired → repaginate → cycle forever
// ("泡面时间" never settled). The fix floors --img-max-h to a whole multiple of
// lhInt, so a capped image's footprint is already ON the lattice and normalize
// has nothing to pad. Two pins: (a) the cap itself is lattice-aligned;
// (b) a capped tall image is a fixed point of the settle loop.

function setPageHeight(win, h) {
  Object.defineProperty(win.document.getElementById('page'), 'clientHeight',
    { configurable: true, get: () => h });
}

function capOf(win) {
  return parseFloat(win.document.documentElement.style.getPropertyValue('--img-max-h'));
}

test('footprint: --img-max-h is a whole multiple of the line lattice', () => {
  const dom = createAppEnv();
  const win = dom.window;
  // lhInt = round(16*1.8) = 29; topPad = round(1.5*29) = 44; marginV fallback
  // = ceil(2*0.6*16) = 20 → capAvail = 800 - 44 - 20 - 58 = 678 (NOT a
  // multiple of 29 — exactly the situation that produced the old 138px cap).
  setPageHeight(win, 800);
  win.applyPagedGrid();
  const lhInt = 29;
  const cap = capOf(win);
  assert(cap >= lhInt, 'cap ' + cap + ' must be at least one line height');
  assertEq(cap % lhInt, 0,
    'cap ' + cap + ' must be a multiple of lhInt ' + lhInt +
    ' (a non-aligned cap drives the pad walk into a 0↔(lhInt-mod)px cycle)');
  assert(cap <= 678, 'cap ' + cap + ' must not exceed the available height 678');
});

test('footprint: a capped tall image is a fixed point (noodle-mode convergence)', () => {
  const dom = createAppEnv();
  const win = dom.window;
  // Noodle-scale page: capAvail = 260 - 44 - 20 - 58 = 138 → old code capped
  // at 138 (the real bug); the fix floors it to floor(138/29)*29 = 116.
  setPageHeight(win, 260);
  const content = win.document.getElementById('page-content');
  content.innerHTML = '<p><img src="ch7.jpg"></p>';
  const img = content.querySelector('img');
  const INTRINSIC = 900;   // far taller than any page — always capped
  // Border-box cap model: the RENDERED height is min(intrinsic, cap) and does
  // NOT grow with paddingBottom (the cap includes the padding) — this is what
  // made the old cycle oscillate instead of settling.
  img.getBoundingClientRect = () => {
    const cap = capOf(win) || INTRINSIC;
    const h = Math.min(INTRINSIC, cap);
    return { top: 0, bottom: h, height: h, left: 0, right: 300, width: 300 };
  };
  // RO feedback simulation, same as the fixed-point test above: every pass that
  // CHANGES a padding re-fires the observer → one more settle pass.
  let roFires = 0;
  for (let i = 0; i < 8; i++) {
    const before = img.style.paddingBottom;
    win.applyPagedGrid();
    if (img.style.paddingBottom !== before) roFires++;
  }
  assertEq(roFires, 0,
    'a capped image must never be padded at all (fired ' + roFires +
    '/8 passes — the 0↔pad cycle of the noodle bug is back)');
  assertEq(img.style.paddingBottom, '', 'capped image must carry no bottom padding');
  const lhInt = 29;
  assertEq(capOf(win) % lhInt, 0,
    'the capped image footprint (' + capOf(win) + 'px) sits on the ' + lhInt + 'px lattice');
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
