'use strict';
// One-shot: copy the embedded variable-font slices out of node_modules and
// generate fonts.css (family names remapped to the CJK names the stacks use).
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const jobs = [
  ['@fontsource-variable/noto-sans-sc', 'Noto Sans CJK SC', 'fonts/sans'],
  ['@fontsource-variable/noto-serif-sc', 'Noto Serif CJK SC', 'fonts/serif'],
];
let out = '/* fonts.css — EMBEDDED Source Han (思源) variable fonts (generated — do not hand-edit).\n' +
  '   One family per reading font (song/hei); 101 unicode-range woff2 slices each\n' +
  '   (full Simplified-Chinese coverage, the browser loads only the ranges it renders).\n' +
  '   The variable wght axis is what the 5-step REAL-weight ladder (400/500/600/700/900)\n' +
  '   rides on — no system install, no pseudo-bold.\n' +
  '   Source: node_modules/@fontsource-variable/noto-{sans,serif}-sc (Noto CJK 2.x).\n' +
  '   Family names are remapped to the CJK names so the song/hei stacks in\n' +
  '   style.css pick these up with no stack change. */\n';
for (const [pkg, family, destDir] of jobs) {
  const pkgDir = path.join(ROOT, 'node_modules', pkg);
  const files = fs.readdirSync(path.join(pkgDir, 'files')).filter((f) => f.endsWith('.woff2')).sort();
  fs.mkdirSync(path.join(ROOT, destDir), { recursive: true });
  for (const f of files) fs.copyFileSync(path.join(pkgDir, 'files', f), path.join(ROOT, destDir, f));
  let c = fs.readFileSync(path.join(pkgDir, 'index.css'), 'utf8');
  c = c.replace(/font-family:\s*'[^']+'/g, `font-family: '${family}'`);
  c = c.replace(/url\(\.\/files\//g, `url(${destDir}/`);
  out += '\n' + c + '\n';
  console.log(pkg, '->', destDir, files.length, 'slices');
}
fs.writeFileSync(path.join(ROOT, 'fonts.css'), out);
console.log('fonts.css written:', (out.length / 1024).toFixed(0), 'KB');
