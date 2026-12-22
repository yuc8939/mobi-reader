// tests/browser.js — jsdom environment that loads the REAL renderer.js, plus a
// synthetic layout model standing in for browser measurement.
//
// jsdom does no layout: getBoundingClientRect/scrollHeight are all zero, so
// the paginator's fit test (overlay.scrollHeight <= overlay.clientHeight)
// would trivially "fit" everything. installSyntheticLayout() replaces those
// two overlay properties with a deterministic model of the real grid:
//   - each non-whitespace text node: ceil(len / charsPerLine) * lineH
//   - each non-inline image:         imgH px (atomic block, like the real one)
//   - inline-glyph image:            0 (it is part of a text line)
//   - display:none node:             0 (layout-excluded, exactly like a real
//     browser — this is what makes the pagination token invisible in display)
// Everything else — injectImageTokens, passesFilter, filteredTextLen,
// sliceTextNodes, buildDisplay, computePageTops — runs as the real code.
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');

function createAppEnv() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
    .replace(/<script\b[^>]*>\s*<\/script>/gi, '')   // inject renderer.js ourselves, AFTER the shims
    .replace(/<link\b[^>]*>\s*/gi, '');              // no CSS: the synthetic model replaces layout
  // i18n stack: locale packs + helper must exist before renderer.js runs (it
  // calls i18n.t at top level). Same-realm eval keeps window.I18N_PACKS wiring.
  const i18nSrc = [
    fs.readFileSync(path.join(ROOT, 'locales', 'zh-CN.js'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'locales', 'en-US.js'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'i18n.js'), 'utf8'),
  ].join('\n;\n');
  const rendererSrc = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
  // PLAN TWO preload surface: the window never moves/resizes, so there is NO
  // zen-toggle / drag / resize bridge — only pass-through control + quit.
  // Keeping this mock minimal on purpose: if renderer.js ever calls a removed
  // bridge it gets `typeof !== 'function'` and the behavior tests fail loudly.
  const calls = { ignore: [], alwaysOnTop: [], fullscreen: [], quit: [], minimize: [],
                  selectDrop: [], openBook: [], flushPosition: [] };        // preload-bridge invocations
  const dom = new JSDOM(html, {
    url: 'http://localhost/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,                          // requestAnimationFrame
    beforeParse(window) {
      // Pin the interface language to zh-CN: most behavior tests pin Chinese
      // strings verbatim (shelf title, toasts, menu labels). The i18n layer is
      // exercised separately; here we just make the default deterministic.
      try { window.localStorage.setItem('pw-lang', 'zh-CN'); } catch (e) {}
      // jsdom lacks ResizeObserver (used at renderer.js top level)
      window.ResizeObserver = class ResizeObserver {
        observe() {} unobserve() {} disconnect() {}
      };
      // stand-in for preload.js's window.reader
      window.reader = {
        setIgnoreMouse: (v) => calls.ignore.push(!!v),
        setAlwaysOnTop: (v) => calls.alwaysOnTop.push(!!v),
        setFullScreen: (v) => calls.fullscreen.push(!!v),
        quit: () => calls.quit.push(1),
        minimizeToTray: () => calls.minimize.push(1),
        // file drag & drop (S2): recording stubs — behavior tests override these.
        selectDrop: (paths) => calls.selectDrop.push(paths),
        openBook: (p) => { calls.openBook.push(p); return Promise.resolve({ ok: false, error: 'stub' }); },
        flushPosition: (p, chapter, frac) => calls.flushPosition.push([p, chapter, frac]),
      };
    },
  });
  // jsdom does not load images: an <img src=…> stays complete=false forever
  // and fires no load/error events, so repaginateNow's imagesSettled() wait
  // would fall to its timeout guard. The synthetic model lays every image out
  // immediately, so treat all images as already settled (shadows the
  // prototype getter with a constant).
  Object.defineProperty(dom.window.HTMLImageElement.prototype, 'complete', {
    configurable: true,
    get() { return true; },
  });
  // Append a same-realm hook (eval'd in the SAME program as renderer.js, so the
  // getters close over the top-level `let` bindings, which a later eval could
  // not see) to expose the pagination state for assertions.
  // NOTE: renderer.js starts with 'use strict' — in strict eval, top-level
  // function declarations do NOT land on window, so the functions we need are
  // exported explicitly from within the same program.
  const hook = `
;window.__internals = {
  get pageCharCuts()  { return pageCharCuts; },
  get pageTops()      { return pageTops; },
  get pageLineCounts(){ return pageLineCounts; },
  get mode()          { return mode; },
  get curPage()       { return curPage; },
  set curPage(v)      { curPage = v; },
  get readingPos()    { return readingPos; },
  get zenOn()         { return zenOn; },
  get ignoreState()   { return ignoreState; },
  get topmostState()  { return topmostState; },
  get fullScreenState(){ return fullScreenState; },
  // Noodle easter-egg state (S2 GREEN): the identifiers exist in renderer.js,
  // so these are plain same-program references (strict eval shares the scope).
  get noodleState()    { return noodleState; },
  get noodleSavedRect(){ return noodleSavedRect
    ? { x: noodleSavedRect.x, y: noodleSavedRect.y, w: noodleSavedRect.w, h: noodleSavedRect.h } : null; },
};
window.fixInlineGlyphs   = fixInlineGlyphs;
window.injectImageTokens = injectImageTokens;
window.repaginateNow     = repaginateNow;
window.applyPagedGrid    = applyPagedGrid;
window.computePageTops   = computePageTops;
window.passesFilter      = passesFilter;
window.filteredTextLen   = filteredTextLen;
window.sliceTextNodes    = sliceTextNodes;
window.buildMap          = buildMap;
window.cloneFrom         = cloneFrom;
window.buildDisplay      = buildDisplay;
window.charAtGlobal      = charAtGlobal;
window.snapWordStart     = snapWordStart;
window.scrollToAnchor    = scrollToAnchor;
window.extractTocTree    = extractTocTree;
window.renderToc         = renderToc;
window.settleAndSnap     = settleAndSnap;
window.pageAtFilteredOffset = pageAtFilteredOffset;
window.goToPage          = goToPage;
window.setReadingPos     = setReadingPos;
window.applyReadingAnchor = applyReadingAnchor;
window.screenTap         = screenTap;
window.showTopbar        = showTopbar;
window.maybeHideTopbar   = maybeHideTopbar;
window.sizePctForLevel   = sizePctForLevel;
window.sizeLevelForPct   = sizeLevelForPct;
window.sizeLevel         = sizeLevel;
window.applySize         = applySize;
window.weightFontForLevel    = weightFontForLevel;
window.weightShadowForLevel  = weightShadowForLevel;
window.weightLevel       = weightLevel;
window.applyWeight       = applyWeight;
window.applyLight        = applyLight;
window.lightStepBy       = lightStepBy;
window.syncInLibraryClass = syncInLibraryClass;
window.renderLibrary   = renderLibrary;
window.moveDevice      = moveDevice;
window.resizeDevice    = resizeDevice;
window.startDeviceDrag = startDeviceDrag;
window.startDeviceResize = startDeviceResize;
window.toggleZen       = toggleZen;
window.quitApp         = quitApp;
window.initDeviceRect  = initDeviceRect;
window.syncIgnoreMouse = syncIgnoreMouse;
window.__setPendingAnchor = (a) => { pendingAnchor = a; };
window.__setBook          = (b) => { book = b; };
// Noodle easter-egg entry points (S2 GREEN): real functions from renderer.js.
window.enterNoodleMode = enterNoodleMode;
window.exitNoodleMode  = exitNoodleMode;
window.noodleCornerRect = noodleCornerRect;   // S3: boundary checks on the clamped corner target
window.__setLastPointer = (p) => { lastPointer = p; };`;
  dom.window.eval(i18nSrc + '\n;\n' + rendererSrc + hook);
  dom.__calls = calls;
  return dom;
}

function installSyntheticLayout(dom, opts) {
  const model = Object.assign(
    { lineH: 28, charsPerLine: 14, imgH: 200, viewport: 252 }, opts || {});
  dom.window.eval(`
    (function () {
      const M = ${JSON.stringify(model)};
      const overlay = document.getElementById('page-display');
      const height = (root) => {
        let total = 0;
        const walk = (node) => {
          for (const c of node.childNodes) {
            if (c.nodeType === 1) {
              if (c.style && c.style.display === 'none') continue;
              if (c.tagName === 'IMG') {
                if (!c.classList.contains('inline-glyph')) total += M.imgH;
              } else walk(c);
            } else if (c.nodeType === 3) {
              if (c.nodeValue && c.nodeValue.trim()) {
                total += Math.ceil(c.nodeValue.trim().length / M.charsPerLine) * M.lineH;
              }
            }
          }
        };
        walk(root);
        return total;
      };
      // configurable: true — the model can be RE-INSTALLED on the same overlay
      // (a layout change: resize / font size) to redefine the getters.
      Object.defineProperty(overlay, 'scrollHeight', { configurable: true, get: () => height(overlay) });
      Object.defineProperty(overlay, 'clientHeight', { configurable: true, get: () => M.viewport });
      window.__syntheticHeight = height;
    })();
  `);
  return model;
}

module.exports = { createAppEnv, installSyntheticLayout };
