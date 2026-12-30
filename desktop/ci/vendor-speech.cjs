// The speech library ships with the site and the desktop apps (security review, Oct 22 2026).
//
// The website's free tools (homepage demo, /online-dictation, /audio-to-text) and the desktop fallback (macOS 13,
// where the native engine needs macOS 14, and Windows without speech.exe) recognize speech with transformers.js in
// one shared worker (public/dictation/speech-worker.mjs; desktop/scripts/sync-brand.cjs copies it and this folder
// into the desktop app). Until Oct 22 2026 that worker imported the library, and the library its ONNX runtime,
// from cdn.jsdelivr.net, so whoever controlled that address could run code on yapapp.cc next to signed-in
// sessions, and in the desktop window that holds the microphone and types into other apps. Now the exact same files
// are copied into public/dictation/vendor/, the way the browser extension does it (extension/scripts/build.mjs
// vendor()), and only the model's weights (data, from Hugging Face) are downloaded.
//
//   node scripts/vendor-speech.cjs          fetch both packages from npm (integrity-checked by npm), write vendor/
//   node scripts/vendor-speech.cjs --check  confirm vendor/ holds exactly the files in its manifest.json
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

// The one copy, next to the worker that imports it. check(dir) also verifies the desktop's copy of it.
const VENDOR = path.resolve(__dirname, '../public/dictation/vendor');
// The version the CDN address pinned, and the ONNX runtime that version of the library declares.
const PACKAGES = { transformers: '@huggingface/transformers@4.3.0', ort: 'onnxruntime-web@1.31.0-dev.20260914-8d85527a0' };
// Both builds in use: asyncify (WebGPU), the library's own choice nearly everywhere, and the plain one, which
// speech-worker.mjs picks on the website where recognition runs on the processor (speech-config processorRuntime).
const ORT_FILES = ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function check(vendor = VENDOR) {
  const manifest = JSON.parse(fs.readFileSync(path.join(vendor, 'manifest.json'), 'utf8'));
  for (const [file, hash] of Object.entries(manifest.files)) {
    const full = path.join(vendor, file);
    if (!fs.existsSync(full) || sha256(full) !== hash) throw new Error(`${path.join(vendor, file)} is missing or changed: run node apps/app/scripts/vendor-speech.cjs (then npm run brand in desktop/)`);
  }
  const library = fs.readFileSync(path.join(vendor, 'transformers/transformers.min.js'), 'utf8');
  if (/cdn\.jsdelivr\.net|unpkg\.com/.test(library)) throw new Error(`${vendor}/transformers/transformers.min.js still names a CDN`);
  return manifest;
}

function build(vendor = VENDOR) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'yap-vendor-speech-'));
  try {
    const unpack = spec => {
      const tarball = execFileSync('npm', ['pack', spec, '--silent', '--pack-destination', work], { cwd: work, encoding: 'utf8', shell: process.platform === 'win32' }).trim().split('\n').pop();
      const into = path.join(work, tarball.replace(/\.tgz$/, ''));
      fs.mkdirSync(into);
      execFileSync('tar', ['-xzf', path.join(work, tarball), '-C', into]);
      return path.join(into, 'package');
    };
    const transformers = unpack(PACKAGES.transformers), ort = unpack(PACKAGES.ort);
    // The library's one default for where its ONNX runtime lives is the CDN; point it at the bundled copy, an
    // absolute address worked out from the library file's own location (vendor/transformers -> vendor/ort), so the
    // library keeps choosing which build to load. Exactly one such default, or the library changed.
    let library = fs.readFileSync(path.join(transformers, 'dist/transformers.min.js'), 'utf8');
    const cdn = /`https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@\$\{[\w$.]+\}\/dist\/`/g;
    const hits = library.match(cdn)?.length ?? 0;
    if (hits !== 1) throw new Error(`Expected one ONNX CDN default in transformers.min.js, found ${hits}`);
    library = library.replace(cdn, 'new URL("../ort/",import.meta.url).href');
    fs.rmSync(vendor, { recursive: true, force: true });
    fs.mkdirSync(path.join(vendor, 'transformers'), { recursive: true });
    fs.mkdirSync(path.join(vendor, 'ort'), { recursive: true });
    fs.writeFileSync(path.join(vendor, 'transformers/transformers.min.js'), library);
    fs.copyFileSync(path.join(transformers, 'LICENSE'), path.join(vendor, 'transformers/LICENSE'));
    for (const file of ORT_FILES) fs.copyFileSync(path.join(ort, 'dist', file), path.join(vendor, 'ort', file));
    // The npm package ships no LICENSE file; its package.json declares MIT (Microsoft Corporation).
    fs.writeFileSync(path.join(vendor, 'ort/LICENSE'), `MIT License\n\nCopyright (c) Microsoft Corporation.\n\nonnxruntime-web ${PACKAGES.ort.split('@').pop()}, from the npm registry. Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.\n`);
    const files = {};
    for (const file of ['transformers/transformers.min.js', 'transformers/LICENSE', ...ORT_FILES.map(f => `ort/${f}`), 'ort/LICENSE']) files[file] = sha256(path.join(vendor, file));
    fs.writeFileSync(path.join(vendor, 'manifest.json'), JSON.stringify({ packages: PACKAGES, files }, null, 2) + '\n');
    console.log(`Vendored ${PACKAGES.transformers} and ${PACKAGES.ort} into ${path.relative(process.cwd(), vendor)}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

module.exports = { check, build };

if (require.main === module) {
  if (process.argv.includes('--check')) { check(); console.log('vendor/ matches its manifest and names no CDN.'); }
  else { build(); check(); }
}
