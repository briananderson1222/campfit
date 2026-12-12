'use client';

import { useId, useState } from 'react';
import { Button, Dialog, Field, Textarea } from '@kontourai/ui/react';

export type SiteHint = {
  id: string;
  hint: string;
  active: boolean;
  createdBy?: string;
};

export function SiteHints({ domain, initialHints = [], proposalId }: {
  domain: string;
  initialHints?: SiteHint[];
  proposalId?: string;
}) {
  const id = useId();
  const [hints, setHints] = useState(initialHints);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState<SiteHint>();
  const [message, setMessage] = useState('');

  async function save(method: 'POST' | 'PATCH' | 'DELETE', hint?: SiteHint) {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/admin/site-hints' + (hint ? '/' + hint.id : ''), {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'DELETE' ? undefined : JSON.stringify(hint ? { active: !hint.active } : {
          domain, hint: draft.trim(), ...(proposalId && { source: 'from_review', sourceId: proposalId }),
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !(method === 'DELETE' ? result?.ok : result?.id)) {
        setError(result?.error ?? 'Could not save this change. Try again.');
        return;
      }
      if (method === 'DELETE') {
        setHints(prev => prev.filter(h => h.id !== hint?.id));
        setRemoving(undefined);
        setMessage('Hint deleted.');
      } else if (hint) {
        setHints(prev => prev.map(h => h.id === hint.id ? result : h));
        setMessage(result.active ? 'Hint enabled.' : 'Hint paused.');
      } else {
        setHints(prev => [...prev, result]);
        setDraft('');
        setMessage('Hint saved.');
      }
    } catch {
      setError('Could not save this change. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  const alert = error && <p role="alert" className="text-sm text-red-600">{error}</p>;
  return (
    <section className="glass-panel admin-surface-raised p-5 space-y-3 text-sm">
      <h2 className="font-semibold">{proposalId ? 'Add a crawl hint' : 'Crawl hints'}</h2>
      <p>Active hints guide future crawls of every camp on <strong>{domain}</strong>.</p>
      {hints.map(h => (
        <div key={h.id} className="flex flex-wrap gap-2 items-center border-t border-cream-300 pt-2">
          <p className="flex-1 basis-48 break-words">{!h.active && <strong>Paused · </strong>}{h.hint}
            {h.createdBy && <span className="block text-xs admin-text-muted">{h.createdBy}</span>}
          </p>
          <Button disabled={saving} onClick={() => save('PATCH', h)}>{h.active ? 'Pause' : 'Enable'}</Button>
          <Button disabled={saving} onClick={() => { setError(''); setRemoving(h); }}>Delete</Button>
        </div>
      ))}
      <Field htmlFor={id} label="New hint">
        <Textarea id={id} disabled={saving} value={draft} rows={2} onChange={e => setDraft(e.target.value)} />
      </Field>
      <Button disabled={saving || !draft.trim()} onClick={() => save('POST')}>Save hint</Button>
      {message && <p role="status">{message}</p>}
      {removing ? (
        <Dialog open title="Delete crawl hint?" dismissible={!saving}
          onClose={() => { setRemoving(undefined); setError(''); }}
          actions={<>
            <Button disabled={saving} onClick={() => { setRemoving(undefined); setError(''); }}>Cancel</Button>
            <Button disabled={saving} onClick={() => save('DELETE', removing)}>Delete hint</Button>
          </>}>
          <p>{removing.hint}</p>
          {alert}
        </Dialog>
      ) : alert}
    </section>
  );
}
