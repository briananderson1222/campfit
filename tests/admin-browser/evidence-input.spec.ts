// Real-browser check of the investigation chat's screenshot evidence input.
//
// Bundles components/admin/evidence-input.tsx on its own (no Next server or
// database) and serves it with the generated OCR assets from
// public/vendor/tesseract/ (scripts/copy-ocr-assets.mjs). OCR runs in a real
// Chromium worker; every request that is not this local server is blocked
// and fails the test.
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const assets = path.join(root, 'public', 'vendor', 'tesseract');
const entry = `
import { createRoot } from 'react-dom/client';
import { EvidenceInput } from '@/components/admin/evidence-input';
const w = window as unknown as { extracted: string[] };
w.extracted = [];
createRoot(document.getElementById('root')!).render(
  <main style={{ maxWidth: 640, padding: 8 }}>
    <EvidenceInput busy={false} onExtract={(text) => { w.extracted.push(text); }} />
  </main>,
);`;

let server: Server;
let origin = '';
const served: string[] = [];
// While set, the English model request waits, holding the reader in its loading stage.
let holdModel: Promise<void> | null = null;

test.beforeAll(async () => {
  expect(fs.existsSync(path.join(assets, 'worker.min.js')), 'run pnpm install to generate OCR assets').toBe(true);
  // esbuild ships with tsx; it is not a direct dependency of the app.
  const esbuild = createRequire(createRequire(import.meta.url).resolve('tsx/package.json'))('esbuild') as { build(options: object): Promise<{ outputFiles: { path: string; contents: Uint8Array }[] }> };
  const built = await esbuild.build({
    stdin: { contents: entry, loader: 'tsx', resolveDir: root, sourcefile: 'harness.tsx' },
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    jsx: 'automatic',
    outdir: '/app',
    write: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  });
  const bundle = new Map(built.outputFiles.map((file) => [`/app/${path.basename(file.path)}`, file.contents]));
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://local');
    served.push(url.pathname);
    if (url.pathname === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end('<!doctype html><meta name="viewport" content="width=device-width"><div id="root"></div><script type="module" src="/app/stdin.js"></script>');
    }
    const code = bundle.get(url.pathname);
    if (code) {
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(code);
    }
    if (url.pathname.startsWith('/vendor/tesseract/')) {
      const file = path.join(assets, url.pathname.slice('/vendor/tesseract/'.length));
      if (file.startsWith(assets + path.sep) && fs.existsSync(file)) {
        if (file.endsWith('.gz') && holdModel) await holdModel;
        res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'application/gzip');
        return res.end(fs.readFileSync(file));
      }
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

test.afterAll(() => new Promise<void>((resolve) => server?.close(() => resolve())));

const outside: string[] = [];
const pageErrors: string[] = [];
test.beforeEach(async ({ context, page }) => {
  pageErrors.length = 0;
  page.on('pageerror', (error) => pageErrors.push(error.message));
  outside.length = 0;
  served.length = 0;
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(origin + '/') || url.startsWith('blob:') || url.startsWith('data:')) return route.continue();
    outside.push(url);
    return route.abort();
  });
  context.on('request', (request) => {
    const url = request.url();
    if (!url.startsWith(origin + '/') && !url.startsWith('blob:') && !url.startsWith('data:')) outside.push(url);
  });
});
test.afterEach(() => {
  expect(outside, 'no third-party or CDN requests').toEqual([]);
  expect(pageErrors).toEqual([]);
});

/** A real browser screenshot of provider-style text. */
async function providerScreenshot(page: Page, lines: string[], type: 'png' | 'jpeg' = 'png') {
  const shot = await page.context().newPage();
  await shot.setViewportSize({ width: 900, height: 120 + lines.length * 60 });
  await shot.setContent(`<body style="margin:40px;font:36px Arial,sans-serif;color:#111;background:#fff">${lines.map((l) => `<p style="margin:0 0 16px">${l}</p>`).join('')}</body>`);
  const buffer = await shot.screenshot({ type });
  await shot.close();
  return buffer;
}

async function paste(page: Page, base64: string, type: string, name = '') {
  await page.getByRole('textbox', { name: 'Provider text to extract' }).evaluate(
    async (box, { base64, type, name }) => {
      const blob = await (await fetch(`data:${type};base64,${base64}`)).blob();
      const data = new DataTransfer();
      data.items.add(new File([blob], name, { type }));
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    },
    { base64, type, name },
  );
}

const textBox = (page: Page) => page.getByRole('textbox', { name: 'Provider text to extract' });

test('reads a chosen PNG screenshot locally and extracts only reviewed text', async ({ page }) => {
  const png = await providerScreenshot(page, ['Spring Break Camp', 'March 23 to 27', 'Ages 6 to 9']);
  await page.goto(origin);
  await expect(page.getByText(/remove names, emails, phone numbers/)).toBeVisible();
  await page.locator('input[type=file]').setInputFiles({ name: 'camp.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByRole('img', { name: 'Screenshot preview: camp.png' })).toBeVisible();
  await expect(textBox(page)).toHaveValue(/Spring Break Camp\s+March 23 to 27\s+Ages 6\s*to 9/, { timeout: 60_000 });
  await expect(page.getByText(/correct any mistakes before extracting/)).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { extracted: string[] }).extracted)).toEqual([]);
  await expect.poll(() => page.workers().length).toBe(0);

  await textBox(page).fill('Spring Break Camp\nMarch 23-27, 2026\nAges 6-9');
  await page.getByRole('button', { name: 'Extract' }).click();
  expect(await page.evaluate(() => (window as unknown as { extracted: string[] }).extracted)).toEqual([
    'Spring Break Camp\nMarch 23-27, 2026\nAges 6-9',
  ]);
  // Same-origin runtime only: worker, one LSTM core and the English model.
  expect(served).toContain('/vendor/tesseract/worker.min.js');
  expect(served.some((p) => /^\/vendor\/tesseract\/core\/tesseract-core-(relaxedsimd-|simd-)?lstm\.wasm\.js$/.test(p))).toBe(true);
  expect(served).toContain('/vendor/tesseract/lang/eng.traineddata.gz');
});

test('reads pasted JPEG and WebP screenshots and appends to the text', async ({ page }) => {
  const jpeg = await providerScreenshot(page, ['Full day 350 dollars'], 'jpeg');
  const png = await providerScreenshot(page, ['Half day 200 dollars']);
  await page.goto(origin);
  await textBox(page).fill('From the provider site:');
  await paste(page, jpeg.toString('base64'), 'image/jpeg');
  await expect(page.getByRole('img', { name: 'Screenshot preview: Pasted screenshot' })).toBeVisible();
  await expect(textBox(page)).toHaveValue(/^From the provider site:\n\nFull day 350 dollars/, { timeout: 60_000 });

  const webp = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.95 });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return btoa(String.fromCharCode(...bytes));
  }, png.toString('base64'));
  await paste(page, webp, 'image/webp', 'half.webp');
  await expect(textBox(page)).toHaveValue(/Full day 350 dollars[\s\S]*Half day 200 dollars/, { timeout: 60_000 });
});

test('cancelling stops the worker and ignores the screenshot', async ({ page }) => {
  const png = await providerScreenshot(page, ['Should never appear']);
  let release = () => {};
  holdModel = new Promise((resolve) => { release = resolve; });
  try {
    await page.goto(origin);
    await page.locator('input[type=file]').setInputFiles({ name: 'late.png', mimeType: 'image/png', buffer: png });
    await expect(page.getByText('Preparing text reader…')).toBeVisible();
    await expect.poll(() => served).toContain('/vendor/tesseract/lang/eng.traineddata.gz');
    expect(page.workers()).toHaveLength(1);
    await page.getByRole('button', { name: 'Cancel reading' }).click();
    await expect(page.getByText(/Reading cancelled/)).toBeVisible();
    await expect(page.getByRole('progressbar')).toHaveCount(0);
  } finally {
    holdModel = null;
    release();
  }
  await expect.poll(() => page.workers().length).toBe(0);
  await page.waitForTimeout(1500);
  await expect(textBox(page)).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Extract' })).toBeDisabled();

  await page.getByRole('button', { name: 'Remove screenshot' }).click();
  await expect(page.getByRole('img')).toHaveCount(0);
});

test('rejects oversized, mislabelled and unsupported images before OCR', async ({ page }) => {
  await page.goto(origin);
  const tall = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(10, 17_000);
    canvas.getContext('2d')!.fillRect(0, 0, 10, 10);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
    return btoa(String.fromCharCode(...bytes));
  });
  await page.locator('input[type=file]').setInputFiles({ name: 'tall.png', mimeType: 'image/png', buffer: Buffer.from(tall, 'base64') });
  await expect(page.getByRole('alert')).toHaveText(/too large to read \(10 × 17,000\)/);

  await page.locator('input[type=file]').setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
  await expect(page.getByRole('alert')).toHaveText(/PNG, JPEG or WebP/);
  await page.locator('input[type=file]').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
  await expect(page.getByRole('alert')).toHaveText(/under 10 MB/);
  await expect(page.getByRole('img')).toHaveCount(0);
  expect(page.workers()).toHaveLength(0);
  expect(served.filter((p) => p.startsWith('/vendor/'))).toEqual([]);
});
