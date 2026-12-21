import Link from 'next/link';
import { AlertTriangle, ArrowRight, CheckCircle2 } from 'lucide-react';
import { AdminHeading } from '@/components/admin/workspace';
import { requireAdminAccess } from '@/lib/admin/access';
import { FIELD_LABELS, formatValue } from '@/lib/provider-season';
import { getSeasonReview } from '@/lib/provider-season-repository';
import { SeasonDecision } from './season-decision';

export const dynamic = 'force-dynamic';

const STATUS: Record<string, string> = {
  APPLIED: 'Applied',
  ACCEPTED: 'Accepted · enter in Camp Data',
  REJECTED: 'Rejected',
  CLARIFY: 'Asked to clarify',
};

export default async function SeasonReviewPage(props: { params: Promise<{ reportId: string }> }) {
  const { reportId } = await props.params;
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const review = await getSeasonReview(reportId, auth.access.isAdmin ? null : auth.access.communities);
  if (!review) {
    return (
      <div className="space-y-4">
        <AdminHeading title="Season update" description="Not found or outside your communities." />
        <Link className="underline" href="/admin/changes?tab=reports">Back to corrections</Link>
      </div>
    );
  }
  const own = review.owner.member === auth.access.userId ||
    (review.owner.email ?? '').toLowerCase() === auth.access.email.toLowerCase();
  const stale = review.rows.filter((r) => r.stale).length;
  const manual = review.rows.filter((r) => r.field === 'deadline' || r.field === 'careFee').length;
  return (
    <div className="space-y-5">
      <AdminHeading
        title={'Season update · ' + review.campName}
        description="Approved provider submission. Nothing is public until you apply it."
      >
        <Link className="underline" href={'/admin/camps/' + encodeURIComponent(review.campId)}>Camp Data</Link>
      </AdminHeading>
      <p className="flex flex-wrap gap-2 text-sm">
        <span className="rounded-full bg-cream-200 px-2 py-0.5 font-semibold">{review.rows.length} changes</span>
        {review.exceptions.length > 0 && (
          <span className="rounded-full bg-cream-200 px-2 py-0.5 font-semibold">
            Unchanged: {review.exceptions.map((e) => e.label).join(', ')}
          </span>
        )}
        {stale > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-900">
            <AlertTriangle aria-hidden className="h-3.5 w-3.5" /> {stale} changed since sent
          </span>
        )}
        {!review.granted && (
          <span className="rounded-full bg-red-100 px-2 py-0.5 font-semibold text-red-800">Access ended</span>
        )}
      </p>
      <div className="glass-panel overflow-x-auto p-4">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-bark-400">
              <th className="py-1 pr-3">Session</th>
              <th className="py-1 pr-3">Detail</th>
              <th className="py-1 pr-3">Change</th>
              <th className="py-1">Status</th>
            </tr>
          </thead>
          <tbody>
            {review.rows.map((row) => (
              <tr key={row.id} className="border-t border-cream-300 align-top">
                <td className="py-2 pr-3 font-semibold">{row.label}</td>
                <td className="py-2 pr-3">{FIELD_LABELS[row.field]}</td>
                <td className="py-2 pr-3">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <s className="text-bark-400">{formatValue(row.field, row.before)}</s>
                    <ArrowRight aria-hidden className="h-3.5 w-3.5" />
                    <strong>{formatValue(row.field, row.after)}</strong>
                  </span>
                  {row.stale && (
                    <span className="mt-1 flex items-center gap-1 text-amber-800">
                      <AlertTriangle aria-hidden className="h-3.5 w-3.5" /> Now {formatValue(row.field, row.current)}
                    </span>
                  )}
                </td>
                <td className="py-2">
                  {row.status === 'PENDING' ? (
                    row.field === 'deadline' || row.field === 'careFee' ? 'Enter by hand' : 'Ready'
                  ) : (
                    <span className="inline-flex items-center gap-1">
                      {row.status === 'APPLIED' && <CheckCircle2 aria-hidden className="h-3.5 w-3.5 text-pine-600" />}
                      {STATUS[row.status] ?? row.status}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer underline">Submission text and source</summary>
        <p className="mt-2 whitespace-pre-wrap">{review.description}</p>
      </details>
      {review.status !== 'PENDING' ? (
        <p role="status" className="glass-panel p-4">
          Decided{review.decision ? ' · ' + review.decision.toLowerCase() : ''}{review.decisionNote ? ' · ' + review.decisionNote : ''}
        </p>
      ) : own ? (
        <p role="alert" className="glass-panel p-4">Another reviewer must decide your own submission.</p>
      ) : (
        <SeasonDecision
          reportId={review.id}
          version={review.version}
          canApply={review.granted && stale === 0}
          manual={manual}
        />
      )}
    </div>
  );
}
