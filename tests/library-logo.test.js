// tests/library-logo.test.js — S2: the redesigned 「我的图书馆」 icon
//   - the ❦ (U+2766) glyph is gone from index.html and renderer.js;
//   - the shelf header + empty state carry inline bookshelf marks
//     (.lib-logo--head ~20px, .lib-logo--hero ~96px), viewBox="0 0 48 48",
//     every stroke = currentColor (zero hardcoded color) so the three themes
//     adapt through var(--accent);
//   - the .lib-logo CSS rules reference zero external resources;
//   - an empty book title renders the mini mark instead of ❦, while a titled
//     book still shows its first character (logic untouched).
'use strict';
const fs = require('fs');
const path = require('path');
const { test, assert, assertEq } = require('./harness');
const { createAppEnv } = require('./browser');

function readHtml() { return fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'); }
function readCss() { return fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8'); }
function readJs() { return fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'); }

// The inline <svg class="lib-logo lib-logo--<mod>">…</svg> block in index.html.
function logoBlock(html, mod) {
  const m = html.match(new RegExp(
    '<svg\\s+class="lib-logo lib-logo--' + mod + '"[^>]*>[\\s\\S]*?</svg>'));
  if (!m) throw new Error('inline svg .lib-logo--' + mod + ' not found in index.html');
  return m[0];
}

test('❦ (U+2766) is gone: no glyph left in index.html or renderer.js', () => {
  assert(!/❦/.test(readHtml()), 'index.html has no ❦ anymore');
  assert(!/❦/.test(readJs()), 'renderer.js has no ❦ anymore');
});

test('head + hero inline bookshelf marks exist (one each), viewBox="0 0 48 48"', () => {
  const html = readHtml();
  assertEq((html.match(/lib-logo--head/g) || []).length, 1, 'exactly one .lib-logo--head mark');
  assertEq((html.match(/lib-logo--hero/g) || []).length, 1, 'exactly one .lib-logo--hero mark');
  for (const mod of ['head', 'hero']) {
    const block = logoBlock(html, mod);
    assert(/viewBox="0 0 48 48"/.test(block), '--' + mod + ': viewBox is "0 0 48 48"');
  }
});

test('both marks: every stroke is currentColor (no hardcoded hex / rgb)', () => {
  const html = readHtml();
  for (const mod of ['head', 'hero']) {
    const block = logoBlock(html, mod);
    assert(!/#[0-9a-fA-F]{3}\b/.test(block), '--' + mod + ': no hex color');
    assert(!/\brgba?\(/i.test(block), '--' + mod + ': no rgb()/rgba() color');
    const strokes = [...block.matchAll(/stroke="([^"]*)"/g)].map((m) => m[1]);
    assert(strokes.length > 0, '--' + mod + ': carries stroke attributes');
    for (const s of strokes) {
      assert(s === 'currentColor', '--' + mod + ': every stroke is currentColor (got "' + s + '")');
    }
  }
});

test('.lib-logo CSS rules: zero external resources (no url( / http)', () => {
  const css = readCss();
  const chunks = [...css.matchAll(/\.lib-logo[^{]*\{[^}]*\}/g)].map((m) => m[0]);
  assert(chunks.length >= 3, 'the .lib-logo base + --head/--hero size rules exist');
  const joined = chunks.join('\n');
  assert(!/url\s*\(/i.test(joined), 'no url() in the .lib-logo rules');
  assert(!/https?:\/\//i.test(joined), 'no http(s) reference in the .lib-logo rules');
});

test('cover-fallback: an empty title renders the mini bookshelf mark, not ❦', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  w.reader.getLibrary = async () => ({
    ok: true,
    books: [{ path: 'C:\\books\\blank.mobi', title: '   ', author: '', lastOpened: 0, chapter: 0, frac: 0 }],
  });
  await w.renderLibrary();
  const fb = w.document.querySelector('.cover-fallback');
  assert(fb, 'the empty-title book renders a .cover-fallback');
  const svg = fb.querySelector('svg.lib-logo');
  assert(svg, 'the fallback is the inline bookshelf mark (svg.lib-logo)');
  assert(/viewBox="0 0 48 48"/.test(fb.innerHTML), 'the mini mark uses the same 48×48 viewBox');
  assert(!/❦/.test(fb.textContent + fb.innerHTML), 'no ❦ glyph in the fallback');
});

test('cover-fallback: a titled book still shows its FIRST CHARACTER (logic untouched)', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  w.reader.getLibrary = async () => ({
    ok: true,
    books: [{ path: 'C:\\books\\t.mobi', title: '测试书', author: '', lastOpened: 0, chapter: 0, frac: 0 }],
  });
  await w.renderLibrary();
  const fb = w.document.querySelector('.cover-fallback');
  assert(fb && !fb.querySelector('svg'), 'a titled book keeps the text fallback (no svg)');
  assertEq(fb.textContent, '测', 'the first character is shown exactly as before');
});

// S1: #btn-lib inline bookshelf mark in the reader topbar — static pins L-A/L-B/L-C.

test('L-A: topbar #btn-lib carries exactly one inline bookshelf mark (.lib-logo--btn), viewBox "0 0 48 48"', () => {
  const html = readHtml();
  assertEq((html.match(/lib-logo--btn/g) || []).length, 1, 'exactly one .lib-logo--btn mark');
  const block = logoBlock(html, 'btn');
  assert(/viewBox="0 0 48 48"/.test(block), '--btn: viewBox is "0 0 48 48"');
  const openTag = block.slice(0, block.indexOf('>') + 1);
  assert(/fill="none"/.test(openTag), '--btn: svg carries fill="none"');
  assert(/stroke-linecap="round"/.test(openTag), '--btn: svg carries stroke-linecap="round"');
  assert(/stroke-linejoin="round"/.test(openTag), '--btn: svg carries stroke-linejoin="round"');
});

test('L-B: topbar mark = single-source geometry (same five d-values as --head), every stroke currentColor, zero hex/rgb', () => {
  const html = readHtml();
  const dsOf = (block) => [...block.matchAll(/d="([^"]*)"/g)].map((m) => m[1]);
  const btnBlock = logoBlock(html, 'btn');
  const headDs = dsOf(logoBlock(html, 'head'));
  const btnDs = dsOf(btnBlock);
  assertEq(headDs.length, 5, '--head: exactly five path d-values');
  assertEq(btnDs.length, 5, '--btn: exactly five path d-values');
  for (let i = 0; i < headDs.length; i++) {
    assertEq(btnDs[i], headDs[i], '--btn path ' + (i + 1) + ': d-value matches --head verbatim');
  }
  const strokes = [...btnBlock.matchAll(/stroke="([^"]*)"/g)].map((m) => m[1]);
  assert(strokes.length > 0, '--btn: carries stroke attributes');
  for (const s of strokes) {
    assert(s === 'currentColor', '--btn: every stroke is currentColor (got "' + s + '")');
  }
  assert(!/#[0-9a-fA-F]{3}\b/.test(btnBlock), '--btn: no hex color');
  assert(!/\brgba?\(/i.test(btnBlock), '--btn: no rgb()/rgba() color');
});

const HOME_GLYPH = String.fromCharCode(0x2302); // ⌂ (U+2302)
test('L-C: \u2302 (U+2302) is gone from index.html and renderer.js', () => {
  assert(!new RegExp(HOME_GLYPH).test(readHtml()), 'index.html has no \u2302 anymore');
  assert(!new RegExp(HOME_GLYPH).test(readJs()), 'renderer.js has no \u2302 anymore');
});

// S2: .lib-logo--btn size guard + three-theme color chain pins L-D/L-E.

test('L-D: .lib-logo--btn CSS: square numeric px <= derived .icon-btn font-size (--topbar-h guard); zero url(/http', () => {
  const css = readCss();
  // derive the button text-row size from source, do not hardcode (theme-icons T5 precedent)
  const iconBtn = css.match(/\.icon-btn\s*\{[^}]*\}/);
  assert(iconBtn, 'the .icon-btn base rule exists');
  const fsMatch = iconBtn[0].match(/font-size:\s*([\d.]+)px/);
  assert(fsMatch, '.icon-btn declares a numeric px font-size to derive from');
  const btnFontSize = parseFloat(fsMatch[1]);

  const m = css.match(/\.lib-logo--btn\s*\{([^}]*)\}/);
  assert(m, 'a .lib-logo--btn CSS rule exists in style.css');
  const body = m[1];
  const w = body.match(/\bwidth:\s*([\d.]+)px/);
  const h = body.match(/\bheight:\s*([\d.]+)px/);
  assert(w, '.lib-logo--btn width is a pure numeric px value');
  assert(h, '.lib-logo--btn height is a pure numeric px value');
  const wv = parseFloat(w[1]);
  const hv = parseFloat(h[1]);
  assertEq(wv, hv, '.lib-logo--btn is square (width === height)');
  assert(wv <= btnFontSize, '.lib-logo--btn ' + wv + 'px <= derived .icon-btn font-size ' + btnFontSize + 'px (--topbar-h=40px needs no re-derivation)');
  assert(!/url\s*\(/i.test(body), 'no url() in the .lib-logo--btn rule');
  assert(!/https?:\/\//i.test(body), 'no http(s) reference in the .lib-logo--btn rule');
});

test('L-E: color chain: .lib-logo base = display:block + color var(--accent); --accent in all three theme roots (paper/eink/night)', () => {
  const css = readCss();
  // exact base-class selector only — the --head/--hero/--mini modifiers must not count
  const base = [...css.matchAll(/\.lib-logo\s*([^{}]*)\{([^}]*)\}/g)]
    .map((m) => ({ sel: m[0].split('{')[0].trim(), body: m[2] }))
    .find((r) => r.sel === '.lib-logo');
  assert(base, 'the exact base rule ".lib-logo {…}" exists (not a modifier)');
  const disp = base.body.match(/display:\s*([^;}]*)/);
  assert(disp && disp[1].trim() === 'block', '.lib-logo declares display: block');
  const col = base.body.match(/\bcolor:\s*([^;}]*?)(?:;|\}|$)/);
  assert(col, '.lib-logo declares a color property');
  assert(/var\s*\(/.test(col[1]), '.lib-logo color is a var() reference (currentColor chain)');
  assert(!/#[0-9a-fA-F]{3}\b/.test(col[1]) && !/\brgba?\(/i.test(col[1]), '.lib-logo color carries no hex/rgb literal');

  const roots = [
    ['paper', /:root,\s*:root\[data-theme="paper"\]\s*\{([^}]*)\}/],
    ['eink', /:root\[data-theme="eink"\]\s*\{([^}]*)\}/],
    ['night', /:root\[data-theme="night"\]\s*\{([^}]*)\}/],
  ];
  for (const [name, re] of roots) {
    const m = css.match(re);
    assert(m, 'theme root block found: ' + name);
    assert(/--accent:\s*[^;]+/.test(m[1]), '--' + name + ' theme root declares --accent');
  }
});

// S3: jsdom behavior regression gates — the #btn-lib click semantics are unchanged
// by the logo swap (closeToLibrary: flush position → close book → back to shelf).

test('L-F: #btn-lib click returns to the shelf with the logo mark inside (no-book case)', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  const doc = w.document;
  // simulate an open-book state — replicate applyBook's class toggle
  const reader = doc.getElementById('reader');
  const library = doc.getElementById('library');
  reader.classList.remove('hidden');
  library.classList.add('hidden');

  const btn = doc.querySelector('#btn-lib');
  assert(btn, '#btn-lib exists in the topbar');
  const svg = btn.querySelector('svg.lib-logo--btn');
  assert(svg, 'the button carries the inline bookshelf mark (svg.lib-logo--btn)');
  assertEq(svg.querySelectorAll('path').length, 5, 'exactly five <path> children inside the mark');
  assertEq(btn.textContent.trim(), '', 'no leftover glyph text in the button');

  btn.click();
  await new Promise((r) => setTimeout(r, 30));
  assert(!library.classList.contains('hidden'), 'the shelf is visible again after click');
  assert(reader.classList.contains('hidden'), 'the reader is hidden again after click');
});

test('L-G: #btn-lib click flushes reading position first when a book is open', async () => {
  const dom = createAppEnv();
  const w = dom.window;
  const doc = w.document;
  // same simulated open-book state as L-F
  const reader = doc.getElementById('reader');
  const library = doc.getElementById('library');
  reader.classList.remove('hidden');
  library.classList.add('hidden');

  // a book is open (english/frame.test precedent) — the click must flush position first
  w.__setBook({ path: 'test', spine: [{ id: 'a' }] });

  const btn = doc.querySelector('#btn-lib');
  btn.click();
  await new Promise((r) => setTimeout(r, 30));

  assertEq(dom.__calls.flushPosition.length, 1, 'exactly one flushPosition bridge call');
  assertEq(dom.__calls.flushPosition[0][0], 'test', 'flushPosition carries the open book path (closeToLibrary: flush before close)');
  assert(!library.classList.contains('hidden') && reader.classList.contains('hidden'), 'the view still returns to the shelf');
});

// S4: #btn-lib tooltip wording — 「返回书架」 → 「我的图书馆」.

test('#btn-lib title attribute reads exactly 「我的图书馆」; index.html no longer contains 「返回书架」', () => {
  const html = readHtml();
  assert(/<button[^>]*id="btn-lib"[^>]*title="我的图书馆"/.test(html), '#btn-lib carries title="我的图书馆"');
  assert(!/返回书架/.test(html), 'index.html no longer contains 「返回书架」 anywhere');
});
