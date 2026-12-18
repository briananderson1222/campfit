import Link from 'next/link';
import { domainMatches } from '@/lib/provider';
import { AdminHeading } from '@/components/admin/workspace';
import { decideListing, listingRequests } from '@/lib/listing-access';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { notFound } from 'next/navigation';
import { requireAdminAccess } from '@/lib/admin/access';
import { openRequests, deleteRequest } from '@/lib/private-requests';
import { RequestLinks } from '@/components/admin/request-links';

async function resolve(form: FormData) {
  'use server';
  const auth = await requireAdminAccess();
  if ('error' in auth || !auth.access.isAdmin) notFound();
  const id = form.get('id');
  if (typeof id !== 'string' || form.get('confirm') !== 'on') return;
  await deleteRequest(id);
  revalidatePath('/admin/requests');
  revalidatePath('/admin');
}

async function decide(form:FormData) {
  'use server';
  const auth=await requireAdminAccess();
  if('error' in auth || !auth.access.isAdmin || form.get('confirm')!=='on') notFound();
  const ok=await decideListing(auth.access,String(form.get('id')),String(form.get('action')),String(form.get('source')));
  revalidatePath('/admin/requests');
  revalidatePath('/admin');
  redirect('/admin/requests?decision='+(ok?'saved':'error'));
}

export default async function RequestsPage({searchParams}:{searchParams:Promise<{decision?:string;view?:string}>}) {
  const auth = await requireAdminAccess();
  if ('error' in auth || !auth.access.isAdmin) notFound();
  const {decision,view}=await searchParams;
  const [rows,requests]=await Promise.all([view==='access'?[]:openRequests(view==='provider'),view==='provider'?[]:listingRequests(auth.access)]);
  const access=view==='access'?requests.filter(request=>!request.approved):requests;
  return <section className="space-y-5">
    <AdminHeading title="Private requests" description="Admins only · Review access and reply to messages." />
    <div className="max-w-3xl space-y-4">
    {(view==='provider'||view==='access') && <p>{view==='provider'?'New camp requests, suggestions and inquiries':'Pending access requests'} · <Link className="underline" href="/admin/requests">Show all private requests</Link></p>}
    {decision==='error' && <p role="alert">Decision failed. Use a public HTTPS page on the listed host without query parameters. You cannot approve yourself.</p>}
    {decision==='saved' && <p role="status">Access updated.</p>}
    {access.map(a=><form key={a.id} id={'access-'+a.id} action={decide} className="glass-panel p-5 space-y-3 wrap-anywhere scroll-mt-24">
      <h2 className="font-bold">{a.approved?'Approved representative':'Listing access request'} · {a.name} · {a.area}</h2>
      <input type="hidden" name="id" value={a.id}/>
      <p>{a.email} · {domainMatches(a.email,a.website) ? 'Email domain matches site' : 'No direct domain match'} · <a className="underline" href={safeExternalHref(a.website)} target="_blank" rel="noopener noreferrer">Check official site</a></p>
      {!a.approved && <label className="block">Official page identifying this contact (required for approval)
        <input className="input-field w-full" name="source" type="url" maxLength={1000} /></label>}
      <label className="block"><input type="checkbox" name="confirm" required/> {a.approved?'Remove access to submit updates':'I checked the provider’s published contact details independently'}</label>
      {!a.approved && <button className="btn-primary mr-4" name="action" value="approve">Approve representative</button>}
      <button className="btn-secondary" name="action" value="close">{a.approved?'Revoke access':'Decline request'}</button>
    </form>)}
    {!rows.length && !access.length && <p>No open requests.</p>}
    {rows.length > 0 && <div>
      <h2 className="text-lg font-bold">Messages ({rows.length})</h2>
      <p className="text-sm">Reply from your mailbox, then remove the request. Messages expire after 30 days. Oldest 50 first.</p>
    </div>}
    {rows.map(row => <article key={row.id} id={'request-'+row.id} className="glass-panel p-5 space-y-3 wrap-anywhere scroll-mt-24">
      <h2 className="font-bold">{row.topic} · {row.createdAt.toLocaleString('en-US', { timeZone: 'America/Denver' })} MT</h2>
      <a className="underline" href={'mailto:' + encodeURIComponent(row.email).replace('%40','@')}>Reply to {row.email}</a>
      <p className="whitespace-pre-wrap">{row.message}</p>
      <RequestLinks message={row.message} />
      <form action={resolve} className="flex items-center flex-wrap gap-4">
        <input type="hidden" name="id" value={row.id} />
        <label><input type="checkbox" name="confirm" required /> I’ve handled this request</label>
        <button className="btn-secondary">Delete message</button>
      </form>
    </article>)}
    </div>
  </section>;
}
