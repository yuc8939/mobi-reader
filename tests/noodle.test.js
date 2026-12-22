// tests/noodle.test.js — S1 TDD-RED pins for the "Kindle 盖泡面" easter egg
// (SUBTASKS.md, design decisions D1–D5). The state machine does NOT exist in
// renderer.js yet:
//   normal →[Esc·no panel·not zen]→ flying →(650ms finalize)→ cornered
//         →[Esc / click the corner device]→ returning →(650ms)→ normal
// These tests pin that contract. They are RED on purpose until S2 lands the
// implementation; the hooks in tests/browser.js are typeof-guarded, so the rest
// of the suite is unaffected by their presence.
'use strict';
const fs = require('fs');
const path = require('path');
const { test, assert, assertEq } = require('./harness');
const { createAppEnv } = require('./browser');

const ROOT = path.join(__dirname, '..');
const cssSrc  = () => fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const mainSrc = () => fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const preSrc  = () => fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
const htmlSrc = () => fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

// Corner target (D3): the device shrinks to 260×340 in the bottom-right corner,
// 28px from the right edge and 56px above the bottom (clearing the taskbar).
const CORNER_W = 260, CORNER_H = 340, MARGIN_RIGHT = 28, MARGIN_BOTTOM = 56;

function setup() { const dom = createAppEnv(); return { dom, w: dom.window }; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc   = (w, extra) => w.document.dispatchEvent(
  new w.KeyboardEvent('keydown', Object.assign({ key: 'Escape', bubbles: true, cancelable: true }, extra || {})));
const f11   = (w) => w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F11', bubbles: true, cancelable: true }));
const htmlEl = (w) => w.document.documentElement;
const devVar = (w, name) => htmlEl(w).style.getPropertyValue(name);

function readDev(w) {
  return { x: parseFloat(devVar(w, '--dev-x')), y: parseFloat(devVar(w, '--dev-y')),
           w: parseFloat(devVar(w, '--dev-w')), h: parseFloat(devVar(w, '--dev-h')) };
}
function assertDevEq(w, rect, msg) {
  const d = readDev(w);
  assert(d.x === rect.x && d.y === rect.y && d.w === rect.w && d.h === rect.h,
    (msg || '--dev-*') + ' — actual=' + JSON.stringify(d) + ' expected=' + JSON.stringify(rect));
}
function cornerTarget(w) {   // clamped target for the jsdom canvas (no clamp pressure at 1024×768)
  return { x: w.innerWidth - MARGIN_RIGHT - CORNER_W, y: w.innerHeight - MARGIN_BOTTOM - CORNER_H,
           w: CORNER_W, h: CORNER_H };
}
// Enter the easter egg directly (D1: the flip is synchronous) and wait out the
// landing finalize (650ms window → checked at 750ms).
async function enterCornered(w) {
  const saved = readDev(w);
  w.enterNoodleMode();
  assertEq(w.__internals.noodleState, 'flying', 'enterNoodleMode flips to flying synchronously');
  await sleep(750);
  assertEq(w.__internals.noodleState, 'cornered', 'finalize lands in cornered within the 650ms window (checked at 750ms)');
  return saved;
}
function findMenuItem(menu, label) {   // deepest element whose whole text is `label` = the clickable item
  const all = [...menu.querySelectorAll('*')].filter((el) => el.textContent.trim() === label);
  return all.length ? all[all.length - 1] : null;
}
function openNoodleMenu(w) {   // D4: right-clicking the corner device opens the DOM menu
  w.document.getElementById('app').dispatchEvent(
    new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 850, clientY: 500 }));
  const menu = w.document.getElementById('noodle-menu');
  assert(menu, '#noodle-menu exists in index.html (D2②)');
  return menu;
}

// ---------- behavior (the REAL renderer.js in jsdom) ----------

test('S1-① TOC open: Esc only closes the panel — easter egg never triggers (regression pin)', () => {
  const { dom, w } = setup();
  const drawer = w.document.getElementById('toc-drawer');
  drawer.classList.remove('hidden');
  esc(w);
  assert(drawer.classList.contains('hidden'), 'Esc closed the TOC drawer');
  assertEq(dom.__calls.quit.length, 0, 'no quit while a panel was open');
  assertEq(w.__internals.noodleState, 'normal', 'state stays normal (the panel check precedes the easter egg)');
  assert(!htmlEl(w).classList.contains('noodle'), 'no .noodle class after closing a panel');
});

test('S1-② single Esc from normal: grace → flying → cornered at the pinned corner target', async () => {
  const { w } = setup();
  w.localStorage.setItem('pw-esc-action', 'noodle');   // tasks_3#5 S0.4: explicit premise — legacy default was choice=3 (noodle)
  const before = readDev(w);   // centered on the jsdom canvas: (102,24) 820×720
  esc(w);
  assertEq(w.__internals.noodleState, 'normal', 'still normal during the 500ms grace window');
  await sleep(560);            // past the grace window: entry fires
  assertEq(w.__internals.noodleState, 'flying', 'after the 500ms grace the state is flying');
  assert(htmlEl(w).classList.contains('noodle'), '.noodle on <html> while in noodle mode');
  const target = cornerTarget(w);   // {x:736,y:372,w:260,h:340} on the jsdom canvas
  assertDevEq(w, target, 'corner target written at entry (260×340, right-28 / bottom-56)');
  const saved = w.__internals.noodleSavedRect;
  assert(saved && saved.x === before.x && saved.y === before.y && saved.w === before.w && saved.h === before.h,
    'savedRect captured the pre-entry rect, got ' + JSON.stringify(saved));
  await sleep(750);            // past the 650ms finalize window
  assertEq(w.__internals.noodleState, 'cornered', 'finalize lands in cornered within 650ms of flying');
  assert(htmlEl(w).classList.contains('noodle'), '.noodle still on <html> when cornered');
  assert(!htmlEl(w).classList.contains('noodle-anim'), '.noodle-anim removed at finalize (drag/resize stay snappy)');
  const scene = w.document.getElementById('noodle-scene');
  assert(scene, '#noodle-scene exists in index.html (D3)');
  assert(!scene.classList.contains('hidden'), 'the noodle scene is visible when cornered');
});

test('S1-③ double Esc within 500ms: exactly one quit, no easter egg', async () => {
  const { dom, w } = setup();
  w.localStorage.setItem('pw-esc-action', 'noodle');   // tasks_3#5 S0.4: explicit premise — legacy default was choice=3 (noodle)
  esc(w);
  esc(w);   // second press lands well inside the 500ms grace window
  assertEq(dom.__calls.quit.length, 1, 'double Esc quits exactly once');
  assertEq(w.__internals.noodleState, 'normal', 'state stays normal (no easter egg)');
  await sleep(800);   // past where the first press's grace timer would have entered noodle mode
  assertEq(dom.__calls.quit.length, 1, 'no delayed quit either');
  assertEq(w.__internals.noodleState, 'normal', 'the cancelled grace window never enters noodle mode');
  assert(!htmlEl(w).classList.contains('noodle'), 'no .noodle class after a double Esc');
});

test('S1-④ cornered + Esc: returning → normal, rect restored EXACTLY, scene hidden', async () => {
  const { w } = setup();
  const saved = await enterCornered(w);
  esc(w);
  assertEq(w.__internals.noodleState, 'returning', 'Esc flips to returning synchronously');
  assertDevEq(w, saved, '--dev-* retargeted to the saved rect at exit (exact restore)');
  await sleep(750);   // past the return finalize window
  assertEq(w.__internals.noodleState, 'normal', 'finalize lands back in normal');
  assertDevEq(w, saved, 'rect is EXACTLY the pre-entry one after returning');
  const scene = w.document.getElementById('noodle-scene');
  assert(scene && scene.classList.contains('hidden'), 'the noodle scene is hidden again');
  assert(!htmlEl(w).classList.contains('noodle'), '.noodle removed from <html>');
  assert(!htmlEl(w).classList.contains('noodle-anim'), '.noodle-anim removed from <html>');
});

test('S1-⑤ Esc mid-flight: reverses immediately and does NOT get stuck in cornered', async () => {
  const { w } = setup();
  const saved = readDev(w);
  w.enterNoodleMode();
  assertEq(w.__internals.noodleState, 'flying', 'flying after entry');
  esc(w);   // mid-flight — the pending landing finalize must be cleared
  assertEq(w.__internals.noodleState, 'returning', 'mid-flight Esc reverses synchronously (never cornered)');
  await sleep(800);   // well past where the stale landing finalize would have fired
  assertEq(w.__internals.noodleState, 'normal', 'not stuck in cornered — the finalize timer was cleared');
  assertDevEq(w, saved, 'the device is back at its original rect');
});

test('S1-⑥ F11 is ignored while in noodle mode (no zen, no fullscreen IPC)', async () => {
  const { dom, w } = setup();
  await enterCornered(w);
  f11(w);
  assertEq(w.__internals.zenOn, false, 'F11 does not start zen while in noodle mode');
  assert(!htmlEl(w).classList.contains('zen'), 'no html.zen while in noodle mode');
  assertEq(dom.__calls.fullscreen.length, 0, 'the ignored F11 sends no fullscreen IPC');
  assertEq(dom.__calls.alwaysOnTop.length, 0, '… and no topmost IPC either');
});

test('S1-⑦ zen + Esc (no panel): still quits — D5 zero-regression pin', () => {
  const { dom, w } = setup();
  f11(w);   // enter zen
  assertEq(w.__internals.zenOn, true, 'steady zen before the Esc');
  esc(w);
  assertEq(dom.__calls.quit.length, 1, 'zen + bare Esc still calls quit (today semantics kept)');
  assertEq(w.__internals.noodleState, 'normal', 'the easter egg is never entered from zen');
});

test('S1-⑧ auto-repeat Esc (e.repeat=true) triggers nothing at all', async () => {
  const { dom, w } = setup();
  esc(w, { repeat: true });
  assertEq(dom.__calls.quit.length, 0, 'a repeated Esc does not quit');
  assertEq(w.__internals.noodleState, 'normal', 'no state change from a repeated press');
  await sleep(800);   // past both the grace and finalize windows
  assertEq(dom.__calls.quit.length, 0, 'still no delayed quit');
  assertEq(w.__internals.noodleState, 'normal', 'the repeat never started a grace window either');
  assert(!htmlEl(w).classList.contains('noodle'), 'no .noodle class from a repeated press');
});

test('S1-⑨ cornered right-click opens the DOM menu; "退出程序" quits', async () => {
  const { dom, w } = setup();
  await enterCornered(w);
  const menu = openNoodleMenu(w);
  assert(!menu.classList.contains('hidden'), 'the menu is visible after the right-click');
  const quitItem = findMenuItem(menu, '退出程序');
  const restoreItem = findMenuItem(menu, '恢复显示');
  assert(quitItem, 'the menu has a "退出程序" item');
  assert(restoreItem, 'the menu has a "恢复显示" item');
  quitItem.click();
  assertEq(dom.__calls.quit.length, 1, 'clicking "退出程序" calls window.reader.quit');
});

test('S1-⑨ cornered right-click menu: "恢复显示" exits noodle mode', async () => {
  const { w } = setup();
  const saved = await enterCornered(w);
  const menu = openNoodleMenu(w);
  findMenuItem(menu, '恢复显示').click();
  assertEq(w.__internals.noodleState, 'returning', '"恢复显示" calls exitNoodleMode (synchronous flip)');
  await sleep(750);
  assertEq(w.__internals.noodleState, 'normal', 'back to normal after the return finalize');
  assertDevEq(w, saved, 'rect restored exactly after menu-driven exit');
});

test('S1-⑨ Esc while the noodle menu is open only closes the menu', async () => {
  const { dom, w } = setup();
  await enterCornered(w);
  const menu = openNoodleMenu(w);
  assert(!menu.classList.contains('hidden'), 'menu open before the Esc');
  esc(w);
  assert(menu.classList.contains('hidden'), 'Esc hid the menu');
  assertEq(w.__internals.noodleState, 'cornered', 'Esc did NOT exit noodle mode (the menu check precedes it)');
  assertEq(dom.__calls.quit.length, 0, 'Esc did not quit while the menu was open');
});

test('S1-⑩ click-through geometry after landing: capture over corner device, pass through at canvas center', async () => {
  const { dom, w } = setup();
  await enterCornered(w);
  const d = readDev(w);
  assert(d.w > 0 && d.h > 0, 'the corner rect is sane');
  w.__setLastPointer({ x: d.x + 10, y: d.y + 10 });   // inside the corner device
  w.syncIgnoreMouse();
  let ig = dom.__calls.ignore;
  assertEq(ig[ig.length - 1], false, 'over the corner device → capture re-armed (ignore=false)');
  w.__setLastPointer({ x: Math.round(w.innerWidth / 2), y: Math.round(w.innerHeight / 2) });   // canvas center — outside the small corner device
  w.syncIgnoreMouse();
  ig = dom.__calls.ignore;
  assertEq(ig[ig.length - 1], true, 'back at canvas center → pass-through (ignore=true)');
});

// ---------- static source pins (frame.test.js style: read the files, regex) ----------

test('S1-⑪ PLAN TWO invariant: no window geometry mutation, no new window IPC (main/preload)', () => {
  const main = mainSrc(), pre = preSrc();
  assert(!/\bsetBounds\s*\(/.test(main), 'main.js never calls setBounds');
  assert(!/\bsetPosition\s*\(/.test(main), 'main.js never calls setPosition');
  assert(!/\bsetSize\s*\(/.test(main), 'main.js never calls setSize');
  assert(!/setBounds|setPosition|setSize/.test(pre), 'preload.js has no geometry bridge at all');
  // The easter egg may not add ANY new window-level IPC: every channel preload
  // sends/invokes must already be in the known set.
  const channels = [...pre.matchAll(/ipcRenderer\.(?:send|invoke)\(\s*'([^']+)'/g)].map((m) => m[1]);
  assert(channels.length > 0, 'sanity: preload does use ipcRenderer');
  const KNOWN = new Set([
    'dialog:open', 'book:open', 'book:drop', 'book:chapter', 'book:href', 'book:close',
    'book:auto-open', 'book:auto-open-error',
    'library:get', 'library:remove', 'library:save-as', 'library:reveal', 'library:save', 'library:flush',
    'dialog:open-dir', 'library:add-dir',   // S3 「打开目录」: app-domain channels (design decision 7)
    'window:set-ignore-mouse', 'window:set-always-on-top', 'window:set-fullscreen', 'window:quit', 'window:minimize',   // tasks_3#5 tray channel
    'ui:capture',
    'ui:set-lang',   // i18n: interface-language sync (dialogs / tray labels in main) — app-domain, not window geometry
  ]);
  for (const ch of channels) assert(KNOWN.has(ch), 'no new IPC channel in preload.js, found: ' + ch);
});

test('S1-⑪ #app transitions exist ONLY inside a .noodle-anim scope (style.css)', () => {
  const c = cssSrc().replace(/\/\*[\s\S]*?\*\//g, '');   // drop comments (their braces/text would skew the walk)
  // Walk every rule; any selector that targets #app and sets a transition must
  // be scoped under .noodle-anim — otherwise everyday drag/resize would inherit
  // the flight easing.
  let i = 0, offenders = [];
  for (;;) {
    const open = c.indexOf('{', i);
    if (open < 0) break;
    const close = c.indexOf('}', open);
    if (close < 0) break;
    const selector = c.slice(i, open).trim();
    const body = c.slice(open + 1, close);
    if (/transition\s*:/.test(body) && /(^|[\s>+~,(])#app(?=[\s,:<+~)]|$)/.test(selector)) {
      if (!/\.noodle-anim\b/.test(selector)) offenders.push(selector);
    }
    i = close + 1;
  }
  assert(offenders.length === 0, 'a #app transition outside .noodle-anim: ' + JSON.stringify(offenders));
});

test('S1-⑪ noodle scene is an INLINE SVG in index.html (zero external resources) + #noodle-menu present', () => {
  const html = htmlSrc();
  const i = html.indexOf('id="noodle-scene"');
  assert(i >= 0, '#noodle-scene element exists in index.html');
  // The scene's own opening tag must start hidden (zero cost until the easter egg lands).
  const openTagStart = html.lastIndexOf('<', i);
  const openTagEnd = html.indexOf('>', i);
  const openTag = html.slice(openTagStart, openTagEnd + 1);
  assert(/class="[^"]*\bhidden\b/.test(openTag), '#noodle-scene is hidden by default');
  // The scene markup (up to the closing </svg>) must be inline SVG with zero external resources.
  const svgOpen = html.indexOf('<svg', i);
  const svgClose = html.indexOf('</svg>', i);
  assert(svgOpen > i && svgClose > svgOpen, 'an inline <svg> lives inside #noodle-scene');
  const block = html.slice(i, svgClose + '</svg>'.length);
  assert(!/src\s*=/i.test(block), 'no src= attribute anywhere in the scene (zero external resources)');
  assert(!/https?:\/\//i.test(block), 'no absolute URLs in the scene');
  assert(html.indexOf('id="noodle-menu"') >= 0, '#noodle-menu element exists in index.html (D2②)');
});

// ---------- S3 polish pins: clamp boundaries + visual details (pure additive) ----------

test('S3-① corner target clamp: never overflows the canvas or goes negative at any size', () => {
  const { w } = setup();
  // jsdom default 1024×768 plus progressively smaller canvases down to a sliver.
  const cases = [ [1920, 1080], [1024, 768], [800, 600], [500, 400], [396, 396],
                  [300, 300],   [260, 340], [200, 200], [100, 80] ];
  for (const [iw, ih] of cases) {
    Object.defineProperty(w, 'innerWidth',  { value: iw, configurable: true });
    Object.defineProperty(w, 'innerHeight', { value: ih, configurable: true });
    const r = w.noodleCornerRect();
    assert(r.x >= 0 && r.y >= 0, `${iw}×${ih}: no negative origin (got ${r.x},${r.y})`);
    assert(r.w > 0 && r.h > 0,   `${iw}×${ih}: positive size`);
    assert(r.x + r.w <= iw,      `${iw}×${ih}: right edge stays on canvas (${r.x + r.w} > ${iw})`);
    assert(r.y + r.h <= ih,      `${iw}×${ih}: bottom edge stays on canvas (${r.y + r.h} > ${ih})`);
    // Taskbar clearance (56px) and right margin (28px) hold exactly whenever the
    // canvas is big enough for device+margin; below that the target is clamped to
    // the canvas (contract: 目标尺寸可被画布钳制).
    if (iw >= CORNER_W + MARGIN_RIGHT) assert(r.x + r.w === iw - MARGIN_RIGHT, `${iw}×${ih}: right edge sits exactly ${MARGIN_RIGHT}px from the canvas edge`);
    if (ih >= CORNER_H + MARGIN_BOTTOM) assert(r.y + r.h === ih - MARGIN_BOTTOM, `${iw}×${ih}: bottom sits exactly ${MARGIN_BOTTOM}px above the taskbar line`);
  }
});

test('S3-① corner target: pinned values on the jsdom default canvas (1024×768)', () => {
  const { w } = setup();   // fresh env → untouched 1024×768 viewport
  assertEq(JSON.stringify(w.noodleCornerRect()), JSON.stringify({ x: 736, y: 372, w: CORNER_W, h: CORNER_H }),
    'corner target on the jsdom canvas is exactly (736,372) 260×340');
});

test('S3-② landing squash (#app, ~120ms keyframe) only applies inside a noodle-mode scope', () => {
  const c = cssSrc().replace(/\/\*[\s\S]*?\*\//g, '');   // drop comments (same walk as S1-⑪)
  assert(/@keyframes\s+noodle-squash\b/.test(c), 'the noodle-squash keyframe exists');
  let i = 0, offenders = [];
  for (;;) {
    const open = c.indexOf('{', i); if (open < 0) break;
    const close = c.indexOf('}', open); if (close < 0) break;
    const selector = c.slice(i, open).trim();
    const body = c.slice(open + 1, close);
    // Any rule that animates #app with the squash must be scoped under .noodle —
    // otherwise everyday drag/resize would inherit a transform animation.
    if (/animation\s*:/.test(body) && /noodle-squash\b/.test(body)
        && /(^|[\s>+~,(])#app(?=[\s,:<+~)]|$)/.test(selector)) {
      if (!/\.noodle\b/.test(selector)) offenders.push(selector);
    }
    i = close + 1;
  }
  assert(offenders.length === 0, 'a #app squash animation outside noodle mode: ' + JSON.stringify(offenders));
});

test('S3-③ steam: three wisps on a ~2.4s loop with exact-third phase offsets', () => {
  const c = cssSrc();
  assert(/animation:\s*noodle-steam\s+2\.4s/.test(c), 'the steam loop is the D3 ~2.4s period');
  // Delays must be exact thirds of the period: −⅓·2.4=−0.8s, −⅔·2.4=−1.6s —
  // at any instant one wisp is born, one mid-rise and one fading (continuous stream).
  assert(/\.steam\.s2\s*\{\s*animation-delay:\s*-?\.?8s/.test(c), 'wisp s2 phase offset −0.8s (⅓ of the period)');
  assert(/\.steam\.s3\s*\{\s*animation-delay:\s*-1\.6s/.test(c),   'wisp s3 phase offset −1.6s (⅔ of the period)');
  const html = htmlSrc();
  const i = html.indexOf('id="noodle-scene"');
  const block = html.slice(i, html.indexOf('</svg>', i));
  const wisps = [...block.matchAll(/class="steam\s+(s\d)"/g)].map((m) => m[1]);
  assert(wisps.length === 3 && ['s1', 's2', 's3'].every((s) => wisps.includes(s)),
    'the scene carries exactly three steam wisps (s1/s2/s3), got: ' + JSON.stringify(wisps));
});

test('S3-④ bowl detail layers present (gradient, shine/shade, lip shadow, noodle depth) — still zero external resources', () => {
  const html = htmlSrc();
  const i = html.indexOf('id="noodle-scene"');
  const block = html.slice(i, html.indexOf('</svg>', i));
  assert(/<defs>[\s\S]*?<linearGradient\s+id="nb-bowl-grad"/.test(block), 'inline ceramic gradient lives in the scene <defs>');
  for (const cls of ['bowl-ground', 'rim-inner', 'bowl-shine', 'bowl-shade', 'noodle-far', 'noodle-near']) {
    assert(new RegExp('class="[^"]*\\b' + cls + '\\b').test(block), `detail layer .${cls} present in the scene`);
  }
  // The gradient is a fragment reference — the zero-external-resources pins must still hold.
  assert(!/src\s*=/i.test(block) && !/https?:\/\//i.test(block), 'still no src= / absolute URLs anywhere in the scene');
});

test('S3-⑤ #noodle-menu stays visually aligned with #lib-menu (shared variables, shared font)', () => {
  const c = cssSrc().replace(/\/\*[\s\S]*?\*\//g, '');
  const rulesFor = (sel) => {   // all flat rules whose selector list contains `sel` exactly
    const out = [];
    let j = 0;
    for (;;) {
      const open = c.indexOf('{', j); if (open < 0) break;
      const close = c.indexOf('}', open); if (close < 0) break;
      const selector = c.slice(j, open).trim();
      const body = c.slice(open + 1, close);
      j = close + 1;
      if (selector.split(',').map((s) => s.trim()).includes(sel)) out.push({ selector, body });
    }
    return out;
  };
  // Each menu also appears in the shared font-group rule — pick the popup-look rule.
  const lib = rulesFor('#lib-menu').find((r) => /min-width\s*:/.test(r.body));
  const noodle = rulesFor('#noodle-menu').find((r) => /min-width\s*:/.test(r.body));
  assert(lib && noodle, 'both #lib-menu and #noodle-menu rules exist in style.css');
  // The transient-popup look must be identical: same variables, same values.
  for (const prop of ['min-width', 'padding', 'background', 'border', 'border-radius', 'box-shadow']) {
    const m1 = lib.body.match(new RegExp(prop + '\\s*:\\s*([^;]+);'));
    const m2 = noodle.body.match(new RegExp(prop + '\\s*:\\s*([^;]+);'));
    assert(m1 && m2, prop + ' declared on both menus');
    assertEq(m1[1].trim(), m2[1].trim(), prop + ' drift between #lib-menu and #noodle-menu: '
      + JSON.stringify({ lib: m1 && m1[1], noodle: m2 && m2[1] }));
  }
  // Font: both menus must sit in the shared UI-sans group rule.
  let i = 0, fontGroup = null;
  for (;;) {
    const open = c.indexOf('{', i); if (open < 0) break;
    const close = c.indexOf('}', open); if (close < 0) break;
    const selector = c.slice(i, open).trim();
    const body = c.slice(open + 1, close);
    i = close + 1;
    if (/font-family\s*:/.test(body)) {
      const sels = selector.split(',').map((s) => s.trim());
      if (sels.includes('#lib-menu') && sels.includes('#noodle-menu')) fontGroup = selector;
    }
  }
  assert(fontGroup, 'both menus share ONE font-family group rule');
});

// ---------- tasks_3#4 S1: cornered steady-state device-frame shrink (pure CSS) ----------
// The shrink must ride on the --bezel custom-property override (all consumers — #app
// padding, ::before/::after inset, light veil — scale together), never on copied geometry.

function cssRules(src) {   // flat walk of `selector { body }` pairs (same style as S1-⑪ / S3-②)
  const c = src.replace(/\/\*[\s\S]*?\*\//g, '');   // drop comments (their braces/text would skew the walk)
  const rules = [];
  let i = 0;
  for (;;) {
    const open = c.indexOf('{', i); if (open < 0) break;
    const close = c.indexOf('}', open); if (close < 0) break;
    const selector = c.slice(i, open).trim();
    rules.push({ selector, sels: selector.split(',').map((s) => s.trim()), body: c.slice(open + 1, close) });
    i = close + 1;
  }
  return rules;
}

test('S4-B1 cornered steady state: --bezel overridden to 12px on #app, radii shrink 6/2', () => {
  const SCOPE = 'html.noodle:not(.noodle-anim)';
  const rules = cssRules(cssSrc());
  // The #app override rule — its selector is EXACTLY `SCOPE #app` (it may sit in a comma
  // list; the exact full-selector match handles both). Note: another rule with the same
  // selector already exists (the landing squash), so any matching rule counts.
  const appRules = rules.filter((r) => r.sels.includes(SCOPE + ' #app'));
  assert(appRules.length > 0, 'a rule with selector exactly "' + SCOPE + ' #app" exists');
  const override = appRules.find((r) => /--bezel\s*:\s*12px/.test(r.body) && /border-radius\s*:\s*6px/.test(r.body));
  assert(override, 'a "SCOPE #app" rule overrides --bezel to 12px (~⅓ of the 36px frame, D-A) and border-radius to 6px');
  // The four rounded corners — #library / #reader / #app::before / #app::after — may share
  // ONE comma-separated rule under the same scope prefix; each must declare 2px.
  for (const sel of ['#library', '#reader', '#app::before', '#app::after']) {
    const r = rules.find((x) => x.sels.includes(SCOPE + ' ' + sel));
    assert(r, 'a rule covering "' + SCOPE + ' ' + sel + '" exists (may be a comma list)');
    if (r) assert(/border-radius\s*:\s*2px/.test(r.body), SCOPE + ' ' + sel + ' declares border-radius: 2px');
  }
});

test('S4-B2 :root baseline re-pin: the first --bezel in a :root block stays exactly 36px', () => {
  const rules = cssRules(cssSrc());
  let first = null;
  for (const r of rules) {
    const m = r.body.match(/--bezel\s*:\s*([^;]+);/);
    if (!m) continue;
    if (/^:root\b/.test(r.selector)) { first = { selector: r.selector, value: m[1].trim() }; break; }
  }
  assert(first, 'a :root block declaring --bezel exists');
  if (first) assertEq(first.value, '36px', ':root --bezel stays exactly 36px (baseline unchanged), got: ' + first.value);
});

test('S4-B3 implementation guard: shrink rides on the custom property, no geometry copy, flight transition untouched', () => {
  const rules = cssRules(cssSrc());
  // ① No html.noodle-scoped rule may declare padding / padding-bottom (that would be a
  //    copied-geometry shrink; the override must flow through --bezel to #app's padding).
  for (const r of rules) {
    if (!/^html\.noodle/.test(r.selector)) continue;
    assert(!/(^|[\s{])(padding|padding-bottom)\s*:/.test(r.body),
      'rule "' + r.selector + '" declares a padding* — cornered shrink must override --bezel, not copy geometry');
  }
  // ② The flight transition on .noodle-anim #app still lists ONLY left/top/width/height.
  const fly = rules.find((r) => r.sels.includes('.noodle-anim #app'));
  assert(fly, 'the ".noodle-anim #app" rule exists');
  if (fly) {
    const m = fly.body.match(/transition\s*:\s*([^;]+);/);
    assert(m, '.noodle-anim #app still declares a transition');
    if (m) {
      // Split on top-level commas only — cubic-bezier(...) contains nested commas.
      const segs = [];
      let depth = 0, cur = '';
      for (const ch of m[1]) {
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        if (ch === ',' && depth === 0) { segs.push(cur.trim()); cur = ''; }
        else cur += ch;
      }
      if (cur.trim()) segs.push(cur.trim());
      const props = segs.map((seg) => seg.split(/\s+/)[0]);
      assertEq(JSON.stringify(props.sort()), JSON.stringify(['height', 'left', 'top', 'width']),
        'flight transition lists exactly left/top/width/height (no custom property, no border-radius): ' + m[1].trim());
    }
  }
});

// ---------- tasks_3#4 S2: noodle-mode e-paper screen (timer UI) — DOM + CSS only, no logic yet ----------
// The screen is a child of #app so it inherits the cornered --bezel override and stays bounded to
// the e-paper box; hidden by default, shown while html.noodle holds (visible from flight start, D-D).

test('S4-N1 DOM structure: #noodle-screen sits inside #app with .ns-cap and a 0:00 timer', () => {
  const html = htmlSrc();
  assert(html.includes('id="noodle-screen"'), 'index.html contains id="noodle-screen"');
  const { w } = setup();
  const screen = w.document.getElementById('noodle-screen');
  assert(screen, '#noodle-screen exists in the jsdom env DOM');
  if (!screen) return;
  assertEq(screen.parentElement && screen.parentElement.id, 'app', '#noodle-screen is a direct child of #app');
  const cap = screen.querySelector('.ns-cap');
  assert(cap && cap.textContent.includes('泡面时间'), '.ns-cap present with 「泡面时间」 text');
  const time = w.document.getElementById('ns-time');
  assert(time, '#ns-time exists in the DOM');
  if (time) assertEq(time.textContent, '0:00', '#ns-time initial textContent is exactly 0:00');
});

test('S4-N2 hidden by default: #noodle-screen base rule hides it without display toggling (topbar convention)', () => {
  const rules = cssRules(cssSrc());
  const r = rules.find((x) => x.sels.includes('#noodle-screen'));
  assert(r, 'a flat rule with selector exactly "#noodle-screen" exists in style.css');
  if (!r) return;
  for (const decl of ['opacity: 0', 'visibility: hidden', 'pointer-events: none']) {
    assert(new RegExp(decl.replace(':', '\\s*:') + ';').test(r.body), '#noodle-screen declares "' + decl + '"');
  }
});

test('S4-N3 shown while html.noodle holds — selector exactly "html.noodle #noodle-screen", visible during flight', () => {
  const rules = cssRules(cssSrc());
  const r = rules.find((x) => x.sels.includes('html.noodle #noodle-screen'));
  assert(r, 'a rule with selector exactly "html.noodle #noodle-screen" exists');
  if (!r) return;
  assert(!/:not\(\.noodle-anim\)/.test(r.selector),
    'the show-scope must NOT exclude .noodle-anim (visible from flight start, D-D)');
  assert(/opacity\s*:\s*1/.test(r.body) && /visibility\s*:\s*visible/.test(r.body),
    'html.noodle #noodle-screen declares opacity: 1; visibility: visible');
});

test('S4-N4 theme + typography: var(--paper)/var(--ink)/tabular-nums, zero raw color literals', () => {
  const rules = cssRules(cssSrc());
  const base = rules.find((x) => x.sels.includes('#noodle-screen'));
  assert(base && /background-color\s*:\s*var\(\s*--paper\s*\)/.test(base.body),
    '#noodle-screen paints its background with var(--paper)');
  const time = rules.find((x) => x.sels.includes('#ns-time'));
  assert(time, 'a rule for #ns-time exists in style.css');
  if (time) {
    assert(/font-variant-numeric\s*:\s*tabular-nums/.test(time.body), '#ns-time uses tabular-nums (no jitter while ticking)');
    assert(/color\s*:\s*var\(\s*--ink\s*\)/.test(time.body), '#ns-time color rides var(--ink)');
  }
  // Every rule touching the new screen must stay theme-adaptive: no raw hex/rgb(a) literals.
  const offenders = rules.filter((r) => /noodle-screen|ns-time/.test(r.selector))
    .filter((r) => /#[0-9a-fA-F]{3,8}\b|\brgba?\(/.test(r.body)).map((r) => r.selector);
  assertEq(JSON.stringify(offenders), '[]', 'raw hex/rgb(a) literal in a noodle-screen/ns-time rule: ' + JSON.stringify(offenders));
});

// ---------- tasks_3#4 S3: noodle clock — start on entry / 1s tick / clear on exit / reset on re-entry ----------
// Observation is limited to the three sanctioned channels: captured intervals (holding the REAL
// callback refs), a virtual clock (Date subclass overriding ONLY static now, restored in finally)
// and #ns-time textContent. No production hooks are added for testability.

function S4C_captureIntervals(w) {   // same wrapper shape as library-dir E 段; we care about ms===1000 only
  const sets = [];
  const clears = [];
  const origSet = w.setInterval.bind(w);
  const origClear = w.clearInterval.bind(w);
  w.setInterval = function (fn, ms) {
    const id = origSet(fn, ms);
    sets.push({ fn: fn, ms: ms, id: id });
    return id;
  };
  w.clearInterval = function (id) { clears.push(id); return origClear(id); };
  return { sets: sets, clears: clears, tick1000: () => sets.filter((e) => e.ms === 1000) };
}

function S4C_virtualClock(w, t0) {   // renderer resolves Date dynamically at call time; restore w.Date in finally
  let t = t0;
  const savedDate = w.Date;
  class VDate extends Date { static now() { return t; } }
  w.Date = VDate;
  return { setNow: (ms) => { t = ms; }, restore: () => { w.Date = savedDate; } };
}

async function S4C_enterEscCornered(w) {   // REAL Esc entry path, settled to cornered in <900ms of clock time
  w.localStorage.setItem('pw-esc-action', 'noodle');   // tasks_3#5 S0.4: explicit premise — legacy default was choice=3 (noodle)
  esc(w);                                  // first press opens the 500ms grace window
  await sleep(560);                        // past the grace: enterNoodleMode() fired (flying — the clock starts here)
  assertEq(w.__internals.noodleState, 'flying', 'real Esc entry path reaches flying after the grace window');
  await sleep(700);   // <900ms: the 650ms landing finalize lands in cornered BEFORE the first real 1s tick can fire
  assertEq(w.__internals.noodleState, 'cornered', 'settle lands in cornered within the pinned 650ms finalize');
}

function S4C_stopAllTicks(cap, w) {   // don't leave live ticks on a dead env (public window API only)
  for (const e of cap.tick1000()) w.clearInterval(e.id);
}

test('S4-C#C1 entering noodle mode starts counting: exactly one 1000ms interval + synchronous first render', async () => {
  const { w } = setup();
  const cap = S4C_captureIntervals(w);
  try {
    await S4C_enterEscCornered(w);   // real Esc path; settle window <900ms so no real tick precedes the asserts
    assertEq(cap.tick1000().length, 1, 'exactly one setInterval registered at ms===1000 on entry (none missing, none stacked)');
    const time = w.document.getElementById('ns-time');
    assert(time, '#ns-time exists in the DOM');
    assertEq(time.textContent, '0:00', 'start renders 0:00 synchronously (before any tick can fire)');
  } finally {
    S4C_stopAllTicks(cap, w);
  }
});

test('S4-C#C2 format ladder driven by the virtual clock through REAL ticks: m:ss → 59:59 → h:mm:ss', async () => {
  const T0 = 1000000;
  const { w } = setup();
  const cap = S4C_captureIntervals(w);
  const vc = S4C_virtualClock(w, T0);   // entry will stamp startedAt from virtual T0 (Date.now() at startNoodleClock)
  try {
    w.localStorage.setItem('pw-esc-action', 'noodle');   // tasks_3#5 S0.4: explicit premise — legacy default was choice=3 (noodle)
    esc(w);                            // real Esc entry path
    await sleep(560);                  // past the grace → flying; the 1000ms interval has been live since ~T0
    assertEq(w.__internals.noodleState, 'flying', 'real Esc entry path reaches flying');
    const ticks = cap.tick1000();
    assertEq(ticks.length, 1, 'exactly one 1000ms interval is running');
    const fn = ticks[0].fn;            // the REAL captured callback — calling it once IS simulating one timer fire
    vc.setNow(T0 + 65000);     fn();
    assertEq(w.document.getElementById('ns-time').textContent, '1:05', 'T0+65s → "1:05"');
    vc.setNow(T0 + 3599000);   fn();
    assertEq(w.document.getElementById('ns-time').textContent, '59:59', 'just under an hour stays m:ss ("59:59")');
    vc.setNow(T0 + 3600000);   fn();
    assertEq(w.document.getElementById('ns-time').textContent, '1:00:00', 'crossing one hour switches to h:mm:ss ("1:00:00")');
    vc.setNow(T0 + 3723400);   fn();
    assertEq(w.document.getElementById('ns-time').textContent, '1:02:03', 'T0+1h2m3.4s → "1:02:03" (floor seconds)');
  } finally {
    S4C_stopAllTicks(cap, w);
    vc.restore();
  }
});

test('S4-C#C3 exit ALWAYS clears the timer — cornered+Esc and mid-flight Esc; no residual tick afterwards', async () => {
  // Path ①: cornered + esc → clearInterval(id); text frozen across a ≥1.3s real window (≥ one second boundary)
  const { w } = setup();
  const cap = S4C_captureIntervals(w);
  try {
    await S4C_enterEscCornered(w);
    const ticks = cap.tick1000();
    assertEq(ticks.length, 1, 'the running 1000ms interval exists before exit');
    esc(w);   // cornered → returning: exitNoodleMode must stop the clock
    assert(cap.clears.includes(ticks[0].id), 'clearInterval was called with the captured 1000ms id on exit');
    const time = w.document.getElementById('ns-time');
    const frozen = time.textContent;
    await sleep(1300);   // ≥1.3s real window — a residual tick would have crossed a second boundary by now
    assertEq(time.textContent, frozen, 'no residual tick: #ns-time text is frozen after exit');
  } finally {
    S4C_stopAllTicks(cap, w);
  }
  // Path ②: fresh env — mid-flight Esc (the pinned S1-⑤ rhythm: synchronous entry flip, immediate reversal)
  const { w: w2 } = setup();
  const cap2 = S4C_captureIntervals(w2);
  try {
    w2.enterNoodleMode();   // flying synchronously — sidesteps the double-Esc quit window entirely
    esc(w2);                // immediate mid-flight reversal (same rhythm as S1-⑤)
    const t2 = cap2.tick1000();
    assertEq(t2.length, 1, 'mid-flight entry also registered exactly one 1000ms interval');
    assert(cap2.clears.includes(t2[0].id), 'clearInterval was called with the captured id on mid-flight exit too');
  } finally {
    S4C_stopAllTicks(cap2, w2);
  }
});

test('S4-C#C4 re-entry restarts counting from zero and never stacks timers: new id, exactly two intervals total', async () => {
  const T0 = 2000000;
  const { w } = setup();
  w.localStorage.setItem('pw-esc-action', 'noodle');   // tasks_3#5 S0.4: explicit premise — legacy default was choice=3 (noodle)
  const cap = S4C_captureIntervals(w);
  try {
    esc(w);                       // REAL Esc entry #1
    await sleep(800);             // past the grace → flying; clock #1 running since ~500ms in
    assertEq(cap.tick1000().length, 1, 'exactly one 1000ms interval after the first entry');
    const first = cap.tick1000()[0];
    esc(w);                       // exit (flying is a valid source state for exitNoodleMode)
    await sleep(800);             // past the 650ms return finalize → normal
    assertEq(w.__internals.noodleState, 'normal', 'back to normal before re-entry');

    const vc = S4C_virtualClock(w, T0);   // entry #2 will stamp startedAt from virtual T0
    try {
      esc(w);                     // REAL Esc entry #2 (far outside any quit grace window)
      await sleep(800);           // settle: past the grace → flying; clock #2 running since ~T0
      const ticks = cap.tick1000();
      assertEq(ticks.length, 2, 'exactly two 1000ms intervals in total — one per entry, no stacking');
      const second = ticks[1];
      assert(second.id !== first.id, 're-entry created a NEW interval id (the old one was cleared on exit)');
      vc.setNow(T0 + 65000);
      second.fn();                // drive the REAL captured callback of clock #2 once
      assertEq(w.document.getElementById('ns-time').textContent, '1:05', 're-entry counts from zero again (not cumulative with entry #1)');
    } finally {
      vc.restore();
    }
  } finally {
    S4C_stopAllTicks(cap, w);
  }
});

// ---------- tasks_4#6: clicking the corner device ANYWHERE restores (RED → GREEN) ----------
// The D4 mousedown listener sits on #app and must restore from a left click anywhere inside
// the cornered device. When screen content is visible the click target is a child element
// (#reader / .book-content), so the old exact `e.target === els.app` identity check never fired.

test('R-A cornered + mousedown on a #app child (screen content): restores immediately', async () => {
  const { w } = setup();
  await enterCornered(w);
  const reader = w.document.getElementById('reader');
  assert(reader, '#reader exists in the jsdom DOM (a real child of #app)');
  reader.dispatchEvent(new w.MouseEvent('mousedown', { button: 0, bubbles: true }));
  assertEq(w.__internals.noodleState, 'returning', 'clicking screen content inside the corner device exits noodle mode synchronously');
});

test('R-B cornered + mousedown on #app itself still restores (regression lock)', async () => {
  const { w } = setup();
  await enterCornered(w);
  w.document.getElementById('app').dispatchEvent(new w.MouseEvent('mousedown', { button: 0, bubbles: true }));
  assertEq(w.__internals.noodleState, 'returning', 'the legacy exact-target path still restores (old behavior preserved)');
});

test('R-C normal + mousedown on a #app child: no drag starts, no restore triggered', () => {
  const { w } = setup();
  assertEq(w.__internals.noodleState, 'normal', 'starting from normal state');
  const reader = w.document.getElementById('reader');
  assert(reader, '#reader exists in the jsdom DOM (a real child of #app)');
  reader.dispatchEvent(new w.MouseEvent('mousedown', { button: 0, bubbles: true }));
  assert(!w.document.body.classList.contains('dev-dragging'), 'no dev-dragging class — a click on content must not start a full-screen device drag');
  assertEq(w.__internals.noodleState, 'normal', 'state stays normal (the strict e.target === els.app guard in the normal branch holds)');
});
