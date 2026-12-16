#!/usr/bin/env node

// Content boundary for this public repository. Runs in CI (pnpm lint) on the
// tracked file list, so it also catches files forced past .gitignore with
// `git add -f`. See docs/public-workflow-privacy.md.
//
// It rejects:
//  - Flow Agents runtime artifacts;
//  - local audit, replay, snapshot and test-run output directories;
//  - environment files and key material;
//  - production exports and dumps: data files outside fixtures, examples and
//    the approved historical CSVs under data/; database dumps, loose SQL,
//    archives and export directories anywhere; anything in public/ that is
//    not a static web asset;
//  - high-confidence secret formats inside any tracked text file.
//
// Findings name the file and rule only, never the matched text.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// Directories that only ever hold local output. All are gitignored.
const LOCAL_OUTPUT_DIRS = [
  'artifacts/',
  '.kontourai/',
  '.d1-replay-sample/',
  '.omx/',
  'test-results/',
  'playwright-report/',
  '.playwright/',
  '.vercel/',
  '.next/',
  'blob-report/',
];

// Paths where sample data is expected. Fixtures and examples must still be
// synthetic or public, and the content scan below still applies to them.
// Dumps, SQL exports, archives and export directories are rejected even here.
const DATA_ALLOWED = [/^tests\/fixtures\//, /^examples\//];
// Schema migrations and maintenance SQL are source, even when a name says
// "audit" or "proposal". Every other .sql file is treated as an export.
const SQL_SOURCE = [/^prisma\/migrations\/[^/]+\.sql$/, /^scripts\/sql\/[^/]+\.sql$/];

// The approved historical directory spreadsheets (docs/historical-seed-data.md).
// Exact names only: a new file needs review and an entry here.
const HISTORICAL_DATA = new Set([
  'data/Denver Camps 2026.xlsx.csv',
  'data/Denver Camps 2026.sleepaway.xlsx.csv',
  'data/Denver Camps 2026.family.xlsx.csv',
  'data/Denver Camps 2026.winter.xlsx.csv',
  'data/Denver Camps 2026.break.xlsx.csv',
  'data/Denver Camps 2026.virtual.xlsx.csv',
]);

// public/ is served verbatim by the site, so it may hold only static web
// assets: images, fonts, scripts, styles and the web app manifest.
const PUBLIC_ASSET =
  /^public\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.(?:png|jpe?g|gif|svg|ico|webp|avif|woff2?|js|css|webmanifest)$/i;
const PUBLIC_FILES = new Set(['public/manifest.json', 'public/robots.txt']);

const DATA_EXTENSIONS = /\.(?:csv|tsv|xlsx|xls|jsonl|ndjson|parquet|har)$/i;
// Database dumps and backups, in any directory.
const DUMP_EXTENSIONS = /\.(?:dump|pgdump|bak|backup|sqlite|sqlite3|db)$/i;
// Compressed or archived files cannot be scanned, so none are tracked.
const ARCHIVE = /\.(?:gz|tgz|bz2|tbz2?|xz|txz|zst|zip|tar|7z|rar)$/i;
const KEY_EXTENSIONS = /\.(?:pem|key|p12|pfx|jks|keystore|ppk|tfstate)$/i;
const KEY_NAMES = /^(?:id_rsa|id_dsa|id_ecdsa|id_ed25519)$|^credentials\.json$|^service[-_]?account.*\.json$|^\.netrc$|^\.pgpass$/i;
const ENV_FILE = /^\.env(?:\..+)?$/;
const ENV_TEMPLATE = /^\.env(?:\.[a-z0-9_-]+)*\.(?:example|sample|template)$/i;
// Exports, dumps and audit output by name. Source files (.ts, .md, .sql
// migrations) never match because the extension list is data-only.
const EXPORT_NAME =
  /(?:^|[-_.])(?:prod|production|export|exports|dump|backup|audit|evidence|observations?|proposals?)(?=[-_.]|$).*\.(?:json|jsonl|ndjson|csv|tsv|txt|log|sql)$/i;
// Data files inside a directory named for exports, dumps, backups or
// production data, at any depth (`data/exports/camps.json`,
// `tests/fixtures/prod-dump/rows.json`). Route folders such as
// `app/api/calendar/export/route.ts` hold source, not data, and pass.
const EXPORT_DIR = /(?:^|\/)(?:[^/]*[-_.])?(?:prod|production|exports?|dumps?|backups?)(?:[-_.][^/]*)?\//i;
const EXPORT_DIR_DATA = /\.(?:json|jsonl|ndjson|csv|tsv|txt|log|sql|xml|ya?ml)$/i;
const LOG_FILE = /\.log$/i;
const TRACE_FILE = /(?:^|\/)trace\.zip$|\.trace$/i;

function pathFindings(filePath) {
  const base = path.posix.basename(filePath);
  const findings = [];
  const add = (rule) => findings.push({ file: filePath, rule });

  if (filePath.startsWith('.flow-agents/')) add('Flow Agents runtime artifact must not be tracked in this repo');
  for (const dir of LOCAL_OUTPUT_DIRS)
    if (filePath.startsWith(dir) || filePath.includes('/' + dir))
      add(`local output directory ${dir} must not be tracked`);

  if (ENV_FILE.test(base) && !ENV_TEMPLATE.test(base)) add('environment file must not be tracked');
  if (KEY_EXTENSIONS.test(base) || KEY_NAMES.test(base)) add('key or credential file must not be tracked');

  if (filePath.startsWith('public/') && !PUBLIC_ASSET.test(filePath) && !PUBLIC_FILES.has(filePath))
    add('public/ may hold only static web assets');

  // These apply everywhere, including fixtures and examples.
  const sqlSource = SQL_SOURCE.some((re) => re.test(filePath));
  if (TRACE_FILE.test(filePath)) add('run log or trace must not be tracked');
  else if (ARCHIVE.test(base)) add('compressed archive or dump must not be tracked');
  else if (DUMP_EXTENSIONS.test(base)) add('database dump must not be tracked');
  else if (/\.sql$/i.test(base) && !sqlSource) add('SQL export must not be tracked');
  else if (EXPORT_DIR.test(filePath) && EXPORT_DIR_DATA.test(base) && !sqlSource)
    add('nested export or dump must not be tracked');
  else if (!DATA_ALLOWED.some((re) => re.test(filePath)) && !HISTORICAL_DATA.has(filePath)) {
    if (DATA_EXTENSIONS.test(base)) add('data export or dump must not be tracked');
    else if (EXPORT_NAME.test(base) && !sqlSource) add('audit, evidence or production export must not be tracked');
    else if (LOG_FILE.test(base)) add('run log or trace must not be tracked');
  }
  return findings;
}

function decodeJwtPart(part) {
  try {
    return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

// High-confidence formats only, so docs and tests that describe secrets or
// use obvious placeholders do not fail. Tests of this guard build their
// sample secrets at runtime rather than storing them in source.
const SECRET_PATTERNS = [
  ['private key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/],
  ['GitHub token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/],
  ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{24,}/],
  ['OpenAI key', /\bsk-(?:proj-)?[A-Za-z0-9]{40,}\b/],
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{20,}/],
  ['Stripe live key', /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/],
  ['Supabase secret key', /\bsb_secret_[A-Za-z0-9_-]{20,}/],
  ['Vercel token', /\bvercel_[A-Za-z0-9]{24,}\b/],
];

const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{20,}/g;
const DB_URL = /\bpostgres(?:ql)?:\/\/([^:@\s/'"`]+):([^@\s'"`]+)@([^/:\s'"`?]+)/g;
const PLACEHOLDER = /^(?:\$\{?[A-Za-z_]|<|\[|\{|\*+$|x+$|\.\.\.|password$|postgres$|pass$|secret$|changeme$|example$|test$|your[-_])/i;
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|::1|db|postgres|host|hostname|\[::1\])$|(?:^|\.)(?:example|test|invalid|local|localhost)(?:\.|$)/i;

function contentFindings(filePath, text) {
  const findings = [];
  const add = (rule) => findings.push({ file: filePath, rule });
  for (const [label, re] of SECRET_PATTERNS) if (re.test(text)) add(`${label} must not be tracked`);
  for (const match of text.matchAll(JWT)) {
    const claims = decodeJwtPart(match[1]);
    if (claims && (claims.role === 'service_role' || claims.role === 'supabase_admin')) {
      add('Supabase service role token must not be tracked');
      break;
    }
  }
  for (const match of text.matchAll(DB_URL)) {
    const [, , password, host] = match;
    if (!PLACEHOLDER.test(password) && !LOCAL_HOST.test(host)) {
      add('database URL with an inline password must not be tracked');
      break;
    }
  }
  return findings;
}

const MAX_SCAN_BYTES = 2 * 1024 * 1024;

function readTracked(root, filePath) {
  const full = path.join(root, filePath);
  let stat;
  try {
    stat = fs.lstatSync(full);
  } catch {
    return null; // deleted in the working tree
  }
  if (!stat.isFile() || stat.size > MAX_SCAN_BYTES) return null;
  const buffer = fs.readFileSync(full);
  if (buffer.includes(0)) return null; // binary
  return buffer.toString('utf8');
}

function checkFiles(files, read) {
  const findings = [];
  for (const filePath of files) {
    findings.push(...pathFindings(filePath));
    const text = read(filePath);
    if (text !== null && text !== undefined) findings.push(...contentFindings(filePath, text));
  }
  return findings;
}

function trackedFiles(root) {
  const output = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
  return output.split('\0').filter(Boolean);
}

function run(root = process.cwd()) {
  const findings = checkFiles(trackedFiles(root), (file) => readTracked(root, file));
  if (findings.length > 0) {
    console.error('Content boundary check failed:');
    for (const finding of findings) console.error(`- ${finding.file}:1 ${finding.rule}`);
    return 1;
  }
  console.log('Content boundary check passed.');
  return 0;
}

module.exports = { pathFindings, contentFindings, checkFiles, run };

if (require.main === module) process.exit(run());
