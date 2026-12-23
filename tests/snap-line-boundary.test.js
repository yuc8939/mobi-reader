// tests/snap-line-boundary.test.js — snapLineStart() contract (task 114)
//
// Real bug (bad1.azw3 ch.7): the fit probe's scrollHeight is insensitive inside
// one line box, so a page cut could land MID-LINE when a tall image ate most of
// the page — "图" closed one page while "片权利和来源（IMAGE CREDIT）：…" opened
// the next. The fix snaps every cut back to the start of the visual line it
// splits: the whole line moves pages instead of being torn in half.
//
// snapLineStart() is pure given a charTop(c) oracle (the real one measures
// Range rects over live #page-content; here we inject rect tops per char).
// Contract under test:
//   ① cut between two chars on the SAME rendered line → moves to that line's start
//   ② cut already at a line boundary → unchanged (no extra backward pull)
//   ③ either side has no rect (token/block edge, -1) → raw cut kept
//   ④ snapping would land at `min` (page start; progress stall risk) → raw cut
//   ⑤ never moves FORWARD, never past min — the caller's strict-progress guard
//     owns that case alone.

const fs = require('fs');
const path = require('path');
const { test } = require('./harness');

// ---------- extract snapLineStart from renderer.js and bind a fake oracle ----
// Normalize CRLF → LF: the repo stores LF, but Windows checkouts with
// core.autocrlf=true (GitHub Actions runners set it globally) yield CRLF,
// which would break the LF-based slice markers below.
const src = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8')
  .replace(/\r\n/g, '\n');
const start = src.indexOf('function snapLineStart(');
if (start < 0) throw new Error('snapLineStart not found in renderer.js');
// The function ends at the first line that is exactly "}" after its opening.
let end = src.indexOf('\n}\n', start);
if (end < 0) throw new Error('could not find end of snapLineStart');
const fnSrc = src.slice(start, end + 2);

function makeSnap(charTops) {
  const charTopGlobal = (c) => (c in charTops ? charTops[c] : -1);
  // eslint-disable-next-line no-new-func
  return new Function('charTopGlobal', fnSrc + '; return snapLineStart;')(charTopGlobal);
}

// ① same line → pull back to line start.
//    one long line at top=58 covering 10..39, cut lands after "图" (idx 24).
test('① same-line cut snaps to line start', () => {
  const tops = {};
  for (let c = 10; c <= 39; c++) tops[c] = 58;      // all one line
  if (makeSnap(tops)(24, 0) !== 10) throw new Error('expected 10');
});

// ② already at a boundary → unchanged. char 39 ends the line (top=58), char 40
//    is on top=100 → cut at 40 must stay 40.
test('② boundary cut unchanged', () => {
  const tops = {};
  for (let c = 10; c <= 39; c++) tops[c] = 58;
  tops[40] = 100;
  if (makeSnap(tops)(40, 0) !== 40) throw new Error('expected 40');
});

// ③ missing rect on either side → raw cut kept (conservative).
test('③ next-char rect missing → raw', () => {
  const tops = { 10: 58, 11: 58 };                 // 12 has no rect (-1)
  if (makeSnap(tops)(12, 0) !== 12) throw new Error('expected 12');
});

test('③ prev-char rect missing → raw', () => {
  const snap = makeSnap({ 9: -1 });                // prev char has no rect (img-token)
  if (snap(10, 0) !== 10) throw new Error('expected 10');
});

// ④ line starts exactly at min → cannot snap (stall risk), keep raw cut.
test('④ line-start == min keeps raw', () => {
  const tops = { 5: 70 };                          // char on its own line; cut 6 with min=6
  if (makeSnap(tops)(6, 6) !== 6) throw new Error('expected 6');
});

// ⑤ never moves forward / below min — the walk-back stops at the first differing top.
test('⑤ walk-back stops at previous line', () => {
  const tops = {};
  for (let c = 10; c <= 14; c++) tops[c] = 58;     // line A
  for (let c = 15; c <= 39; c++) tops[c] = 100;    // line B starts at 15
  if (makeSnap(tops)(24, 0) !== 15) throw new Error('expected 15');
});

// c <= 0 guard.
test('c=0 → raw', () => {
  if (makeSnap({ [-1]: 1 })(0, 0) !== 0) throw new Error('expected 0');
});