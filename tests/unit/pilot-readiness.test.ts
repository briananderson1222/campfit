import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  emptyInput, parseInput, rateCheck, scorecard, withBaseline, zeroCheck, type Area, type AreaId, type ReadinessInput,
} from '@/lib/pilot-readiness';
import { htmlReport, parseArgs, privateOutputPath, REPO_ROOT, run, textReport, writePrivateFile } from '@/scripts/pilot-readiness';

// Every number here is synthetic. None is pilot data.
type DeepPartial<T> = { [K in keyof T]?: T[K] extends object | null ? DeepPartial<NonNullable<T[K]>> : T[K] };
const input = (over: DeepPartial<ReadinessInput> = {}) => parseInput(over);
const areaOf = (over: DeepPartial<ReadinessInput>, id: AreaId): Area => scorecard(input(over)).areas.find(a => a.id === id)!;
const statuses = (a: Area) => Object.fromEntries(a.checks.map(c => [c.id, c.status]));

const SENDS_OK = { sends: 400, duplicate: 0, wrongAudience: 0, wrongTime: 0 };
const LIVE_OK = { reopenings: 20, agreed: 19, alerts: 60, duplicateAlerts: 0 };

describe('input', () => {
  it('treats the template as all unmeasured: every area insufficient, nothing invented', () => {
    const card = scorecard(parseInput(emptyInput()));
    expect(card.decisions).toEqual({ expand: 0, missed: 0, pause: 0, insufficient: 5 });
    for (const a of card.areas) for (const c of a.checks) expect(['insufficient']).toContain(c.status);
    expect(parseInput({})).toEqual(emptyInput());
  });

  it('accepts only known whole-number fields, so free text cannot ride into a report', () => {
    expect(() => parseInput({ cost: { quotesChecked: 50, camp: 'Example' } })).toThrow(/Unknown field cost.camp/);
    expect(() => parseInput({ notes: 'x' })).toThrow(/Unknown field notes/);
    expect(() => parseInput({ cost: { quotesChecked: -1 } })).toThrow(/whole number/);
    expect(() => parseInput({ cost: { quotesChecked: 49.5 } })).toThrow(/whole number/);
    expect(() => parseInput({ cost: { quotesChecked: '50' } })).toThrow(/whole number/);
    expect(() => parseInput({ cost: 3 })).toThrow(/must be an object/);
    expect(() => parseInput([])).toThrow(/JSON object/);
    expect(() => parseInput({ asOf: '2027-02-30' })).toThrow(/asOf/);
    expect(parseInput({ asOf: '2027-08-15' }).asOf).toBe('2027-08-15');
    expect(parseInput({ availability: { live: { medianMinutesToDetect: 12.5 } } }).availability.live.medianMinutesToDetect).toBe(12.5);
  });

  it('rejects impossible combinations instead of scoring them', () => {
    expect(() => input({ cost: { quotesChecked: 50, quotesMatched: 51 } })).toThrow(/quotesMatched cannot exceed/);
    expect(() => input({ deadlines: { pilot: { sends: 2, duplicate: 3 } } })).toThrow(/pilot.duplicate/);
    expect(() => input({ providers: { invited: 10, submittedOrConfirmed: 4, returned: 5 } })).toThrow(/returned cannot exceed/);
    expect(() => input({ availability: { live: { alerts: 1, duplicateAlerts: 2 } } })).toThrow(/duplicateAlerts/);
    expect(() => input({ planning: { scenarios: 19 } })).toThrow(/must be 20/);
  });
});

describe('check rules', () => {
  const base = { id: 'x', label: 'x', evidence: 'sample' as const, unit: 'items', target: 48, of: 50, final: true };

  it('passes exactly at P’s numbers and misses one below', () => {
    expect(rateCheck({ ...base, hits: 48, sample: 50 }).status).toBe('pass');
    expect(rateCheck({ ...base, hits: 47, sample: 50 }).status).toBe('fail');
  });

  it('scales the rate above the planned sample with integer math', () => {
    expect(rateCheck({ ...base, hits: 96, sample: 100 }).status).toBe('pass');
    expect(rateCheck({ ...base, hits: 95, sample: 100 }).status).toBe('fail');
  });

  it('calls a short sample insufficient, unless final misses already rule out the target', () => {
    expect(rateCheck({ ...base, hits: 49, sample: 49 }).status).toBe('insufficient');
    expect(rateCheck({ ...base, hits: 7, sample: 10 }).status).toBe('fail');
    expect(rateCheck({ ...base, hits: 8, sample: 10 }).status).toBe('insufficient');
    // Outcomes still accruing (final: false) never fail early.
    expect(rateCheck({ ...base, final: false, hits: 0, sample: 10 }).status).toBe('insufficient');
    expect(rateCheck({ ...base, hits: null, sample: 50 }).status).toBe('insufficient');
    expect(rateCheck({ ...base, hits: 0, sample: 0 }).status).toBe('insufficient');
  });

  it('stops on any zero-tolerance count, and never passes zero errors out of nothing', () => {
    const z = { id: 'z', label: 'z', evidence: 'live' as const, unit: 'sends' };
    expect(zeroCheck({ ...z, counts: { duplicate: 1 }, of: 1 }).status).toBe('stop');
    expect(zeroCheck({ ...z, counts: { duplicate: 1 }, of: null }).status).toBe('stop');
    expect(zeroCheck({ ...z, counts: { duplicate: 0 }, of: 0 }).status).toBe('insufficient');
    expect(zeroCheck({ ...z, counts: { duplicate: 0 }, of: null }).status).toBe('insufficient');
    expect(zeroCheck({ ...z, counts: { duplicate: 0, other: null }, of: 10 }).status).toBe('insufficient');
    expect(zeroCheck({ ...z, counts: { duplicate: 0 }, of: 10 }).status).toBe('pass');
  });
});

describe('#1 cost: 48 of 50 complete quotes across 10 providers, no omitted mandatory charge', () => {
  const ok = { quotesChecked: 50, providers: 10, quotesMatched: 48, mandatoryChargeOmitted: 0 };

  it('expands at the boundary and misses one below', () => {
    expect(areaOf({ cost: ok }, 'cost').decision).toBe('expand');
    const missed = areaOf({ cost: { ...ok, quotesMatched: 47 } }, 'cost');
    expect(missed.decision).toBe('missed');
    expect(missed.next).toBe('Disable affected rule types, show known amounts and route exceptions to review.');
  });

  it('needs 10 providers and 50 quotes before it can pass', () => {
    expect(areaOf({ cost: { ...ok, providers: 9 } }, 'cost').decision).toBe('insufficient');
    expect(areaOf({ cost: { ...ok, quotesChecked: 49, quotesMatched: 49 } }, 'cost').decision).toBe('insufficient');
  });

  it('stops on a single omitted mandatory charge, even in a tiny sample', () => {
    const a = areaOf({ cost: { quotesChecked: 3, quotesMatched: 3, mandatoryChargeOmitted: 1 } }, 'cost');
    expect(a.decision).toBe('pause');
    expect(statuses(a)['cost.omitted']).toBe('stop');
  });

  it('reports incomplete quotes separately without gating', () => {
    const a = areaOf({ cost: { ...ok, incompleteQuotes: 40 } }, 'cost');
    expect(a.decision).toBe('expand');
    expect(a.context[0]).toMatchObject({ id: 'cost.incomplete', value: 40 });
  });
});

describe('#2 deadlines: 30 events in two time zones, zero bad sends in replay and pilot', () => {
  const ok = { eventsChecked: 30, timeZones: 2, replay: SENDS_OK, pilot: SENDS_OK };

  it('expands only with both replay and live pilot sends', () => {
    expect(areaOf({ deadlines: ok }, 'deadlines').decision).toBe('expand');
    const noPilot = areaOf({ deadlines: { ...ok, pilot: { ...SENDS_OK, sends: 0 } } }, 'deadlines');
    expect(noPilot.decision).toBe('insufficient');
    expect(noPilot.next).toMatch(/^Collect: Pilot: /);
  });

  it('stops on one duplicate, wrong-audience or wrong-time send in either run', () => {
    for (const kind of ['duplicate', 'wrongAudience', 'wrongTime'] as const) {
      expect(areaOf({ deadlines: { ...ok, replay: { ...SENDS_OK, [kind]: 1 } } }, 'deadlines').decision).toBe('pause');
      expect(areaOf({ deadlines: { ...ok, pilot: { ...SENDS_OK, [kind]: 1 } } }, 'deadlines').decision).toBe('pause');
    }
  });

  it('is insufficient with 29 events, one time zone or an unrecorded error count', () => {
    expect(areaOf({ deadlines: { ...ok, eventsChecked: 29 } }, 'deadlines').decision).toBe('insufficient');
    expect(areaOf({ deadlines: { ...ok, timeZones: 1 } }, 'deadlines').decision).toBe('insufficient');
    expect(areaOf({ deadlines: { ...ok, pilot: { ...SENDS_OK, wrongTime: null } } }, 'deadlines').decision).toBe('insufficient');
  });
});

describe('#3 planning: 14 of A’s 20 scenarios, 8 of 10 households find the gap', () => {
  const ok = { scenarios: 20, scenariosMet: 14, households: 10, householdsFoundGap: 8 };

  it('expands at both boundaries', () => {
    expect(areaOf({ planning: ok }, 'planning').decision).toBe('expand');
  });

  it('names missing supply apart from a confusing interaction', () => {
    const supply = areaOf({ planning: { ...ok, scenariosMet: 13 } }, 'planning');
    expect(supply.decision).toBe('missed');
    expect(supply.note).toMatch(/^Missing supply/);
    const interaction = areaOf({ planning: { ...ok, householdsFoundGap: 7 } }, 'planning');
    expect(interaction.note).toMatch(/^Confusing interaction/);
    expect(areaOf({ planning: { ...ok, scenariosMet: 13, householdsFoundGap: 7 } }, 'planning').note).toMatch(/^Both/);
  });

  it('fails early once three observed households missed the gap', () => {
    expect(areaOf({ planning: { ...ok, households: 4, householdsFoundGap: 1 } }, 'planning').decision).toBe('missed');
    expect(areaOf({ planning: { ...ok, households: 4, householdsFoundGap: 2 } }, 'planning').decision).toBe('insufficient');
  });

  it('takes coverage from package A’s JSON report', () => {
    const baseline = { scenarios: { total: 20, met: { scheduleFit: 12, completeQuote: 14 } } };
    const merged = withBaseline(input({ planning: { households: 10, householdsFoundGap: 8 } }), baseline);
    expect(merged.planning).toMatchObject({ scenarios: 20, scenariosMet: 14 });
    expect(() => withBaseline(input({ planning: { scenariosMet: 15 } }), baseline)).toThrow(/disagrees/);
    expect(() => withBaseline(input(), { scenarios: { total: 20 } })).toThrow(/pilot-baseline/);
    expect(() => withBaseline(input(), { scenarios: { total: 19, met: { completeQuote: 19 } } })).toThrow(/20 fixed scenarios/);
    expect(() => withBaseline(input(), { scenarios: { total: 40, met: { completeQuote: 28 } } })).toThrow(/20 fixed scenarios/);
    expect(() => withBaseline(input(), { scenarios: { total: 20, met: { completeQuote: -1 } } })).toThrow(/between 0 and 20/);
    expect(() => withBaseline(input(), { scenarios: { total: 20, met: { completeQuote: 21 } } })).toThrow(/between 0 and 20/);
    expect(() => withBaseline(input(), { scenarios: { total: 20, met: { completeQuote: 14.5 } } })).toThrow(/pilot-baseline/);
  });

  it('never lets a cohort other than A’s 20 scenarios pass, however the input is built', () => {
    expect(() => input({ planning: { scenarios: 10, scenariosMet: 10 } })).toThrow(/must be 20/);
    const forged = { ...emptyInput(), planning: { scenarios: 10, scenariosMet: 10, households: 10, householdsFoundGap: 10 } };
    expect(() => scorecard(forged)).toThrow(/must be 20/);
    expect(() => scorecard({ ...emptyInput(), cost: { ...emptyInput().cost, quotesChecked: -5 } })).toThrow(/whole number/);
    // Met without the cohort size is not evidence.
    expect(areaOf({ planning: { scenariosMet: 20, households: 10, householdsFoundGap: 10 } }, 'planning').decision).toBe('insufficient');
  });
});

describe('#4 availability: 19 of 20 live reopenings agree, no duplicate alerts', () => {
  it('expands on live evidence at the boundary and misses one below', () => {
    expect(areaOf({ availability: { live: LIVE_OK } }, 'availability').decision).toBe('expand');
    expect(areaOf({ availability: { live: { ...LIVE_OK, agreed: 18 } } }, 'availability').decision).toBe('missed');
  });

  it('never expands on shadow evidence alone', () => {
    const a = areaOf({ availability: { shadow: LIVE_OK } }, 'availability');
    expect(a.decision).toBe('insufficient');
    expect(a.note).toMatch(/Shadow is not a live outcome/);
    expect(a.checks.filter(c => c.evidence === 'shadow').every(c => c.role === 'supporting' && c.status === 'pass')).toBe(true);
  });

  it('lets shadow failures block a live pass', () => {
    expect(areaOf({ availability: { live: LIVE_OK, shadow: { ...LIVE_OK, agreed: 17 } } }, 'availability').decision).toBe('missed');
    expect(areaOf({ availability: { live: LIVE_OK, shadow: { ...LIVE_OK, duplicateAlerts: 1 } } }, 'availability').decision).toBe('pause');
  });

  it('stops on one duplicate live alert and needs alerts sent to prove none', () => {
    expect(areaOf({ availability: { live: { ...LIVE_OK, duplicateAlerts: 1 } } }, 'availability').decision).toBe('pause');
    expect(areaOf({ availability: { live: { ...LIVE_OK, alerts: 0 } } }, 'availability').decision).toBe('insufficient');
  });

  it('tracks time to detection separately', () => {
    const a = areaOf({ availability: { live: { ...LIVE_OK, medianMinutesToDetect: 95 } } }, 'availability');
    expect(a.decision).toBe('expand');
    expect(a.context.find(m => m.id === 'availability.live.detect')?.value).toBe(95);
  });
});

describe('#5 providers: of 10 invited, 5 submit, 3 return, 2 would pay', () => {
  const ok = { invited: 10, submittedOrConfirmed: 5, returned: 3, willingToPay: 2 };

  it('expands at the boundary and misses each step one below', () => {
    expect(areaOf({ providers: ok }, 'providers').decision).toBe('expand');
    for (const short of [{ submittedOrConfirmed: 4 }, { returned: 2 }, { willingToPay: 1 }])
      expect(areaOf({ providers: { ...ok, ...short } }, 'providers').decision).toBe('missed');
  });

  it('waits for 10 invitations, since directors can still act', () => {
    expect(areaOf({ providers: { invited: 6, submittedOrConfirmed: 0, returned: 0, willingToPay: 0 } }, 'providers').decision).toBe('insufficient');
    expect(areaOf({ providers: { invited: 6, submittedOrConfirmed: 6, returned: 6, willingToPay: 6 } }, 'providers').decision).toBe('insufficient');
  });

  it('keeps P’s rates for a larger invitation list', () => {
    expect(areaOf({ providers: { invited: 12, submittedOrConfirmed: 6, returned: 4, willingToPay: 3 } }, 'providers').decision).toBe('expand');
    expect(areaOf({ providers: { invited: 12, submittedOrConfirmed: 5, returned: 4, willingToPay: 3 } }, 'providers').decision).toBe('missed');
  });

  it('labels willingness to pay as a sample, submissions as live', () => {
    const a = areaOf({ providers: ok }, 'providers');
    expect(a.checks.map(c => c.evidence)).toEqual(['live', 'live', 'sample']);
  });
});

describe('command', () => {
  const tmp: string[] = [];
  const tmpDir = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pilot-readiness-'));
    tmp.push(dir);
    return dir;
  };
  afterEach(() => { for (const dir of tmp.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

  it('parses flags strictly', () => {
    expect(() => parseArgs([])).toThrow(/--input is required/);
    expect(() => parseArgs(['--input'])).toThrow(/needs a value/);
    expect(() => parseArgs(['--input', 'a.json', '--html', 'report.txt'])).toThrow(/\.html/);
    expect(() => parseArgs(['--input', 'a.json', '--verbose'])).toThrow(/Unknown option/);
    expect(parseArgs(['--template']).template).toBe(true);
  });

  it('refuses to write the HTML report inside the repository', () => {
    const repo = tmpDir();
    const nested = path.join(repo, 'reports', 'x.html');
    expect(() => privateOutputPath(nested, repo)).toThrow(/outside the repository/);
    fs.mkdirSync(path.dirname(nested));
    expect(() => privateOutputPath(nested, repo)).toThrow(/outside the repository/);
    expect(() => privateOutputPath(path.join(repo, '..drafts.html'), repo)).toThrow(/outside the repository/);
    const alias = path.join(tmpDir(), 'alias');
    fs.symlinkSync(repo, alias, 'dir');
    expect(() => privateOutputPath(path.join(alias, 'x.html'), repo)).toThrow(/outside the repository/);
    expect(() => privateOutputPath(path.join(REPO_ROOT, 'x.html'))).toThrow(/outside the repository/);
    expect(() => privateOutputPath(path.join(tmpDir(), 'missing', 'x.html'))).toThrow(/does not exist/);
    expect(privateOutputPath(path.join(tmpDir(), 'x.html'))).toMatch(/x\.html$/);
  });

  it('refuses a symlinked destination and never writes through one', () => {
    const dir = tmpDir();
    const elsewhere = path.join(dir, 'elsewhere.html');
    fs.writeFileSync(elsewhere, 'keep');
    fs.symlinkSync(elsewhere, path.join(dir, 'link.html'));
    expect(() => privateOutputPath(path.join(dir, 'link.html'))).toThrow(/symlink/);
    fs.mkdirSync(path.join(dir, 'folder.html'));
    expect(() => privateOutputPath(path.join(dir, 'folder.html'))).toThrow(/not a file/);
    // A symlink swapped in after the check is replaced, not followed.
    writePrivateFile(path.join(dir, 'link.html'), 'report');
    expect(fs.readFileSync(elsewhere, 'utf8')).toBe('keep');
    expect(fs.lstatSync(path.join(dir, 'link.html')).isSymbolicLink()).toBe(false);
  });

  it('replaces a world-readable report with a private one and leaves no temp file', () => {
    const dir = tmpDir();
    const target = path.join(dir, 'report.html');
    fs.writeFileSync(target, 'old', { mode: 0o644 });
    fs.chmodSync(target, 0o644);
    writePrivateFile(privateOutputPath(target), 'new');
    expect(fs.readFileSync(target, 'utf8')).toBe('new');
    expect(fs.statSync(target).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(dir)).toEqual(['report.html']);
  });

  it('prints a template that round-trips to all-insufficient', () => {
    let out = '';
    run(['--template'], text => { out += text; });
    expect(parseInput(JSON.parse(out))).toEqual(emptyInput());
  });

  it('writes JSON and a self-contained private HTML report', () => {
    const dir = tmpDir();
    const file = path.join(dir, 'input.json');
    fs.writeFileSync(file, JSON.stringify({ asOf: '2027-08-15', cost: { quotesChecked: 50, providers: 10, quotesMatched: 48, mandatoryChargeOmitted: 1 } }));
    const html = path.join(dir, 'report.html');
    let out = '';
    run(['--input', file, '--json', '--html', html], text => { out += text; });
    const card = JSON.parse(out);
    expect(card.areas[0]).toMatchObject({ id: 'cost', decision: 'pause' });
    const page = fs.readFileSync(html, 'utf8');
    expect(page).toContain("default-src 'none'");
    expect(page).not.toMatch(/https?:\/\//);
    expect(page).not.toMatch(/<script|<link|<img/);
    expect(page).toContain('Safety stop');
    expect(page).toContain('Insufficient evidence');
    expect(fs.statSync(html).mode & 0o777).toBe(0o600);
  });

  // What a reader sees without opening any disclosure.
  const summaryOnly = (page: string) => page
    .replace(/<style>[\s\S]*?<\/style>/, '')
    .replace(/<details class="guide">[\s\S]*?<\/details>/, '')
    .replace(/<div class="body">[\s\S]*?<\/details>/g, '</details>');

  it('summarises five areas compactly and keeps detail in native disclosures', () => {
    const page = htmlReport(scorecard(input()));
    expect(page.match(/<article class="area/g)).toHaveLength(5);
    expect(page.match(/<details>/g)).toHaveLength(5);
    expect(page).toContain('<details class="guide">');
    const visible = summaryOnly(page);
    expect(visible).not.toMatch(/not measured/i);
    expect(visible.match(/No counts entered yet/g)).toHaveLength(5);
    // One status chip per area plus the tally's screen-reader label.
    expect(visible.match(/Insufficient evidence/g)!.length).toBeLessThanOrEqual(6);
    // Details carry the full labels, P's targets and the glossary.
    expect(page).toContain('Complete quotes match published terms');
    expect(page).toContain('goal ≥ 48 of 50');
    expect(page).toContain('Pilot outcome with real participants');
  });

  it('never hides a safety stop inside a disclosure', () => {
    const card = scorecard(input({ cost: { quotesChecked: 4, quotesMatched: 4, mandatoryChargeOmitted: 1 }, deadlines: { pilot: { sends: 9, wrongTime: 2 } } }));
    const visible = summaryOnly(htmlReport(card));
    expect(visible).toContain('Safety stop: #1 Cost, #2 Deadlines · pause now');
    expect(visible).toContain('Omitted <b>1 omitted</b>');
    expect(visible).toContain('Pilot errors <b>2 wrong time</b>');
    expect(visible).toContain('Disable affected rule types');
    expect(visible).toContain('Pause affected sends');
    expect(visible).toMatch(/class="area d-pause"/);
  });

  it('prints every disclosure open', () => {
    const page = htmlReport(scorecard(input()));
    expect(page).toMatch(/@media print\{[\s\S]*details>\.body\{display:block\}[\s\S]*details::details-content/);
  });

  it('shows status in words, not colour alone, in text and HTML', () => {
    const card = scorecard(input({ cost: { quotesChecked: 50, providers: 10, quotesMatched: 47, mandatoryChargeOmitted: 0 } }));
    expect(textReport(card)).toMatch(/#1 Cost · TARGET MISSED/);
    expect(textReport(card)).toMatch(/✕ miss/);
    expect(htmlReport(card)).toMatch(/aria-label="47 of 50; target mark at 48"/);
    expect(htmlReport(card)).toMatch(/Match <b>47\/50<\/b><span class="sr">: Missed<\/span>/);
  });
});
