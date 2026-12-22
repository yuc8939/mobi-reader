// tests/broken-images.test.js — corrupt-record image filtering (book-loader).
// Some azw3 files ship auxiliary KF8 records (GESW/FLIS/FCIS/DATP, empty payloads)
// that the parser mislabels as .jpg; stripInvalidImages must drop those <img> tags
// while keeping every real image. Pure Node + fs temp dirs; no electron/jsdom.
'use strict';
const { test, assert, assertEq } = require('./harness');
const fs = require('fs');
const os = require('os');
const path = require('path');
const loader = require('../book-loader');

// ---- isImageBytes: magic-byte sniffing ----

test('isImageBytes recognises JPEG/PNG/GIF/BMP/WEBP/SVG by content', () => {
  assertEq(loader.isImageBytes(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00])), true, 'jpeg');
  assertEq(loader.isImageBytes(Buffer.from('89504e470d0a1a0a', 'hex')), true, 'png');
  assertEq(loader.isImageBytes(Buffer.from('GIF89a....', 'latin1')), true, 'gif');
  assertEq(loader.isImageBytes(Buffer.from('BM....', 'latin1')), true, 'bmp');
  assertEq(loader.isImageBytes(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')])), true, 'webp');
  assertEq(loader.isImageBytes(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), true, 'svg');
});

test('isImageBytes rejects non-image records, empty and short buffers', () => {
  // The exact headers found mislabelled as .jpg in bad1.azw3 chapter 13:
  assertEq(loader.isImageBytes(Buffer.from('GESW\u0000\u0000\u0000\u0001')), false, 'GESW');
  assertEq(loader.isImageBytes(Buffer.from('FLIS\u0000\u0000\u0000\u0008')), false, 'FLIS');
  assertEq(loader.isImageBytes(Buffer.from('FCIS\u0000\u0000\u0000\u0014')), false, 'FCIS');
  assertEq(loader.isImageBytes(Buffer.from('DATP\u0000\u0000\u0000\r')), false, 'DATP');
  assertEq(loader.isImageBytes(Buffer.alloc(0)), false, 'empty');
  assertEq(loader.isImageBytes(Buffer.from([0xff])), false, 'short');
  assertEq(loader.isImageBytes(null), false, 'null');
  assertEq(loader.isImageBytes(undefined), false, 'undefined');
});

// ---- stripInvalidImages: tag-level filtering against a real resDir ----

function makeResDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-bimg-'));
  for (const [name, buf] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), buf);
  }
  return dir;
}

test('stripInvalidImages drops mislabelled-record imgs and keeps real images', () => {
  const res = makeResDir({
    'good.jpg': Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0xff, 0xd9]),
    'gesw.jpg': Buffer.from('GESW\u0000\u0000\u0084\u003e junk payload'),
    'empty.jpg': Buffer.alloc(0),
    'good.png': Buffer.from('89504e470d0a1a0a', 'hex'),
  });
  const html = [
    '<img src="mobi-res://abc123/good.jpg" alt="a">',
    '<img src="mobi-res://abc123/gesw.jpg" alt="b">',
    '<img src="mobi-res://abc123/empty.jpg" alt="c">',
    '<img src="mobi-res://abc123/good.png" alt="d">',
  ].join('\n');
  const out = loader.stripInvalidImages(html, 'abc123', res);
  assert(out.includes('good.jpg'), 'valid jpg kept');
  assert(!out.includes('gesw.jpg'), 'GESW record stripped');
  assert(!out.includes('empty.jpg'), 'empty file stripped');
  assert(out.includes('good.png'), 'valid png kept');
  fs.rmSync(res, { recursive: true, force: true });
});

test('stripInvalidImages leaves other keys, absolute paths and traversal alone', () => {
  const res = makeResDir({ 'x.jpg': Buffer.from([0xff, 0xd8, 0xff, 0xe0]) });
  const html = [
    '<img src="mobi-res://otherkey/x.jpg">',            // different book — untouched
    '<img src="D:\\somewhere\\else.jpg">',               // unlocalized absolute path — untouched
    '<img src="mobi-res://abc123/..%2F..%2Foutside.jpg">', // traversal — guard rejects, tag kept
    '<img src="data:image/gif;base64,R0lGODdhAQABAIAAAP///ywAAAAAAQABACUMAzU=">', // data URI — untouched
  ].join('\n');
  const out = loader.stripInvalidImages(html, 'abc123', res);
  assertEq(out, html, 'nothing stripped');
  fs.rmSync(res, { recursive: true, force: true });
});

test('stripInvalidImages is a no-op without key/resBase and strips missing files', () => {
  const html = '<img src="mobi-res://abc123/gone.jpg">';
  assertEq(loader.stripInvalidImages(html, '', '/tmp'), html, 'no key -> unchanged');
  assertEq(loader.stripInvalidImages(html, 'abc123', ''), html, 'no resBase -> unchanged');
  const res = makeResDir({});
  assertEq(loader.stripInvalidImages(html, 'abc123', res), '', 'missing file stripped');
  fs.rmSync(res, { recursive: true, force: true });
});

// ---- end-to-end shape: localizeAssets -> stripInvalidImages (getChapter order) ----

test('localize+strip pipeline keeps valid absolute-path imgs, drops garbage ones', () => {
  const res = makeResDir({
    '0001.jpg': Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0xff, 0xd9]),
    '0040.jpg': Buffer.from('GESW\u0000\u0000\u0000\u0001 payload'),
  });
  // ABS_PATH_ATTR matches "(?:[A-Za-z]:)?[\\/][^"]+" — build a Windows-style path.
  const winPath = res + '\\';
  const html2 = `<img src="${winPath}0001.jpg"><img src="${winPath}0040.jpg">`;
  const localized = loader.localizeAssets(html2, 'abc123', res);
  assert(localized.includes('mobi-res://abc123/0001.jpg'), 'valid localized');
  assert(localized.includes('mobi-res://abc123/0040.jpg'), 'garbage also localized (exists on disk)');
  const out = loader.stripInvalidImages(localized, 'abc123', res);
  assert(out.includes('0001.jpg'), 'valid survives pipeline');
  assert(!out.includes('0040.jpg'), 'GESW record removed by pipeline');
  fs.rmSync(res, { recursive: true, force: true });
});