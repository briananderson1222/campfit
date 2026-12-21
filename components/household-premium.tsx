'use client';

import Link from 'next/link';
import { Bell, BellRing, CalendarPlus, CalendarSearch, CalendarX, Search, Sparkles, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { growth } from '@/components/growth';
import { AvailabilityChip } from '@/components/session-availability';
import { ORDINAL, dateLabel } from './household-grid';
import { clock, type Camper, type PlanOption } from '@/lib/household-plan';
import { optionName, weekEnd, type Alternative, type HouseholdFixes, type Signals } from '@/lib/household-premium';
import { useLang } from '@/lib/i18n/lang-context';
import type { Lang } from '@/lib/i18n/translations';
import { AVAILABILITY_COPY } from '@/lib/session-availability';

const COPY = {
  en: {
    title: 'Fill the gaps',
    badge: 'Premium',
    intro: 'Your saved sessions that fit each open week, best first.',
    days: (n: number) => `${n} open ${n === 1 ? 'day' : 'days'}`,
    camper: (n: number) => `Camper ${n}`,
    plan: (n: number) => `Plan for Camper ${n}`,
    fills: (n: number, of: number) => (n === of ? 'Fills every open day' : `Fills ${n} of ${of}`),
    hoursUnknown: 'hours not listed',
    clash: 'overlaps a planned session',
    ageUnknown: 'check age or grade requirements',
    current: { WAITLISTED: 'on your waitlist', BACKUP: 'your backup' },
    none: 'No saved session fits this week.',
    noneMany: (n: number) => `No saved session fits these ${n} weeks`,
    showWeek: (camper: number, dates: string, days: number) => `Show day: Camper ${camper}, ${dates}, ${days} open ${days === 1 ? 'day' : 'days'}`,
    find: 'Find camps',
    clashes: 'Conflicts',
    overlap: (n: number, names: string) => `Camper ${n}: ${names}`,
    pickup: (campers: number[], time: string) => `Campers ${campers.join(' & ')}: pickups at different camps around ${time}`,
    show: 'Show day',
    watchAll: (n: number) => `Watch ${n} full ${n === 1 ? 'session' : 'sessions'}`,
    watching: 'Watching',
    watch: 'Watch',
    watched: (n: number) => `Watching ${n}. Manage at Alerts.`,
    alerts: 'Alerts',
    failed: 'Couldn’t start alerts. Try again.',
    untracked: 'Not tracked',
    teaser: 'Premium shows the best saved session for each open week and conflict, and watches full ones for you in one click.',
    alertsTeaser: 'Premium watches every full session in your household plan in one click.',
    see: 'See Premium',
  },
  es: {
    title: 'Cubrir los huecos',
    badge: 'Premium',
    intro: 'Tus sesiones guardadas que encajan en cada semana abierta, la mejor primero.',
    days: (n: number) => `${n} ${n === 1 ? 'día abierto' : 'días abiertos'}`,
    camper: (n: number) => `Campista ${n}`,
    plan: (n: number) => `Planear para Campista ${n}`,
    fills: (n: number, of: number) => (n === of ? 'Cubre todos los días abiertos' : `Cubre ${n} de ${of}`),
    hoursUnknown: 'horario no publicado',
    clash: 'se cruza con una sesión planeada',
    ageUnknown: 'revisa los requisitos de edad o grado',
    current: { WAITLISTED: 'en tu lista de espera', BACKUP: 'tu respaldo' },
    none: 'Ninguna sesión guardada encaja esta semana.',
    noneMany: (n: number) => `Ninguna sesión guardada encaja en estas ${n} semanas`,
    showWeek: (camper: number, dates: string, days: number) => `Ver día: Campista ${camper}, ${dates}, ${days} ${days === 1 ? 'día abierto' : 'días abiertos'}`,
    find: 'Buscar campamentos',
    clashes: 'Conflictos',
    overlap: (n: number, names: string) => `Campista ${n}: ${names}`,
    pickup: (campers: number[], time: string) => `Campistas ${campers.join(' y ')}: recogidas en campamentos distintos cerca de las ${time}`,
    show: 'Ver día',
    watchAll: (n: number) => `Seguir ${n} ${n === 1 ? 'sesión llena' : 'sesiones llenas'}`,
    watching: 'Siguiendo',
    watch: 'Seguir',
    watched: (n: number) => `Siguiendo ${n}. Adminístralos en Avisos.`,
    alerts: 'Avisos',
    failed: 'No se pudieron activar los avisos. Inténtalo de nuevo.',
    untracked: 'Sin seguimiento',
    teaser: 'Premium muestra la mejor sesión guardada para cada semana abierta y cada conflicto, y sigue las llenas por ti con un clic.',
    alertsTeaser: 'Premium sigue con un clic todas las sesiones llenas de tu plan familiar.',
    see: 'Ver Premium',
  },
} as const;

/**
 * Free: one line linking to the plan details, in the planner (only when
 * there is something to fix) or on Alerts. Opening it counts a growth step.
 */
export function HouseholdPremiumTeaser({ lang, where = 'planner' }: { lang?: Lang; where?: 'planner' | 'alerts' }) {
  const { lang: current } = useLang();
  const t = COPY[lang ?? current];
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-dashed border-current/30 px-3 py-2 text-sm" data-household-premium="teaser">
      <Sparkles aria-hidden className="w-4 h-4" />
      <span className="flex-1 basis-60">{where === 'alerts' ? t.alertsTeaser : t.teaser}</span>
      <Link href="/premium" prefetch={false} className="font-semibold underline py-1"
        onClick={() => growth(where === 'alerts' ? 'availability_premium' : 'planner_premium')}>{t.see}</Link>
    </p>
  );
}

type Props = {
  fixes: HouseholdFixes;
  signals: Signals;
  lang: Lang;
  busy: boolean;
  find: string;
  onPlan: (camper: Camper, option: PlanOption) => Promise<boolean>;
  onShow: (date: string) => void;
};

/** Premium: open weeks with ranked saved alternatives, conflicts, and one-click reopen alerts. */
export function HouseholdPremium({ fixes, signals, lang, busy, find, onPlan, onShow }: Props) {
  const t = COPY[lang];
  const a = AVAILABILITY_COPY[lang];
  const [watches, setWatches] = useState<Record<string, 'ACTIVE' | 'PAUSED'>>(() =>
    Object.fromEntries(Object.entries(signals).flatMap(([id, s]) => (s.watch ? [[id, s.watch]] : []))));
  const [watching, setWatching] = useState(false);
  const [notice, setNotice] = useState<'' | 'failed' | number>('');
  const pending = fixes.watchable.filter((id) => !watches[id]);
  const short = (d: string) => dateLabel(d, lang, { month: 'short', day: 'numeric' });
  const withFit = fixes.open.filter((w) => w.alternatives.length);
  const noFit = fixes.open.filter((w) => !w.alternatives.length);

  // Usage counts carry only the event name: no family, camper, camp or session (components/growth.tsx).
  async function watch(sessions: string[]) {
    setWatching(true);
    setNotice('');
    growth('bulk_watch_started');
    try {
      const res = await fetch('/api/household/watches', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessions }) });
      const body = await res.json().catch(() => null) as { results?: Record<string, string> } | null;
      if (!res.ok || !body?.results) throw new Error();
      const started = Object.entries(body.results).filter(([, s]) => s === 'ACTIVE' || s === 'PAUSED') as [string, 'ACTIVE' | 'PAUSED'][];
      setWatches((w) => ({ ...w, ...Object.fromEntries(started) }));
      if (!started.length) throw new Error();
      setNotice(started.length);
      growth('bulk_watch_success');
    } catch {
      setNotice('failed');
      growth('bulk_watch_error');
    } finally {
      setWatching(false);
    }
  }

  const note = (alt: Alternative, days: number) => [
    t.fills(alt.fills.length, days),
    alt.fit === 'hours-unknown' && t.hoursUnknown,
    alt.clash && t.clash,
    alt.eligible === 'unknown' && t.ageUnknown,
    alt.current && t.current[alt.current],
  ].filter(Boolean).join(' · ');

  return (
    <section aria-labelledby="hh-premium" className="glass-panel p-4 space-y-3 text-sm" data-household-premium="on">
      <header className="flex flex-wrap items-center gap-2">
        <Sparkles aria-hidden className="w-4 h-4" />
        <h2 id="hh-premium" className="font-display text-lg font-bold">{t.title}</h2>
        <span className="rounded-full border border-current/30 px-2 py-0.5 text-xs font-semibold">{t.badge}</span>
        {pending.length > 0 && (
          <button type="button" className="btn-secondary text-xs ml-auto" disabled={watching} onClick={() => watch(pending)}>
            <Bell aria-hidden className="w-4 h-4" /> {t.watchAll(pending.length)}
          </button>
        )}
      </header>
      <p className="text-xs">{t.intro}</p>
      {pending.length > 0 && <p className="text-[11px]">{a.noGuarantee}</p>}
      {notice !== '' && (
        <p role="status" className="text-xs font-semibold">
          {notice === 'failed' ? t.failed : <>{t.watched(notice)} <Link className="underline" prefetch={false} href="/alerts">{t.alerts}</Link></>}
        </p>
      )}

      <ul className="space-y-3">
        {withFit.map((w) => (
          <li key={w.camper.id + w.week} className="border-t border-current/15 pt-2 space-y-1.5">
            <p className="flex flex-wrap items-center gap-2 font-semibold">
              <span aria-hidden className={ORDINAL}>{w.camper.ordinal}</span>
              <span className="sr-only">{t.camper(w.camper.ordinal)},</span>
              {short(w.week)}–{short(weekEnd(w.week))}
              <span className="font-normal">✕ {t.days(w.days.length)}</span>
              <button type="button" className="inline-flex items-center gap-1 underline text-xs font-normal py-1" onClick={() => onShow(w.days[0])}>
                <CalendarSearch aria-hidden className="w-3.5 h-3.5" />{t.show}
              </button>
            </p>
            {w.alternatives.map((alt) => {
              const id = alt.option.session.id;
              const state = watches[id];
              const canWatch = alt.signal?.watchable && (alt.signal.kind === 'full' || alt.signal.kind === 'waitlist');
              return (
                <div key={alt.option.save + id} className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-7 wrap-anywhere" data-alternative={id}>
                  <div className="flex-1 basis-56 min-w-0">
                    <p className="font-medium">{optionName(alt.option)} <span className="text-xs font-normal">{short(alt.option.session.startDate)}{alt.option.session.endDate && alt.option.session.endDate !== alt.option.session.startDate ? `–${short(alt.option.session.endDate)}` : ''}</span></p>
                    <p className="text-xs">{note(alt, w.days.length)}</p>
                  </div>
                  {alt.signal ? <AvailabilityChip kind={alt.signal.kind} label={a[alt.signal.kind]} /> : <span className="text-xs">{t.untracked}</span>}
                  {canWatch && (state
                    ? <Link href="/alerts" prefetch={false} className="inline-flex items-center gap-1 text-xs font-semibold underline py-1"><BellRing aria-hidden className="w-3.5 h-3.5" /> {state === 'ACTIVE' ? t.watching : a.paused}</Link>
                    : <button type="button" className="btn-secondary text-xs" disabled={watching} onClick={() => watch([id])}
                        aria-label={`${t.watch}: ${optionName(alt.option)}`}><Bell aria-hidden className="w-3.5 h-3.5" /> {t.watch}</button>)}
                  <button type="button" className="btn-secondary text-xs" disabled={busy}
                    onClick={async () => { if (await onPlan(w.camper, alt.option)) growth('planner_suggestion_used'); }}
                    aria-label={`${t.plan(w.camper.ordinal)}: ${optionName(alt.option)}`}>
                    <CalendarPlus aria-hidden className="w-3.5 h-3.5" /> {t.plan(w.camper.ordinal)}
                  </button>
                </div>
              );
            })}
          </li>
        ))}
      </ul>

      {/* Weeks with nothing saved that fits: one row of week chips (each opens its day) and one Find camps link. */}
      {noFit.length > 0 && (
        <div className="border-t border-current/15 pt-2 space-y-2" data-household-nofit>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <CalendarX aria-hidden className="w-4 h-4 shrink-0" />
            <span className="font-semibold flex-1 basis-40">{noFit.length === 1 ? t.none : t.noneMany(noFit.length)}</span>
            <Link className="inline-flex items-center gap-1 font-semibold underline py-1" prefetch={false} href={find}>
              <Search aria-hidden className="w-3.5 h-3.5" />{t.find}
            </Link>
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {noFit.map((w) => {
              const dates = `${short(w.week)}–${short(weekEnd(w.week))}`;
              return (
                <li key={w.camper.id + w.week}>
                  <button type="button" onClick={() => onShow(w.days[0])} aria-label={t.showWeek(w.camper.ordinal, dates, w.days.length)}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-current/25 px-2.5 text-xs hover:bg-current/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                    <span aria-hidden className={ORDINAL}>{w.camper.ordinal}</span>
                    <span aria-hidden>{dates}</span>
                    <span aria-hidden className="font-semibold">✕{w.days.length}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {fixes.clashes.length > 0 && (
        <div className="border-t border-current/15 pt-2 space-y-1">
          <h3 className="font-semibold flex items-center gap-1"><TriangleAlert aria-hidden className="w-4 h-4" /> {t.clashes} · {fixes.clashes.length}</h3>
          <ul className="space-y-1">
            {fixes.clashes.map((c, i) => (
              <li key={i} className="flex flex-wrap items-center gap-x-2 text-xs">
                <span className="font-semibold">{dateLabel(c.date, lang, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
                <span className="flex-1 basis-48">{c.kind === 'overlap' ? t.overlap(c.camper.ordinal, c.names.join(' + ')) : t.pickup(c.campers, clock(c.time))}</span>
                <button type="button" className="underline py-1" onClick={() => { onShow(c.date); growth('planner_conflict_opened'); }}>{t.show}</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
