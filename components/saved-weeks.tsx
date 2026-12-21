"use client";

import { CarePlanner } from "./care-planner";
import { SavedCareCost } from "./care-quote";
import type { CareQuoteListing } from "@/lib/care-quote";
import { conversion } from "./site-metrics";
import { ideasForWeek } from "@/app/dashboard/suggestions";
import Link from "next/link";
import { useMemo, useState } from "react";
import { formatCampDate } from "@/lib/date-format";
import { sessionHours } from "@/lib/public-availability";
import { routes } from "@/lib/routes";
import { scheduledInWeek, STATUS_CONFIG, SUMMER_WEEKS, SUMMER_YEAR, type SavedCamp } from "@/lib/types";
import { summerPlan, sessionEstimate } from "@/lib/summer-plan";
import { formatCurrency } from "@/lib/utils";

export function SavedWeeks({ saves, care }: { saves: SavedCamp[]; care?: Record<string, CareQuoteListing> }) {
  const [selected, setSelected] = useState("");
  const [edits, setEdits] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState("");
  const [error, setError] = useState<boolean | "assigned">(false);
  const options = useMemo(() => saves.flatMap(({camp, selectedSessions}) =>
    camp.schedules.filter(s => SUMMER_WEEKS.some(w => scheduledInWeek({schedules:[s]}, w)))
      .map(session => ({camp, session, pricing: camp.pricing, chosen: edits[session.id] ?? selectedSessions?.includes(session.id)}))), [edits,saves]);
  const plan = useMemo(() => summerPlan(options.filter(item => item.chosen)), [options]);
  const weeks = plan.weeks.map(w => {
    const items = options.filter(o => scheduledInWeek({schedules:[o.session]}, w));
    return {...w, items, camps: new Set(items.map(o => o.camp.id)).size};
  });
  if (!saves.length) return null;
  const first = weeks.find(w => w.camps) ?? weeks[0];
  const active = weeks.find(w => w.start === selected) ?? first;
  const open = weeks.filter(w => !w.count);
  const areas = new Map(saves.map(({camp}) => [camp.communitySlug, camp.displayName]));

  async function toggle(session: string, selected: boolean) {
    setPending(session);
    setError(false);
    try {
      const response = await fetch('/api/saves', { method:'PATCH', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session,selected}) });
      if (response.status === 409) { setError("assigned"); return; }
      if (!response.ok || !(await response.json()).success) throw new Error();
      if(selected) conversion("search_plan");
      setEdits(prev => ({...prev, [session]:selected}));
    } catch { setError(true); }
    finally { setPending(""); }
  }

  return <section aria-labelledby="saved-weeks" className="glass-panel mb-6 p-4 sm:p-6 space-y-4">
    <h2 id="saved-weeks" className="scroll-mt-24 font-display text-xl font-bold">Summer {SUMMER_YEAR} by week</h2>
    <p className="text-sm">Choose sessions for a private plan. It stays separate from plans with friends and doesn’t book a place.</p>
    <div className="grid gap-2 grid-cols-2 sm:grid-cols-3" role="status">
      <div className="plan-stat"><strong>{plan.count}</strong> sessions planned</div>
      <div className="plan-stat"><strong>{open.length}</strong> weeks without a pick</div>
      <div className="plan-stat col-span-2 sm:col-span-1"><strong>{plan.count === plan.unknown ? '—' : formatCurrency(plan.total)}</strong>
        {plan.unknown ? ' estimated · '+plan.unknown+' unpriced' : ' estimated tuition'}</div>
    </div>
    {plan.count > 0 && <a className="btn-secondary text-sm" href="/api/calendar/export?scope=plan" download="campfit-plan.ics">
      Export planned sessions (.ics)
    </a>}
    {plan.count > 0 && <p className="text-sm">Estimate for one camper. Sessions with unclear rates are excluded. Confirm eligibility, fees and discounts.
      {plan.conflicts.size > 0 && <strong className="block mt-1">Check possible overlaps for {plan.conflicts.size} sessions.</strong>}</p>}
    {care && Object.keys(care).length > 0 && <SavedCareCost care={care} items={options.filter(o => o.chosen)} />}
    <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-7 gap-2">
      {weeks.map(w => <button key={w.start} type="button" className="plan-week" aria-pressed={w===active}
        onClick={() => setSelected(w.start)} aria-label={w.label + ', ' + (w.conflict ? 'possible overlap' : w.count ? w.count+' planned' : 'open week')}>
        <span className="font-semibold">{w.label}</span>
        <span className="flex gap-1 my-2" aria-hidden>{w.days.map((day,i) => <span key={i} className={'h-1.5 flex-1 rounded '+(day?'bg-current':'bg-current opacity-20')}/>)}</span>
        {w.conflict ? 'Overlap' : w.count ? w.count+' planned' : 'Open'}
      </button>)}
    </div>
    <p className="text-xs">Bars show Monday through Friday within your picks’ date ranges. Check closures, exact days and hours with the provider.</p>
    <div className="flex flex-wrap gap-3 items-center">
      <select aria-label="Week to compare" className="input-field max-w-full sm:w-auto" value={active.start} onChange={e => setSelected(e.target.value)}>
        {weeks.map(w => <option key={w.start} value={w.start}>{w.label} · {w.camps} {w.camps===1?'camp':'camps'}</option>)}
      </select>
      {[...areas].map(([slug,name]) => <Link key={slug} prefetch={false} className="underline text-sm py-2"
        href={routes.community(slug)+'?week='+active.start}>Find camps in {name} this week</Link>)}
    </div>
    <CarePlanner options={options} start={active.start} label={active.label} quotes={care} />
    <Suggestions key={JSON.stringify([active.start,options.filter(o => o.chosen).map(o => o.session.id),saves.map(s => s.id)])} start={active.start} />
    {error && <p role="alert">{error === "assigned" ? "A camper in your household plan attends this session. Unassign it there first."
      : "Couldn’t save that session. Refresh to check the latest dates."}</p>}
    <div key={active.start} className="reveal-content space-y-3 text-sm" aria-live="polite">
      {!active.items.length && <p>No saved camps meet this week.</p>}
      {active.items.map(item => {
        const {camp,session,chosen} = item;
        const cost = sessionEstimate(item);
        const dates = [session.startDate, session.endDate !== session.startDate && session.endDate]
          .filter(Boolean).map(d => formatCampDate(String(d),{month:'short',day:'numeric'})).join(' – ');
        return <article key={session.id} className="flex flex-wrap items-center gap-3 border-t border-pine-200/60 pt-3 wrap-anywhere">
          <div className="flex-1 basis-56 min-w-0">
            <h3 className="font-semibold">{camp.name}</h3>
            <Link prefetch={false} className="block underline py-1" href={routes.campDetail(camp.communitySlug,camp.slug)+'#session-'+encodeURIComponent(session.id)}>
              {[session.label,dates,sessionHours(session)].filter(Boolean).join(' · ')}
            </Link>
            <p>{STATUS_CONFIG[camp.registrationStatus].label} · {cost===null?'Check price':'From '+formatCurrency(cost)}</p>
            {plan.conflicts.has(session.id) && <strong>Possible overlap</strong>}
          </div>
          <button className={chosen?'btn-primary':'btn-secondary'} aria-pressed={!!chosen} disabled={!!pending}
            onClick={() => toggle(session.id,!chosen)}>{pending===session.id?'Saving…':chosen?'Remove from plan':'Add to plan'}</button>
        </article>;
      })}
    </div>
  </section>;
}

function Suggestions({start}: {start:string}) {
  const [ideas,setIdeas] = useState<Awaited<ReturnType<typeof ideasForWeek>>>();
  const [loading,setLoading] = useState(false);
  async function load() {
    setLoading(true);
    try { setIdeas(await ideasForWeek(start)); }
    catch { setIdeas(null); }
    finally { setLoading(false); }
  }
  return <div className="space-y-2 text-sm">
    {!ideas && <button className="btn-secondary" onClick={load} disabled={loading}>
      {loading?'Finding sessions…':'Suggest camps like my saves'}
    </button>}
    {ideas === null && <p role="alert">Couldn’t get suggestions. Refresh and try again.</p>}
    {ideas && <div className="reveal-content space-y-3" role="status">
      {!ideas.length ? <p>No additional matches for your saved activities and camp types this week. Try browsing the whole area.</p>
        : <p>These match an activity and camp type you saved in the same area. Confirm ages, prices and space before booking.</p>}
      {ideas.map(idea => <div className="border-l-4 border-pine-400 pl-3 wrap-anywhere" key={idea.href}>
        <Link className="underline font-bold" prefetch={false} href={idea.href}>{idea.name}</Link>
        <p>{idea.reason}</p>
        <p>{idea.session}{idea.price !== null && ' · From '+formatCurrency(idea.price)}</p>
      </div>)}
    </div>}
  </div>;
}
