import Link from 'next/link';
import { Join } from './join';
import { createClient } from '@/lib/supabase/server';
import { sessionHours } from '@/lib/public-availability';
import { boardFor, plansFor } from '@/lib/family-plans';
import { getDistinctCommunities } from '@/lib/camp-repository';
import { areaName } from '@/lib/communities';
import { CATEGORY_LABELS, SUMMER_WEEKS, SUMMER_YEAR } from '@/lib/types';
import { routes } from '@/lib/routes';
import { SharePlan } from './share';
import { editPlan } from './actions';

export const metadata = { title: 'Plan together', robots: { index: false, follow: false } };
const panel = 'glass-panel p-5 space-y-4';
const heading = 'font-display font-bold text-xl';
const uuid = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
const messages = {
  invite: 'Use a different parent’s email and a listed area. You can host up to 10 active plans.',
  join: 'This link expired, was used or was meant for another email. Check your account and ask for a new link.',
  update: 'Could not save. Check that pickup is after drop-off, then reload the plan and try again.',
};

type Params = { id?: string; error?: string; page?: string; saved?: string };
export default async function PlanPage({ searchParams }: { searchParams: Promise<Params> }) {
  const q = await searchParams;
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) return <div className="mx-auto max-w-lg p-6"><Join /></div>;
  if (!user.email_confirmed_at) return <p className="p-8">Confirm your account email to plan together.</p>;
  const board = typeof q.id === 'string' && uuid.test(q.id) ? await boardFor(user.id,q.id) : null;
  return <div className="mx-auto max-w-4xl px-4 py-8 space-y-5 text-bark-700 dark:text-cream-100">
    <Link href={board ? '/plan' : '/dashboard'} className="underline">← {board ? 'All plans' : 'Saved'}</Link>
    <h1 className="font-display font-bold text-3xl">{board ? areaName(board.plan.area) : 'Plan together'} · {SUMMER_YEAR}</h1>
    {typeof q.error === 'string' && Object.hasOwn(messages,q.error) && <p role="alert">{messages[q.error as keyof typeof messages]}</p>}
    {q.id && !board && <p role="alert">This plan has ended or is unavailable to this account.</p>}
    {!board && <Join email={user.email} />}
    {board ? <Board key={board.plan.id} board={board} page={Number(q.page)} saved={q.saved === '1'} /> : <Plans userId={user.id} />}
  </div>;
}

async function Plans({ userId }: { userId: string }) {
  const [plans,areas] = await Promise.all([plansFor(userId),getDistinctCommunities()]);
  return <>
    {plans.length > 0 && <section className={panel}><h2 className={heading}>Your plans</h2>
      {plans.map(p => <Link key={p.id} className="flex flex-wrap justify-between gap-2 underline" href={'/plan?id='+p.id}>
        <span>{areaName(p.area)} · {p.id.slice(0,6)}</span><span>{p.joined ? 'Compare weeks' : 'Waiting for your friend'} →</span>
      </Link>)}</section>}
    <form action={editPlan} className={panel}>
      <h2 className={heading}>Find a week with a friend</h2>
      <p>Choose an area, then share a private link yourself. Only the confirmed email you enter can join.
        We don’t send an email. No child names or details are needed.</p>
      <label className="block">Camp area<select name="area" className="input-field block w-full mt-1" required>
        <option value="colorado">Colorado · choose cities together</option>
        {areas.map(a => <option key={a.communitySlug} value={a.communitySlug}>{a.displayName}</option>)}
      </select></label>
      <label className="block">Friend’s account email<input className="input-field block w-full mt-1" type="email" name="email" required autoComplete="off" maxLength={254} /></label>
      <label className="block">Second friend’s email (optional)<input type="email" autoComplete="off" name="extra" maxLength={254} className="input-field block w-full mt-1"/></label>
      <p className="text-sm">Add a second friend for a three-family plan. Everyone invited can see the choices shared here once they join. Everyone must join within seven days. You can’t add families later.</p>
      <button name="action" value="invite" className="btn-primary">Create private plan</button>
    </form>
  </>;
}

function Board({ board, page, saved }: { board: NonNullable<Awaited<ReturnType<typeof boardFor>>>; page: number; saved: boolean }) {
  const dollars = new Intl.NumberFormat('en-US', { style:'currency', currency:'USD', minimumFractionDigits:0 });
  const { plan, mine, other, others, sessions, shared, attendance } = board;
  const pages = Math.ceil(sessions.length / 12);
  const current = Number.isInteger(page) && page > 0 && page <= pages ? page : 1;
  const shortlist = sessions.slice(12*(current-1),12*current);
  const base = '/plan?id='+plan.id;
  return <>
    {(plan.invitation || plan.extra) && <section className={panel}>
      <h2 className={heading}>Invite your friend</h2>
      <p>Send the link to the parent you chose. It expires seven days after creation. Only their confirmed account can accept it.</p>
      {plan.invitation && <div>{plan.trio && 'First friend'}<SharePlan key={plan.invitation} code={plan.invitation}/></div>}
      {plan.extra && <div>Second friend<SharePlan key={plan.extra} code={plan.extra}/></div>}
    </section>}
    <p className="text-sm">Only the {plan.trio?"three":"two"} families in this plan can see these weeks, preferences and session marks.
      Your saved list stays private. <a className="underline" href={base}>Refresh shared choices</a></p>
    <form className={panel} action={editPlan}>
      <input type="hidden" name="id" value={plan.id}/>
      <fieldset>
        <legend className={heading}>Which weeks work for you?</legend>
        <p className="text-sm my-2">{shared.length} {shared.length === 1 ? 'week' : 'weeks'} in common at last save · Share your choices to update matches.</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
          {SUMMER_WEEKS.map(w => <label key={w.start} className="plan-slot rounded-xl border border-cream-300 p-3 text-sm cursor-pointer">
            <input className="peer" type="checkbox" name="week" value={w.start} defaultChecked={mine?.weeks.includes(w.start)} /> {w.label}
            <span className="block mt-1 text-xs peer-checked:hidden">{plan.trio ? others.filter(c=>c.weeks.includes(w.start)).length+' of 2 friends' : other?.weeks.includes(w.start) ? 'Friend available'  : '—'}</span>
            <span className="hidden mt-1 text-xs peer-checked:block">{plan.trio ? (1+others.filter(c=>c.weeks.includes(w.start)).length)+' of 3 families' : other?.weeks.includes(w.start) ? 'Both families'  : 'Your pick'}</span>
          </label>)}
        </div>
      </fieldset>
      {board.cities.length > 1 && <fieldset>
        <legend className="font-bold">Which camp cities work for you?</legend>
        <p className="text-sm">Choose all that work. Leave blank for any city. Sharing your choices makes them visible to the families in this plan.</p>
        <div className="mt-2 flex flex-wrap gap-x-4 text-sm">
          {board.cities.map(city => <label className="py-3" key={city}>
            <input type="checkbox" name="city" value={city} defaultChecked={mine?.cities?.includes(city)}/> {city}
          </label>)}
        </div>
      </fieldset>}
      <fieldset><legend className="font-bold">Activities · leave blank for any</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2 mt-2 text-sm">
          {Object.entries(CATEGORY_LABELS).map(([k,v]) => <label className="py-1" key={k}>
            <input name="activity" type="checkbox" value={k} defaultChecked={mine?.activities.includes(k)} /> {v}</label>)}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-4">
        <label>Camp starts by<input className="block input-field" type="time" name="dropOff" defaultValue={mine?.dropOff || ''}/></label>
        <label>Camp ends after or at<input className="block input-field" type="time" name="pickUp" defaultValue={mine?.pickUp || ''}/></label>
      </div>
      {others.map((other,i) => <p key={i} className="text-sm">Friend’s preferences · {other.activities.map(a => CATEGORY_LABELS[a as keyof typeof CATEGORY_LABELS]).join(', ') || 'Any activity'}
        {!!other.cities?.length && ' · '+other.cities.join(', ')}
        {other.dropOff && ' · Start by '+other.dropOff}{other.pickUp && ' · End at or after '+other.pickUp}</p>)}
      <button name="action" value="preferences" className="btn-primary">Share my choices</button>
      {saved && <p role="status">Plan updated.</p>}
    </form>
    {(attendance.count > 0 || attendance.gaps.length > 0) && <section className={panel}>
      <h2 className={heading}>Your summer coverage</h2>
      {attendance.count > 0 && <p>{attendance.count} marked attending
        {attendance.count > attendance.unpriced && ' · '+dollars.format(attendance.subtotal / 100)+' estimated tuition'}
        {attendance.unpriced > 0 && ' · '+attendance.unpriced+' without a price estimate'}
      </p>}
      {attendance.conflicts.size > 0 && <p role="status">Check dates and hours for {attendance.conflicts.size} sessions that may overlap.</p>}
      {attendance.gaps.length > 0 && <div>
        <p>Weeks you chose with no attendance marked</p>
        <div className="flex flex-wrap gap-2">{attendance.gaps.map(week =>
          <Link className="btn-secondary" key={week} prefetch={false} href={routes.community(plan.area)+'?week='+week}>
            Find camps · {SUMMER_WEEKS.find(w => w.start === week)?.label ?? week}
          </Link>)}</div>
      </div>}
      <p className="text-sm">One session can cover part of a week. Check individual days, hours and fees before booking.</p>
    </section>}
    <section id="choices" className={panel+' scroll-mt-24'}>
      <h2 className={heading}>Session ideas · {sessions.filter(s => s.fits).length} matching {plan.trio?"all three":"both"}</h2>
      <p className="text-sm">Marked sessions come first, then camps covering your shared weeks, cities, activities and hours.
        Check age limits, exact dates and availability with the provider. Marking attendance does not make a booking.</p>
      {!sessions.length && <p>Try another week or <Link className="underline" href={routes.community(plan.area)}>browse all area camps</Link>. Only published summer dates appear here.</p>}
      {shortlist.map(({s,name,slug,communitySlug,city,age,mine,other,marks,fits,common,status,reasons,estimate}) => <article className="border-t pt-4 space-y-2 wrap-anywhere" key={s.id}>
        <p className="font-semibold text-sm">{fits ? (plan.trio?'Matches all three families':'Matches both families') : common ? 'Shared week · check details' : 'Other option'} · {status.replaceAll('_',' ').toLowerCase()}</p>
        <p className="text-sm text-bark-500 dark:text-cream-300">{reasons}</p>
        <Link className="underline font-bold" prefetch={false} href={routes.campDetail(communitySlug,slug)+'#session-'+s.id}>{name}</Link>{city && ' · '+city}
        <p>{s.label} · {s.startDate}{s.endDate && s.startDate !== s.endDate && ' – '+s.endDate}{sessionHours(s) && ' · '+sessionHours(s)}</p>
        <p className="text-sm">{estimate === null ? 'Ask the provider for tuition' : dollars.format(estimate)+' estimated tuition'}</p>
        {age && <p className="text-sm">{age}</p>}
        <p>You · {mine || 'No mark'} &nbsp; {plan.trio ? 'Friends · '+(marks.join(' · ') || 'No marks') : 'Friend · '+(other || 'No mark')}</p>
        <form className="flex flex-wrap gap-2" action={editPlan}>
          <input type="hidden" name="id" value={plan.id}/><input type="hidden" name="session" value={s.id}/>
          <button className="btn-secondary" name="action" value="interested" aria-pressed={mine==='interested'}>Interested</button>
          <button className="btn-secondary" name="action" value="attending" aria-pressed={mine==='attending'}>Attending</button>
          {mine && <button className="underline px-2" name="action" value="clear">Clear mark</button>}
        </form>
      </article>)}
      {pages > 1 && <nav className="flex justify-between items-center">
        {current > 1 && <Link className="underline" href={base+'&page='+(current-1)+'#choices'}>Previous</Link>}
        <span>Page {current} of {pages}</span>
        {current < pages && <Link className="underline" href={base+'&page='+(current+1)+'#choices'}>Next</Link>}
      </nav>}
    </section>
    <details className={panel}><summary className="cursor-pointer font-semibold">End this plan</summary>
      <form action={editPlan} className="space-y-3">
        <input type="hidden" name="id" value={plan.id}/>
        <label className="block"><input name="confirm" type="checkbox" required /> Delete {plan.trio?"all three":"both"} families’ choices and cancel the link permanently</label>
        <button name="action" value="end" className="btn-secondary">Delete shared plan</button>
      </form>
    </details>
  </>;
}
