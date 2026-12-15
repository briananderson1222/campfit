'use client';

import { useState } from 'react';
import { useAdminSave } from './use-admin-save';
import { Check, Loader2, RotateCcw, X } from 'lucide-react';

export function ReviewFlagActions({
  flagId,
  status,
  onUpdated,
}: {
  flagId: string;
  status: string;
  onUpdated?: () => void;
}) {
  const { saveJson, error } = useAdminSave();
  const [busy, setBusy] = useState<string | null>(null);

  async function submit(action: 'resolve' | 'dismiss' | 'reopen') {
    setBusy(action);
    const result = await saveJson(`/api/admin/flags/${flagId}`, { action });
    setBusy(null);
    if (result) onUpdated?.();
  }

  if (status === 'OPEN') {
    return (
      <div className="flex flex-wrap gap-2">
        {error && (
          <p role="alert" className="w-full text-xs text-red-600">
            {error}
          </p>
        )}
        <button
          onClick={() => submit('resolve')}
          disabled={busy !== null}
          className="btn-secondary min-h-11 flex-1 px-3 text-sm gap-1.5 sm:flex-none"
        >
          {busy === 'resolve' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Check className="h-3.5 w-3.5" />
          )}
          Resolve
        </button>
        <button
          onClick={() => submit('dismiss')}
          disabled={busy !== null}
          className="btn-secondary min-h-11 flex-1 px-3 text-sm gap-1.5 sm:flex-none text-red-600"
        >
          {busy === 'dismiss' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <X className="h-3.5 w-3.5" />
          )}
          Dismiss
        </button>
      </div>
    );
  }

  return (
    <>
      {error && (
        <p role="alert" className="w-full text-xs text-red-600">
          {error}
        </p>
      )}
      <button
        onClick={() => submit('reopen')}
        disabled={busy !== null}
        className="btn-secondary min-h-11 flex-1 px-3 text-sm gap-1.5 sm:flex-none"
      >
        {busy === 'reopen' ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <RotateCcw className="h-3.5 w-3.5" />
        )}
        Reopen
      </button>
    </>
  );
}
