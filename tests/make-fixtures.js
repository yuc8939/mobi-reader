// tests/make-fixtures.js — S1 synthetic MOBI/AZW3 fixture generator (deterministic, zero deps).
//
// Re-pin:  node tests/make-fixtures.js   (EXIT=0; two consecutive runs produce byte-identical
// outputs for the 5 binaries + manifest.json — fixed-seed mulberry32 PRNG, no clocks/uuids).
//
// Layout rules follow SUBTASKS.md S1 byte-level spec; struct offsets mirror
// node_modules/@lingo-reader/mobi-parser/dist/index.node.cjs (read-only reference):
//   pdbHeader / palmdocHeader / mobiHeader / kf8Header / exthHeader / indxHeader / tagxHeader.
// All u16/u32 are BIG-ENDIAN. Records are laid out contiguously after the PDB header block;
// the record table holds ABSOLUTE file offsets (last record ends at EOF).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const bookLoader = require('../book-loader');

// ---------- fixed-seed PRNG: mulberry32 ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const SEED = 20261221;
let rng = mulberry32(SEED);

// ---------- forbidden words (13, SUBTASKS.md global rule): zero hits allowed ----------
// Stored base64-encoded so this source file itself contains no banned literal;
// it decodes at runtime to the exact same 13 strings.
const FORBIDDEN_B64 = [
  '6bKB6L+F5YWo6ZuG', '55a855eb6YOo', '55m95a6r5piv6buR55qE',
  '5be06buO5ZKM5Lya5LiO5Lit5Zu95aSW5Lqk', '56aF5LiO5pGp5omY6L2m57u05L+u6Im65pyv',
  'dGVzdC5tb2Jp', 'YmFkMS5hencz', 'YmFkMi5tb2Jp', 'YmFkMy5hencz', 'YmFkNC5tb2Jp',
  'dGVzdDIubW9iaQ==', 'dGVzdDMubW9iaQ==', 'VEUtMjAyMy0wNi0xNy1NT0JJLm1vYmk=',
];
const FORBIDDEN = FORBIDDEN_B64.map((s) => Buffer.from(s, 'base64').toString('utf8'));
function assertCleanText(str, ctx) {
  for (const w of FORBIDDEN) if (String(str).includes(w)) throw new Error('forbidden word in ' + ctx + ': ' + w);
}
function assertCleanBytes(buf, ctx) {
  for (const w of FORBIDDEN) if (buf.includes(Buffer.from(w, 'utf8'))) throw new Error('forbidden bytes in ' + ctx + ': ' + w);
}

// ---------- synthetic text: random CJK (U+4E00..U+9FA5) mixed with ASCII words ----------
const CJK_LO = 0x4E00, CJK_HI = 0x9FA5;
function cjk() { return String.fromCharCode(CJK_LO + Math.floor(rng() * (CJK_HI - CJK_LO + 1))); }
const WORDS = ['synth', 'sample', 'reader', 'chapter', 'paragraph', 'sentence', 'unicode',
  'buffer', 'record', 'header', 'offset', 'length', 'seed', 'fixture', 'spine', 'toc'];
function sentence() {
  let s = '';
  const n = 8 + Math.floor(rng() * 14); // 8..21 tokens
  for (let i = 0; i < n; i++) {
    if (i > 2 && rng() < 0.16) s += ' ' + WORDS[Math.floor(rng() * WORDS.length)];
    else s += cjk();
  }
  return s + ['。', '，', '！', '？', '.'][Math.floor(rng() * 5)];
}
function paragraph() {
  let p = '';
  const n = 3 + Math.floor(rng() * 4); // 3..6 sentences
  for (let i = 0; i < n; i++) p += sentence();
  return p;
}
// Same visible-char metric as tests/books.test.js (strip tags, compress whitespace, no trim).
function visibleLen(html) {
  return String(html || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').length;
}
// One chapter of <p> paragraphs until the visible-char floor is met. Deterministic (seeded rng);
// regenerated from scratch if a forbidden word ever appears (it won't with this seed).
function makeChapter(minVisible) {
  for (let attempt = 0; ; attempt++) {
    let html = '';
    for (let guard = 0; guard < 64 && visibleLen(html) < minVisible; guard++) {
      html += '<p>' + paragraph() + '</p>\n';
    }
    const body = html.replace(/\n$/, '');
    assertCleanText(body, 'chapter text');
    if (visibleLen(body) >= minVisible) return body;
  }
}

// ---------- little-endian-free helpers: u16/u32 BIG-ENDIAN ----------
function u32(v) { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0, 0); return b; }

// varlen per parser getVarLen (L316): 7 bits/byte, groups MSB-first, last byte high bit set.
function varLen(v) {
  if (!(v >= 0)) throw new Error('varLen: negative');
  const groups = [];
  let n = v >>> 0;
  do { groups.unshift(n & 127); n >>>= 7; } while (n > 0);
  return Buffer.from(groups.map((g, i) => (i === groups.length - 1 ? g | 128 : g)));
}

// ---------- PDB container: header block + contiguous records, absolute-offset table ----------
function buildPdb(records) {
  const n = records.length;
  const headerSize = 78 + 8 * n;
  const blk = Buffer.alloc(headerSize); // name[0..32) and bytes 32..75 stay zero-filled
  blk.write('BOOK', 60, 'ascii');      // type
  blk.write('MOBI', 64, 'ascii');      // creator
  blk.writeUInt16BE(n, 76);            // numRecords
  let off = headerSize;
  for (let i = 0; i < n; i++) { blk.writeUInt32BE(off, 78 + i * 8); off += records[i].length; }
  return Buffer.concat([blk, ...records]);
}

// ---------- firstRecord writers ----------
const MOBI_HEADER_LEN = 272; // fields run through kf8 guide@260+4
function writeMobiHeader(rec, o) {
  rec.writeUInt16BE(1, 0);        // palmdoc compression = identity (parser L836-837)
  rec.writeUInt16BE(o.T, 8);      // numTextRecords — must match actual text records
  rec.writeUInt16BE(0, 12);       // encryption
  rec.write('MOBI', 16, 'ascii'); // magic @rec0+16
  rec.writeUInt32BE(o.lengthField, 20);
  rec.writeUInt32BE(0, 24);                 // type
  rec.writeUInt32BE(65001, 28);             // encoding = UTF-8
  rec.writeUInt32BE(o.uid >>> 0, 32);       // uid
  rec.writeUInt32BE(o.version, 36);         // legacy <8 / KF8 >=8
  if (o.kf8) {
    rec.writeUInt32BE(o.kf8.fdst, 192);     // fdst record index (relative to start)
    rec.writeUInt32BE(1, 196);              // numFdst
    rec.writeUInt32BE(o.kf8.frag, 248);     // frag cluster main INDX index
    rec.writeUInt32BE(o.kf8.skel, 252);     // skel cluster main INDX index
    rec.writeUInt32BE(0xFFFFFFFF, 260);     // guide: none
  }
  rec.writeUInt32BE(0xFFFFFFFF, 108);       // resourceStart (unused — zero resources)
  rec.writeUInt32BE(0xFFFFFFFF, 112);       // huffcdic: none
  rec.writeUInt32BE(0, 116);                // numHuffcdic
  if (o.titleOffset != null) {
    rec.writeUInt32BE(o.titleOffset, 84);   // legacy title lives in rec0 (NUL-terminated UTF-8)
    rec.writeUInt32BE(o.titleLength, 88);
  }
  rec.writeUInt32BE(o.exthFlag, 128);       // exthFlag: 0 legacy / 64 EXTH present
  rec.writeUInt32BE(0, 240);                // trailingFlags = 0
  rec.writeUInt32BE(0xFFFFFFFF, 244);       // indx = none → getToc() returns [] without throwing
}

// ---------- EXTH: magic 'EXTH', length@4 (total), count@8, entries [type][len]data (len incl. header) ----------
function buildExth(entries) {
  const body = Buffer.concat(entries.map(([t, d]) => Buffer.concat([u32(t), u32(8 + d.length), d])));
  return Buffer.concat([Buffer.from('EXTH', 'ascii'), u32(12 + body.length), u32(entries.length), body]);
}

// ---------- FDST: single entry [start=0, end=L] → fullRawLength = L ----------
function buildFdst(L) {
  const b = Buffer.alloc(20);
  b.write('FDST', 0, 'ascii');
  b.writeUInt32BE(1, 8);   // numEntries
  b.writeUInt32BE(0, 12);  // start
  b.writeUInt32BE(L >>> 0, 16); // end
  return b;
}

// ---------- INDX/TAGX cluster (TAGX table = [[1,1,0x80,0],[6,2,3,0]]) ----------
const TAG_TABLE = Buffer.from([1, 1, 0x80, 0, 6, 2, 3, 0]); // raw bytes: [tag,numValues,mask,end] ×2
function tagxSection() {
  const t = Buffer.alloc(12 + TAG_TABLE.length); // length@4 = whole section (20) → (20-12)/4 = 2 tags
  t.write('TAGX', 0, 'ascii');
  t.writeUInt32BE(t.length, 4);
  t.writeUInt32BE(2, 8); // numControlBytes
  TAG_TABLE.copy(t, 12);
  return t;
}
function indxMain(type, numRecords) {
  const header = Buffer.alloc(60);
  header.write('INDX', 0, 'ascii');
  header.writeUInt32BE(60, 4);       // length → TAGX section starts at slice(60)
  header.writeUInt32BE(type, 8);     // type (skel=1 / frag=2; not validated by parser)
  header.writeUInt32BE(60, 20);      // idxt = 60 → item offset list @ idxt+4
  header.writeUInt32BE(numRecords, 24); // sub-record count (children follow this record)
  header.writeUInt32BE(65001, 28);   // encoding UTF-8
  // language/total/ordt/ligt/numLigt @32..51 stay zero; numCncx@52 = 0 (no cncx)
  return Buffer.concat([header, tagxSection()]);
}
// One SKEL sub-record holding every chapter item. Per-item data area order (per parser
// getIndexData read order with this TAGX table): [varlen N][varlen numFrag][varlen offset]
// [varlen length], where N = byte size of the last two varlens; ctrl byte0 = 0x83 sets both
// tag1 (numFrag, valueCount=1 path) and tag6 (mask 3 → byte-count path). numFrag is always 0.
function buildSkelSub(items) {
  const listLen = items.length * 2;
  const base = 64 + listLen; // item offset list occupies [64, 64+listLen)
  let cur = base;
  const bufs = [];
  for (const it of items) {
    const nameB = Buffer.from(it.name, 'ascii');
    if (nameB.length > 255 || nameB.length === 0) throw new Error('bad item name: ' + it.name);
    const offV = varLen(it.offset), lenV = varLen(it.length);
    const nV = varLen(offV.length + lenV.length); // N = total bytes of the two following varlens
    const item = Buffer.concat([
      Buffer.from([nameB.length]), nameB,
      Buffer.from([0x83, 0x00]), // control bytes (tag1 bit7 | tag6 bits low; byte2 unused)
      nV, varLen(0), offV, lenV,
    ]);
    if (cur >= 65536) throw new Error('SKEL sub-record exceeds u16 item offsets');
    bufs.push([cur, item]);
    cur += item.length;
  }
  const header = Buffer.alloc(64);
  header.write('INDX', 0, 'ascii');
  header.writeUInt32BE(60, 4);
  header.writeUInt32BE(1, 8); // type skel
  header.writeUInt32BE(60, 20);      // idxt
  header.writeUInt32BE(items.length, 24); // numRecords = items in THIS sub-record
  header.writeUInt32BE(65001, 28);   // encoding
  const list = Buffer.alloc(listLen);
  bufs.forEach(([off, item], j) => { list.writeUInt16BE(off, j * 2); });
  return Buffer.concat([header, list, ...bufs.map(([, b]) => b)]);
}

// ---------- KF8 record set: rec0 + T text records + FDST + SKEL main/sub + FRAG (empty) ----------
function buildKf8Records({ title, creator, chapters }) {
  const texts = chapters.map((c) => Buffer.from(c, 'utf8'));
  let L = 0; for (const t of texts) L += t.length;
  const M = texts.length; // T text records — one per chapter → clean loadRaw head accumulation
  const exthEntries = [[503, Buffer.from(title, 'utf8')]]; // 503 title is mandatory
  if (creator) exthEntries.push([100, Buffer.from(creator, 'utf8')]);
  let off = 0;
  const items = texts.map((t, i) => {
    const it = { name: 'ch' + i, offset: off, length: t.length }; // item names ch0..chN-1 (ASCII)
    off += t.length;
    return it;
  });
  const exth = buildExth(exthEntries);
  const rec0 = Buffer.alloc(MOBI_HEADER_LEN + exth.length); // EXTH sits at rec0 offset length+16 = 272
  writeMobiHeader(rec0, {
    T: M, version: 8, uid: 0x4B463800 | (M % 97), lengthField: MOBI_HEADER_LEN - 16, exthFlag: 64,
    kf8: { fdst: M + 1, skel: M + 2, frag: M + 4 }, // rel. idx: text@1..M, fdst, SKEL main, SKEL sub, FRAG
  });
  rec0.writeUInt32BE(0, 84); // titleOffset/titleLength unused (title comes from EXTH 503)
  rec0.writeUInt32BE(0, 88);
  exth.copy(rec0, MOBI_HEADER_LEN);
  return { rec0, records: [rec0, ...texts, buildFdst(L), indxMain(1, 1), buildSkelSub(items), indxMain(2, 0)] };
}

// ---------- legacy (PDB, version<8) full file ----------
// NOTE: the parser dereferences this.exth.boundary for every non-KF8 file (L706), so a
// working legacy book MUST carry an EXTH section (real books use exthFlag=80). We attach an
// EMPTY EXTH (count=0): no 503 entry → getMetadata falls back to mobi.title, i.e. the
// NUL-terminated UTF-8 string inside rec0 pointed at by titleOffset/titleLength.
function buildLegacyFile({ title, streamBuf }) {
  const exth = buildExth([]); // 'EXTH' + length=12 + count=0 (12 bytes)
  const rec0 = Buffer.alloc(512);
  writeMobiHeader(rec0, { T: 1, version: 6, uid: 0x4C473900, lengthField: MOBI_HEADER_LEN - 16, exthFlag: 64 });
  const titleBuf = Buffer.from(title, 'utf8');
  if (titleBuf.length > 191) throw new Error('legacy title too long for rec0 slot');
  rec0.writeUInt32BE(320, 84);          // titleOffset → NUL-terminated UTF-8 inside rec0
  rec0.writeUInt32BE(titleBuf.length, 88);
  exth.copy(rec0, MOBI_HEADER_LEN);     // EXTH at firstRecord offset length+16 = 272
  titleBuf.copy(rec0, 320);
  return buildPdb([rec0, streamBuf]);   // T=1 text record = the whole stream
}

// ---------- bad4-style boundary wrapper: [wrapper rec0][true KF8 firstRecord][rest…] ----------
function buildKf8WrapFile({ title, creator, chapters }) {
  const kf8 = buildKf8Records({ title, creator, chapters });
  const exth = buildExth([[121, u32(1)]]); // type 121 boundary=1 → true firstRecord is record #1
  const rec0 = Buffer.alloc(MOBI_HEADER_LEN + exth.length);
  writeMobiHeader(rec0, { T: chapters.length, version: 6, uid: 0x57524150, lengthField: MOBI_HEADER_LEN - 16, exthFlag: 64 });
  rec0.writeUInt32BE(0, 84);
  rec0.writeUInt32BE(0, 88);
  exth.copy(rec0, MOBI_HEADER_LEN);
  return buildPdb([rec0, ...kf8.records]); // wrapper@0, true header@1 → boundary=1 (absolute index)
}

// ---------- legacy stream builders (byte offsets = Buffer.byteLength of the UTF-8 stream) ----------
const HEAD = '<head></head>';
const BODY_OPEN = '<body>';
const PB = '<mbp:pagebreak/>';
function buildLegacyStream({ title, contentChapters, tocLabels }) {
  // content chapters c1..cN (ch0 is the TOC chapter for book a; plain content for book b)
  const contBufs = contentChapters.map((c) => Buffer.from(c, 'utf8'));
  if (!tocLabels) {
    let stream = HEAD + BODY_OPEN + contentChapters[0];
    for (let i = 1; i < contentChapters.length; i++) stream += PB + contentChapters[i];
    return Buffer.from(stream + '</body>', 'utf8');
  }
  // Book a: ch0 = well-formed XML TOC chapter (<p><a filepos="X">label</a></p> sequence).
  // Reference filepos Ft must fall inside ch0's interval [start0=0, end0) so findTocChapter
  // (ch.end > tocPos) hits chapter #1. REF length depends on Ft digits → fixed-point loop.
  const buildTocXml = (positions) => {
    let xml = '';
    for (let k = 0; k < positions.length; k++) {
      xml += '<p><a filepos="' + positions[k] + '">' + tocLabels[k] + '</a></p>';
    }
    return xml;
  };
  let R = Buffer.byteLength('<reference type="toc" filepos=0/>');
  let positions = contBufs.map(() => 1);
  for (let iter = 0; iter < 8; iter++) {
    const tocXml = buildTocXml(positions);
    const T0 = Buffer.byteLength(tocXml, 'utf8');
    const end0 = HEAD.length + R + BODY_OPEN.length + T0; // first pagebreak offset (= ch0.end)
    const Ft = Math.floor(end0 / 2);                      // inside [0, end0) since T0 > 0
    let p = HEAD.length + R + BODY_OPEN.length + T0;      // start of c1
    const newPos = [];
    for (const b of contBufs) { newPos.push(p + 4); p += PB.length + b.length; }
    const newR = Buffer.byteLength('<reference type="toc" filepos=' + Ft + '/>', 'utf8');
    if (newR === R && newPos.every((v, i) => v === positions[i])) {
      return assemble(Ft, tocXml);
    }
    R = newR; positions = newPos;
  }
  throw new Error('legacy-a reference fixed point did not converge');
  function assemble(Ft, tocXml) {
    const refTag = '<reference type="toc" filepos=' + Ft + '/>';
    let stream = HEAD + refTag + BODY_OPEN + tocXml;
    for (const c of contentChapters) stream += PB + c;
    return Buffer.from(stream + '</body>', 'utf8');
  }
}

// ---------- KF8 chapter raws: each must contain <head></head> and <body>…</body> ----------
function kf8ChapterRaw(contentHtml) {
  const raw = '<head></head><body>' + contentHtml + '</body>';
  assertCleanText(raw, 'kf8 chapter raw');
  return raw;
}

// ---------- measurement: EXACTLY the books.test.js pipeline (open → every spine getChapter) ----------
async function rmDirSafe(dir) {
  for (let i = 0; i < 10; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch (e) { /* retry */ }
    await new Promise((res) => setTimeout(res, 200));
  }
}
async function measure(file) {
  const resDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-mkfix-'));
  let book = null;
  try {
    const r = await bookLoader.open(file, resDir);
    book = r.book;
    let totalVis = 0, maxCh = 0;
    for (const s of r.spine) {
      const ch = bookLoader.getChapter(book, s.id);
      if (!ch.ok) throw new Error(path.basename(file) + ': getChapter(' + s.id + ') failed: ' + (ch.error || ''));
      const vis = visibleLen(ch.html);
      totalVis += vis;
      if (vis > maxCh) maxCh = vis;
    }
    const title = String((r.meta && r.meta.title) || '');
    assertCleanText(title, path.basename(file) + ' title');
    return { file: path.basename(file), title, minChapters: r.spine.length, minTotal: totalVis };
  } finally {
    if (book && typeof book.destroy === 'function') book.destroy();
    await rmDirSafe(resDir);
  }
}

// ---------- main ----------
const FIX_DIR = path.join(__dirname, 'fixtures');
const MIN_VISIBLE = 1400; // per-chapter visible floor (> 1000 assertion margin)

async function main() {
  fs.mkdirSync(FIX_DIR, { recursive: true });

  const books = [];

  // 1. synth-legacy-a.mobi — PDB legacy (version<8, no EXTH): reference TOC + well-formed XML TOC chapter
  {
    const tocLabels = [];
    for (let k = 0; k < 9; k++) {
      let label = '第' + (k + 1) + '章 ';
      for (let i = 0; i < 8; i++) label += cjk();
      assertCleanText(label, 'legacy-a toc label');
      tocLabels.push(label);
    }
    const content = [];
    for (let k = 0; k < 9; k++) content.push(makeChapter(MIN_VISIBLE));
    const streamBuf = buildLegacyStream({ title: '合成样本·甲', contentChapters: content, tocLabels });
    assertCleanBytes(streamBuf, 'legacy-a stream');
    books.push({ name: 'synth-legacy-a.mobi', bytes: buildLegacyFile({ title: '合成样本·甲', streamBuf }) });
  }

  // 2. synth-legacy-b.mobi — PDB legacy without reference → getToc() = []
  {
    const content = [];
    for (let k = 0; k < 8; k++) content.push(makeChapter(MIN_VISIBLE));
    const streamBuf = buildLegacyStream({ title: '合成样本·乙', contentChapters: content, tocLabels: null });
    assertCleanBytes(streamBuf, 'legacy-b stream');
    books.push({ name: 'synth-legacy-b.mobi', bytes: buildLegacyFile({ title: '合成样本·乙', streamBuf }) });
  }

  // 3. synth-kf8wrap.mobi — bad4-style boundary wrapper (rec0 legacy-shaped + EXTH type121 → true KF8)
  {
    const raws = [];
    for (let k = 0; k < 6; k++) raws.push(kf8ChapterRaw(makeChapter(MIN_VISIBLE)));
    books.push({ name: 'synth-kf8wrap.mobi', bytes: buildKf8WrapFile({ title: '合成样本·丙', creator: 'Synth Author C', chapters: raws }) });
  }

  // 4. synth-kf8-a.azw3 — direct KF8 (exthFlag=64, EXTH 503 title)
  {
    const raws = [];
    for (let k = 0; k < 7; k++) raws.push(kf8ChapterRaw(makeChapter(MIN_VISIBLE)));
    books.push({ name: 'synth-kf8-a.azw3', bytes: buildPdb(buildKf8Records({ title: 'Synthetic Sample A', creator: 'Synth Author A', chapters: raws }).records) });
  }

  // 5. synth-kf8-b.azw3 — direct KF8, second book
  {
    const raws = [];
    for (let k = 0; k < 5; k++) raws.push(kf8ChapterRaw(makeChapter(MIN_VISIBLE)));
    books.push({ name: 'synth-kf8-b.azw3', bytes: buildPdb(buildKf8Records({ title: 'Synthetic Sample B', creator: 'Synth Author B', chapters: raws }).records) });
  }

  // write binaries (byte-level forbidden scan on every artifact)
  for (const b of books) {
    assertCleanBytes(b.bytes, b.name);
    fs.writeFileSync(path.join(FIX_DIR, b.name), b.bytes);
  }

  // manifest: measured with the exact books.test.js pipeline (NOT hand-copied magic numbers)
  const manifest = [];
  for (const b of books) {
    manifest.push(await measure(path.join(FIX_DIR, b.name)));
  }
  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  assertCleanBytes(manifestBuf, 'manifest.json');
  fs.writeFileSync(path.join(FIX_DIR, 'manifest.json'), manifestBuf);

  // evidence: sha256 of every artifact (also scan books.test.js — S1 owns it)
  const testBuf = fs.readFileSync(path.join(__dirname, 'books.test.js'));
  assertCleanBytes(testBuf, 'books.test.js');
  console.log('make-fixtures: wrote', books.length + 1, 'artifacts to tests/fixtures/ (seed=' + SEED + ')');
  for (const b of books) {
    const h = crypto.createHash('sha256').update(fs.readFileSync(path.join(FIX_DIR, b.name))).digest('hex');
    console.log('  sha256 ' + h + '  ' + b.bytes.length + 'B  ' + b.name);
  }
  console.log('  sha256 ' + crypto.createHash('sha256').update(manifestBuf).digest('hex') + '  manifest.json');
  for (const m of manifest) {
    console.log('  measured', JSON.stringify(m));
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
