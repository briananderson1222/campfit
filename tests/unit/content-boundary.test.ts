import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const guardPath = path.resolve(__dirname, '../../scripts/check-content-boundary.cjs');
const { pathFindings, contentFindings } = require(guardPath) as {
  pathFindings: (file: string) => { file: string; rule: string }[];
  contentFindings: (file: string, text: string) => { file: string; rule: string }[];
};

// Sample secrets are assembled at runtime so this file never contains one.
const join = (...parts: string[]) => parts.join('');
const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (claims: object) =>
  [b64url({ alg: 'HS256', typ: 'JWT' }), b64url(claims), 'c2lnbmF0dXJlLW5vdC1yZWFsLWZvci10ZXN0cw'].join('.');

describe('content boundary path rules', () => {
  it.each([
    '.flow-agents/state.json',
    'artifacts/season-2027/report.json',
    'artifacts/open-bench-demo.zip',
    '.kontourai/snapshots/abc.json',
    '.kontourai/flow-agents/l4-cutover/parity-report.md',
    '.d1-replay-sample/rows.json',
    'test-results/run/trace.zip',
    'playwright-report/index.html',
    '.env',
    '.env.local',
    '.env.production',
    'apps/web/.env.prod',
    'certs/server.pem',
    'deploy/signing.key',
    'ops/service-account-prod.json',
    'credentials.json',
    'id_ed25519',
    'data/camps-2027.csv',
    'data/Denver Camps 2027.xlsx.csv',
    'exports/proposals.jsonl',
    'reports/review-queue.ndjson',
    'backup/campfit.dump',
    'campfit.sql.gz',
    'docs/prod-camps.json',
    'docs/crawl-evidence-2026-12.json',
    'scripts/queue-audit.txt',
    'notes/proposal-export.csv',
    'scrape-run.log',
    'browser.har',
    // Only the approved historical spreadsheets, by exact name.
    'data/Denver Camps 2026.tips.xlsx.csv',
    'data/Denver Camps 2026.prod.xlsx.csv',
    'data/Denver Camps 2026.export.xlsx.csv',
    'data/archive/Denver Camps 2026.xlsx.csv',
    'data/Denver Camps 2026.xlsx.csv.gz',
    // public/ is served verbatim: static web assets only.
    'public/camps.json',
    'public/camps.csv',
    'public/prod-camps.json',
    'public/exports/camps.json',
    'public/data/directory.sql',
    'public/backup.sql.gz',
    'public/campfit.dump',
    'public/notes.txt',
    // Loose SQL outside migrations and maintenance SQL.
    'campfit.sql',
    'db/directory.sql',
    'scripts/sql/exports/camps.sql',
    'prisma/migrations/nested/dump.sql',
    'tests/fixtures/production.sql',
    // Nested exports and dumps, including compressed ones and inside fixtures.
    'data/exports/camps.json',
    'docs/prod/camps.json',
    'reports/production-2026/rows.ndjson',
    'tests/fixtures/backups/rows.json',
    'examples/dumps/camps.yaml',
    'tests/fixtures/campfit.sqlite',
    'tests/fixtures/rows.json.gz',
    'examples/directory.tar.gz',
    'data/directory.zip',
    'backups/campfit.pgdump',
    'notes/directory.bak',
  ])('rejects %s', (file) => {
    expect(pathFindings(file).length).toBeGreaterThan(0);
  });

  it.each([
    '.env.example',
    'data/Denver Camps 2026.xlsx.csv',
    'data/Denver Camps 2026.break.xlsx.csv',
    'data/Denver Camps 2026.winter.xlsx.csv',
    'data/Denver Camps 2026.family.xlsx.csv',
    'data/Denver Camps 2026.sleepaway.xlsx.csv',
    'data/Denver Camps 2026.virtual.xlsx.csv',
    'data/discovery/denver-rec-centers.json',
    'public/icons/icon-192.png',
    'public/icons/icon.svg',
    'public/manifest.json',
    'public/robots.txt',
    'public/sw.js',
    'app/api/admin/review/[id]/snapshot/route.ts',
    'app/api/calendar/export/route.ts',
    'tests/fixtures/real-crawl/page.csv',
    'tests/fixtures/lookout-0.3.4-observations/stored-camp-7acb69c7d8e3edab/observations.json',
    'examples/workshops/export.json',
    'app/api/calendar/export/route.ts',
    'lib/surface-trust-export.ts',
    'lib/admin/batch-accept-audit-repository.ts',
    'docs/admin-launch-audit.md',
    'docs/surface-trust-export.md',
    'scripts/audit-crawl-evidence.ts',
    'prisma/migrations/018_review_batch_accept_audit.sql',
    'prisma/migrations/011_proposal_applied_fields.sql',
    'scripts/sql/admin-schema.sql',
    'playwright.audit.config.ts',
    'tests/integration/batch-accept-audit-repository.test.ts',
  ])('allows %s', (file) => {
    expect(pathFindings(file)).toEqual([]);
  });
});

describe('content boundary secret scan', () => {
  it.each([
    ['private key', join('-----BEGIN ', 'PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----')],
    ['GitHub token', join('token: gh', 'p_', 'a'.repeat(36))],
    ['Anthropic key', join('sk-', 'ant-', 'api03-', 'b'.repeat(32))],
    ['AWS key', join('AK', 'IA', 'ABCDEFGHIJKLMNOP')],
    ['Supabase secret key', join('sb_', 'secret_', 'c'.repeat(32))],
    ['Supabase service role JWT', `SUPABASE_SERVICE_ROLE_KEY=${jwt({ role: 'service_role', iss: 'supabase' })}`],
    ['production database URL', join('postgresql://app:', 'Tr0ub4dor-real', '@db.abcdefgh.supabase.co:5432/postgres')],
  ])('flags a %s', (_label, text) => {
    const findings = contentFindings('docs/notes.md', text);
    expect(findings.length).toBeGreaterThan(0);
    // Findings never repeat the matched value.
    expect(JSON.stringify(findings)).not.toContain(text.slice(-12));
  });

  it.each([
    'PGPASSWORD=',
    'SUPABASE_SERVICE_ROLE_KEY=your-service-role-key',
    `NEXT_PUBLIC_SUPABASE_ANON_KEY=${jwt({ role: 'anon', iss: 'supabase' })}`,
    'DATABASE_URL=postgresql://postgres:postgres@localhost:5432/campfit_test',
    'TEST_DATABASE_URL=postgres://app:secret@127.0.0.1:54329/test',
    'postgresql://user:${PGPASSWORD}@db.example.com/campfit',
    'postgresql://user:<password>@db.abcdefgh.supabase.co:5432/postgres',
    'ZAI_API_KEY=... (or add it to .env.local)',
    'sk-ant-... is the Anthropic key prefix',
    'ghp_ tokens are rejected by the content boundary guard',
  ])('allows placeholder text: %s', (text) => {
    expect(contentFindings('docs/setup.md', text)).toEqual([]);
  });
});

describe('content boundary CLI', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  function repo() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campfit-boundary-'));
    dirs.push(dir);
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=Test', ...args], {
        cwd: dir,
        stdio: 'pipe',
      });
    git('init', '-q');
    fs.writeFileSync(path.join(dir, '.gitignore'), 'artifacts/\n.env\n*.log\n');
    fs.writeFileSync(path.join(dir, 'README.md'), '# fixture\n');
    git('add', '.gitignore', 'README.md');
    const check = () =>
      spawnSync(process.execPath, [guardPath], { cwd: dir, encoding: 'utf8', env: { NODE_ENV: 'test', PATH: process.env.PATH } });
    return { dir, git, check };
  }

  it('passes on a clean repository and ignores untracked ignored artifacts', () => {
    const { dir, check } = repo();
    fs.mkdirSync(path.join(dir, 'artifacts'));
    fs.writeFileSync(path.join(dir, 'artifacts/evidence.json'), '{"slug":"private"}');
    fs.writeFileSync(path.join(dir, '.env'), 'PGPASSWORD=not-tracked');
    const result = check();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Content boundary check passed.');
  });

  it('fails when an ignored audit artifact, env file or log is force-added', () => {
    const { dir, git, check } = repo();
    fs.mkdirSync(path.join(dir, 'artifacts'));
    const privateValue = 'private-camp-slug-and-proposal-value';
    fs.writeFileSync(path.join(dir, 'artifacts/evidence.json'), JSON.stringify({ slug: privateValue }));
    fs.writeFileSync(path.join(dir, '.env'), `PGPASSWORD=${privateValue}`);
    fs.writeFileSync(path.join(dir, 'scrape.log'), privateValue);
    git('add', '-f', 'artifacts/evidence.json', '.env', 'scrape.log');
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('artifacts/evidence.json');
    expect(result.stderr).toContain('.env:1 environment file');
    expect(result.stderr).toContain('scrape.log');
    // The report names files, never their contents.
    expect(result.stderr + result.stdout).not.toContain(privateValue);
  });

  it('fails when a tracked file contains a secret', () => {
    const { dir, git, check } = repo();
    const token = join('gh', 'p_', 'Z'.repeat(36));
    fs.writeFileSync(path.join(dir, 'notes.md'), `token ${token}\n`);
    git('add', 'notes.md');
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('notes.md:1 GitHub token');
    expect(result.stderr).not.toContain(token);
  });

  it('fails when a public dump or nested export is force-added', () => {
    const { dir, git, check } = repo();
    const privateValue = 'private-camp-row';
    fs.mkdirSync(path.join(dir, 'public'));
    fs.mkdirSync(path.join(dir, 'data/exports'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'public/camps.json'), JSON.stringify([privateValue]));
    fs.writeFileSync(path.join(dir, 'public/campfit.sql.gz'), privateValue);
    fs.writeFileSync(path.join(dir, 'data/exports/camps.json'), JSON.stringify([privateValue]));
    fs.writeFileSync(path.join(dir, 'directory.sql'), `INSERT INTO camp VALUES ('${privateValue}');`);
    git('add', '-f', 'public/camps.json', 'public/campfit.sql.gz', 'data/exports/camps.json', 'directory.sql');
    const result = check();
    expect(result.status).toBe(1);
    for (const file of ['public/camps.json', 'public/campfit.sql.gz', 'data/exports/camps.json', 'directory.sql'])
      expect(result.stderr).toContain(`${file}:1`);
    expect(result.stderr + result.stdout).not.toContain(privateValue);
  });

  it('passes on this repository', () => {
    const result = spawnSync(process.execPath, [guardPath], {
      cwd: path.resolve(__dirname, '../..'),
      encoding: 'utf8',
    });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});
