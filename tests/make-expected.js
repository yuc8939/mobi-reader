// tests/make-expected.js — regenerate tests/fixtures/*.expected.json from the
// CURRENT implementation of the paginator.
//
// Workflow when improving the pagination algorithm:
//   1. change renderer.js
//   2. npm test  ->  the failing diff shows exactly which cuts/pages changed
//   3a. UNINTENDED change  -> fix the code until npm test is green again
//   3b. INTENDED change    -> review the changed pages, then:
//        node tests/make-expected.js        (re-pin the new result)
//
// The synthetic layout model (lineH/charsPerLine/imgH/viewport) is part of
// the pin: changing it here invalidates the expected files.
'use strict';
const fs = require('fs');
const path = require('path');
const { createAppEnv, installSyntheticLayout } = require('./browser');

const MODEL = { lineH: 28, charsPerLine: 14, imgH: 200, viewport: 220 };
const FIXTURES = ['synth-en-a.html', 'synth-en-b.html'];

async function run(fixtureFile) {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', fixtureFile), 'utf8');
  const dom = createAppEnv();
  installSyntheticLayout(dom, MODEL);
  const w = dom.window;
  w.document.getElementById('page-content').innerHTML = w.fixInlineGlyphs(html);
  // visible text only: .img-token spans are display:none pagination markers
  const collect = (root) => {
    const out = [];
    const tw = w.document.createTreeWalker(root, w.NodeFilter.SHOW_TEXT);
    let n;
    while ((n = tw.nextNode())) {
      if (!n.nodeValue) continue;
      const p = n.parentElement;
      if (p && p.closest && p.closest('.img-token')) continue;
      out.push(n.nodeValue);
    }
    return out.join('');
  };
  await w.repaginateNow();
  const cuts = w.__internals.pageCharCuts.slice();
  const pages = [];
  for (let k = 0; k < cuts.length - 1; k++) {
    w.buildDisplay(k);
    const disp = w.document.getElementById('page-display');
    pages.push({
      // whitespace-stripped: whitespace-only nodes spanning a cut may
      // legitimately appear on both pages (sliceTextNodes leaves them intact)
      text: collect(disp).replace(/\s+/g, ''),
      imgs: [...disp.querySelectorAll('img')].map((i) => i.getAttribute('src')),
      hrs: disp.querySelectorAll('hr').length,
    });
  }
  return { model: MODEL, cuts, pages };
}

(async () => {
  for (const f of FIXTURES) {
    const out = path.join(__dirname, 'fixtures', f.replace(/\.html$/, '.expected.json'));
    const data = await run(f);
    fs.writeFileSync(out, JSON.stringify(data, null, 1) + '\n', 'utf8');
    console.log('wrote', path.relative(__dirname, out),
      `(${data.cuts.length - 1} pages, total=${data.cuts[data.cuts.length - 1]})`);
  }
})();
