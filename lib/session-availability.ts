/**
 * Session availability rules (roadmap L–M). No server imports, so the client
 * can use the labels and tests can replay sequences without a database.
 * Storage and delivery are in lib/session-availability-repository.ts.
 *
 * The observed state of one session is the provider's word at a time. It is
 * not the registration window, nor the family's own enrollment, and it never
 * guarantees a seat (docs/decisions/registration-status.md).
 */
import { readRollout, type Rollout } from './rollout';

export const AVAILABILITY_STATUSES = ['OPEN', 'FULL', 'WAITLIST', 'CLOSED', 'COMING_SOON', 'UNKNOWN'] as const;
export type AvailabilityStatus = (typeof AVAILABILITY_STATUSES)[number];
export const isAvailabilityStatus = (value: unknown): value is AvailabilityStatus =>
  typeof value === 'string' && (AVAILABILITY_STATUSES as readonly string[]).includes(value);

// ── Switches ────────────────────────────────────────────────────────────────
// Each is independent and off by default (lib/rollout.ts for modes/scope).
/** Family-facing status chips beside sessions. */
export const DISPLAY_SWITCH = 'CAMPFIT_AVAILABILITY';
/** Imports (staff) and, when `on`, scheduled feed fetches. */
export const INGEST_SWITCH = 'CAMPFIT_AVAILABILITY_INGEST';
/** Who may create watches; deliveries are recorded only while not off. */
export const ALERTS_SWITCH = 'CAMPFIT_AVAILABILITY_ALERTS';
/** `live` sends email. Anything else records deliveries as SHADOW. */
export const SEND_SWITCH = 'CAMPFIT_AVAILABILITY_ALERTS_SEND';

type Env = Record<string, string | undefined>;
export type AvailabilitySwitches = { display: Rollout; ingest: Rollout; alerts: Rollout; live: boolean };
export function availabilitySwitches(env: Env = process.env): AvailabilitySwitches {
  return {
    display: readRollout(DISPLAY_SWITCH, env),
    ingest: readRollout(INGEST_SWITCH, env),
    alerts: readRollout(ALERTS_SWITCH, env),
    live: env[SEND_SWITCH]?.trim().toLowerCase() === 'live',
  };
}

// ── Delivery limits ──────────────────────────────────────────────────────────
export const SESSION_COOLDOWN_HOURS = 24;
export const DAILY_EMAIL_CAP = 3;
export const MAX_ATTEMPTS = 3;
/** A run must have recorded observations this long before a source may alert. */
export const SHADOW_DAYS = 14;

// ── Transition engine ────────────────────────────────────────────────────────
export type Projection = {
  status: AvailabilityStatus;
  observedAt: string;
  expiresAt: string;
  revision: string;
  observation: string;
  run: string;
  pending: { observation: string; from: 'FULL' | 'WAITLIST'; run: string } | null;
  reopening: string | null;
};
export type Incoming = {
  observation: string;
  status: AvailabilityStatus;
  observedAt: string;
  expiresAt: string;
  revision: string;
  run: string;
};
export type Decision =
  | { outcome: 'OUT_OF_ORDER' | 'STALE'; next: Projection | null; reopen: null }
  | { outcome: 'APPLIED'; next: Projection; reopen: null | { from: 'FULL' | 'WAITLIST'; opened: string; confirmed: string } };

const t = (iso: string) => Date.parse(iso);

/**
 * Apply one observation to a session's current state.
 *
 * - Already expired on arrival: STALE, not applied.
 * - Not newer than the current observation: OUT_OF_ORDER, not applied.
 * - A changed session (revision) discards the current state first.
 * - A reopening needs a fresh FULL or WAITLIST immediately before OPEN: an
 *   initial open, an expired gap, an unknown in between or a changed session
 *   cannot produce one. A non-authoritative source needs a second OPEN from
 *   a different run before the reopening is confirmed.
 * - One reopening ID lasts until the next non-open state; repeated OPENs
 *   never create another.
 */
export function decide(current: Projection | null, incoming: Incoming, now: Date, authoritative: boolean): Decision {
  if (t(incoming.expiresAt) <= now.getTime()) return { outcome: 'STALE', next: current, reopen: null };
  const prior = current && current.revision === incoming.revision ? current : null;
  if (prior && t(incoming.observedAt) <= t(prior.observedAt)) return { outcome: 'OUT_OF_ORDER', next: current, reopen: null };
  // The prior state still described the session when this one was observed.
  const fresh = prior !== null && t(prior.expiresAt) > t(incoming.observedAt);
  const base: Projection = {
    status: incoming.status, observedAt: incoming.observedAt, expiresAt: incoming.expiresAt,
    revision: incoming.revision, observation: incoming.observation, run: incoming.run,
    pending: null, reopening: null,
  };
  if (incoming.status !== 'OPEN' || !fresh || !prior) return { outcome: 'APPLIED', next: base, reopen: null };
  if (prior.status === 'OPEN') {
    if (prior.reopening) return { outcome: 'APPLIED', next: { ...base, reopening: prior.reopening }, reopen: null };
    if (prior.pending && prior.pending.run !== incoming.run) {
      return {
        outcome: 'APPLIED', next: base,
        reopen: { from: prior.pending.from, opened: prior.pending.observation, confirmed: incoming.observation },
      };
    }
    // Same run again, or no candidate: keep waiting for an independent read.
    return { outcome: 'APPLIED', next: { ...base, pending: prior.pending }, reopen: null };
  }
  if (prior.status === 'FULL' || prior.status === 'WAITLIST') {
    if (authoritative) {
      return { outcome: 'APPLIED', next: base, reopen: { from: prior.status, opened: incoming.observation, confirmed: incoming.observation } };
    }
    return { outcome: 'APPLIED', next: { ...base, pending: { observation: incoming.observation, from: prior.status, run: incoming.run } }, reopen: null };
  }
  return { outcome: 'APPLIED', next: base, reopen: null };
}

// ── Delivery check ───────────────────────────────────────────────────────────
export type DeliveryFacts = {
  /** `since`: when the watch last changed state. Resumed after detection = not watching then. */
  watch: { state: 'ACTIVE' | 'PAUSED' | 'STOPPED'; expiresAt: string; since: string } | null;
  detectedAt: string;
  consent: boolean;
  publicListing: boolean;
  sourceActive: boolean;
  current: Pick<Projection, 'status' | 'expiresAt' | 'reopening'> | null;
  reopening: string;
  /** Sent alerts for this account: when, and for which session. */
  recent: Array<{ session: string; sentAt: string }>;
  session: string;
};
export type DeliveryVerdict =
  | 'SEND'
  | 'WATCH_INACTIVE' | 'WATCH_EXPIRED' | 'NO_CONSENT' | 'NOT_PUBLIC' | 'SOURCE_NOT_ACTIVE'
  | 'NO_LONGER_OPEN' | 'STALE' | 'SUPERSEDED' | 'COOLDOWN' | 'DAILY_CAP';

/** Recheck everything just before sending. Anything but SEND suppresses. */
export function deliveryVerdict(f: DeliveryFacts, now: Date): DeliveryVerdict {
  if (!f.watch || f.watch.state !== 'ACTIVE' || t(f.watch.since) > t(f.detectedAt)) return 'WATCH_INACTIVE';
  if (t(f.watch.expiresAt) <= now.getTime()) return 'WATCH_EXPIRED';
  if (!f.consent) return 'NO_CONSENT';
  if (!f.publicListing) return 'NOT_PUBLIC';
  if (!f.sourceActive) return 'SOURCE_NOT_ACTIVE';
  if (!f.current || f.current.status !== 'OPEN') return 'NO_LONGER_OPEN';
  if (t(f.current.expiresAt) <= now.getTime()) return 'STALE';
  if (f.current.reopening !== f.reopening) return 'SUPERSEDED';
  const dayAgo = now.getTime() - SESSION_COOLDOWN_HOURS * 3600_000;
  const lastDay = f.recent.filter((r) => t(r.sentAt) > dayAgo);
  if (lastDay.some((r) => r.session === f.session)) return 'COOLDOWN';
  if (lastDay.length >= DAILY_EMAIL_CAP) return 'DAILY_CAP';
  return 'SEND';
}

// ── Replay ───────────────────────────────────────────────────────────────────
export type ReplayStep =
  | { at: string; status: AvailabilityStatus; run?: string; observedAt?: string; ttlMinutes?: number; revision?: string }
  | { at: string; deliver: true; consent?: boolean; watch?: 'ACTIVE' | 'PAUSED' | 'STOPPED'; watchSince?: string };
export type ReplayResult = {
  steps: Array<{ at: string; outcome?: Decision['outcome']; status?: AvailabilityStatus; reopening?: string | null; delivery?: DeliveryVerdict }>;
  reopenings: number;
  sent: number;
};

/**
 * Run a sequence through the same engine and delivery check the job uses.
 * Each step is one source run unless `run` repeats a name. One watcher; a
 * `deliver` step asks whether an alert would go out for the latest reopening.
 */
export function replay(steps: ReplayStep[], opts: { authoritative?: boolean; ttlMinutes?: number; revision?: string } = {}): ReplayResult {
  let current: Projection | null = null;
  let latest: string | null = null;
  let detectedAt = '';
  const sent: Array<{ session: string; sentAt: string; reopening: string }> = [];
  const out: ReplayResult = { steps: [], reopenings: 0, sent: 0 };
  steps.forEach((step, index) => {
    const now = new Date(step.at);
    if ('deliver' in step) {
      if (!latest) { out.steps.push({ at: step.at, delivery: 'SUPERSEDED' }); return; }
      const already = sent.some((s) => s.reopening === latest);
      const verdict = already ? 'SUPERSEDED' : deliveryVerdict({
        watch: { state: step.watch ?? 'ACTIVE', expiresAt: '2100-01-01T00:00:00Z', since: step.watchSince ?? '2000-01-01T00:00:00Z' },
        detectedAt,
        consent: step.consent ?? true, publicListing: true, sourceActive: true,
        current, reopening: latest, recent: sent, session: 'replay',
      }, now);
      if (verdict === 'SEND') { sent.push({ session: 'replay', sentAt: step.at, reopening: latest }); out.sent++; }
      out.steps.push({ at: step.at, delivery: verdict });
      return;
    }
    const observedAt = step.observedAt ?? step.at;
    const ttl = step.ttlMinutes ?? opts.ttlMinutes ?? 360;
    const decision = decide(current, {
      observation: 'o' + index, status: step.status, observedAt,
      expiresAt: new Date(t(observedAt) + ttl * 60_000).toISOString(),
      revision: step.revision ?? opts.revision ?? 'r1', run: step.run ?? 'run' + index,
    }, now, opts.authoritative ?? false);
    current = decision.next;
    if (decision.reopen) {
      out.reopenings++;
      latest = 'reopening-' + index;
      detectedAt = step.at;
      current = { ...decision.next, reopening: latest };
    }
    out.steps.push({ at: step.at, outcome: decision.outcome, status: current?.status, reopening: current?.reopening ?? null });
  });
  return out;
}

// ── Source definitions and rows ──────────────────────────────────────────────
/** "Sold out = FULL" lines, one per provider label. Labels are compared case-insensitively. */
export function parseStatusMap(text: string): { value: Record<string, AvailabilityStatus> } | { error: string } {
  const map: Record<string, AvailabilityStatus> = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^(.{1,60}?)\s*=\s*([A-Z_]+)\s*$/.exec(line.trim());
    if (!match || !isAvailabilityStatus(match[2])) return { error: `Write each status as “provider label = ${AVAILABILITY_STATUSES.join(' | ')}”.` };
    map[match[1].trim().toLowerCase()] = match[2];
  }
  if (!Object.keys(map).length) return { error: 'Add the provider’s status definitions.' };
  if (Object.keys(map).length > 40) return { error: 'Use at most 40 status definitions.' };
  return { value: map };
}

/** Undefined labels read as UNKNOWN: inconclusive, never open. */
export function mapStatus(map: Record<string, string>, raw: string): AvailabilityStatus {
  const value = map[raw.trim().toLowerCase()];
  return isAvailabilityStatus(value) ? value : 'UNKNOWN';
}

export type SourceRow = { externalId: string; rawStatus: string; observedAt: string | null; startDate: string | null; endDate: string | null };
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ROWS = 2000;

function instant(value: string | undefined | null): string | null | undefined {
  if (!value?.trim()) return null;
  const ms = Date.parse(value.trim());
  return Number.isFinite(ms) && /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) ? new Date(ms).toISOString() : undefined;
}

function row(input: { id?: unknown; status?: unknown; observedAt?: unknown; startDate?: unknown; endDate?: unknown }, line: number):
  { value: SourceRow } | { error: string } {
  const externalId = typeof input.id === 'string' || typeof input.id === 'number' ? String(input.id).trim() : '';
  const rawStatus = typeof input.status === 'string' ? input.status.trim() : '';
  if (!externalId || externalId.length > 200) return { error: `Row ${line}: add the provider’s session ID.` };
  if (!rawStatus || rawStatus.length > 60) return { error: `Row ${line}: add the status.` };
  const observedAt = instant(typeof input.observedAt === 'string' ? input.observedAt : null);
  if (observedAt === undefined) return { error: `Row ${line}: write the observed time like 2027-03-01T10:15:00-07:00.` };
  const date = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const startDate = date(input.startDate), endDate = date(input.endDate);
  if ((startDate && !ISO_DATE.test(startDate)) || (endDate && !ISO_DATE.test(endDate))) return { error: `Row ${line}: write dates as YYYY-MM-DD.` };
  return { value: { externalId, rawStatus, observedAt, startDate, endDate } };
}

/**
 * An operator export pasted as CSV with a header row:
 * id,status[,observed_at][,start_date][,end_date]. Quoted fields allowed.
 */
export function parseExport(text: string): { value: SourceRow[] } | { error: string } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { error: 'Paste the header row and at least one session.' };
  if (lines.length - 1 > MAX_ROWS) return { error: `Import at most ${MAX_ROWS} rows at a time.` };
  const cells = (line: string) => {
    const out: string[] = [];
    let cell = '', quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quoted) {
        if (c === '"' && line[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { out.push(cell); cell = ''; } else cell += c;
    }
    out.push(cell);
    return out.map((v) => v.trim());
  };
  const header = cells(lines[0]).map((h) => h.toLowerCase().replace(/[\s-]+/g, '_'));
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const id = col('id', 'session_id', 'external_id'), status = col('status');
  if (id < 0 || status < 0) return { error: 'The header needs id and status columns.' };
  const observed = col('observed_at', 'observed'), start = col('start_date', 'start'), end = col('end_date', 'end');
  const rows: SourceRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const c = cells(lines[i]);
    const parsed = row({ id: c[id], status: c[status], observedAt: c[observed], startDate: c[start], endDate: c[end] }, i + 1);
    if ('error' in parsed) return parsed;
    rows.push(parsed.value);
  }
  return { value: rows };
}

/**
 * The feed contract an authorized operator agrees to publish:
 * { "generatedAt": ISO, "sessions": [{ "id", "status", "observedAt"?, "startDate"?, "endDate"? }] }
 */
export function parseFeed(body: unknown): { value: { generatedAt: string | null; rows: SourceRow[] } } | { error: string } {
  if (!body || typeof body !== 'object' || !Array.isArray((body as { sessions?: unknown }).sessions)) return { error: 'FEED_SHAPE' };
  const { sessions, generatedAt } = body as { sessions: unknown[]; generatedAt?: unknown };
  if (sessions.length > MAX_ROWS) return { error: 'FEED_TOO_LARGE' };
  const at = instant(typeof generatedAt === 'string' ? generatedAt : null);
  if (at === undefined) return { error: 'FEED_TIME' };
  const rows: SourceRow[] = [];
  for (const [i, item] of sessions.entries()) {
    if (!item || typeof item !== 'object') return { error: 'FEED_ROW' };
    const parsed = row(item as Record<string, unknown>, i + 1);
    if ('error' in parsed) return { error: 'FEED_ROW' };
    rows.push(parsed.value);
  }
  return { value: { generatedAt: at, rows } };
}

/** Exponential backoff for a failing feed: never sooner than permitted, at most a day (or the permitted refresh, if longer). */
export function nextFetchDelayMinutes(refreshMinutes: number, failures: number): number {
  const floor = Math.max(refreshMinutes, 30);
  return Math.min(floor * 2 ** Math.min(failures, 6), Math.max(1440, floor));
}

/**
 * Only a feed checked more often than daily may offer and send reopen
 * alerts. Daily or slower feeds and operator exports show a timestamped
 * status only: no watch, no rapid-alert promise, no send.
 */
export const ALERT_REFRESH_LIMIT_MINUTES = 1440;
export function alertableSource(source: { kind: string; refreshMinutes: number | null }): boolean {
  return source.kind === 'FEED' && source.refreshMinutes != null && source.refreshMinutes < ALERT_REFRESH_LIMIT_MINUTES;
}

// ── What a family sees ───────────────────────────────────────────────────────
export type ChipKind = 'open' | 'full' | 'waitlist' | 'closed' | 'soon' | 'unknown' | 'check';
export type SessionAvailabilityView = {
  kind: ChipKind;
  observedAt: string;
  /** Minutes between scheduled checks, or null for operator exports. */
  checkEvery: number | null;
  /** The source may offer reopen alerts (alertableSource). */
  alertable: boolean;
  /** From a source still in test: shown to staff only, as a preview. */
  test: boolean;
};

export function chipKind(status: AvailabilityStatus, expiresAt: string, now: Date): ChipKind {
  if (t(expiresAt) <= now.getTime()) return 'check';
  return ({ OPEN: 'open', FULL: 'full', WAITLIST: 'waitlist', CLOSED: 'closed', COMING_SOON: 'soon', UNKNOWN: 'unknown' } as const)[status];
}

/** Several fresh, known states across one listing's sessions, e.g. one week open and one full. */
export function mixedAvailability(kinds: ChipKind[]): boolean {
  return new Set(kinds.filter((k) => k !== 'check' && k !== 'unknown')).size > 1;
}

/** Counts for the overview line. Sessions without a source count as untracked. */
export function availabilityOverview(views: Array<SessionAvailabilityView | null>) {
  const counts: Partial<Record<ChipKind | 'untracked', number>> = {};
  for (const v of views) {
    const key = v?.kind ?? 'untracked';
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export type Lang = 'en' | 'es';
export const AVAILABILITY_COPY = {
  en: {
    open: 'Open', full: 'Full', waitlist: 'Waitlist', closed: 'Closed', soon: 'Coming soon', unknown: 'Status unknown',
    check: 'Check provider', untracked: 'not tracked',
    checked: 'Checked', register: 'Register', officialPage: 'Provider page',
    watch: 'Tell me if it reopens', watching: 'Watching', paused: 'Paused', resume: 'Resume', pause: 'Pause', stop: 'Stop',
    signIn: 'Sign in to get an alert', every: (m: number) => `Checked about every ${duration(m, 'en')}`,
    exportCadence: 'Checked when the provider sends an update',
    noGuarantee: 'Provider controls enrollment. No seat is held.',
    preview: 'Staff preview', overview: 'Availability', failed: 'Could not save. Try again.',
    mixed: 'Mixed availability', mixedHint: 'Sessions differ: check each week',
  },
  es: {
    open: 'Abierta', full: 'Llena', waitlist: 'Lista de espera', closed: 'Cerrada', soon: 'Próximamente', unknown: 'Estado desconocido',
    check: 'Consulta al proveedor', untracked: 'sin seguimiento',
    checked: 'Revisado', register: 'Inscribirse', officialPage: 'Página del proveedor',
    watch: 'Avísame si se reabre', watching: 'Siguiendo', paused: 'En pausa', resume: 'Reanudar', pause: 'Pausar', stop: 'Detener',
    signIn: 'Inicia sesión para recibir un aviso', every: (m: number) => `Se revisa cada ${duration(m, 'es')} aprox.`,
    exportCadence: 'Se revisa cuando el proveedor envía una actualización',
    noGuarantee: 'El proveedor controla la inscripción. No se reserva ningún lugar.',
    preview: 'Vista previa del personal', overview: 'Disponibilidad', failed: 'No se pudo guardar. Inténtalo de nuevo.',
    mixed: 'Disponibilidad variada', mixedHint: 'Las sesiones varían: revisa cada semana',
  },
} as const;

function duration(minutes: number, lang: Lang): string {
  const fmt = (n: number, unit: 'minute' | 'hour' | 'day') =>
    new Intl.NumberFormat(lang, { style: 'unit', unit, unitDisplay: 'long' }).format(n);
  if (minutes < 120) return fmt(minutes, 'minute');
  if (minutes < 2880) return fmt(Math.round(minutes / 60), 'hour');
  return fmt(Math.round(minutes / 1440), 'day');
}

/** "2 hours ago", in the family's language, relative to the server's clock. */
export function checkedAgo(observedAt: string, now: Date, lang: Lang): string {
  const minutes = Math.max(0, Math.round((now.getTime() - t(observedAt)) / 60_000));
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  if (minutes < 2880) return rtf.format(-Math.round(minutes / 60), 'hour');
  return rtf.format(-Math.round(minutes / 1440), 'day');
}

/** The alert email's time line, in the source's time zone. */
export function observedLine(observedAt: string, timeZone: string): string {
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(observedAt));
  const zone = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longGeneric' })
    .formatToParts(new Date(observedAt)).find((p) => p.type === 'timeZoneName')?.value ?? timeZone;
  const day = new Intl.DateTimeFormat('en-US', { timeZone, month: 'long', day: 'numeric' }).format(new Date(observedAt));
  return `The provider showed this session open at ${time} ${zone} on ${day}.`;
}

export function validTimeZone(zone: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return /^[A-Za-z_]+\/[A-Za-z_]+/.test(zone); } catch { return false; }
}

/** Staff form → source definition. Written permission and a named contact are required. */
export function parseSourceInput(body: Record<string, unknown>): { value: {
  name: string; kind: 'EXPORT' | 'FEED'; authoritative: boolean; feedUrl: string | null; refreshMinutes: number | null;
  ttlMinutes: number; statusMap: Record<string, AvailabilityStatus>; timeZone: string; permissionRef: string; contact: string; camps: string[];
} } | { error: string } {
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max + 1) : '');
  const name = text(body.name, 120);
  if (!name || name.length > 120) return { error: 'Name the source.' };
  const kind = body.kind === 'FEED' ? 'FEED' : body.kind === 'EXPORT' ? 'EXPORT' : null;
  if (!kind) return { error: 'Choose an operator export or a feed.' };
  if (body.permission !== true) return { error: 'Confirm CampFit has the operator’s written permission.' };
  const permissionRef = text(body.permissionRef, 300), contact = text(body.contact, 200);
  if (permissionRef.length < 3 || permissionRef.length > 300) return { error: 'Say where the written permission is kept.' };
  if (contact.length < 3 || contact.length > 200) return { error: 'Name the operator’s contact.' };
  const ttlMinutes = Number(body.ttlMinutes);
  if (!Number.isInteger(ttlMinutes) || ttlMinutes < 30 || ttlMinutes > 20160) return { error: 'Expire observations after 30 minutes to 14 days.' };
  let feedUrl: string | null = null, refreshMinutes: number | null = null;
  if (kind === 'FEED') {
    feedUrl = text(body.feedUrl, 2000);
    try {
      const url = new URL(feedUrl);
      if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new Error();
      feedUrl = url.href;
    } catch { return { error: 'Use the feed’s https address.' }; }
    refreshMinutes = Number(body.refreshMinutes);
    if (!Number.isInteger(refreshMinutes) || refreshMinutes < 30 || refreshMinutes > 10080) return { error: 'Use the permitted refresh: 30 minutes to 7 days.' };
  }
  const map = parseStatusMap(typeof body.statusMap === 'string' ? body.statusMap : '');
  if ('error' in map) return map;
  const timeZone = text(body.timeZone, 64) || 'America/Denver';
  if (!validTimeZone(timeZone)) return { error: 'Use an IANA time zone such as America/Denver.' };
  const camps = [...new Set((Array.isArray(body.camps) ? body.camps : typeof body.camps === 'string' ? body.camps.split(/[\s,]+/) : [])
    .filter((c): c is string => typeof c === 'string').map((c) => c.trim()).filter(Boolean))];
  if (!camps.length || camps.length > 50) return { error: 'Bind the source to 1–50 listings by camp ID.' };
  return { value: { name, kind, authoritative: body.authoritative === true, feedUrl, refreshMinutes, ttlMinutes, statusMap: map.value, timeZone, permissionRef, contact, camps } };
}
