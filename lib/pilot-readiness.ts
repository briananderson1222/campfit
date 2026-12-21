/**
 * Pilot readiness scorecard for roadmap package P (docs/campfit-planning-roadmap.md,
 * "Release verification and expansion decision"). Pure: no I/O, no database.
 *
 * Input is aggregate counts only, typed in by the reviewer from the private
 * review workflow. A missing (null) count is "not measured", which is
 * different from a measured 0. The scorecard never estimates or fills a gap.
 *
 * Each check has one status:
 *   pass          the target is met at P's sample size
 *   fail          the target is missed at P's sample size, or (for checks whose
 *                 samples are each final) can no longer be met within it
 *   stop          a count P requires to be zero is above zero: a safety stop,
 *                 whatever the sample size
 *   insufficient  the sample is missing or smaller than P asks for
 *
 * Each area's decision is the worst of its required checks: pause (any stop),
 * missed (any fail), insufficient, expand. Supporting checks (shadow runs) can
 * pause or miss an area but never satisfy it. Context numbers are reported and
 * never gated.
 */

/** Where a number comes from. Only `live` is a pilot outcome. */
export const EVIDENCE = ['replay', 'shadow', 'coverage', 'sample', 'live'] as const;
export type Evidence = (typeof EVIDENCE)[number];
export const EVIDENCE_LABEL: Record<Evidence, string> = {
  replay: 'Replay',
  shadow: 'Shadow',
  coverage: 'Coverage',
  sample: 'Sample',
  live: 'Live',
};
export const EVIDENCE_HINT: Record<Evidence, string> = {
  replay: 'Synthetic replay of recorded events; nothing sent',
  shadow: 'Shadow run; alerts projected, not sent',
  coverage: 'Fixed scenarios from package A',
  sample: 'Staff check or observed participants',
  live: 'Pilot outcome with real participants',
};

export type CheckStatus = 'pass' | 'fail' | 'stop' | 'insufficient';
export type Role = 'required' | 'supporting';
export type Decision = 'expand' | 'missed' | 'pause' | 'insufficient';
export const DECISION_LABEL: Record<Decision, string> = {
  expand: 'Targets met',
  missed: 'Target missed',
  pause: 'Safety stop',
  insufficient: 'Insufficient evidence',
};

export type Check = {
  id: string;
  label: string;
  evidence: Evidence;
  role: Role;
  status: CheckStatus;
  /** P's target in words, e.g. "≥ 48 of 50". */
  target: string;
  /** What was measured, e.g. "49 of 50" or "not measured". */
  measured: string;
  /** One line on why the status is what it is. */
  reason: string;
  /** For the visual: progress toward the sample, with the pass mark. */
  bar: { value: number; max: number; mark: number } | null;
};

export type ContextMetric = { id: string; label: string; evidence: Evidence; value: number | null; unit: string };

export type Area = {
  id: AreaId;
  title: string;
  decision: Decision;
  /** P's "response if the target is missed", or the next step. */
  next: string;
  note: string | null;
  checks: Check[];
  context: ContextMetric[];
};

export type Scorecard = {
  asOf: string | null;
  decisions: Record<Decision, number>;
  areas: Area[];
};

// ── Input ──────────────────────────────────────────────────────────────────

type Count = number | null;
type SendErrors = { sends: Count; duplicate: Count; wrongAudience: Count; wrongTime: Count };
type AlertRun = { reopenings: Count; agreed: Count; alerts: Count; duplicateAlerts: Count; medianMinutesToDetect: Count };

export type ReadinessInput = {
  asOf: string | null;
  cost: { quotesChecked: Count; providers: Count; quotesMatched: Count; mandatoryChargeOmitted: Count; incompleteQuotes: Count };
  deadlines: { eventsChecked: Count; timeZones: Count; replay: SendErrors; pilot: SendErrors };
  planning: { scenarios: Count; scenariosMet: Count; households: Count; householdsFoundGap: Count };
  availability: { shadow: AlertRun; live: AlertRun };
  providers: { invited: Count; submittedOrConfirmed: Count; returned: Count; willingToPay: Count };
};

const sendErrors = (): SendErrors => ({ sends: null, duplicate: null, wrongAudience: null, wrongTime: null });
const alertRun = (): AlertRun => ({ reopenings: null, agreed: null, alerts: null, duplicateAlerts: null, medianMinutesToDetect: null });

/** Every field, unmeasured. `--template` prints this. */
export function emptyInput(): ReadinessInput {
  return {
    asOf: null,
    cost: { quotesChecked: null, providers: null, quotesMatched: null, mandatoryChargeOmitted: null, incompleteQuotes: null },
    deadlines: { eventsChecked: null, timeZones: null, replay: sendErrors(), pilot: sendErrors() },
    planning: { scenarios: null, scenariosMet: null, households: null, householdsFoundGap: null },
    availability: { shadow: alertRun(), live: alertRun() },
    providers: { invited: null, submittedOrConfirmed: null, returned: null, willingToPay: null },
  };
}

/** Package A's fixed scenario count. P's planning target is out of these 20. */
export const A_SCENARIOS = 20;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * Parse the reviewer's input against the template. Only known keys are
 * allowed, so free text (names, URLs, notes) cannot ride along into a report,
 * and a misspelt key is an error instead of a silent "not measured".
 */
export function parseInput(raw: unknown): ReadinessInput {
  const template = emptyInput();
  if (!isRecord(raw)) throw new Error('Input must be a JSON object');
  const walk = (shape: Record<string, unknown>, value: Record<string, unknown>, at: string): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) if (!(key in shape)) throw new Error(`Unknown field ${at}${key}`);
    for (const [key, model] of Object.entries(shape)) {
      const v = value[key];
      const name = `${at}${key}`;
      if (isRecord(model)) {
        if (v === undefined || v === null) out[key] = model;
        else if (!isRecord(v)) throw new Error(`${name} must be an object`);
        else out[key] = walk(model, v, `${name}.`);
      } else if (key === 'asOf') {
        if (v !== undefined && v !== null && !(typeof v === 'string' && isCalendarDate(v))) throw new Error('asOf must be a real YYYY-MM-DD date');
        out[key] = v ?? null;
      } else if (v === undefined || v === null) {
        out[key] = null;
      } else if (key === 'medianMinutesToDetect') {
        if (!(typeof v === 'number' && Number.isFinite(v) && v >= 0)) throw new Error(`${name} must be a number of minutes, 0 or more`);
        out[key] = v;
      } else {
        if (!(typeof v === 'number' && Number.isInteger(v) && v >= 0)) throw new Error(`${name} must be a whole number, 0 or more, or null`);
        out[key] = v;
      }
    }
    return out;
  };
  const input = walk(template as unknown as Record<string, unknown>, raw, '') as unknown as ReadinessInput;
  validateConsistency(input);
  return input;
}

function atMost(part: Count, whole: Count, partName: string, wholeName: string) {
  if (part !== null && whole !== null && part > whole) throw new Error(`${partName} cannot exceed ${wholeName}`);
}

function validateConsistency(input: ReadinessInput) {
  const { cost, deadlines, planning, availability, providers } = input;
  atMost(cost.quotesMatched, cost.quotesChecked, 'cost.quotesMatched', 'cost.quotesChecked');
  atMost(cost.mandatoryChargeOmitted, cost.quotesChecked, 'cost.mandatoryChargeOmitted', 'cost.quotesChecked');
  atMost(cost.providers, cost.quotesChecked, 'cost.providers', 'cost.quotesChecked');
  for (const run of ['replay', 'pilot'] as const)
    for (const kind of ['duplicate', 'wrongAudience', 'wrongTime'] as const)
      atMost(deadlines[run][kind], deadlines[run].sends, `deadlines.${run}.${kind}`, `deadlines.${run}.sends`);
  if (planning.scenarios !== null && planning.scenarios !== A_SCENARIOS)
    throw new Error(`planning.scenarios must be ${A_SCENARIOS}: P's target counts package A's fixed scenarios`);
  atMost(planning.scenariosMet, A_SCENARIOS, 'planning.scenariosMet', String(A_SCENARIOS));
  atMost(planning.householdsFoundGap, planning.households, 'planning.householdsFoundGap', 'planning.households');
  for (const run of ['shadow', 'live'] as const) {
    atMost(availability[run].agreed, availability[run].reopenings, `availability.${run}.agreed`, `availability.${run}.reopenings`);
    atMost(availability[run].duplicateAlerts, availability[run].alerts, `availability.${run}.duplicateAlerts`, `availability.${run}.alerts`);
  }
  atMost(providers.submittedOrConfirmed, providers.invited, 'providers.submittedOrConfirmed', 'providers.invited');
  atMost(providers.returned, providers.submittedOrConfirmed, 'providers.returned', 'providers.submittedOrConfirmed');
  atMost(providers.willingToPay, providers.invited, 'providers.willingToPay', 'providers.invited');
}

/**
 * Fill planning coverage from package A's JSON report (`scripts/pilot-baseline.ts --json`):
 * `scenarios.total` and `scenarios.met.completeQuote`, the core measure.
 * A typed value that disagrees with the baseline is an error.
 */
export function withBaseline(input: ReadinessInput, baseline: unknown): ReadinessInput {
  const scenarios = isRecord(baseline) && isRecord(baseline.scenarios) ? baseline.scenarios : null;
  const total = scenarios?.total;
  const met = scenarios && isRecord(scenarios.met) ? scenarios.met.completeQuote : undefined;
  if (!(Number.isInteger(total) && Number.isInteger(met))) throw new Error('Baseline must be the JSON output of scripts/pilot-baseline.ts');
  if (total !== A_SCENARIOS) throw new Error(`Baseline must use package A's ${A_SCENARIOS} fixed scenarios`);
  if ((met as number) < 0 || (met as number) > A_SCENARIOS) throw new Error(`Baseline completeQuote must be between 0 and ${A_SCENARIOS}`);
  const merged = { ...input, planning: { ...input.planning } };
  for (const [key, value] of [['scenarios', total], ['scenariosMet', met]] as const) {
    const typed = merged.planning[key];
    if (typed !== null && typed !== value) throw new Error(`planning.${key} disagrees with the baseline report`);
    merged.planning[key] = value as number;
  }
  validateConsistency(merged);
  return merged;
}

// ── Check rules ────────────────────────────────────────────────────────────

type Base = { id: string; label: string; evidence: Evidence; role?: Role };
const notMeasured = 'not measured';

/**
 * "At least `target` of `of`": hits out of sample. At or above P's sample size
 * the rate must reach target/of (exactly P's numbers at size `of`). Below it
 * the result is insufficient, unless every sample is final (`final`) and the
 * misses already exceed what the planned sample allows.
 */
export function rateCheck(base: Base & { hits: Count; sample: Count; target: number; of: number; final: boolean; unit: string }): Check {
  const { hits, sample, target, of, final, unit } = base;
  const common = { id: base.id, label: base.label, evidence: base.evidence, role: base.role ?? 'required', target: `≥ ${target} of ${of}` };
  if (hits === null || sample === null || sample === 0)
    return { ...common, status: 'insufficient', measured: notMeasured, bar: null,
      reason: hits === null && sample ? `Not recorded for the ${sample} ${unit}.` : `Need ${of} ${unit}; none recorded.` };
  const measured = `${hits} of ${sample}`;
  if (sample >= of) {
    const met = hits * of >= target * sample;
    return {
      ...common, measured, status: met ? 'pass' : 'fail',
      reason: met ? 'Target met.' : sample === of ? `${target - hits} short of the target.` : `Below ${target} of ${of} at this sample size.`,
      bar: { value: hits, max: sample, mark: (target * sample) / of },
    };
  }
  const misses = sample - hits;
  if (final && misses > of - target)
    return { ...common, measured, status: 'fail', reason: `${misses} misses; ${of} ${unit} allow at most ${of - target}.`, bar: { value: hits, max: of, mark: target } };
  return { ...common, measured, status: 'insufficient', reason: `${sample} of ${of} ${unit} so far.`, bar: { value: hits, max: of, mark: target } };
}

/** A sample-composition requirement. Short is insufficient, never a failure. */
export function sizeCheck(base: Base & { value: Count; min: number; unit: string }): Check {
  const { value, min, unit } = base;
  const common = { id: base.id, label: base.label, evidence: base.evidence, role: base.role ?? 'required', target: `≥ ${min} ${unit}` };
  if (value === null) return { ...common, status: 'insufficient', measured: notMeasured, reason: `Need ${min} ${unit}; none recorded.`, bar: null };
  const ok = value >= min;
  return {
    ...common, status: ok ? 'pass' : 'insufficient', measured: `${value} ${unit}`,
    reason: ok ? 'Sample size met.' : `${min - value} more ${unit} needed.`,
    bar: { value: Math.min(value, min), max: min, mark: min },
  };
}

/**
 * Counts P requires to be zero. Any count above zero is a safety stop, even in
 * a small sample. Zero needs a non-empty denominator to count as a pass.
 */
export function zeroCheck(base: Base & { counts: Record<string, Count>; of: Count; unit: string }): Check {
  const { counts, of, unit } = base;
  const names = Object.keys(counts);
  const common = { id: base.id, label: base.label, evidence: base.evidence, role: base.role ?? 'required', target: '0', bar: null };
  const found = Object.entries(counts).filter(([, n]) => n !== null && n > 0);
  const total = found.reduce((sum, [, n]) => sum + n!, 0);
  const missing = Object.entries(counts).filter(([, n]) => n === null).map(([k]) => k);
  if (found.length)
    return { ...common, status: 'stop', measured: of !== null ? `${total} of ${of}` : String(total), reason: `Safety stop: ${found.map(([k, n]) => `${n} ${k}`).join(', ')}.` };
  if (of === null || of === 0)
    return { ...common, status: 'insufficient', measured: of === 0 ? `0 ${unit}` : notMeasured, reason: `No ${unit} recorded, so zero errors proves nothing yet.` };
  if (missing.length)
    return { ...common, status: 'insufficient', measured: `? of ${of}`, reason: `Record the ${missing.join(', ')} count for the ${of} ${unit}.` };
  return { ...common, status: 'pass', measured: `0 of ${of}`, reason: `None found in ${of} ${unit}.` };
}

// ── Areas ─────────────────────────────────────────────────────────────────

export type AreaId = 'cost' | 'deadlines' | 'planning' | 'availability' | 'providers';

/** P's "response if the target is missed", verbatim. */
export const RESPONSE: Record<AreaId, string> = {
  cost: 'Disable affected rule types, show known amounts and route exceptions to review.',
  deadlines: 'Pause affected sends, preserve the delivery ledger and retain reviewed instructions.',
  planning: 'Distinguish missing supply from confusing interaction before expanding districts.',
  availability: 'Continue timestamp-only display or shadow checks until evidence improves.',
  providers: 'Keep the correction tool free and delay investment in sales and integrations.',
};

const TITLE: Record<AreaId, string> = {
  cost: '#1 Cost',
  deadlines: '#2 Deadlines',
  planning: '#3 Planning',
  availability: '#4 Availability',
  providers: '#5 Providers',
};

const RANK: Record<CheckStatus, number> = { pass: 0, insufficient: 1, fail: 2, stop: 3 };
const DECISION: Record<CheckStatus, Decision> = { pass: 'expand', insufficient: 'insufficient', fail: 'missed', stop: 'pause' };

/** Worst required status; supporting checks count only when they fail or stop. */
export function decide(checks: Check[]): Decision {
  let worst: CheckStatus = 'pass';
  for (const c of checks) {
    const status = c.role === 'supporting' && c.status === 'insufficient' ? 'pass' : c.status;
    if (RANK[status] > RANK[worst]) worst = status;
  }
  if (!checks.some(c => c.role === 'required')) return 'insufficient';
  return DECISION[worst];
}

function nextStep(id: AreaId, decision: Decision, checks: Check[]): string {
  if (decision === 'expand') return 'Expand per the release checklist: staff, then selected participants, then one community.';
  if (decision === 'insufficient')
    return `Collect: ${checks.filter(c => c.status === 'insufficient' && c.role === 'required').map(c => c.label).join('; ')}.`;
  return RESPONSE[id];
}

function area(id: AreaId, checks: Check[], context: ContextMetric[] = [], note: (d: Decision) => string | null = () => null): Area {
  const decision = decide(checks);
  return { id, title: TITLE[id], decision, next: nextStep(id, decision, checks), note: note(decision), checks, context };
}

function costArea(c: ReadinessInput['cost']): Area {
  return area('cost', [
    rateCheck({ id: 'cost.match', label: 'Complete quotes match published terms', evidence: 'sample',
      hits: c.quotesMatched, sample: c.quotesChecked, target: 48, of: 50, final: true, unit: 'checked quotes' }),
    sizeCheck({ id: 'cost.providers', label: 'Providers in the quote sample', evidence: 'sample', value: c.providers, min: 10, unit: 'providers' }),
    zeroCheck({ id: 'cost.omitted', label: 'Quotes omitting a known mandatory charge', evidence: 'sample',
      counts: { omitted: c.mandatoryChargeOmitted }, of: c.quotesChecked, unit: 'checked quotes' }),
  ], [{ id: 'cost.incomplete', label: 'Incomplete quotes (measured separately)', evidence: 'sample', value: c.incompleteQuotes, unit: 'quotes' }]);
}

function deadlinesArea(d: ReadinessInput['deadlines']): Area {
  const sends = (run: SendErrors) => ({ duplicate: run.duplicate, 'wrong audience': run.wrongAudience, 'wrong time': run.wrongTime });
  return area('deadlines', [
    sizeCheck({ id: 'deadlines.events', label: 'Upcoming events checked', evidence: 'sample', value: d.eventsChecked, min: 30, unit: 'events' }),
    sizeCheck({ id: 'deadlines.zones', label: 'Time zones among checked events', evidence: 'sample', value: d.timeZones, min: 2, unit: 'time zones' }),
    zeroCheck({ id: 'deadlines.replay', label: 'Replay: duplicate, wrong-audience or wrong-time sends', evidence: 'replay', counts: sends(d.replay), of: d.replay.sends, unit: 'replayed sends' }),
    zeroCheck({ id: 'deadlines.pilot', label: 'Pilot: duplicate, wrong-audience or wrong-time sends', evidence: 'live', counts: sends(d.pilot), of: d.pilot.sends, unit: 'pilot sends' }),
  ]);
}

function planningArea(p: ReadinessInput['planning']): Area {
  const coverage = rateCheck({ id: 'planning.coverage', label: 'Scenarios meeting A’s choice measure', evidence: 'coverage',
    hits: p.scenariosMet, sample: p.scenarios, target: 14, of: A_SCENARIOS, final: true, unit: 'scenarios' });
  const households = rateCheck({ id: 'planning.households', label: 'Two-child households find the uncovered day unaided', evidence: 'sample',
    hits: p.householdsFoundGap, sample: p.households, target: 8, of: 10, final: true, unit: 'observed households' });
  return area('planning', [coverage, households], [], decision => {
    if (decision !== 'missed') return null;
    const supply = coverage.status === 'fail', interaction = households.status === 'fail';
    return supply && interaction ? 'Both missing supply and a confusing interaction.'
      : supply ? 'Missing supply: too few scenarios have enough priced options.'
      : 'Confusing interaction: supply is not the cause.';
  });
}

function availabilityArea(a: ReadinessInput['availability']): Area {
  const run = (mode: 'shadow' | 'live', r: AlertRun): Check[] => {
    const evidence = mode, role: Role = mode === 'live' ? 'required' : 'supporting';
    const prefix = mode === 'live' ? 'Live' : 'Shadow';
    return [
      rateCheck({ id: `availability.${mode}.agree`, label: `${prefix}: reopenings confirmed by an independent check`, evidence, role,
        hits: r.agreed, sample: r.reopenings, target: 19, of: 20, final: true, unit: 'candidate reopenings' }),
      zeroCheck({ id: `availability.${mode}.duplicates`, label: mode === 'live' ? 'Live: duplicate alerts' : 'Shadow: duplicate projected alerts', evidence, role,
        counts: { duplicate: r.duplicateAlerts }, of: r.alerts, unit: mode === 'live' ? 'alerts sent' : 'projected alerts' }),
    ];
  };
  const checks = [...run('live', a.live), ...run('shadow', a.shadow)];
  return area('availability', checks, [
    { id: 'availability.live.detect', label: 'Median minutes to detect (live)', evidence: 'live', value: a.live.medianMinutesToDetect, unit: 'min' },
    { id: 'availability.shadow.detect', label: 'Median minutes to detect (shadow)', evidence: 'shadow', value: a.shadow.medianMinutesToDetect, unit: 'min' },
  ], decision => {
    const shadowMet = checks.filter(c => c.evidence === 'shadow').every(c => c.status === 'pass');
    return decision === 'insufficient' && shadowMet
      ? 'Shadow targets met. Shadow is not a live outcome: start opt-in alerts for selected participants to collect live evidence.'
      : null;
  });
}

function providersArea(p: ReadinessInput['providers']): Area {
  // Directors can still act later, so a short count is never final before the review.
  const step = (id: string, label: string, hits: Count, target: number, evidence: Evidence) =>
    rateCheck({ id: `providers.${id}`, label, evidence, hits, sample: p.invited, target, of: 10, final: false, unit: 'invited directors' });
  return area('providers', [
    step('submit', 'Directors submit or confirm', p.submittedOrConfirmed, 5, 'live'),
    step('return', 'Directors return for another change', p.returned, 3, 'live'),
    step('pay', 'Concrete willingness to pay after referral data', p.willingToPay, 2, 'sample'),
  ]);
}

export function scorecard(raw: ReadinessInput): Scorecard {
  // Revalidate, so input built in code gets the same field and consistency rules as a file.
  const input = parseInput(raw);
  const areas = [
    costArea(input.cost),
    deadlinesArea(input.deadlines),
    planningArea(input.planning),
    availabilityArea(input.availability),
    providersArea(input.providers),
  ];
  const decisions: Record<Decision, number> = { expand: 0, missed: 0, pause: 0, insufficient: 0 };
  for (const a of areas) decisions[a.decision] += 1;
  return { asOf: input.asOf, decisions, areas };
}
