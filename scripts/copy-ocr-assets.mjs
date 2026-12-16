#!/usr/bin/env node
// Copies the browser OCR runtime out of the installed packages into
// public/vendor/tesseract/ so screenshot OCR in the admin investigation chat
// loads only same-origin files (no CDN). Runs on `pnpm install` (postinstall)
// and before `next build`. The output is generated, so it is gitignored.
//
//   worker.min.js                          tesseract.js browser worker
//   core/tesseract-core-*lstm.wasm.js      LSTM-only engines (plain, SIMD, relaxed SIMD)
//   lang/eng.traineddata.gz                English LSTM model (4.0.0_best_int)
//
// The core is resolved through tesseract.js so its version always matches the
// worker that loads it.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public', 'vendor', 'tesseract');
const requireRoot = createRequire(path.join(root, 'package.json'));
const tesseractDir = path.dirname(requireRoot.resolve('tesseract.js/package.json'));
const requireTesseract = createRequire(path.join(tesseractDir, 'package.json'));
const coreDir = path.dirname(requireTesseract.resolve('tesseract.js-core/package.json'));
const engDir = path.dirname(requireRoot.resolve('@tesseract.js-data/eng/package.json'));

const files = [
  [path.join(tesseractDir, 'dist', 'worker.min.js'), 'worker.min.js'],
  [path.join(tesseractDir, 'dist', 'worker.min.js.LICENSE.txt'), 'worker.min.js.LICENSE.txt'],
  [path.join(tesseractDir, 'LICENSE.md'), 'LICENSE-tesseract.js.md'],
  [path.join(coreDir, 'LICENSE'), 'core/LICENSE'],
  ...['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm'].map(
    (name) => [path.join(coreDir, `${name}.wasm.js`), `core/${name}.wasm.js`],
  ),
  [path.join(engDir, '4.0.0_best_int', 'eng.traineddata.gz'), 'lang/eng.traineddata.gz'],
];

fs.rmSync(out, { recursive: true, force: true });
for (const [from, to] of files) {
  if (!fs.existsSync(from)) throw new Error(`OCR asset missing from installed packages: ${path.relative(root, from)}`);
  const target = path.join(out, to);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(from, target);
}
console.log(`OCR assets copied to ${path.relative(root, out)}/`);
