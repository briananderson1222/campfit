'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { Flag } from 'lucide-react';
import { Dialog, Field, Select, Textarea } from '@kontourai/ui/react';
import { REPORT_TYPES, REPORT_MIN_LENGTH, REPORT_MAX_LENGTH } from '@/lib/camp-report';
import { createClient } from '@/lib/supabase/client';
import { useHydrated } from '@/lib/use-hydrated';
import './report-dialog.css';

export function ReportButton({ campId, campName }: { campId: string; campName: string }) {
  const id = useId();
  const ready = useHydrated();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [signedIn, setSignedIn] = useState<boolean>();
  const [type, setType] = useState('WRONG_INFO');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submissionId = useRef<string | undefined>(undefined);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const remaining = REPORT_MIN_LENGTH - description.trim().length;
  const login = '/auth/login?next=' + encodeURIComponent(path + '#report');

  useEffect(() => {
    const { data } = createClient().auth.onAuthStateChange((_, session) => {
      setSignedIn(!!session);
      if (session && window.location.hash === '#report') {
        setOpen(true);
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  async function submit() {
    setError('');
    setSubmitting(true);
    try {
      // Keep the same identifier if the server saved the report but the response was lost.
      submissionId.current ??= crypto.randomUUID?.();
      const res = await fetch(`/api/camps/${campId}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, description, submissionId: submissionId.current }),
      });
      if (res.status === 401) {
        setSignedIn(false);
        return;
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error ?? 'Could not confirm delivery. Try again.');
        return;
      }
      setDone(true);
    } catch {
      setError('Could not confirm delivery. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  function close() {
    submissionId.current = undefined;
    setOpen(false);
    setDone(false);
    setError('');
    setDescription('');
    setType('WRONG_INFO');
  }

  return (
    <>
      <button type="button" disabled={!ready || signedIn === undefined} onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 py-2 text-sm text-bark-500 dark:text-cream-300 hover:underline">
        <Flag className="w-4 h-4" aria-hidden /> Report an issue
      </button>
      {open && (
        <Dialog open title="Report an issue" className="report-dialog" onClose={close} dismissible={!submitting}
          actions={done ? <button className="btn-primary" onClick={close}>Done</button> : signedIn ? (
            <button className="btn-primary" disabled={submitting || remaining > 0} onClick={submit}>
              {submitting ? 'Sending…' : 'Send correction'}
            </button>
          ) : (
            <Link className="btn-primary" href={login} target={description ? '_blank' : undefined}>
              {description ? 'Sign in in a new tab' : 'Sign in to continue'}
            </Link>
          )}>
          <p className="font-bold mb-3">{campName}</p>
          {done ? (
            <p role="status">Thanks. Your correction is in the review queue. Staff will check it before changing the listing.</p>
          ) : !signedIn ? (
            <p role="alert">{description
              ? 'Your session expired. Sign in again, then return to this tab to send your draft.'
              : 'Sign in to send a correction. You’ll return here to describe the issue.'}</p>
          ) : (
            <div className="grid gap-4">
              <Field label="Issue type" htmlFor={id + '-type'}>
                <Select id={id + '-type'} value={type} disabled={submitting} onChange={e => setType(e.target.value)}>
                  {Object.entries(REPORT_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </Field>
              <Field label="What should change?" htmlFor={id}>
                <p id={id + '-help'} className="text-sm">Include the session and a public source if you have one.
                  Leave out children’s names and booking details. Staff can see your account email.</p>
                <Textarea id={id} rows={4} value={description} disabled={submitting}
                  aria-describedby={id + '-help ' + id + '-length'} maxLength={REPORT_MAX_LENGTH}
                  onChange={e => setDescription(e.target.value)} />
                <p className="text-sm" id={id + '-length'}>{remaining > 0
                  ? `Add ${remaining} more character${remaining === 1 ? '' : 's'}.`
                  : `${description.length} of ${REPORT_MAX_LENGTH} characters`}</p>
              </Field>
              {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
            </div>
          )}
        </Dialog>
      )}
    </>
  );
}
