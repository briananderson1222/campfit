'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/** Keep the editor and draft open unless the server confirms the write. */
export function useAdminSave() {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();

  async function saveJson<T>(url: string, body: object, method = 'PATCH'): Promise<T | undefined> {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch(url, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok || !result || result.error) {
        setError(res.status === 401 ? 'Sign in again to save changes.' :
          (res.status < 500 && result?.error) || 'Could not save changes. Try again.');
        return;
      }
      router.refresh();
      return result as T;
    } catch {
      setError('Could not save changes. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  return { saving, error, setError, saveJson };
}
