// renderer.js — Kindle-style reader logic (renderer process)
// Features: library shelf · themes (paper/eink/night) · paged & scroll modes · footnote glyph fix
'use strict';
const $ = (s) => document.querySelector(s);

const els = {
  app: $('#app'),
  zenBg: $('#zen-bg'),
  corner: $('#corner-resize'),
  library: $('#library'),
  libEmpty: $('#lib-empty'),
  libSearch: $('#lib-search'),
  libSearchInput: $('#lib-search-input'),
  libNoMatch: $('#lib-no-match'),
  libNomatchText: $('#lib-nomatch-text'),
  btnClearSearch: $('#btn-clear-search'),
  libGrid: $('#lib-grid'),
  libMenu: $('#lib-menu'),
  libMenuSave: $('#lib-menu-save'),
  libMenuReveal: $('#lib-menu-reveal'),
  noodleScene: $('#noodle-scene'),
  noodleMenu: $('#noodle-menu'),
  noodleTime: $('#ns-time'),
  noodleMenuRestore: $('#noodle-menu-restore'),
  noodleMenuQuit: $('#noodle-menu-quit'),
  reader: $('#reader'),
  topbar: $('#topbar'),
  page: $('#page'),
  pageWrap: $('#page-wrap'),
  pageDisplay: $('#page-display'),
  content: $('#page-content'),
  title: $('#book-title'),
  indicator: $('#page-indicator'),
  progressFill: $('#progress-fill'),
  tocDrawer: $('#toc-drawer'),
  tocList: $('#toc-list'),
  toast: $('#toast'),
  loadingBadge: $('#loading-badge'),
  preSource: $('#pre-source'),
  preDisplay: $('#pre-display'),
  fnPanel: $('#fn-panel'),
  fnNum: $('#fn-num'),
  fnBody: $('#fn-body'),
  fnClose: $('#fn-close'),
  btnMode: $('#btn-mode'),
  btnTheme: $('#btn-theme'),
  btnThemeLib: $('#btn-theme-lib'),
  btnFont: $('#btn-font'),
  btnLight: $('#btn-light'),
  btnLightLib: $('#btn-light-lib'),
  lightPanel: $('#light-panel'),
  lightSlider: $('#light-slider'),
  lightPct: $('#light-pct'),
  lightMinus: $('#light-minus'),
  lightPlus: $('#light-plus'),
  lightVeil: $('#light-veil'),
  btnSize: $('#btn-size'),
  sizePanel: $('#size-panel'),
  settingsPanel: $('#settings-panel'),
  btnSettings: $('#btn-settings'),
  btnSettingsLib: $('#btn-settings-lib'),   // shelf toolbar gear — opens the SAME panel (language switch on the home page)
  sizeSlider: $('#size-slider'),
  sizePct: $('#size-pct'),
  sizeMinus: $('#size-minus'),
  sizePlus: $('#size-plus'),
  weightSlider: $('#weight-slider'),
  weightPct: $('#weight-pct'),
  weightMinus: $('#weight-minus'),
  weightPlus: $('#weight-plus'),
};

// diagnostics → devtools console only (no IPC bridge, no file log)
const diag = (m) => { try { console.log('[diag] ' + m); } catch (e) {} };

let book = null;                 // { title, author, spine:[...], toc:[], path, chapter, frac }
let chapterIndex = 0;
let chapterCache = new Map();    // id -> { html, footnotes }
let busy = false;
let activeFootnotes = {};        // number -> note html for the rendered chapter
let activeFn = 0;                // footnote number currently shown (0 = closed)
let pendingAnchor = null;        // { text, before, hint } for the next render's TOC jump

// ---------- reading mode: 'paged' (Kindle-style) | 'scroll' (continuous) ----------
let mode = 'paged';
try { mode = localStorage.getItem('pw-mode') === 'scroll' ? 'scroll' : 'paged'; } catch (e) {}
let curPage = 0;
// ---------- absolute reading position (stable across re-pagination) ----------
// readingPos = { chapter, off }: off is a FILTERED-CHAR offset (the
// layout-independent char space pageCharCuts is built in) — the stable
// identity of WHERE the reader is. Only READING ACTIONS (page turn, jump,
// open/restore) set it. A re-pagination (window resize, font size, font
// change) NEVER moves it — it only re-derives the page FROM the position
// (the page NUMBER is layout-dependent and changes with every layout).
// off = null in scroll mode (no page table there; position lives in scrollTop).
let readingPos = null;
// Pagination page table: scroll offset of each page top (each entry is a REAL
// line start). Built by the pagination engine below; null = scroll mode or not
// yet computed (pageCount() then falls back to a uniform estimate).
let pageTops = null;
// Character-offset page cuts (paged mode): pageCharCuts[k] = global filtered-text
// offset of page k's FIRST character (offsets counted exactly as computePageTops
// counts them: text nodes with non-whitespace value whose parent is not inside
// sup/sub/small/font/.fn-marker). Length = pageTops.length + 1; the last entry
// is the total filtered char count. buildDisplay(k) slices the chapter DOM to the
// char range [pageCharCuts[k], pageCharCuts[k+1]) — a LINE-BOUNDARY-exact window,
// so the overlay shows exactly the engine's page-k lines.
let pageCharCuts = [];
// Per-page TEXT-line counts (paged mode): pageLineCounts[k] = number of distinct
// line tops the engine assigned to page k; the overlay's distinct line-top count
// for page k must equal this (no dropped or duplicated lines). Length ===
// pageTops.length on every engine path.
let pageLineCounts = [];
const viewport = () => els.page.clientHeight;
const scrollHeight = () => els.page.scrollHeight;
const atTop = () => els.page.scrollTop <= 2;
const atBottom = () => els.page.scrollTop + viewport() >= scrollHeight() - 4;
function pageCount() {
  // Paged mode: the page table IS the truth (line-snapped tops, may differ by
  // ±1 from a uniform estimate). Scroll mode / before the first table: estimate.
  if (pageTops && pageTops.length) return pageTops.length;
  const sh = scrollHeight(), vh = viewport();
  if (sh <= vh) return 1;
  return Math.floor((sh - vh) / vh) + 1;
}
function currentFrac() {
  if (mode === 'paged') { const pc = pageCount(); return pc > 1 ? curPage / (pc - 1) : 0; }
  const sh = scrollHeight(), vh = viewport();
  return sh > vh ? Math.min(1, els.page.scrollTop / (sh - vh)) : 0;
}

// ---------- utilities ----------
function toast(msg, ms = 2800) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => els.toast.classList.add('hidden'), ms);
}

// Loading badge for re-pagination (user step 6). Shown from the first event of
// a resize/font-change burst until the deferred settle pass has rebuilt the page
// table; the badge is pure CSS animation so it keeps spinning while the main
// thread is busy with the synchronous repaginateNow pass.
function setLoading(on) {
  els.loadingBadge.classList.toggle('hidden', !on);
}

function preprocess(html) {
  if (!html) return { html: '', footnotes: {} };
  let h = html;
  const footnotes = {};
  // Footnotes: MOBI books append a big numbered notes list at the END of the
  // chapter. Pull it out of the flow and turn the inline marker glyphs into
  // numbered, clickable references (note N = Nth marker in reading order).
  const notes = extractNotes(h);
  if (notes) {
    // Only pull the list out of the flow if we can confidently pair it with
    // inline marker images — otherwise a chapter that merely ends in a
    // numbered list would lose its list.
    const body = h.slice(0, notes.listStart);
    const tail = h.slice(notes.listStart);
    const r = replaceFootnoteMarkers(body, notes.count);
    if (r.ok) {
      h = r.html + tail;
      h = h.replace(notes.list, '');
      Object.assign(footnotes, notes.map);
    }
  }
  h = h.replace(/<a\s[^>]*>\s*<\/a>/gi, '');                       // empty filepos bookmarks
  h = h.replace(/<mbp:pagebreak[^>]*\/?\s*>/gi, '<div class="mbp-break"></div>');
  h = fixInlineGlyphs(h);
  return { html: h, footnotes };
}

// Detect the trailing numbered notes list (last <ol>/<ul> of <li value="N">).
// Returns { list, map, count } or null when the chapter has no footnotes.
function extractNotes(h) {
  const lastOl = h.lastIndexOf('<ol');
  const lastUl = h.lastIndexOf('<ul');
  let start = -1, tag = '';
  if (lastOl > lastUl) { start = lastOl; tag = 'ol'; }
  else if (lastUl >= 0) { start = lastUl; tag = 'ul'; }
  if (start < 0) return null;
  const close = h.lastIndexOf('</' + tag);
  if (close < start) return null;
  const list = h.slice(start, close + tag.length + 3);
  if (!/<li\s+value="\d+"/i.test(list)) return null;
  const map = {};
  const liRe = /<li\s+value="(\d+)"[^>]*>([\s\S]*?)<\/li>/gi;
  let m;
  while ((m = liRe.exec(list)) !== null) map[+m[1]] = m[2];
  const count = Object.keys(map).length;
  if (count < 2) return null;   // not a real notes list
  return { list, map, count, listStart: start };
}

// Replace the footnote-marker images with numbered clickable superscripts.
// The marker is the most-repeated image in the body; its count ≈ note count.
// Returns { html, ok } — ok=false means no confident marker was found.
function replaceFootnoteMarkers(body, noteCount) {
  const bySrc = {};
  for (const m of body.matchAll(/<img\b([^>]*)>/gi)) {
    const sm = /\bsrc="([^"]*)"/.exec(m[1]);
    if (!sm) continue;
    bySrc[sm[1]] = (bySrc[sm[1]] || 0) + 1;
  }
  let best = null, bestDiff = Infinity;
  for (const s in bySrc) {
    const diff = Math.abs(bySrc[s] - noteCount);
    if (diff < bestDiff) { bestDiff = diff; best = s; }
  }
  if (!best) return { html: body, ok: false };
  if (bestDiff > Math.max(2, Math.floor(noteCount * 0.15))) return { html: body, ok: false };
  let n = 0;
  const re = new RegExp('<img\\b[^>]*\\bsrc="' + escapeReg(best) + '"[^>]*>', 'gi');
  return { html: body.replace(re, () => { n++; return '<sup class="fn-marker" data-fn="' + n + '">' + n + '</sup>'; }), ok: true };
}
function escapeReg(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Tiny inline images (footnote markers ①②, formula symbols, punctuation) carry
// height/width/align attributes in the MOBI source. Tag them so CSS can seat them
// inside the text line instead of stacking them as block figures.
function fixInlineGlyphs(h) {
  return h.replace(/<img\b([^>]*)>/gi, (m, attrs) => {
    const hm = /height="(\d+(?:\.\d+)?)"/.exec(attrs);
    if (!hm || parseFloat(hm[1]) > 32) return m;            // real figure — leave as block
    const am = /align="(\w+)"/.exec(attrs);
    let a = attrs
      .replace(/\sheight="[^"]*"/, '')
      .replace(/\swidth="[^"]*"/, '')
      .replace(/\salign="[^"]*"/, '');
    const cls = (am && am[1] === 'top') ? 'inline-glyph glyph-top' : 'inline-glyph';
    if (/\sclass="[^"]*"/.test(a)) a = a.replace(/\sclass="([^"]*)"/, ' class="$1 ' + cls + '"');
    else a += ' class="' + cls + '"';
    return '<img' + a + '>';
  });
}

async function getChapterHtml(id) {
  if (chapterCache.has(id)) return chapterCache.get(id);
  const res = await window.reader.getChapter(id);
  if (!res || !res.ok) throw new Error((res && res.error) || i18n.t('err.loadChapter'));
  const proc = preprocess(res.html);
  chapterCache.set(id, proc);
  return proc;
}

// ---------- rendering ----------
// Positioning happens SYNCHRONOUSLY after the forced reflow (not in a later
// rAF): the offsetWidth read above has already computed the layout, so the
// anchor is measurable right now. Deferring to rAF raced with fast user input
// and left the viewport at the old position.
// Measure BEFORE adding .page-in — its keyframe uses translateY(4px), which
// would skew getBoundingClientRect() during the animation.
async function render(html, target, fallbackFrac) {
  els.content.innerHTML = html;
  els.content.classList.remove('page-in');
  void els.content.offsetWidth; // force synchronous layout (and restart animation later)
  await repaginateNow();      // paged mode: settle all images, then build the line-snapped page table
  if (target === 'anchor') { if (!scrollToAnchor()) place(fallbackFrac || 0); }
  else place(target);
  els.content.classList.add('page-in');
  requestAnimationFrame(updateUI);
  schedulePrerender();   // warm N-1 / N+1 in the background (paged mode only)
}

// Locate the anchor text (from main) in the rendered DOM and bring its page
// into view: paged mode maps it via pageCharCuts (char space), scroll mode
// via pixels. Returns true on success (false → fraction fallback).
function scrollToAnchor() {
  const a = pendingAnchor; pendingAnchor = null;
  const full = els.content.textContent || '';
  if (a && a.text && full) {
    // The anchor comes from the RAW chapter text, but in the rendered DOM
    // (a) footnote-marker digits may be injected between characters ("坟1本书…")
    // and (b) block boundaries ("</p><p>") have NO space in textContent while
    // the anchor has one. Build a lenient regex: optional digits after non-digits,
    // \s* where the anchor has a space.
    const cands = [];
    if (a.text) {
      const esc = a.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      let pat = '';
      for (let i = 0; i < esc.length; i++) {
        const c = esc[i];
        if (c === ' ') { pat += '\\s*'; continue; }
        if (i > 0 && !/\d/.test(esc[i - 1])) pat += '\\d*';
        pat += c;
      }
      let m;
      try {
        const re = new RegExp(pat, 'g');
        while ((m = re.exec(full)) !== null && cands.length < 20) cands.push(m.index);
      } catch (e) { /* bad pattern — fall through to fraction */ }
    }
    if (cands.length) {
      let best = cands[0];
      if (cands.length > 1 && typeof a.hint === 'number') {
        const target = a.hint * full.length;
        let bd = Infinity;
        for (const x of cands) { const d = Math.abs(x - target); if (d < bd) { bd = d; best = x; } }
      }
      const hit = nodeAtTextIndex(els.content, best);
      if (hit) {
        if (mode === 'paged') {
          // Paged mode: pageTops is a ZERO placeholder (pages render into the
          // #page-display overlay; #page-content is the hidden continuous
          // document), so the pixel path below (pageIndexAt on an all-zero
          // table) resolves EVERY anchor to the chapter's last page. Map in
          // the filtered-char space instead — the exact space pageCharCuts
          // was built in (same passesFilter predicate) — and show that page.
          const foff = filteredOffsetAt(hit.node, hit.off);
          curPage = pageAtFilteredOffset(foff);
          setReadingPos(foff);   // a jump: the EXACT anchor becomes the absolute reading position
          els.page.scrollTop = 0;
          buildDisplay(curPage);
          diag('ANCHOR [' + a.text.slice(0, 12) + '] foff=' + foff + ' pg=' + curPage);
          return true;
        }
        const range = document.createRange();
        range.setStart(hit.node, Math.min(hit.off, hit.node.length));
        range.collapse(true);
        const rect = range.getBoundingClientRect();
        if (rect && (rect.top !== 0 || rect.bottom !== 0)) {
          const pageRect = els.page.getBoundingClientRect();
          const absTop = Math.max(0, rect.top - pageRect.top + els.page.scrollTop);
          const vh = viewport(), sh = scrollHeight();
          // Snap to the page that CONTAINS the anchor. Every page top is a real
          // line start (page table), and the line-height snap makes a whole
          // number of lines fill the viewport, so both viewport edges land on
          // clean page boundaries — Kindle behavior: the heading starts its
          // page (or sits a few lines down), never sliced mid-line.
          let top, pIdx;
          if (pageTops && pageTops.length) {
            pIdx = pageIndexAt(absTop);
            top = pageTops[pIdx];
          } else {
            top = Math.min(Math.floor(absTop / vh) * vh, Math.max(0, sh - vh));
            pIdx = vh > 0 ? Math.floor(top / vh) : 0;
          }
          curPage = Math.max(0, Math.min(pageCount() - 1, pIdx));
          if (mode === 'paged') {
            // Overlay display: show the anchor's page slice; #page never scrolls.
            els.page.scrollTop = 0;
            buildDisplay(curPage);
          } else {
            els.page.scrollTop = top;
          }
          diag('ANCHOR [' + a.text.slice(0, 12) + '] absTop=' + Math.round(absTop) + ' top=' + Math.round(top) +
            ' vh=' + vh + ' pg=' + curPage + ' inPage=' + Math.round(absTop - top));
          return true;
        }
      }
      diag('ANCHOR-HIT-NO-RECT [' + a.text + '] cands=' + cands.length + ' best=' + best);
    } else {
      diag('ANCHOR-MISS [' + a.text + '] before=[' + a.before + '] fullLen=' + full.length);
    }
  }
  return false;
}

function nodeAtTextIndex(root, index) {
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let acc = 0, n;
  while ((n = tw.nextNode())) {
    if (n.length === 0) continue;
    // Strict '<': when index lands exactly on a node boundary it belongs to
    // the NEXT node (off 0), not to the last char of this one.
    if (index < acc + n.length) return { node: n, off: index - acc };
    acc += n.length;
  }
  return null;
}

// Filtered-char offset (the pageCharCuts space) of a raw (node, off) position:
// passesFilter chars before it, plus off when the node itself is filtered.
// This is the anchor→page bridge for paged mode, where pageTops is a zero
// placeholder and pixel mapping cannot work.
function filteredOffsetAt(node, off) {
  const tw = document.createTreeWalker(els.content, NodeFilter.SHOW_TEXT);
  let acc = 0, n;
  while ((n = tw.nextNode())) {
    if (n === node) return acc + (passesFilter(node) ? Math.min(off, node.length) : 0);
    if (passesFilter(n)) acc += n.nodeValue.length;
  }
  return acc;
}

// ---------- pagination engine: explicit margin model ----------
// New approach (per user request): treat page margins as FIRST-CLASS parameters.
//   1. Read margin parameter (default 1.5 line-heights per side).
//   2. Compute usable height = viewport - 2*marginParam*lineHeight.
//   3. Assign lines to pages: a line belongs to the current page if
//      (usedHeight + lineHeight <= usableHeight), else start a new page.
// This is simpler and more predictable than the old measurement-driven greedy
// fill: the margin model makes page boundaries explicit and deterministic.
// (pageTops is declared at the top of this file, next to curPage.)

// Margin parameter: how many line-heights of margin to use per side (top/bottom).
// Default 1.5 means each side gets 1.5*lh px of margin, so usable = vh - 3*lh.
let marginParam = 1.5;
try { const v = parseFloat(localStorage.getItem('pw-margin')); if (v > 0 && v <= 3) marginParam = v; } catch (e) {}

function measureLineH() {
  const cs = getComputedStyle(els.content);
  const lh = parseFloat(cs.lineHeight);
  if (lh && lh > 0) return lh;
  return (parseFloat(cs.fontSize) || 16) * 1.8;
}

function normalizeImageFootprints(lhInt) {
  const imgs = els.content.querySelectorAll('img');
  for (const img of imgs) {
    if (img.classList.contains('inline-glyph')) {
      if (img.style.paddingBottom) img.style.paddingBottom = '';
      continue;
    }
    const cur = parseFloat(img.style.paddingBottom) || 0;
    const contentH = img.getBoundingClientRect().height - cur;
    if (contentH <= 1) {  // not loaded yet — ResizeObserver re-runs after load
      if (img.style.paddingBottom) img.style.paddingBottom = '';
      continue;
    }
    const mod = contentH % lhInt;
    const pad = mod > 0.5 ? (lhInt - mod) : 0;
    // SUBPIXEL-CHATTER GUARD: browsers quantize layout to 1/64px, so for an
    // image with a non-integer rendered height the measured
    // `rect.height - cur` jitters by ±1/64px with the padding currently
    // written, and the computed pad flips by 1/64px every pass. Rewriting the
    // padding changes the content-box height by that sliver → the
    // ResizeObserver fires (it sees subpixel changes) → re-pagination → flip
    // again: a perpetual loop (some real PDB book's large-image chapter — badge "重新分页中…" forever,
    // page count oscillating 27↔28). Within 0.5px of the current value the
    // grid target is already met (the snap tolerance IS 0.5px), so leave the
    // padding alone and the feedback loop dies.
    if (Math.abs(pad - cur) < 0.5) continue;
    if (pad > 0) img.style.paddingBottom = pad + 'px';
    else if (img.style.paddingBottom) img.style.paddingBottom = '';
  }
}

// Paged-mode grid discipline — the root-cause fix for sliced/duplicated last lines:
//  1. --body-lh = round(fontSize*1.8) px. style.css's strict-lattice rules
//     (#page.paged .book-content * { line-height: var(--body-lh) }, block margins
//     as --body-lh multiples) then make EVERY line box an exact integer px, so the
//     line-start lattice is perfectly regular.
//  2. #page's clientHeight is shrunk to a whole multiple of lhInt by a bottom
//     margin on #page (the margin is outside the padding box, so clientHeight
//     drops by exactly the slack). Then every
//     page window [pageTop, pageTop+vh] ends exactly on a lattice boundary: no line
//     is ever sliced at the window edge (a line starting exactly at `end` still fits).
function applyPagedGrid() {
  const fs = parseFloat(getComputedStyle(els.content).fontSize) || 16;
  const lhInt = Math.max(8, Math.round(fs * 1.8));
  document.documentElement.style.setProperty('--body-lh', lhInt + 'px');
  // USER'S DISPLAY RULE: first line of EVERY page 1.5*lh below the window top
  // (scroll offset = firstLineTop - topMargin, see computePageTops). #page's
  // padding-top = topMargin guarantees firstTop(0) >= topMargin, so page 0's
  // offset never clamps to 0 (which would show its first line at the 36px CSS
  // padding instead of the rule's 48px). Same rule on the overlay: its first
  // line sits topMargin below the window top. The overlay fills #page's
  // padding box (absolute inset:0), so it needs its OWN padding-top — #page's
  // padding does not inset absolutely positioned children.
  const topPad = Math.round(marginParam * lhInt);
  els.page.style.paddingTop = topPad + 'px';
  els.pageDisplay.style.paddingTop = topPad + 'px';
  // Viewport shrink: #page is flex:1 inside #page-wrap, so a bottom MARGIN on
  // #page (outside its padding box) shrinks clientHeight by EXACTLY the slack
  // — the viewport lands on a whole multiple of lhInt. The slack strip paints
  // the plain #reader paper (same look the old navbar padding produced) and
  // sits below #page, so the overlay (absolute inset:0 in #page) is untouched.
  els.page.style.marginBottom = '0px';
  const vh0 = els.page.clientHeight;
  const slack = vh0 - Math.max(lhInt, Math.floor(vh0 / lhInt) * lhInt);
  els.page.style.marginBottom = slack + 'px';
  // TALL-IMAGE FIT (display-time CSS only — the image FILE is never touched):
  // cap every block image so a tall image can no longer overflow its page;
  // style.css applies it with width:auto, which preserves the aspect ratio.
  // The rule is scoped to #page.paged .book-content img — that selector context
  // reaches all THREE layout contexts (live #page-content, #page-display
  // overlay, pre-render twins), so fit probes and normalizeImageFootprints
  // measure EXACTLY what gets displayed: the cap must be set BEFORE footprint
  // normalization, or the first pass would pad an UNCAPPED height and need a
  // second RO-driven pass to settle. It is computed from #page's FINAL
  // clientHeight (after the slack shrink above) minus EVERYTHING else a page
  // window holding this image must also fit:
  //   - topPad        — the overlay's own padding-top,
  //   - marginV       — the img's vertical margins (measured from a real block
  //                     img; style.css `margin:.6em auto` ≈ 1.2em total),
  //   - lhInt         — worst-case normalizeImageFootprints bottom pad (< lhInt),
  //   - lhInt         — ONE text line: even the most degenerate page of a block
  //                     that starts mid-block (a cut lands after an image and
  //                     before its last caption char) keeps ≥1 char under the
  //                     retained img. Without this reserve NO end fits beside
  //                     the img, the strict-progress guard fires, and pagination
  //                     degenerates into single-char OVERFLOW pages (bad1.azw3
  //                     ch7: 「图」 alone on a page while the image overflows it).
  let marginV = Math.ceil(2 * 0.6 * fs);            // fallback for .6em auto
  const sampleImg = els.content.querySelector('img:not(.inline-glyph)');
  if (sampleImg) {
    const cs = getComputedStyle(sampleImg);
    const mt = parseFloat(cs.marginTop), mbm = parseFloat(cs.marginBottom);
    if (mt >= 0 && mbm >= 0 && Number.isFinite(mt + mbm)) marginV = Math.ceil(mt + mbm);
  }
  // Lattice-aligned cap: floor the available height to a whole multiple of
  // lhInt so a capped image's footprint (height = cap) is already a multiple of
  // the line lattice — normalizeImageFootprints then has NOTHING to pad on
  // capped images. A non-aligned cap (e.g. 138px with lhInt 12) forced the pad
  // walk into a 0↔6px cycle on every capped image (the noodle-mode infinite
  // repagination bug).
  const capAvail = els.page.clientHeight - topPad - marginV - 2 * lhInt;
  document.documentElement.style.setProperty('--img-max-h',
    Math.max(lhInt, Math.floor(capAvail / lhInt) * lhInt) + 'px');
  normalizeImageFootprints(lhInt);
}

// ---------- image pagination tokens ----------
// A pure-image block has ZERO filtered chars, so in buildDisplay it falls into
// the len === 0 branch and is glued to whatever page its position lands on:
// two consecutive images share ONE offset and no cut can ever fall between
// them (the second one never starts a new page). Fix per spec: give every
// non-inline image a virtual text of length 1 — U+200E (invisible; Cf
// category so passesFilter counts it and trim() keeps it), wrapped in a
// display:none span so it contributes NO line box and never paints. The
// token's content is irrelevant: it exists purely for pagination math.
// Inserted immediately before the img (document order), so the image's
// <p> becomes a 1-char block: buildDisplay's normal branch clones it whole
// when the token is in [lo, hi), and sliceTextNodes' IMG check (acc includes
// the token) keeps/removes it consistently. Idempotent (marker class).
function injectImageTokens() {
  const imgs = els.content.querySelectorAll('img:not(.inline-glyph)');
  let added = 0;
  for (const img of imgs) {
    const prev = img.previousSibling;
    if (prev && prev.nodeType === 1 && prev.classList.contains('img-token')) continue;
    const span = document.createElement('span');
    span.className = 'img-token';
    span.style.display = 'none';
    span.textContent = '\u200e';
    img.parentNode.insertBefore(span, img);
    added++;
  }
  if (added) diag('IMGTOKENS added=' + added + ' total=' + imgs.length);
}

// Wait for every <img> in the chapter to finish loading (load OR error —
// either settles the layout). An image landing AFTER the first pagination
// changes the content-box height and fires the ResizeObserver re-pass (and
// normalizeImageFootprints adds a second one), so paged mode settles ALL
// images first: one pagination pass instead of one per late image. The
// timeout is a safety valve — a permanently hanging request must not park the
// reader on the spinner; the late image still triggers the (now cheap) RO
// re-pass.
function imagesSettled(root, timeoutMs) {
  const imgs = Array.from(root.querySelectorAll('img'));
  const pending = imgs.filter((im) => !im.complete);
  if (!pending.length) {   // nothing in flight — paginate immediately
    diag('IMGS n=' + imgs.length + ' pending=0');
    return Promise.resolve();
  }
  const done = Promise.all(pending.map((im) => new Promise((res) => {
    const ok = () => { im.removeEventListener('load', ok); im.removeEventListener('error', ok); res(); };
    im.addEventListener('load', ok);
    im.addEventListener('error', ok);
  })));
  const guard = new Promise((res) => {
    const t = setTimeout(res, timeoutMs);
    if (t && t.unref) t.unref();   // node: the guard must not keep the process alive
  });
  return Promise.race([done, guard]).then(() => {
    const left = Array.from(root.querySelectorAll('img')).filter((im) => !im.complete).length;
    diag('IMGS n=' + imgs.length + ' pending=' + pending.length + ' stillPending=' + left);
  });
}

// Current chapter's pre-render cache key (null when there is no book).
function currentPrerenderKey() {
  if (!book || chapterIndex < 0 || chapterIndex >= book.spine.length) return null;
  return book.path + '#' + book.spine[chapterIndex].id;
}

// Recompute the page table (paged mode only). Async: settles all image loads
// first, then runs the single deterministic pagination pass. If a valid
// background pre-render exists for this chapter (see prerender below), its
// table is consumed instead of recomputing. While it is running, paged mode
// shows NOTHING — #page-display is cleared and the loading animation sits
// centered in the page; the page content appears when the caller positions it
// (goToPage/place) right after this resolves.
async function repaginateNow() {
  if (mode !== 'paged' || !els.content.innerHTML) { pageTops = null; return; }
  const t0 = performance.now();
  pageTops = null;                                       // table stale until recomputed — a page-turn during the wait renders nothing
  if (els.pageDisplay) els.pageDisplay.innerHTML = '';   // no stale page content while rebuilding
  setLoading(true);                                       // loading animation, centered in the page
  try {
    await imagesSettled(els.content, 15000);
    injectImageTokens();              // every block image gets its 1-char token
    applyPagedGrid();                 // integer line grid + viewport shrink (slack margin on #page)
    const key = currentPrerenderKey();
    const hit = key ? prerenderCache.get(key) : null;
    if (hit && hit.epoch === prerenderEpoch && hit.sig === layoutSig()) {
      pageTops = hit.tops;                    // background pre-render for THIS chapter: reuse
      pageCharCuts = hit.cuts;
      pageLineCounts = hit.lineCounts;
      prerenderStats.hits++;
      diag('PAGES n=' + pageTops.length + ' (PRE-CACHED key=' + key +
        ' ms=' + Math.round(performance.now() - t0) + ')');
    } else {
      pageTops = computePageTops();
      if (key && hit) prerenderCache.delete(key);   // stale entry — layout changed
      prerenderStats.computed++;
      diag('PAGES n=' + pageTops.length + ' vh=' + viewport() + ' sh=' + scrollHeight() +
        ' lh=' + measureLineH().toFixed(2) + ' margin=' + marginParam.toFixed(2) +
        ' ms=' + Math.round(performance.now() - t0));
    }
  } finally {
    setLoading(false);
  }
}

// ---------- background pre-pagination of adjacent chapters ----------
// While the reader sits on chapter N, quietly build the paged-mode table for
// N-1 and N+1 against the OFFSCREEN twins #pre-source / #pre-display (same
// .book-content class, same width as the live pair — line wrapping identical).
// The pass is the EXACT code of repaginateNow (tokens -> grid -> greedy
// compute) with els.content/els.pageDisplay swapped for the synchronous
// section; single-threaded, so the swap can never be observed, and is restored
// in finally. Results are cached per book+chapter; repaginateNow's fast path
// consumes a valid entry. Every layout change (font/size/resize/zoom — all
// settle through settleAndSnap) invalidates the cache first, then re-warms.
let prerenderEpoch = 0;
let prerenderSeq = 0;
let prerenderTimer = 0;
const prerenderCache = new Map();   // key -> { epoch, sig, tops, cuts, lineCounts }
const prerenderStats = { scheduled: 0, computed: 0, hits: 0 };

// Anything that can change line wrapping or the viewport height must change
// this string, otherwise a cached table could be stale.
function layoutSig() {
  const cs = getComputedStyle(els.content);
  const lh = getComputedStyle(document.documentElement).getPropertyValue('--body-lh').trim();
  return [cs.fontFamily, cs.fontSize, viewport(), els.page.clientWidth, marginParam, lh].join('|');
}
function invalidatePrerender() {
  prerenderEpoch++;
  prerenderSeq++;                     // cancels any in-flight pre-render run
  if (prerenderTimer) { clearTimeout(prerenderTimer); prerenderTimer = 0; }
  prerenderCache.clear();
  if (els.preSource) els.preSource.innerHTML = '';
  if (els.preDisplay) els.preDisplay.innerHTML = '';
}

// One chapter's HTML through the full pass, measured on the offscreen twins.
// `alive()` reports whether this run is still wanted — a newer schedule, a
// chapter switch or an invalidation flips it and aborts (and discards the
// offscreen DOM below).
async function prerenderChapterHtml(key, html, alive) {
  if (!els.preSource || !els.preDisplay) return;
  const src = els.preSource, disp = els.preDisplay;
  src.innerHTML = html;
  disp.innerHTML = '';
  try {
    await imagesSettled(src, 15000);
    if (!alive()) return;
    const realContent = els.content, realDisplay = els.pageDisplay;
    const savedCuts = pageCharCuts, savedLC = pageLineCounts;
    els.content = src; els.pageDisplay = disp;
    try {
      injectImageTokens();
      applyPagedGrid();
      const tops = computePageTops();
      prerenderCache.set(key, {
        epoch: prerenderEpoch, sig: layoutSig(),
        tops: tops.slice(), cuts: pageCharCuts.slice(), lineCounts: pageLineCounts.slice(),
      });
      prerenderStats.computed++;
      diag('PRERENDER key=' + key + ' pages=' + tops.length);
    } finally {
      els.content = realContent; els.pageDisplay = realDisplay;
      pageCharCuts = savedCuts;
      pageLineCounts = savedLC;
    }
  } finally {
    src.innerHTML = '';
    disp.innerHTML = '';
  }
}

// Warm N-1 / N+1 (if they exist and are not already warm). Deferred so it runs
// AFTER the current chapter's settle/animation has landed; silent — no badge,
// no toast, and the heavy section is short (greedy pass, measured once).
function schedulePrerender() {
  if (!book || mode !== 'paged') return;
  if (prerenderTimer) clearTimeout(prerenderTimer);
  prerenderStats.scheduled++;
  prerenderTimer = setTimeout(async () => {
    prerenderTimer = 0;
    if (!book || mode !== 'paged') return;
    const seq = ++prerenderSeq;      // a NEW run supersedes any still in flight
    const alive = () => seq === prerenderSeq && !!book && mode === 'paged';
    for (const i of [chapterIndex - 1, chapterIndex + 1]) {
      if (!alive() || i < 0 || i >= book.spine.length) continue;
      const key = book.path + '#' + book.spine[i].id;
      const e = prerenderCache.get(key);
      if (e && e.epoch === prerenderEpoch) continue;   // already warm
      try {
        const proc = await getChapterHtml(book.spine[i].id);   // also pre-warms chapterCache
        if (!alive()) continue;
        await prerenderChapterHtml(key, proc.html, alive);
      } catch (err) {
        diag('PRERENDER[' + i + '] failed: ' + (err && err.message || err));
      }
    }
  }, 300);
}

// ---------- display-layer slicing (paged mode) ----------
// The pagination engine counts FILTERED characters: text nodes with a
// non-whitespace value whose parent is not inside sup/sub/small/font/.fn-marker.
// passesFilter is the ONE predicate shared by computePageTops (char counting),
// filteredTextLen (per-block counting) and sliceTextNodes (truncation), so the
// char-offset space stays consistent everywhere.
function passesFilter(n) {
  if (!n.nodeValue || !n.nodeValue.trim()) return false;
  return true;
}
function filteredTextLen(node) {
  if (node.nodeType === 3) return passesFilter(node) ? node.nodeValue.length : 0;
  
  let len = 0;
  const tw = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = tw.nextNode())) {
    if (passesFilter(n)) {
      len += n.nodeValue.length;
    }
  }
  return len;
}

// Empty/slice the filtered text nodes of a cloned block so only chars in
// [lo, hi) (global filtered offsets) remain. Filtered nodes (whitespace,
// sup/sub/small/font/.fn-marker) are left untouched. Cuts are LINE-BOUNDARY
// exact, so the clone re-wraps identically to the source: the overlay shows
// exactly the engine's page-k lines.
function sliceTextNodes(root, lo, hi) {
  // SHOW_ALL: walk elements too, so zero-length inline images can be placed by
  // their char position (acc = filtered chars before the image).
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
  let acc = 0, n;
  const stray = [];
  while ((n = tw.nextNode())) {
    if (n.nodeType === 1) {
      // An image has no chars of its own (block images excepted: their 1-char
      // .img-token sits immediately before them in document order and IS
      // counted in acc). The image belongs to the page whose range [lo, hi)
      // contains its position; outside it is somebody else's page — drop it
      // here (no duplicate, no stray at page end).
      if (n.tagName === 'IMG' && (acc < lo || acc >= hi)) stray.push(n);
      continue;
    }
    if (n.nodeType !== 3) continue;
    if (!passesFilter(n)) continue;
    const start = acc, len = n.nodeValue.length;
    acc += len;
    const a = Math.max(start, lo) - start;
    const b = Math.min(start + len, hi) - start;
    if (b <= a) n.nodeValue = '';
    else if (a > 0 || b < len) n.nodeValue = n.nodeValue.slice(a, b);
  }
  for (const im of stray) im.remove();
  // Drop the elements the slice emptied. An emptied block still paints its box
  // and margins (li margins, an .fn-marker's border), which inflates the
  // measured page height — on a list-heavy chapter (a 335KB TOC <ul>) every
  // page then overflows and pagination degenerates into one-char pages,
  // freezing the reader. Bottom-up, so a shell is gone before its parent is
  // tested. (Generalizes the old .fn-marker-only rule.)
  {
    const all = Array.from(root.querySelectorAll('*'));
    for (let i = all.length - 1; i >= 0; i--) {
      const el = all[i];
      if (el === root) continue;
      // IMG/HR carry no textContent of their own, so the shell test below would
      // delete them even when in range — while cloneFrom() keeps both (probe and
      // display must agree or pagination measures images the overlay then drops).
      // Out-of-range imgs are already gone via the stray pass above; an hr is
      // always kept by cloneFrom. <br> is NOT protected: buildMap gives it no
      // range, so both paths drop it consistently.
      if (el.tagName === 'IMG' || el.tagName === 'HR') continue;
      if (!el.textContent.trim() && !el.querySelector('img,hr')) el.remove();
    }
  }
}

// ---------- overflow-search helpers (computePageTops) ----------
// The per-page overflow search used to rebuild each probe by cloning the
// WHOLE child and slicing it: a single-<ul> 335KB TOC chapter meant ~15 full
// 335KB clones per page — thousands in total, which froze the reader. The
// child DOM is static during pagination (tokens already injected), so
// buildMap() walks it once into a structure carrying local char ranges, and
// cloneFrom() rebuilds only the [lo,hi) survivors. cloneFrom's keep/drop rule
// is the SAME as sliceTextNodes' (sliced text + stray-img drop + emptied-
// element drop), so the probe DOM is layout-identical to the old full-clone
// probe — the cuts are unchanged, the work is not.
function buildMap(src, ctr) {
  if (src.nodeType === 3) {
    const len = passesFilter(src) ? src.nodeValue.length : 0;
    const m = { t: 'text', src, ws: len === 0, len };
    // ONE continuous counter over the whole subtree (sliceTextNodes' TreeWalker
    // does not reset acc per element) — s/e are in that same coordinate space.
    if (!m.ws) { m.s = ctr.v; m.e = ctr.v + len; ctr.v += len; }
    return m;
  }
  if (src.nodeType === 1) {
    const tag = src.tagName;
    if (tag === 'IMG') return { t: 'img', src, acc: ctr.v };
    if (tag === 'HR') return { t: 'hr', src };
    const m = { t: 'elem', src, kids: [] };
    for (const c of src.childNodes) {
      const km = buildMap(c, ctr);
      if (km) m.kids.push(km);
    }
    // Content range [smin, emax) over filtered text + img positions, for the
    // "nothing in [lo,hi)" prune; hasHr: a nested hr is always kept.
    let smin = Infinity, emax = -Infinity, hasHr = false;
    for (const k of m.kids) {
      if (k.t === 'text' && !k.ws) { if (k.s < smin) smin = k.s; if (k.e > emax) emax = k.e; }
      else if (k.t === 'img') { if (k.acc < smin) smin = k.acc; if (k.acc > emax) emax = k.acc; }
      else if (k.t === 'hr') hasHr = true;
      else { if (k.hasHr) hasHr = true; if (k.smin < smin) smin = k.smin; if (k.emax > emax) emax = k.emax; }
    }
    m.smin = smin; m.emax = emax; m.hasHr = hasHr;
    return m;
  }
  return null;
}
function cloneFrom(m, lo, hi) {
  if (!m) return null;
  if (m.t === 'text') {
    if (m.ws) return document.createTextNode(m.src.nodeValue);
    const a = Math.max(m.s, lo) - m.s, b = Math.min(m.e, hi) - m.s;
    if (b <= a) return null;
    return document.createTextNode(m.src.nodeValue.slice(a, b));
  }
  if (m.t === 'img') return (m.acc >= lo && m.acc < hi) ? m.src.cloneNode(false) : null;
  if (m.t === 'hr') return m.src.cloneNode(false);
  if (!m.hasHr && (m.emax < lo || m.smin >= hi)) return null;   // nothing of ours in [lo,hi)
  const parts = [];
  let any = false;
  for (const k of m.kids) {
    const c = cloneFrom(k, lo, hi);
    if (!c) continue;
    parts.push(c);
    // The element survives only if the slice leaves it non-whitespace content
    // (sliceTextNodes drops emptied shells — a ws-only remainder still paints
    // its box/margins/bullet, which would inflate the measured height).
    if (k.t === 'text' ? c.nodeValue.trim() : true) any = true;
  }
  if (!any) return null;
  const el = m.src.cloneNode(false);
  for (const p of parts) el.appendChild(p);
  return el;
}

// Swap page k's slice of the chapter DOM into the #page-display overlay.
// Top-level children are walked in document order with a prefix sum of their
// filtered-char lengths; each child's global range [B, B+len) is compared with
// the page range [pageCharCuts[k], pageCharCuts[k+1]):
//   - fully inside        -> cloneNode(true) whole
//   - len === 0 (hr etc; images carry a 1-char token now) -> assigned by position
//   - spans the cut       -> clone + sliceTextNodes (truncate in place)
function buildDisplay(k) {
  if (!els.pageDisplay) return;
  els.pageDisplay.innerHTML = '';
  if (mode !== 'paged' || !pageCharCuts.length) return;
  const lo = pageCharCuts[k], hi = pageCharCuts[k + 1];
  if (lo === undefined || hi === undefined || hi <= lo) return;
  const kids = els.content.childNodes;
  let acc = 0;
  for (let i = 0; i < kids.length; i++) {
    const child = kids[i];
    const len = filteredTextLen(child);
    const B = acc;
    acc += len;
    if (len === 0) {
      // Non-text block: the engine counts no lines for it; assign by char
      // position (half-open interval — a block starting exactly at the next
      // page's first char belongs to the next page).
      if (B >= lo && B < hi) els.pageDisplay.appendChild(child.cloneNode(true));
      continue;
    }
    if (B >= lo && B + len <= hi) {
      els.pageDisplay.appendChild(child.cloneNode(true));   // fully inside the page
    } else if (B < hi && B + len > lo) {
      if (child.nodeType === 3) {
        // bare top-level text node: slice directly (TreeWalker on a text root
        // visits nothing)
        const a = Math.max(B, lo) - B, b = Math.min(B + len, hi) - B;
        els.pageDisplay.appendChild(document.createTextNode(child.nodeValue.slice(a, b)));
      } else {
        const cl = child.cloneNode(true);
        // sliceTextNodes counts characters LOCAL to the cloned block (its acc
        // starts at 0), so convert the global page range [lo, hi) to block-local
        // [lo - B, hi - B). Passing global offsets here would empty the block.
        sliceTextNodes(cl, lo - B, hi - B);
        els.pageDisplay.appendChild(cl);
      }
    }
  }
}

// First character offset of the line whose lattice top === lineTop, inside one
// text node. Line tops are non-decreasing in char offset (single node = single
// font), so a binary search finds the line start. Whitespace chars can report
// -1 (no rect); a cut landing a whitespace char off is visually equivalent
// (collapsed whitespace renders as nothing).
function firstCharOfLine(node, lineTop, toScroll, lh) {
  const len = node.nodeValue.length;
  const charTop = (j) => {
    const r = document.createRange();
    r.setStart(node, j);
    r.setEnd(node, Math.min(j + 1, len));
    const rects = r.getClientRects();
    for (let i = 0; i < rects.length; i++) {
      if (rects[i].height > 0) return Math.round(toScroll(rects[i].top) - (lh - rects[i].height) / 2);
    }
    return -1;
  };
  let lo = 0, hi = len;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (charTop(mid) >= lineTop) hi = mid; else lo = mid + 1;
  }
  return lo;
}

// Pagination: each chapter is split into as many pages as its content needs
// (no page-count cap). Each page takes the largest leading char range that
// fits the overlay height. The fit test is the real overlay layout: render the
// candidate slice into #page-display and compare its scrollHeight with
// clientHeight (overflow:hidden still reports the full content height via
// scrollHeight).
// The boundary is found GREEDILY over top-level children: append them one by
// one until the slice overflows; the boundary lies inside the overflowing
// child, which is then searched with a few small GALLOPING slice-clones
// (8, 16, 32, ... chars) plus a binary search inside the overflow window —
// a probe never rebuilds the whole child. Page height is monotone in the end
// offset, so this finds the SAME largest fitting end as a full-range binary
// search, at a fraction of the DOM work (a single-<ul> 335KB TOC chapter
// used to cost thousands of full-335KB clones per page and freeze the reader).
// First filtered char at global char offset c (undefined past the end).
function charAtGlobal(c) {
  if (c < 0) return undefined;
  const tw = document.createTreeWalker(els.content, NodeFilter.SHOW_TEXT);
  let acc = 0, n;
  while ((n = tw.nextNode())) {
    if (!passesFilter(n)) continue;
    const len = n.nodeValue.length;
    if (c < acc + len) return n.nodeValue[c - acc];
    acc += len;
  }
  return undefined;
}
// KINSOKU CONTRACT — page boundaries are decided by height alone, in both directions:
// ① The max-fit end E of a page [start, E) is NEVER shortened by punctuation rules —
//    if the content fits, no extra character is split off (no backward pull).
// ② A page MAY start with punctuation IF AND ONLY IF height forces it: i.e. when
//    [start, E+1) overflows and E lands inside a punctuation run (\p{P}: CJK full-width
//    ，。、：；！？""''（）《》 and ASCII .,:;!? etc.). The cut stays at E.
// ③ snapWordStart still protects English words: the boundary is never placed between
//    two adjacent Latin letters (a word start may be pulled LEFT, never a max-fit end).
// ④ A next-page first line that begins with an orphaned punctuation mark is NOT newly
//    introduced by this rule — it is guaranteed absent by "cuts LINE-BOUNDARY exact +
//    same-shape across the full text" (identical content at identical positions cuts
//    identically, so no new orphan appears relative to the raw fit boundary).
// ⑤ snapLineStart moves a cut LEFT only when it lands MID-LINE (both sides of the
//    cut render on the same visual line) — an orphan-prevention pull, not a
//    kinsoku one: the whole split line migrates to the next page instead of being
//    torn after one character. Cuts already at a line boundary are untouched, so
//    ①'s "no backward pull for content that fits" still holds for normal pages;
//    this fires only where scrollHeight probing was blind (inside one line box).
function snapWordStart(c, total) {
  if (c <= 0 || c >= total) return c;
  const tw = document.createTreeWalker(els.content, NodeFilter.SHOW_TEXT);
  let acc = 0, n;
  while ((n = tw.nextNode())) {
    if (!passesFilter(n)) continue;
    const len = n.nodeValue.length;
    if (c < acc + len) {
      const i = c - acc;                       // index of the next page's first char
      if (i > 0 && i < len && /[A-Za-z]/.test(n.nodeValue[i - 1]) && /[A-Za-z]/.test(n.nodeValue[i])) {
        let s = i;
        while (s > 0 && /[A-Za-z]/.test(n.nodeValue[s - 1])) s--;
        return acc + s;                          // word start
      }
      return c;
    }
    acc += len;
  }
  return c;
}

// ---------- line-boundary snap (computePageTops) ----------
// The fit probe measures scrollHeight, which is INSENSITIVE inside one line box:
// adding chars that still wrap onto the current line does not change it, so the
// max-fit end can land MID-LINE. With a tall image eating most of the page this
// produces an orphan-char page — "图" closes one page while "片权利和来源…"
// opens the next (bad1.azw3 ch.7). snapLineStart fixes it: when the chars on
// both sides of a cut render on the SAME visual line, pull the cut back to that
// line's start — the whole line moves to the next page instead of being split.
// Measurement uses Range client rects over the LIVE #page-content, which keeps
// layout in paged mode (visibility:hidden), so no probe clone is needed. Chars
// without a rect (display:none img-token, collapsed ws) report -1; two chars
// count as same-line only when both have rects within 1px (distinct lines are
// ≥ lhInt ≈ 8px apart — the lattice guarantees it).
let rectProbeOk = null;   // lazy: does this DOM implement Range.getClientRects?
function charTopGlobal(c) {
  if (rectProbeOk === null) {
    try { rectProbeOk = typeof document.createRange().getClientRects === 'function'; }
    catch (e) { rectProbeOk = false; }
  }
  // jsdom / headless probes have no layout at all: report "no rect" for every
  // char, which makes snapLineStart a conservative NO-OP there — pagination
  // falls back to exactly the pre-fix cut behavior in those environments.
  if (!rectProbeOk) return -1;
  const tw = document.createTreeWalker(els.content, NodeFilter.SHOW_TEXT);
  let acc = 0, n;
  while ((n = tw.nextNode())) {
    if (!passesFilter(n)) continue;
    const len = n.nodeValue.length;
    if (c < acc + len) {
      const i = c - acc;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, Math.min(i + 1, len));
      const rects = r.getClientRects();
      for (let k = 0; k < rects.length; k++) {
        if (rects[k].height > 0) return rects[k].top;
      }
      return -1;
    }
    acc += len;
  }
  return -1;
}
// Snap cut c to the start of the visual line it splits. Returns c unchanged
// when the cut is already at a line boundary, when either side has no rect
// (token/block edge — conservative: keep the raw cut), or when the line starts
// at `min` (the page's own start — snapping there would stall progress; the
// caller's strict-progress guard owns that case).
function snapLineStart(c, min) {
  if (c <= 0 || c >= undefined) return c;
  const topPrev = charTopGlobal(c - 1);
  if (topPrev < 0) return c;
  const topNext = charTopGlobal(c);
  if (topNext < 0 || Math.abs(topNext - topPrev) >= 1) return c;   // line boundary already
  let s = c - 1;                       // walk back to the line's first rendered char
  while (s > min) {
    const t = charTopGlobal(s - 1);
    if (t < 0 || Math.abs(t - topPrev) >= 1) break;
    s--;
  }
  return s > min ? s : c;
}

function computePageTops() {
  const total = filteredTextLen(els.content);
  if (total === 0) { pageCharCuts = [0, 0]; pageLineCounts = [0]; return [0]; }

  const overlay = els.pageDisplay;
  const fitsH = () => overlay.scrollHeight <= overlay.clientHeight;

  // Top-level children with their global filtered-char ranges. The tree is
  // static during pagination (injectImageTokens already ran in repaginateNow).
  const kids = [];
  {
    let acc = 0;
    for (const child of Array.from(els.content.childNodes)) {
      const len = filteredTextLen(child);
      kids.push({ child, B: acc, len });
      acc += len;
    }
  }

  // Clone child k's slice [gLo, gHi) (global char offsets) into a detached
  // node, layout-identical to the old clone-then-sliceTextNodes probe (same
  // keep/drop rule: sliced text, in-range imgs, emptied shells dropped).
  // Fully-inside and zero-char children clone whole (cheap, exact); a partial
  // slice rebuilds only the survivors via the child's static map, so a probe
  // costs the slice, not the child.
  const kidClone = (k, gLo, gHi) => {
    const lo = gLo - k.B, hi = gHi - k.B;
    if (k.len === 0 || (lo <= 0 && hi >= k.len)) return k.child.cloneNode(true);
    if (k._map === undefined) k._map = buildMap(k.child, { v: 0 });
    // A slice that leaves NO survivor reproduces the old clone+sliceTextNodes
    // result exactly: the emptied ROOT element, still appended (height 0).
    return cloneFrom(k._map, lo, hi) || k.child.cloneNode(false);
  };

  // Largest end in [start, total] whose slice [start, end) fits (end === start
  // when even the first child overflows; the caller maps that to start + 1).
  // The overflowing child is searched with GALLOPING probes (8, 16, 32, ...
  // chars) then a binary search inside the overflow window. A probe costs the
  // slice, not the whole child (kidClone: slice-only rebuild via the static
  // map, whole clone only when the slice spans the child). Same fitsH
  // predicate and same monotonicity, so the cuts are unchanged; only the work
  // is.
  const pageEnd = (start) => {
    overlay.innerHTML = '';
    let end = start;                                   // P(end) holds: empty slice
    for (const k of kids) {
      if (k.len === 0) {
        // Zero-char block (hr, whitespace text): it enters the page once a
        // later boundary fits (buildDisplay rule: B >= lo && B < hi), so just
        // park it in the overlay — it has no boundary of its own to test.
        if (k.B >= start) overlay.appendChild(kidClone(k, start, start + 1));
        continue;
      }
      if (k.B + k.len <= start) continue;              // entirely before the page
      const lo0 = end - k.B;                           // P(lo0) fits: the overlay as-is
      const hi0 = k.len;                               // search [lo0, hi0] in child-local chars
      let lo2 = lo0;
      let hi2 = hi0;
      let step = 8;
      let wholeFits = false;
      for (;;) {
        const x = Math.min(lo2 + step, hi0);
        // Probe with the node the page will actually keep (kidClone): the WHOLE
        // child when the slice spans it (an image block carries its img at
        // acc === len — outside the half-open slice, so a slice probe would
        // measure 0px while buildDisplay renders the 200px image), else the
        // slice — exactly what buildDisplay renders, so the fit predicate
        // measures the page's real content.
        overlay.appendChild(kidClone(k, k.B + lo0, k.B + x));
        const ok = fitsH();
        overlay.lastChild.remove();
        if (ok) {
          if (x === hi0) { wholeFits = true; break; }  // the whole remaining child fits
          lo2 = x;
          step = Math.min(step * 2, hi0 - lo2);
        } else {
          hi2 = x; break;                              // overflow: boundary in (lo2, x]
        }
      }
      if (wholeFits) {
        end = k.B + hi0;
        overlay.appendChild(kidClone(k, start, end));  // leave the child in the overlay
        continue;                                       // keep appending later children
      }
      while (lo2 < hi2) {
        const mid = (lo2 + hi2 + 1) >> 1;
        overlay.appendChild(kidClone(k, k.B + lo0, k.B + mid));
        const ok = fitsH();
        overlay.lastChild.remove();
        if (ok) lo2 = mid; else hi2 = mid - 1;
      }
      end = k.B + lo2;
      if (end > start) overlay.appendChild(kidClone(k, start, end));   // leave the overlay as the page
      break;
    }
    return end;
  };

  const cuts = [0];
  while (cuts[cuts.length - 1] < total) {
    const start = cuts[cuts.length - 1];
    let next = snapWordStart(pageEnd(start), total);                        // max-fit end is final（见下方 kinsoku 契约）
    if (next <= start) next = start + 1;                         // guarantee strict progress (loop must terminate)
    // MID-LINE ORPHAN FIX: pageEnd()'s scrollHeight probe cannot tell "last char
    // of a line" from "any char of that same line", so the max-fit end may land
    // mid-line — with a tall image eating most of the page this leaves an
    // orphan-char page (bad1.azw3 ch.7: 「图」 ended one page, 「片权利和来源…」
    // opened the next). snapLineStart pulls such a cut back to its line's start;
    // min=start guarantees it never snaps to the page start itself (strict
    // progress above already owns that case), so `next > start` still holds.
    next = snapLineStart(next, start);
    if (next <= start) next = Math.min(total, start + 1);        // belt-and-braces re-guard
    cuts.push(next);
  }

  pageCharCuts = cuts;
  // One entry PER PAGE (pages = cuts.length - 1) — pageTops.length IS the UI
  // page count (pageCount()), and pageLineCounts must match it (invariant
  // documented at the declarations). Returning cuts.length entries here would
  // advertise one phantom final page that buildDisplay renders blank.
  pageLineCounts = cuts.slice(0, -1).map(() => 0);
  return cuts.slice(0, -1).map(() => 0); // paged mode: #page.scrollTop is always 0
}

// THE "reading position -> page" mapping: the page (index) whose range
// [pageCharCuts[k], pageCharCuts[k+1]) CONTAINS the filtered-char offset
// (clamped to the last page). The char space is layout-independent, so this
// is the stable identity of a reading position across a re-pagination —
// used by anchor jumps and by restoring the position after a layout change.
function pageAtFilteredOffset(off) {
  if (!pageCharCuts || pageCharCuts.length < 2) return 0;
  let k = 0, hi = pageCharCuts.length - 2;
  while (k < hi) {
    const mid = (k + hi + 1) >> 1;
    if (pageCharCuts[mid] <= off) k = mid; else hi = mid - 1;
  }
  return Math.max(0, Math.min(pageCount() - 1, k));
}

// Page index whose window contains scroll offset st (binary search over the table).
function pageIndexAt(st) {
  if (!pageTops || !pageTops.length) return 0;
  let lo = 0, hi = pageTops.length - 1, ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pageTops[mid] <= st + 2) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}


// navigate to an exact page index — paged mode: page-table lookup (top of page
// IS a real line start); scroll mode / no table: uniform viewport grid fallback.
// restore=true marks a NON-reading pass (re-pagination applying the position,
// interim keep-in-view during a resize): it displays the page WITHOUT moving
// the absolute reading position — re-anchoring there would drift the position
// on every layout change.
function goToPage(idx, restore) {
  const pc = pageCount();
  curPage = Math.max(0, Math.min(pc - 1, Math.round(idx)));
  if (mode === 'paged' && pageTops && pageTops.length) {
    // Overlay display: #page itself never scrolls (scrollTop stays 0); the
    // #page-display overlay holds exactly page curPage's slice — its first
    // line to its last line, nothing from adjacent pages.
    els.page.scrollTop = 0;
    buildDisplay(curPage);
  } else {
    const vh = viewport(), sh = scrollHeight();
    els.page.scrollTop = Math.min(curPage * vh, Math.max(0, sh - vh));
  }
  // A READING action navigates to a page -> that page's first line (char
  // space) becomes the absolute reading position.
  if (!restore) setReadingPos(pageCharCuts && pageCharCuts.length > curPage + 1 ? pageCharCuts[curPage] : null);
  updateUI();   // keep the page indicator in sync on every path
}

// ---------- e-ink pixel flip (page-turn transition) ----------
// Simulates an e-paper refresh: capture the current screen, apply the page
// change, capture the new screen, then let every "e-ink pixel" (a small cell)
// flip from old to new with a random start time — like real e-ink rewrites.
const INK_CELL = 8;         // one e-ink pixel = 8 CSS px (chunkier → more visible)
const INK_FLIP_MS = 560;   // per-cell transition duration (slow, like a real panel rewrite)
const INK_SPREAD_MS = 1200; // random spread of cell start times → total ~1.8s
let inkBusy = false;
// NOTE: there is deliberately NO cached "last frame" — chapter switches, book
// changes, size/theme/light changes all invalidate a cache, so every flip
// captures the CURRENT screen as its old frame (a stale cache once made flips
// roll back to a long-ago screenshot, e.g. the previous book).
function inkOverlay() {
  let c = document.getElementById('ink-overlay');
  if (!c) {
    c = document.createElement('canvas');
    c.id = 'ink-overlay';
    c.style.cssText = 'position:fixed;z-index:56;pointer-events:none;visibility:hidden;';
    document.body.appendChild(c);
  }
  const r = els.reader.getBoundingClientRect();
  c.style.left = r.left + 'px';
  c.style.top = r.top + 'px';
  c.style.width = r.width + 'px';
  c.style.height = r.height + 'px';
  c.width = Math.max(2, Math.round(r.width));
  c.height = Math.max(2, Math.round(r.height));
  c._rect = { left: r.left, top: r.top, w: r.width, h: r.height };
  return c;
}
function captureScreen() {
  return new Promise((resolve, reject) => {
    if (!window.reader || !window.reader.captureScreen) return reject(new Error('no capture API'));
    window.reader.captureScreen().then((url) => {
      if (!url) return reject(new Error('capture failed'));
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('image load failed'));
      im.src = url;
    }).catch(reject);
  });
}
// inkFlip(mutate): run the page change under an e-ink pixel transition.
async function inkFlip(mutate) {
  if (inkBusy) { mutate(); return; }
  inkBusy = true;
  const c = inkOverlay();
  const ctx = c.getContext('2d');
  const R = c._rect, W = c.width, H = c.height;
  let applied = false;
  try {
    // 1) capture the CURRENT screen and show it immediately (covers the DOM
    //    change; a live capture — never a cache — so it can't be stale)
    const oldFrame = await captureScreen();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(oldFrame, R.left, R.top, R.w, R.h, 0, 0, W, H);
    c.style.visibility = 'visible';
    await new Promise(r => setTimeout(r, 30));   // let the frame paint (setTimeout: also fires when the window is in the background, unlike rAF)
    // 2) apply the real change, then capture the new frame
    mutate();
    applied = true;
    updateUI();
    let newFrame = null;
    try { newFrame = await captureScreen(); } catch (e) { newFrame = null; }
    if (!newFrame) { c.style.visibility = 'hidden'; return; }
    // 3) sample both frames down to cell resolution (per-cell average color)
    const cols = Math.max(1, Math.round(W / INK_CELL));
    const rows = Math.max(1, Math.round(H / INK_CELL));
    const samp = document.createElement('canvas');
    samp.width = cols; samp.height = rows;
    const sctx = samp.getContext('2d', { willReadFrequently: true });
    const sample = (img) => {
      sctx.drawImage(img, R.left, R.top, R.w, R.h, 0, 0, cols, rows);
      return sctx.getImageData(0, 0, cols, rows).data;
    };
    const oPx = sample(oldFrame);
    const nPx = sample(newFrame);
    // 4) animate: each cell flips old→new with a random start time
    const n = cols * rows;
    const start = new Float32Array(n);
    const span = Math.max(1, INK_SPREAD_MS - INK_FLIP_MS);
    for (let i = 0; i < n; i++) start[i] = Math.random() * span;
    const out = document.createElement('canvas');
    out.width = cols; out.height = rows;
    const octx = out.getContext('2d');
    const img = octx.createImageData(cols, rows);
    const TOTAL = INK_SPREAD_MS + INK_FLIP_MS;
    const t0 = performance.now();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      c.style.visibility = 'hidden';
      inkBusy = false;
    };
    const step = () => {
      if (done) return;
      const t = performance.now() - t0;
      for (let i = 0; i < n; i++) {
        let p = (t - start[i]) / INK_FLIP_MS;
        p = p < 0 ? 0 : (p > 1 ? 1 : p);
        const i4 = i * 4;
        img.data[i4]     = oPx[i4]     + (nPx[i4]     - oPx[i4])     * p;
        img.data[i4 + 1] = oPx[i4 + 1] + (nPx[i4 + 1] - oPx[i4 + 1]) * p;
        img.data[i4 + 2] = oPx[i4 + 2] + (nPx[i4 + 2] - oPx[i4 + 2]) * p;
      }
      octx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(out, 0, 0, W, H);
      if (t < TOTAL) setTimeout(step, 16);   // setTimeout loop: keeps running when rAF is throttled (background window)
      else finish();
    };
    step();
  } catch (e) {
    c.style.visibility = 'hidden';
    inkBusy = false;
    diag('inkFlip: ' + (e && e.message || e));
    if (!applied) mutate();   // effect failed — apply the change directly
  }
}

// place(target): target is a FRACTION of the chapter [0,1] or 'bottom' (both modes).
// In paged mode the fraction is mapped to the nearest page; the page is then
// snapped to a whole viewport so pages always equal the window height.
function place(target) {
  const vh = viewport(), sh = scrollHeight();
  if (mode === 'paged') {
    const pc = pageCount();
    const frac = target === 'bottom' ? 1 : Math.max(0, Math.min(1, +target || 0));
    goToPage(Math.round(frac * (pc - 1)));
  } else {
    if (target === 'bottom') els.page.scrollTop = sh;
    else {
      const frac = Math.max(0, Math.min(1, +target || 0));
      els.page.scrollTop = Math.round(frac * Math.max(0, sh - vh));
    }
  }
}

async function loadChapter(i, target) {
  if (!book) return;
  i = Math.max(0, Math.min(book.spine.length - 1, i));
  busy = true;
  try {
    const proc = await getChapterHtml(book.spine[i].id);
    chapterIndex = i;
    activeFootnotes = proc.footnotes || {};
    closeFnPanel();
    await render(proc.html, target === undefined ? 0 : target);
  } catch (e) {
    diag('loadChapter[' + i + '] failed: ' + (e && e.message || e));
    toast(i18n.t('toast.loadFailed', e.message));
  } finally {
    busy = false;
    updateUI();
  }
}

function updateUI() {
  if (!book) return;
  const total = book.spine.length || 1;
  let inFrac;
  if (mode === 'paged') {
    const pc = pageCount();
    els.indicator.textContent = i18n.t('page.of', curPage + 1, pc);
    inFrac = pc > 1 ? curPage / (pc - 1) : 1;
  } else {
    const sh = scrollHeight(), vh = viewport();
    els.indicator.textContent = (chapterIndex + 1) + ' / ' + total;
    inFrac = sh > vh ? Math.min(1, els.page.scrollTop / (sh - vh)) : 1;
  }
  const overall = (chapterIndex + inFrac) / total;
  els.progressFill.style.width = (overall * 100).toFixed(1) + '%';
}

// ---------- navigation ----------
function nextPage() {
  if (busy || !book) return;
  if (mode === 'paged') {
    // Overlay display: curPage is the single source of truth (#page.scrollTop
    // stays 0), so a turn is simply index + 1.
    const np = curPage + 1;
    if (np < pageCount()) inkFlip(() => goToPage(np));
    else if (chapterIndex < book.spine.length - 1) loadChapter(chapterIndex + 1, 0);
    else toast(i18n.t('toast.lastPage'));
  } else {
    if (!atBottom()) {
      els.page.scrollTop = Math.min(scrollHeight(), els.page.scrollTop + (viewport() - Math.min(80, Math.round(viewport() * 0.12))));
    } else if (chapterIndex < book.spine.length - 1) {
      loadChapter(chapterIndex + 1, 0);
    } else {
      toast(i18n.t('toast.lastPage'));
    }
  }
  updateUI();
  schedulePosSave();
}

function prevPage() {
  if (busy || !book) return;
  if (mode === 'paged') {
    // Overlay display: curPage is the single source of truth; a turn back is
    // simply index - 1. (The old unsnapped-snap-up path is gone: scrollTop no
    // longer carries position in paged mode.)
    if (curPage > 0) inkFlip(() => goToPage(curPage - 1));
    else if (chapterIndex > 0) loadChapter(chapterIndex - 1, 'bottom');
    else { els.page.scrollTop = 0; updateUI(); }
  } else {
    if (!atTop()) {
      els.page.scrollTop = Math.max(0, els.page.scrollTop - (viewport() - Math.min(80, Math.round(viewport() * 0.12))));
    } else if (chapterIndex > 0) {
      loadChapter(chapterIndex - 1, 'bottom');
    } else {
      els.page.scrollTop = 0;
    }
  }
  updateUI();
  schedulePosSave();
}

// ---------- screen tap zones (the bottom toolbar is gone) ----------
// TAP ON THE E-PAPER: in the BOTTOM 2/3 of the reader screen, the RIGHT half
// turns to the NEXT page and the LEFT half to the PREVIOUS page; the top 1/3
// reveals the top bar (it never turns a page). Pure decision function
// (fractions of the screen rect) — unit-tested in tests/nav.test.js without
// layout.
function screenTap(x, y) {
  if (y < 1 / 3) return 'topbar';
  return x < 0.5 ? 'prev' : 'next';
}

// ---------- top bar overlay: hidden by default, revealed by a tap in the top
// 1/3, auto-hides after 5s of no interaction. It COVERS the main display area
// (position:absolute, opaque paper, below the e-paper inset-frame layer), so
// revealing it never reflows the page. While ANY of the three same-slot panels
// (light / size / settings) is open the bar must STAY (the panel sits under it
// and the user expects it while adjusting) — so the idle check re-arms instead
// of hiding until every panel closes. ----------
let topbarTimer = null;
function showTopbar() {
  els.topbar.classList.add('visible');
  clearTimeout(topbarTimer);
  topbarTimer = setTimeout(maybeHideTopbar, 5000);   // 5s of no interaction -> hide
}
function anyPanelOpen() {   // one of the three same-slot panels is open — DOM truth (hidden class)
  return !els.lightPanel.classList.contains('hidden')
      || !els.sizePanel.classList.contains('hidden')
      || !els.settingsPanel.classList.contains('hidden');
}
function maybeHideTopbar() {
  // A panel is open -> keep the bar; re-check 5s later (so it hides on the next
  // idle tick after the LAST panel closes — same rhythm as before for size).
  if (anyPanelOpen()) {
    topbarTimer = setTimeout(maybeHideTopbar, 5000);
    return;
  }
  hideTopbar();
}
function hideTopbar() {
  clearTimeout(topbarTimer);
  topbarTimer = null;
  els.topbar.classList.remove('visible');
}

// ---------- filepos navigation ----------
function posToChapter(pos) {
  let idx = 0;
  for (let i = 0; i < book.spine.length; i++) {
    if (book.spine[i].start <= pos) idx = i; else break;
  }
  return idx;
}

async function gotoFilepos(pos) {
  if (!book) return;
  const idx = posToChapter(pos);
  const ch = book.spine[idx];
  const span = ch.end - ch.start;
  const frac = span > 0 ? Math.max(0, Math.min(1, (pos - ch.start) / span)) : 0;
  busy = true;
  chapterIndex = idx;
  try {
    // Main returns a visible-text anchor extracted at the EXACT filepos offset
    // (a byte-fraction of the chapter is not a reliable visual proxy); the
    // renderer locates it in the DOM and scrolls it to the page top.
    const res = await window.reader.getChapter(ch.id, pos);
    if (!res || !res.ok) throw new Error((res && res.error) || i18n.t('err.loadChapter'));
    const proc = preprocess(res.html);
    activeFootnotes = proc.footnotes || {};
    closeFnPanel();
    if (res.anchor) pendingAnchor = { text: res.anchor, before: res.anchorBefore || '', hint: res.hint || 0 };
    await render(proc.html, res.anchor ? 'anchor' : frac, frac);
  } catch (e) {
    diag('gotoFilepos failed: ' + (e && e.message || e));
    toast(i18n.t('toast.jumpFailed', e.message));
  } finally {
    busy = false;
    updateUI();
    schedulePosSave();
  }
}

// ---------- kindle: href navigation (KF8 books) ----------
// resolveHref maps a `kindle:` TOC/in-content href to { id, selector }. Load
// that spine chapter, then position the rendered DOM at the selector: paged
// mode via the filtered-char page table (the same space scrollToAnchor uses —
// pageTops is a zero placeholder there), scroll mode via the pixel path.
// A miss falls back to the chapter start (where render(html, 0) already sat).
async function gotoHref(href) {
  if (!book || busy) return;
  let res = null;
  try { res = await window.reader.resolveHref(href); } catch (e) { /* ignore */ }
  if (!res || !res.ok || res.id == null) {
    diag('gotoHref unresolved: ' + href);
    toast(i18n.t('toast.tocNotFound'));
    return;
  }
  const id = String(res.id);
  let idx = -1;
  for (let i = 0; i < book.spine.length; i++) {
    if (String(book.spine[i].id) === id) { idx = i; break; }
  }
  if (idx < 0) { diag('gotoHref: chapter not in spine: ' + id); toast(i18n.t('toast.tocNotFound')); return; }
  busy = true;
  try {
    const proc = await getChapterHtml(id);
    chapterIndex = idx;
    activeFootnotes = proc.footnotes || {};
    closeFnPanel();
    // Lay out the whole chapter first (repaginateNow inside render), then
    // reposition below — both land before paint, so there is no visible jump.
    await render(proc.html, 0);
    let node = null;
    if (res.selector) { try { node = els.content.querySelector(res.selector); } catch (e) { node = null; } }
    if (!node) { toast(i18n.t('toast.targetNotFound')); return; }   // render already placed at chapter start
    if (mode === 'paged') {
      // filteredOffsetAt only matches TEXT nodes — descend an element to its
      // first text node (the visual start of the target).
      let t = node;
      if (t.nodeType !== 3) {
        const tw = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
        t = tw.nextNode();
      }
      if (!t || !passesFilter(t)) { toast(i18n.t('toast.targetNotFound')); return; }
      const foff = filteredOffsetAt(t, 0);
      curPage = pageAtFilteredOffset(foff);
      setReadingPos(foff);   // a jump: the exact target becomes the absolute reading position
      els.page.scrollTop = 0;
      buildDisplay(curPage);
      diag('GOTO-HREF foff=' + foff + ' pg=' + curPage);
    } else {
      const range = document.createRange();
      range.setStart(node, 0);
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.top === 0 && rect.bottom === 0)) { toast(i18n.t('toast.targetNotFound')); return; }
      const pageRect = els.page.getBoundingClientRect();
      const absTop = Math.max(0, rect.top - pageRect.top + els.page.scrollTop);
      const vh = viewport(), sh = scrollHeight();
      let top, pIdx;
      if (pageTops && pageTops.length) {
        pIdx = pageIndexAt(absTop);
        top = pageTops[pIdx];
      } else {
        top = Math.min(Math.floor(absTop / vh) * vh, Math.max(0, sh - vh));
        pIdx = vh > 0 ? Math.floor(top / vh) : 0;
      }
      curPage = Math.max(0, Math.min(pageCount() - 1, pIdx));
      els.page.scrollTop = top;
      diag('GOTO-HREF absTop=' + Math.round(absTop) + ' top=' + Math.round(top) + ' pg=' + curPage);
    }
  } catch (e) {
    diag('gotoHref failed: ' + (e && e.message || e));
    toast(i18n.t('toast.jumpFailed', e.message));
  } finally {
    busy = false;
    updateUI();
    schedulePosSave();
  }
}

// ---------- TOC ----------
// The hierarchy lives in the TOC CHAPTER: nested <ul><li> where each <li>
// carries a <a href="filepos:..."> and (for parent entries) a nested <ul>.
// book.toc (MOBI header) is flat and often empty — merged in as root leaves.
function extractTocTree(html) {
  const roots = [];
  if (!html) return roots;
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const isFilepos = (a) => a && a.tagName === 'A' && /^filepos:/i.test(a.getAttribute('href') || '');
    const walk = (ul, out) => {
      for (const li of ul.children) {
        if (li.tagName !== 'LI') continue;
        // direct-child link first; tolerate a link wrapped in inline markup —
        // but never take a link that belongs to a nested <ul> (that is a child)
        let a = null;
        for (const c of li.children) if (isFilepos(c)) { a = c; break; }
        if (!a) {
          const nested = [...li.children].filter((c) => c.tagName === 'UL');
          for (const x of li.querySelectorAll('a')) {
            if (!isFilepos(x) || nested.some((u) => u.contains(x))) continue;
            a = x; break;
          }
        }
        if (!a) continue;                     // e.g. stray empty <li> — drop
        const m = /filepos:(\d+)/.exec(a.getAttribute('href') || '');
        const label = (a.textContent || '').trim();
        if (!label) continue;
        const node = { label, pos: m ? parseInt(m[1], 10) : 0, children: [] };
        const sub = [...li.children].find((c) => c.tagName === 'UL');
        if (sub) walk(sub, node.children);
        out.push(node);
      }
    };
    // top-level lists only (nested ones are reached by walk())
    for (const ul of doc.querySelectorAll('ul')) {
      if (ul.parentElement && ul.parentElement.closest('ul')) continue;
      walk(ul, roots);
    }
  } catch (e) { /* ignore */ }
  return roots;
}

// Flat fallback for books whose TOC chapter has no nested <ul> structure.
function extractFileposLinks(html) {
  const out = [];
  if (!html) return out;
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    for (const a of doc.querySelectorAll('a[href^="filepos:"]')) {
      const m = /filepos:(\d+)/.exec(a.getAttribute('href') || '');
      const label = (a.textContent || '').trim();
      if (m && label) out.push({ label, pos: parseInt(m[1], 10) });
    }
  } catch (e) { /* ignore */ }
  return out;
}

async function buildToc() {
  const seen = new Set();
  const dedupe = (nodes) => {
    const out = [];
    for (const n of (nodes || [])) {
      if (!n.label || !(n.pos > 0)) continue;
      const k = n.pos + '|' + n.label;
      if (seen.has(k)) continue;
      seen.add(k);
      n.children = dedupe(n.children);
      out.push(n);
    }
    return out;
  };

  // Enrich from the first couple of chapters (usually the TOC page); keep the
  // richest one — nav-only pages ("Next | Previous") have <3 links.
  let tree = [];
  for (const idx of [0, 1, 2]) {
    if (idx >= book.spine.length) break;
    try {
      const proc = await getChapterHtml(book.spine[idx].id);
      const t = extractTocTree(proc.html);
      if (t.length > tree.length) tree = t;
      if (t.length >= 3) break;
    } catch (e) { /* ignore */ }
  }
  tree = dedupe(tree);

  // Flat MOBI-header entries not already in the tree → root-level leaves.
  for (const t of (book.toc || [])) {
    if (/^kindle:/.test(t.href || '')) {
      // KF8 entry: no filepos to filter on — keep it as { label, href },
      // deduped by the href itself.
      const k = 'href|' + t.href;
      if (t.label && !seen.has(k)) {
        seen.add(k);
        tree.push({ label: t.label, href: t.href, children: [] });
      }
      continue;
    }
    const m = /filepos:(\d+)/.exec(t.href || '');
    const pos = m ? parseInt(m[1], 10) : 0;
    if (t.label && pos > 0 && !seen.has(pos + '|' + t.label)) {
      seen.add(pos + '|' + t.label);
      tree.push({ label: t.label, pos, children: [] });
    }
  }

  // filepos is monotonically increasing in a real book — sorting each level
  // restores printed order (and keeps flat books' order as before). kindle:
  // entries carry no pos; treat them as 0 so the stable sort preserves their
  // header order (legacy entries all have pos > 0, behavior unchanged).
  const sortByPos = (nodes) => {
    nodes.sort((a, b) => (a.pos || 0) - (b.pos || 0));
    nodes.forEach((n) => sortByPos(n.children));
  };
  if (tree.length) sortByPos(tree);
  return tree;
}

const TOC_BASE_PAD = 18;   // px, matches .toc-item padding
const TOC_INDENT = 14;     // px per nesting level
function renderToc(items) {
  els.tocList.innerHTML = '';
  if (!items.length) {
    els.tocList.innerHTML = '<div class="toc-empty">' + i18n.t('toc.empty') + '</div>';
    return;
  }
  const frag = document.createDocumentFragment();
  const renderNode = (node, depth) => {
    const b = document.createElement('button');
    b.className = 'toc-item';
    b.dataset.depth = String(depth);
    b.style.paddingLeft = (TOC_BASE_PAD + Math.min(depth, 6) * TOC_INDENT) + 'px';
    const s = document.createElement('span');
    s.textContent = node.label;
    if (typeof node.href === 'string' && /^kindle:/.test(node.href)) {
      // KF8 entry: no filepos number to show — jump via resolveHref.
      b.appendChild(s);
      b.addEventListener('click', () => { closeToc(); gotoHref(node.href); });
    } else {
      const p = document.createElement('span');
      p.className = 'toc-pos';
      p.textContent = String(node.pos);
      b.appendChild(s); b.appendChild(p);
      b.addEventListener('click', () => { closeToc(); gotoFilepos(node.pos); });
    }
    frag.appendChild(b);
    (node.children || []).forEach((c) => renderNode(c, depth + 1));
  };
  (items || []).forEach((it) => renderNode(it, 0));
  els.tocList.appendChild(frag);
}

function toggleToc() { els.tocDrawer.classList.toggle('hidden'); }
function closeToc() { els.tocDrawer.classList.add('hidden'); }

// ---------- footnotes (shown on the current page, not at the chapter end) ----------
function showFootnote(num) {
  const html = activeFootnotes[num];
  if (!html || !els.fnPanel) return;
  activeFn = num;
  els.fnNum.textContent = i18n.t('footnote.num', num);
  els.fnBody.innerHTML = html;
  els.fnPanel.classList.remove('hidden');
  const prev = els.content.querySelector('.fn-marker.active');
  if (prev) prev.classList.remove('active');
  const mk = els.content.querySelector('.fn-marker[data-fn="' + num + '"]');
  if (mk) mk.classList.add('active');
}
function closeFnPanel() {
  activeFn = 0;
  if (els.fnPanel) els.fnPanel.classList.add('hidden');
  const prev = els.content && els.content.querySelector('.fn-marker.active');
  if (prev) prev.classList.remove('active');
}

// ---------- themes ----------
const THEME_ICONS = {
  paper: '<svg class="theme-icon" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 6 H28 L36 14 V42 H14 Z"/><path d="M28 6 V14 H36"/><path d="M19 24 H31"/><path d="M19 30 H31"/><path d="M19 36 H27"/></svg>',
  eink: '<svg class="theme-icon" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="24" cy="24" r="7"/><path d="M24 5 V11"/><path d="M24 37 V43"/><path d="M7 24 H13"/><path d="M37 24 H43"/><path d="M33.2 14.8 L37.4 10.6"/><path d="M14.8 14.8 L10.6 10.6"/><path d="M33.2 33.2 L37.4 37.4"/><path d="M14.8 33.2 L10.6 37.4"/></svg>',
  night: '<svg class="theme-icon" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M42 25.6 A18 18 0 1 1 22.4 6 A14 14 0 0 0 42 25.6 Z"/></svg>',
};
const THEMES = [
  { id: 'paper', icon: THEME_ICONS.paper, nameKey: 'theme.paper' },
  { id: 'eink', icon: THEME_ICONS.eink, nameKey: 'theme.eink' },
  { id: 'night', icon: THEME_ICONS.night, nameKey: 'theme.night' },
];
let themeIdx = 0;
try { themeIdx = Math.max(0, THEMES.findIndex(t => t.id === (document.documentElement.dataset.theme || 'paper'))); } catch (e) {}
function applyTheme() {
  const t = THEMES[themeIdx];
  document.documentElement.dataset.theme = t.id;
  try { localStorage.setItem('pw-theme', t.id); } catch (e) {}
  els.btnTheme.innerHTML = t.icon; els.btnTheme.title = i18n.t('theme.toggle');
  els.btnThemeLib.innerHTML = t.icon; els.btnThemeLib.title = i18n.t('theme.toggle');
}
function cycleTheme() {
  themeIdx = (themeIdx + 1) % THEMES.length;
  applyTheme();
  toast(i18n.t('toast.theme', i18n.t(THEMES[themeIdx].nameKey)), 1600);
}

// ---------- fonts (宋 / 楷 / 黑) ----------
const FONTS = [
  { id: 'song', icon: '宋', nameKey: 'font.song' },
  { id: 'kai',  icon: '楷', nameKey: 'font.kai' },
  { id: 'hei',  icon: '黑', nameKey: 'font.hei' },
];
let fontIdx = 0;
try { fontIdx = Math.max(0, FONTS.findIndex(f => f.id === (document.documentElement.dataset.font || 'song'))); } catch (e) {}
function applyFont() {
  const f = FONTS[fontIdx];
  document.documentElement.dataset.font = f.id;
  try { localStorage.setItem('pw-font', f.id); } catch (e) {}
  const label = i18n.t('font.toggleCurrent', i18n.t(f.nameKey));
  els.btnFont.textContent = f.icon; els.btnFont.title = label;
}
async function cycleFont() {
  fontIdx = (fontIdx + 1) % FONTS.length;
  applyFont();
  applyWeight();   // re-anchor the stored weight level to the new font's baseline (hei starts shadow-free)
  if (book) await repaginate();   // font metrics changed: rebuild the page table
  toast(i18n.t('toast.font', i18n.t(FONTS[fontIdx].nameKey)), 1600);
}

// ---------- front light (PaperWhite backlight simulation) ----------
function lightLevel() {
  let b = 80;
  try { const v = parseInt(localStorage.getItem('pw-light'), 10); if (!isNaN(v)) b = v; } catch (e) {}
  return Math.max(0, Math.min(100, b));
}
function applyLight(b) {
  const level = (typeof b === 'number') ? b : lightLevel();
  els.lightVeil.style.opacity = String(0.82 * (1 - level / 100));
  els.lightPct.textContent = level + '%';
  els.lightSlider.value = level;
}
const LIGHT_STEP = 5;   // the − / + buttons move exactly one step (5%), like the size/weight rows
function lightStepBy(delta) {
  let v = (parseInt(els.lightSlider.value, 10) || 0) + delta;
  if (v < 0) v = 0;
  if (v > 100) v = 100;
  applyLight(v);
  try { localStorage.setItem('pw-light', String(v)); } catch (e) {}   // persist the level
}
function toggleLightPanel() {
  if (els.lightPanel.classList.contains('hidden')) openPanel('light');
  else closePanels();
}

// ---------- base font size (Aa panel) — 14 discrete STEPS, not a px slider ----------
// L1=50%, L5=100%, L14=200% of the 17.9px base (--content-base); intermediate
// steps are linear within each segment (L1-L5: +12.5%/step, L5-L14: +100/9%/step).
// The STEP NUMBER is the persisted state (pw-size) — layout-independent, like
// the reading position. Legacy px values (pre-steps format) migrate to the
// NEAREST step.
const SIZE_DEFAULT = 17.9;            // px at L5 (100%) — matches the CSS --content-base default
const SIZE_LEVELS = 14;
const SIZE_DEFAULT_LEVEL = 5;         // L5 = 100%
let sizeDrag = false;                 // true while the slider is being dragged: defer settle
let settleTimer = 0;                  // debounced full re-settle (window resize)
function sizePctForLevel(n) {
  n = Math.round(n);
  if (n < 1) n = 1;
  if (n > SIZE_LEVELS) n = SIZE_LEVELS;
  if (n <= SIZE_DEFAULT_LEVEL) return 50 + (n - 1) * 12.5;            // L1=50% … L5=100%
  return 100 + (n - SIZE_DEFAULT_LEVEL) * (100 / (SIZE_LEVELS - SIZE_DEFAULT_LEVEL));  // L5=100% … L14=200%
}
function sizeLevelForPct(pct) {
  let best = 1, bestD = Infinity;
  for (let n = 1; n <= SIZE_LEVELS; n++) {
    const d = Math.abs(sizePctForLevel(n) - pct);
    if (d < bestD) { bestD = d; best = n; }
  }
  return best;
}
function sizeLevel() {   // current step from storage; legacy px migrates to the nearest step
  try {
    const v = parseFloat(localStorage.getItem('pw-size'));
    if (!isNaN(v) && v > 0) {
      if (v <= SIZE_LEVELS) return Math.round(v);                       // new format: step
      return sizeLevelForPct((v / SIZE_DEFAULT) * 100);                // old format: px
    }
  } catch (e) {}
  return SIZE_DEFAULT_LEVEL;
}
function applySize(levelOrPx) {   // explicit value: a step (1-14) or a legacy px (>14); omitted: stored step
  let n;
  if (levelOrPx == null) n = sizeLevel();
  else {
    const v = parseFloat(levelOrPx);
    n = (v > SIZE_LEVELS) ? sizeLevelForPct((v / SIZE_DEFAULT) * 100)  // legacy px -> nearest step
                          : Math.round(v);
  }
  if (n < 1) n = 1;
  if (n > SIZE_LEVELS) n = SIZE_LEVELS;
  const pct = sizePctForLevel(n);
  document.documentElement.style.setProperty('--content-base', (SIZE_DEFAULT * pct / 100) + 'px');
  els.sizePct.textContent = String(n);   // show the STEP only — not the percent
  els.sizeSlider.value = n;
  return n;
}
// ---------- font weight (Aa panel) — 5 discrete STEPS, same semantics as size ----------
// Song/Hei now use Source Han Serif/Sans (Noto CJK), which ship REAL weights
// (7 static faces 200..900, or the variable font's wght 250–900 axis) — so
// their ladder is a plain real-weight ladder, NO pseudo-bold:
//   L1 = 400 (unmodified)   L2 = 500   L3 = 600   L4 = 700   L5 = 900
// Kai has no equivalent (no Source Han Kaiti exists; KaiTi ships only
// 400/700), so it keeps its current pseudo-bold glow ladder:
//   L1 = 400 + none   L2..L4 = 400 + .8/1.6/2.4px   L5 = 700 + 3.2px
// "100%" (L1) is each font's UNMODIFIED look. Switching fonts re-applies
// the stored level, re-resolved against the new font's ladder.
// The STEP NUMBER is the persisted state (pw-weight) and what the label
// shows. Weight changes do not alter glyph advance width, so — unlike a
// size change — no re-pagination is needed.
const WEIGHT_LEVELS = 5;
const WEIGHT_DEFAULT_LEVEL = 1;    // L1 = the unmodified look: opening the app never changes it
const REAL_WEIGHT_LADDER = [400, 500, 600, 700, 900];   // song/hei: Source Han's real faces
function weightFontForLevel(n) {
  n = Math.round(n);
  if (n < 1) n = 1;
  if (n > WEIGHT_LEVELS) n = WEIGHT_LEVELS;
  const f = document.documentElement.dataset.font;
  return (f === 'kai') ? (n >= WEIGHT_LEVELS ? 700 : 400)   // kai: only 400 + real bold
                       : REAL_WEIGHT_LADDER[n - 1];          // song/hei: real weight faces
}
function weightShadowForLevel(n) {
  n = Math.round(n);
  if (n < 1) n = 1;
  if (n > WEIGHT_LEVELS) n = WEIGHT_LEVELS;
  if (document.documentElement.dataset.font !== 'kai') return 0;   // real weights — no pseudo-bold
  // kai only: +.8px per step from a 0 (shadow-free) baseline, rounded to
  // kill float noise (0.8+0.8+0.8 = 2.4000000000000004 otherwise).
  return Math.round((n - 1) * 0.8 * 10) / 10;
}
function weightLevel() {   // current step from storage (new feature: no legacy format)
  try {
    const v = parseInt(localStorage.getItem('pw-weight'), 10);
    if (!isNaN(v) && v >= 1 && v <= WEIGHT_LEVELS) return v;
  } catch (e) {}
  return WEIGHT_DEFAULT_LEVEL;
}
function applyWeight(level) {   // explicit step (1-5); omitted: the stored step
  let n;
  if (level == null) n = weightLevel();
  else n = Math.round(parseFloat(level));
  if (n < 1) n = 1;
  if (n > WEIGHT_LEVELS) n = WEIGHT_LEVELS;
  document.documentElement.style.setProperty('--content-weight', String(weightFontForLevel(n)));
  const glow = weightShadowForLevel(n);
  document.documentElement.style.setProperty('--content-bold', glow > 0 ? '0 0 ' + glow + 'px currentColor' : 'none');
  els.weightPct.textContent = String(n);   // show the STEP only — not the weight
  els.weightSlider.value = n;
  return n;
}
function toggleSizePanel() {
  if (els.sizePanel.classList.contains('hidden')) openPanel('size');
  else closePanels();
}
// The three panels share one slot: opening one closes the others; a click outside
// all of them (and their toggle buttons) closes whichever is open.
function openPanel(which) {
  els.lightPanel.classList.add('hidden');
  els.sizePanel.classList.add('hidden');
  els.settingsPanel.classList.add('hidden');
  if (which === 'light') {
    els.lightPanel.classList.remove('hidden');
    applyLight();
  } else if (which === 'size') {
    els.sizePanel.classList.remove('hidden');
    applySize();
    applyWeight();
  } else {   // which === 'settings'
    els.settingsPanel.classList.remove('hidden');
    syncEscRadios();
    syncLangRadio();
  }
}
function closePanels() {
  els.lightPanel.classList.add('hidden');
  els.sizePanel.classList.add('hidden');
  els.settingsPanel.classList.add('hidden');
}
function syncEscRadios() {   // reflect the stored choice (readEscAction) in the radio group on every open
  const act = readEscAction();
  els.settingsPanel.querySelectorAll('input[name="esc-action"]').forEach((r) => { r.checked = (r.value === act); });
}
function syncLangRadio() {   // same pattern for the interface-language radios (pw-lang via i18n.js)
  const lang = window.i18n ? window.i18n.lang : 'zh-CN';
  els.settingsPanel.querySelectorAll('input[name="lang"]').forEach((r) => { r.checked = (r.value === lang); });
}
function toggleSettingsPanel() {
  if (els.settingsPanel.classList.contains('hidden')) openPanel('settings');
  else closePanels();
}
// The light panel's TOP GAP follows the view (CSS: #app.in-library #light-panel):
// on the shelf it must clear the IN-FLOW #lib-header (~49px below the screen
// top); in the reader it clears the top bar (58px). The panel is a child of
// #app, so both values are relative to #app — keep the class in sync with the
// visible view and the panel never overlaps the shelf header nor floats over
// the reading text.
function syncInLibraryClass() {
  const inLib = !els.library.classList.contains('hidden');
  document.getElementById('app').classList.toggle('in-library', inLib);
}
document.addEventListener('click', (e) => {
  if (els.lightPanel.classList.contains('hidden') && els.sizePanel.classList.contains('hidden') && els.settingsPanel.classList.contains('hidden')) return;
  if (e.target.closest && e.target.closest('#light-panel, #size-panel, #settings-panel, #btn-light, #btn-light-lib, #btn-size, #btn-settings, #btn-settings-lib')) return;
  closePanels();
});

// tasks_4#5: an outside click also closes the TOC drawer — same pattern as the panels above.
// #btn-menu is excluded: its toggle handler fires on target phase first, so without this
// exclusion an OPENING click would bubble here and close the drawer it just opened (self-lock).
document.addEventListener('click', (e) => {
  if (els.tocDrawer.classList.contains('hidden')) return;
  if (e.target.closest && e.target.closest('#toc-drawer, #btn-menu')) return;
  closeToc();
});

// ---------- modes ----------
function applyMode() {
  els.page.classList.toggle('paged', mode === 'paged');
  const m = mode === 'paged'
    ? { icon: '▤', tip: i18n.t('mode.tipPaged') }
    : { icon: '↕', tip: i18n.t('mode.tipScroll') };
  els.btnMode.textContent = m.icon;
  els.btnMode.title = m.tip;
}
async function toggleMode() {
  const frac = book ? currentFrac() : 0;   // reading position in the CURRENT mode
  mode = (mode === 'paged') ? 'scroll' : 'paged';
  try { localStorage.setItem('pw-mode', mode); } catch (e) {}
  applyMode();
  if (book) {
    if (mode === 'paged') {
      await repaginateNow();   // settle images + build the line-snapped page table
      schedulePrerender();     // warm N-1 / N+1 in the background
    } else {
      pageTops = null;                          // scroll mode: continuous flow, no table
      pageCharCuts = [];                          // overlay display off
      pageLineCounts = [];
      els.pageDisplay.innerHTML = '';              // drop the paged-mode slice
      if (els.content.style.paddingBottom) els.content.style.paddingBottom = '';
      // Undo the paged-mode integer-grid overrides (viewport shrink slack margin).
      document.documentElement.style.removeProperty('--body-lh');
      // Undo the tall-image page-height cap (continuous flow needs no cap).
      document.documentElement.style.removeProperty('--img-max-h');
      els.page.style.flex = '';
      els.page.style.paddingTop = '';   // applyPagedGrid's topMargin padding (display rule)
      els.page.style.marginBottom = '';
      // Undo block-image footprint padding (normalizeImageFootprints).
      for (const im of els.content.querySelectorAll('img')) {
        if (im.style.paddingBottom) im.style.paddingBottom = '';
      }
    }
    place(frac);   // keep the reading position across the switch
  }
  updateUI();
  toast(mode === 'paged' ? i18n.t('toast.modePaged') : i18n.t('toast.modeScroll'), 1600);
}

// ---------- position persistence (shelf) ----------
let posTimer = null;
function schedulePosSave() {
  if (!book) return;
  if (posTimer) return;
  posTimer = setTimeout(async () => {
    posTimer = null;
    try { await window.reader.savePosition(book.path, chapterIndex, currentFrac()); } catch (e) { /* ignore */ }
  }, 2000);
}
function flushPosition() {
  if (!book) return;
  try { window.reader.flushPosition(book.path, chapterIndex, currentFrac()); } catch (e) { /* ignore */ }
}

// ---------- open / close book ----------
async function openBook() {
  const p = await window.reader.openFile();
  if (!p) return;
  await loadBook(p);
}

// ---------- dir-import progress refresh (tasks_3#1) ----------
// While the main-side scan is in flight, re-fetch the shelf every LIB_SCAN_REFRESH_MS so
// books land on the grid incrementally. Only while the shelf page is actually visible —
// a tick checks the class live, so leaving/returning mid-scan just skips/resumes ticks.
const LIB_SCAN_REFRESH_MS = 5000;
let libScanRefreshTimer = null;
function stopLibScanRefresh() {
  if (libScanRefreshTimer != null) { clearInterval(libScanRefreshTimer); libScanRefreshTimer = null; }
}
function startLibScanRefresh() {
  stopLibScanRefresh();   // idempotent: a second import never stacks intervals
  libScanRefreshTimer = setInterval(() => {
    if (!els.library.classList.contains('hidden')) renderLibrary();
  }, LIB_SCAN_REFRESH_MS);
}

// ---------- open directory → bulk-import its top-level books into the shelf (S3) ----------
// Mirrors openBook's dialog-then-act shape, but on the library side: pick a folder,
// let main scan+ingest it (registerBook per file), then refresh the shelf. Never
// touches book/current state — importing must not disturb what is being read.
async function openDir() {
  try {
    const dir = await window.reader.openDir();
    if (!dir) return;   // user canceled the folder picker
    toast(i18n.t('toast.scanning'), 12000);
    startLibScanRefresh();
    try {
      const res = await window.reader.addBooksFromDir(dir);
      if (!res || !res.ok) { toast(i18n.t('toast.importFailed', (res && res.error) || dir)); return; }
      if (res.total === 0) {
        toast(i18n.t('toast.noBooksInDir'));
      } else {
        const parts = [];
        if (res.added > 0) parts.push(i18n.t('toast.added', res.added));
        if (res.skippedExisting > 0) parts.push(i18n.t('toast.skipped', res.skippedExisting));
        let ms = 2600;
        if (res.failed && res.failed.length > 0) {
          const first = res.failed[0];
          const name = ((first && first.path) || '').split(/[\\/]/).pop() || i18n.t('unknown.file');
          parts.push(i18n.t('toast.parseFailed', res.failed.length, name));   // name the offender (drop.test precedent); longer display
          ms = 4200;
        }
        toast(parts.join('，'), ms);
      }
    } finally {
      stopLibScanRefresh();
    }
    renderLibrary();   // refresh the shelf with whatever was added
  } catch (err) { toast(i18n.t('toast.importDirFailed', (err && err.message) || err)); }
}

async function applyBook(res) {
  diag('applyBook title=' + (res && res.title) + ' ch=' + (res && res.chapter));
  book = res;
  chapterCache = new Map();
  chapterIndex = 0;
  invalidatePrerender();   // new book: old tables and in-flight pre-renders are void

  els.title.textContent = res.title;
  els.title.title = res.title + (res.author ? '  —  ' + res.author : '');
  els.library.classList.add('hidden');
  els.reader.classList.remove('hidden');
  syncInLibraryClass();   // reader gap: the light panel clears the top bar (58px)
  els.settingsPanel.classList.add('hidden');   // tasks_3#5 D-Shelf: never float over the shelf
  els.toast.classList.add('hidden');
  closeToc();

  const startCh = Math.max(0, Math.min((res.chapter | 0) || 0, res.spine.length - 1));
  const startFrac = (typeof res.frac === 'number') ? Math.max(0, Math.min(1, res.frac)) : 0;
  await loadChapter(startCh, startFrac);
  diag('chapter ' + startCh + ' rendered (frac ' + startFrac + ')');
  buildToc().then(renderToc);
}

async function loadBook(p) {
  flushPosition();
  toast(i18n.t('toast.opening'), 12000);
  let res;
  try { res = await window.reader.openBook(p); }
  catch (e) { toast(i18n.t('toast.openFailed', e.message)); return; }
  if (!res || !res.ok) { toast(i18n.t('toast.cannotOpen', (res && res.error) || p)); return; }
  applyBook(res);
}

async function closeToLibrary() {
  flushPosition();
  try { await window.reader.closeBook(); } catch (e) { /* ignore */ }
  book = null;
  invalidatePrerender();   // cancel any in-flight pre-render, clear the cache
  pageTops = null;
  pageCharCuts = [];
  pageLineCounts = [];
  els.pageDisplay.innerHTML = '';
  setLoading(false);   // a pending settle timer must not leave the badge stuck
  els.reader.classList.add('hidden');
  els.library.classList.remove('hidden');
  syncInLibraryClass();   // shelf gap: the light panel clears #lib-header (68px)
  els.settingsPanel.classList.add('hidden');   // tasks_3#5 D-Shelf: never float over the shelf
  renderLibrary();
}

// ---------- library (shelf) ----------
function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p2 = (n) => String(n).padStart(2, '0');
  return (d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
}

async function renderLibrary() {
  let books = [];
  try {
    const res = await window.reader.getLibrary();
    books = (res && res.books) || [];
  } catch (e) { diag('renderLibrary failed: ' + (e && e.message || e)); }

  // Three states (SUBTASKS S2④/⑥): empty shelf / no search match / grid. Order is
  // ALWAYS the main-side lastOpened descending — filter only, never sort.
  const q = els.libSearchInput.value.trim().toLowerCase();
  const visible = books.filter((b) =>
    !q || (b.title || '').toLowerCase().includes(q) || (b.author || '').toLowerCase().includes(q));

  els.app.classList.toggle('lib-populated', books.length > 0);
  els.libGrid.innerHTML = '';

  if (books.length === 0) {
    // Empty shelf: clear the search input, hide the search row + no-match block,
    // back to the original empty-state hero.
    els.libSearchInput.value = '';
    els.libSearch.classList.add('hidden');
    els.libNoMatch.classList.add('hidden');
    els.libEmpty.classList.remove('hidden');
    els.libGrid.classList.add('hidden');
    return;
  }

  if (q !== '' && visible.length === 0) {
    // Books exist but all filtered out: the no-match state. Text via textContent
    // (injection-safe); the empty-state hero NEVER appears while searching.
    els.libSearch.classList.remove('hidden');
    els.libNomatchText.textContent = i18n.t('search.noMatch', q);
    els.libNoMatch.classList.remove('hidden');
    els.libEmpty.classList.add('hidden');
    els.libGrid.classList.add('hidden');
    return;
  }

  // Full list (q empty) or filtered hits: render to the grid.
  els.libSearch.classList.remove('hidden');
  els.libNoMatch.classList.add('hidden');
  els.libEmpty.classList.add('hidden');
  els.libGrid.classList.remove('hidden');

  for (const b of visible) {
    const card = document.createElement('div');
    card.className = 'lib-card';
    card.tabIndex = 0;
    card.title = (b.path || '');
    card.dataset.path = b.path || '';   // the ORIGINAL file: 另存为… / 打开所在目录 target it

    const cover = document.createElement('div');
    cover.className = 'lib-cover';
    if (b.cover) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = b.cover;
      cover.appendChild(img);
    } else {
      const fb = document.createElement('div');
      fb.className = 'cover-fallback';
      const lead = ((b.title || '书').trim().charAt(0));
      if (lead) {
        fb.textContent = lead;   // 有首字：原 textContent 逻辑不变
      } else {
        // 空书名 fallback：同款线性书架 mark（~44px，stroke=currentColor），替代旧的花体心字符
        fb.innerHTML = '<svg class="lib-logo lib-logo--mini" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 39 V10 H15 V39"/><path d="M17 39 V14 H23 V39" opacity=".5"/><path d="M25 39 V8 H31 V39"/><path d="M31 16 L35.4 14.9 L41 37.7 L36.7 38.8 Z"/><path d="M5 41 H45"/></svg>';
      }
      cover.appendChild(fb);
    }

    const title = document.createElement('div');
    title.className = 'lib-title';
    title.textContent = b.title || (b.path ? b.path.split(/[\\/]/).pop() : i18n.t('unknown.book'));

    const author = document.createElement('div');
    author.className = 'lib-author';
    author.textContent = b.author || i18n.t('unknown.author');

    const meta = document.createElement('div');
    meta.className = 'lib-meta';
    const parts = [];
    if (b.lastOpened) parts.push(fmtTime(b.lastOpened));
    if (b.chapter > 0) parts.push(i18n.t('progress.chapter', b.chapter + 1));
    meta.textContent = parts.join(' · ');

    const del = document.createElement('button');
    del.className = 'lib-remove';
    del.textContent = '✕';
    del.title = i18n.t('remove.title');
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      const name = b.title || b.path;
      if (!window.confirm(i18n.t('remove.confirm', name))) return;
      try { await window.reader.removeBook(b.path); } catch (err) { /* ignore */ }
      renderLibrary();
    });

    card.appendChild(del);
    card.appendChild(cover);
    card.appendChild(title);
    card.appendChild(author);
    card.appendChild(meta);

    const open = () => loadBook(b.path);
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    els.libGrid.appendChild(card);
  }
}

// Search row (SUBTASKS S2③): instant filter on `input` — no debounce; the clear
// button empties the input and re-renders the full list. Card interactions
// (✕ delete / right-click menu / click-to-open) are untouched (定案⑤).
els.libSearchInput.addEventListener('input', () => { renderLibrary(); });
els.btnClearSearch.addEventListener('click', () => { els.libSearchInput.value = ''; renderLibrary(); });

// ---------- shelf card right-click menu (另存为… / 打开所在目录) ----------
let libMenuPath = null;   // the book (ORIGINAL file) the open menu acts on
function showLibMenu(clientX, clientY, bookPath) {
  libMenuPath = bookPath || null;
  els.libMenu.classList.remove('hidden');
  // Position at the cursor. The menu is absolute inside #app (its containing
  // block), so translate viewport coords to #app coords; clamp so it stays
  // fully on the device frame.
  const rect = document.getElementById('app').getBoundingClientRect();
  let x = clientX - rect.left;
  let y = clientY - rect.top;
  const mw = els.libMenu.offsetWidth || 0;
  const mh = els.libMenu.offsetHeight || 0;
  if (x + mw > rect.width) x = Math.max(0, rect.width - mw);
  if (y + mh > rect.height) y = Math.max(0, rect.height - mh);
  els.libMenu.style.left = Math.max(0, x) + 'px';
  els.libMenu.style.top = Math.max(0, y) + 'px';
}
function hideLibMenu() {
  els.libMenu.classList.add('hidden');
  libMenuPath = null;
}
els.libGrid.addEventListener('contextmenu', (e) => {
  const card = e.target.closest && e.target.closest('.lib-card');
  if (!card) return;
  e.preventDefault();   // suppress the browser default menu; ours takes over
  showLibMenu(e.clientX, e.clientY, card.dataset.path);
});
document.addEventListener('click', (e) => {
  if (els.libMenu.classList.contains('hidden')) return;
  if (e.target.closest && e.target.closest('#lib-menu')) return;   // a menu item handled it
  hideLibMenu();
});
els.libMenuSave.addEventListener('click', async () => {
  const p = libMenuPath;
  hideLibMenu();
  if (!p) return;
  try {
    const res = await window.reader.saveAs(p);
    if (res && res.ok) toast(i18n.t('toast.savedTo', res.out), 2600);
    else if (!(res && res.canceled)) toast(i18n.t('toast.saveFailed', (res && res.error) || i18n.t('unknown.error')));
  } catch (err) { toast(i18n.t('toast.saveFailed', (err && err.message) || err)); }
});
els.libMenuReveal.addEventListener('click', async () => {
  const p = libMenuPath;
  hideLibMenu();
  if (!p) return;
  try {
    const res = await window.reader.revealInFolder(p);
    if (res && !res.ok) toast(i18n.t('toast.revealFailed', res.error || ''));
  } catch (err) { toast(i18n.t('toast.revealFailed', (err && err.message) || err)); }
});

// ---------- events ----------
$('#btn-open-empty').addEventListener('click', openBook);
$('#btn-open-lib').addEventListener('click', openBook);
$('#btn-open-dir').addEventListener('click', openDir);
// Screen tap on the e-paper: bottom 2/3 — left half prev page, right half next
// page; top 1/3 — reveal the top bar (never a page turn). Interactive elements
// inside the reader (topbar buttons, footnote markers, the footnote panel) and
// a live text selection must never act on a tap, so they are excluded here (the
// panels themselves — size/light/TOC — are siblings of #reader and never reach
// this listener).
els.reader.addEventListener('click', (e) => {
  const sel = window.getSelection && window.getSelection();
  if (sel && !sel.isCollapsed) return;   // the user is selecting text, not tapping
  if (e.target.closest && e.target.closest('button, input, a, .fn-marker, #fn-panel')) return;
  const r = els.reader.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const action = screenTap((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  if (action === 'next') nextPage();
  else if (action === 'prev') prevPage();
  else if (action === 'topbar') showTopbar();
});
// While the top bar is open, any pointer movement over it counts as activity:
// restart the 5s idle timer so it stays open while the user is interacting.
els.topbar.addEventListener('pointermove', () => {
  if (els.topbar.classList.contains('visible')) showTopbar();
});
$('#btn-menu').addEventListener('click', toggleToc);
$('#btn-close-toc').addEventListener('click', closeToc);
$('#btn-theme').addEventListener('click', cycleTheme);
$('#btn-theme-lib').addEventListener('click', cycleTheme);
$('#btn-font').addEventListener('click', cycleFont);
$('#btn-light').addEventListener('click', toggleLightPanel);
$('#btn-light-lib').addEventListener('click', toggleLightPanel);
els.lightSlider.addEventListener('input', () => {
  const v = parseInt(els.lightSlider.value, 10);
  try { localStorage.setItem('pw-light', String(v)); } catch (e) {}
  applyLight(v);   // pass the value explicitly so it isn't snapped back to the old one
});
els.lightMinus.addEventListener('click', () => lightStepBy(-LIGHT_STEP));
els.lightPlus.addEventListener('click', () => lightStepBy(LIGHT_STEP));
$('#btn-size').addEventListener('click', toggleSizePanel);
els.btnSettings.addEventListener('click', toggleSettingsPanel);
els.btnSettingsLib.addEventListener('click', toggleSettingsPanel);   // shelf gear: same panel, same toggle
els.settingsPanel.querySelectorAll('input[name="esc-action"]').forEach((r) => {
  r.addEventListener('change', () => { try { localStorage.setItem('pw-esc-action', r.value); } catch (e) {} });
});
// Interface language: radio → i18n.setLang (persists pw-lang, re-translates static DOM,
// fires 'pw-lang-changed' below which refreshes dynamic labels + tells the main process).
els.settingsPanel.querySelectorAll('input[name="lang"]').forEach((r) => {
  r.addEventListener('change', () => { if (window.i18n) window.i18n.setLang(r.value); });
});
els.sizeSlider.addEventListener('input', () => {
  // live preview while dragging; the settle pass is deferred until release
  sizeDrag = true;
  const n = applySize(parseInt(els.sizeSlider.value, 10));
  try { localStorage.setItem('pw-size', String(n)); } catch (e) {}   // persist the STEP, not px
});
els.sizeSlider.addEventListener('change', () => {
  sizeDrag = false;
  if (book) repaginate();   // one settle pass after the final size (async, non-blocking)
});
function sizeStepBy(delta) {   // the − / + buttons: move exactly one level
  // CLAMP BEFORE applySize: values > 14 are interpreted as legacy px, so a raw
  // 15 (14 + 1) would silently migrate to the nearest px step instead of staying L14.
  let n = (parseInt(els.sizeSlider.value, 10) || SIZE_DEFAULT_LEVEL) + delta;
  if (n < 1) n = 1;
  if (n > SIZE_LEVELS) n = SIZE_LEVELS;
  applySize(n);
  try { localStorage.setItem('pw-size', String(n)); } catch (e) {}   // persist the STEP
  if (book) repaginate();   // not a drag: settle immediately (async, non-blocking)
}
els.sizeMinus.addEventListener('click', () => sizeStepBy(-1));
els.sizePlus.addEventListener('click', () => sizeStepBy(1));
els.weightSlider.addEventListener('input', () => {
  const n = applyWeight(parseInt(els.weightSlider.value, 10));
  try { localStorage.setItem('pw-weight', String(n)); } catch (e) {}   // persist the STEP
});
function weightStepBy(delta) {   // the − / + buttons: move exactly one level
  let n = (parseInt(els.weightSlider.value, 10) || WEIGHT_DEFAULT_LEVEL) + delta;
  if (n < 1) n = 1;
  if (n > WEIGHT_LEVELS) n = WEIGHT_LEVELS;
  applyWeight(n);
  try { localStorage.setItem('pw-weight', String(n)); } catch (e) {}   // persist the STEP
  // no repaginate(): weight never changes glyph advance, so page breaks don't move
}
els.weightMinus.addEventListener('click', () => weightStepBy(-1));
els.weightPlus.addEventListener('click', () => weightStepBy(1));
$('#btn-mode').addEventListener('click', toggleMode);
$('#btn-lib').addEventListener('click', closeToLibrary);
if (els.fnClose) els.fnClose.addEventListener('click', closeFnPanel);

// in-content clicks: footnote markers + filepos links.
// Paged mode displays CLONES inside #page-display (a sibling of
// #page-content), so bind the same handler to both containers.
function contentClickHandler(e) {
  const fn = e.target.closest && e.target.closest('.fn-marker');
  if (fn) {
    e.preventDefault();
    const num = parseInt(fn.getAttribute('data-fn'), 10);
    if (activeFn === num) closeFnPanel();
    else showFootnote(num);
    return;
  }
  const a = e.target.closest && e.target.closest('a');
  if (!a) return;
  const href = a.getAttribute('href') || '';
  if (/^kindle:/.test(href)) { e.preventDefault(); gotoHref(href); return; }   // KF8 in-content link
  const m = /^filepos:(\d+)/.exec(href);
  if (m) { e.preventDefault(); gotoFilepos(parseInt(m[1], 10)); }
  else if (href && !href.startsWith('#') && !href.startsWith('mailto:')) e.preventDefault();
}
els.content.addEventListener('click', contentClickHandler);
els.pageDisplay.addEventListener('click', contentClickHandler);

// wheel → page turn (paged mode)
let wheelLast = 0;
els.page.addEventListener('wheel', (e) => {
  if (mode !== 'paged' || !book) return;
  e.preventDefault();
  if (Math.abs(e.deltaY) < 16) return;
  const now = Date.now();
  if (now - wheelLast < 260) return;
  wheelLast = now;
  if (e.deltaY > 0) nextPage(); else prevPage();
}, { passive: false });

// scroll → UI (throttled)
let scrollRaf = false;
els.page.addEventListener('scroll', () => {
  if (scrollRaf) return;
  scrollRaf = true;
  requestAnimationFrame(() => {
    scrollRaf = false;
    // paged mode: #page never scrolls (the overlay carries position, curPage is
    // updated by goToPage), so there is no scrollTop to derive from here.
    updateUI();
    schedulePosSave();
  });
});

// ---------- absolute reading position: set by reading actions, applied on re-pagination ----------
// The position is identified by CONTENT (a filtered-char offset), not by page
// number: the char space is layout-independent, so the SAME position maps to
// a (possibly different) page on every rebuilt table, and no re-pagination
// ever moves it. Reading actions (goToPage from a page turn / jump /
// open-restore) are the only writers.
function setReadingPos(off) {
  readingPos = { chapter: chapterIndex, off: off == null ? null : off };
}
// Apply the persistent reading position to the current page table: the page
// that now CONTAINS it. Returns false when it cannot apply — no position yet,
// the chapter changed meanwhile, or scroll mode (no table / off null) — in
// which case the caller falls back to clamping the page index.
function applyReadingAnchor() {
  const a = readingPos;
  if (!a || a.chapter !== chapterIndex) return false;
  if (a.off == null) return false;
  if (!pageCharCuts || pageCharCuts.length < 2) return false;
  curPage = pageAtFilteredOffset(a.off);
  return true;
}

// Re-paginate when the layout height changes — covers BOTH window resize and
// font-size / browser-zoom changes (which do not fire `window.resize`).
// The page table is rebuilt in ONE deterministic pass (repaginateNow); during a
// resize storm we only keep the current page index in view until the resize
// goes quiet, so the window never feels frozen.
async function settleAndSnap() {
  if (!book) { setLoading(false); return; }
  invalidatePrerender();   // the layout just changed — every cached table is stale
  setLoading(true);
  // Yield two frames so the badge actually PAINTS before the synchronous
  // repaginateNow() pass blocks the main thread (otherwise the browser has no
  // chance to composite it until after the heavy pass — pointless feedback).
  // RACE a timer fallback: when the window is occluded/minimized Chromium stops
  // producing frames and rAF never resolves — badge paint is best-effort, but
  // settling MUST NOT stall (the table would stay stale until restore).
  await new Promise(r => {
    let done = false;
    const fin = () => { if (!done) { done = true; r(); } };
    requestAnimationFrame(() => requestAnimationFrame(fin));
    setTimeout(fin, 80);
  });
  if (!book) { setLoading(false); return; }   // book closed while yielding
  await repaginateNow();           // rebuild the table for the new layout (settles images, single pass)
  // Apply the ABSOLUTE reading position to the new table: the page that now
  // contains it. The position itself was set by the last reading action and
  // is NOT touched here — re-pagination never moves it.
  if (!applyReadingAnchor()) {
    const pc = pageCount();
    if (curPage >= pc) curPage = pc - 1;   // no position yet / chapter changed — clamp
  }
  goToPage(curPage, true);    // restore pass: display without re-setting the position
  updateUI();
  setLoading(false);
  schedulePrerender();             // re-warm N-1 / N+1 under the new layout
}
async function repaginate(opts) {
  if (!book) return;
  if (mode === 'paged' && opts && opts.deferSettle) {
    // Window is being resized: keep the current page in view NOW (cheap —
    // browser clamps scrollTop into the stale table's range), then run the
    // full re-pagination once, after the resize has gone quiet for a moment.
    setLoading(true);   // badge covers the whole 260ms debounce window
    const pc = pageCount();
    if (curPage >= pc) curPage = pc - 1;
    goToPage(curPage, true);   // interim keep-in-view: a restore pass, not a reading action
    updateUI();
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(async () => {
      settleTimer = 0;
      await settleAndSnap();
    }, 260);
    return;
  }
  if (mode === 'paged') await settleAndSnap();
  updateUI();
}
window.addEventListener('resize', () => {
  // ZEN COVERAGE FIX: setFullScreen(true/false) changes the viewport AFTER enterZen/exitZen
  // already wrote #zen-bg's inline px from a STALE innerHeight. On this machine the window is
  // born at work-area height (taskbar-strip short); entering zen grows it by exactly that strip,
  // so without a re-sync #zen-bg lags and the bottom strip stays transparent. In STEADY zen only
  // (not mid-exit contract, not normal mode) retarget the opaque bg to the CURRENT viewport.
  if (zenOn && !zenAnimTimer) {
    zenBgSet(0, 0, window.innerWidth, window.innerHeight, true);    // animate=true: retarget via the CSS transition — a growth resize landing mid-entry must NOT snap/kill the expansion animation; final inline values are still exactly the current viewport
  }
  const d = devState();
  setDev(Math.min(d.x, Math.max(0, window.innerWidth - d.w)),
         Math.min(d.y, Math.max(0, window.innerHeight - d.h)), d.w, d.h);
  repaginate({ deferSettle: true });
});
{
  let roRaf = false;
  const ro = new ResizeObserver(() => {
    if (roRaf) return;
    if (sizeDrag) return;   // font-size drag: settle once on release, not per pixel
    roRaf = true;
    // Route through the DEFERRED path: a window resize changes the content box
    // size, so this observer fires mid-drag too — settling per frame here is
    // what froze the window. Debounce: snap now, full settle once at rest.
    requestAnimationFrame(() => { roRaf = false; repaginate({ deferSettle: true }); });
  });
  ro.observe(els.content);   // content box height changes with font size / zoom
  // ALSO observe the viewport element itself as a SAFETY NET for pure HEIGHT
  // changes: #page's clientHeight is what every page window is cut at, but it can
  // change WITHOUT touching #page-content (whose box is width/font-driven only).
  // The primary trigger lives in resizeDevice() — timer-driven and immune to the
  // frame-production halt that silently disables ALL ResizeObserver delivery while
  // a window is occluded/minimized. This observation catches any other --dev-* /
  // viewport mutation we might add later. The slack marginBottom that applyPagedGrid
  // writes on #page re-fires this observer once per settle pass (the intermediate
  // '0px' write is synchronous between layout reads, so RO only ever sees the final
  // size) — it converges after one extra pass.
  ro.observe(els.page);      // viewport height: device resize / zen / font lattice
}

// ---------- window frame & zen (F11) — PLAN TWO: static fullscreen canvas ----------
// The WINDOW is a transparent canvas covering the whole display, created once
// at boot and NEVER moved or resized again (main.js holds no setBounds /
// setPosition / setSize for life). The device (#app) floats inside it in BOTH
// modes, positioned/sized by the --dev-* CSS variables:
//   * NORMAL MODE: everything outside #app is click-through to the desktop —
//     main keeps ignore-mouse with forward:true so the page still receives
//     mousemoves while ignoring; we use those to re-arm capture (ignore=false)
//     whenever the cursor enters the device.
//   * ZEN MODE (F11): pure renderer state — html.zen makes #zen-bg opaque and
//     it EXPANDS from the device's rect to cover the whole canvas with a CSS
//     transition (350ms = ZEN_ANIM_MS); exit contracts it back. No IPC, no
//     window work: one GPU commit in this process → flicker-free by physics.
const DEVICE_MIN_W = 480;
const DEVICE_MIN_H = 560;
const ZEN_ANIM_MS = 350;   // MUST match the #zen-bg transition duration (style.css)
let zenOn = false;         // true while html.zen is present (steady zen or exit anim)
let zenAnimTimer = null;   // pending exit-finalize timer id, or null
const devNum = (v, fb) => { const n = parseFloat(v); return isFinite(n) && n > 0 ? n : fb; };
function devState() {
  const s = document.documentElement.style;
  return {
    x: devNum(s.getPropertyValue('--dev-x'), 0),
    y: devNum(s.getPropertyValue('--dev-y'), 0),
    w: devNum(s.getPropertyValue('--dev-w'), 820),
    h: devNum(s.getPropertyValue('--dev-h'), 1000),
  };
}
function setDev(x, y, w, h) {
  const s = document.documentElement.style;
  s.setProperty('--dev-x', Math.round(x) + 'px');
  s.setProperty('--dev-y', Math.round(y) + 'px');
  s.setProperty('--dev-w', Math.round(w) + 'px');
  s.setProperty('--dev-h', Math.round(h) + 'px');
}
function moveDevice(x, y) {
  const d = devState();
  const maxX = Math.max(0, window.innerWidth - d.w);
  const maxY = Math.max(0, window.innerHeight - d.h);
  setDev(Math.max(0, Math.min(x, maxX)), Math.max(0, Math.min(y, maxY)), d.w, d.h);
}
function resizeDevice(w, h) {
  const d = devState();
  const maxW = Math.max(DEVICE_MIN_W, window.innerWidth - d.x);
  const maxH = Math.max(DEVICE_MIN_H, window.innerHeight - d.y);
  setDev(d.x, d.y,
    Math.max(DEVICE_MIN_W, Math.min(w, maxW)),
    Math.max(DEVICE_MIN_H, Math.min(h, maxH)));
  // DETERMINISTIC height/width trigger: #page's clientHeight just changed and the
  // page table is now stale. The RO on els.page (below) would catch this too — but
  // ResizeObserver delivery rides on frame production, which Chromium HALTS while a
  // window is occluded or minimized; a resize made in that state must still settle
  // when frames resume. This call is timer-driven end-to-end (deferSettle's 260ms
  // debounce + settleAndSnap's raced frame yield), so it fires regardless. Per-
  // mousemove calls during a corner drag are cheap: keep-current-page-in-view only;
  // the full rebuild happens once, debounced, after motion stops. repaginate() is a
  // no-op without an open book (tests call resizeDevice on bare DOM).
  repaginate({ deferSettle: true });
}
// Boot: center the device on the canvas (fitting it into small screens with a
// margin so the default 820×1000 never overflows).
const DEVICE_MARGIN = 24;   // px from each canvas edge at startup
function initDeviceRect() {
  const w = Math.max(DEVICE_MIN_W, Math.min(820, window.innerWidth - 2 * DEVICE_MARGIN));
  const h = Math.max(DEVICE_MIN_H, Math.min(1000, window.innerHeight - 2 * DEVICE_MARGIN));
  setDev(Math.round((window.innerWidth - w) / 2), Math.round((window.innerHeight - h) / 2), w, h);
}
initDeviceRect();

// ---------- pass-through (normal mode): clicks fall through to the desktop ----------
// main starts the window ignoring mouse events (forward:true). We track the
// last pointer position — forwarded moves arrive even while ignoring — and ask
// main to re-arm capture exactly when the cursor is over the device.
let ignoreState = true;     // mirrors main's initial setIgnoreMouseEvents(true)
let lastPointer = null;     // {x,y} in window coords, or null until first move
function pointerInDevice(x, y) {
  const d = devState();
  return x >= d.x && x <= d.x + d.w && y >= d.y && y <= d.y + d.h;
}
const bodyBusy = () => document.body.classList.contains('dev-dragging') || document.body.classList.contains('dev-resizing');
function syncIgnoreMouse() {
  let want;
  if (document.documentElement.classList.contains('zen')) want = false;   // fullscreen app: always capture
  else if (bodyBusy()) want = false;         // never drop capture mid-drag/resize (the cursor can leave the device)
  else if (!lastPointer) want = true;        // position unknown → pass through
  else want = !pointerInDevice(lastPointer.x, lastPointer.y);
  setIgnoreMouse(want);
}
function setIgnoreMouse(v) {
  v = !!v;
  if (v === ignoreState) return;            // no redundant IPC
  ignoreState = v;
  try {
    if (window.reader && typeof window.reader.setIgnoreMouse === 'function') window.reader.setIgnoreMouse(v);
  } catch (e) { diag('setIgnoreMouse failed: ' + (e && e.message)); }
}
// Window-level zen: immersive fullscreen is the MAIN fix — on Windows the taskbar
// (Shell_TrayWnd) always paints over normal windows, so a full-display window
// still shows it in zen; OS fullscreen hides the taskbar for real. Topmost is only
// an extra safety net in case something else steals z-order. Both are restored on
// exit finalize.
let topmostState = false;   // mirrors main's z-order flag
function setAlwaysOnTop(v) {
  v = !!v;
  if (v === topmostState) return;           // no redundant IPC
  topmostState = v;
  try {
    if (window.reader && typeof window.reader.setAlwaysOnTop === 'function') window.reader.setAlwaysOnTop(v);
  } catch (e) { diag('setAlwaysOnTop failed: ' + (e && e.message)); }
}
let fullScreenState = false;   // mirrors main's fullscreen flag
function setFullScreen(v) {
  v = !!v;
  if (v === fullScreenState) return;           // no redundant IPC
  fullScreenState = v;
  try {
    if (window.reader && typeof window.reader.setFullScreen === 'function') window.reader.setFullScreen(v);
  } catch (e) { diag('setFullScreen failed: ' + (e && e.message)); }
}
window.addEventListener('mousemove', (e) => {
  lastPointer = { x: e.clientX, y: e.clientY };
  syncIgnoreMouse();
}, { passive: true });

// ---------- device move/resize (BOTH modes): pure local CSS variables ----------
function startDeviceDrag(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  let onMove;
  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    document.body.classList.remove('dev-dragging');
    syncIgnoreMouse();   // the pointer may now sit outside the device → pass through again
  };
  // Move the DEVICE inside the static canvas (CSS variables, clamped to the
  // window). NO IPC: the window itself never moves.
  const s0 = devState();
  const ox = e.clientX - s0.x, oy = e.clientY - s0.y;
  onMove = (ev) => moveDevice(ev.clientX - ox, ev.clientY - oy);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  document.body.classList.add('dev-dragging');
}
els.app.addEventListener('mousedown', (e) => {
  // D4 (tasks_4#6): a left click ANYWHERE on the corner device restores — it is NOT a drag.
  // The old `e.target === els.app` identity check was removed: with screen content visible,
  // clicks land on child elements (#reader / .book-content) and bubble up here, so the exact
  // match never fired. #noodle-menu/#noodle-scene are siblings of #app (not in its subtree),
  // so no exclusion is needed — any mousedown reaching this listener is inside the device.
  if (noodleState === 'cornered' && e.button === 0) {
    e.preventDefault();
    exitNoodleMode();
    return;
  }
  if (e.target === els.app) startDeviceDrag(e);
});

function startDeviceResize(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  let onMove;
  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    document.body.classList.remove('dev-resizing');
    syncIgnoreMouse();
  };
  // Resize the DEVICE (CSS variables, clamped: min size + canvas edges). NO IPC.
  const s0 = devState();
  const sx = e.clientX, sy = e.clientY;
  onMove = (ev) => resizeDevice(s0.w + (ev.clientX - sx), s0.h + (ev.clientY - sy));
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  document.body.classList.add('dev-resizing');
}
els.corner.addEventListener('mousedown', startDeviceResize);

// ---------- zen mode (F11): renderer decides WHEN; main only does the window work ----------
function quitApp() {
  try {
    if (window.reader && typeof window.reader.quit === 'function') window.reader.quit();
  } catch (e) { diag('quit failed: ' + (e && e.message)); }
}

// ---------- Esc action setting (tasks_3#5): "按下 Esc 时" = quit | tray(默认) | noodle ----------
function readEscAction() {   // live-read on every press: radio changes apply immediately, no caching
  const v = localStorage.getItem('pw-esc-action');
  return (v === 'quit' || v === 'tray' || v === 'noodle') ? v : 'tray';
}
function minimizeToTray() {   // main hides the window + ensures a tray icon exists (S3)
  try {
    if (window.reader && typeof window.reader.minimizeToTray === 'function') window.reader.minimizeToTray();
  } catch (e) { diag('minimize failed: ' + (e && e.message)); }
}

// Set #zen-bg to a rect (window coords). animate=false jumps there with no CSS
// transition (establishes the "from" state); animate=true lets the CSS
// transition interpolate from wherever it currently is.
function zenBgSet(x, y, wd, ht, animate) {
  const bg = els.zenBg;
  if (!bg) return;
  if (!animate) bg.style.transition = 'none';
  bg.style.left = Math.round(x) + 'px';
  bg.style.top = Math.round(y) + 'px';
  bg.style.width = Math.round(wd) + 'px';
  bg.style.height = Math.round(ht) + 'px';
  if (!animate) { void bg.offsetWidth; bg.style.transition = ''; }   // commit, re-enable
}
function enterZen() {
  const midExit = !!zenAnimTimer;
  if (midExit) { clearTimeout(zenAnimTimer); zenAnimTimer = null; }   // rapid re-entry: cancel the pending finalize
  zenOn = true;
  setIgnoreMouse(false);   // fullscreen app: capture all input immediately
  setAlwaysOnTop(true);    // cover the Windows taskbar too (it paints over normal windows)
  setFullScreen(true);      // MAIN FIX: OS immersive fullscreen hides Shell_TrayWnd for real; topmost above is only a safety net
  document.documentElement.classList.add('zen');   // #zen-bg opacity snaps to 1 (not transitioned)
  const d = devState();
  if (!midExit) zenBgSet(d.x, d.y, d.w, d.h, false);   // "from": the device rect (skip when resuming mid-exit — continue from wherever it currently is)
  zenBgSet(0, 0, window.innerWidth, window.innerHeight, true);   // "to": the whole canvas (CSS transition)
}
function exitZen() {
  if (!zenOn || zenAnimTimer) return;   // only valid from STEADY zen (a mid-exit press goes to enterZen, which cancels the finalize)
  const d = devState();
  document.documentElement.classList.add('zen');   // stay opaque during the contract too
  zenBgSet(d.x, d.y, d.w, d.h, true);   // "to": contract onto the device rect (the device itself never moves)
  if (!zenAnimTimer) {
    zenAnimTimer = setTimeout(() => {   // once the CSS transition has contracted:
      zenAnimTimer = null;
      const bg = els.zenBg;
      if (bg) { bg.style.left = ''; bg.style.top = ''; bg.style.width = ''; bg.style.height = ''; }
      document.documentElement.classList.remove('zen');   // opacity snaps to 0 — the rect reset is invisible
      zenOn = false;
      // End immersive fullscreen FIRST — before topmost drops — so the taskbar is
      // already back at normal z-order when we lower: no frame where a re-appearing
      // taskbar sits under a still-topmost window. Rapid re-entry safe: this line
      // lives in the zenAnimTimer callback that enterZen() cancels, so a mid-exit
      // F11 never runs it (the window stays fully-screened).
      setFullScreen(false);     // MAIN FIX pair with setAlwaysOnTop(true) on entry
      setAlwaysOnTop(false);   // lower back NOW (the contract has landed) so the taskbar returns with normal z-order
      syncIgnoreMouse();   // re-evaluate pass-through for normal mode (lastPointer is fresh)
    }, ZEN_ANIM_MS);
  }
}
function toggleZen() {
  // Steady zen = .zen present AND no exit in flight (the pending finalize timer
  // is the "exiting" flag). A press mid-exit must RE-ENTER (enterZen cancels
  // the stale finalize), not re-trigger an exit that would drop .zen at 350ms.
  if (zenOn && !zenAnimTimer) exitZen();
  else enterZen();
}

// ---------- noodle easter egg ("Kindle 盖泡面") — D1/D2/D3 state machine ----------
// The WINDOW never moves (PLAN TWO): "the device flies to the corner" is #app's
// --dev-* vars retargeted via setDev() while html.noodle-anim gives left/top/
// width/height a 0.65s CSS transition (style.css). State flips are SYNCHRONOUS;
// only flight/finalize timing uses setTimeout — the zenAnimTimer pattern.
const NOODLE_ANIM_MS = 650;        // MUST match the .noodle-anim #app transition duration (style.css)
const NOODLE_QUIT_GRACE_MS = 500;  // double-Esc grace window → the real quitApp() (D2①)
let noodleState = 'normal';        // 'normal' | 'flying' | 'cornered' | 'returning'
let noodleSavedRect = null;        // exact dev rect captured at entry; restored on exit
let noodleAnimTimer = null;        // pending finalize timer id (landing or return), or null
let noodleQuitTimer = null;        // pending 500ms double-Esc quit window, or null
const NOODLE_W = 260, NOODLE_H = 340;              // corner device size (~1/3 scale portrait)
const NOODLE_MARGIN_R = 28, NOODLE_MARGIN_B = 56;  // right edge / above the taskbar (D3)
function noodleCornerRect() {   // bottom-right corner target, clamped to the canvas
  const w = Math.min(NOODLE_W, window.innerWidth);
  const h = Math.min(NOODLE_H, window.innerHeight);
  return { x: Math.max(0, window.innerWidth - NOODLE_MARGIN_R - w),
           y: Math.max(0, window.innerHeight - NOODLE_MARGIN_B - h), w, h };
}
function enterNoodleMode() {
  if (noodleState !== 'normal') return;   // D1: entry is only from normal
  noodleSavedRect = devState();           // exact restore target for exitNoodleMode()
  const t = noodleCornerRect();
  document.documentElement.classList.add('noodle');        // html.noodle: the scene may show
  document.documentElement.classList.add('noodle-anim');   // arm the flight transition (style.css)
  setDev(t.x, t.y, t.w, t.h);                            // "to": the corner — CSS interpolates
  noodleState = 'flying';                                // synchronous flip; visuals are the CSS job
  startNoodleClock();                                   // tasks_3#4: this bowl starts counting from now on
  if (!noodleAnimTimer) {
    noodleAnimTimer = setTimeout(() => {   // landing finalize (D3): the flight has played out
      noodleAnimTimer = null;
      noodleState = 'cornered';            // landed — steady corner state
      document.documentElement.classList.remove('noodle-anim');   // drag/resize snappy again
      els.noodleScene.classList.remove('hidden');                // the bowl peeks from the corner device
      toast(i18n.t('noodle.hint'));   // both restore paths named: click the corner device / press Esc (D4)
      syncIgnoreMouse();   // re-evaluate pass-through for the new (tiny) device rect
    }, NOODLE_ANIM_MS);
  }
}
function exitNoodleMode() {
  if (noodleState !== 'flying' && noodleState !== 'cornered') return;   // normal/returning: nothing to do
  if (noodleAnimTimer) { clearTimeout(noodleAnimTimer); noodleAnimTimer = null; }   // D1 reverse: cancel the in-flight finalize
  stopNoodleClock();                                                        // tasks_3#4: exit ALWAYS stops the clock
  const s = noodleSavedRect || devState();
  document.documentElement.classList.add('noodle-anim');   // animate the return flight too (CSS plays back from current values)
  setDev(s.x, s.y, s.w, s.h);                             // "to": EXACTLY the saved rect
  els.noodleScene.classList.add('hidden');                // the bowl goes away as the device leaves
  document.documentElement.classList.remove('noodle');
  noodleState = 'returning';                              // synchronous flip
  if (!noodleAnimTimer) {
    noodleAnimTimer = setTimeout(() => {   // return finalize: home, exactly where we were
      noodleAnimTimer = null;
      document.documentElement.classList.remove('noodle-anim');
      noodleSavedRect = null;
      noodleState = 'normal';
      syncIgnoreMouse();   // re-evaluate pass-through for the restored rect
    }, NOODLE_ANIM_MS);
  }
}

// ---------- noodle clock (tasks_3#4): elapsed time of the current noodling ----------
let noodleClockTimer = null;      // setInterval id while running, or null when not counting
let noodleClockStartedAt = 0;     // Date.now() at entry — "这次泡面"的起算点
function noodleClockFormat(ms) {   // <1h → m:ss ; ≥1h → h:mm:ss（floor 秒）
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return (h > 0 ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(ss).padStart(2, '0');
}
function renderNoodleClock() { els.noodleTime.textContent = noodleClockFormat(Date.now() - noodleClockStartedAt); }
function stopNoodleClock() { if (noodleClockTimer != null) { clearInterval(noodleClockTimer); noodleClockTimer = null; } }
function startNoodleClock() { stopNoodleClock(); noodleClockStartedAt = Date.now(); renderNoodleClock(); noodleClockTimer = setInterval(renderNoodleClock, 1000); }

// ---------- corner-device right-click menu (D2②): restore / quit — #lib-menu pattern ----------
function showNoodleMenu(clientX, clientY) {
  els.noodleMenu.classList.remove('hidden');
  // Fixed-positioned in canvas coords; clamp so the popup stays on screen.
  const mw = els.noodleMenu.offsetWidth || 0;
  const mh = els.noodleMenu.offsetHeight || 0;
  let x = clientX, y = clientY;
  if (x + mw > window.innerWidth) x = Math.max(0, window.innerWidth - mw);
  if (y + mh > window.innerHeight) y = Math.max(0, window.innerHeight - mh);
  els.noodleMenu.style.left = Math.max(0, x) + 'px';
  els.noodleMenu.style.top = Math.max(0, y) + 'px';
}
function hideNoodleMenu() { els.noodleMenu.classList.add('hidden'); }
els.app.addEventListener('contextmenu', (e) => {
  if (noodleState !== 'cornered') return;   // D2②: the menu is a corner-state affordance only
  e.preventDefault();                       // suppress the browser default menu; ours takes over
  showNoodleMenu(e.clientX, e.clientY);
});
document.addEventListener('click', (e) => {
  if (els.noodleMenu.classList.contains('hidden')) return;
  if (e.target.closest && e.target.closest('#noodle-menu')) return;   // a menu item handled it
  hideNoodleMenu();
});
els.noodleMenuRestore.addEventListener('click', () => { hideNoodleMenu(); exitNoodleMode(); });
els.noodleMenuQuit.addEventListener('click', () => { hideNoodleMenu(); quitApp(); });


// keyboard
window.addEventListener('keydown', (e) => {
  // F11 / Esc work in EVERY view (shelf included) — before the book guard.
  if (e.key === 'F11') {
    e.preventDefault();
    // D5: OS immersive fullscreen and the corner noodle device cannot coexist —
    // F11 is ignored entirely while in noodle mode; after restore it works as usual.
    if (noodleState !== 'normal') return;
    // PLAN TWO: the window's bounds never move; zen still does window work (fullscreen/topmost) via main, decided here.
    toggleZen();
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    const overlayOpen = !els.tocDrawer.classList.contains('hidden')
      || !els.fnPanel.classList.contains('hidden')
      || !els.settingsPanel.classList.contains('hidden');
    // D1: a panel always wins — Esc closes it and does nothing else.
    if (overlayOpen) { closeToc(); closeFnPanel(); els.settingsPanel.classList.add('hidden'); return; }
    if (e.repeat) return;   // D1: auto-repeat never triggers anything (held-key guard)
    // D2②: the corner right-click menu is a system-style popup — Esc closes only it.
    if (!els.noodleMenu.classList.contains('hidden')) { hideNoodleMenu(); return; }
    // D5: zen keeps TODAY's semantics exactly — bare Esc in zen quits (regression pin).
    if (zenOn) { quitApp(); return; }
    if (noodleState === 'normal') {
      const act = readEscAction();   // tasks_3#5: setting-driven Esc (quit / tray default / noodle)
      if (act === 'quit') { quitApp(); return; }
      if (act === 'tray') { minimizeToTray(); return; }
      // D2①: first press opens a 500ms grace window; a second press inside it is the
      // real "quit" (double-Esc confirm — frameless windows have no title-bar X).
      if (noodleQuitTimer) { clearTimeout(noodleQuitTimer); noodleQuitTimer = null; quitApp(); return; }
      noodleQuitTimer = setTimeout(() => {
        noodleQuitTimer = null;
        // D5: the easter egg is entered ONLY from normal·non-zen (a F11 during the
        // grace window must not be overridden by a stale timer).
        if (!zenOn) enterNoodleMode();
      }, NOODLE_QUIT_GRACE_MS);
    } else {
      exitNoodleMode();   // flying/cornered → head home; returning → no-op (already there)
    }
  }
  if (!book) { if (e.key === 'Enter') openBook(); return; }
  switch (e.key) {
    case 'ArrowRight': case 'PageDown': case ' ': case 'Enter':
      e.preventDefault(); nextPage(); break;
    case 'ArrowLeft': case 'PageUp': case 'Backspace':
      e.preventDefault(); prevPage(); break;
    case 'Home': e.preventDefault(); loadChapter(0, 0); break;
    case 'End': e.preventDefault(); loadChapter(book.spine.length - 1, 'bottom'); break;
    case 'm': case 'M': e.preventDefault(); toggleMode(); break;
    case 't': case 'T': e.preventDefault(); toggleToc(); break;
  }
});

// auto-open (CLI / external) — main process already parsed the book.
// Guarded per-function: a missing/broken/partial preload must never stop the
// rest of init (applyTheme/applyMode/renderLibrary below).
try {
  if (window.reader && typeof window.reader.onAutoOpen === 'function') {
    window.reader.onAutoOpen((res) => {
      diag('onAutoOpen fired ok=' + (res && res.ok));
      if (res && res.ok) applyBook(res).catch(e => diag('applyBook error: ' + (e && e.stack || e)));
    });
  }
  if (window.reader && typeof window.reader.onAutoOpenError === 'function') {
    window.reader.onAutoOpenError((msg) => { diag('onAutoOpenError: ' + msg); toast(i18n.t('toast.cannotOpen', msg || i18n.t('unknown.error'))); });
  }
} catch (e) { diag('auto-open registration failed: ' + (e && e.message)); }

// ---------- file drag & drop: dropping a book file opens it ----------
// The window is a static transparent canvas, so without an explicit
// preventDefault the OS would hand dropped files to their default handler.
// Validation happens on the main side (selectDropTarget); loadBook() below is
// REUSED UNCHANGED — an invalid drop never reaches flushPosition/openBook.
try {
  const hasFiles = (e) => !!(e && e.dataTransfer && (
    (e.dataTransfer.types && Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') >= 0) ||
    (e.dataTransfer.files && e.dataTransfer.files.length > 0)));   // jsdom synthetic events: files only, no types
  let dropHintShown = false;   // one "release to open" hint per drag session
  window.addEventListener('dragover', (e) => {
    try {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setIgnoreMouse(false);   // idempotent: capture for the drop (already false in zen)
      if (!dropHintShown) { dropHintShown = true; toast(i18n.t('drop.hint'), 1500); }
    } catch (err) { /* a drag handler must never throw */ }
  });
  window.addEventListener('dragenter', (e) => {
    try {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setIgnoreMouse(false);   // idempotent: capture for the drop (already false in zen)
      if (!dropHintShown) { dropHintShown = true; toast(i18n.t('drop.hint'), 1500); }
    } catch (err) { /* a drag handler must never throw */ }
  });
  window.addEventListener('dragleave', () => {
    try {
      syncIgnoreMouse();       // restore the normal pass-through decision
      dropHintShown = false;   // session ended: allow the hint again next time
    } catch (err) { /* a drag handler must never throw */ }
  });
  window.addEventListener('drop', (e) => {
    try {
      if (!hasFiles(e)) return;
      e.preventDefault();
      syncIgnoreMouse();       // restore normal pass-through semantics before opening
      dropHintShown = false;   // session ended: allow the hint again next time
      const paths = Array.from(e.dataTransfer.files).map((f) => f.path).filter(Boolean);
      if (paths.length === 0) { toast(i18n.t('drop.noPaths')); return; }
      window.reader.selectDrop(paths).then((sel) => {
        if (sel && sel.ok) loadBook(sel.path);   // zero-change reuse of the existing opener
        else toast(i18n.t('drop.unsupported', (((sel && sel.names) || []).join(', '))));
      }).catch((err) => toast(i18n.t('toast.openFailed', err && err.message)));
    } catch (err) { /* a drag handler must never throw */ }
  });
} catch (e) { diag('drop registration failed: ' + (e && e.message)); }

// persist position on exit
window.addEventListener('beforeunload', flushPosition);

// ---------- init ----------
i18n.apply();   // translate all static data-i18n* text for the detected/stored language
try { if (window.reader && typeof window.reader.setLang === 'function') window.reader.setLang(i18n.lang); } catch (e) {}

// Language switched in settings: refresh every DYNAMIC label (static DOM was already
// re-translated by i18n.apply inside setLang), then inform the main process so tray
// menus / dialog titles follow along.
window.addEventListener('pw-lang-changed', () => {
  applyTheme();
  applyFont();
  applyMode();
  updateUI();   // page indicator ("页 x / y" / "Page x of y")
  if (!els.library.classList.contains('hidden')) renderLibrary();   // shelf cards (未知书籍/第 X 章…)
  syncLangRadio();
  try { if (window.reader && typeof window.reader.setLang === 'function') window.reader.setLang(i18n.lang); } catch (e) {}
});

applyTheme();
applyFont();
applySize();
applyWeight();
applyLight();
applyMode();
renderLibrary();
syncInLibraryClass();   // startup view is the shelf: the light panel must clear #lib-header
