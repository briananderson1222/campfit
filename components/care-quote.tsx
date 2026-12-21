"use client";

/**
 * The cost of a full workday, wherever families decide (roadmap G,
 * docs/care-quotes.md): camp detail, comparison and Saved. One calculation
 * (lib/care-quote.ts), one set of hours kept in the family's browser.
 *
 * Order on every surface: an unmet pickup or drop-off first, then the known
 * subtotal, then the itemized breakdown behind a disclosure.
 */
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, Clock, ExternalLink, HelpCircle } from "lucide-react";
import { safeExternalHref } from "@/lib/admin/safe-url";
import {
  CARE_REQUEST_KEY, DEFAULT_CARE_REQUEST, careChips, rulesForSession, clockLabel, durationLabel, fromHhmm, hhmm, parseCareRequest, quoteBasket,
  quoteSession, serializeCareRequest,
  type CareChip, type CareQuote, type CareRequest, type CareRules, type QuoteDay, type QuoteLine, type QuotePricing,
  type CareQuoteListing, type QuoteSession, type Unresolved, type Weekday,
} from "@/lib/care-quote";
import { useLang } from "@/lib/i18n/lang-context";
import { cn } from "@/lib/utils";

type Lang = "en" | "es";

// ── words ──────────────────────────────────────────────────────────────────

const WORDS = {
  en: {
    title: "Cost for your hours", dropOff: "Drop-off", pickUp: "Pickup", extras: "Include optional extras", days: "Days",
    complete: "Price complete", partial: "Price incomplete", none: "No price yet", knownSoFar: "known so far", total: "total",
    dueAtSignup: "due at signup", deposit: "deposit", breakdown: "What’s included", session: "Session",
    pickupGap: (m: string, t: string) => `${m} pickup gap · care ends ${t}`,
    dropOffGap: (m: string, t: string) => `${m} drop-off gap · care starts ${t}`,
    midGap: (m: string) => `${m} uncovered during the day`,
    closed: "Closed", unknownHours: "Hours not listed", camp: "Camp", care: "Care", gap: "Gap",
    counted: "already counted", unknown: "unknown", optional: "optional, not added", confirm: "confirm with provider",
    member: "Are you a member?", resident: "Are you a resident?", yes: "Yes", no: "No",
    source: "Provider’s fees", checked: (d: string) => `checked ${d}`, preview: "Staff preview",
    note: "An estimate for one camper from the provider’s published fees. Confirm with the provider before you register.",
    noRules: "Fees not reviewed yet: tuition only.",
    chip: { "works-with-care": "Works with paid care", "fits-hours": "Fits your hours", "pickup-gap": "Pickup gap", "check-fees": "Check fees" } as Record<CareChip, string>,
    reason: {
      "session-archived": "This session was removed", "tuition-unknown": "Tuition unclear", "fees-not-reviewed": "Other fees not reviewed",
      "fee-amount-unknown": "A fee amount is unknown", "care-cost-unknown": "Care cost unknown on some days",
      "care-availability-unknown": "Care availability unclear", "hours-unknown": "Hours not listed",
      "ask-membership": "Price depends on membership", "ask-residency": "Price depends on residency",
      "confirm-short-week": "Short week: confirm the weekly rate",
    } as Record<Unresolved, string>,
    unit: { PER_DAY: "day", PER_WEEK: "week", PER_SESSION: "session", PER_CHILD_SEASON: "season", PER_CALENDAR_YEAR: "year", PER_HOUSEHOLD: "household", TUITION: "" },
    tuition: "Tuition", plan: "Full-day cost of your plan", notQuoted: (n: number) => `${n} planned ${n === 1 ? "session isn’t" : "sessions aren’t"} quoted yet.`,
    weekdays: ["M", "T", "W", "T", "F", "S", "S"], weekdayNames: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
  },
  es: {
    title: "Costo para tu horario", dropOff: "Entrega", pickUp: "Recogida", extras: "Incluir extras opcionales", days: "Días",
    complete: "Precio completo", partial: "Precio incompleto", none: "Sin precio aún", knownSoFar: "conocido hasta ahora", total: "total",
    dueAtSignup: "al inscribirse", deposit: "depósito", breakdown: "Qué incluye", session: "Sesión",
    pickupGap: (m: string, t: string) => `${m} sin cubrir a la recogida · el cuidado termina a las ${t}`,
    dropOffGap: (m: string, t: string) => `${m} sin cubrir a la entrega · el cuidado empieza a las ${t}`,
    midGap: (m: string) => `${m} sin cubrir durante el día`,
    closed: "Cerrado", unknownHours: "Horario no publicado", camp: "Campamento", care: "Cuidado", gap: "Sin cubrir",
    counted: "ya contado", unknown: "desconocido", optional: "opcional, no sumado", confirm: "confirmar con el proveedor",
    member: "¿Eres miembro?", resident: "¿Eres residente?", yes: "Sí", no: "No",
    source: "Tarifas del proveedor", checked: (d: string) => `revisado ${d}`, preview: "Vista previa del personal",
    note: "Un estimado para un niño según las tarifas publicadas. Confirma con el proveedor antes de inscribirte.",
    noRules: "Tarifas aún no revisadas: solo la matrícula.",
    chip: { "works-with-care": "Funciona con cuidado pagado", "fits-hours": "Cubre tu horario", "pickup-gap": "Hueco a la recogida", "check-fees": "Revisar tarifas" } as Record<CareChip, string>,
    reason: {
      "session-archived": "Esta sesión se eliminó", "tuition-unknown": "Matrícula poco clara", "fees-not-reviewed": "Otras tarifas sin revisar",
      "fee-amount-unknown": "Falta el monto de una tarifa", "care-cost-unknown": "Costo del cuidado desconocido algunos días",
      "care-availability-unknown": "Disponibilidad del cuidado poco clara", "hours-unknown": "Horario no publicado",
      "ask-membership": "El precio depende de la membresía", "ask-residency": "El precio depende de la residencia",
      "confirm-short-week": "Semana corta: confirma la tarifa semanal",
    } as Record<Unresolved, string>,
    unit: { PER_DAY: "día", PER_WEEK: "semana", PER_SESSION: "sesión", PER_CHILD_SEASON: "temporada", PER_CALENDAR_YEAR: "año", PER_HOUSEHOLD: "familia", TUITION: "" },
    tuition: "Matrícula", plan: "Costo de día completo de tu plan", notQuoted: (n: number) => `${n} ${n === 1 ? "sesión planeada aún no tiene" : "sesiones planeadas aún no tienen"} estimado.`,
    weekdays: ["L", "M", "X", "J", "V", "S", "D"], weekdayNames: ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"],
  },
};

function useCareLang(): Lang {
  // Admin previews can render outside the site's language provider.
  try { return useLang().lang; } catch { return "en"; }
}
const money = (cents: number, lang: Lang) =>
  new Intl.NumberFormat(lang === "es" ? "es-US" : "en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(cents / 100);
const shortDate = (date: string, lang: Lang) =>
  new Intl.DateTimeFormat(lang === "es" ? "es-US" : "en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

// ── the family's hours, shared across pages and tabs ─────────────────────────

const SAME_TAB = "campfit:care-request";

export function useCareRequest(): [CareRequest, (next: CareRequest) => void] {
  const [request, setRequest] = useState<CareRequest>(DEFAULT_CARE_REQUEST);
  useEffect(() => {
    const load = () => {
      let raw: string | null = null;
      try { raw = window.localStorage.getItem(CARE_REQUEST_KEY); } catch { /* storage blocked: defaults */ }
      setRequest(parseCareRequest(raw));
    };
    load();
    const onStorage = (event: StorageEvent) => { if (event.key === CARE_REQUEST_KEY || event.key === null) load(); };
    window.addEventListener("storage", onStorage);
    window.addEventListener(SAME_TAB, load);
    return () => { window.removeEventListener("storage", onStorage); window.removeEventListener(SAME_TAB, load); };
  }, []);
  const update = useCallback((next: CareRequest) => {
    setRequest(next);
    try { window.localStorage.setItem(CARE_REQUEST_KEY, serializeCareRequest(next)); } catch { /* lasts for this visit */ }
    window.dispatchEvent(new Event(SAME_TAB));
  }, []);
  return [request, update];
}

/** Drop-off, pickup, weekdays and extras: one compact row. Native time inputs bring up the phone's time keyboard. */
export function CareRequestControls({ request, onChange }: { request: CareRequest; onChange: (next: CareRequest) => void }) {
  const lang = useCareLang();
  const w = WORDS[lang];
  const id = useId();
  const setTime = (key: "dropOff" | "pickUp", value: string) => {
    const minutes = fromHhmm(value);
    if (minutes === null) return;
    const next = { ...request, [key]: minutes };
    if (next.dropOff < next.pickUp) onChange(next);
  };
  const toggleDay = (day: Weekday) => {
    const days = request.weekdays.includes(day) ? request.weekdays.filter((d) => d !== day) : [...request.weekdays, day].sort() as Weekday[];
    if (days.length) onChange({ ...request, weekdays: days });
  };
  const field = "input-field min-h-11 w-[7.5rem] px-2 py-1 text-base sm:min-h-9 sm:text-sm";
  return (
    <div className="flex flex-wrap items-end gap-x-3 gap-y-2 text-xs font-semibold text-bark-600 dark:text-cream-200">
      <label htmlFor={`${id}-from`} className="flex flex-col gap-1">
        {w.dropOff}
        <input id={`${id}-from`} type="time" step={900} value={hhmm(request.dropOff)} max={hhmm(request.pickUp - 15)}
          onChange={(e) => setTime("dropOff", e.target.value)} className={field} />
      </label>
      <label htmlFor={`${id}-to`} className="flex flex-col gap-1">
        {w.pickUp}
        <input id={`${id}-to`} type="time" step={900} value={hhmm(request.pickUp)} min={hhmm(request.dropOff + 15)}
          onChange={(e) => setTime("pickUp", e.target.value)} className={field} />
      </label>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1">{w.days}</legend>
        <div className="flex gap-1">
          {([1, 2, 3, 4, 5] as Weekday[]).map((day) => (
            <button key={day} type="button" aria-pressed={request.weekdays.includes(day)} aria-label={w.weekdayNames[day - 1]}
              onClick={() => toggleDay(day)}
              className={cn("grid size-11 place-items-center rounded-lg border text-sm font-bold transition-colors sm:size-9",
                request.weekdays.includes(day)
                  ? "border-pine-500 bg-pine-500 text-white dark:border-pine-300 dark:bg-pine-300 dark:text-pine-900"
                  : "border-pine-200 bg-transparent text-bark-500 line-through decoration-2 dark:border-pine-700 dark:text-cream-400")}>
              {w.weekdays[day - 1]}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="flex min-h-11 items-center gap-2 font-normal sm:min-h-9">
        <input type="checkbox" checked={request.includeOptional} onChange={(e) => onChange({ ...request, includeOptional: e.target.checked })}
          className="h-5 w-5 accent-pine-600" />
        {w.extras}
      </label>
    </div>
  );
}

// ── the visual ─────────────────────────────────────────────────────────────

const pct = (m: number, from: number, span: number) => `${((m - from) / span) * 100}%`;
const HATCH = { backgroundImage: "repeating-linear-gradient(135deg, currentColor 0 3px, transparent 3px 7px)" };

/** One day: camp hours, care, and any requested time left uncovered. Text says the same for screen readers. */
export function TimeBar({ day, request, label }: { day: QuoteDay; request: CareRequest; label?: string }) {
  const lang = useCareLang();
  const w = WORDS[lang];
  const ends = [request.dropOff, request.pickUp, ...day.segments.flatMap((s) => [s.start, s.end])];
  const from = Math.min(7 * 60, Math.floor((Math.min(...ends) - 30) / 60) * 60);
  const to = Math.max(18 * 60, Math.ceil((Math.max(...ends) + 30) / 60) * 60);
  const span = to - from;
  const gaps = day.gaps.map((g) => `${clockLabel(g.start, lang)}–${clockLabel(g.end, lang)}`).join(", ");
  const spoken = day.status === "closed" ? w.closed
    : day.status === "unknown" && !day.segments.length ? w.unknownHours
    : [...day.segments.map((s) => `${s.kind === "REGULAR" ? w.camp : w.care} ${clockLabel(s.start, lang)}–${clockLabel(s.end, lang)}`),
      gaps && `${w.gap} ${gaps}`].filter(Boolean).join(". ");
  return (
    <div className="min-w-0">
      {label && <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-bark-500 dark:text-cream-300">{label}</p>}
      <div className="relative h-6 overflow-hidden rounded-md bg-cream-300/70 dark:bg-bark-600/70" role="img" aria-label={spoken}>
        {day.status !== "closed" && day.segments.filter((s) => s.kind !== "REGULAR").map((s, i) => (
          <span key={`c${i}`} className="absolute inset-y-0 bg-pine-200 dark:bg-pine-400/60" style={{ left: pct(s.start, from, span), width: pct(s.end + from - s.start, from, span) }} />
        ))}
        {day.segments.filter((s) => s.kind === "REGULAR").map((s, i) => (
          <span key={`r${i}`} className="absolute inset-y-0 bg-pine-500 dark:bg-pine-300" style={{ left: pct(s.start, from, span), width: pct(s.end + from - s.start, from, span) }} />
        ))}
        {(day.status === "gap" || day.status === "closed" || (day.status === "unknown" && day.segments.length > 0)) && day.gaps.map((g, i) => (
          <span key={`g${i}`} className={cn("absolute inset-y-0", day.status === "unknown" ? "text-amber-400/80" : "text-terracotta-400")}
            style={{ left: pct(g.start, from, span), width: pct(g.end + from - g.start, from, span), ...HATCH }} />
        ))}
        {/* The family's window: outlined so it reads without color. */}
        <span className="pointer-events-none absolute inset-y-0 rounded-sm border-2 border-bark-700 dark:border-cream-100"
          style={{ left: pct(request.dropOff, from, span), width: pct(request.pickUp + from - request.dropOff, from, span) }} />
        {day.status === "closed" && <span className="absolute inset-0 grid place-items-center text-[11px] font-bold uppercase text-bark-700 dark:text-cream-100">{w.closed}</span>}
      </div>
      <div className="relative mt-0.5 h-4 text-[10px] tabular-nums text-bark-500 dark:text-cream-300" aria-hidden>
        <span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: pct(request.dropOff, from, span) }}>{clockLabel(request.dropOff, lang)}</span>
        <span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: pct(request.pickUp, from, span) }}>{clockLabel(request.pickUp, lang)}</span>
      </div>
    </div>
  );
}

/** Days that look the same share one bar. Closed days and a differing day get their own, labelled with dates. */
function dayGroups(quote: CareQuote) {
  const groups = new Map<string, QuoteDay[]>();
  for (const d of quote.days) {
    const key = JSON.stringify([d.status, d.segments.map((s) => [s.start, s.end, s.kind]), d.gaps]);
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length);
}

// ── the summary ────────────────────────────────────────────────────────────

const STATUS_TONE = {
  complete: "bg-pine-50 text-pine-700 dark:bg-pine-900/40 dark:text-pine-200",
  /** Every charge known, but the hours are not all covered: no green tick beside a gap. */
  completeWithGap: "bg-cream-200 text-bark-700 dark:bg-bark-600 dark:text-cream-100",
  partial: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  none: "bg-cream-200 text-bark-700 dark:bg-bark-600 dark:text-cream-100",
};

/**
 * Whether the price is complete: about cost only. Coverage is the gap callout
 * and the time bar. The tick appears only when the hours are covered too.
 */
export function PriceBadge({ status, covered }: { status: CareQuote["status"]; covered: boolean }) {
  const w = WORDS[useCareLang()];
  if (status === "complete") {
    return <span className={cn("badge normal-case", STATUS_TONE[covered ? "complete" : "completeWithGap"])}>{covered ? `✓ ${w.complete}` : w.complete}</span>;
  }
  return <span className={cn("badge normal-case", STATUS_TONE[status])}>{status === "partial" ? `${w.partial} · ${w.knownSoFar}` : w.none}</span>;
}

export function GapCallout({ quote, request }: { quote: CareQuote; request: CareRequest }) {
  const lang = useCareLang();
  const w = WORDS[lang];
  const lines: string[] = [];
  const careEnd = Math.min(...quote.days.filter((d) => d.status !== "closed" && d.segments.length).map((d) => Math.max(...d.segments.map((s) => s.end))));
  const careStart = Math.max(...quote.days.filter((d) => d.status !== "closed" && d.segments.length).map((d) => Math.min(...d.segments.map((s) => s.start))));
  if (quote.pickupGap > 0 && Number.isFinite(careEnd)) lines.push(w.pickupGap(durationLabel(quote.pickupGap, lang), clockLabel(careEnd, lang)));
  if (quote.dropOffGap > 0 && Number.isFinite(careStart)) lines.push(w.dropOffGap(durationLabel(quote.dropOffGap, lang), clockLabel(careStart, lang)));
  const mid = Math.max(0, ...quote.days.filter((d) => d.status === "gap").map((d) =>
    d.gaps.filter((g) => g.start !== request.dropOff && g.end !== request.pickUp).reduce((n, g) => n + g.end - g.start, 0)));
  if (mid > 0) lines.push(w.midGap(durationLabel(mid, lang)));
  const closed = quote.days.filter((d) => d.status === "closed");
  if (closed.length) lines.push(`${w.closed} ${closed.slice(0, 3).map((d) => shortDate(d.date, lang)).join(", ")}${closed.length > 3 ? ` +${closed.length - 3}` : ""}`);
  if (!lines.length) return null;
  return (
    <p role="status" className="flex items-start gap-2 rounded-xl bg-terracotta-50 px-3 py-2 text-sm font-bold text-terracotta-600 dark:bg-terracotta-600/20 dark:text-terracotta-200">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>{lines.join(" · ")}</span>
    </p>
  );
}

function lineAmount(line: QuoteLine, lang: Lang) {
  const w = WORDS[lang];
  if (line.status === "counted") return <span className="text-bark-400 dark:text-cream-400">{w.counted}</span>;
  if (line.status === "unknown") return <span className="font-semibold text-amber-800 dark:text-amber-200">? {w.unknown}</span>;
  if (line.status === "ask") return <span className="text-amber-800 dark:text-amber-200">?</span>;
  const amount = line.cents === null ? "?" : money(line.cents, lang);
  if (line.status === "optional") return <span className="text-bark-400 line-through dark:text-cream-400" title={w.optional}>{amount}</span>;
  return <span className="tabular-nums">{amount}</span>;
}

function lineDetail(line: QuoteLine, lang: Lang) {
  const w = WORDS[lang];
  const parts: string[] = [];
  if (line.unitCents !== null && line.quantity > 1) parts.push(`${line.quantity} × ${money(line.unitCents, lang)}`);
  else if (line.unit !== "TUITION" && line.status !== "ask") parts.push(`/${w.unit[line.unit]}`);
  if (line.status === "confirm") parts.push(w.confirm);
  if (line.status === "optional") parts.push(w.optional);
  if (line.deposit) parts.push(`${w.deposit} · ${w.dueAtSignup}`);
  return parts.join(" · ");
}

export function QuoteSummary({ quote, request, onRequest, compact = false }: {
  quote: CareQuote; request: CareRequest; onRequest?: (next: CareRequest) => void; compact?: boolean;
}) {
  const lang = useCareLang();
  const w = WORDS[lang];
  const groups = dayGroups(quote);
  const source = quote.evidence && safeExternalHref(quote.evidence.sourceUrl);
  const asks = (["ask-membership", "ask-residency"] as const).filter((a) => quote.unresolved.includes(a));
  const reasons = quote.unresolved.filter((r) => !asks.includes(r as never));
  const costLines = quote.lines.filter((l) => !l.deposit);
  const deposits = quote.lines.filter((l) => l.deposit);
  return (
    <div className="space-y-2">
      <GapCallout quote={quote} request={request} />
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-display text-2xl font-extrabold tabular-nums text-bark-700 dark:text-cream-100">
          {quote.status === "none" ? "—" : money(quote.knownCents, lang)}
        </span>
        <PriceBadge status={quote.status} covered={quote.coverage === "full"} />
        {quote.dueAtSignupCents > 0 && (
          <span className="text-xs text-bark-500 dark:text-cream-300">+ {money(quote.dueAtSignupCents, lang)} {w.dueAtSignup}</span>
        )}
      </div>
      <div className={cn("grid gap-1.5", groups.length > 1 && !compact && "sm:grid-cols-2")}>
        {groups.slice(0, compact ? 1 : 3).map((days) => (
          <TimeBar key={days[0].date} day={days[0]} request={request}
            label={groups.length > 1 ? `${days.slice(0, 3).map((d) => shortDate(d.date, lang)).join(", ")}${days.length > 3 ? ` +${days.length - 3}` : ""}` : undefined} />
        ))}
      </div>
      {onRequest && asks.map((a) => (
        <div key={a} className="flex flex-wrap items-center gap-2 text-sm">
          <HelpCircle className="h-4 w-4 text-amber-700 dark:text-amber-200" aria-hidden />
          <span>{a === "ask-membership" ? w.member : w.resident}</span>
          {[true, false].map((v) => (
            <button key={String(v)} type="button" onClick={() => onRequest({ ...request, [a === "ask-membership" ? "member" : "resident"]: v })}
              className="btn-secondary min-h-11 px-3 py-1 text-xs sm:min-h-8">{v ? w.yes : w.no}</button>
          ))}
        </div>
      ))}
      {reasons.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={w.partial}>
          {reasons.map((r) => (
            <li key={r} className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
              <HelpCircle className="h-3 w-3" aria-hidden />{w.reason[r]}
            </li>
          ))}
        </ul>
      )}
      <details className="group text-sm">
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 font-semibold text-pine-700 dark:text-pine-200 sm:min-h-8">
          <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />{w.breakdown}
        </summary>
        <dl className="mt-1 divide-y divide-pine-200/50 dark:divide-pine-700/50">
          {[...costLines, ...deposits].map((line) => (
            <div key={line.key} className="flex items-baseline justify-between gap-3 py-1.5">
              <dt className="min-w-0">
                <span className="text-bark-700 dark:text-cream-100">{line.role === "TUITION" ? w.tuition : line.label}</span>
                {lineDetail(line, lang) && <span className="block text-xs text-bark-500 dark:text-cream-300">{lineDetail(line, lang)}</span>}
              </dt>
              <dd className="shrink-0 text-right">{lineAmount(line, lang)}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-xs text-bark-500 dark:text-cream-300">
          {quote.evidence ? (
            <>
              {source ? <a href={source} target="_blank" rel="noopener noreferrer" className="underline">{w.source}<ExternalLink className="ml-0.5 inline h-3 w-3" aria-hidden /></a> : w.source}
              {" · "}{w.checked(shortDate(quote.evidence.reviewedOn, lang))}
            </>
          ) : w.noRules}
          {" "}{w.note}
        </p>
      </details>
    </div>
  );
}

export function CareChips({ quote }: { quote: CareQuote }) {
  const lang = useCareLang();
  const tone: Record<CareChip, string> = {
    "works-with-care": "bg-pine-50 text-pine-700 dark:bg-pine-900/40 dark:text-pine-200",
    "fits-hours": "bg-pine-50 text-pine-700 dark:bg-pine-900/40 dark:text-pine-200",
    "pickup-gap": "bg-terracotta-50 text-terracotta-600 dark:bg-terracotta-600/20 dark:text-terracotta-200",
    "check-fees": "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  };
  const icon: Record<CareChip, string> = { "works-with-care": "✓", "fits-hours": "✓", "pickup-gap": "!", "check-fees": "?" };
  return (
    <span className="inline-flex flex-wrap gap-1">
      {careChips(quote).map((chip) => (
        <span key={chip} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold", tone[chip])}>
          <span aria-hidden>{icon[chip]}</span>{WORDS[lang].chip[chip]}
        </span>
      ))}
    </span>
  );
}

// ── surfaces ───────────────────────────────────────────────────────────────

const rulesFor = rulesForSession;

const sessionName = (s: QuoteSession & { label?: string }, lang: Lang) =>
  `${s.label?.trim() ? `${s.label.trim()} · ` : ""}${shortDate(s.startDate, lang)}${s.endDate && s.endDate !== s.startDate ? `–${shortDate(s.endDate, lang)}` : ""}`;

function defaultSession(sessions: QuoteSession[], today: string) {
  return [...sessions].sort((a, b) => a.startDate.localeCompare(b.startDate)).find((s) => s.startDate >= today) ?? sessions[0];
}

/** Camp detail: one session at the family's hours. */
export function CareQuotePanel({ campId, sessions, pricing, listing, today }: {
  campId: string; sessions: QuoteSession[]; pricing: QuotePricing[]; listing: CareQuoteListing; today: string;
}) {
  const lang = useCareLang();
  const w = WORDS[lang];
  const heading = useId();
  const [request, setRequest] = useCareRequest();
  const [sessionId, setSessionId] = useState(() => defaultSession(sessions, today)?.id ?? "");
  const session = sessions.find((s) => s.id === sessionId) ?? sessions[0];
  const quote = useMemo(() => session && quoteSession({ campId, pricing, session, rules: rulesFor(listing, session), request }),
    [campId, pricing, session, listing, request]);
  if (!session || !quote) return null;
  return (
    <section className="glass-panel space-y-3 p-5 sm:p-6" aria-labelledby={heading} id="care-quote">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={heading} className="flex items-center gap-2 font-display text-lg font-bold text-bark-700 dark:text-cream-100">
          <Clock className="h-5 w-5 text-pine-500" aria-hidden />{w.title}
        </h2>
        {listing.preview && <span className="badge bg-bark-700 text-cream-100 normal-case">{w.preview}</span>}
      </div>
      <CareRequestControls request={request} onChange={setRequest} />
      {sessions.length > 1 && (
        <label className="flex flex-col gap-1 text-xs font-semibold text-bark-600 dark:text-cream-200">
          {w.session}
          <select value={session.id} onChange={(e) => setSessionId(e.target.value)} className="input-field min-h-11 max-w-full px-2 text-base sm:min-h-9 sm:w-auto sm:text-sm">
            {sessions.map((s) => <option key={s.id} value={s.id}>{sessionName(s, lang)}</option>)}
          </select>
        </label>
      )}
      <QuoteSummary quote={quote} request={request} onRequest={setRequest} />
    </section>
  );
}

/** Comparison: a controls row, then one cell per camp. */
export function CompareCareRows({ camps, care, today }: {
  camps: { id: string; schedules: QuoteSession[]; pricing: QuotePricing[] }[];
  care: Record<string, CareQuoteListing>;
  today: string;
}) {
  const lang = useCareLang();
  const w = WORDS[lang];
  const [request, setRequest] = useCareRequest();
  if (!camps.some((c) => care[c.id])) return null;
  return (
    <>
      <tr className="border-t border-cream-300/60">
        <td colSpan={camps.length + 2} className="py-3">
          <div className="flex flex-wrap items-end gap-3">
            <span className="flex items-center gap-1.5 self-center text-xs font-semibold uppercase tracking-wide text-bark-400">
              <Clock className="h-3.5 w-3.5 text-pine-500" aria-hidden />{w.title}
            </span>
            <CareRequestControls request={request} onChange={setRequest} />
          </div>
        </td>
      </tr>
      <tr>
        <td className="pr-3 py-3 align-top" />
        {camps.map((camp) => (
          <td key={camp.id} className="px-3 py-3 align-top">
            {care[camp.id] ? <CompareCareCell camp={camp} listing={care[camp.id]} request={request} onRequest={setRequest} today={today} />
              : <span className="text-sm text-bark-300">—</span>}
          </td>
        ))}
      </tr>
    </>
  );
}

function CompareCareCell({ camp, listing, request, onRequest, today }: {
  camp: { id: string; schedules: QuoteSession[]; pricing: QuotePricing[] }; listing: CareQuoteListing; request: CareRequest;
  onRequest: (next: CareRequest) => void; today: string;
}) {
  const lang = useCareLang();
  const [sessionId, setSessionId] = useState(() => defaultSession(camp.schedules, today)?.id ?? "");
  const session = camp.schedules.find((s) => s.id === sessionId) ?? camp.schedules[0];
  const quote = useMemo(() => session && quoteSession({ campId: camp.id, pricing: camp.pricing, session, rules: rulesFor(listing, session), request }),
    [camp, session, listing, request]);
  if (!session || !quote) return <span className="text-sm text-bark-300">—</span>;
  return (
    <div className="min-w-44 space-y-2">
      {camp.schedules.length > 1 ? (
        <select aria-label={WORDS[lang].session} value={session.id} onChange={(e) => setSessionId(e.target.value)}
          className="input-field min-h-11 w-full px-2 text-sm sm:min-h-8 sm:text-xs">
          {camp.schedules.map((s) => <option key={s.id} value={s.id}>{sessionName(s, lang)}</option>)}
        </select>
      ) : <p className="text-xs text-bark-500 dark:text-cream-300">{sessionName(session, lang)}</p>}
      <QuoteSummary quote={quote} request={request} onRequest={onRequest} compact />
    </div>
  );
}

/** Saved: the whole plan at once, so a fee owed once is charged once. */
export function SavedCareCost({ items, care }: {
  items: { camp: { id: string; name: string; pricing: QuotePricing[] }; session: QuoteSession & { label?: string } }[];
  care: Record<string, CareQuoteListing>;
}) {
  const lang = useCareLang();
  const w = WORDS[lang];
  const heading = useId();
  const [request, setRequest] = useCareRequest();
  const quoted = items.filter((i) => care[i.camp.id]);
  const basket = useMemo(() => quoteBasket(quoted.map(({ camp, session }) => ({
    campId: camp.id, pricing: camp.pricing, session, rules: rulesFor(care[camp.id], session),
  })), request), [quoted, care, request]);
  if (!Object.keys(care).length) return null;
  const byId = new Map(quoted.map((i) => [`${i.camp.id}:${i.session.id}`, i]));
  const preview = quoted.some((i) => care[i.camp.id].preview);
  return (
    <section aria-labelledby={heading} className="space-y-3 rounded-xl border border-pine-200/70 p-4 dark:border-pine-700/60" id="saved-care-cost">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={heading} className="flex items-center gap-2 font-display font-bold text-bark-700 dark:text-cream-100">
          <Clock className="h-4 w-4 text-pine-500" aria-hidden />{w.plan}
        </h3>
        {preview && <span className="badge bg-bark-700 text-cream-100 normal-case">{w.preview}</span>}
      </div>
      <CareRequestControls request={request} onChange={setRequest} />
      {quoted.length > 0 && (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1" role="status">
          <span className="font-display text-2xl font-extrabold tabular-nums">{money(basket.knownCents, lang)}</span>
          <PriceBadge status={basket.complete ? "complete" : "partial"} covered={basket.gaps === 0} />
          {basket.dueAtSignupCents > 0 && <span className="text-xs text-bark-500 dark:text-cream-300">+ {money(basket.dueAtSignupCents, lang)} {w.dueAtSignup}</span>}
        </div>
      )}
      <ul className="divide-y divide-pine-200/50 text-sm dark:divide-pine-700/50">
        {basket.quotes.map((quote) => {
          const item = byId.get(`${quote.campId}:${quote.sessionId}`)!;
          return (
            <li key={`${quote.campId}:${quote.sessionId}`} className="space-y-1.5 py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{item.camp.name}
                  <span className="block text-xs font-normal text-bark-500 dark:text-cream-300">{sessionName(item.session, lang)}</span>
                </span>
                <span className="font-display font-bold tabular-nums">{quote.status === "none" ? "—" : money(quote.knownCents, lang)}</span>
              </div>
              <CareChips quote={quote} />
              <details className="text-sm">
                <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1 text-xs font-semibold text-pine-700 dark:text-pine-200 sm:min-h-8">{w.breakdown}</summary>
                <QuoteSummary quote={quote} request={request} onRequest={setRequest} compact />
              </details>
            </li>
          );
        })}
      </ul>
      {items.length > quoted.length && <p className="text-xs text-bark-500 dark:text-cream-300">{w.notQuoted(items.length - quoted.length)}</p>}
    </section>
  );
}
