import { redirect } from 'next/navigation';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { requireAdminAccess } from '@/lib/admin/access';
import { AttestationActions } from '@/components/admin/attestation-actions';
import { ReviewFlagActions } from '@/components/admin/review-flag-actions';
import { formatCampDateTime } from '@/lib/date-format';
import { flagsPerPage, getTrustDashboard } from '@/lib/admin/trust-dashboard-repository';

export const dynamic = 'force-dynamic';

function entityHref(entityType: string, entityId: string) {
  if (entityType === 'CAMP') return `/admin/camps/${entityId}`;
  if (entityType === 'PROVIDER') return `/admin/providers/${entityId}`;
  if (entityType === 'PERSON') return `/admin/people/${entityId}`;
  return null;
}

export default async function AdminTrustPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const auth = await requireAdminAccess();
  if ('error' in auth) redirect('/admin');
  const requested = Number((await searchParams).page);
  const page = Number.isSafeInteger(requested) && requested > 0 && requested <= 1_000_000 ? requested : 1;
  const { flags, attestations, aiActions } = await getTrustDashboard(page);
  if (!flags.length && page > 1) redirect('/admin/trust');
  const total = flags[0]?.total ?? 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-extrabold text-bark-700">Trust Ops</h1>
        <p className="text-bark-400 text-sm mt-1">
          Open flags appear first. Check the linked record before resolving or dismissing a flag.
        </p>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className="glass-panel min-w-0 p-4 sm:p-5" aria-labelledby="flags-heading">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 id="flags-heading" className="font-display text-lg font-bold text-bark-700">Review flags</h2>
            <span className="text-sm text-bark-400">{flags[0]?.openCount ?? 0} open · {total} total</span>
          </div>
          <div className="space-y-3">
            {!flags.length && <p className="text-sm text-bark-400">No flags yet.</p>}
            {flags.map(flag => {
              const href = flag.name && entityHref(flag.entityType, flag.entityId);
              const open = flag.status === 'OPEN';
              return (
                <article key={flag.id} className={cn(
                  'rounded-xl border p-4 text-sm [overflow-wrap:anywhere]',
                  open ? 'border-amber-200 bg-amber-50' : 'border-cream-300'
                )}>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                    <span className={open ? 'text-amber-900' : 'text-bark-400'}>{flag.entityType} · {flag.status}</span>
                    <time className="text-bark-400" dateTime={flag.createdAt.toISOString()}>
                      {formatCampDateTime(flag.createdAt)} MT
                    </time>
                  </div>
                  <h3 className="mt-2 text-base font-bold text-bark-700">
                    {href ? <Link href={href} className="underline decoration-pine-400 underline-offset-4 hover:text-pine-600">{flag.name}</Link>
                      : flag.name ?? 'Record unavailable'}
                  </h3>
                  <p className="my-3 whitespace-pre-wrap leading-relaxed text-bark-600">{flag.comment}</p>
                  <ReviewFlagActions flagId={flag.id} status={flag.status} />
                </article>
              );
            })}
          </div>
          {total > flagsPerPage && (
            <nav aria-label="Review flag pages" className="mt-4 flex flex-wrap items-center gap-3 text-sm">
              {page > 1 && <Link className="underline" href={`/admin/trust?page=${page - 1}`}>Previous</Link>}
              <span>Page {page} of {Math.ceil(total / flagsPerPage)}</span>
              {page * flagsPerPage < total && <Link className="underline" href={`/admin/trust?page=${page + 1}`}>Next</Link>}
            </nav>
          )}
        </section>

        <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
          <section className="glass-panel p-5">
            <h2 className="font-display font-bold text-bark-700 mb-3">Legacy attestations</h2>
            <p className="mb-3 text-sm text-bark-500">
              These controls update older attestations only. To verify a current camp field, open the camp editor.
            </p>
            <div className="space-y-2">
              {attestations.length === 0 ? (
                <p className="text-sm text-bark-300">No attestations yet.</p>
              ) : attestations.map((att) => (
                <div key={att.id} className="rounded-lg border border-pine-200 bg-pine-50 px-3 py-2 text-sm text-pine-900">
                  <div className="font-semibold flex flex-wrap items-center justify-between gap-2">
                    <span>{att.entityType} · {att.fieldKey}</span>
                    <div className="flex flex-wrap items-center gap-2">
                      {entityHref(att.entityType, att.entityId) && (
                        <Link href={entityHref(att.entityType, att.entityId)!} className="text-xs text-pine-700 hover:text-pine-800">
                          Open
                        </Link>
                      )}
                      <AttestationActions attestationId={att.id} status={att.status} />
                    </div>
                  </div>
                  <div className="text-xs text-bark-400">{att.status} · {att.approvedBy ?? 'unapproved'}</div>
                  {att.invalidationReason && <div className="text-xs mt-1 text-red-700">{att.invalidationReason}</div>}
                </div>
              ))}
            </div>
          </section>

          <section className="glass-panel p-5">
            <h2 className="font-display font-bold text-bark-700 mb-3">Recent tool activity</h2>
            <div className="space-y-2">
              {aiActions.length === 0 ? (
                <p className="text-sm text-bark-300">No recorded actions yet.</p>
              ) : aiActions.map((action) => (
                <div key={action.id} className="rounded-lg border border-cream-300 px-3 py-2 text-sm text-bark-700">
                  <div className="font-semibold flex flex-wrap items-center justify-between gap-2">
                    <span>{action.action}</span>
                    {action.entityType && action.entityId && entityHref(action.entityType, action.entityId) && (
                      <Link href={entityHref(action.entityType, action.entityId)!} className="text-xs text-pine-600 hover:text-pine-700">
                        Open
                      </Link>
                    )}
                  </div>
                  <div className="text-xs text-bark-400">{action.capability} · {action.status}</div>
                  {!!(action.input || action.output || action.error) && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-bark-400 hover:text-bark-600">Details</summary>
                      <pre className="mt-2 max-h-48 overflow-auto rounded bg-bark-700 p-2 text-[11px] text-cream-100">
  {JSON.stringify({ input: action.input, output: action.output, error: action.error }, null, 2)}
                      </pre>
                    </details>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
