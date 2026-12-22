// tests/books.test.js — full-book smoke tests over the SYNTHETIC MOBI/AZW3 fixtures in
// tests/fixtures/ (no real book files anywhere). Re-pin = node tests/make-fixtures.js.
//
// The BOOKS table is read from tests/fixtures/manifest.json, which make-fixtures.js
// produces by running this exact pipeline (open → every spine getChapter) against each
// generated file — so minChapters/minTotal are measured values, not hand-copied numbers.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, assert } = require('./harness');
const bookLoader = require('../book-loader');

const FIX_DIR = path.join(__dirname, 'fixtures');

// Visible-char count: strip tags, compress whitespace (runs -> one space), length.
function visibleLen(html) {
  return String(html || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').length;
}

// Windows may still hold handles on freshly written resource files right after
// destroy() (EPERM on rmSync). Retry a few times; if the dir survives, leave it
// in %TEMP% rather than failing the test over cleanup.
async function rmDirSafe(dir) {
  for (let i = 0; i < 10; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch (e) { /* retry */ }
    await new Promise((res) => setTimeout(res, 200));
  }
}

const BOOKS = JSON.parse(fs.readFileSync(path.join(FIX_DIR, 'manifest.json'), 'utf8'));

for (const spec of BOOKS) {
  test(`book-loader: ${spec.file} opens fully (${spec.title}, ≥${spec.minChapters} chapters, ≥${spec.minTotal} visible chars)`, async () => {
    const file = path.join(FIX_DIR, spec.file);
    assert(fs.existsSync(file), 'book file exists: ' + file);
    const resDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobi-books-test-'));
    let book = null;
    try {
      const r = await bookLoader.open(file, resDir);
      book = r.book;

      // every spine id must load as a chapter; accumulate visible chars exactly (no sampling)
      let totalVis = 0, maxCh = 0;
      for (const s of r.spine) {
        const ch = bookLoader.getChapter(book, s.id);
        assert(ch.ok, `${spec.file}: getChapter(${s.id}) ok — ${ch.error || ''}`);
        const vis = visibleLen(ch.html);
        totalVis += vis;
        if (vis > maxCh) maxCh = vis;
      }

      const title = String((r.meta && r.meta.title) || '');
      assert(title.includes(spec.title),
        `${spec.file}: meta.title "${title}" contains "${spec.title}"`);
      assert(r.spine.length >= spec.minChapters,
        `${spec.file}: spine has ${r.spine.length} chapter(s), expected ≥${spec.minChapters}` +
        ` (visible chars: total=${totalVis}, max/chapter=${maxCh})`);
      assert(totalVis >= spec.minTotal,
        `${spec.file}: visible chars total=${totalVis}, expected ≥${spec.minTotal}`);
      assert(maxCh >= 1000,
        `${spec.file}: largest chapter has ${maxCh} visible chars, expected ≥1000`);

      assert(Array.isArray(r.toc), `${spec.file}: open() toc is an array`);
      let tocErr = null;
      try { book.getToc(); } catch (e) { tocErr = e; }
      assert(!tocErr, `${spec.file}: book.getToc() threw: ${tocErr && tocErr.message}`);
    } finally {
      if (book && typeof book.destroy === 'function') book.destroy();
      await rmDirSafe(resDir);
    }
  });
}
