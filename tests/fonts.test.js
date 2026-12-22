// tests/fonts.test.js — the app EMBEDS the Source Han (思源) variable fonts:
// one variable family per reading font (song/hei), 100+ unicode-range woff2
// slices each (full Simplified-Chinese coverage, lazy-loaded per range). The
// variable wght axis carries the 5-step REAL-weight ladder (400/500/600/700/900),
// so song/hei need NEITHER a system font install NOR pseudo-bold.
// (jsdom does no font loading, so these pin the embedding at source level —
// same pattern as the style.css guards in size.test.js.)
'use strict';
const fs = require('fs');
const path = require('path');
const { test, assert, assertEq } = require('./harness');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// All @font-face blocks declaring the given font-family.
function faceBlocks(cssText, family) {
  const out = [];
  for (let i = -1; (i = cssText.indexOf('@font-face', i + 1)) >= 0;) {
    const open = cssText.indexOf('{', i);
    const body = cssText.slice(open + 1, cssText.indexOf('}', open));
    const m = body.match(/font-family:\s*'([^']+)'/);
    if (m && m[1] === family) out.push(body);
  }
  return out;
}

test('fonts.css embeds BOTH reading families as VARIABLE fonts (the ladder needs the wght axis)', () => {
  const c = read('fonts.css');
  for (const family of ['Noto Serif CJK SC', 'Noto Sans CJK SC']) {
    const blocks = faceBlocks(c, family);
    assertEq(blocks.length, 101,
      family + ': exactly 101 unicode-range slices (full SC coverage, fontsource 5.3.2)');
    for (const b of blocks) {
      const m = b.match(/font-weight:\s*(\d+)\s+(\d+)/);
      assert(m, family + ': every slice must declare a variable weight RANGE (not a fixed weight)');
      const lo = Number(m[1]), hi = Number(m[2]);
      assert(lo <= 400 && hi >= 900,
        family + ': weight range ' + lo + '-' + hi + ' must cover the 400..900 real-weight ladder');
      assert(/format\(\s*'woff2-variations'\s*\)/.test(b),
        family + ': slices must be woff2 variable fonts');
    }
  }
});

test('every embedded slice file exists on disk (the app is self-contained)', () => {
  const c = read('fonts.css');
  const urls = [...c.matchAll(/url\(\s*([^)']+)\s*\)/g)].map((m) => m[1]);
  assertEq(urls.length, 202, 'exactly 202 embedded slice files (101 per family)');
  for (const u of urls) {
    const p = path.join(ROOT, u.replace(/^\.\//, ''));
    assert(fs.existsSync(p), 'missing font file: ' + u);
    assert(fs.statSync(p).size > 1024, 'suspiciously small font file: ' + u);
  }
});

test('the embedded families are the FIRST entries of the song/hei stacks (so they are actually used)', () => {
  const css = read('style.css');
  const stackLead = (sel) => {
    const i = css.indexOf(sel);
    assert(i >= 0, sel + ' rule missing in style.css');
    const seg = css.slice(i, css.indexOf('}', i));
    const m = seg.match(/--font-body:\s*"([^"]+)"/);
    assert(m, sel + ' must declare --font-body');
    return m[1];
  };
  assertEq(stackLead(':root {'), 'Noto Serif CJK SC', 'song stack must lead with the embedded serif family');
  assertEq(stackLead(':root[data-font="hei"]'), 'Noto Sans CJK SC', 'hei stack must lead with the embedded sans family');
});

test('index.html loads fonts.css (the embedded fonts are active in the app)', () => {
  const html = read('index.html');
  assert(/<link\s+rel="stylesheet"\s+href="fonts\.css"/.test(html),
    'index.html must link fonts.css');
});
