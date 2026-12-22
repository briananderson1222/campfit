// A normal next start can resolve packages absent from a deployed function.
// Use the generated server runtime and only the files traced for this route.
import { execFileSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

for (const route of ['admin/chat', 'admin/chat/investigate', 'admin/crawl/onboard-url', 'cron/crawl']) {
  const dir = resolve('.next/server/app/api', route);
  const { files } = JSON.parse(readFileSync(join(dir, 'route.js.nft.json'), 'utf8'));
  const root = mkdtempSync(join(tmpdir(), 'campfit-model-'));
  try {
    const chunks = [];
    for (const file of files) {
      const source = resolve(dir, file);
      const path = relative(process.cwd(), source);
      const chunk = path.startsWith('.next/server/chunks/') && path.endsWith('.js');
      if (!chunk && !path.startsWith('node_modules/') && !path.startsWith('.next/node_modules/')) continue;
      if (chunk && !path.endsWith('/[turbopack]_runtime.js')) chunks.push(path.slice('.next/'.length));
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      if (lstatSync(source).isSymbolicLink()) symlinkSync(readlinkSync(source), target);
      else copyFileSync(source, target);
    }
    execFileSync(process.execPath, ['--input-type=module', '--eval', probe.toString() + '\nawait probe()', JSON.stringify(chunks)], {
      cwd: root, env: {}, stdio: 'inherit',
    });
    console.log(`/api/${route} invoked Relay with only its deployment trace and a synthetic response.`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// Turbopack may generate a different name for every external dependency.
// Running the emitted adapter exercises its actual import, including lazy chunks.
async function probe() {
  const { createRequire } = await import('node:module');
  const require = createRequire(process.cwd() + '/.next/probe.js');
  const runtime = require('./server/chunks/[turbopack]_runtime.js')('server/probe.js');
  const candidates = new Set();
  for (const path of JSON.parse(process.argv[1])) {
    const registrations = require('./' + path);
    if (!Array.isArray(registrations)) continue;
    runtime.c(path);
    for (let i = 1; i < registrations.length; i++) {
      const factory = registrations[i];
      if (typeof factory !== 'function' || !String(factory).includes('"createAnthropicRuntime",')) continue;
      // Several module ids can share a factory when Turbopack combines modules.
      for (let j = i - 1; j >= 0 && typeof registrations[j] === 'number'; j--) candidates.add(registrations[j]);
    }
  }

  let calls = 0;
  globalThis.fetch = async (url) => {
    if (!String(url).startsWith('http://127.0.0.1:1/v1/messages')) throw new Error('Unexpected SDK request');
    calls++;
    return Response.json({
      id: 'msg_fixture', type: 'message', role: 'assistant', model: 'fixture',
      content: [{ type: 'text', text: 'trace OK' }], stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  };
  const createAnthropicRuntime = Array.from(candidates, id => runtime.m(id).exports.createAnthropicRuntime).find(Boolean);
  if (!createAnthropicRuntime) throw new Error('No compiled Anthropic adapter in this route');
  const model = createAnthropicRuntime({ apiKey: 'fixture', baseUrl: 'http://127.0.0.1:1', model: 'fixture', maxRetries: 0 });
  const result = await model.invoke({ messages: [{ role: 'user', content: 'ping' }] });
  if (calls !== 1 || result.outputText !== 'trace OK') throw new Error('Model invocation failed');
}
