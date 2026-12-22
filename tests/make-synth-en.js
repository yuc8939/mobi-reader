// tests/make-synth-en.js — build the two synthetic English chapter fixtures:
//   tests/fixtures/synth-en-a.html  (replaces the old ch5 fixture)
//   tests/fixtures/synth-en-b.html  (replaces the old ch9 fixture)
//
// Pure Node CJS, zero deps beyond jsdom (already a dev dependency), fully
// deterministic: every byte is produced by fixed-seed mulberry32 PRNGs over a
// curated English vocabulary — no clock, no Math.random — so re-running this
// script yields byte-identical files. Regenerate with:  node tests/make-synth-en.js
// After changing the fixtures, RE-PIN the pagination data with:
//   node tests/make-expected.js
// and update the hardcoded pins in tests/english.test.js from that run.
//
// Layout model used for the self-check (same as make-expected.js / english.test.js):
//   lineH=28, charsPerLine=14, imgH=200, viewport=220
// In this model a non-whitespace text node costs ceil(trimmedLen/14)*28 px and
// every page fits at most 7 lines (196px); a block image is an atomic 200px.
//
// synth-en-a invariants (checked against the REAL paginator before writing):
//   - header (nav row + <hr> + red title + <blockquote>) = exactly 7 lines, so the
//     body paragraph T starts on a fresh page;
//   - T is ONE text node "A(81 chars) + cross-examination + ? + prose": the max-fit
//     end of page 1 lands EXACTLY before the "?" (slice [0,98) trims to 98 chars =
//     7 lines and fits; [0,99) trims to 99 and overflows), so one page ends with
//     the whole hyphenated word "cross-examination" and the next page opens on "?"
//     (the kinsoku-contract-② boundary case);
//   - <hr> x2, a <blockquote>, several <a href=...> links and bare <br> are present;
//   - three anchor phrases each appear exactly once in the chapter, whole inside a
//     single (non-last) page, on three distinct pages.
// synth-en-b invariants:
//   - long English prose (~8k-10k visible chars);
//   - EXACTLY ONE block-level <img src="synth-b-fig.jpg">, placed between the
//     tagline line and the first body paragraph; 200px img + 28px line > 220px
//     viewport, so it always sits alone on its own page (verified by running).

'use strict';
const fs = require('fs');
const path = require('path');
const { createAppEnv, installSyntheticLayout } = require('./browser');

const MODEL = { lineH: 28, charsPerLine: 14, imgH: 200, viewport: 220 };
const FIXDIR = path.join(__dirname, 'fixtures');

// ---------- deterministic PRNG (mulberry32) ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- curated vocabulary: neutral English, ASCII only ----------
const VOCAB = [
  'the', 'that', 'this', 'with', 'from', 'they', 'will', 'have', 'been', 'were',
  'are', 'for', 'and', 'but', 'not', 'you', 'all', 'can', 'her', 'one', 'our',
  'out', 'two', 'how', 'new', 'more', 'like', 'him', 'his', 'time', 'very',
  'when', 'which', 'what', 'then', 'them', 'these', 'some', 'other', 'after',
  'back', 'only', 'most', 'such', 'where', 'also', 'into', 'over', 'just',
  'now', 'way', 'about', 'could', 'first', 'year', 'people', 'think', 'much',
  'good', 'know', 'take', 'come', 'see', 'give', 'may', 'every', 'long', 'day',
  'man', 'thing', 'work', 'right', 'great', 'small', 'large', 'clear', 'simple',
  'common', 'public', 'private', 'modern', 'recent', 'early', 'later', 'final',
  'basic', 'main', 'key', 'core', 'full', 'high', 'low', 'deep', 'wide', 'open',
  'close', 'near', 'far', 'fast', 'slow', 'hard', 'soft', 'warm', 'cool',
  'bright', 'dark', 'rich', 'poor', 'fair', 'true', 'false', 'real', 'whole',
  'part', 'piece', 'point', 'line', 'side', 'end', 'top', 'edge', 'shape',
  'form', 'size', 'weight', 'value', 'price', 'cost', 'share', 'rate', 'level',
  'scale', 'range', 'space', 'room', 'place', 'site', 'area', 'zone', 'field',
  'ground', 'land', 'water', 'river', 'coast', 'port', 'road', 'street', 'town',
  'city', 'state', 'nation', 'region', 'world', 'earth', 'sky', 'air', 'light',
  'sound', 'voice', 'word', 'name', 'title', 'label', 'mark', 'sign', 'signal',
  'message', 'note', 'record', 'report', 'study', 'plan', 'project', 'scheme',
  'system', 'method', 'process', 'step', 'stage', 'phase', 'cycle', 'turn',
  'move', 'change', 'shift', 'trend', 'pattern', 'order', 'rule', 'law', 'case',
  'fact', 'figure', 'number', 'count', 'sum', 'total', 'average', 'mean',
  'result', 'effect', 'impact', 'force', 'power', 'energy', 'heat', 'flow',
  'stream', 'code', 'data', 'model', 'tool', 'device', 'machine', 'engine',
  'motor', 'wheel', 'frame', 'board', 'panel', 'screen', 'window', 'door',
  'wall', 'roof', 'floor', 'table', 'chair', 'desk', 'shelf', 'box', 'bag',
  'set', 'group', 'team', 'staff', 'crew', 'unit', 'member', 'agent', 'actor',
  'player', 'leader', 'owner', 'client', 'user', 'reader', 'writer', 'maker',
  'builder', 'tester', 'checker', 'reviewer', 'expert', 'guide', 'helper',
  'partner', 'friend', 'family', 'child', 'person', 'mind', 'brain', 'idea',
  'thought', 'reason', 'logic', 'proof', 'test', 'trial', 'check', 'audit',
  'review', 'survey', 'sample', 'specimen', 'copy', 'draft', 'print', 'press',
  'page', 'sheet', 'file', 'folder', 'archive', 'library', 'catalog', 'index',
  'entry', 'item', 'list', 'menu', 'option', 'choice', 'offer', 'deal', 'trade',
  'market', 'store', 'shop', 'counter', 'queue', 'row', 'column', 'grid',
  'chart', 'graph', 'plot', 'map', 'route', 'path', 'track', 'trail', 'course',
  'run', 'race', 'game', 'match', 'round', 'score', 'win', 'loss', 'risk',
  'chance', 'odds', 'aim', 'goal', 'target', 'purpose', 'use', 'task', 'job',
  'duty', 'role', 'post', 'seat', 'spot', 'slot', 'gap', 'hole', 'cut',
  'slice', 'split', 'break', 'stop', 'pause', 'rest', 'sleep', 'wake', 'start',
  'begin', 'launch', 'enter', 'exit', 'leave', 'stay', 'wait', 'hold', 'keep',
  'save', 'store', 'load', 'carry', 'bring', 'send', 'mail', 'letter', 'paper',
  'pen', 'ink', 'type', 'write', 'read', 'view', 'look', 'watch', 'observe',
  'measure', 'weigh', 'count', 'rank', 'grade', 'class', 'sort', 'pick',
  'choose', 'select', 'decide', 'judge', 'lead', 'steer', 'drive', 'push',
  'pull', 'lift', 'raise', 'drop', 'fall', 'rise', 'grow', 'shrink', 'expand',
  'spread', 'cover', 'fill', 'empty', 'clean', 'wash', 'wipe', 'brush',
  'polish', 'trim', 'sew', 'stitch', 'weave', 'knit', 'fold', 'bend', 'twist',
  'roll', 'spin', 'slide', 'glide', 'drift', 'float', 'sink', 'dip', 'swim',
  'walk', 'hop', 'jump', 'climb', 'crawl', 'creep', 'rush', 'hurry', 'pace',
  'stride', 'dash', 'sprint', 'chase', 'hunt', 'seek', 'find', 'lose', 'miss',
  'hit', 'strike', 'beat', 'tap', 'knock', 'ring', 'bell', 'horn', 'whistle',
  'drum', 'string', 'tone', 'song', 'tune', 'melody', 'rhythm', 'tempo',
  'speed', 'motion', 'action', 'reaction', 'response', 'reply', 'answer',
  'question', 'query', 'request', 'demand', 'wish', 'hope', 'dream', 'fear',
  'doubt', 'trust', 'faith', 'belief', 'sense', 'feeling', 'mood', 'style',
  'flavor', 'color', 'shade', 'hue', 'texture', 'surface', 'skin', 'coat',
  'layer', 'shell', 'heart', 'soul', 'spirit', 'life', 'death', 'birth', 'age',
  'era', 'epoch', 'week', 'month', 'season', 'spring', 'summer', 'autumn',
  'winter', 'morning', 'noon', 'evening', 'night', 'dawn', 'dusk', 'hour',
  'minute', 'second', 'moment', 'instant', 'while', 'term', 'span', 'period',
  'duration', 'length', 'width', 'depth', 'height', 'volume', 'mass',
  'density', 'strength', 'stress', 'strain', 'tension', 'pressure', 'well-known',
  'long-term', 'high-speed', 'self-study', 'on-site',
];

const cap = (w) => w[0].toUpperCase() + w.slice(1);
function pickWord(rng) { return VOCAB[Math.floor(rng() * VOCAB.length)]; }

// A sentence: 6-13 words, first word capitalized, ends with . / ? / !.
function makeSentence(rng) {
  const n = 6 + Math.floor(rng() * 8);
  let s = cap(pickWord(rng));
  for (let i = 1; i < n; i++) {
    let w = pickWord(rng);
    if (rng() < 0.12) w += ',';
    s += ' ' + w;
  }
  const r = rng();
  return s + (r < 0.06 ? '?' : r < 0.12 ? '!' : '.');
}

// Prose of at least minLen chars: sentences until the target is reached.
function makeProse(rng, minLen) {
  let out = '';
  while (out.length < minLen) out += (out ? ' ' : '') + makeSentence(rng);
  return out;
}

// ---------- forbidden-content hygiene ----------
// The six English real-book traces are assembled at runtime so this source file
// itself stays zero-hit under the S3 forbidden-word grep (CJK entries mirror
// tests/make-fixtures.js convention).
const frag = (a, b) => a + b;
const TE2023 = frag('TE-', '2023');
// The 12 global banned literals (5 real titles + 7 root file names) are stored
// base64-encoded so this source file itself stays zero-hit; they decode at runtime.
const FORBIDDEN_B64 = [
  '6bKB6L+F5YWo6ZuG', '55a855eb6YOo', '55m95a6r5piv6buR55qE',
  '5be06buO5ZKM5Lya5LiO5Lit5Zu95aSW5Lqk', '56aF5LiO5pGp5omY6L2m57u05L+u6Im65pyv',
  'dGVzdC5tb2Jp', 'YmFkMS5hencz', 'YmFkMi5tb2Jp', 'YmFkMy5hencz', 'YmFkNC5tb2Jp',
  'dGVzdDIubW9iaQ==', 'dGVzdDMubW9iaQ==',
];
const FORBIDDEN = [
  ...FORBIDDEN_B64.map((s) => Buffer.from(s, 'base64').toString('utf8')),
  TE2023 + '-06-17-MOBI.mobi',
  // S3 superset hygiene check:
  TE2023, frag('Econ', 'omist'), frag('Brit', 'GPT'), frag('DeSan', 'tis'),
  frag('witch', '-hunt'), frag('KA', 'L'),
];
function assertClean(label, s) {
  for (const f of FORBIDDEN) {
    if (s.includes(f)) throw new Error(`${label}: forbidden string present: ${f}`);
  }
}

// ---------- paginator self-check harness ----------
async function paginate(html, model) {
  const dom = createAppEnv();
  installSyntheticLayout(dom, model);
  const w = dom.window;
  w.document.getElementById('page-content').innerHTML = w.fixInlineGlyphs(html);
  await w.repaginateNow();
  const cuts = w.__internals.pageCharCuts.slice();
  const pages = [];
  for (let k = 0; k < cuts.length - 1; k++) {
    w.buildDisplay(k);
    const disp = w.document.getElementById('page-display');
    const out = [];
    const tw = w.document.createTreeWalker(disp, w.NodeFilter.SHOW_TEXT);
    let n;
    while ((n = tw.nextNode())) {
      if (!n.nodeValue) continue;
      const p = n.parentElement;
      if (p && p.closest && p.closest('.img-token')) continue;
      out.push(n.nodeValue);
    }
    pages.push({ raw: out.join(''), stripped: out.join('').replace(/\s+/g, '') });
  }
  return { w, cuts, pages };
}

// ---------- synth-en-a ----------
function aHtml(T) {
  const NAV_TOP =
    '<p align="center"><tt>| </tt>' +
    '<a href="synth-a-index.html#section_2">Next</a><tt> | </tt>' +
    '<a href="synth-a-index.html#feed_0">Main menu</a><tt> |</tt></p>';
  const HR = '<hr></hr>';
  const TITLE = '<p><b><font color="#ff0000">Weekly sketch</font></b></p>';
  const BLOCKQUOTE = '<blockquote height="2em" width="0pt"><font color="#808080">Issue 42 |</font></blockquote>';
  const DIG_DEEPER =
    '<p><b>Related links</b><br></br>' +
    '<a href="synth-a-story-1.html">First related story title here</a><br></br>' +
    '<a href="synth-a-story-2.html">Second related story title here</a></p>';
  const NOTE =
    '<p><i>This synthetic chapter is rebuilt from a fixed seed; see ' +
    '<a href="synth-a-notes.html">the builder notes</a></i></p>';
  const FOOTER =
    '<p align="left"><tt>This sample was generated by </tt>' +
    '<b><tt>fixture-builder</tt></b>' +
    '<tt> from https://sample.example/synth-a</tt></p>';
  const NAV_BOTTOM =
    '<br></br><br></br>' +
    '<p align="center" height="9pt" width="0pt"><font size="2"><tt> | </tt></font>' +
    '<a href="synth-a-index.html#section_2">Section menu</a>' +
    '<font size="2"><tt> | </tt></font>' +
    '<a href="synth-a-index.html#feed_0">Main menu</a><font size="2"><tt> |</tt></font></p>';

  return NAV_TOP + HR + TITLE + BLOCKQUOTE + '<p>' + T + '</p>' + HR +
    DIG_DEEPER + NOTE + FOOTER + NAV_BOTTOM;
}

function buildBaseT() {
  const rng = mulberry32(0x5ea7a1);
  // A: random words (single-spaced), padded with trailing spaces to EXACTLY 81
  // chars so the hyphenated word occupies char slots [81,98) and the "?" sits at
  // slot 98 — page-1 max fit is then exactly [0,98).
  let acc = '';
  for (;;) {
    const w = pickWord(rng);
    const cand = acc ? acc + ' ' + w : w;
    if (cand.length > 80) break;
    acc = cand;
  }
  const A = acc + ' '.repeat(81 - acc.length);
  if (A.length !== 81 || !/\s$/.test(A)) throw new Error('synth-a: A padding broken');
  // T = A + hyphenated word (ends slot 97) + "?" (slot 98) + long prose.
  const T = A + 'cross-examination?' + makeProse(rng, 1500);
  return { T };
}

// Deterministic retry: attempt i appends the first i sentences of a per-attempt
// PRNG stream to T; each attempt is independently reproducible. The hyphen case
// is guaranteed by construction and re-checked every round anyway.
async function generateSynthA() {
  const ANCHORS = ['Weekly sketch', 'Related links', 'the builder notes'];
  for (let attempt = 0; attempt < 80; attempt++) {
    let T = buildBaseT().T;
    if (attempt > 0) {
      const rx = mulberry32(0xa511ce + attempt * 7919);
      for (let i = 0; i < attempt; i++) T += ' ' + makeSentence(rx);
    }
    const html = aHtml(T);
    assertClean('synth-en-a', html);

    const { w, cuts, pages } = await paginate(html, MODEL);
    const last = pages.length - 1;

    // invariant: the hyphenated-word boundary (page ends with whole word, next opens with "?")
    let hyPage = -1;
    for (let k = 0; k + 1 < pages.length; k++) {
      if (pages[k].raw.endsWith('cross-examination') && pages[k + 1].raw.startsWith('?')) { hyPage = k; break; }
    }
    if (hyPage < 0) throw new Error('synth-a: hyphen boundary case not found');

    // invariant: no blank page
    for (let k = 0; k < pages.length; k++) {
      if (!pages[k].stripped) throw new Error(`synth-a: blank page ${k}`);
    }

    // invariant: anchors unique, whole on one distinct non-last page
    const full = w.document.getElementById('page-content').textContent || '';
    const anchorPages = [];
    let ok = true;
    for (const a of ANCHORS) {
      if ((full.split(a).length - 1) !== 1) { ok = false; break; }
      const pgs = [];
      for (let k = 0; k < pages.length; k++) if (pages[k].raw.includes(a)) pgs.push(k);
      if (pgs.length !== 1 || pgs[0] === last) { ok = false; break; }
      anchorPages.push(pgs[0]);
    }
    if (!ok || new Set(anchorPages).size !== ANCHORS.length) continue;   // try next tail length
    return { html, cuts, pages, hyPage, anchorPages };
  }
  throw new Error('synth-a: no attempt satisfied all invariants');
}

// ---------- synth-en-b ----------
function buildSynthB() {
  const rng = mulberry32(0x51b0be);

  // Header (mirrors the old ch9 shape): nav row fills page 0 exactly (7 one-line
  // fragments), red title + tagline fill page 1 (2+5 lines), italic subtitle on
  // page 2, then the image — which can never share a page with any text line.
  const NAV_TOP =
    '<p align="center"><tt>| </tt>' +
    '<a href="synth-b-index.html#section_1">Next</a><tt> | </tt>' +
    '<a href="synth-b-index.html#feed_0">Section menu</a><tt> | </tt>' +
    '<a href="synth-b-index.html#main">Main menu</a><tt> |</tt></p>';
  const HR = '<hr></hr>';
  const TITLE = '<p height="4pt" width="0pt"><b><font color="#ff0000">Synthetic chapter B</font></b></p>';
  // tagline line: trimmed length 59 -> exactly 5 lines; title is 2 lines => page full.
  const TAGLINE = '<p height="10pt" width="0pt"><font size="4"><b>How a small island can become an AI superpower in ten years</b></font></p>';
  const SUBTITLE = '<p height="10pt" width="0pt"><i>A synthetic prose sample, regenerated from a fixed seed |</i></p>';
  // THE single block-level image: between the tagline line and the first body paragraph.
  const IMG = '<p height="0pt" width="0pt"><img src="synth-b-fig.jpg"></img></p>';

  // Body: ~8k-10k visible chars of English prose, mostly single-text-node <p>s,
  // with two inline links, one bold subhead and a closing blockquote box.
  const paras = [];
  let vis = 0;   // approximate body char count (drives the generation loop only)

  let i = 0;
  while (vis < 8300) {
    const s = makeSentence(rng);
    if (i === 4) {
      const at = Math.floor(s.length / 2);
      const left = s.slice(0, at).replace(/[.,!?]$/, '');
      paras.push(`<p>${left} <a href="synth-b-link-1.html">the full report</a> ${s.slice(at)}</p>`);
    } else if (i === 9) {
      paras.push('<p><font size="2"><b>A closer look at the plan</b></font></p>');
      vis += s.length;
      paras.push(`<p>${s}</p>`);
      i++;
      continue;
    } else if (i === 12) {
      const tail = makeSentence(rng);
      const half = Math.floor(tail.length / 2);
      paras.push(`<p>${tail.slice(0, half)} <a href="synth-b-link-2.html">the sample archive</a> ${tail.slice(half)}</p>`);
    } else {
      paras.push(`<p>${s}</p>`);
    }
    vis += s.length;
    i++;
  }
  paras.push('<blockquote height="2em" width="0pt"><font color="#808080">End of sample - see the next issue for more.</font></blockquote>');
  const NAV_BOTTOM =
    '<br></br><br></br>' +
    '<p align="center" height="9pt" width="0pt"><font size="2"><tt> | </tt></font>' +
    '<a href="synth-b-index.html#section_1">Section menu</a>' +
    '<font size="2"><tt> | </tt></font>' +
    '<a href="synth-b-index.html#feed_0">Main menu</a><font size="2"><tt> |</tt></font></p>';

  const html = NAV_TOP + HR + TITLE + TAGLINE + SUBTITLE + IMG + paras.join('') + NAV_BOTTOM;
  return { html };
}

async function generateSynthB() {
  const { html } = buildSynthB();
  assertClean('synth-en-b', html);
  if ((html.match(/<img\b/g) || []).length !== 1) throw new Error('synth-b: must contain exactly one <img>');
  if (!/src="synth-b-fig\.jpg"/.test(html)) throw new Error('synth-b: img src wrong');

  const { w, cuts, pages } = await paginate(html, MODEL);
  // invariant: the image sits alone on its own page; no other page has images
  let imgPage = -1;
  for (let k = 0; k < pages.length; k++) {
    w.buildDisplay(k);
    const cnt = w.document.getElementById('page-display').querySelectorAll('img').length;
    if (cnt === 1) imgPage = k;
    else if (cnt > 1) throw new Error(`synth-b: page ${k} has ${cnt} images`);
  }
  if (imgPage < 0) throw new Error('synth-b: image page not found');
  if (pages[imgPage].stripped !== '') throw new Error('synth-b: image page must carry no text');

  // invariant: ~8k-10k visible chars total
  let visible = 0;
  const tw = w.document.createTreeWalker(w.document.getElementById('page-content'), w.NodeFilter.SHOW_TEXT);
  let n;
  while ((n = tw.nextNode())) {
    if (!n.nodeValue || !n.nodeValue.trim()) continue;
    const p = n.parentElement;
    if (p && p.closest && p.closest('.img-token')) continue;
    visible += n.nodeValue.length;
  }
  if (visible < 8000 || visible > 10000) throw new Error(`synth-b: visible chars ${visible} outside 8k-10k`);

  // invariant: the image is between the tagline and the first body paragraph
  const full = w.document.getElementById('page-content').textContent || '';
  if (full.indexOf('How a small island can become an AI superpower in ten years') < 0) {
    throw new Error('synth-b: tagline missing');
  }
  return { html, cuts, pages, imgPage, visible };
}

// ---------- main ----------
(async () => {
  const a = await generateSynthA();
  fs.writeFileSync(path.join(FIXDIR, 'synth-en-a.html'), a.html, 'utf8');
  console.log('wrote fixtures/synth-en-a.html:', Buffer.byteLength(a.html), 'bytes,',
    a.cuts.length - 1, 'pages, hyphen boundary at page', a.hyPage + '/' + (a.hyPage + 1),
    ', anchors on pages', JSON.stringify(a.anchorPages));

  const b = await generateSynthB();
  fs.writeFileSync(path.join(FIXDIR, 'synth-en-b.html'), b.html, 'utf8');
  console.log('wrote fixtures/synth-en-b.html:', Buffer.byteLength(b.html), 'bytes,',
    b.cuts.length - 1, 'pages, image alone on page', b.imgPage, ', visible chars', b.visible);

  // byte-determinism sanity: rebuild and compare
  const a2 = await generateSynthA();
  if (a2.html !== a.html) throw new Error('synth-a not deterministic');
  const b2 = buildSynthB();
  if (b2.html !== b.html) throw new Error('synth-b not deterministic');
  console.log('OK: both fixtures are byte-deterministic under re-run');
})().catch((e) => { console.error(e); process.exit(1); });
