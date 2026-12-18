'use client';

import { useAdminSave } from '@/components/admin/use-admin-save';
import { Loader2, Trash2 } from 'lucide-react';

export function PersonRoleActions({ roleType, roleId }: { roleType: 'camp' | 'provider'; roleId: string }) {
  const { saving: busy, error, saveJson } = useAdminSave();

  async function remove() {
    if (!window.confirm(`Remove this ${roleType} role? The person will stay in the directory.`)) return;
    await saveJson(`/api/admin/people/roles/${roleType}/${roleId}`, {}, 'DELETE');
  }

  return (
    <>
      {error && <p role="alert">{error}</p>}
      <button onClick={remove} disabled={busy} className="btn-secondary text-xs gap-1.5 text-red-600">
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
        Remove
      </button>
    </>
  );
}
