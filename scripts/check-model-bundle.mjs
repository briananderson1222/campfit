// A normal next start can resolve packages from the checkout that are absent
// from a deployed function. Recreate each route's traced dependencies alone.
import { execFileSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

for (const route of ['admin/chat', 'admin/chat/investigate', 'admin/crawl/start', 'cron/crawl']) {
  const dir = resolve('.next/server/app/api', route);
  const { files } = JSON.parse(readFileSync(join(dir, 'route.js.nft.json'), 'utf8'));
  const root = mkdtempSync(join(tmpdir(), 'campfit-model-'));
  try {
    for (const file of files) {
      const source = resolve(dir, file);
      const path = relative(process.cwd(), source);
      if (!path.startsWith('node_modules/')) continue;
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      if (lstatSync(source).isSymbolicLink()) symlinkSync(readlinkSync(source), target);
      else copyFileSync(source, target);
    }
    // Match Relay's ESM import by the original package name. Never send a request.
    execFileSync(process.execPath, ['--input-type=module', '--eval', `
      import { fileURLToPath } from 'node:url';
      const name = '@anthropic-ai/sdk';
      if (!fileURLToPath(import.meta.resolve(name)).startsWith(process.cwd() + '/node_modules/')) {
        throw new Error('SDK resolved outside the function');
      }
      const { default: Anthropic } = await import(name);
      if (typeof new Anthropic({ apiKey: 'fixture' }).messages.create !== 'function') {
        throw new Error('Missing messages client');
      }
    `], { cwd: root, env: {}, stdio: 'inherit' });
    console.log(`/api/${route} can load the model SDK from its deployment trace.`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
