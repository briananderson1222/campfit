'use client';

import { useState } from 'react';
import { useAdminSave } from './use-admin-save';
import { AlertTriangle, Check, Loader2, X } from 'lucide-react';

export function AttestationActions({
  attestationId,
  status,
  onUpdated,
  invalidationReason = 'Invalidated from trust ops',
}: {
  attestationId: string;
  status: string;
  onUpdated?: () => void;
  invalidationReason?: string;
}) {
  const { saveJson, error } = useAdminSave();
  const [busy, setBusy] = useState<string | null>(null);

  async function submit(action: 'recheck' | 'mark_stale' | 'invalidate') {
    if (action === 'invalidate' && !window.confirm('Invalidate this attestation?')) return;
    if (
      action === 'recheck' &&
      status === 'INVALIDATED' &&
      !window.confirm('Reactivate this attestation and clear its invalidation reason?')
    )
      return;
    setBusy(action);
    const result = await saveJson(`/api/admin/attestations/${attestationId}`, { action, invalidationReason });
    setBusy(null);
    if (result) onUpdated?.();
  }

  return (
    <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-[repeat(auto-fit,minmax(6.75rem,1fr))]">
      {error && (
        <p role="alert" className="col-span-full text-xs text-red-600">
          {error}
        </p>
      )}
      <button
        onClick={() => submit('recheck')}
        disabled={busy !== null}
        className="btn-secondary min-h-11 px-2 text-xs gap-1.5"
      >
        {busy === 'recheck' ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Check className="h-3.5 w-3.5" />
        )}
        {status === 'INVALIDATED' ? 'Reactivate' : 'Mark rechecked'}
      </button>
      {status === 'ACTIVE' && (
        <button
          onClick={() => submit('mark_stale')}
          disabled={busy !== null}
          className="btn-secondary min-h-11 px-2 text-xs gap-1.5"
        >
          {busy === 'mark_stale' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <AlertTriangle className="h-3.5 w-3.5" />
          )}
          Mark stale
        </button>
      )}
      {status !== 'INVALIDATED' && (
        <button
          onClick={() => submit('invalidate')}
          disabled={busy !== null}
          className="btn-secondary min-h-11 px-2 text-xs gap-1.5 text-red-600"
        >
          {busy === 'invalidate' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <X className="h-3.5 w-3.5" />
          )}
          Invalidate
        </button>
      )}
    </div>
  );
}
