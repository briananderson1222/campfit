import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  APPLICATION_ERROR_CODES,
  countCategories,
  DATE_HOLDS,
  DATE_INSPECTION_REASONS,
  DATE_READ_ERRORS,
  enterPublicReporting,
  fixedCategory,
  inspectionReport,
  marginalCounts,
  NETWORK_ERROR_CODES,
  publicErrorCode,
  publicIngestionSummary,
  SOURCE_INSPECTION_REASONS,
} from '@/scripts/public-report';

const root = path.resolve(__dirname, '../..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

// Values that must never reach a public Actions log.
const PRIVATE = [
  'sunshine-art-camp-boulder',
  'https://provider.example.test/summer?id=42',
  'parent@example.test',
  'cm1a2b3c4d5e6f7g8h9i0j',
  'Registration opens Feb 3 for returning families',
];

describe('public error codes', () => {
  it.each([
    [Object.assign(new Error('Check targets'), { code: 'INVALID_DISCOVERY_TARGETS' }), 'INVALID_DISCOVERY_TARGETS'],
    [Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }), 'ECONNREFUSED'],
    [Object.assign(new Error('duplicate key'), { code: '23505' }), '23505'],
  ])('keeps a constant code', (error, code) => {
    expect(publicErrorCode(error)).toBe(code);
  });

  it.each([
    new Error(`Fetch failed for ${PRIVATE[1]}`),
    Object.assign(new Error('x'), { code: PRIVATE[1] }),
    Object.assign(new Error('x'), { code: PRIVATE[0] }),
    Object.assign(new Error('x'), { code: 'camp not found: sunshine' }),
    Object.assign(new Error('x'), { code: 42 }),
    'Fatal: ' + PRIVATE[2],
    null,
    undefined,
  ])('drops messages and free-form codes', (error) => {
    expect(publicErrorCode(error)).toBe('unknown');
  });

  it.each([
    'SUNSHINE_ART_CAMP_BOULDER',
    'AVID4',
    'SMITH',
    'PGPASSWORD',
    'HUNTER2_SECRET_VALUE',
    'ERR_SOMETHING_PRIVATE',
    'INVALID_SUNSHINE_SELECTION',
    'ZZ123',
    '23505 ',
    'invalid_refresh_selection',
  ])('drops upper-case values that are not known codes: %s', (code) => {
    expect(publicErrorCode(Object.assign(new Error('x'), { code }))).toBe('unknown');
  });

  it.each([...APPLICATION_ERROR_CODES, ...NETWORK_ERROR_CODES, '23505', '42P01', '40001', '57014', 'XX000', 'P0001'])(
    'keeps the known code %s',
    (code) => {
      expect(publicErrorCode(Object.assign(new Error('x'), { code }))).toBe(code);
    },
  );

  it('lists every error code the application throws', () => {
    const files = [
      ...fs.readdirSync(path.join(root, 'scripts')).map((f) => `scripts/${f}`),
      ...(fs.readdirSync(path.join(root, 'lib'), { recursive: true }) as string[]).map((f) => `lib/${f}`),
    ].filter((f) => /\.tsx?$/.test(f));
    const thrown = new Set<string>();
    for (const file of files) {
      const source = read(file);
      for (const [, body] of source.matchAll(/\{\s*code:\s*([^}]*)\}/g))
        for (const [, code] of body.matchAll(/'([A-Z][A-Z0-9_]+)'/g)) thrown.add(code);
    }
    // CrawlSetupError builds `CRAWL_SETUP_<REASON>` from its reason union.
    const reasons = read('lib/ingestion/crawl-setup.ts').match(/reason: ((?:'[a-z]+'(?: \| )?)+)/)![1];
    for (const [, reason] of reasons.matchAll(/'([a-z]+)'/g)) thrown.add(`CRAWL_SETUP_${reason.toUpperCase()}`);
    expect(thrown.size).toBeGreaterThan(8);
    for (const code of thrown) expect(APPLICATION_ERROR_CODES, code).toContain(code);
  });
});

describe('inspection reports', () => {
  const run = (isPublic: boolean) => {
    const lines: string[] = [];
    const report = inspectionReport('Date inspection', DATE_INSPECTION_REASONS, (...args) => lines.push(args.join(' ')), isPublic);
    report.record(1, 'match', { reader: 'static', dates: 4, previous: 'other' });
    report.record(2, 'ineligible');
    report.record(3, 'match', { reader: 'venues', dates: 0 });
    report.record(4, PRIVATE[1], { note: PRIVATE[4] });
    report.finish();
    return { lines, report };
  };

  it('publishes totals per fixed reason only in public CI', () => {
    const { lines, report } = run(true);
    expect(report.detailed).toBe(false);
    expect(lines).toEqual(['Date inspection totals {"inspected":4,"reasons":{"match":2,"ineligible":1,"other":1}}']);
    const text = lines.join('\n');
    for (const value of [...PRIVATE, 'position', 'reader', 'static', 'venues', 'dates']) expect(text).not.toContain(value);
  });

  it('keeps per-selection detail locally', () => {
    const { lines, report } = run(false);
    expect(report.detailed).toBe(true);
    expect(lines[0]).toBe('Date inspection {"position":1,"reason":"match","reader":"static","dates":4,"previous":"other"}');
    expect(lines[1]).toBe('Date inspection {"position":2,"reason":"ineligible"}');
    expect(lines.at(-1)).toBe('Date inspection totals {"inspected":4,"reasons":{"match":2,"ineligible":1,"other":1}}');
  });

  it('collapses unknown source reasons to other', () => {
    const lines: string[] = [];
    const report = inspectionReport('Source inspection', SOURCE_INSPECTION_REASONS, (...a) => lines.push(a.join(' ')), true);
    report.record(1, 'timeout');
    report.record(2, 'readable');
    report.record(3, 'sunshine-art-camp');
    report.finish();
    expect(lines).toEqual(['Source inspection totals {"inspected":3,"reasons":{"timeout":1,"readable":1,"other":1}}']);
  });
});

describe('fixed categories', () => {
  it('collapses stored values outside the vocabulary', () => {
    expect(fixedCategory('timeout', DATE_READ_ERRORS)).toBe('timeout');
    expect(fixedCategory(PRIVATE[1], DATE_READ_ERRORS)).toBe('other');
    const counts = countCategories(['timeout', 'timeout', PRIVATE[4], null, undefined, '', 'Finish review'], [
      ...DATE_READ_ERRORS,
      ...DATE_HOLDS,
    ]);
    expect(counts).toEqual({ timeout: 2, other: 1, 'Finish review': 1 });
  });

  it('publishes per-dimension totals, never joined combinations', () => {
    const rows = [
      { state: 'mismatch', age: 'older', visibility: 'public' },
      { state: 'mismatch', age: 'current', visibility: 'other' },
      { state: 'missingRef', age: 'older', visibility: 'public' },
    ];
    const out = marginalCounts(rows);
    expect(out).toEqual({
      state: { mismatch: 2, missingRef: 1 },
      age: { older: 2, current: 1 },
      visibility: { public: 2, other: 1 },
    });
    expect(JSON.stringify(out)).not.toContain('/');
  });
});

describe('public ingestion summary', () => {
  it('publishes totals only, without source keys, URLs or errors', () => {
    const report = [
      {
        source: 'sunshine',
        url: PRIVATE[1],
        ok: true,
        itemsFound: 4,
        itemsRouted: 2,
        errors: [`${PRIVATE[4]} at ${PRIVATE[1]}`],
        partialRead: 'Read 2 of 3 chunks',
        rendered: true as const,
      },
      { source: 'other', url: 'https://b.example.test', ok: false, itemsFound: 0, itemsRouted: 0, errors: [PRIVATE[2]] },
    ];
    const out = publicIngestionSummary(report, {
      totalSources: 2,
      failedSources: 1,
      shouldExitNonZero: false,
      thresholdRatio: 0.5,
    });
    expect(out).toMatchObject({ sources: 2, failed: 1, partial: 1, withErrors: 2, itemsFound: 4, itemsRouted: 2, rendered: 1 });
    const text = JSON.stringify(out);
    for (const value of [...PRIVATE, 'sunshine', 'example.test', 'chunks']) expect(text).not.toContain(value);
  });
});

describe('public reporting console', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('silences library console output in public CI and keeps one writer', () => {
    const script = `
      import { enterPublicReporting } from ${JSON.stringify(path.join(root, 'scripts/public-report.ts'))};
      const log = enterPublicReporting();
      console.log('library', ${JSON.stringify(PRIVATE[1])});
      console.warn('library', ${JSON.stringify(PRIVATE[0])});
      console.error('library', ${JSON.stringify(PRIVATE[2])});
      console.info('library', ${JSON.stringify(PRIVATE[3])});
      log('Queue issues', JSON.stringify({ TIMEOUT: 2 }));
    `;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campfit-public-log-'));
    try {
      const file = path.join(dir, 'run.ts');
      fs.writeFileSync(file, script);
      const tsx = path.join(root, 'node_modules/.bin/tsx');
      const result = spawnSync(tsx, [file], {
        cwd: root,
        encoding: 'utf8',
        env: { NODE_ENV: 'test', PATH: process.env.PATH, GITHUB_ACTIONS: 'true' },
      });
      expect(result.status).toBe(0);
      expect(result.stdout.trim()).toBe('Queue issues {"TIMEOUT":2}');
      for (const value of PRIVATE) expect(result.stdout + result.stderr).not.toContain(value);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('leaves the console alone outside public CI', () => {
    vi.stubEnv('GITHUB_ACTIONS', '');
    const before = console.warn;
    enterPublicReporting();
    expect(console.warn).toBe(before);
  });
});

describe('public workflow scripts', () => {
  const scripts = [
    'scripts/crawl-queue-report.ts',
    'scripts/audit-crawl-evidence.ts',
    'scripts/inspect-dates.ts',
    'scripts/inspect-sources.ts',
    'scripts/refresh-directory.ts',
    'scripts/scrape.ts',
    'scripts/discover.ts',
  ];

  it.each(scripts)('%s publishes through the public reporting helper', (file) => {
    const source = read(file);
    expect(source).toMatch(/from ['"]\.\/public-report['"]/);
    // No deterministic identifiers: hashing a public slug is reversible.
    expect(source).not.toMatch(/createHash|\.digest\(/);
    // Raw errors or error.code passthrough would leak backend details.
    expect(source).not.toMatch(/error\.code \?\? 'unknown'/);
  });

  it('the queue report selects no slugs and prints no slug lists', () => {
    const source = read('scripts/crawl-queue-report.ts');
    expect(source).not.toMatch(/SELECT c\.slug/);
    expect(source).not.toMatch(/keys:\s*eligible\.map|browserRequired:\s*browser\.map/);
    expect(source).not.toMatch(/hashes\.(push|join)/);
  });

  it.each(['scripts/inspect-dates.ts', 'scripts/inspect-sources.ts'])(
    '%s reports per-selection detail only outside public CI',
    (file) => {
      const source = read(file);
      expect(source).toMatch(/inspectionReport\(/);
      expect(source).toMatch(/report\.finish\(\)/);
      // Every per-position line goes through the report, which drops it in public CI.
      expect(source).not.toMatch(/position:/);
      expect(source).not.toMatch(/log\(\s*'(?:Date|Source) inspection',/);
      for (const call of source.matchAll(/\blog\(([^\n]*)/g))
        expect(call[1]).toMatch(/^'(?:Date|Source) inspection unavailable'\)|^'Schedule capture'/);
      if (source.includes('onCapture'))
        expect(source).toMatch(/onCapture: report\.detailed \? \(details\) => log\('Schedule capture'[^\n]*: undefined/);
    },
  );

  it('scrape.ts never echoes the requested source', () => {
    const source = read('scripts/scrape.ts');
    expect(source).not.toMatch(/\$\{onlySource\}/);
    expect(source).toMatch(/if \(publicCi\(\)\) say\("Ingestion sweep"/);
  });
});

describe('scrape workflow input masking', () => {
  const workflow = read('.github/workflows/scrape.yml');

  function maskStep() {
    const start = workflow.indexOf('      - name: Mask operator selections');
    const end = workflow.indexOf('      - name:', start + 10);
    const block = workflow.slice(start, end);
    const run = block.slice(block.indexOf('run: |') + 'run: |'.length);
    return run
      .split('\n')
      .map((line) => line.replace(/^ {10}/, ''))
      .join('\n');
  }

  it('masks operator inputs before any other step', () => {
    const steps = [...workflow.matchAll(/^ {6}- name: (.+)$/gm)].map((m) => m[1]);
    expect(steps[0]).toBe('Mask operator selections');
  });

  function runMask(event: unknown) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campfit-mask-'));
    try {
      const file = path.join(dir, 'event.json');
      fs.writeFileSync(file, JSON.stringify(event));
      const script = path.join(dir, 'mask.sh');
      fs.writeFileSync(script, maskStep());
      return spawnSync('bash', ['-e', script], {
        encoding: 'utf8',
        env: { NODE_ENV: 'test', PATH: process.env.PATH, GITHUB_EVENT_PATH: file },
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it('masks every free-text dispatch input', () => {
    const inputs = workflow.slice(workflow.indexOf('    inputs:'), workflow.indexOf('\npermissions:'));
    const free = [...inputs.matchAll(/^ {6}([a-z_]+):\n(?: {8}.*\n)*? {8}type: string$/gm)].map((m) => m[1]);
    expect(free.sort()).toEqual(['camp_slugs', 'cutoff_run', 'source']);
    const keys = maskStep().match(/for key in ([a-z_ ]+); do/)![1].split(' ');
    for (const key of free) expect(keys).toContain(key);
  });

  it('masks the cutoff run before any step receives it', () => {
    const cutoff = '2026-12-01T21:00:03.123Z';
    const result = runMask({ inputs: { operation: 'retry-cutoffs', cutoff_run: ` ${cutoff} ` } });
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split('\n')).toEqual([`::add-mask:: ${cutoff} `, `::add-mask::${cutoff}`]);
  });

  it('masks each line of a multi-line input and then fails without printing it', () => {
    const result = runMask({
      inputs: {
        camp_slugs: 'open-camp\nsunshine-art-camp-boulder,river-camp',
        source: 'avid4\r\nsecond-source',
        cutoff_run: '2026-12-01T21:00:03.123Z\n',
      },
    });
    expect(result.status).toBe(1);
    const lines = result.stdout.trim().split('\n');
    expect(lines.at(-1)).toBe('::error::Camp slugs, source and cutoff run must each be one line.');
    expect(lines.slice(0, -1).every((line) => line.startsWith('::add-mask::'))).toBe(true);
    expect(lines).toEqual(
      expect.arrayContaining([
        '::add-mask::open-camp',
        '::add-mask::sunshine-art-camp-boulder',
        '::add-mask::river-camp',
        '::add-mask::avid4',
        '::add-mask::second-source',
        '::add-mask::2026-12-01T21:00:03.123Z',
      ]),
    );
    // No mask line spans a line break, and nothing else names a value.
    expect(lines.some((line) => line.includes('\r'))).toBe(false);
    expect(lines.at(-1)).not.toMatch(/camp|avid4|2026/);
    expect(result.stderr).toBe('');
  });

  it('never interpolates free-text inputs into a shell script', () => {
    for (const block of workflow.split(/^ {6}- name:/m)) {
      const run = block.split(/\n {8}run: \|?/)[1]?.split(/\n {8}[a-z-]+:/)[0] ?? '';
      expect(run).not.toMatch(/\$\{\{\s*inputs\.(camp_slugs|source|cutoff_run)/);
    }
  });

  it('emits only mask commands for each slug and the source', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campfit-mask-'));
    try {
      const event = path.join(dir, 'event.json');
      fs.writeFileSync(
        event,
        JSON.stringify({ inputs: { camp_slugs: ' sunshine-art , river%camp,', source: 'avid4', limit: 5 } }),
      );
      const script = path.join(dir, 'mask.sh');
      fs.writeFileSync(script, maskStep());
      const result = spawnSync('bash', ['-e', script], {
        encoding: 'utf8',
        env: { NODE_ENV: 'test', PATH: process.env.PATH, GITHUB_EVENT_PATH: event },
      });
      expect(result.status).toBe(0);
      const lines = result.stdout.trim().split('\n');
      expect(lines.every((line) => line.startsWith('::add-mask::'))).toBe(true);
      expect(lines).toEqual(
        expect.arrayContaining([
          '::add-mask:: sunshine-art , river%25camp,',
          '::add-mask::sunshine-art',
          '::add-mask::river%25camp',
          '::add-mask::avid4',
        ]),
      );
      expect(lines).not.toContain('::add-mask::');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('is a no-op for scheduled runs without inputs', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campfit-mask-'));
    try {
      const event = path.join(dir, 'event.json');
      fs.writeFileSync(event, JSON.stringify({ schedule: '0 21 * * *' }));
      const script = path.join(dir, 'mask.sh');
      fs.writeFileSync(script, maskStep());
      const result = spawnSync('bash', ['-e', script], {
        encoding: 'utf8',
        env: { NODE_ENV: 'test', PATH: process.env.PATH, GITHUB_EVENT_PATH: event },
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toBe('');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
