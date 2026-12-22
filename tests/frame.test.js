// tests/frame.test.js — the window/frame model, PLAN TWO (static fullscreen canvas):
//   * The WINDOW is created ONCE at full-display size (screen.getPrimaryDisplay().bounds),
//     frameless + transparent, and NEVER moved or resized again — main.js holds no
//     setBounds/setPosition/setSize for life. There is therefore NO zen-toggle IPC,
//     NO drag/resize IPC, NO capturePage snapshotting, NO landing signals.
//   * The device (#app) floats inside the canvas in BOTH modes, positioned/sized by
//     the --dev-* CSS variables (bezel drag moves it, corner drag resizes it — pure
//     local state, clamped to the window). At boot it is centered on the canvas.
//   * NORMAL MODE: everything outside #app is click-through to the desktop. Main
//     starts with setIgnoreMouseEvents(true, {forward:true}); forwarded mousemoves
//     let the renderer re-arm capture (window:set-ignore-mouse IPC) exactly when
//     the cursor enters the device — and keep it armed while a drag/resize runs.
//   * ZEN MODE (F11): the CSS side is pure renderer state — html.zen makes #zen-bg opaque and it
//     EXPANDS from the device's rect to cover the whole canvas with a 350ms CSS
//     transition; exit contracts it back, then .zen drops. One GPU commit in one
//     render process: a jump/flicker is physically impossible.
//   * ZEN also covers the Windows taskbar via OS-level IMMERSIVE FULLSCREEN:
//     entering calls setFullScreen(true) (Windows itself hides Shell_TrayWnd —
//     it always paints over NORMAL windows), with topmost layered on as a safety
//     net; exit finalize leaves fullscreen FIRST, then drops topmost, so the
//     taskbar returns with normal z-order.
//   * Esc quits the app (after closing any open overlay: TOC / footnote).
'use strict';
const fs = require('fs');
const path = require('path');
const { test, assert, assertEq } = require('./harness');
const { createAppEnv, installSyntheticLayout } = require('./browser');

// Same synthetic layout model as the pagination pins (tests/browser.js).
const MODEL = { lineH: 28, charsPerLine: 14, imgH: 200, viewport: 220 };

function setup() {
  const dom = createAppEnv();
  return { dom, w: dom.window };
}
const css = () => fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
const mainSrc = () => fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const preSrc = () => fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
const htmlSrc = () => fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

// First `sel {` rule whose body matches `filter` (same helper as size.test.js).
function cssRuleBody(c, sel, filter) {
  filter = filter || /position:/;
  let i = -1;
  for (;;) {
    i = c.indexOf(sel + ' {', i + 1);
    if (i < 0) throw new Error('CSS rule not found: ' + sel);
    const open = c.indexOf('{', i);
    const body = c.slice(open + 1, c.indexOf('}', open));
    if (filter.test(body)) return body;
  }
}
const devVar = (w, name) => w.document.documentElement.style.getPropertyValue(name);
const devNum = (v, fb) => { const n = parseFloat(v); return isFinite(n) && n > 0 ? n : fb; };

// ---------- window + device geometry (CSS / main.js, pinned at source level) ----------

test('PLAN TWO: the window is created once at full-display size — frameless, transparent', () => {
  const main = mainSrc();
  assert(/frame:\s*false/.test(main), 'main.js creates the window with frame:false');
  assert(/transparent:\s*true/.test(main), 'main.js creates the window with transparent:true');
  assert(/backgroundColor:\s*'#00000000'/.test(main),
    'transparent window background (#00000000), not the paper color');
  // Geometry comes from the display bounds — the canvas covers the whole screen.
  assert(/screen\.getPrimaryDisplay\(\)\.bounds/.test(main),
    'the window size is taken from screen.getPrimaryDisplay().bounds');
  assert(/x:\s*disp\.x/.test(main) && /y:\s*disp\.y/.test(main),
    'the window origin is the display origin (covers the whole display, taskbar included)');
  assert(/width:\s*disp\.width/.test(main) && /height:\s*disp\.height/.test(main),
    'the window spans the full display width/height');
  // The device's default size lives in CSS (:root --dev-*); renderer.js fits it
  // to small screens and centers it at boot.
  const root = cssRuleBody(css(), ':root', /--dev-w/);
  assert(/--dev-w:\s*820px/.test(root), ':root declares --dev-w: 820px (the default device width)');
  assert(/--dev-h:\s*1000px/.test(root), ':root declares --dev-h: 1000px (the default device height)');
});

test('PLAN TWO: bounds NEVER change for life — but fullscreen is an OS mode switch (not geometry)', () => {
  const main = mainSrc();
  assert(!/\bwin\.setBounds\s*\(/.test(main), 'main never calls win.setBounds (the flicker source is gone)');
  assert(!/\bwin\.setPosition\s*\(/.test(main), 'main never calls win.setPosition');
  assert(!/\bwin\.setSize\s*\(/.test(main), 'main never calls win.setSize');
  // Fullscreen flips the OS WINDOW MODE (immersive: Windows itself hides
  // Shell_TrayWnd) — it touches no bounds, so it is allowed where geometry
  // changes are banned:
  assert(/\bwin\.setFullScreen\(\!\!v\)/.test(main), 'zen flips OS immersive fullscreen via win.setFullScreen(!!v)');
});

test('normal mode: transparent background; zen (F11): OPAQUE full-screen background', () => {
  const c = css();
  const body = cssRuleBody(c, 'body', /background/);
  assert(/background(-color)?:\s*transparent/.test(body),
    'body must be transparent in normal mode (desktop shows through), got: ' + body.trim());
  // The zen background is a dedicated #zen-bg canvas behind the device — it
  // expands/contracts via a CSS transition.
  const bg = cssRuleBody(c, '#zen-bg', /background/);
  assert(!/transparent/.test(bg), 'the zen background must be OPAQUE (no transparent paint)');
  // near PURE BLACK: every hex channel must stay at/under 0x16
  const hexes = bg.match(/#[0-9a-fA-F]{6}\b/g) || [];
  assert(hexes.length > 0, 'the zen background paints real colors');
  hexes.forEach((h) => {
    const n = parseInt(h.slice(1), 16);
    const max = Math.max((n >> 16) & 255, (n >> 8) & 255, n & 255);
    assert(max <= 0x16, 'the zen background leans toward pure black, got ' + h);
  });
});

test('#zen-bg expands/contracts via a CSS transition (no per-frame JS)', () => {
  const c = css();
  const i = c.indexOf('#zen-bg {');
  assert(i >= 0, '#zen-bg is declared in style.css');
  const block = c.slice(i, c.indexOf('}', i));
  assert(/transition:\s*left\s+350ms/.test(block), 'the background animates left over the transition duration');
  assert(/width\s+350ms/.test(block) && /height\s+350ms/.test(block), 'the background animates width/height too');
});

test('PLAN TWO: pass-through bridge — preload exposes setIgnoreMouse, main wires it', () => {
  const pre = preSrc();
  assert(/setIgnoreMouse:\s*\(ignore\)\s*=>\s*ipcRenderer\.send\('window:set-ignore-mouse',\s*!!ignore\)/.test(pre),
    'preload.setIgnoreMouse sends window:set-ignore-mouse');
  // The old bridges are GONE (the window never moves; F11 is renderer-local):
  assert(!/toggleZen/.test(pre), 'preload.toggleZen is gone (F11 no longer crosses the bridge)');
  assert(!/onZen\b/.test(pre), 'preload.onZen is gone (no start events — nothing starts in main)');
  assert(!/onZenDone/.test(pre), 'preload.onZenDone is gone (no landing signals to deliver)');
  assert(!/'window:drag'/.test(pre), "preload.drag is gone ('window:drag' channel removed)");
  assert(!/'window:resize'/.test(pre), "preload.resize is gone ('window:resize' channel removed)");
  const main = mainSrc();
  assert(/ipcMain\.on\('window:set-ignore-mouse'/.test(main), 'main handles window:set-ignore-mouse');
  assert(/win\.setIgnoreMouseEvents\(\!\!ignore,\s*\{\s*forward:\s*true\s*\}\)/.test(main),
    'main applies it with forward:true (mousemoves keep flowing while ignoring)');
  assert(/win\.setIgnoreMouseEvents\(true,\s*\{\s*forward:\s*true\s*\}\)/.test(main),
    'the window STARTS in pass-through mode at creation (normal-mode default)');
  // Zen covers the taskbar: preload + main wire the topmost flag (the renderer decides WHEN).
  assert(/setAlwaysOnTop:\s*\(v\)\s*=>\s*ipcRenderer\.send\('window:set-always-on-top',\s*!!v\)/.test(pre),
    'preload.setAlwaysOnTop sends window:set-always-on-top');
  assert(/ipcMain\.on\('window:set-always-on-top'/.test(main), 'main handles window:set-always-on-top');
  assert(/win\.setAlwaysOnTop\(\!\!v\)/.test(main), 'main applies it (topmost covers the taskbar in zen)');
  // Immersive fullscreen is the MAIN taskbar fix — OS-level, decided by the renderer:
  assert(/setFullScreen:\s*\(v\)\s*=>\s*ipcRenderer\.send\('window:set-fullscreen',\s*!!v\)/.test(pre),
    'preload.setFullScreen sends window:set-fullscreen');
  assert(/ipcMain\.on\('window:set-fullscreen'/.test(main), 'main handles window:set-fullscreen');
  assert(/\bwin\.setFullScreen\(\!\!v\)/.test(main), 'main applies it (OS immersive fullscreen hides Shell_TrayWnd)');
  // And the old channels must be gone from main too:
  assert(!/'window:toggle-zen'/.test(main), "main no longer handles 'window:toggle-zen'");
  assert(!/'window:drag'/.test(main), "main no longer handles 'window:drag'");
  assert(!/'window:resize'/.test(main), "main no longer handles 'window:resize'");
  assert(!/before-input-event/.test(main),
    'main must NOT intercept F11 itself (the renderer owns the keyboard; a second flip would double-toggle)');
});

test('#app floats via --dev-* in BOTH modes (no mode-specific geometry override)', () => {
  const c = css();
  const app = cssRuleBody(c, '#app');
  assert(/position:\s*absolute/.test(app), '#app must be absolutely positioned');
  assert(/left:\s*var\(--dev-x\)/.test(app), '#app left: var(--dev-x) (both modes)');
  assert(/top:\s*var\(--dev-y\)/.test(app), '#app top: var(--dev-y) (both modes)');
  assert(/width:\s*var\(--dev-w\)/.test(app), '#app width: var(--dev-w) (both modes)');
  assert(/height:\s*var\(--dev-h\)/.test(app), '#app height: var(--dev-h) (both modes)');
  assert(/cursor:\s*grab/.test(app), 'the bezel shows the grab cursor — it is the drag handle');
  // The old zen-only geometry override must be gone — one rule serves both modes.
  assert(!/html\.zen\s+#app/.test(c), 'no html.zen #app geometry override remains (the device floats in both modes)');
});

test('the device bezel is 36px (doubled from 18px) and #fn-panel fits inside it', () => {
  const c = css();
  const root = cssRuleBody(c, ':root', /--bezel/);
  assertEq((root.match(/--bezel:\s*(\d+)px/) || [])[1], '36',
    '--bezel must be 36px (the doubled thickness)');
  // #fn-panel is anchored to #app's padding box; to stay inside the screen
  // (the inset: var(--bezel) area) its 100% width must subtract 2×bezel +
  // 2×10px margin = 92px at bezel 36px
  const fn = cssRuleBody(c, '#fn-panel', /width/);
  assert(/calc\(100%\s*-\s*92px\)/.test(fn),
    '#fn-panel width must subtract 2×36px bezel + 2×10px margin (92px)');
});

test('the device BOTTOM bezel is 2× the top bezel, everywhere it matters', () => {
  const c = css();
  const dbl = /calc\(var\(--bezel\)\s*\*\s*2\)/;
  const app = cssRuleBody(c, '#app', /padding/);
  assert(/padding:\s*var\(--bezel\)/.test(app), 'top/left/right bezel stays var(--bezel)');
  assert(dbl.test(app), '#app padding-bottom must be 2× the bezel');
  const before = cssRuleBody(c, '#app::before', /box-shadow/);
  assert(dbl.test(before), '#app::before (the screen frame) must clear the 2× bottom bezel');
  const after = cssRuleBody(c, '#app::after', /radial-gradient/);
  assert(dbl.test(after), '#app::after (the vignette) must clear the 2× bottom bezel');
  const veil = cssRuleBody(c, '#light-veil', /inset/);
  assert(dbl.test(veil), '#light-veil must clear the 2× bottom bezel');
  const toc = cssRuleBody(c, '#toc-drawer', /bottom/);
  assert(dbl.test(toc), '#toc-drawer must clear the 2× bottom bezel');
  // #fn-panel may add a margin on top of the 2× bezel (e.g. + 16px)
  const dblPlus = /calc\(var\(--bezel\)\s*\*\s*2(\s*\+\s*\d+px)?\)/;
  const fn = cssRuleBody(c, '#fn-panel', /bottom/);
  assert(dblPlus.test(fn), '#fn-panel must sit above the 2× bottom bezel');
});

test('#app has NO outer drop shadow (bad on the transparent bg and in zen)', () => {
  const body = cssRuleBody(css(), '#app', /box-shadow/);
  const shadow = body.match(/box-shadow:\s*([^;]+);/)[1];
  // split the shadow list at top-level commas (NOT inside rgba(...) parens);
  // every entry must be an INSET shadow (inner bevel is fine) — no outer
  // drop shadow may remain
  const entries = [];
  let depth = 0, cur = '';
  for (const ch of shadow) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { entries.push(cur); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) entries.push(cur);
  assert(entries.length > 0, '#app declares a box-shadow (the inner bevel)');
  entries.forEach((en) => {
    assert(/\binset\b/.test(en),
      'every #app shadow entry must be inset (outer drop shadows are gone), got: ' + en);
  });
});

test('bottom-right resize handle: #corner-resize in the device corner', () => {
  const body = cssRuleBody(css(), '#corner-resize');
  assert(/position:\s*absolute/.test(body), '#corner-resize is positioned');
  assert(/right:\s*0/.test(body), 'sits at the right edge of the device');
  assert(/bottom:\s*0/.test(body), 'sits at the bottom edge of the device');
  assert(/cursor:\s*nwse-resize/.test(body), 'the corner shows the resize cursor');
  assert(!/background/.test(body),
    'the corner handle has NO decorative styling (invisible hotzone only)');
  const html = htmlSrc();
  const appOpen = html.indexOf('<div id="app">');
  const corner = html.indexOf('<div id="corner-resize"');
  const script = html.indexOf('<script src="renderer.js">');
  assert(appOpen >= 0 && corner > appOpen && corner < script,
    'the #corner-resize handle lives inside #app in index.html');
});

test('index.html has NO #zen-cover (the frozen-frame mask is obsolete — nothing moves)', () => {
  const html = htmlSrc();
  assert(!/id="zen-cover"/.test(html), '#zen-cover element removed from index.html');
  assert(!/#zen-cover/.test(css()), '#zen-cover CSS rule removed from style.css');
});

// ---------- behavior (the REAL renderer.js in jsdom) ----------
// Default jsdom canvas: 1024×768. Boot centers the device there:
//   w = min(820, 1024-48) = 820, h = min(1000, 768-48) = 720 → (x,y) = (102, 24).

test('boot: the device is centered on the canvas and fitted to small screens', () => {
  const { w } = setup();
  assertEq(devVar(w, '--dev-w'), '820px', 'default width kept when it fits');
  assertEq(devVar(w, '--dev-h'), '720px', 'height fitted into the 768px canvas (1000 → 768-48)');
  assertEq(devVar(w, '--dev-x'), String(Math.round((w.innerWidth - 820) / 2)) + 'px', 'centered horizontally');
  assertEq(devVar(w, '--dev-y'), String(Math.round((w.innerHeight - 720) / 2)) + 'px', 'centered vertically');
});

test('normal mode: dragging the bezel moves the DEVICE locally (no IPC)', () => {
  const { dom, w } = setup();
  const app = w.document.getElementById('app');
  // device at (102,24). Grab a bezel point and move +50/+10.
  app.dispatchEvent(new w.MouseEvent('mousedown', { clientX: 500, clientY: 300, bubbles: true, button: 0 }));
  w.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 550, clientY: 310 }));
  assertEq(devVar(w, '--dev-x'), '152px', 'x moved by the drag delta (102+50)');
  assertEq(devVar(w, '--dev-y'), '34px', 'y moved by the drag delta (24+10)');
  w.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 600, clientY: 320 }));
  assertEq(devVar(w, '--dev-x'), '202px', 'each subsequent move keeps tracking (102+100)');
  w.dispatchEvent(new w.MouseEvent('mouseup', {}));
  w.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 900, clientY: 600 }));
  assertEq(devVar(w, '--dev-x'), '202px', 'after mouseup the device drag is released');
});

test('normal mode: dragging the corner resizes the DEVICE locally (no IPC)', () => {
  const { dom, w } = setup();
  const corner = w.document.getElementById('corner-resize');
  corner.dispatchEvent(new w.MouseEvent('mousedown', { clientX: 900, clientY: 700, bubbles: true, button: 0 }));
  w.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 940, clientY: 720 }));
  assertEq(devVar(w, '--dev-w'), '860px', 'width grew by the drag delta (820+40)');
  assertEq(devVar(w, '--dev-h'), '740px', 'height grew by the drag delta (720+20)');
  w.dispatchEvent(new w.MouseEvent('mouseup', {}));
  w.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 999, clientY: 760 }));
  assertEq(devVar(w, '--dev-w'), '860px', 'after mouseup the device resize is released');
});

test('moveDevice clamps the device into the window', () => {
  const { w } = setup();
  w.moveDevice(-100, -100);
  assertEq(devVar(w, '--dev-x'), '0px', 'negative x clamps to 0');
  assertEq(devVar(w, '--dev-y'), '0px', 'negative y clamps to 0');
  w.moveDevice(1e6, 1e6);
  const dw = devNum(devVar(w, '--dev-w')), dh = devNum(devVar(w, '--dev-h'));
  assertEq(devVar(w, '--dev-x'), String(Math.max(0, w.innerWidth - dw)) + 'px', 'x clamps to window - device width');
  assertEq(devVar(w, '--dev-y'), String(Math.max(0, w.innerHeight - dh)) + 'px', 'y clamps to window - device height');
});

test('resizeDevice clamps to the device minimum and to the window', () => {
  const { w } = setup();
  w.resizeDevice(10, 10);
  assertEq(devVar(w, '--dev-w'), '480px', 'width clamps to the 480px minimum');
  assertEq(devVar(w, '--dev-h'), '560px', 'height clamps to the 560px minimum');
  const { w: w2 } = setup();
  w2.resizeDevice(99999, 99999);
  const x2 = devNum(devVar(w2, '--dev-x'));
  assertEq(devVar(w2, '--dev-w'), String(Math.max(480, w2.innerWidth - x2)) + 'px', 'width clamps to the window edge');
  const y2 = devNum(devVar(w2, '--dev-y'));
  assertEq(devVar(w2, '--dev-h'), String(Math.max(560, w2.innerHeight - y2)) + 'px', 'height clamps to the window edge');
});

test('F11 entry: pure renderer state — .zen on, #zen-bg expands to full canvas, NO IPC', () => {
  const { dom, w } = setup();
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F11', bubbles: true, cancelable: true }));
  assert(w.document.documentElement.classList.contains('zen'), 'entry -> html.zen immediately');
  // #zen-bg ends (after the CSS transition target) covering the WHOLE canvas.
  const bg = w.document.getElementById('zen-bg');
  assertEq(bg.style.left, '0px', '#zen-bg left: 0 (full canvas)');
  assertEq(bg.style.top, '0px', '#zen-bg top: 0 (full canvas)');
  assertEq(bg.style.width, String(w.innerWidth) + 'px', '#zen-bg spans the full window width');
  assertEq(bg.style.height, String(w.innerHeight) + 'px', '... and height');
  // The device stays exactly where it was — nothing moved.
  assertEq(devVar(w, '--dev-x'), '102px', 'the device does not move (x)');
  assertEq(devVar(w, '--dev-y'), '24px', '... y');
  // Pass-through is dropped for a fullscreen app: exactly one IPC call.
  assertEq(JSON.stringify(dom.__calls.ignore), '[false]', 'entry re-arms capture (setIgnoreMouse(false)) once');
  assertEq(JSON.stringify(dom.__calls.alwaysOnTop), '[true]', 'zen raises the window above the taskbar (once)');
  assertEq(JSON.stringify(dom.__calls.fullscreen), '[true]', 'zen enters OS immersive fullscreen (once, hides Shell_TrayWnd for real)');
});

test('F11 exit: #zen-bg contracts onto the device; after ZEN_ANIM_MS .zen drops and pass-through returns', async () => {
  const { dom, w } = setup();
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F11', bubbles: true, cancelable: true }));
  // steady zen — now exit.
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F11', bubbles: true, cancelable: true }));
  assert(w.document.documentElement.classList.contains('zen'), 'the background STAYS opaque during the contract');
  const bg = w.document.getElementById('zen-bg');
  // The animated "to" rect is the device's current rect (window coords).
  assertEq(bg.style.left, devVar(w, '--dev-x'), '#zen-bg contracts onto the device (left)');
  assertEq(bg.style.top, devVar(w, '--dev-y'), '... top');
  assertEq(bg.style.width, devVar(w, '--dev-w'), '... width');
  assertEq(bg.style.height, devVar(w, '--dev-h'), '... height');
  assertEq(devVar(w, '--dev-x'), '102px', 'the device itself never moves (x)');
  // Immersive fullscreen must NOT be released early — it stays on until finalize.
  assertEq(JSON.stringify(dom.__calls.fullscreen), '[true]', 'fullscreen stays ON during the contract (no early release)');
  // Wait out the CSS transition + finalize.
  await new Promise((r) => setTimeout(r, 450));
  assert(!w.document.documentElement.classList.contains('zen'), '.zen removed once the contract lands');
  assertEq(bg.style.width, '', 'inline rects cleared (back to CSS defaults, invisible at opacity 0)');
  assertEq(w.__internals.zenOn, false, 'steady normal again (zenOn=false)');
  // Pass-through re-evaluated for normal mode: pointer unknown → pass through.
  assertEq(JSON.stringify(dom.__calls.ignore), '[false,true]', 'exit restored the pass-through decision');
  assertEq(JSON.stringify(dom.__calls.alwaysOnTop), '[true,false]',
    'exit lowers the window once the contract lands (taskbar returns with normal z-order)');
  // Fullscreen is released in the SAME finalize frame as topmost drops — and FIRST,
  // so no frame shows a re-appearing taskbar under a still-topmost window:
  assertEq(JSON.stringify(dom.__calls.fullscreen), '[true,false]',
    'exit leaves OS fullscreen in the same finalize frame (fullscreen before topmost)');
});

test('rapid re-entry cancels the pending exit finalize (no dropped .zen)', async () => {
  const { dom, w } = setup();
  const f11 = () => w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F11', bubbles: true, cancelable: true }));
  f11();                 // entry
  f11();                 // exit starts (finalize timer pending)
  await new Promise((r) => setTimeout(r, 100));
  f11();                 // re-entry BEFORE the 350ms finalize fires
  assert(w.document.documentElement.classList.contains('zen'), 're-entry keeps .zen');
  assertEq(JSON.stringify(dom.__calls.fullscreen), '[true]', 'the pending fullscreen release is CANCELLED (no false yet)');
  await new Promise((r) => setTimeout(r, 450));   // past where the stale timer would have fired
  assert(w.document.documentElement.classList.contains('zen'), 'the cancelled finalize did NOT drop .zen');
  assertEq(w.__internals.zenOn, true, 'steady zen after the rapid re-entry');
  assertEq(JSON.stringify(dom.__calls.fullscreen), '[true]', 'fullscreen stayed [true] the whole time (setFullScreen(false) never ran)');
});

test('pass-through: OFF over the device, ON outside — with no redundant IPC', () => {
  const { dom, w } = setup();
  // Device at (102,24) 820×720 on a 1024×768 canvas.
  assertEq(dom.__calls.ignore.length, 0, 'no IPC before the first pointer decision');
  w.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 30, clientY: 30 }));   // outside (x < 102)
  assertEq(dom.__calls.ignore.length, 0, 'still outside → state unchanged (no redundant IPC)');
  w.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 500, clientY: 384 })); // inside the device
  assertEq(JSON.stringify(dom.__calls.ignore), '[false]', 'over the device → capture re-armed');
  w.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 990, clientY: 760 })); // back outside (x > 102+820)
  assertEq(JSON.stringify(dom.__calls.ignore), '[false,true]', 'outside again → pass-through ON');
});

test('pass-through stays OFF during a bezel drag even when the cursor leaves the device', () => {
  const { dom, w } = setup();
  w.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 500, clientY: 384 })); // over device → capture on
  assertEq(JSON.stringify(dom.__calls.ignore), '[false]', 'capture armed before the drag');
  const app = w.document.getElementById('app');
  app.dispatchEvent(new w.MouseEvent('mousedown', { clientX: 500, clientY: 384, bubbles: true, button: 0 }));
  // Drag hard to a point OUTSIDE the device — capture must NOT drop mid-drag.
  w.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 10, clientY: 10 }));
  assertEq(JSON.stringify(dom.__calls.ignore), '[false]', 'mid-drag outside the device → still capturing');
  w.dispatchEvent(new w.MouseEvent('mouseup', {}));
});

test('a zen switch does NOT repaginate; a real window resize still does', async () => {
  const { dom, w } = setup();
  installSyntheticLayout(dom, MODEL);
  w.document.getElementById('page-content').innerHTML = '<p>' + 'word '.repeat(200) + '</p>';
  w.__setBook({ path: 'test', spine: [{ id: 'ch5' }] });
  await w.settleAndSnap();
  const badge = w.document.getElementById('loading-badge');
  assert(badge.classList.contains('hidden'), 'settled: the loading badge is hidden');
  const f11 = () => w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F11', bubbles: true, cancelable: true }));
  // A full zen round-trip touches NO box sizes (the window never moves), so it
  // must not trigger a single repagination.
  f11();   // entry
  await new Promise((r) => setTimeout(r, 450));
  assert(badge.classList.contains('hidden'), 'entry did NOT repaginate (no badge flash)');
  f11();   // exit + finalize
  await new Promise((r) => setTimeout(r, 450));
  assert(badge.classList.contains('hidden'), 'exit did NOT repaginate either');
  // A REAL window resize (OS/display change) still repaginates as before.
  w.dispatchEvent(new w.Event('resize'));
  assert(!badge.classList.contains('hidden'), 'a real resize DOES repaginate (badge shows)');
  await new Promise((r) => setTimeout(r, 400));   // let the 260ms settle finish
  assert(badge.classList.contains('hidden'), '...and it settles again (badge hidden)');
});

test('fullscreen-induced viewport growth while steady zen re-pins #zen-bg (closes bottom strip gap)', () => {
  const { dom, w } = setup();
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F11', bubbles: true, cancelable: true })); // entry
  const bg = w.document.getElementById('zen-bg');
  assert(w.__internals.zenOn === true, 'steady zen after entry');
  const h0 = w.innerHeight;                                   // jsdom 默认 768（对应真机工作区高度）
  assertEq(bg.style.height, String(h0) + 'px', '#zen-bg initially pinned to the PRE-fullscreen viewport (stale)');
  assertEq(devVar(w, '--dev-x'), '102px', 'device x before growth');   // 中心设备基线，见 L315
  // 模拟 setFullScreen(true) 落地：OS 把视口放大一个条带高度（真机 1392 -> 1440）。
  const grown = h0 + 48;
  Object.defineProperty(w, 'innerHeight', { value: grown, configurable: true });
  w.dispatchEvent(new w.Event('resize'));                    // 窗口放大时 renderer 必收到 resize
  assertEq(bg.style.height, String(grown) + 'px', '#zen-bg re-pinned to the GROWN viewport (gap closed)');
  assertEq(bg.style.width, String(w.innerWidth) + 'px', '#zen-bg spans full width too');
  assertEq(bg.style.left, '0px', '#zen-bg left: 0 after re-pin');
  assertEq(bg.style.top, '0px', '#zen-bg top: 0 after re-pin');
  assertEq(devVar(w, '--dev-x'), '102px', 'device did NOT move on the growth resize (x)');
  assertEq(JSON.stringify(dom.__calls.fullscreen), '[true]', 're-sync added NO extra fullscreen IPC');
});

test('a resize during the exit contract does NOT un-contract #zen-bg (guard invariant)', () => {
  const { dom, w } = setup();
  const f11 = () => w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F11', bubbles: true, cancelable: true }));
  f11();   // entry
  f11();   // exit starts -> contract begins (.zen still on, finalize timer pending)
  const bg = w.document.getElementById('zen-bg');
  Object.defineProperty(w, 'innerHeight', { value: w.innerHeight + 48, configurable: true });
  w.dispatchEvent(new w.Event('resize'));                    // 退出收缩途中若来一次 resize
  assertEq(bg.style.height, devVar(w, '--dev-h'), '#zen-bg keeps contracting to the device rect (NOT reset to full)');
});

test('a fullscreen growth resize in steady zen leaves the DEVICE box untouched (clamp idempotent)', () => {
  const { dom, w } = setup();
  // Record the device box BEFORE entering zen — it must survive everything below.
  const bx = devVar(w, '--dev-x'), by = devVar(w, '--dev-y');
  const bw = devVar(w, '--dev-w'), bh = devVar(w, '--dev-h');
  assertEq(bx, '102px', 'baseline device x (centered on the jsdom canvas)');
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F11', bubbles: true, cancelable: true })); // entry
  assert(w.__internals.zenOn === true, 'steady zen after entry');
  // Simulate setFullScreen(true) landing: the OS grows the viewport by a strip.
  Object.defineProperty(w, 'innerHeight', { value: w.innerHeight + 48, configurable: true });
  w.dispatchEvent(new w.Event('resize'));                    // steady-zen growth resize
  assertEq(devVar(w, '--dev-x'), bx, 'device x unchanged (clamp is idempotent)');
  assertEq(devVar(w, '--dev-y'), by, 'device y unchanged');
  assertEq(devVar(w, '--dev-w'), bw, 'device width unchanged');
  assertEq(devVar(w, '--dev-h'), bh, 'device height unchanged');
  assert(w.document.documentElement.classList.contains('zen'), '.zen still on the html element');
  assertEq(JSON.stringify(dom.__calls.fullscreen), '[true]', 'the re-align branch added NO new fullscreen IPC');
});

test('the fullscreen-growth resize retargets #zen-bg WITHOUT killing the entry CSS transition', async () => {
  const { w } = setup();
  const h0 = w.innerHeight;                                   // jsdom 默认 768（对应真机工作区高度）
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F11', bubbles: true, cancelable: true })); // entry: starts the 350ms expansion
  const bg = w.document.getElementById('zen-bg');
  let sawTransitionNone = false;
  // jsdom delivers MutationObserver records on a microtask — by then a forced transition:'none'
  // has ALREADY been reverted to '', so a live read in the callback can never see it. Instead we
  // watch each record's oldValue: if 'transition:none' was present in the inline style at ANY point
  // during this batch, one of the records captured as its pre-image contains it (jsdom 31: every
  // style write = its own record; serialized with a space -> /transition:\s*none/).
  const mo = new w.MutationObserver((muts) => {
    for (const m of muts) if (/transition:\s*none/.test(m.oldValue || '')) sawTransitionNone = true;
  });
  mo.observe(bg, { attributes: true, attributeFilter: ['style'], attributeOldValue: true });   // installed AFTER entry's own jump — only the re-sync is under test
  Object.defineProperty(w, 'innerHeight', { value: h0 + 48, configurable: true });
  w.dispatchEvent(new w.Event('resize'));                            // fullscreen growth lands mid-entry-animation
  await new Promise((r) => setTimeout(r, 0));                       // flush MutationObserver delivery
  mo.disconnect();
  assert(sawTransitionNone === false, 're-sync must not force transition:none (entry animation survives)');
  assertEq(bg.style.height, String(h0 + 48) + 'px', '#zen-bg still re-pinned to the GROWN viewport');
});

test('Esc quits the app (double press within 500ms grace) when no overlay is open — D2①', async () => {
  const { dom, w } = setup();
  w.localStorage.setItem('pw-esc-action', 'noodle');   // tasks_3#5 S0.4: explicit premise — legacy default was choice=3 (noodle)
  const esc = () => w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  esc();   // first press opens the 500ms grace window (the noodle easter-egg entry)
  assertEq(dom.__calls.quit.length, 0, 'a single Esc no longer quits on its own');
  esc();   // second press inside the grace = confirmed quit (frameless windows have no title-bar X)
  assertEq(dom.__calls.quit.length, 1, 'double Esc calls window.reader.quit exactly once');
});

test('Esc closes an open overlay (TOC) FIRST and does not quit', () => {
  const { dom, w } = setup();
  const drawer = w.document.getElementById('toc-drawer');
  drawer.classList.remove('hidden');
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert(drawer.classList.contains('hidden'), 'Esc closed the TOC drawer');
  assertEq(dom.__calls.quit.length, 0, 'Esc did NOT quit while an overlay was open');
});
