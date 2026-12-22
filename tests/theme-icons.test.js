// tests/theme-icons.test.js — S1 (RED): pin the theme-icon trio + cycle behavior
//   Invariant under test: the three themes get ONE shared visual language —
//   a linear mark set of 太阳 / 月牙 / 纸页 (sun / crescent moon / paper page),
//   all inline SVG with class="theme-icon", viewBox "0 0 48 48", stroke=currentColor,
//   zero hardcoded color — plus the single-cycle-button behavior: clicking
//   #btn-theme walks paper→eink→night→paper, keeps both theme buttons' innerHTML
//   verbatim in sync, shows the matching mark per theme, and persists only the
//   plain theme id under localStorage key 'pw-theme'.
//   Source-reading helpers mirror tests/library-logo.test.js (readHtml/readCss/readJs).
'use strict';
const fs = require('fs');
const path = require('path');
const { test, assert, assertEq } = require('./harness');
const { createAppEnv } = require('./browser');

function readHtml() { return fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'); }
function readCss() { return fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8'); }
function readJs() { return fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'); }

// The <svg …class="theme-icon"…>…</svg> blocks embedded in renderer.js source.
function themeIconBlocks(src) {
  return [...(src || readJs()).matchAll(/<svg\b[^>]*class="theme-icon"[^>]*>[\s\S]*?<\/svg>/g)]
    .map((m) => m[0]);
}

// Structural signatures (T4 / T6 share them): sun = 1 circle@24,24 + exactly 8
// straight-only paths; moon = no circle, exactly one Z-closed path with ≥2 arc
// commands; paper = no circle, all paths straight-only, ≥3 paths.
function dValues(block) {
  return [...block.matchAll(/<path\b[^>]*\bd="([^"]*)"[^>]*\/?>/g)].map((m) => m[1]);
}
function hasArc(d) { return /[Aa]/.test(d); }
function sunSig(block) {
  const circles = block.match(/<circle\b[^>]*>/g) || [];
  if (circles.length !== 1 || !/cx="24"/.test(circles[0]) || !/cy="24"/.test(circles[0])) return false;
  const ds = dValues(block);
  return ds.length === 8 && ds.every((d) => !hasArc(d));
}
function moonSig(block) {
  if (/<circle\b/.test(block)) return false;
  const ds = dValues(block);
  return ds.filter((d) => /Z\s*$/i.test(d.trim()) && (d.match(/[Aa]/g) || []).length >= 2).length === 1;
}
function paperSig(block) {
  if (/<circle\b/.test(block)) return false;
  const ds = dValues(block);
  return ds.length >= 3 && ds.every((d) => !hasArc(d));
}

// T1 — the old glyphs are gone and the THEMES skeleton is untouched.
test('T1: ☀/▦/☾ glyphs are zero in renderer.js + index.html; THEMES ids stay paper/eink/night', () => {
  assert(!/[☀▦☾]/.test(readJs()), 'renderer.js has no ☀/▦/☾ glyph anymore');
  assert(!/[☀▦☾]/.test(readHtml()), 'index.html has no ☀/▦/☾ glyph');
  const m = /const THEMES\s*=\s*\[[\s\S]*?\];/.exec(readJs());
  assert(m, 'the `const THEMES = […]` array literal is still there in renderer.js');
  const ids = [...m[0].matchAll(/\bid:\s*'([^']+)'/g)].map((x) => x[1]);
  assertEq(ids.join(','), 'paper,eink,night', 'THEMES id order is exactly paper/eink/night');
});

// T2 — the trio exists as a set (exactly 3 marks) and index.html drifts zero.
test('T2: exactly three <svg class="theme-icon"> marks; both empty-shell buttons intact in index.html', () => {
  assertEq(themeIconBlocks().length, 3, 'renderer.js carries exactly 3 .theme-icon svg blocks');
  const html = readHtml();
  const shells = [...html.matchAll(/<button[^>]*id="btn-theme(-lib)?"[^>]*>\s*<\/button>/g)];
  assertEq(shells.length, 2, 'index.html still holds the two empty-shell theme buttons (unchanged content)');
});

// T3 — all three marks share one linear style.
test('T3: each mark is a 48×48 currentColor linear stroke set; zero hex/rgb; equal stroke-width in [2.5,4]', () => {
  const blocks = themeIconBlocks();
  assertEq(blocks.length, 3, 'existence guard: exactly three .theme-icon marks before style checks');
  const widths = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const openTag = b.slice(0, b.indexOf('>'));
    for (const attr of [
      'viewBox="0 0 48 48"', 'fill="none"', 'stroke="currentColor"',
      'stroke-linecap="round"', 'stroke-linejoin="round"', 'aria-hidden="true"',
    ]) {
      assert(openTag.includes(attr), 'mark ' + i + ': opening tag carries ' + attr);
    }
    assert(!/#([0-9a-fA-F]{3})\b/.test(b), 'mark ' + i + ': no hex color');
    assert(!/rgba?\(/.test(b), 'mark ' + i + ': no rgb()/rgba()');
    const sw = /stroke-width="([\d.]+)"/.exec(openTag);
    assert(sw, 'mark ' + i + ': declares a numeric stroke-width in the opening tag');
    widths.push(parseFloat(sw[1]));
  }
  for (let i = 0; i < widths.length; i++) {
    const w = widths[i];
    assert(w >= 2.5 && w <= 4, 'mark ' + i + ': stroke-width ' + w + ' is within [2.5, 4]');
    if (i > 0) assertEq(w, widths[0], 'all three marks share one stroke-width value');
  }
});

// T4 — sun / moon / paper signatures are mutually exclusive: each hits exactly once.
test('T4: sun = circle + 8 straight rays; moon = closed ≥2-arc path; paper = ≥3 straight paths; each signature hits exactly once', () => {
  const blocks = themeIconBlocks();
  assertEq(blocks.length, 3, 'existence guard: exactly three .theme-icon marks before signature checks');
  let suns = 0, moons = 0, papers = 0;
  for (const b of blocks) {
    if (sunSig(b)) suns++;
    if (moonSig(b)) moons++;
    if (paperSig(b)) papers++;
  }
  assertEq(suns, 1, 'exactly one mark carries the sun signature (day = eink)');
  assertEq(moons, 1, 'exactly one mark carries the moon signature (night)');
  assertEq(papers, 1, 'exactly one mark carries the paper-page signature (paper)');
});

// T5 — .theme-icon CSS: display:block, square size ≤ .icon-btn font-size (derived, not hardcoded).
test('T5: style.css has a .theme-icon rule with display:block and width=height ≤ .icon-btn font-size; no url(/http', () => {
  const css = readCss();
  const iconBtnRule = /\.icon-btn\s*\{[^}]*\}/.exec(css);
  assert(iconBtnRule, 'the .icon-btn rule exists in style.css');
  const fsM = /font-size:\s*([\d.]+)px/.exec(iconBtnRule[0]);
  assert(fsM, '.icon-btn declares a px font-size to derive the size cap from');
  const iconFontSize = parseFloat(fsM[1]);
  const tRule = /\.theme-icon\s*\{[^}]*\}/.exec(css);
  assert(tRule, 'the .theme-icon rule exists in style.css');
  const body = tRule[0];
  assert(/display:\s*block/.test(body), '.theme-icon declares display: block (keeps the 23px button row)');
  const wM = /width:\s*([\d.]+)px/.exec(body);
  const hM = /height:\s*([\d.]+)px/.exec(body);
  assert(wM && hM, '.theme-icon declares numeric px width and height');
  const w = parseFloat(wM[1]), h = parseFloat(hM[1]);
  assertEq(w, h, '.theme-icon is square (width === height)');
  assert(w <= iconFontSize, 'the mark size (' + w + 'px) does not exceed the .icon-btn font-size (' + iconFontSize + 'px), so --topbar-h needs no re-derivation');
  assert(!/url\s*\(/i.test(body), '.theme-icon rule references zero url()');
  assert(!/https?:\/\//i.test(body), '.theme-icon rule references zero http(s)');
});

// T6 — behavior: the cycle button walks paper→eink→night→paper, both buttons stay
// verbatim in sync, and each theme shows its own signature mark.
test('T6: clicking #btn-theme cycles eink/night/paper with synced dual buttons + matching mark per state', () => {
  const dom = createAppEnv();
  const w = dom.window;
  const doc = w.document;
  assertEq(doc.documentElement.dataset.theme, 'paper', "initial dataset.theme is 'paper'");
  const btn = doc.getElementById('btn-theme');
  const btnLib = doc.getElementById('btn-theme-lib');
  assert(btn.querySelector('svg.theme-icon'), '#btn-theme already contains the inline svg.theme-icon at init');
  assert(btnLib.querySelector('svg.theme-icon'), '#btn-theme-lib already contains the inline svg.theme-icon at init');

  function checkState(id) {
    const expected = id === 'eink' ? sunSig : (id === 'night' ? moonSig : paperSig);
    assertEq(doc.documentElement.dataset.theme, id, "dataset.theme is '" + id + "'");
    assertEq(btn.innerHTML, btnLib.innerHTML, 'the two theme buttons stay verbatim in sync at ' + id);
    const inner = btn.innerHTML;
    assert(expected(inner), 'at ' + id + ': the button shows its own signature mark (got: ' + JSON.stringify(inner) + ')');
  }

  checkState('paper');
  btn.click(); checkState('eink');   // paper → eink
  btn.click(); checkState('night');  // eink → night
  btn.click(); checkState('paper');  // night → paper (loop closes)
});

// T7 — persistence contract: the stored value is ALWAYS a plain theme id.
test('T7: clicking to eink stores pw-theme="eink"; stored value always one of the three ids; static pins intact', () => {
  const src = readJs();
  assert(/localStorage\.setItem\(\s*'pw-theme'\s*,\s*t\.id\s*\)/.test(src),
    "renderer.js still writes localStorage.setItem('pw-theme', t.id)");
  const initSrc = fs.readFileSync(path.join(__dirname, '..', 'theme-init.js'), 'utf8');
  assert(/localStorage\.getItem\(\s*'pw-theme'\s*\)/.test(initSrc),
    "theme-init.js still reads the same 'pw-theme' key (cross-file contract)");

  const dom = createAppEnv();
  const w = dom.window;
  const allowed = ['paper', 'eink', 'night'];
  const seen = [w.localStorage.getItem('pw-theme')];   // after init's applyTheme()
  w.document.getElementById('btn-theme').click();      // paper → eink
  seen.push(w.localStorage.getItem('pw-theme'));
  for (const v of seen) {
    assert(allowed.includes(v), 'stored pw-theme is one of the three ids, got: ' + JSON.stringify(v));
    assert(!/</.test(String(v)), 'stored pw-theme never contains markup');
  }
  assertEq(w.localStorage.getItem('pw-theme'), 'eink', "after clicking to eink, localStorage 'pw-theme' === 'eink'");
});

// T8 — tooltip contract: both theme buttons always carry the exact title 「切换主题」,
// with no current-theme-name suffix (no 当前) at init nor after cycling. The cycle
// toast ('主题：xxx') is intentionally out of scope for this pin.
test('T8: #btn-theme and #btn-theme-lib titles are exactly 切换主题 at init and still after one cycle paper→eink', () => {
  const dom = createAppEnv();
  const doc = dom.window.document;
  const btn = doc.getElementById('btn-theme');
  const btnLib = doc.getElementById('btn-theme-lib');
  assertEq(btn.title, '切换主题', "initial #btn-theme title is exactly '切换主题'");
  assertEq(btnLib.title, '切换主题', "initial #btn-theme-lib title is exactly '切换主题'");

  btn.click(); // paper → eink
  assertEq(doc.documentElement.dataset.theme, 'eink', 'one click walks paper→eink');
  assertEq(btn.title, '切换主题', "after cycling to eink, #btn-theme title stays exactly '切换主题'");
  assertEq(btnLib.title, '切换主题', "after cycling to eink, #btn-theme-lib title stays exactly '切换主题'");
  assert(!/当前/.test(btn.title), "#btn-theme title carries no 当前 suffix");
  assert(!/当前/.test(btnLib.title), '#btn-theme-lib title carries no 当前 suffix');
});
