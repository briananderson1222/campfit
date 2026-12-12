'use client';

import { useAdminSave } from '@/components/admin/use-admin-save';

import { useState } from 'react';
import { isValidHttpUrl } from '@/lib/admin/onboarding-validation';
import { Link2, Check, X, Loader2 } from 'lucide-react';

export function UrlEditor({ campId, initialUrl }: { campId: string; initialUrl?: string | null }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(initialUrl ?? '');
  const { saving, error, setError, saveJson } = useAdminSave();
  const [saved, setSaved] = useState(false);

  async function save() {
    const websiteUrl = value.trim();
    if (!websiteUrl || !isValidHttpUrl(websiteUrl)) return setError('Enter one full http or https website address.');
    if (await saveJson(`/api/admin/camps/${campId}`, { websiteUrl })) setSaved(true);
  }

  if (saved) {
    return (
      <span className="flex items-center gap-1 text-xs text-pine-600 font-medium">
        <Check className="w-3.5 h-3.5" /> Saved
      </span>
    );
  }

  if (!editing) {
    return (
      <button
        onClick={() => setEditing(true)}
        className="flex items-center gap-1 text-xs px-2 py-1 rounded-lg bg-red-50 border border-red-200 text-red-500 hover:bg-red-100 transition-colors font-medium"
      >
        <Link2 className="w-3 h-3" /> {initialUrl ? 'Fix URL' : 'Add URL'}
      </button>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1 min-w-0">
      <input
        disabled={saving}
        aria-label="Camp website"
        autoFocus
        type="url"
        placeholder="https://..."
        value={value}
        onChange={e => setValue(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false); }}
        className="text-xs border border-cream-300 rounded px-1.5 py-1 min-w-0 flex-1 w-44 focus:outline-none focus:border-pine-400"
      />
      <button aria-label="Save website" onClick={save} disabled={saving || !value.trim()}
        className="p-1 rounded text-pine-600 hover:bg-pine-50 disabled:opacity-40 transition-colors">
        {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
      </button>
      <button aria-label="Cancel edit" disabled={saving} onClick={() => { setEditing(false); setError(''); }}
        className="p-1 rounded text-bark-300 hover:bg-cream-100 transition-colors">
        <X className="w-3.5 h-3.5" />
      </button>
      {error && <span role="alert" className="basis-full text-xs text-red-600">{error}</span>}
    </div>
  );
}
