import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { listingFor, requestListing, suggestChange } from '@/lib/listing-access';
import { createClient } from '@/lib/supabase/server';

export const metadata = { title: 'Provider updates', robots: { index: false, follow: false } };
async function account() {
  const {
    data: { user },
  } = await (await createClient()).auth.getUser();
  return user?.email && user.email_confirmed_at ? { id: user.id, email: user.email, name: '' } : null;
}
async function submit(id: string, form: FormData) {
  'use server';
  const user = await account();
  if (!user || form.get('confirm') !== 'on') notFound();
  const request = form.get('action') === 'request';
  const success = request
    ? await requestListing(id, user)
    : await suggestChange(
        id,
        user.id,
        user.email,
        String(form.get('detail') || ''),
        String(form.get('source') || ''),
      );
  redirect(
    '/provider/' +
      encodeURIComponent(id) +
      '?result=' +
      (success ? (request ? 'requested' : 'submitted') : 'error'),
  );
}
export default async function Provider({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ result?: string }>;
}) {
  const { id } = await params;
  const { result } = await searchParams;
  const user = await account();
  if (!user)
    return (
      <section className="mx-auto p-6 space-y-4">
        <h1 className="text-xl font-bold">Provider updates</h1>
        <p>Sign in with a confirmed work email to request access.</p>
        <Link
          href={'/auth/login?next=' + encodeURIComponent('/provider/' + encodeURIComponent(id))}
          className="btn-primary"
        >
          Sign in
        </Link>
      </section>
    );
  const listing = await listingFor(id, user.id, user.email);
  if (!listing) notFound();
  return (
    <section className="mx-auto max-w-xl p-6 space-y-4">
      <h1 className="font-display text-2xl font-bold">Provider updates · {listing.name}</h1>
      <p>Signed in as {user.email}. Changes go to local reviewers before publication.</p>
      {result === 'error' && (
        <p role="alert">
          Couldn’t submit. Check the official website address. Only one update can be pending at a time. Contact
          CampFit if you need help.
        </p>
      )}
      {result === 'submitted' && listing.approved && <p role="status">Update sent for review.</p>}
      {listing.requested && !listing.approved ? (
        <p role="status">Your request is awaiting review. Return here to check access.</p>
      ) : (
        <form action={submit.bind(null, id)} className="space-y-4">
          {listing.approved ? (
            <>
              <label className="block">
                What should change? Include the season and session.
                <textarea name="detail" className="input-field w-full" required minLength={10} maxLength={900} />
              </label>
              <label className="block">
                Public source on the listed website (HTTPS, no query parameters)
                <input name="source" type="url" className="input-field w-full" required maxLength={1000} />
              </label>
            </>
          ) : (
            <p>
              A site admin will check your email against the provider’s public contact information. Access applies
              only to this listing and lasts up to one year.
            </p>
          )}
          <label className="block">
            <input type="checkbox" name="confirm" required /> I represent this program and have left out private
            family information.
          </label>
          <button className="btn-primary" name="action" value={listing.approved ? 'suggest' : 'request'}>
            {listing.approved ? 'Submit update' : 'Request listing access'}
          </button>
        </form>
      )}
      <Link href="/contact" className="underline">
        Contact CampFit
      </Link>
    </section>
  );
}
