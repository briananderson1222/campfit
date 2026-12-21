'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export function SeasonDecision({ reportId, version, canApply, manual }: {
  reportId: string;
  version: string;
  canApply: boolean;
  manual: number;
}) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function decide(decision: 'apply' | 'reject' | 'clarify') {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/admin/provider-season/' + encodeURIComponent(reportId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, note, version }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) setError(result?.error ?? 'Couldn’t save this decision.');
      else router.refresh();
    } catch {
      setError('Couldn’t save this decision.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Decision" className="glass-panel space-y-3 p-4">
      <label className="block text-sm font-semibold">
        Message to the provider (optional; required to ask a question)
        <textarea className="input-field mt-1" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {manual > 0 && (
        <p className="text-sm">
          {manual} deadline or care-fee change{manual === 1 ? '' : 's'} will be accepted for entry in Camp Data, not written automatically.
        </p>
      )}
      {error && <p role="alert" className="font-semibold">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary" disabled={busy || !canApply} onClick={() => decide('apply')}>
          Apply
        </button>
        <button type="button" className="btn-secondary" disabled={busy || !note.trim()} onClick={() => decide('clarify')}>
          Ask to clarify
        </button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => decide('reject')}>
          Reject
        </button>
      </div>
    </section>
  );
}
