// tests/tray-icon.test.js — tasks_4#8: the system-tray icon (main.js TRAY_ICON_DATA_URL)
//   - the old inline base64 PNG was doubly broken: every chunk CRC mismatched AND all pixels were α=0 (fully transparent), so the tray showed no icon at all;
//   - this file is self-contained: a deterministic 32×32 RGBA PNG generator using only Node builtins (zlib + hand-rolled chunks/CRC, zero new deps).
//     Frozen pixel spec — single ink #2b2820 @ α=255, everything else α=0:
//       standing book A x6–9 y8–24 / B x11–14 y10–24 / C x16–19 y6–24 (tallest) / D x21–24 y13–24, shelf x4–27 y25–27;
//       non-zero alpha exactly 324 px; content bbox exactly x4–27 / y6–27.
//   - I1/I2 pin the payload actually shipped in main.js (structure + content); I3 self-proves the regeneration recipe.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { test, assert, assertEq } = require('./harness');

// ---------- deterministic 32×32 RGBA PNG generator (builtin zlib + hand-rolled chunk/CRC) ----------

const W = 32;
const H = 32;
const INK_R = 0x2b, INK_G = 0x28, INK_B = 0x20; // #2b2820 single ink @ α=255

// CRC-32 lookup table (standard polynomial 0xEDB88320)
const CRC_TABLE = (() => {
  const t = new Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// chunk = len(BE32) + type(ascii) + data + crc32(type+data)(BE32)
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function makeTrayPngBuffer() {
  // raw scanlines: each row = filter byte 0x00 + 128B RGBA (32 rows total), zero-initialized → α=0 everywhere
  const stride = 1 + W * 4;
  const raw = Buffer.alloc(H * stride);
  const fillRect = (x0, x1, y0, y1) => {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const o = y * stride + 1 + x * 4;
        raw[o] = INK_R; raw[o + 1] = INK_G; raw[o + 2] = INK_B; raw[o + 3] = 255;
      }
    }
  };
  fillRect(6, 9, 8, 24);     // standing book A
  fillRect(11, 14, 10, 24);  // standing book B
  fillRect(16, 19, 6, 24);   // standing book C (tallest)
  fillRect(21, 24, 13, 24);  // standing book D
  fillRect(4, 27, 25, 27);   // shelf

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);   // width=32
  ihdr.writeUInt32BE(H, 4);   // height=32
  ihdr[8] = 8;                // bit depth 8
  ihdr[9] = 6;                // color type 6 (RGBA)
  ihdr[10] = 0;               // compression method
  ihdr[11] = 0;               // filter method
  ihdr[12] = 0;               // interlace

  const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- decode / verify helpers (same criteria for I1/I2 and I3) ----------

const PNG_SIG = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

function parsePngChunks(buf) {
  assert(buf.length >= 8 + 25, 'PNG buffer too short');
  for (let i = 0; i < 8; i++) assertEq(buf[i], PNG_SIG[i], 'PNG signature byte ' + i);
  const chunks = [];
  let off = 8;
  while (off < buf.length) {
    if (buf.length - off < 12) throw new Error('PNG: truncated chunk at offset ' + off);
    const len = buf.readUInt32BE(off);
    const type = buf.slice(off + 4, off + 8).toString('ascii');
    const dataStart = off + 8;
    const crcOff = dataStart + len;
    if (crcOff + 4 > buf.length) throw new Error('PNG: chunk ' + type + ' overruns buffer');
    const storedCrc = buf.readUInt32BE(crcOff);
    const calcCrc = crc32(Buffer.concat([buf.slice(off + 4, dataStart), buf.slice(dataStart, crcOff)]));
    assertEq(storedCrc, calcCrc, 'PNG chunk CRC mismatch: ' + type);
    chunks.push({ type, data: buf.slice(dataStart, crcOff) });
    off = crcOff + 4;
  }
  return chunks;
}

// structure check: signature / IHDR=32×32 bd8 ct6 / every chunk CRC matches / IDAT inflates to exactly
// 32 rows × (1+128)B with all filter bytes 0. Returns the inflated raw scanlines.
function checkPngStructure(buf) {
  const chunks = parsePngChunks(buf);
  assert(chunks.length >= 3, 'PNG has IHDR + IDAT + IEND');
  assertEq(chunks[0].type, 'IHDR', 'first chunk is IHDR');
  const ihdr = chunks[0].data;
  assertEq(ihdr.length, 13, 'IHDR payload length');
  assertEq(ihdr.readUInt32BE(0), W, 'IHDR width=32');
  assertEq(ihdr.readUInt32BE(4), H, 'IHDR height=32');
  assertEq(ihdr[8], 8, 'bit depth 8');
  assertEq(ihdr[9], 6, 'color type 6 (RGBA)');
  assertEq(ihdr[10], 0, 'compression method 0');
  assertEq(ihdr[11], 0, 'filter method 0');
  assertEq(ihdr[12], 0, 'interlace 0');
  const idat = chunks.filter((c) => c.type === 'IDAT').map((c) => c.data);
  assert(idat.length >= 1, 'PNG has IDAT chunk(s)');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  assertEq(raw.length, H * (1 + W * 4), 'IDAT inflates to exactly 32 rows × (1+128)B');
  for (let y = 0; y < H; y++) {
    assertEq(raw[y * (1 + W * 4)], 0, 'row ' + y + ': filter byte is 0x00');
  }
  const last = chunks[chunks.length - 1];
  assertEq(last.type, 'IEND', 'last chunk is IEND');
  assertEq(last.data.length, 0, 'IEND payload empty');
  return raw;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c);
  if (da <= db && da <= dc) return a;
  if (db <= dc) return b;
  return c;
}

function unfilter(raw, w, h, bpp) {
  const rowLen = w * bpp;
  const out = Buffer.alloc(h * rowLen);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (1 + rowLen)];
    const srcOff = y * (1 + rowLen) + 1;
    const prevStart = (y - 1) * rowLen;
    for (let i = 0; i < rowLen; i++) {
      const x = raw[srcOff + i];
      let v;
      if (filter === 0) v = x;
      else if (filter === 1) v = x + (i >= bpp ? out[y * rowLen + i - bpp] : 0);                 // Sub
      else if (filter === 2) v = x + (y > 0 ? out[prevStart + i] : 0);                          // Up
      else if (filter === 3) {                                                                   // Average
        const a = i >= bpp ? out[y * rowLen + i - bpp] : 0;
        const b = y > 0 ? out[prevStart + i] : 0;
        v = x + ((a + b) >> 1);
      } else if (filter === 4) {                                                                  // Paeth
        const a = i >= bpp ? out[y * rowLen + i - bpp] : 0;
        const b = y > 0 ? out[prevStart + i] : 0;
        const c = (y > 0 && i >= bpp) ? out[prevStart + i - bpp] : 0;
        v = x + paeth(a, b, c);
      } else throw new Error('unfilter: unknown filter byte ' + filter + ' at row ' + y);
      out[y * rowLen + i] = v & 0xFF;
    }
  }
  return out;
}

// content check: exactly 324 non-zero-alpha pixels, single ink #2b2820@α=255 (no second color), bbox x4–27 / y6–27.
function checkIconContent(raw) {
  const px = unfilter(raw, W, H, 4);
  let count = 0;
  let minX = W + 1, maxX = -1, minY = H + 1, maxY = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = y * W * 4 + x * 4;
      if (px[o + 3] > 0) {
        count++;
        assertEq([px[o], px[o + 1], px[o + 2], px[o + 3]].join(','), INK_R + ',' + INK_G + ',' + INK_B + ',255',
          'pixel (' + x + ',' + y + ') must be the single ink #2b2820@α=255');
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  assertEq(count, 324, 'exactly 324 non-zero alpha pixels');
  assertEq(minX, 4, 'bbox minX=4');
  assertEq(maxX, 27, 'bbox maxX=27');
  assertEq(minY, 6, 'bbox minY=6');
  assertEq(maxY, 27, 'bbox maxY=27');
}

// ---------- extract the TRAY_ICON_DATA_URL payload actually shipped in main.js ----------

function extractMainTrayPng() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  // the regex itself pins the single-line shape: base64 payload + closing quote + ';' on one line (trailing comment allowed)
  const m = src.match(/TRAY_ICON_DATA_URL\s*=\s*'data:image\/png;base64,([A-Za-z0-9+\/=]+)'\s*;[^'"\n]*$/m);
  assert(m, 'main.js: TRAY_ICON_DATA_URL is a single-line base64 data URL constant');
  return Buffer.from(m[1], 'base64');
}

// ---------- the three pins ----------

test('I1: main.js tray icon is a structurally valid PNG (signature / IHDR=32×32 bd8 ct6 / every chunk CRC matches / IDAT inflates to exactly 32 rows × (1+128)B, all filter bytes 0)', () => {
  checkPngStructure(extractMainTrayPng());
});

test('I2: tray icon content is visible and on-design (exactly 324 non-zero alpha px, single ink #2b2820@α=255 with no second color, bbox exactly x4–27 / y6–27)', () => {
  checkIconContent(checkPngStructure(extractMainTrayPng()));
});

test('I3: regeneration recipe self-proves (makeTrayPngBuffer() output passes the same structure + content checks as I1/I2, locking the regen path against drift)', () => {
  const buf = makeTrayPngBuffer();
  checkIconContent(checkPngStructure(buf));
});

module.exports = { makeTrayPngBuffer };
