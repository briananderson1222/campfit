import { revalidatePath } from 'next/cache';
import { notFound } from 'next/navigation';
import { requireAdminAccess } from '@/lib/admin/access';
import { openRequests, deleteRequest } from '@/lib/private-requests';

async function resolve(form: FormData) {
  'use server';
  const auth = await requireAdminAccess();
  if ('error' in auth || !auth.access.isAdmin) notFound();
  const id = form.get('id');
  if (typeof id !== 'string' || form.get('confirm') !== 'on') return;
  await deleteRequest(id);
  revalidatePath('/admin/inbox');
  revalidatePath('/admin');
}

export default async function Inbox() {
  const auth = await requireAdminAccess();
  if ('error' in auth || !auth.access.isAdmin) notFound();
  const rows = await openRequests();
  return <section className="space-y-5 max-w-3xl">
    <h1 className="font-display text-3xl font-bold">Private requests</h1>
    <p>Only site admins can read these messages. Reply from your mailbox, then remove the request.
      The daily cleanup removes messages after 30 days. Showing the oldest 50 first.</p>
    {!rows.length && <p>No open requests.</p>}
    {rows.map(row => <article key={row.id} className="glass-panel p-5 space-y-3 wrap-anywhere">
      <h2 className="font-bold">{row.topic} · {row.createdAt.toLocaleString('en-US', { timeZone: 'America/Denver' })} MT</h2>
      <a className="underline" href={'mailto:' + encodeURIComponent(row.email).replace('%40','@')}>Reply to {row.email}</a>
      <p className="whitespace-pre-wrap">{row.message}</p>
      <form action={resolve} className="flex items-center flex-wrap gap-4">
        <input type="hidden" name="id" value={row.id} />
        <label><input type="checkbox" name="confirm" required /> I’ve handled this request</label>
        <button className="btn-secondary">Delete message</button>
      </form>
    </article>)}
  </section>;
}
