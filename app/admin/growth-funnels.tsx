import { BadgeCheck, MousePointerClick, ThumbsDown, ThumbsUp } from 'lucide-react';
import { Meter } from './operation-summary';
import { GROWTH_RETENTION_DAYS, growthLabels, growthProblems, type GrowthEvent } from '@/lib/growth-events';
import type { GrowthMetrics } from '@/lib/admin/growth-metrics';

type Step = { label: string; value: number | null; verified?: boolean };

function Chip({ verified }: { verified?: boolean }) {
  return verified
    ? <span title="From CampFit records: distinct accounts or subscriptions" className="inline-flex items-center gap-1 rounded-full px-1.5 text-[11px] bg-pine-100 text-pine-800 dark:bg-pine-900 dark:text-pine-200"><BadgeCheck aria-hidden className="size-3" />verified</span>
    : <span title="Browser-reported steps: attempts, not people" className="inline-flex items-center gap-1 rounded-full px-1.5 text-[11px] bg-bark-100 text-bark-700 dark:bg-bark-600 dark:text-cream-100"><MousePointerClick aria-hidden className="size-3" />browser</span>;
}

function Funnel({ title, steps }: { title: string; steps: Step[] }) {
  const top = Math.max(1, ...steps.map((step) => step.value ?? 0));
  return (
    <div className="min-w-0">
      <h3 className="font-semibold mb-2">{title}</h3>
      <ol className="space-y-2">
        {steps.map((step) => (
          <li key={step.label} className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-1">
              <strong className="tabular-nums">{step.value ?? '—'}</strong>
              <span className="min-w-0 flex-1">{step.label}</span>
              <Chip verified={step.verified} />
            </p>
            <Meter value={step.value ?? 0} total={top} tone={step.verified ? 'pine' : 'sky'} />
          </li>
        ))}
      </ol>
    </div>
  );
}

const rate = (part: number, whole: number) => (whole > 0 ? Math.round((100 * part) / whole) + '%' : '—');

/**
 * Admin-only growth section: invitations and Premium as funnels, verified
 * outcomes beside browser-reported steps, and one line per thing to act on.
 */
export function GrowthFunnels({ data }: { data: GrowthMetrics }) {
  const { referrals: r, signals, billing, days } = data;
  const s = (event: GrowthEvent) => signals[event] ?? 0;
  const sent = s('invite_copy') + s('invite_share') + s('invite_email');
  const problems = growthProblems.map((event) => [growthLabels[event], s(event)] as const).filter(([, n]) => n > 0);
  const actions = [
    r.pending > 0 && `${r.pending} referred ${r.pending === 1 ? 'parent has' : 'parents have'} not verified and saved a camp yet, so neither family has the reward.`,
    billing && billing.pastDue > 0 && `${billing.pastDue} past-due ${billing.pastDue === 1 ? 'membership needs' : 'memberships need'} a payment update. Check Stripe reminders.`,
    s('checkout_error') + s('portal_error') > 0 && 'Checkout or the billing portal failed to open. Check the Stripe keys, prices and portal settings.',
    billing && billing.syncFailed30d > 0 && `${billing.syncFailed30d} Stripe ${billing.syncFailed30d === 1 ? 'event' : 'events'} failed to sync. Check webhook deliveries in Stripe and the server logs; Stripe retries failed events.`,
    billing && billing.syncQuarantined30d > 0 && `${billing.syncQuarantined30d} Stripe ${billing.syncQuarantined30d === 1 ? 'event was' : 'events were'} set aside unapplied. Check the BillingEvent table (docs/billing.md).`,
    billing && s('checkout_started') > 0 && billing.activated30d === 0 && 'Checkouts started but none activated. Check the webhook delivery in Stripe.',
    !billing && 'Billing figures are unavailable. Check the billing tables and Stripe settings.',
  ].filter((line): line is string => typeof line === 'string');

  return (
    <section id="growth" className="glass-panel p-5 text-sm space-y-5 scroll-mt-24" aria-labelledby="growth-heading">
      <div>
        <h2 id="growth-heading" className="font-display text-lg font-bold">Growth</h2>
        <p className="mt-1">Last {days} days unless marked all time · Counts only, no accounts or payment details.</p>
      </div>
      {actions.length > 0 && (
        <ul className="list-disc pl-5 space-y-1">
          {actions.map((line) => <li key={line}>{line}</li>)}
        </ul>
      )}
      <div className="grid gap-6 md:grid-cols-2">
        <Funnel title="Invitations" steps={[
          { label: growthLabels.invite_open, value: s('invite_open') },
          { label: 'Invite copied, shared or emailed', value: sent },
          { label: growthLabels.invite_landing, value: s('invite_landing') },
          { label: 'Referred signups', value: r.signups30d, verified: true },
          { label: 'Qualified: verified email and saved a camp', value: r.qualified30d, verified: true },
        ]} />
        <Funnel title="Premium" steps={[
          { label: growthLabels.limit_reached, value: s('limit_reached') },
          { label: 'Premium page or offer opened', value: s('premium_view') },
          { label: 'Plan chosen (monthly or season)', value: s('monthly_selected') + s('season_selected') },
          { label: growthLabels.checkout_started, value: s('checkout_started') },
          { label: 'Activated', value: billing?.activated30d ?? null, verified: true },
          { label: growthLabels.pending_saved, value: s('pending_saved') },
        ]} />
      </div>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Active subscriptions', billing?.active, 'now'],
          ['Season passes', billing?.season, 'now'],
          ['Renewed', billing?.renewed30d, days + 'd'],
          ['Canceled', billing?.canceled30d, days + 'd'],
          ['Failed payments', billing?.failed30d, days + 'd'],
          ['Past due', billing?.pastDue, 'now'],
          ['Repeat inviters', r.repeatInviters30d, days + 'd'],
          ['Accounts at 25 saves', r.cappedAccounts, 'all time'],
        ].map(([label, value, when]) => (
          <div key={label as string}>
            <dt className="flex items-center gap-2">{label} <Chip verified /></dt>
            <dd className="text-xl font-bold tabular-nums">{value ?? '—'} <span className="text-xs font-normal">{when}</span></dd>
          </div>
        ))}
      </dl>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[
          ['Season vs monthly picks', `${s('season_selected')} : ${s('monthly_selected')}`],
          ['Premium from Saved · from limit', `${s('premium_from_saved')} · ${s('premium_from_limit')}`],
          ['Premium from planner · alerts', `${s('planner_premium')} · ${s('availability_premium')}`],
          ['Planner suggestions used', s('planner_suggestion_used')],
          ['Planner conflicts opened', s('planner_conflict_opened')],
          ['Session watches from the plan: started → succeeded', `${s('bulk_watch_started')} → ${s('bulk_watch_success')}`],
        ].map(([label, value]) => (
          <div key={label as string}>
            <dt className="flex items-center gap-2">{label} <Chip /></dt>
            <dd className="text-xl font-bold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div aria-label="Search feedback" className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <span className="font-semibold">Did you find what you needed?</span>
        <span className="inline-flex items-center gap-1.5" title={growthLabels.feedback_yes}>
          <ThumbsUp aria-hidden className="size-4 text-pine-600 dark:text-pine-300" /><strong className="tabular-nums">{s('feedback_yes')}</strong><span className="sr-only">yes</span>
        </span>
        <span className="inline-flex items-center gap-1.5" title={growthLabels.feedback_no}>
          <ThumbsDown aria-hidden className="size-4 text-red-700 dark:text-red-300" /><strong className="tabular-nums">{s('feedback_no')}</strong><span className="sr-only">no</span>
        </span>
        <span className="min-w-24 flex-1 max-w-60"><Meter value={s('feedback_yes')} total={s('feedback_yes') + s('feedback_no')} /></span>
        <Chip />
      </div>
      {problems.length > 0 && (
        <p className="flex flex-wrap gap-2">
          {problems.map(([label, n]) => (
            <span key={label} className="rounded-full px-2 py-0.5 bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200">{label} · {n}</span>
          ))}
        </p>
      )}
      <details>
        <summary className="cursor-pointer font-semibold">Referral totals and counting rules</summary>
        <dl className="my-4 grid gap-4 sm:grid-cols-3">
          {[
            ['Invite links created', r.links],
            ['Referred signups, all time', r.signups],
            ['Qualified referrals, all time', `${r.qualified} (${rate(r.qualified, r.signups)})`],
            ['Waiting to qualify', r.pending],
            ['Inviters with a qualified friend', `${r.inviters} · ${r.inviters30d} in ${days}d`],
            ['Inviters with 2 or more', r.repeatInviters],
            ['Accounts with a referral reward', r.rewardedAccounts],
            ['Bonus free saves granted', r.bonusSaves],
          ].map(([label, value]) => (
            <div key={label as string}>
              <dt>{label}</dt>
              <dd className="text-xl font-bold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mb-2">
          Verified figures come from CampFit records: one referral per new account, qualified after email verification and a save of a published camp.
          Each qualified connection gives both families 5 more free saves, up to 25. Referred signups by window start with migration 068; earlier ones count only all time.
          Deleted accounts drop out. Activations, renewals, cancellations and failures come from billing records.
        </p>
        <p>
          Browser steps are daily totals of fixed step names, kept {GROWTH_RETENTION_DAYS} days. They count attempts, not families: a browser repeating a step within 30 minutes counts once,
          and browsers with Do Not Track, Global Privacy Control or declined analytics are missing. A browser step never counts as a conversion.
        </p>
      </details>
    </section>
  );
}
