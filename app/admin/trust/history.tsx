import Link from 'next/link';
import { AttestationActions } from '@/components/admin/attestation-actions';
import { getTrustHistory } from '@/lib/admin/trust-dashboard-repository';
import { entityHref } from '@/lib/admin/flag-repository';
import { BackLink } from '@/components/admin/workspace';

export async function TrustHistory() {
  const { attestations, aiActions } = await getTrustHistory();
  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/admin/trust">Back to staff flags</BackLink>
      <h1 className="font-display text-2xl font-extrabold mb-4">Verification history</h1>
      <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
        <section className="glass-panel p-4 sm:p-5">
          <h2 className="mb-3 font-display text-lg font-bold text-bark-700">Legacy attestations</h2>
          <p className="mb-3 text-sm text-bark-500">
            These checks cover older records. Verify current camp details in the camp editor.
          </p>
          <div className="space-y-2">
            {attestations.length === 0 ? (
              <p className="text-sm text-bark-300">No attestations yet.</p>
            ) : (
              attestations.map((att) => {
                const href = att.name && entityHref(att.entityType, att.entityId);
                return (
                  <article
                    key={att.id}
                    className="space-y-2 rounded-xl border border-pine-200 bg-pine-50 p-4 text-sm"
                  >
                    <h3 className="font-bold text-bark-700">
                      {href ? (
                        <Link href={href} className="underline underline-offset-4">
                          {att.name}
                        </Link>
                      ) : (
                        (att.name ?? 'Record unavailable')
                      )}
                    </h3>
                    <p className="text-pine-900">
                      {att.entityType} · {att.fieldKey}
                    </p>
                    <p className="text-xs text-bark-400">
                      {att.status} · {att.approvedBy ?? 'unapproved'}
                    </p>
                    {att.invalidationReason && (
                      <p className="text-xs text-red-700">{att.invalidationReason}</p>
                    )}
                    <AttestationActions attestationId={att.id} status={att.status} />
                  </article>
                );
              })
            )}
          </div>
        </section>

        <section className="glass-panel p-4 sm:p-5">
          <h2 className="mb-3 font-display text-lg font-bold text-bark-700">Recent tool activity</h2>
          <div className="space-y-2">
            {aiActions.length === 0 ? (
              <p className="text-sm text-bark-300">No recorded actions yet.</p>
            ) : (
              aiActions.map((action) => (
                <div
                  key={action.id}
                  className="rounded-lg border border-cream-300 px-3 py-2 text-sm text-bark-700"
                >
                  <div className="font-semibold flex flex-wrap items-center justify-between gap-2">
                    <span>{action.action}</span>
                    {action.entityType &&
                      action.entityId &&
                      entityHref(action.entityType, action.entityId) && (
                        <Link
                          href={entityHref(action.entityType, action.entityId)!}
                          className="text-xs text-pine-600 hover:text-pine-700"
                        >
                          Open
                        </Link>
                      )}
                  </div>
                  <div className="text-xs text-bark-400">
                    {action.capability} · {action.status}
                  </div>
                  {!!(action.input || action.output || action.error) && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-bark-400 hover:text-bark-600">
                        Details
                      </summary>
                      <pre className="mt-2 max-h-48 overflow-auto rounded bg-bark-700 p-2 text-[11px] text-cream-100">
                        {JSON.stringify(
                          { input: action.input, output: action.output, error: action.error },
                          null,
                          2,
                        )}
                      </pre>
                    </details>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
