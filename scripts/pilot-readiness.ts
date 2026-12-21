/**
 * scripts/pilot-readiness.ts — offline pilot readiness scorecard (roadmap P).
 * Aggregate counts in, decision per area out. No database, no network, no server.
 * See docs/pilot-readiness.md.
 *
 *   pnpm exec tsx scripts/pilot-readiness.ts --template > ~/private/pilot-readiness.json
 *   pnpm exec tsx scripts/pilot-readiness.ts --input ~/private/pilot-readiness.json
 *   pnpm exec tsx scripts/pilot-readiness.ts --input ... --baseline ~/private/baseline.json --json
 *   pnpm exec tsx scripts/pilot-readiness.ts --input ... --html ~/private/pilot-readiness.html
 *
 * Options:
 *   --input <file>     Aggregate counts (shape: --template). Keep it outside the repository.
 *   --baseline <file>  JSON output of scripts/pilot-baseline.ts; fills planning coverage.
 *   --json             Print the scorecard as JSON instead of text.
 *   --html <file>      Also write a self-contained HTML report. Must end in .html and lie
 *                      outside the repository.
 *   --template         Print an input file with every count unmeasured (null).
 *
 * Pilot results are private review data, so the command refuses to run in
 * public CI (GITHUB_ACTIONS=true).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DECISION_LABEL, EVIDENCE, EVIDENCE_HINT, EVIDENCE_LABEL, emptyInput, parseInput, scorecard, withBaseline,
  type Area, type Check, type CheckStatus, type Decision, type Scorecard,
} from '@/lib/pilot-readiness';
import { publicCi } from './public-report';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function parseArgs(argv: string[]) {
  const args = { input: null as string | null, baseline: null as string | null, html: null as string | null, json: false, template: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith('--')) throw new Error(`${flag} needs a value`);
      return next;
    };
    if (flag === '--input') args.input = value();
    else if (flag === '--baseline') args.baseline = value();
    else if (flag === '--html') args.html = value();
    else if (flag === '--json') args.json = true;
    else if (flag === '--template') args.template = true;
    else throw new Error(`Unknown option ${flag}`);
  }
  if (!args.template && !args.input) throw new Error('--input is required (or --template to print a blank input)');
  if (args.html !== null && !args.html.endsWith('.html')) throw new Error('--html must name a .html file');
  return args;
}

const inside = (child: string, parent: string) => {
  const rel = path.relative(parent, child);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
};

/**
 * Check the requested path before testing for a missing directory, then
 * check again after resolving symlinks outside the repository.
 */
export function privateOutputPath(file: string, repoRoot = REPO_ROOT): string {
  const resolved = path.resolve(file);
  const message = 'Write the --html report outside the repository to keep pilot results private';
  if (inside(resolved, repoRoot)) throw new Error(message);
  const dir = path.dirname(resolved);
  if (!fs.existsSync(dir)) throw new Error('The --html folder does not exist');
  const real = path.join(fs.realpathSync(dir), path.basename(resolved));
  if (inside(real, fs.realpathSync(repoRoot))) throw new Error(message);
  const existing = fs.lstatSync(real, { throwIfNoEntry: false });
  if (existing?.isSymbolicLink()) throw new Error('The --html path is a symlink; name the real file');
  if (existing && !existing.isFile()) throw new Error('The --html path exists and is not a file');
  return real;
}

/**
 * Write a private file (mode 600). The content goes to a new temporary file
 * created exclusively (wx) in the same folder, then is renamed over the
 * target. Rename replaces the directory entry, so an existing file's wider
 * permissions are never reused and a symlink swapped in after the check is
 * replaced, not followed.
 */
export function writePrivateFile(target: string, content: string) {
  const temp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(temp, content, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, target);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

// ── Text ──────────────────────────────────────────────────────────────────

const STATUS_TEXT: Record<CheckStatus, string> = { pass: '✓ pass', fail: '✕ miss', stop: '■ STOP', insufficient: '… need' };

export function textReport(card: Scorecard): string {
  const lines = [
    `Pilot readiness${card.asOf ? ` · as of ${card.asOf}` : ''} · aggregate counts only`,
    (Object.keys(card.decisions) as Decision[]).map(d => `${DECISION_LABEL[d]} ${card.decisions[d]}`).join(' · '),
  ];
  for (const a of card.areas) {
    lines.push('', `${a.title} · ${DECISION_LABEL[a.decision].toUpperCase()}`, `  Next: ${a.next}`);
    if (a.note) lines.push(`  Note: ${a.note}`);
    for (const c of a.checks)
      lines.push(`  ${STATUS_TEXT[c.status].padEnd(7)} ${c.label.padEnd(56)} ${c.measured.padEnd(14)} target ${c.target}  [${EVIDENCE_LABEL[c.evidence]}${c.role === 'supporting' ? ', supporting' : ''}]`);
    for (const m of a.context) lines.push(`  ·       ${m.label.padEnd(56)} ${m.value === null ? 'not measured' : `${m.value} ${m.unit}`}  [${EVIDENCE_LABEL[m.evidence]}, not gated]`);
  }
  return lines.join('\n');
}

// ── HTML ──────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

const STATUS_ICON: Record<CheckStatus, string> = { pass: '✓', fail: '✕', stop: '■', insufficient: '…' };
const STATUS_WORD: Record<CheckStatus, string> = { pass: 'Pass', fail: 'Missed', stop: 'Safety stop', insufficient: 'Insufficient' };
const DECISION_STATUS: Record<Decision, CheckStatus> = { expand: 'pass', missed: 'fail', pause: 'stop', insufficient: 'insufficient' };
/** Worst first, so a safety stop leads the tally. */
const TALLY: { decision: Decision; word: string }[] = [
  { decision: 'pause', word: 'Stop' }, { decision: 'missed', word: 'Missed' },
  { decision: 'insufficient', word: 'Need data' }, { decision: 'expand', word: 'Met' },
];

/** One-word names for the summary pills; the full label is in the details. */
const SHORT: Record<string, string> = {
  'cost.match': 'Match', 'cost.providers': 'Providers', 'cost.omitted': 'Omitted',
  'deadlines.events': 'Events', 'deadlines.zones': 'Zones', 'deadlines.replay': 'Replay errors', 'deadlines.pilot': 'Pilot errors',
  'planning.coverage': 'Scenarios', 'planning.households': 'Households',
  'availability.live.agree': 'Live agree', 'availability.live.duplicates': 'Live dupes',
  'availability.shadow.agree': 'Shadow agree', 'availability.shadow.duplicates': 'Shadow dupes',
  'providers.submit': 'Submit', 'providers.return': 'Return', 'providers.pay': 'Would pay',
};

/** P's response, shortened for the summary line. The verbatim text is in the details. */
const SHORT_RESPONSE: Record<Area['id'], string> = {
  cost: 'Disable affected rule types; route exceptions to review',
  deadlines: 'Pause affected sends; keep the delivery ledger',
  planning: 'Separate missing supply from confusing interaction',
  availability: 'Keep timestamp-only display or shadow checks',
  providers: 'Keep the tool free; hold sales and integrations',
};

const NOT_MEASURED = 'not measured';
const glyph = (status: CheckStatus) => `<span class="g s-${status}" aria-hidden="true">${STATUS_ICON[status]}</span>`;
const chip = (status: CheckStatus, word: string) => `<span class="chip s-${status}">${glyph(status)}${esc(word)}</span>`;
const short = (c: Check) => SHORT[c.id] ?? c.label;

/** A count against its goal in a few characters: 49/50, 10/10, 0, "1 duplicate", or — when nothing is recorded. */
function compact(c: Check): string {
  if (c.measured === NOT_MEASURED) return '—';
  if (c.target === '0') return c.status === 'stop' ? c.reason.replace(/^Safety stop: /, '').replace(/\.$/, '') : c.status === 'pass' ? '0' : '—';
  if (c.target.includes(' of ')) return c.measured.replace(' of ', '/');
  return `${parseInt(c.measured, 10)}/${c.bar?.max ?? '?'}`;
}

/** Required checks, plus supporting ones that carry evidence (they can block). */
const summaryChecks = (a: Area) => a.checks.filter(c => c.role === 'required' || c.status !== 'insufficient');

function nextLine(a: Area): string {
  if (a.decision === 'expand') return 'Expand: staff → selected → one community';
  if (a.decision === 'insufficient') {
    const need = a.checks.filter(c => c.role === 'required' && c.status === 'insufficient').map(c => short(c).toLowerCase());
    const shadow = a.note && a.id === 'availability' ? ' · shadow met, start opt-in live alerts' : '';
    return `Need ${need.join(', ')}${shadow}`;
  }
  return SHORT_RESPONSE[a.id];
}

function bar(c: Check): string {
  if (!c.bar) return '';
  const { value, max, mark } = c.bar;
  const pct = (n: number) => `${Math.max(0, Math.min(100, (100 * n) / max)).toFixed(1)}%`;
  const label = `${value} of ${max}; target mark at ${Math.round(mark * 10) / 10}`;
  return `<span class="bar" role="img" aria-label="${esc(label)}" title="${esc(label)}"><span class="fill" style="width:${pct(value)}"></span><span class="mark" style="left:${pct(mark)}"></span></span>`;
}

function detailTable(a: Area): string {
  const rows = a.checks.map(c => `
          <tr>
            <td>${chip(c.status, STATUS_WORD[c.status])}</td>
            <th scope="row">${esc(c.label)}${c.role === 'supporting' ? ' <i>(supporting)</i>' : ''}<small>${esc(c.reason)}</small></th>
            <td><span class="ev" title="${esc(EVIDENCE_HINT[c.evidence])}">${EVIDENCE_LABEL[c.evidence]}</span></td>
            <td class="num">${c.measured === NOT_MEASURED ? '<span aria-label="not measured">—</span>' : esc(c.measured)}<small>goal ${esc(c.target)}</small>${bar(c)}</td>
          </tr>`).join('');
  return `<table>
          <thead><tr><th scope="col">Status</th><th scope="col">Check</th><th scope="col">Evidence</th><th scope="col">Measured</th></tr></thead>
          <tbody>${rows}
          </tbody>
        </table>`;
}

function areaHtml(a: Area): string {
  const checks = summaryChecks(a);
  const empty = checks.every(c => c.measured === NOT_MEASURED);
  const pills = checks.map(c =>
    `<li class="pill s-${c.status}" title="Goal ${esc(c.target)}">${glyph(c.status)}${esc(short(c))} <b>${esc(compact(c))}</b><span class="sr">: ${STATUS_WORD[c.status]}</span></li>`).join('');
  const context = a.context.map(m =>
    `<li>${esc(m.label)}: <b>${m.value === null ? '—' : `${m.value} ${esc(m.unit)}`}</b> <span class="ev">${EVIDENCE_LABEL[m.evidence]}</span></li>`).join('');
  return `
  <article class="area d-${a.decision}" aria-labelledby="${a.id}-h">
    <div class="top"><h2 id="${a.id}-h">${esc(a.title)}</h2>${chip(DECISION_STATUS[a.decision], DECISION_LABEL[a.decision])}</div>
    ${empty ? '<p class="empty">No counts entered yet</p>' : `<ul class="pills" aria-label="Checks">${pills}</ul>`}
    <details>
      <summary><span class="next">→ ${esc(nextLine(a))}</span><span class="more">Details</span></summary>
      <div class="body">
        <p><b>${a.decision === 'insufficient' ? 'Collect' : a.decision === 'expand' ? 'Next' : 'P’s response'}:</b> ${esc(a.next.replace(/^Collect: /, ''))}</p>
        ${a.note ? `<p class="muted">${esc(a.note)}</p>` : ''}
        ${detailTable(a)}
        ${context ? `<ul class="context" aria-label="Tracked separately, not gated">${context}</ul>` : ''}
      </div>
    </details>
  </article>`;
}

export function htmlReport(card: Scorecard): string {
  const tally = TALLY.map(({ decision, word }) =>
    `<li class="s-${DECISION_STATUS[decision]}${card.decisions[decision] ? '' : ' zero'}">${glyph(DECISION_STATUS[decision])}<b>${card.decisions[decision]}</b> ${word}<span class="sr"> (${DECISION_LABEL[decision]})</span></li>`).join('');
  const stopped = card.areas.filter(a => a.decision === 'pause');
  const legend = EVIDENCE.map(e => `<li><span class="ev">${EVIDENCE_LABEL[e]}</span> ${esc(EVIDENCE_HINT[e])}</li>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="robots" content="noindex, nofollow">
<title>Pilot readiness</title>
<style>
:root{color-scheme:light;--bg:#fefcf3;--card:#fffef9;--line:#f4eac0;--text:#2d1f21;--muted:#6b5a5c;--brand:#1b4332;--ev:#f9f2d5;
  --track:#f4eac0;--fill:#2d6a4f;--pass:#3e9b6b;--need:#e9c46a;--miss:#e76f51;--stop:#c0262d;--stop-bg:#fde8e6}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){color-scheme:dark;--bg:#071810;--card:#0d261a;--line:#1f3d2d;--text:#fefcf3;
  --muted:#b8aeaf;--brand:#95d5b2;--ev:#143526;--track:#1f3d2d;--fill:#63b889;--stop-bg:#3a1514}}
:root[data-theme="dark"]{color-scheme:dark;--bg:#071810;--card:#0d261a;--line:#1f3d2d;--text:#fefcf3;--muted:#b8aeaf;--brand:#95d5b2;--ev:#143526;
  --track:#1f3d2d;--fill:#63b889;--stop-bg:#3a1514}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.4 "Nunito Sans Variable",system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:16px 16px 32px}
h1,h2{font-family:"Bricolage Grotesque Variable",system-ui,sans-serif;color:var(--brand);margin:0}
h1{font-size:1.35rem}h2{font-size:1.02rem}
.sub,.muted{color:var(--muted)}.sub{margin:0;font-size:.85rem}
.hd{display:flex;flex-wrap:wrap;align-items:end;justify-content:space-between;gap:8px 16px;margin-bottom:10px}
.tally{display:flex;flex-wrap:wrap;gap:4px;list-style:none;margin:0;padding:0;font-size:.76rem}
.tally .g{width:16px;height:16px}
.tally li{display:flex;align-items:center;gap:3px;white-space:nowrap;padding:2px 6px 2px 2px;border:1px solid var(--line);border-radius:999px;background:var(--card)}
.tally li.zero{opacity:.55}.tally b{font-size:.95rem}
.alert{display:flex;gap:8px;align-items:center;margin:0 0 8px;padding:7px 10px;border-radius:12px;background:var(--stop-bg);border:2px solid var(--stop);font-weight:700;font-size:.9rem}
.area{background:var(--card);border:1px solid var(--line);border-left:5px solid var(--line);border-radius:14px;padding:10px 12px 6px;margin:0 0 8px}
.d-expand{border-left-color:var(--pass)}.d-insufficient{border-left-color:var(--need)}.d-missed{border-left-color:var(--miss)}
.d-pause{border:2px solid var(--stop);border-left-width:5px;background:var(--stop-bg)}
.top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.chip{display:inline-flex;align-items:center;gap:5px;font-size:.82rem;font-weight:700;white-space:nowrap}
.g{display:inline-grid;place-items:center;flex:none;width:18px;height:18px;border-radius:50%;font-size:.68rem;font-weight:700;color:#fff;line-height:1}
.g.s-pass{background:var(--pass)}.g.s-insufficient{background:var(--need);color:#2d1f21}.g.s-fail{background:var(--miss);color:#2d1f21}
.g.s-stop{background:var(--stop);border-radius:4px}
.pills{display:flex;flex-wrap:wrap;gap:4px 6px;list-style:none;margin:7px 0 0;padding:0}
.pill{display:inline-flex;align-items:center;gap:4px;font-size:.8rem;padding:2px 8px 2px 3px;border-radius:999px;background:var(--ev);white-space:nowrap}
.pill b{font-variant-numeric:tabular-nums}
.pill.s-stop{background:var(--stop);color:#fff;white-space:normal}.pill.s-stop .g{background:#fff;color:var(--stop)}
.empty{margin:6px 0 0;font-size:.85rem;color:var(--muted)}
details{margin-top:4px}
summary{display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:4px 0;cursor:pointer;list-style:none;font-size:.86rem}
summary::-webkit-details-marker{display:none}
summary:focus-visible{outline:2px solid var(--fill);outline-offset:2px;border-radius:6px}
.next{font-weight:600}
.more{flex:none;color:var(--muted);font-size:.8rem;text-decoration:underline;text-underline-offset:3px}
.more::after{content:" ▸"}details[open] .more::after{content:" ▾"}
.body{padding:4px 0 8px;font-size:.88rem}.body p{margin:4px 0}
table{width:100%;border-collapse:collapse;margin-top:6px}
th,td{text-align:left;padding:6px 4px;border-top:1px solid var(--line);vertical-align:top}
thead th{border-top:0;font-size:.72rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
tbody th{font-weight:600}
small{display:block;font-size:.78rem;color:var(--muted);font-weight:400}
.num{font-variant-numeric:tabular-nums;white-space:nowrap}
.ev{display:inline-block;font-size:.72rem;padding:0 7px;border-radius:999px;background:var(--ev);border:1px solid var(--line);white-space:nowrap}
.bar{position:relative;display:block;width:100px;height:6px;margin-top:5px;border-radius:3px;background:var(--track)}
.fill{position:absolute;inset:0 auto 0 0;border-radius:3px;background:var(--fill)}
.mark{position:absolute;top:-3px;width:2px;height:12px;margin-left:-1px;background:var(--text)}
.context{list-style:none;padding:0;margin:6px 0 0;display:flex;flex-wrap:wrap;gap:4px 14px}
.guide{margin-top:12px;font-size:.86rem}
.guide summary{font-weight:600;color:var(--brand)}
.guide ul{list-style:none;padding:0;margin:6px 0}.guide li{margin:3px 0}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (max-width:560px){
  thead{display:none}
  table,tbody,tr,th,td{display:block}
  tr{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;padding:6px 0;border-top:1px solid var(--line)}
  th,td{border:0;padding:0}
  tr>td:first-child{grid-row:span 2}
  tr>td:nth-child(3){display:none}
}
@media (forced-colors:active){.g,.pill,.alert,.area{border:1px solid CanvasText}.fill{background:CanvasText}.mark{background:Highlight}}
@media print{
  :root{--bg:#fff;--card:#fff}
  .area{break-inside:avoid}
  .more{display:none}
  details>.body{display:block}
  details::details-content{display:contents;content-visibility:visible}
}
</style>
</head>
<body>
<main>
  <header class="hd">
    <div><h1>Pilot readiness</h1><p class="sub">${card.asOf ? `${esc(card.asOf)} · ` : ''}Package P · private aggregate counts</p></div>
    <ul class="tally" aria-label="Decisions across five areas">${tally}</ul>
  </header>
  ${stopped.length ? `<p class="alert">${glyph('stop')}<span>Safety stop: ${esc(stopped.map(a => a.title).join(', '))} · pause now</span></p>` : ''}
  ${card.areas.map(areaHtml).join('')}
  <details class="guide">
    <summary>How to read this <span class="more">Guide</span></summary>
    <ul>${legend}</ul>
    <p>✓ pass · … too small a sample or not measured · ✕ target missed · ■ a count P requires to be zero is above zero, at any sample size.</p>
    <p>Only Live rows are pilot outcomes. Shadow rows can block a decision but never satisfy one. Thresholds are P’s proposed pilot targets; a larger sample must reach the same rate. Expand only after the release checklist in docs/pilot-readiness.md.</p>
  </details>
</main>
</body>
</html>
`;
}

// ── Command ───────────────────────────────────────────────────────────────

const readJson = (file: string) => JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')) as unknown;

export function run(argv: string[], write: (text: string) => void) {
  const args = parseArgs(argv);
  if (args.template) {
    write(JSON.stringify(emptyInput(), null, 2));
    return;
  }
  let input = parseInput(readJson(args.input!));
  if (args.baseline) input = withBaseline(input, readJson(args.baseline));
  const card = scorecard(input);
  const htmlPath = args.html ? privateOutputPath(args.html) : null;
  write(args.json ? JSON.stringify(card, null, 2) : textReport(card));
  if (htmlPath) {
    writePrivateFile(htmlPath, htmlReport(card));
    if (!args.json) write(`\nHTML report: ${htmlPath}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (publicCi()) {
    console.log('Pilot readiness runs only locally: pilot results are private review data.');
    process.exit(1);
  }
  try {
    run(process.argv.slice(2), text => console.log(text));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
