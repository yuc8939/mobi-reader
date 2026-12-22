// tests/settings.test.js — tasks_3#5 S1 B 段（renderer Esc behavior dispatch）
// "按下 Esc 时" = quit | tray(默认) | noodle, live-read from localStorage key
// 'pw-esc-action' on EVERY press (no caching). This file holds the settings
// batch tests: B 段 = jsdom behavior pins against the REAL renderer.js; A 段
// (static main/preload source pins) is appended in S2/S3.
'use strict';
const { test, assert, assertEq } = require('./harness');
const { createAppEnv } = require('./browser');

function setup() { const dom = createAppEnv(); return { dom, w: dom.window }; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc   = (w, extra) => w.document.dispatchEvent(
  new w.KeyboardEvent('keydown', Object.assign({ key: 'Escape', bubbles: true, cancelable: true }, extra || {})));

test('B1 default choice is tray: single Esc minimizes to tray — never quits, never enters noodle mode', async () => {
  const { dom, w } = setup();
  esc(w);
  assertEq(dom.__calls.minimize.length, 1, 'one minimizeToTray call on the first Esc (default)');
  assertEq(dom.__calls.quit.length, 0, 'no quit on a single default Esc');
  await sleep(600);   // past where a legacy grace window would have entered noodle mode
  assertEq(w.__internals.noodleState, 'normal', 'state stays normal (no residual grace timer)');
  assert(!w.document.documentElement.classList.contains('noodle'), 'no .noodle class after the default Esc');
});

test('B2 choice=quit: single Esc quits immediately — no grace window, no tray call', async () => {
  const { dom, w } = setup();
  w.localStorage.setItem('pw-esc-action', 'quit');
  esc(w);
  assertEq(dom.__calls.quit.length, 1, 'one quit on the first Esc (choice=quit)');
  assertEq(dom.__calls.minimize.length, 0, 'no tray call when choice=quit');
  await sleep(600);   // no grace window exists for choice=quit: nothing may fire late
  assertEq(w.__internals.noodleState, 'normal', 'state stays normal (no easter egg)');
  assert(!w.document.documentElement.classList.contains('noodle'), 'no .noodle class after a quit Esc');
});

test('B3 choice=noodle: legacy grace path preserved verbatim (regression guard)', async () => {
  const { w } = setup();
  w.localStorage.setItem('pw-esc-action', 'noodle');
  esc(w);
  await sleep(560);   // past the pinned 500ms grace window
  assertEq(w.__internals.noodleState, 'flying', 'choice=noodle still enters noodle mode after the grace window');
});

test('B4 choice is live-read per press with no residual state: tray→quit mid-session switches immediately', async () => {
  const { dom, w } = setup();
  esc(w);                                   // default (tray)
  assertEq(dom.__calls.minimize.length, 1, 'first Esc minimizes to tray (default)');
  await sleep(600);                        // settle: nothing pending from the first press
  assertEq(w.__internals.noodleState, 'normal', 'still normal before the switch');
  w.localStorage.setItem('pw-esc-action', 'quit');   // radio change applies on the next press — no caching
  esc(w);                                   // second Esc under choice=quit
  assertEq(dom.__calls.quit.length, 1, 'second Esc quits immediately after the live re-read');
  assertEq(w.__internals.noodleState, 'normal', 'state stays normal (no noodle residue from either press)');
});

// ---------- S2: settings panel UI + wiring — A 段 static pins + B 段 jsdom behavior ----------
const fs = require('fs');
const path = require('path');
function readSrc(name) { return fs.readFileSync(path.join(__dirname, '..', name), 'utf8'); }

test('A3 settings panel structure pin (index.html): hidden by default, three esc-action radios in order, exact labels, no checked attr, gear button inside #topbar', () => {
  const html = readSrc('index.html');
  // #settings-panel exists and starts hidden
  const mPanel = /<div id="settings-panel"([^>]*)>/.exec(html);
  assert(mPanel, '#settings-panel must exist in index.html');
  assert(/class="[^"]*\bhidden\b"/.test(mPanel[1]), '#settings-panel must start with the hidden class (got: ' + mPanel[1].trim() + ')');
  // exactly three radios wrapped in set-row labels; order, values and label texts pinned verbatim.
  // Row shape (one setting per row): <span data-i18n="…">text</span> FIRST, radio AFTER —
  // the two sit side by side on one horizontal line (.set-row flex + align-items:center).
  const rows = [...html.matchAll(/<label class="set-row"><span data-i18n="([^"]+)">([^<]*)<\/span><input type="radio" name="esc-action"([^>]*)><\/label>/g)];
  assertEq(rows.length, 3, 'exactly three <input type="radio" name="esc-action"> wrapped in set-row labels');
  const vals = [];
  const texts = [];
  for (const r of rows) {
    texts.push([r[1], r[2]]);   // i18n key + visible text, verbatim
    const mV = /value="([^"]*)"/.exec(r[3]);
    assert(mV, 'each esc-action radio needs a value attribute: <input' + r[3] + '>');
    vals.push(mV[1]);
    assert(!/\bchecked\b/.test(r[3]), 'no radio may carry a checked attribute (renderer syncEscRadios decides): <input' + r[3] + '>');
  }
  assertEq(vals.join(','), 'quit,tray,noodle', 'radio value order must be exactly quit/tray/noodle (got: ' + vals.join(',') + ')');
  // each span's key must exist in both locale packs, with the original Chinese wording
  const zh = (require('../locales/zh-CN.js'), globalThis.I18N_PACKS['zh-CN']);
  require('../locales/en-US.js');
  const en = globalThis.I18N_PACKS['en-US'];
  assertEq(texts.map((t) => t[0]).join(','), 'settings.escQuit,settings.escTray,settings.escNoodle',
    'label i18n keys must be settings.escQuit/escTray/escNoodle (got: ' + texts.map((t) => t[0]).join(',') + ')');
  assertEq(texts.map((t) => t[1]).join('|'), '退出程序|最小化到托盘|盖泡面', 'label texts must match verbatim (got: ' + texts.map((t) => t[1]).join('|') + ')');
  for (const [k, v] of texts) {
    assertEq(zh[k], v, 'zh-CN pack value for ' + k + ' matches the markup text');
    assert(typeof en[k] === 'string' && en[k].length > 0, 'en-US pack has a non-empty value for ' + k);
  }
  // #btn-settings exists, carries icon-btn, and lives inside #topbar (before </header>)
  const mBtn = /<button id="btn-settings"([^>]*)>/.exec(html);
  assert(mBtn, '#btn-settings button must exist in index.html');
  assert(/class="[^"]*\bicon-btn\b"/.test(mBtn[1]), '#btn-settings must carry the icon-btn class (got: ' + mBtn[1].trim() + ')');
  const topbarOpen = html.indexOf('<header id="topbar">');
  assert(topbarOpen >= 0, '#topbar must open in index.html');
  const headerClose = html.indexOf('</header>', topbarOpen);   // the FIRST </header> is #lib-header's (earlier)
  assert(headerClose > topbarOpen, '#topbar must close after it opens in index.html');
  const btnAt = html.indexOf('id="btn-settings"');
  assert(btnAt > topbarOpen && btnAt < headerClose, '#btn-settings must sit inside #topbar (before </header>)');
});

test('A3b shelf toolbar gear: #btn-settings-lib lives in .lib-actions and opens the SAME settings panel', () => {
  const html = readSrc('index.html');
  // static pin: the gear sits inside the shelf's .lib-actions row, standard icon-btn chrome
  const mBtn = /<button id="btn-settings-lib"([^>]*)>/.exec(html);
  assert(mBtn, '#btn-settings-lib button must exist in index.html (shelf language switch)');
  assert(/class="[^"]*\bicon-btn\b"/.test(mBtn[1]), '#btn-settings-lib must carry the icon-btn class (got: ' + mBtn[1].trim() + ')');
  assert(/data-i18n-title="settings\.title"/.test(mBtn[0]), '#btn-settings-lib must localize its tooltip via data-i18n-title="settings.title"');
  const libOpen = html.indexOf('<div class="lib-actions">');
  assert(libOpen >= 0, '.lib-actions must exist in index.html');
  const btnAt = html.indexOf('id="btn-settings-lib"');
  const libClose = html.indexOf('</div>', libOpen);
  assert(btnAt > libOpen && btnAt < libClose, '#btn-settings-lib must sit inside .lib-actions (before its </div>)');
  // behavior pin: clicking the shelf gear opens #settings-panel (real renderer path)
  const { w } = setup();
  const panel = w.document.getElementById('settings-panel');
  assert(panel, '#settings-panel must exist in the loaded DOM');
  w.document.getElementById('btn-settings-lib').click();
  assert(!panel.classList.contains('hidden'), 'clicking #btn-settings-lib opens the settings panel');
});

test('A4 settings panel CSS pin (style.css): base rule top == calc(var(--bezel) + var(--topbar-h)), z-index exactly 49', () => {
  const css = readSrc('style.css');
  // first `#settings-panel {` rule whose body declares position: — the base rule
  // (same pattern as tests/panel-align.test.js cssRuleBody; the font-family group
  // lists "#settings-panel," with a comma, so it cannot match).
  let i = -1, body = null;
  for (;;) {
    i = css.indexOf('#settings-panel {', i + 1);
    if (i < 0) throw new Error('CSS rule not found: #settings-panel');
    const open = css.indexOf('{', i);
    const cand = css.slice(open + 1, css.indexOf('}', open));
    if (/position:/.test(cand)) { body = cand; break; }
  }
  assert(/top:\s*calc\(var\(--bezel\) \+ var\(--topbar-h\)\)/.test(body),
    '#settings-panel base top must be exactly calc(var(--bezel) + var(--topbar-h)) (got: ' + ((body.match(/top:\s*[^;]+/) || ['none'])[0]) + ')');
  assert(/z-index:\s*49\b/.test(body), '#settings-panel base z-index must be exactly 49 (got: ' + ((body.match(/z-index:\s*[^;]+/) || ['none'])[0]) + ')');
});

test('B5 settings panel wins on Esc: closes first, no tray/quit side effects', async () => {
  const { dom, w } = setup();
  const btn = w.document.getElementById('btn-settings');
  const panel = w.document.getElementById('settings-panel');
  assert(btn && panel, '#btn-settings and #settings-panel must exist in the loaded DOM');
  btn.click();   // open
  assert(!panel.classList.contains('hidden'), 'clicking #btn-settings opens the settings panel');
  esc(w);        // Esc while the panel is open
  assert(panel.classList.contains('hidden'), 'Esc closes the open settings panel (a panel always wins)');
  assertEq(dom.__calls.minimize.length, 0, 'no minimizeToTray call when Esc closed the panel');
  assertEq(dom.__calls.quit.length, 0, 'no quit call when Esc closed the panel');
});

test('B6 radio choice persists to localStorage and echoes back on reopen', async () => {
  const { dom, w } = setup();
  const btn = w.document.getElementById('btn-settings');
  assert(btn && w.document.getElementById('settings-panel'), '#btn-settings and #settings-panel must exist in the loaded DOM');
  btn.click();   // open
  const radios = () => [...w.document.querySelectorAll('#settings-panel input[name="esc-action"]')];
  const noodle = (radios().find((r) => r.value === 'noodle'));
  assert(noodle, 'the value=noodle radio must exist inside #settings-panel');
  noodle.checked = true;
  noodle.dispatchEvent(new w.Event('change'));
  assertEq(w.localStorage.getItem('pw-esc-action'), 'noodle', "changing to noodle persists pw-esc-action='noodle'");
  btn.click();   // close
  assert(w.document.getElementById('settings-panel').classList.contains('hidden'), '#btn-settings toggles the panel closed');
  btn.click();   // reopen
  const again = (radios().find((r) => r.value === 'noodle'));
  assert(again.checked === true, 'the stored choice echoes back: noodle radio is checked after reopening');
});

test('B7 three-way mutex + outside click closes the settings panel', async () => {
  const { dom, w } = setup();
  const btnSize = w.document.getElementById('btn-size');
  const btnSettings = w.document.getElementById('btn-settings');
  assert(btnSize && btnSettings, '#btn-size and #btn-settings must both exist in the loaded DOM');
  btnSize.click();     // open the size panel first
  btnSettings.click(); // switch to settings: three-way mutex
  const sizePanel = w.document.getElementById('size-panel');
  const panel = w.document.getElementById('settings-panel');
  assert(sizePanel.classList.contains('hidden'), 'opening settings must close the size panel (mutex)');
  assert(!panel.classList.contains('hidden'), 'the settings panel is visible after the switch');
  w.document.body.click();   // a click outside every panel and toggle button
  assert(panel.classList.contains('hidden'), 'an outside click closes the settings panel');
});

// ---------- S3: tray + minimize IPC (A 段 static pins for preload/main) ----------

test('A1 preload pin: minimizeToTray sends exactly window:minimize', () => {
  const pre = readSrc('preload.js');
  assert(pre.includes('minimizeToTray'), 'preload.js must expose minimizeToTray');
  assert(/minimizeToTray:\s*\(\)\s*=>\s*ipcRenderer\.send\(['"]window:minimize['"]\)/.test(pre),
    "preload minimizeToTray must bind exactly ipcRenderer.send('window:minimize')");
});

test('A2 main pin: Tray owned by main, lazy on window:minimize; Alt+F4 close untouched', () => {
  const src = readSrc('main.js');
  assert(src.includes("ipcMain.on('window:minimize'"), "main.js must handle ipcMain.on('window:minimize')");
  assert(src.includes('new Tray('), 'main.js must construct new Tray(...)');
  assert(src.includes('nativeImage.createFromDataURL('), 'tray icon must come from nativeImage.createFromDataURL(');
  assert(/data:image\/png;base64/.test(src), 'tray icon must be an inline data:image/png;base64 constant (no asset file)');
  // i18n: tray labels ride on t(); pin the calls AND that the zh-CN pack still
  // carries the original 「显示」/「退出程序」 wording.
  assert(/label:\s*t\(\s*'main\.tray\.show'\s*\)/.test(src), "menu template must contain the label t('main.tray.show')");
  assert(/label:\s*t\(\s*'menu\.quit'\s*\),\s*click:\s*\(\)\s*=>\s*app\.quit\(\)/.test(src), "menu item 「退出程序」 must click → app.quit()");
  require('../locales/zh-CN.js');   // UMD: populates globalThis.I18N_PACKS in Node
  assertEq(globalThis.I18N_PACKS['zh-CN']['main.tray.show'], '显示', "the zh-CN pack's main.tray.show reads 显示");
  assertEq(globalThis.I18N_PACKS['zh-CN']['menu.quit'], '退出程序', "the zh-CN pack's menu.quit reads 退出程序");
  const clickAt = src.indexOf("tray.on('click'");
  assert(clickAt >= 0, "main.js must bind tray.on('click')");
  const handler = src.slice(clickAt, clickAt + 200);
  assert(handler.includes('show()'), 'tray left-click handler must call show()');
  assert(handler.includes('focus()'), 'tray left-click handler must call focus()');
  assert(!src.includes("win.on('close'"), "Alt+F4 semantics untouched: main.js must NOT intercept win.on('close')");
});

// ---------- tasks_4#3: settings head title + one-row layout + ink-colored radios ----------

test('A5 settings panel HTML pin: head reads 选择ESC键的功能; the old bare 设置 title is gone from the panel', () => {
  const html = readSrc('index.html');
  const start = html.indexOf('<div id="settings-panel"');
  assert(start >= 0, '#settings-panel must exist in index.html');
  const end = html.indexOf('<!-- TOC drawer -->', start);
  assert(end > start, 'the <!-- TOC drawer --> marker must follow the #settings-panel block');
  const block = html.slice(start, end);
  // i18n: the head text rides on data-i18n="settings.escTitle"; pin the markup
  // shape AND that the zh-CN pack still carries 「选择ESC键的功能」.
  assert(/<div class="lp-head"><span data-i18n="settings\.escTitle">选择ESC键的功能<\/span><\/div>/.test(block),
    '#settings-panel head must read <div class="lp-head"><span data-i18n="settings.escTitle">选择ESC键的功能</span></div>');
  require('../locales/zh-CN.js');   // UMD: populates globalThis.I18N_PACKS in Node
  assertEq(globalThis.I18N_PACKS['zh-CN']['settings.escTitle'], '选择ESC键的功能', "the zh-CN pack's settings.escTitle reads 选择ESC键的功能");
  assert(!/<span>设置<\/span>/.test(block), 'the old bare 设置 title span must be gone from the panel');
});

test('A6 settings panel CSS pin: two-column grid aligns every group\'s first option + radio accent-color follows body ink', () => {
  const css = readSrc('style.css');
  // first `#settings-panel {` rule whose body declares position: — the base rule (same scan as A4)
  let i = -1, body = null;
  for (;;) {
    i = css.indexOf('#settings-panel {', i + 1);
    if (i < 0) throw new Error('CSS rule not found: #settings-panel');
    const open = css.indexOf('{', i);
    const cand = css.slice(open + 1, css.indexOf('}', open));
    if (/position:/.test(cand)) { body = cand; break; }
  }
  // two-column grid: titles in column 1 (auto-sized to the widest title → first options
  // of every group start at the same left edge), option strips in column 2
  assert(/display:\s*grid/.test(body), '#settings-panel base rule must declare display:grid');
  assert(/grid-template-columns:\s*auto\s+1fr/.test(body),
    '#settings-panel base rule must declare grid-template-columns:auto 1fr (title column auto-sizes so options align)');
  // .set-item dissolves into the panel grid; its radios ride in a horizontal .set-opts strip
  const mItem = /\.set-item\s*\{([^}]*)\}/.exec(css);
  assert(mItem, '.set-item rule must exist in style.css');
  assert(/display:\s*contents/.test(mItem[1]), '.set-item must declare display:contents (title + options become grid cells)');
  const mOpts = /\.set-opts\s*\{([^}]*)\}/.exec(css);
  assert(mOpts, '.set-opts rule must exist in style.css (one group\'s radios on one line)');
  assert(/display:\s*flex/.test(mOpts[1]), '.set-opts must declare display:flex');
  assert(/align-items:\s*center/.test(mOpts[1]), '.set-opts must declare align-items:center');
  // inside a .set-row the label text and its radio share one horizontal line, vertically centered
  const mRow = /\.set-row\s*\{([^}]*)\}/.exec(css);
  assert(mRow, '.set-row rule must exist in style.css');
  assert(/display:\s*flex/.test(mRow[1]), '.set-row must declare display:flex (text + radio on one line)');
  assert(/align-items:\s*center/.test(mRow[1]), '.set-row must declare align-items:center (horizontal alignment of text and radio)');
  // shelf clearance mirrors #light-panel: empty shelf ~50px, populated shelf ~98px
  assert(/#app\.in-library\s+#settings-panel\s*\{\s*top:\s*calc\(var\(--bezel\)\s*\+\s*50px\);\s*\}/.test(css),
    'style.css must give #settings-panel the in-library top override (clears #lib-header)');
  assert(/#app\.in-library\.lib-populated\s+#settings-panel\s*\{\s*top:\s*calc\(var\(--bezel\)\s*\+\s*98px\);\s*\}/.test(css),
    'style.css must give #settings-panel the lib-populated top override (clears the search row)');
  assert(/#settings-panel input\[type="radio"\]\s*\{\s*accent-color:\s*var\(--ink\)\s*\}/.test(css),
    'style.css must contain #settings-panel input[type="radio"] { accent-color: var(--ink); }');
});
