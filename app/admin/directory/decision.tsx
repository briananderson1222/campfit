'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useHydrated } from '@/lib/use-hydrated';
import Link from 'next/link';
import { useAdminSave } from '@/components/admin/use-admin-save';

const actions = {
  publish: [
    'Publish camp',
    'Confirm the program type, dates, location and provider page. Check for duplicates first. Publication does not grant verified status.',
  ],
  hold: [
    'Return to drafts',
    'Hide this listing from families and stop registration alerts until it is published again.',
  ],
  decline: ['Decline discovery', 'Archive this draft. Restoring it returns it to drafts.'],
  reject: ['Reject provider', 'Close this suggestion and record the reason in decision history.'],
  onboard: [
    'Add provider',
    'Use an existing provider on the same domain if available. Review programs separately.',
  ],
  merge: [
    'Merge duplicate',
    'Archive the duplicate and keep its history. Restore it from the archive to reverse the merge.',
  ],
};

export function DecisionForm({
  kind,
  id,
  version,
  action,
  target,
  targetVersion,
  effect,
}: {
  kind: 'camp' | 'provider' | 'candidate';
  id: string;
  version?: string;
  action: keyof typeof actions;
  target?: string;
  targetVersion?: string;
  effect?: string;
}) {
  const router = useRouter();
  const ready = useHydrated();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<{ providerId?: string }>();
  const { saveJson, saving, error, setError } = useAdminSave();
  const [label, hint] = actions[action];
  if (result)
    return (
      <p role="status" className="text-sm">
        Saved.{' '}
        {result.providerId && (
          <Link className="underline" href={`/admin/providers/${result.providerId}`}>
            Open provider
          </Link>
        )}
      </p>
    );
  if (!open)
    return (
      <button type="button" disabled={!ready} className="btn-secondary text-xs disabled:opacity-60" onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  return (
    <form
      className="basis-full space-y-3 rounded-xl border border-cream-300 p-4 text-sm"
      onSubmit={async (e) => {
        e.preventDefault();
        const saved = await saveJson<{ providerId?: string }>('/api/admin/directory', {
          kind,
          id,
          version,
          action,
          target,
          targetVersion,
          reason,
        });
        if (saved?.providerId) router.push('/admin/providers/' + encodeURIComponent(saved.providerId));
        else if (saved && action === 'merge') router.push('/admin/directory?tab=history&entity=' + encodeURIComponent(id));
        else if (saved) setResult(saved);
      }}
    >
      <p className="font-semibold">{effect || label}</p>
      <p>{hint}</p>
      <label className="block">
        Decision note
        <textarea
          required
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="mt-1 block w-full rounded-lg border border-cream-300 p-2"
        />
      </label>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button disabled={saving || !reason.trim()} className="btn-primary">
          {saving ? 'Saving…' : 'Confirm ' + label.toLowerCase()}
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={saving}
          onClick={() => {
            setOpen(false);
            setError('');
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
