// tests/nav.test.js — navigation without the bottom toolbar:
//   - the #navbar footer (prev/next page buttons + 上一章/下一章 + chapter label)
//     is GONE from the markup and from renderer.js;
//   - page turning is a SCREEN TAP on the e-paper: in the BOTTOM 2/3 of the
//     reader screen the LEFT half = previous page, the RIGHT half = next page;
//   - the TOP 1/3 tap REVEALS the top bar (hidden by default, auto-hides after
//     5s idle); the top bar is an OVERLAY (position:absolute, opaque paper,
//     z below the e-paper inset-frame layer #app::before = 51) so revealing it
//     never reflows the page and never turns one;
//   - screenTap is a pure decision function (fractions of the screen rect), so
//     its geometry is testable without jsdom layout.
'use strict';
const fs = require('fs');
const path = require('path');
const { test, assert, assertEq } = require('./harness');
const { createAppEnv } = require('./browser');

const ROOT = path.join(__dirname, '..');
const html = () => fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const rsrc = () => fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
const cssText = () => fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');

test('bottom toolbar is removed: no #navbar, no page buttons, no 上一章/下一章, no chapter label', () => {
  const h = html();
  assert(!/id="navbar"/.test(h), 'index.html must not contain the #navbar footer');
  assert(!/id="btn-(prev|next)(-ch)?"/.test(h),
    'no prev/next page buttons and no 上一章/下一章 buttons');
  assert(!/id="chapter-label"/.test(h), 'no chapter label (it lived in the navbar)');
});

test('renderer.js no longer references the toolbar or the 上一章/下一章 functions', () => {
  const s = rsrc();
  assert(!/#navbar|#btn-prev|#btn-next|#chapter-label/.test(s),
    'renderer.js must not query the removed toolbar elements');
  assert(!/function\s+(next|prev)Chapter\b|const\s+(next|prev)Chapter\s*=/.test(s),
    'the 上一章/下一章 (nextChapter/prevChapter) functions must be gone');
});

test('screenTap: bottom 2/3 = prev/next page; top 1/3 = reveal the top bar (never a page turn)', () => {
  const dom = createAppEnv();
  const w = dom.window;
  assertEq(w.screenTap(0.9, 0.9), 'next', 'bottom 2/3 · right half -> next page');
  assertEq(w.screenTap(0.25, 0.5), 'prev', 'bottom 2/3 · left half -> previous page');
  assertEq(w.screenTap(0.5, 0.8), 'next', 'centerline x=0.5 belongs to the RIGHT half');
  assertEq(w.screenTap(0.5, 1 / 3), 'next', 'boundary y=1/3 belongs to the bottom 2/3');
  assertEq(w.screenTap(0.25, 0.2), 'topbar', 'top 1/3 (left) reveals the top bar');
  assertEq(w.screenTap(0.9, 0.1), 'topbar', 'top 1/3 (right) reveals the top bar');
  assertEq(w.screenTap(0.5, 0.01), 'topbar', 'top 1/3 (center) reveals the top bar');
});

test('paged grid slack is absorbed by a bottom margin on #page (viewport = whole multiple of the line grid)', () => {
  // The old mechanism grew #navbar's bottom padding; with the navbar gone the
  // slack must shrink #page itself. A bottom MARGIN (outside the padding box)
  // drops clientHeight by exactly the slack, so no line is ever sliced at the
  // page-window edge — the ch5 pinned cuts depend on this.
  const s = rsrc();
  const m = s.match(/function applyPagedGrid\(\)\s*\{[\s\S]*?\n\}/);
  assert(m, 'applyPagedGrid exists');
  assert(/els\.page\.style\.marginBottom\s*=\s*slack\s*\+\s*'px'/.test(m[0]),
    'applyPagedGrid must apply the slack as a bottom margin on #page');
  assert(!/els\.navbar/.test(m[0]), 'applyPagedGrid must not touch the removed #navbar');
});

test('the screen tap is wired on #reader and routes through screenTap to prev/nextPage and the top bar', () => {
  const s = rsrc();
  assert(/els\.reader\.addEventListener\(\s*'click'/.test(s),
    'the tap zone must listen for clicks on the reader screen (#reader)');
  assert(/screenTap\(/.test(s), 'the tap decision must go through screenTap()');
  assert(/action\s*===?\s*'topbar'/.test(s), 'a "topbar" tap action exists (top 1/3 never pages)');
});

test('top bar auto-hide: revealed via showTopbar, 5s idle timer, kept open by pointer moves', () => {
  const s = rsrc();
  assert(/els\.topbar/.test(s), 'renderer.js must reference the top bar');
  const m = s.match(/function showTopbar\(\)\s*\{[\s\S]*?\n\}/);
  assert(m, 'showTopbar() exists');
  assert(/clearTimeout\(/.test(m[0]), 'the idle timer is cleared before it is restarted');
  assert(/setTimeout\(/.test(m[0]), 'a fresh idle timer is started on every reveal');
  assert(/5000/.test(m[0]), 'the idle timeout is 5s');
  assert(/els\.topbar\.classList\.add\(\s*'visible'\s*\)/.test(s), 'reveal = add the .visible class');
  assert(/function hideTopbar\(\)\s*\{[\s\S]*?classList\.remove\(\s*'visible'\s*\)/.test(s),
    'hideTopbar() removes the .visible class');
  assert(/els\.topbar\.addEventListener\(\s*'pointermove'/.test(s),
    'pointer movement over the bar resets the idle timer (5s of NO action)');
  assert(/'topbar'[\s\S]{0,200}showTopbar\(\)/.test(s),
    'a "topbar" tap action calls showTopbar()');
});

test('top bar STAYS visible while the size panel is open (no auto-hide); hides once it closes', () => {
  const dom = createAppEnv();
  const w = dom.window;
  const topbar = w.document.getElementById('topbar');
  const sizePanel = w.document.getElementById('size-panel');
  assert(topbar && sizePanel, 'top bar and size panel exist');
  // Open the size panel, then reveal the top bar.
  sizePanel.classList.remove('hidden');
  w.showTopbar();
  assert(topbar.classList.contains('visible'), 'top bar is visible after reveal');
  // Fire the idle check while the size panel is open -> the bar must STAY.
  w.maybeHideTopbar();
  assert(topbar.classList.contains('visible'),
    'the top bar must NOT auto-hide while the size panel is open');
  // Close the size panel and fire the idle check again -> now it hides.
  sizePanel.classList.add('hidden');
  w.maybeHideTopbar();
  assert(!topbar.classList.contains('visible'),
    'the top bar hides once the size panel is closed');
});

test('top bar starts hidden in the markup (no visible state at load)', () => {
  assert(!/<header id="topbar"[^>]*visible/.test(html()),
    'the #topbar header must not carry the .visible class in the markup');
});

test('top bar is an OVERLAY: absolute, opaque paper, hidden by default, .visible restores it', () => {
  const css = cssText();
  const m = css.match(/#topbar\s*\{[\s\S]*?\}/);
  assert(m, '#topbar rule exists');
  assert(/position:\s*absolute/.test(m[0]),
    'absolute so it COVERS the main display area instead of taking flow space (no reflow)');
  assert(/top:\s*0/.test(m[0]) && /left:\s*0/.test(m[0]) && /right:\s*0/.test(m[0]),
    'the overlay spans the full width of the screen at its top edge');
  const z = m[0].match(/z-index:\s*(\d+)/);
  assert(z, '#topbar declares a z-index');
  assert(Number(z[1]) < 51,
    'z-index ' + z[1] + ' must be BELOW the e-paper inset-frame layer (#app::before, z 51) ' +
    'so the recessed-screen shadow still falls on the top bar');
  assert(/background/.test(m[0]) && !/background:\s*transparent/.test(m[0]),
    'opaque paper background (it must fully cover the content beneath it)');
  assert(/opacity:\s*0/.test(m[0]), 'hidden by default (opacity 0)');
  assert(/pointer-events:\s*none/.test(m[0]),
    'pointer-events:none while hidden, so taps pass through to the screen (and reveal it)');
  const vis = css.match(/#topbar\.visible\s*\{[\s\S]*?\}/);
  assert(vis, 'the #topbar.visible state exists');
  assert(/opacity:\s*1/.test(vis[0]) && /pointer-events:\s*auto/.test(vis[0]),
    '.visible restores opacity and pointer-events');
});

test('#reader is position:relative so the absolute top bar is anchored to the SCREEN, not to #app', () => {
  const css = cssText();
  const m = css.match(/#library,\s*#reader\s*\{[\s\S]*?\}/);
  assert(m, 'the shared #library/#reader rule exists');
  assert(/position:\s*relative/.test(m[0]),
    '#reader must be the containing block of the absolute top bar');
});
// ---------- tasks_4#1: any panel (light/size/settings) open => top bar must NOT auto-hide ----------
// Same virtual-clock precedent as the size pin above: no real 5s wait — calling
// w.maybeHideTopbar() directly simulates one idle-tick fire. Panels are driven by
// their hidden class / the REAL toggle buttons, never by any state flag (D-Mechanism).

test('top bar STAYS visible while the LIGHT panel is open (no auto-hide); hides once it closes', () => {
  const dom = createAppEnv();
  const w = dom.window;
  const topbar = w.document.getElementById('topbar');
  const lightPanel = w.document.getElementById('light-panel');
  assert(topbar && lightPanel, 'top bar and light panel exist');
  lightPanel.classList.remove('hidden');   // open the light panel (same slot as size)
  w.showTopbar();
  assert(topbar.classList.contains('visible'), 'top bar is visible after reveal');
  w.maybeHideTopbar();                     // one 5s idle tick while the light panel is open
  assert(topbar.classList.contains('visible'),
    'the top bar must NOT auto-hide while the light panel is open');
  lightPanel.classList.add('hidden');      // close it
  w.maybeHideTopbar();                     // next idle tick after close
  assert(!topbar.classList.contains('visible'),
    'the top bar hides once the light panel is closed (auto-hide resumes)');
});

test('top bar STAYS visible while the SETTINGS panel is open (no auto-hide); hides once it closes', () => {
  const dom = createAppEnv();
  const w = dom.window;
  const topbar = w.document.getElementById('topbar');
  const settingsPanel = w.document.getElementById('settings-panel');
  assert(topbar && settingsPanel, 'top bar and settings panel exist');
  settingsPanel.classList.remove('hidden');   // open the settings panel (same slot as size)
  w.showTopbar();
  assert(topbar.classList.contains('visible'), 'top bar is visible after reveal');
  w.maybeHideTopbar();                     // one 5s idle tick while the settings panel is open
  assert(topbar.classList.contains('visible'),
    'the top bar must NOT auto-hide while the settings panel is open');
  settingsPanel.classList.add('hidden');   // close it
  w.maybeHideTopbar();                     // next idle tick after close
  assert(!topbar.classList.contains('visible'),
    'the top bar hides once the settings panel is closed (auto-hide resumes)');
});

test('panel symmetry: ALL THREE same-slot panels hold the top bar across repeated idle ticks', () => {
  const dom = createAppEnv();
  const w = dom.window;
  const topbar = w.document.getElementById('topbar');
  for (const id of ['light-panel', 'size-panel', 'settings-panel']) {
    const panel = w.document.getElementById(id);
    assert(panel, '#' + id + ' exists');
    panel.classList.remove('hidden');      // open exactly one panel at a time
    w.showTopbar();
    for (let i = 0; i < 3; i++) w.maybeHideTopbar();   // three consecutive idle ticks while open
    assert(topbar.classList.contains('visible'),
      id + ' holds the top bar across repeated idle ticks (no auto-hide)');
    panel.classList.add('hidden');         // close it
    w.maybeHideTopbar();                   // next idle tick after close
    assert(!topbar.classList.contains('visible'),
      id + ': the top bar hides once closed (auto-hide resumes for every panel)');
  }
});

test('panel SWITCH via real buttons: light→size→settings never drops the top bar; outside click ends it', () => {
  const dom = createAppEnv();
  const w = dom.window;
  const doc = w.document;
  const topbar = doc.getElementById('topbar');
  const lightPanel = doc.getElementById('light-panel');
  const sizePanel = doc.getElementById('size-panel');
  const settingsPanel = doc.getElementById('settings-panel');
  doc.getElementById('btn-light').click();    // real path: openPanel('light')
  assert(!lightPanel.classList.contains('hidden'), 'the light panel opens from #btn-light');
  w.showTopbar();
  w.maybeHideTopbar();                        // idle tick while light is open
  assert(topbar.classList.contains('visible'), 'still visible while the light panel is open');
  doc.getElementById('btn-size').click();     // mutex switch to size (real path)
  assert(lightPanel.classList.contains('hidden') && !sizePanel.classList.contains('hidden'),
    'switching to size closes light and opens size (three-way mutex)');
  w.maybeHideTopbar();                        // idle tick while size is open
  assert(topbar.classList.contains('visible'), 'still visible while the size panel is open');
  doc.getElementById('btn-settings').click(); // switch to settings (real path)
  assert(sizePanel.classList.contains('hidden') && !settingsPanel.classList.contains('hidden'),
    'switching to settings closes size and opens settings (three-way mutex)');
  w.maybeHideTopbar();                        // idle tick while settings is open
  assert(topbar.classList.contains('visible'),
    'the top bar survived the full light→size→settings switch (no drop in between)');
  doc.body.click();                           // outside click closes every panel (B7 mechanism)
  w.maybeHideTopbar();                        // next idle tick after all closed
  assert(!topbar.classList.contains('visible'), 'the top bar hides once every panel is closed');
});

test('panel guard is class-derived over ALL THREE panels in the topbar auto-hide region (no state flag)', () => {
  const s = rsrc();
  const a = s.indexOf('function showTopbar');
  assert(a >= 0, 'showTopbar() exists');
  const b = s.indexOf('function hideTopbar', a);
  assert(b > a, 'hideTopbar() follows showTopbar()');
  const c = s.indexOf('\n}', b);               // end of hideTopbar's body (first line-starting })
  assert(c > b, 'hideTopbar() has a body');
  const region = s.slice(a, c + 2);           // the whole topbar timer cluster incl. any helper
  for (const p of ['lightPanel', 'sizePanel', 'settingsPanel']) {
    assert(new RegExp(p + '\\.classList\\.contains\\(\'hidden\'\\)').test(region),
      'the guard derives "' + p + '" open-state from its hidden class in the topbar region');
  }
});
