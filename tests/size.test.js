// tests/size.test.js — the font-size control is 14 DISCRETE STEPS (L1..L14):
//   L1 = 50%, L5 = 100%, L14 = 200% of the 17.9px base; intermediate steps are
//   linear within each segment (L1-L5: +12.5%/step, L5-L14: +100/9%/step).
// The STEP NUMBER (not px) is the persisted state (pw-size); legacy px values
// (pre-steps format, or a UI probe passing px) migrate to the NEAREST step.
'use strict';
const fs = require('fs');
const path = require('path');
const { test, assert, assertEq } = require('./harness');
const { createAppEnv } = require('./browser');

function setup() {
  const dom = createAppEnv();
  return { dom, w: dom.window };
}
const base = (w) => w.document.documentElement.style.getPropertyValue('--content-base');
const slider = (w) => w.document.getElementById('size-slider').value;
const label = (w) => w.document.getElementById('size-pct').textContent;

test('renderer.js declares the state its event handlers assign (app runs strict)', () => {
  // The app runs renderer.js as a strict <script>: assigning to an UNDECLARED
  // variable throws ReferenceError (this is exactly how a lost `let sizeDrag`
  // declaration broke the size control in the real app). jsdom's window.eval
  // provably runs SLOPPY (an explicit "use strict" IIFE still creates globals),
  // so behavioral tests cannot catch it — pin the declarations at source level.
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8');
  for (const name of ['sizeDrag', 'settleTimer']) {
    assert(new RegExp('(let|const|var)\\s+' + name + '\\s*=').test(src),
      name + ' must be declared at top level of renderer.js');
  }
});

test('size steps: 14 ascending levels, L1=50%, L5=100%, L14=200%', () => {
  const { w } = setup();
  assertEq(w.sizePctForLevel(1), 50, 'L1 = 50%');
  assertEq(w.sizePctForLevel(5), 100, 'L5 = 100%');
  assertEq(w.sizePctForLevel(14), 200, 'L14 = 200%');
  const pcts = [];
  for (let n = 1; n <= 14; n++) pcts.push(w.sizePctForLevel(n));
  assertEq(pcts.length, 14, 'exactly 14 steps');
  for (let n = 1; n < 14; n++)
    assert(pcts[n] > pcts[n - 1],
      'L' + n + ' (' + pcts[n - 1] + '%) < L' + (n + 1) + ' (' + pcts[n] + '%)');
  assertEq(w.sizePctForLevel(0), 50, 'below range clamps to L1');
  assertEq(w.sizePctForLevel(99), 200, 'above range clamps to L14');
});

test('legacy px values migrate to the nearest step', () => {
  const { w } = setup();
  w.localStorage.setItem('pw-size', '17.9');   // 100%
  assertEq(w.sizeLevel(), 5, '17.9px -> L5 (100%)');
  w.localStorage.setItem('pw-size', '20');     // 111.7%
  assertEq(w.sizeLevel(), 6, '20px -> L6 (111.1%)');
  w.localStorage.setItem('pw-size', '32');     // 178.8%
  assertEq(w.sizeLevel(), 12, '32px -> L12 (177.8%)');
  w.localStorage.setItem('pw-size', '16');     // 89.4%
  assertEq(w.sizeLevel(), 4, '16px -> L4 (87.5%)');
});

test('applySize: step -> --content-base px; slider and label follow', () => {
  const { w } = setup();
  w.applySize(14);
  assertEq(base(w), '35.8px', 'L14 = 200% of 17.9px = 35.8px');
  assertEq(slider(w), '14', 'slider sits on L14');
  assertEq(label(w), '14', 'label shows the step number only (no percent)');
  w.applySize(1);
  assertEq(base(w), '8.95px', 'L1 = 50% of 17.9px = 8.95px');
  assertEq(slider(w), '1', 'slider sits on L1');
  w.applySize(5);
  assertEq(base(w), '17.9px', 'L5 = 100% = 17.9px');
});

test('dragging the slider applies the step, persists it, and releases cleanly', () => {
  // Regression: the input/change handlers reference sizeDrag — an undeclared
  // variable throws ReferenceError in the app (strict <script>) and kills
  // every size change. jsdom's window.eval runs SLOPPY (probed: it swallows
  // even an explicit "use strict" IIFE), so the declaration itself is pinned
  // by a source guard below.
  const { w } = setup();
  const el = w.document.getElementById('size-slider');
  el.value = '7';
  el.dispatchEvent(new w.Event('input', { bubbles: true }));
  assertEq(label(w), '7', 'label follows the dragged step (L7)');
  assertEq(w.localStorage.getItem('pw-size'), '7', 'the step (not px) is persisted');
  el.dispatchEvent(new w.Event('change', { bubbles: true }));   // release: no book -> must not throw
});

// ---------- the panel sits ON the e-paper, not on the device frame ----------
// The test env strips <link> (synthetic layout model), so these pin the CSS at
// source level — same pattern as the renderer.js declaration guard above.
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

test('size panel spans the SCREEN width (bezel-inset), not the device frame', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const body = cssRuleBody(css, '#size-panel');
  assert(/left:\s*var\(--bezel\)/.test(body),
    '#size-panel must stop at the screen edge: left: var(--bezel)');
  assert(/right:\s*var\(--bezel\)/.test(body),
    '#size-panel must stop at the screen edge: right: var(--bezel)');
});

test('size panel looks like the e-paper: themed background, tinted by the front light', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const body = cssRuleBody(css, '#size-panel');
  assert(/background(-color)?:\s*var\(--paper\)/.test(body),
    '#size-panel must use var(--paper) (theme-aware), not a chrome gradient');
  // The panel must sit BELOW every screen wash so the washes reach it exactly
  // as they reach the body text:
  //   #app::after  — the paper theme's e-ink vignette (top-of-screen wash)
  //   #light-veil  — the front-light veil (backlight dim/brighten tint)
  // Both are pointer-events:none, so they never block the slider or buttons.
  const zOf = (sel) => {
    const m = cssRuleBody(css, sel).match(/z-index:\s*(\d+)/);
    assert(m, sel + ' must declare a z-index');
    return parseInt(m[1], 10);
  };
  const zPanel = zOf('#size-panel');
  const zVignette = zOf('#app::after');
  const zVeil = zOf('#light-veil');
  assert(zPanel < zVignette,
    '#size-panel z-index (' + zPanel + ') must be below the vignette (' + zVignette + ')');
  assert(zPanel < zVeil,
    '#size-panel z-index (' + zPanel + ') must be below #light-veil (' + zVeil + ')');
  assert(zPanel > 0, '#size-panel must stay above the page content');
});

test('size panel: NO shadow of its own — the e-paper\'s frame falls ON it', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const body = cssRuleBody(css, '#size-panel');
  // The panel is "shown ON the e-paper": the e-paper's inset frame is painted
  // as an overlay ABOVE all screen content (body text, toolbars, panel), so
  // the panel receives the SAME inset shadow as the paper itself. It must NOT
  // redraw any frame shadow of its own — that is what made its edges read as
  // a separate floating card (the user's complaint).
  const m = body.match(/box-shadow:\s*([^;]+);/);
  assert(!m || /none/.test(m[1]),
    '#size-panel must not carry its own inset frame shadow (got: ' + (m ? m[1] : 'none') + ')');
});

test('light panel matches the size panel: full-width e-paper strip, no own shadow, below the veil', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const body = cssRuleBody(css, '#light-panel');
  assert(/left:\s*var\(--bezel\)/.test(body),
    '#light-panel must span the screen: left: var(--bezel)');
  assert(/right:\s*var\(--bezel\)/.test(body),
    '#light-panel must span the screen: right: var(--bezel)');
  assert(/background(-color)?:\s*var\(--paper\)/.test(body),
    '#light-panel must use var(--paper) (theme-aware), not a chrome gradient');
  const ms = body.match(/box-shadow:\s*([^;]+);/);
  assert(!ms || /none/.test(ms[1]),
    '#light-panel must not carry its own shadow (got: ' + (ms ? ms[1] : 'none') + ')');
  // Same layering as the size panel: below every screen wash (the front-light
  // veil tints it exactly as it tints the body text).
  const zPanel = parseInt(body.match(/z-index:\s*(\d+)/)[1], 10);
  const zVeil = parseInt(cssRuleBody(css, '#light-veil').match(/z-index:\s*(\d+)/)[1], 10);
  assert(zPanel < zVeil,
    '#light-panel z-index (' + zPanel + ') must be below #light-veil (' + zVeil + ')');
});

test('the e-paper inset frame is ONE overlay above all screen content (panel included)', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  // #app::before is the "glass edge": the screen's inset frame (top wash,
  // left/right washes, 1px ring, bottom light line) painted as a single
  // transparent layer on TOP of everything inside the screen box — so every
  // part of the e-paper, including the size panel, receives the SAME shadow.
  const body = cssRuleBody(css, '#app::before', /box-shadow/);
  assert(/position:\s*absolute/.test(body), 'overlay must be positioned');
  assert(/inset:\s*var\(--bezel\)/.test(body), 'must cover exactly the screen box');
  assert(/border-radius:\s*6px/.test(body), 'must follow the screen corners');
  assert(/pointer-events:\s*none/.test(body), 'must never block clicks');
  const bg = body.match(/background(-image)?\s*:\s*([^;]+);/);
  assert(!bg || /none|transparent/.test(bg[2]),
    'overlay must not paint its own fill (only its shadow is visible)');
  const z = parseInt((body.match(/z-index:\s*(\d+)/) || [])[1], 10);
  assert(isFinite(z), 'overlay needs a z-index');
  const zPanel = parseInt(cssRuleBody(css, '#size-panel').match(/z-index:\s*(\d+)/)[1], 10);
  assert(z > zPanel, 'the frame must paint ABOVE the size panel (' + z + ' > ' + zPanel + ')');
  const zVeil = parseInt(cssRuleBody(css, '#light-veil').match(/z-index:\s*(\d+)/)[1], 10);
  assert(z < zVeil, 'the backlight veil stays above the frame (' + z + ' < ' + zVeil + ')');
  // Exactly the 5 frame layers — nothing else.
  const shadow = body.match(/box-shadow:\s*([^;]+);/)[1];
  const washTop = /inset\s+0 3px 12px\s+rgba\(0,\s*0,\s*0,\s*\.40\)/;
  const washL = /inset\s+3px 0 12px\s+rgba\(0,\s*0,\s*0,\s*\.40\)/;
  const washR = /inset\s+-3px 0 12px\s+rgba\(0,\s*0,\s*0,\s*\.40\)/;
  const ring = /inset\s+0 0 0 1px\s+rgba\(0,\s*0,\s*0,\s*\.28\)/;
  const lineB = /inset\s+0 -1px 0\s+rgba\(255,\s*255,\s*255,\s*\.07\)/;
  for (const [re, name] of [[washTop, 'top wash'], [washL, 'left wash'],
                            [washR, 'right wash'], [ring, '1px ring'], [lineB, 'bottom light line']]) {
    assert(re.test(shadow), 'overlay must carry the ' + name);
  }
  const rest = shadow.replace(washTop, '').replace(washL, '').replace(washR, '')
    .replace(ring, '').replace(lineB, '');
  assert(!rest.replace(/[,\s]/g, ''), 'no extra shadow layers (got: ' + shadow.trim() + ')');
});

test('the screen itself carries no frame shadow (the overlay owns it)', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  // If #library/#reader painted the frame BELOW its content (the old
  // box-shadow), the panel — a sibling painted above the screen — would cover
  // it and receive a DIFFERENT treatment than the paper. The frame lives in
  // the #app::before overlay instead, so the screen must not keep its copy.
  let i = -1, count = 0, anyShadow = false;
  for (;;) {
    i = css.indexOf('#library, #reader {', i + 1);
    if (i < 0) break;
    const open = css.indexOf('{', i);
    const body = css.slice(open + 1, css.indexOf('}', open));
    count++;
    if (/\bbox-shadow\s*:/.test(body)) anyShadow = true;
  }
  assert(count >= 1, '#library/#reader rule exists');
  assert(!anyShadow,
    '#library/#reader must not paint its own frame shadow (the #app::before overlay owns it)');
});

test('footnote numbers use the BODY font (.fn-marker sets no font-family of its own)', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  // The base .fn-marker rule must NOT declare font-family: the numbers inherit
  // --font-body, so they read as part of the text in whatever reading font
  // (宋/楷/黑) is active — a hardcoded serif used to clash with the body face.
  const body = cssRuleBody(css, '.fn-marker', /font-size:/);
  assert(!/font-family\s*:/.test(body),
    '.fn-marker must not set its own font-family (it must inherit the body font)');
});

test('paged-mode footnote marker: lift matches scroll mode, badge keeps line-height:1', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  // Every paged-mode rule block whose selector names .fn-marker (alignment rule,
  // lift rule, display rule).
  const blocks = css.match(/#page\.paged[^{}]*\.fn-marker[^{}]*\{[^}]*\}/g) || [];
  const all = blocks.join(' ');
  // Lift = .6em of the badge's OWN font = .36em of the text (em is the
  // element's own font-size, NOT the parent's) — exactly the lift scroll
  // mode gives via vertical-align:.6em, so paged and scroll read identically.
  assert(/top:\s*-0\.6em\b/.test(all),
    'paged badge lift must be top:-0.6em (matches scroll mode)');
  assert(!/top:\s*-1em\b/.test(all), 'the higher -1em lift must be gone');
  // line-height:1 keeps the badge box wrapping the digits (frame reads as a
  // proper badge) and its below-baseline extent stays INSIDE the parent
  // strut => the line box stays exactly --body-lh. (line-height:0 was
  // lattice-safe too, but it shrank the frame to a sliver crossing the
  // digits mid-glyph — the reported bug.)
  assert(/line-height:\s*1(?![.\d])/.test(all), 'paged badge must keep line-height:1');
  assert(!/\.fn-marker[^{]*\{[^}]*line-height:\s*0/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')),
    'paged badge must not be forced to line-height:0');
  // Baseline-anchored: the lift is defined relative to the text baseline.
  assert(/vertical-align:\s*baseline/.test(all),
    'paged badge must stay vertical-align:baseline');
  assert(!/vertical-align:\s*top/.test(all),
    'paged badge must not be vertical-align:top (digits would float above the line)');
});

test('paged-mode <font> (colored/sized book text) sits on the TRUE line baseline, not lifted', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  // Books wrap colored text in <font color="..."> (the blue paragraphs of a
  // certain chapter of an old test book). The lattice rule `#page.paged .book-content * { vertical-align:
  // top }` pins a line-height:0 font box (height 0, baseline (a+d)/2 = 0.72em
  // below its top) to the line-box top — for body-size text the text baseline
  // lands ~11px ABOVE the true line baseline: the whole paragraph renders
  // lifted and the .fn-marker (anchored on the true baseline) reads as
  // bottom-aligned against it. Baseline-aligning the font box puts its text
  // baseline exactly ON the line baseline (identical to plain text).
  const body = cssRuleBody(css, '#page.paged .book-content font', /vertical-align:/);
  assert(/vertical-align:\s*baseline/.test(body),
    'paged <font> must be vertical-align:baseline (text on the true line baseline)');
  assert(!/vertical-align:\s*top/.test(body),
    'paged <font> must not be vertical-align:top (text lifts ~11px off the baseline)');
  // Lattice safety: <font> stays in the line-height:0 group, so its box has
  // height 0 — extent (a+d)/2 above the baseline and 0 below, INSIDE the
  // strut's extent in both directions => the line box stays exactly --body-lh
  // for ANY font size (the book uses font size 1..7).
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert(/#[^{]*\bfont\b[^{}]*\{[^}]*line-height:\s*0(?![.\d])[^}]*\}/.test(stripped),
    'paged <font> must keep line-height:0 (height-0 box = lattice-neutral)');
});

test('− / + buttons: no visible frame, glyph centered on the slider line', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const body = cssRuleBody(css, '.size-step', /font-size:/);
  assert(/border:\s*none/.test(body),
    '.size-step must have no resting border (the button frame is gone)');
  // font-metric centering (line-height tricks) is what left the −/+ off-center;
  // flex centering puts the glyph's box dead-center, on the slider's midline.
  assert(/display:\s*flex/.test(body), '.size-step must flex-center the glyph');
  assert(/align-items:\s*center/.test(body), 'vertical centering');
  assert(/justify-content:\s*center/.test(body), 'horizontal centering');
  const hov = cssRuleBody(css, '.size-step:hover', /background:/);
  assert(!/border\s*:/i.test(hov), 'hover state must not add a frame back');
});

test('weight bar matches the size bar: ONE rule, full-width flex fill, black accent', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  // Both sliders MUST be styled by the same rule so their style + width can't
  // drift apart (the weight bar used to have no rule at all -> a narrow,
  // olive default range input that didn't match the size bar).
  const rule = css.match(/[^{}]*#weight-slider[^{}]*\{[\s\S]*?\}/);
  assert(rule, 'a CSS rule styles #weight-slider');
  assert(/#size-slider/.test(rule[0]),
    '#weight-slider and #size-slider share one rule (style + width stay in sync)');
  const body = rule[0].slice(rule[0].indexOf('{') + 1);
  assert(/flex:\s*1/.test(body), 'the bar flex-grows to fill the row (spans the full width)');
  assert(/width:\s*auto/.test(body), 'width:auto (no intrinsic width)');
  const acc = body.match(/accent-color:\s*([^;]+)/);
  assert(acc, 'accent-color is declared');
  assert(/var\(--ink\)|#000\b|black/i.test(acc[1]),
    'the bar uses black (ink) — not the muted olive accent');
});

test('light slider joins the shared rule: full-width flex fill, black accent', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const rule = css.match(/[^{}]*#light-slider[^{}]*\{[\s\S]*?\}/);
  assert(rule, 'a CSS rule styles #light-slider');
  assert(/#size-slider/.test(rule[0]), '#light-slider shares its rule with #size-slider');
  assert(/#weight-slider/.test(rule[0]), '#light-slider shares its rule with #weight-slider');
  const body = rule[0].slice(rule[0].indexOf('{') + 1);
  assert(/flex:\s*1/.test(body), 'the bar flex-grows to fill the row (spans the full width)');
  assert(/width:\s*auto/.test(body), 'width:auto (no intrinsic width)');
  const acc = body.match(/accent-color:\s*([^;]+)/);
  assert(acc, 'accent-color is declared');
  assert(/var\(--ink\)/.test(acc[1]) || /#000\b|black/i.test(acc[1]),
    'the bar uses black (ink) — not the muted olive accent');
});

test('top bar sits BELOW the e-paper inset-frame layer (the recessed-screen shadow still falls on it)', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const tb = css.match(/#topbar\s*\{[\s\S]*?\}/);
  assert(tb, '#topbar rule exists');
  const z = tb[0].match(/z-index:\s*(\d+)/);
  assert(z, '#topbar declares a z-index');
  const frame = css.match(/#app::before\s*\{[\s\S]*?\}/);
  assert(frame, 'the #app::before inset-frame layer exists');
  const fz = frame[0].match(/z-index:\s*(\d+)/);
  assert(fz, '#app::before declares a z-index');
  assert(Number(z[1]) < Number(fz[1]),
    '#topbar z ' + z[1] + ' must be below the inset-frame layer z ' + fz[1] +
    ' so the frame shadow paints ON TOP of the top bar (top bar stays under the e-paper frame)');
});

test('size-step buttons: − / + move one level, persist the step', () => {
  const { w } = setup();
  const plus = w.document.getElementById('size-plus');
  const minus = w.document.getElementById('size-minus');
  assert(plus, 'size-plus button exists in the size panel');
  assert(minus, 'size-minus button exists in the size panel');
  plus.click();
  assertEq(label(w), '6', '+ at L5 -> L6');
  assertEq(slider(w), '6', 'slider follows');
  assertEq(w.localStorage.getItem('pw-size'), '6', 'step (not px) persisted');
  minus.click(); minus.click();
  assertEq(label(w), '4', '− twice -> L4');
  assertEq(w.localStorage.getItem('pw-size'), '4', 'step (not px) persisted');
});

test('size-step buttons clamp at the boundaries (no legacy-px wrap)', () => {
  const { w } = setup();
  w.applySize(1);
  w.document.getElementById('size-minus').click();
  assertEq(label(w), '1', '− at L1 stays L1');
  assertEq(w.localStorage.getItem('pw-size'), '1', 'L1 persisted');
  w.applySize(14);
  w.document.getElementById('size-plus').click();
  // 14+1 = 15 must NOT be handed to applySize raw: values > 14 are legacy px,
  // so 15 would silently migrate to L4 (89.4% of base). Clamp to L14.
  assertEq(label(w), '14', '+ at L14 stays L14 (no legacy-px wrap)');
  assertEq(w.localStorage.getItem('pw-size'), '14', 'L14 persisted');
});

test('applySize accepts a legacy px value and lands on the nearest step', () => {
  const { w } = setup();
  w.applySize(20);   // px argument (e.g. the UI probe) -> L6 (111.1%)
  const px = parseFloat(base(w));
  assert(Math.abs(px - 19.89) < 0.01, '20px migrates to L6 (19.89px), got ' + px);
  assertEq(slider(w), '6', 'slider sits on L6');
});

// ---------- font-weight control: 5 discrete STEPS (L1..L5) ----------
// Song/Hei now use Source Han Serif/Sans (Noto CJK), which ship REAL weight
// faces (200..900 static, or the variable wght axis) — so their ladder is a
// plain real-weight ladder with NO pseudo-bold:
//   L1 = 400 (unmodified)  L2 = 500  L3 = 600  L4 = 700  L5 = 900
// Kai has no equivalent (no Source Han Kaiti exists; KaiTi ships only
// 400/700) and keeps its current pseudo-bold glow ladder:
//   L1 = 400 + none, L2..L4 = 400 + .8/1.6/2.4px, L5 = 700 + 3.2px
// "100%" (L1) is each font's UNMODIFIED look. Switching fonts re-applies
// the stored level, re-resolved against the new font's ladder.
// The STEP NUMBER (not the weight) is the persisted state (pw-weight) and
// what the label shows — same semantics as the size control.
const wSlider = (w) => w.document.getElementById('weight-slider').value;
const wLabel = (w) => w.document.getElementById('weight-pct').textContent;
const wFont = (w) => w.document.documentElement.style.getPropertyValue('--content-weight');
const wBold = (w) => w.document.documentElement.style.getPropertyValue('--content-bold');

test('weight steps: song/hei use REAL weights 400/500/600/700/900 (Source Han faces), no pseudo-bold', () => {
  const { w } = setup();
  for (const f of ['song', 'hei']) {
    w.document.documentElement.dataset.font = f;
    const fonts = [1, 2, 3, 4, 5].map((n) => w.weightFontForLevel(n));
    assertEq(JSON.stringify(fonts), '[400,500,600,700,900]', f + ': real ladder 400..900');
    const sh = [1, 2, 3, 4, 5].map((n) => w.weightShadowForLevel(n));
    assertEq(JSON.stringify(sh), '[0,0,0,0,0]', f + ': NO pseudo-bold glow (real weights do the job)');
  }
  w.document.documentElement.dataset.font = 'song';
  assertEq(w.weightFontForLevel(0), 400, 'below range clamps to L1 (400)');
  assertEq(w.weightFontForLevel(9), 900, 'above range clamps to L5 (900)');
});

test('kai keeps its pseudo-bold ladder (no real intermediate faces exist for it)', () => {
  const { w } = setup();
  w.document.documentElement.dataset.font = 'kai';
  const sh = [1, 2, 3, 4, 5].map((n) => w.weightShadowForLevel(n));
  assertEq(JSON.stringify(sh), '[0,0.8,1.6,2.4,3.2]', 'kai: L1 = none, +.8px/step, L5 = 3.2px');
  const fonts = [1, 2, 3, 4, 5].map((n) => w.weightFontForLevel(n));
  assertEq(JSON.stringify(fonts), '[400,400,400,400,700]', 'kai: 400 + real bold only at L5');
  w.applyWeight(1);
  assertEq(wBold(w), 'none', 'kai L1 -> no glow at all (the unmodified look)');
  w.applyWeight(5);
  assertEq(wBold(w), '0 0 3.2px currentColor', 'kai L5 -> 3.2px glow + real bold');
  assertEq(wFont(w), '700', 'kai L5 -> real bold 700');
});

test('re-applying after a font switch keeps the level, re-resolved for the new font', () => {
  const { w } = setup();
  w.applyWeight(3);
  assertEq(wFont(w), '600', 'song L3 = real 600');
  assertEq(wBold(w), 'none', 'song L3 has no glow');
  w.localStorage.setItem('pw-weight', '3');
  w.document.documentElement.dataset.font = 'kai';
  w.applyWeight();   // the SAME stored level, re-resolved against kai's ladder
  assertEq(wFont(w), '400', 'kai L3 = 400 (kai has no real 600 face)');
  assertEq(wBold(w), '0 0 1.6px currentColor', 'kai L3 = 1.6px glow (not song\'s none)');
  assertEq(wLabel(w), '3', 'the level itself is preserved');
});

test('applyWeight: sets --content-weight AND --content-bold, label shows the STEP', () => {
  const { w } = setup();
  const n = w.applyWeight(3);
  assertEq(n, 3, 'returns the applied step');
  assertEq(wFont(w), '600', 'song L3 -> real 600');
  assertEq(wBold(w), 'none', 'song L3 -> no pseudo-bold');
  assertEq(wLabel(w), '3', 'label shows the step number, like the size label');
  assertEq(wSlider(w), '3', 'slider sits on L3');
  w.applyWeight(5);
  assertEq(wFont(w), '900', 'song L5 -> real 900 (Black)');
  assertEq(wBold(w), 'none', 'song L5 -> still no glow (the real weight does the job)');
});

test('weight − / + buttons: move one level, persist the step (pw-weight)', () => {
  const { w } = setup();
  const plus = w.document.getElementById('weight-plus');
  const minus = w.document.getElementById('weight-minus');
  assert(plus, 'weight-plus button exists in the size panel');
  assert(minus, 'weight-minus button exists in the size panel');
  plus.click();
  assertEq(wLabel(w), '2', 'one step up -> L2');
  assertEq(wFont(w), '500', 'L2 -> real 500 (song)');
  assertEq(w.localStorage.getItem('pw-weight'), '2', 'the STEP is persisted (pw-weight)');
  minus.click();
  minus.click();
  assertEq(wLabel(w), '1', 'back down to L1');
  assertEq(wFont(w), '400', 'L1 -> 400 (the unmodified look)');
});

test('weight steps clamp at the boundaries (no wrap)', () => {
  const { w } = setup();
  w.document.getElementById('weight-minus').click();
  assertEq(wLabel(w), '1', 'L1 - 1 stays L1');
  for (let i = 0; i < 7; i++) w.document.getElementById('weight-plus').click();
  assertEq(wLabel(w), '5', 'L5 + n stays L5');
  assertEq(wFont(w), '900', 'L5 -> real 900 (song)');
});

test('weight slider input: live level change, persists the step', () => {
  const { w } = setup();
  const s = w.document.getElementById('weight-slider');
  s.value = '4';
  s.dispatchEvent(new w.Event('input', { bubbles: true }));
  assertEq(wLabel(w), '4', 'slider drives the level');
  assertEq(wFont(w), '700', 'L4 -> real 700 (song)');
  assertEq(w.localStorage.getItem('pw-weight'), '4', 'the STEP is persisted');
});

test('applyWeight clamps out-of-range steps to L1..L5', () => {
  const { w } = setup();
  assertEq(w.applyWeight(0), 1, '0 -> L1');
  assertEq(wFont(w), '400', 'L1 -> 400');
  assertEq(w.applyWeight(9), 5, '9 -> L5');
  assertEq(wFont(w), '900', 'L5 -> 900 (song)');
});

test('the body text takes weight from the variables; song/hei stacks put Source Han FIRST (real weights)', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  assert(/--content-weight:\s*400/.test(css),
    ':root declares --content-weight: 400 (unmodified)');
  assert(/--content-bold:\s*none/.test(css),
    ':root declares --content-bold: none (pseudo-bold is kai-only now)');
  const body = cssRuleBody(css, '.book-content', /font-weight/);
  assert(/font-weight:\s*var\(--content-weight\)/.test(body),
    '.book-content must use var(--content-weight)');
  assert(/text-shadow:\s*var\(--content-bold\)/.test(body),
    '.book-content must use var(--content-bold)');
  // song stack: Source Han Serif first — SimSun/YaHei (only 400/700) must not win
  const songStack = (css.match(/--font-body:\s*([^;]*?);/) || [])[1] || '';
  assert(/^\s*"Noto Serif CJK SC"/.test(songStack),
    'song stack starts with "Noto Serif CJK SC" (real weight faces), got: ' + songStack);
  // hei stack: Source Han Sans first
  const heiBlock = css.slice(css.indexOf(':root[data-font="hei"]'));
  const heiStack = (heiBlock.match(/--font-body:\s*([^;]*?);/) || [])[1] || '';
  assert(/^\s*"Noto Sans CJK SC"/.test(heiStack),
    'hei stack starts with "Noto Sans CJK SC" (real weight faces), got: ' + heiStack);
  // kai stack: UNCHANGED (no Source Han Kaiti exists — system kaiti first)
  const kaiBlock = css.slice(css.indexOf(':root[data-font="kai"]'));
  const kaiStack = (kaiBlock.match(/--font-body:\s*([^;]*?);/) || [])[1] || '';
  assert(/^\s*"Kaiti SC"/.test(kaiStack),
    'kai stack unchanged (system kaiti first), got: ' + kaiStack);
  assert(/data-font="kai"\] \{[^}]*--content-bold:\s*none/.test(css),
    'the kai theme declares --content-bold: none (its unmodified look is shadow-free)');
});

test('weight control markup: slider 1..5, step buttons reuse the frameless .size-step style', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const input = (html.match(/<input[^>]*id="weight-slider"[^>]*>/) || [])[0];
  assert(input, 'weight slider exists in the size panel');
  assert(/min="1"/.test(input) && /max="5"/.test(input) && /step="1"/.test(input),
    'weight slider spans exactly L1..L5 (' + input + ')');
  assert(/id="weight-pct"/.test(html), 'weight label exists');
  assert(/class="size-step"[^>]*id="weight-minus"/.test(html) || /id="weight-minus"[^>]*class="size-step"/.test(html),
    'weight-minus reuses the frameless .size-step button style');
  assert(/class="size-step"[^>]*id="weight-plus"/.test(html) || /id="weight-plus"[^>]*class="size-step"/.test(html),
    'weight-plus reuses the frameless .size-step button style');
});

test('light control markup: − / + step buttons reuse .size-step; slider is stepped', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert(/class="size-step"[^>]*id="light-minus"/.test(html) || /id="light-minus"[^>]*class="size-step"/.test(html),
    'light-minus reuses the frameless .size-step button style');
  assert(/class="size-step"[^>]*id="light-plus"/.test(html) || /id="light-plus"[^>]*class="size-step"/.test(html),
    'light-plus reuses the frameless .size-step button style');
  const input = (html.match(/<input[^>]*id="light-slider"[^>]*>/) || [])[0];
  assert(input, 'light slider exists in the light panel');
  assert(/step="5"/.test(input), 'light slider is stepped (5% per step)');
});

test('light − / + buttons step 5%, clamp at 0/100, and persist', () => {
  const { w } = setup();
  const sliderEl = w.document.getElementById('light-slider');
  const label = w.document.getElementById('light-pct');
  w.applyLight(50);
  assertEq(label.textContent, '50%', 'starts at 50%');
  w.lightStepBy(5);
  assertEq(sliderEl.value, '55', '+1 step -> 55%');
  assertEq(label.textContent, '55%', 'label follows');
  assertEq(w.localStorage.getItem('pw-light'), '55', 'persisted');
  w.lightStepBy(-5);
  assertEq(sliderEl.value, '50', '-1 step -> 50%');
  // The slider's own min/max clamp the DISPLAY value, so pin the PERSISTED
  // value too — that is what leaks (-5 / 105) if lightStepBy skips clamping.
  w.applyLight(0); w.lightStepBy(-5);
  assertEq(sliderEl.value, '0', 'clamps at 0%');
  assertEq(w.localStorage.getItem('pw-light'), '0', 'persists the clamped 0, not -5');
  w.applyLight(100); w.lightStepBy(5);
  assertEq(sliderEl.value, '100', 'clamps at 100%');
  assertEq(w.localStorage.getItem('pw-light'), '100', 'persists the clamped 100, not 105');
});
