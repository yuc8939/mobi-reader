// tests/panel-align.test.js — pins "both panels' top == the toolbar's bottom edge":
//   in READER mode #size-panel and #light-panel must sit exactly at the bottom
//   edge of the (hidden) top bar, i.e. panel top = --bezel + --topbar-h, where
//   --topbar-h is the toolbar's border-box height. The invariant is pinned two
//   ways: a STRUCTURAL pin — both base rules must literally declare
//   `top: calc(var(--bezel) + var(--topbar-h))` (no raw px), and a DERIVED pin
//   — --topbar-h must equal the sum of #topbar's / .icon-btn's DECLARED box
//   components, re-computed here from source. Widen --bezel later and the calc
//   links automatically; change toolbar geometry without updating --topbar-h
//   and this file goes red. (The test env strips <link> — no layout engine — so
//   all geometry is pinned at CSS source level, same pattern as tests/size.test.js.)
'use strict';
const fs = require('fs');
const path = require('path');
const { test, assert, assertEq } = require('./harness');

function readCss() { return fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8'); }

// First `sel {` rule whose body matches `filter` (copied verbatim from tests/size.test.js).
function cssRuleBody(css, sel, filter) {
  // First `sel {` rule whose body matches `filter` (default: declares
  // `position:`) — the multi-selector font-family rule also lists the panel,
  // and theme overrides may not match the filter.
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

// The :root {} block that owns --bezel — where --topbar-h must live too.
function bezelRootBlock(css) {
  const i = css.indexOf('--bezel:');
  assert(i >= 0, 'style.css must declare --bezel');
  const open = css.lastIndexOf(':root {', i);
  assert(open >= 0, '--bezel must be declared in a :root {} block');
  return css.slice(open + ':root {'.length, css.indexOf('}', open));
}

test("both panels' reader top is tied to the toolbar bottom via variables (no raw px)", () => {
  const css = readCss();
  for (const sel of ['#size-panel', '#light-panel']) {
    const body = cssRuleBody(css, sel);
    assert(/top:\s*calc\(var\(--bezel\) \+ var\(--topbar-h\)\)/.test(body),
      sel + ' base top must be exactly calc(var(--bezel) + var(--topbar-h)) — no raw px (got: ' +
      ((body.match(/top:\s*[^;]+/) || ['none'])[0]) + ')');
  }
});

test("--topbar-h equals the sum of #topbar's declared box components (derived)", () => {
  const css = readCss();
  // Toolbar border-box height, re-derived from DECLARED values only:
  //   2×#topbar padding-y + #topbar border-bottom width
  //   + .icon-btn line (font-size × unitless line-height) + 2×.icon-btn vertical padding.
  const tb = cssRuleBody(css, '#topbar');
  const mPadY = tb.match(/padding:\s*([\d.]+)(?:px|em)?\b/);
  assert(mPadY, 'cannot parse the padding shorthand from the #topbar rule');
  const padY = parseFloat(mPadY[1]);
  const mBB = tb.match(/border-bottom:\s*([\d.]+)(?:px|em)?\b/);
  assert(mBB, 'cannot parse the border-bottom width from the #topbar rule');
  const borderB = parseFloat(mBB[1]);
  const ib = cssRuleBody(css, '.icon-btn', /font-size:/);
  const mFs = ib.match(/font-size:\s*([\d.]+)(?:px|em)?\b/);
  assert(mFs, 'cannot parse the font-size from the .icon-btn rule');
  const fs = parseFloat(mFs[1]);
  const mLh = ib.match(/line-height:\s*([\d.]+)(?![.\d])/);
  assert(mLh, 'cannot parse the UNITLESS line-height from the .icon-btn rule');
  const lh = parseFloat(mLh[1]);
  const mPadV = ib.match(/padding:\s*([\d.]+)(?:px|em)?\b/);
  assert(mPadV, 'cannot parse the vertical padding from the .icon-btn rule');
  const padV = parseFloat(mPadV[1]);
  // currently: 8 + 8 + 1 + 15×1 + 4 + 4 = 40px
  const expected = 2 * padY + borderB + fs * lh + 2 * padV;
  const root = bezelRootBlock(css);
  const mT = root.match(/--topbar-h:\s*([\d.]+)px/);
  assert(mT, 'the :root block must declare --topbar-h (toolbar border-box height), got none');
  assertEq(parseFloat(mT[1]), expected,
    '--topbar-h (' + mT[1] + 'px) must equal the declared sum: 2×padY(' + padY + ') + border-bottom(' + borderB +
    ') + fs×lh(' + fs + '×' + lh + ') + 2×padV(' + padV + ') = ' + expected + 'px');
});

test('panel top resolves to exactly bezel + toolbar height (no overlap, no gap)', () => {
  const css = readCss();
  const root = bezelRootBlock(css);
  const mB = root.match(/--bezel:\s*([\d.]+)px/);
  assert(mB, 'the :root block must declare --bezel');
  const bezel = parseFloat(mB[1]);
  const mT = root.match(/--topbar-h:\s*([\d.]+)px/);
  assert(mT, 'the :root block must declare --topbar-h (toolbar border-box height), got none');
  const topbarH = parseFloat(mT[1]);
  // the toolbar bottom edge in #app coords: currently 36 + 40 = 76px
  const expected = bezel + topbarH;
  for (const sel of ['#size-panel', '#light-panel']) {
    const body = cssRuleBody(css, sel);
    const m = body.match(/top:\s*calc\(\s*(var\(--bezel\)|[\d.]+px)\s*\+\s*(var\(--topbar-h\)|[\d.]+px)\s*\)/);
    assert(m, sel + ' base top must be a two-term calc (got: ' + ((body.match(/top:\s*[^;]+/) || ['none'])[0]) + ')');
    const val = (t) => t.startsWith('var(--bezel)') ? bezel : t.startsWith('var(--topbar-h)') ? topbarH : parseFloat(t);
    const a = val(m[1]);
    const b = val(m[2]);
    assertEq(a + b, expected,
      sel + ' top resolves to ' + (a + b) + 'px (' + m[1] + ' + ' + m[2] + ') but bezel(' + bezel +
      ') + --topbar-h(' + topbarH + ') = ' + expected + 'px — no overlap, no gap');
  }
});

test('no rule hardcodes a raw px top on either panel (full sweep)', () => {
  const css = readCss().replace(/\/\*[\s\S]*?\*\//g, ''); // strip comments so braces inside them can't confuse the scan
  const bad = [];
  let i = 0;
  for (;;) { // naive brace sweep over every rule block in the file
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const close = css.indexOf('}', open);
    assert(close > open, 'unbalanced braces in style.css');
    const selector = css.slice(i, open).trim();
    const body = css.slice(open + 1, close);
    i = close + 1;
    if (!/#(light|size)-panel\b/.test(selector)) continue; // only rules naming a panel
    for (const m of body.matchAll(/top:\s*([^;}]+)/g)) {
      const at = m.index;
      if (at > 0 && /[-\w]/.test(body[at - 1])) continue; // margin-top: & co. are not the top property
      const v = m[1].trim();
      if (!/calc\(var\(--bezel\) \+ /.test(v)) bad.push(selector + ' → top: ' + v);
    }
  }
  assertEq(bad.length, 0, 'every top on a panel rule must be calc(var(--bezel) + …), got raw px elsewhere: ' + bad.join(' | '));
});

test('derived-sum premises hold (natural toolbar height)', () => {
  const css = readCss();
  // T2's derived sum only holds if the toolbar keeps a NATURAL height and the
  // .icon-btn row is still its tallest child — pin those premises here. If any
  // future change makes another child taller than the button row, re-derive.
  const tb = cssRuleBody(css, '#topbar');
  const mH = tb.match(/(?:^|[{;\s])(?:min-|max-)?height:\s/);
  assert(!mH, 'the #topbar rule must keep a natural height — no explicit height:/min-height:/max-height: (found: ' + (mH ? mH[0].trim() : '?') + ')');
  const ib = cssRuleBody(css, '.icon-btn', /font-size:/);
  const mLh = ib.match(/line-height:\s*([\d.]+)(?![.\d])/);
  assert(mLh, 'the .icon-btn rule must keep a UNITLESS line-height (row height = fs×lh only then)');
  assertEq(parseFloat(mLh[1]), 1, '.icon-btn line-height must stay the unitless value 1');
  const mFs = ib.match(/font-size:\s*([\d.]+)px\b/);
  assert(mFs, 'the .icon-btn rule must keep a numeric (px) font-size so its row height is statically computable');
  const fs = parseFloat(mFs[1]);
  const mPadV = ib.match(/padding:\s*([\d.]+)(?:px|em)?\b/);
  assert(mPadV, 'cannot parse the vertical padding from the .icon-btn rule');
  const padV = parseFloat(mPadV[1]);
  // button row height: currently 15×1 + 4+4 = 23px — must stay the tallest child of #topbar
  const btnRow = fs * parseFloat(mLh[1]) + 2 * padV;
  for (const sel of ['#book-title', '#page-indicator']) {
    const body = cssRuleBody(css, sel, /font-size:/);
    const mF = body.match(/font-size:\s*([\d.]+)px\b/);
    assert(mF, 'cannot parse the font-size from the ' + sel + ' rule');
    assert(parseFloat(mF[1]) < btnRow,
      sel + ' font-size (' + mF[1] + 'px) must stay below the .icon-btn row height (' + btnRow + 'px) — if a child grows taller than the button row, re-derive --topbar-h');
  }
});
