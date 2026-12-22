// tests/orphan-line.test.js — 末行孤字/标点回拉 bug (S1 RED pin, TDD)
//
// 本批次契约（修复由 S2 执行；本文件在修复前钉住 RED，修复后必须全绿）：
//   paged 模式 computePageTops() 对原始切点做后处理
//     punctStartFix(snapWordStart(pageEnd(start), total), start)
//   当"下页首字是标点"时，punctStartFix 持续把边界回拉到非标点处——即使本页
//   明明装得下该末行。用户实例：P1=28 字恰好满页（5 行 × 28px = 140px），
//   P2 以"（"开头 → 原始 fit 边界就是 28，但现状被回拉成 cuts=[0,26,51]，
//   末行【光。】成为下一页孤字/断行头。S2 的修复必须让 T1/T3 变绿（cuts
//   [0,28,51]、pageText(w,0) 以"床前明月光。"结尾），同时不得破坏恒绿用例：
//   snapWordStart 英文断词保护 (T4)、反向孤标点钉 (T5)、章末单页 (T6)、
//   终止/覆盖不变式 (T7)。
//
// 几何推导（installSyntheticLayout 合成模型）：
//   height(text node) = ceil(trim(nodeValue).length / charsPerLine) * lineH，
//   fits ⟺ overlay.scrollHeight ≤ clientHeight(=viewport)。
//   MODEL {lineH:28, CPL:6, imgH:200, viewport:140} → 每页恰好 5 行 (5*28=140)。
//   FILLER = 22 个无标点 CJK；P1 = FILLER + "床前明月光。" = 28 字，
//   ceil(28/6)=5 行 → 恰好整页 140px（scrollHeight === clientHeight，fit）。
//   P2 任意字符都会使 overlay ≥ 168px > 140 → pageEnd(0) 的原始 fit 边界恰为 28；
//   现状唯一能移动它的就是 punctStartFix：28→'。'(27)→'光'(26)，cuts=[0,26,51]（RED）。
'use strict';
const { test, assert, assertEq } = require('./harness');
const { createAppEnv, installSyntheticLayout } = require('./browser');

// 22 个 CJK（天干+地支）：无标点、无 ASCII → 合成模型下行宽算术精确。
const FILLER = '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥';

// T1/T3/T5/T6 共用几何：每页恰好 5 行 × 28px = 140px viewport。
const MODEL = { lineH: 28, charsPerLine: 6, imgH: 200, viewport: 140 };

function setup(html, opts) {
  const dom = createAppEnv();
  installSyntheticLayout(dom, Object.assign({}, MODEL, opts || {}));
  const w = dom.window;
  // run the REAL preprocessor before the chapter enters the content DOM (same as app)
  w.document.getElementById('page-content').innerHTML = w.fixInlineGlyphs(html);
  return w;
}

const stripWS = (s) => s.replace(/\s+/g, '');

function pageText(w, k) {
  w.buildDisplay(k);
  const out = [];
  const tw = w.document.createTreeWalker(
    w.document.getElementById('page-display'), w.NodeFilter.SHOW_TEXT);
  let n;
  while ((n = tw.nextNode())) {
    if (!n.nodeValue) continue;
    // visible text only: the .img-token span is display:none — never paints
    const p = n.parentElement;
    if (p && p.closest && p.closest('.img-token')) continue;
    out.push(n.nodeValue);
  }
  return out.join('');
}

// P1：28 字恰好满页（5 行 × 28px = 140px viewport）。
const P1_HTML = '<p align="justify">' + FILLER + '床前明月光。</p>';

test('T1 RED·用户实例: P2 以"（"开头 → 原始 fit 切点 [0,28,51]，末行【光。】不得被剥走', async () => {
  const w = setup(P1_HTML + '<p align="justify">（' + FILLER.slice(0, 30) + '</p>');
  await w.repaginateNow();
  const cuts = w.__internals.pageCharCuts.slice();
  assertEq(JSON.stringify(cuts), JSON.stringify([0, 28, 51]),
    'cuts must be [0,28,51] (raw fit boundary; punctStartFix must not pull it back)');
  const p0 = pageText(w, 0);
  assert(p0.endsWith('床前明月光。'),
    'page 0 keeps its final line "床前明月光。" (got tail: …' + stripWS(p0).slice(-8) + ')');
  assert(pageText(w, 1).startsWith('（'),
    'page 1 starts with P2\'s opening paren (got head: "' + pageText(w, 1).slice(0, 4) + '")');
});

test('T2 对照翻转·恒绿: 同几何但 P2 以汉字"注"开头 → [0,28,51]（钉住触发条件=后续内容以标点开头）', async () => {
  const w = setup(P1_HTML + '<p align="justify">注' + FILLER.slice(0, 30) + '</p>');
  await w.repaginateNow();
  assertEq(JSON.stringify(w.__internals.pageCharCuts), JSON.stringify([0, 28, 51]),
    'non-punct P2 start already pins [0,28,51] with current code');
});

test('T3 RED·收尾标点变体: P2 以"。"+填充开头 → 切点仍须为 [0,28,51]', async () => {
  const w = setup(P1_HTML + '<p align="justify">。' + FILLER.slice(0, 30) + '</p>');
  await w.repaginateNow();
  assertEq(JSON.stringify(w.__internals.pageCharCuts), JSON.stringify([0, 28, 51]),
    'cuts must be [0,28,51] (current code pulls back to 26)');
  const p0 = pageText(w, 0);
  assert(p0.endsWith('床前明月光。'),
    'page 0 keeps "床前明月光。" as its final line (got tail: …' + stripWS(p0).slice(-8) + ')');
});

test('T4 恒绿·英文断词保护: cut snaps to word start → [0,11,22]', async () => {
  // viewport=56 = exactly 2 lines; CPL=10. Raw fit end of page 1 is 20 (inside
  // "KLMNOPQRSTU"); snapWordStart pulls it back to the word start at index 11.
  const w = setup('<p align="justify">ABCDEFGHIJ KLMNOPQRSTU</p>',
    { lineH: 28, charsPerLine: 10, imgH: 200, viewport: 56 });
  await w.repaginateNow();
  assertEq(JSON.stringify(w.__internals.pageCharCuts), JSON.stringify([0, 11, 22]),
    'snapWordStart behavior must be identical before and after the fix');
});

test('T5 恒绿·反向孤标点钉 (T1 场景): 页内容健全性（防"只回拉纯标点"的错误实现变体）', async () => {
  const w = setup(P1_HTML + '<p align="justify">（' + FILLER.slice(0, 30) + '</p>');
  await w.repaginateNow();
  assert(pageText(w, 0).length > 0, 'page 0 non-empty');
  const p2 = stripWS(pageText(w, 1));
  assert(p2.length >= 6 && !/^\p{P}+$/u.test(p2),
    'page 2 has ≥6 visible chars and is not a pure punctuation string (got head: "' + p2.slice(0, 8) + '")');
});

test('T6 恒绿·章末单页: 仅 P1 一个块 → cuts [0,28]，共 1 页', async () => {
  const w = setup(P1_HTML);
  await w.repaginateNow();
  assertEq(JSON.stringify(w.__internals.pageCharCuts), JSON.stringify([0, 28]),
    'single exactly-full chapter = one page');
});

test('T7 恒绿·终止/覆盖不变式: 标点密集文本仍严格递增、全覆盖、每页非空', async () => {
  const w = setup('<p align="justify">' + ('甲。'.repeat(30)) + '乙</p>');
  await w.repaginateNow();
  const cuts = w.__internals.pageCharCuts.slice();
  assert(cuts.length >= 3, 'at least two pages (got ' + (cuts.length - 1) + ')');
  for (let k = 1; k < cuts.length; k++) {
    assert(cuts[k] > cuts[k - 1], 'cut ' + k + ' strictly increasing: ' + JSON.stringify(cuts));
  }
  assertEq(cuts[0], 0, 'first cut is 0');
  assertEq(cuts[cuts.length - 1], w.filteredTextLen(w.document.getElementById('page-content')),
    'last cut = total filtered chars (coverage)');
  for (let k = 0; k < cuts.length - 1; k++) {
    assert(stripWS(pageText(w, k)).length > 0, 'page ' + k + ' renders visible content');
  }
});

// (tests are registered into the shared harness; tests/run.js drives them)
