// tests/make-toc-fixture.js — build the synthetic TOC fixture toc-synth.html
//
// Pure Node CJS, zero deps, fully deterministic: every byte is computed from
// fixed literals (no clock, no randomness), so re-running produces a
// byte-identical file. Regenerate with:  node tests/make-toc-fixture.js
//
// Shape pins (must stay in lockstep with tests/toc.test.js):
//   - 18 top-level volumes            label = 示例文库.1 … 示例文库.18
//   - volume 1 has exactly 4 children 扉页,序言,插图集,正文 (in this order)
//   - 正文 has exactly 25 leaf children 篇目.01 … 篇目.25 (first is a pure leaf)
//   - volumes 2–18 each have 节.i.A / 节.i.B with 23 leaves 篇.i.X.01 … .23
//   - under 篇.2.A.01 a nested <ul> holds 7 depth-3 nodes 细.2.A.1.1 … .7
//     → maxDepth = 3 (4th level)
//   - total entries = 18 + (4+25) + 17×(2+46) + 7 = 870
// filepos values are unique, strictly ascending in document order, rendered as
// `filepos:` + 10 zero-padded digits. HTML shape mimics the old real fixture:
// outer `<div height="1em"></div><ul …>`, simple li/a attributes — extractTocTree
// only looks at ul/li/a/filepos.

'use strict';
const fs = require('fs');
const path = require('path');

let pos = 4200000; // arbitrary start; only uniqueness + monotonicity matter
function nextPos() {
  pos += 97;
  return String(pos).padStart(10, '0');
}

// node = [label, children | null]; children items are themselves nodes.
function liHtml(node, idx) {
  const [label, kids] = node;
  let s = `<li value="${idx}" height="0pt" width="0pt" align="justify">` +
    `<a href="filepos:${nextPos()}">${label}</a>`;
  if (kids && kids.length) {
    s += '<ul height="0pt" width="0pt" align="justify">' +
      kids.map((k, j) => liHtml(k, j + 1)).join('') + '</ul>';
  }
  return s + '</li>';
}

const pad2 = (n) => String(n).padStart(2, '0');

// ---- volume 1: 4 children, last one (正文) holds the 25 essay leaves ----
const vol1Children = [
  ['扉页', null],
  ['序言', null],
  ['插图集', null],
  ['正文', Array.from({ length: 25 }, (_, k) => [`篇目.${pad2(k + 1)}`, null])],
];

// ---- volumes 2–18: two sections each, 23 leaves per section ----
const vols = [];
for (let i = 2; i <= 18; i++) {
  const sections = [];
  for (const s of ['A', 'B']) {
    const leaves = Array.from({ length: 23 }, (_, k) => [`篇.${i}.${s}.${pad2(k + 1)}`, null]);
    if (i === 2 && s === 'A') {
      // first leaf (篇.2.A.01) carries a nested <ul> of 7 depth-3 nodes → maxDepth=3
      leaves[0] = [leaves[0][0], Array.from({ length: 7 }, (_, k) => [`细.2.A.1.${k + 1}`, null])];
    }
    sections.push([`节.${i}.${s}`, leaves]);
  }
  vols.push([`示例文库.${i}`, sections]);
}

const top = [['示例文库.1', vol1Children], ...vols];
const html = '<div height="1em"></div><ul width="0pt" align="justify">' +
  top.map((n, j) => liHtml(n, j + 1)).join('') + '</ul>';

// ---- self-check before writing (guards the shape pins) ----
const links = html.match(/filepos:(\d+)/g);
if (!links || links.length !== 870) throw new Error(`expected 870 filepos links, got ${links && links.length}`);
let prev = -1;
for (const m of html.match(/filepos:(\d+)/g)) {
  const p = parseInt(m.slice(8), 10); // digits after 'filepos:'
  if (!(p > prev)) throw new Error(`filepos not strictly ascending at ${m}`);
  prev = p;
}
if (new Set(links).size !== links.length) throw new Error('duplicate filepos values');

const out = path.join(__dirname, 'fixtures', 'toc-synth.html');
fs.writeFileSync(out, html, 'utf8');
console.log(`wrote ${out}: ${Buffer.byteLength(html)} bytes, 870 entries (unique ascending filepos)`);
