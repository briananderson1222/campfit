import { BadgeCheck, CalendarRange, MousePointerClick } from 'lucide-react';
import type { signupTotals } from '@/lib/registration-campaign';
import { CampaignLink } from './campaign-link';
import { Meter } from './operation-summary';
import { growthLabels } from '@/lib/growth-events';
import type { PreviewMetrics } from '@/lib/admin/preview-metrics';

const day = (iso: string, offsetMs = 0) =>
  new Date(Date.parse(iso) + offsetMs).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Denver' });

function Chip({ verified }: { verified?: boolean }) {
  return verified
    ? <span title="From saved records that still exist: distinct accounts not on paid Premium" className="inline-flex items-center gap-1 rounded-full px-1.5 text-[11px] bg-pine-100 text-pine-800 dark:bg-pine-900 dark:text-pine-200"><BadgeCheck aria-hidden className="size-3" />records</span>
    : <span title="Browser-reported steps: attempts, not people; paid members included" className="inline-flex items-center gap-1 rounded-full px-1.5 text-[11px] bg-bark-100 text-bark-700 dark:bg-bark-600 dark:text-cream-100"><MousePointerClick aria-hidden className="size-3" />browser</span>;
}

function Row({ value, label, top, verified }: { value: number | null; label: string; top: number; verified?: boolean }) {
  return (
    <li className="min-w-0">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-1">
        <strong className="tabular-nums">{value ?? '—'}</strong>
        <span className="min-w-0 flex-1">{label}</span>
        <Chip verified={verified} />
      </p>
      <Meter value={value ?? 0} total={Math.max(1, top)} tone={verified ? 'pine' : 'sky'} />
    </li>
  );
}

/**
 * Admin-only: the free Premium registration preview (Jan 1 - Feb 28 2027).
 * Promotion reach beside actual Premium use, all bounded to the preview
 * window and kept apart from the paid figures in Growth.
 */
export function RegistrationPreview({ data, signups }: { data: PreviewMetrics; signups?: ReturnType<typeof signupTotals> | null }) {
  const { phase, start, end, through, saves, signals } = data;
  const s = (event: keyof typeof growthLabels) => signals[event] ?? 0;
  const status =
    phase === 'active' ? `Running · counted through ${day(through!)}`
    : phase === 'upcoming' ? 'Starts Jan 1'
    : through ? `Ended · final window ${day(start)} – ${day(end, -1)}`
    : 'Off in this deployment';
  const reach = data.promotion ? [data.promotion.preview_seen ?? 0, data.promotion.preview_open ?? 0] : [s('preview_seen'), s('preview_open')];
  const use = [saves?.aboveLimit ?? null, s('planner_suggestion_used'), s('planner_conflict_opened'), s('bulk_watch_success')];

  return (
    <section id="preview" className="glass-panel p-5 text-sm space-y-5 scroll-mt-24" aria-labelledby="preview-heading">
      <div>
        <h2 id="preview-heading" className="font-display text-lg font-bold">Registration preview</h2>
        <p className="mt-1 flex flex-wrap items-center gap-2">
          <CalendarRange aria-hidden className="size-4" />
          Free Premium for signed-in families, {day(start)} – {day(end, -1)} (Denver)
          <span className="rounded-full px-2 py-0.5 bg-cream-100 dark:bg-white/10 font-semibold">{status}</span>
        </p>
      </div>
      {signups && <div className="space-y-2">
        <h3 className="font-semibold">Confirmed signups · registration_2027</h3>
        <div className="grid gap-2 sm:grid-cols-3">
          {([['prelaunch','Dec 20–31'], ['preview','Jan 1–Feb 28'], ['campaign','After a campaign click']] as const).map(([key,label]) =>
            <a key={key} className="rounded-xl p-3 bg-pine-50 dark:bg-pine-900 hover:underline" href={'/admin/users?joined=' + key}>
              <strong className="block text-2xl tabular-nums">{signups[key]}</strong>{label} ↗
            </a>)}
        </div>
        {!!signups.directories.length && <div className="flex flex-wrap items-center gap-2">
          <strong>First directory</strong>
          {signups.directories.map(([area, count]) => <span key={area} className="rounded-full px-3 py-1 bg-cream-100 dark:bg-bark-700">{area} · {count}</span>)}
        </div>}
        <p>Campaign signups are included in the date totals. {signups.sources.map(s => s.source + ' ' + s.count).join(' · ')}</p>
      </div>}
      {phase !== 'off' && <CampaignLink />}
      {signups === null && <p>Signup totals unavailable.</p>}
      {(through || data.promotion) && (
        <div className="grid gap-6 md:grid-cols-2">
          <div className="min-w-0">
            <h3 className="font-semibold mb-2">Promotion · Dec 20–Feb 28</h3>
            <ol className="space-y-2">
              <Row value={reach[0]} label="Preview notice views" top={Math.max(...reach)} />
              <Row value={reach[1]} label="Preview details opens" top={Math.max(...reach)} />
            </ol>
          </div>
          {through && <div className="min-w-0">
            <h3 className="font-semibold mb-2">Premium use during the preview</h3>
            <ol className="space-y-2">
              <Row value={saves?.aboveLimit ?? null} label={`Accounts saving past their free limit (of ${saves?.savers ?? '—'} saving)`} top={saves?.savers ?? 0} verified />
              <Row value={use[1]} label="Planner suggestions added" top={Math.max(...use.map((n) => n ?? 0))} />
              <Row value={use[2]} label="Planner conflicts opened" top={Math.max(...use.map((n) => n ?? 0))} />
              <Row value={use[3]} label="Watch full sessions succeeded" top={Math.max(...use.map((n) => n ?? 0))} />
            </ol>
          </div>}
        </div>
      )}
      {through && (
        <p className="flex flex-wrap gap-x-5 gap-y-1">
          <span><strong className="tabular-nums">{saves?.savesAboveLimit ?? '—'}</strong> saves past the free limit</span>
          <span title={growthLabels.limit_reached}><strong className="tabular-nums">{s('limit_reached')}</strong> saves blocked at the limit (expect ~0 while running)</span>
        </p>
      )}
      {data.trimmed && (
        <p className="rounded-xl bg-red-50 p-2 text-red-800 dark:bg-red-950 dark:text-red-200">
          Browser totals from the first days of the preview have passed the retention period and are no longer counted.
        </p>
      )}
      <details>
        <summary className="cursor-pointer font-semibold">How these are counted</summary>
        <p className="my-2">
          Date totals use account creation in Denver and include confirmed accounts only. A campaign signup follows a promotion click or tagged visit in the same browser within 24 hours with analytics allowed. The first source wins. Directory means the place browsed, regardless of where the family lives. This association does not establish why someone signed up. Sources expire after 90 days. Premium use covers Jan 1 through Feb 28. Records figures are distinct accounts
          not on paid or complimentary Premium now, from saves that still exist: a save ranked past the account&rsquo;s free limit (5, plus 5 per
          qualified referral, up to 25, using today&rsquo;s referrals) and made in the window. Removed saves and deleted accounts drop out, so these
          are lower bounds.
        </p>
        <p>
          Browser figures are daily totals of fixed step names for the window&rsquo;s Denver days: attempts, not families, and paid members are
          included. A browser repeating a step within 30 minutes counts once; browsers with Do Not Track, Global Privacy Control or declined
          analytics are missing. Only admins can open the account list.
        </p>
      </details>
    </section>
  );
}
