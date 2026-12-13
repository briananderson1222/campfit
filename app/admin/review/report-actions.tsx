'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Dialog, Field, Textarea } from '@kontourai/ui/react';

export function ReportActions({ reportId, campName, campSlug, communitySlug, description }: {
  reportId: string; campName: string; campSlug: string; communitySlug: string; description: string;
}) {
  const router = useRouter();
  const id = useId();
  const [status, setStatus] = useState<'REVIEWED' | 'DISMISSED'>();
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  async function submit() {
    setSaving(true);
    setError('');
    try {
      const response = await fetch(`/api/admin/reports/${reportId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, adminNotes: notes }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) {
        setError(result?.error ?? 'Could not save this decision. Try again.');
        return;
      }
      setSaved(true);
      router.refresh();
    } catch {
      setError('Could not save this decision. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  if (saved) return <p role="status">{status === 'REVIEWED' ? 'Reviewed' : 'Dismissed'}</p>;
  const action = status === 'REVIEWED' ? 'Mark reviewed' : 'Dismiss';
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <a href={`/c/${communitySlug}/camps/${campSlug}`} target="_blank" rel="noopener noreferrer" className="underline">Public listing</a>
      <button onClick={() => setStatus('REVIEWED')} className="btn-secondary">Mark reviewed</button>
      <button onClick={() => setStatus('DISMISSED')} className="text-red-600 hover:underline">Dismiss</button>
      {status && (
        <Dialog open title={action} dismissible={!saving} onClose={() => { setStatus(undefined); setError(''); }}
          actions={<>
            <Button disabled={saving} onClick={() => { setStatus(undefined); setError(''); }}>Cancel</Button>
            <Button variant="primary" disabled={saving} onClick={submit}>{saving ? 'Saving…' : action}</Button>
          </>}>
          <p className="font-semibold [overflow-wrap:anywhere]">{campName}</p>
          <blockquote className="my-3 whitespace-pre-wrap [overflow-wrap:anywhere]">{description}</blockquote>
          <p className="mb-4">This closes the correction. Edit the camp separately to change its public listing.</p>
          <Field htmlFor={id} label="Internal note (optional)">
            <Textarea id={id} value={notes} rows={3} onChange={e => setNotes(e.target.value)} />
          </Field>
          {error && <p role="alert" className="mt-3 text-red-600">{error}</p>}
        </Dialog>
      )}
    </div>
  );
}
