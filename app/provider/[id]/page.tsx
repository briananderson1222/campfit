import { detailAnswers } from '@/lib/provider-details';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { listingFor, requestListing, suggestChange } from '@/lib/listing-access';
import { ProviderListing } from '../provider-listing';
import { domainMatches } from '@/lib/provider';
import { account } from '../account';

export const metadata = { title: 'Provider updates', robots: { index: false, follow: false } };
async function submit(id: string, form: FormData) {
  'use server';
  const user = await account();
  const value = (key: string) => String(form.get(key) ?? '');
  const action = value('action');
  if (!user || form.get('confirm') !== 'on' || !['request', 'update', 'feedback', 'recrawl'].includes(action))
    notFound();
  const answers = detailAnswers(form);
  const ok =
    action === 'request'
      ? await requestListing(id, user)
      : await suggestChange(
          id,
          user.id,
          user.email,
          value('detail'),
          value('source'),
          action === 'feedback'
            ? {
                kind: 'feedback',
                proposal: value('proposal'),
                version: value('version'),
                verdict: value('verdict'),
              }
            : action === 'recrawl'
              ? { kind: 'recrawl' }
              : answers.length
                ? { kind: 'missing', version: value('detailsVersion'), answers }
                : { kind: 'update' },
        );
  redirect('/provider/' + encodeURIComponent(id) + '?result=' + (ok ? action : 'error'));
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
  if (!user) {
    const next = encodeURIComponent('/provider/' + encodeURIComponent(id));
    return (
      <section className="mx-auto max-w-xl p-6 space-y-4">
        <h1 className="text-xl font-bold">Provider updates</h1>
        <p>Sign in with a confirmed work email to request access.</p>
        <div className="flex flex-wrap gap-3">
          <Link href={'/auth/login?next=' + next} className="btn-primary">
            Sign in
          </Link>
          <Link href={'/auth/signup?next=' + next} className="btn-secondary">
            Create an account
          </Link>
        </div>
      </section>
    );
  }
  const listing = await listingFor(id, user.id, user.email);
  if (!listing) notFound();
  return (
    <ProviderListing
      listing={{ ...listing, approved: !!listing.approved, requested: !!listing.requested }}
      actor={{ email: user.email, send: submit.bind(null, id) }}
      match={domainMatches(user.email, listing.website)}
      result={result}
    />
  );
}
