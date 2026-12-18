'use client';

import { useAdminSave } from '@/components/admin/use-admin-save';

export function RetireCase({ id, name, retired, chat }: { id: string; name: string; retired: boolean; chat?: boolean }) {
  const { saving, error, saveJson } = useAdminSave();
  return (
    <>
      <button
        type="button"
        className="min-h-11 text-sm font-semibold text-pine-700 underline underline-offset-4 disabled:opacity-50"
        disabled={saving}
        aria-label={`${retired ? 'Bring back' : 'Retire'} the case for ${name}`}
        onClick={() => saveJson(chat ? '/api/admin/evals/chat-cases' : '/api/admin/evals/cases', { id, retired: !retired })}
      >
        {retired ? 'Bring back' : 'Retire'}
      </button>
      {error && <span role="alert" className="block text-xs text-red-700 dark:text-red-300">{error}</span>}
    </>
  );
}

export function StopRun({ id }: { id: string }) {
  const { saving, error, saveJson } = useAdminSave();
  return (
    <>
      <button
        type="button"
        className="min-h-11 text-sm font-semibold text-pine-700 underline underline-offset-4 disabled:opacity-50"
        disabled={saving}
        onClick={() => saveJson('/api/admin/evals/runs', { id })}
      >
        Stop this run
      </button>
      {error && <span role="alert" className="block text-xs text-red-700 dark:text-red-300">{error}</span>}
    </>
  );
}
