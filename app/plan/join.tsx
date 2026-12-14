'use client';

import Link from 'next/link';
import { useSyncExternalStore, useEffect } from 'react';
import { editPlan } from './actions';

const subscribe = (notify: () => void) => {
  window.addEventListener('hashchange',notify);
  return () => window.removeEventListener('hashchange',notify);
};
const storage = 'campfit:plan';
function invitation() {
  const code = new URLSearchParams(location.hash.slice(1)).get('join');
  if (code) return code.slice(0,64);
  if (location.search === '?resume=1') {
    try {
      const stored = JSON.parse(sessionStorage.getItem(storage) || 'null');
      if (stored?.until > Date.now() && typeof stored.code === 'string') return stored.code;
    } catch { /* An invitation can always be reopened manually. */ }
  }
  return '';
}
const blank = () => '';

// Keep the invitation out of request URLs, auth redirects and analytics.
// Restore an invitation in the same tab after sign-in. Acceptance is explicit.
export function Join({ email }: { email?: string }) {
  const code = useSyncExternalStore(subscribe, invitation, blank);
  useEffect(() => {
    if (!email && code) {
      try { sessionStorage.setItem(storage, JSON.stringify({ code, until: Date.now()+900000 })); }
      catch { /* Storage is optional. */ }
    }
  }, [email,code]);
  if (!email) return <div className="glass-panel p-5 space-y-4">
    <h2 className="text-xl font-bold">Sign in to plan together</h2>
    <p>Use the address your friend invited. If your invitation doesn’t appear after sign-in, reopen the private link.</p>
    <Link className="btn-primary" href={code ? '/auth/login?next=%2Fplan%3Fresume%3D1' : '/auth/login?next=/plan'}>Sign in</Link>
  </div>;
  if (!code) return null;
  return <form action={editPlan} onSubmit={() => {
    try { sessionStorage.removeItem(storage); } catch { /* Storage is optional. */ }
  }} className="glass-panel p-5 space-y-4">
    <h2 className="text-xl font-bold">{/^(group|third)-/.test(code) ? 'Join a three-family plan' : 'Join one other family'}</h2>
    <p>Only join if you know who invited you. Every family in this plan, including anyone still invited, can see the choices and session marks you add to this plan.
      Your saved camps, account details and other plans stay private. Any participant can end the plan for everyone.</p>
    <p>Signed in as {email}</p>
    <input type="hidden" name="code" value={code}/>
    <button className="btn-primary" name="action" value="join">Join private plan</button>
  </form>;
}
