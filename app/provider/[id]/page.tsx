import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { listingFor, requestListing, suggestChange } from '@/lib/listing-access';
import { domainMatches, providerHost } from '@/lib/provider';
import { account } from '../account';

export const metadata = { title: 'Provider updates', robots: { index: false, follow: false } };
async function submit(id: string, form: FormData) {
  'use server';
  const user = await account();
  const value = (key: string) => String(form.get(key) ?? '');
  const action = value('action');
  if (!user || form.get('confirm') !== 'on' || !['request', 'update', 'feedback', 'recrawl'].includes(action))
    notFound();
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
              : { kind: 'update' },
        );
  redirect('/provider/' + encodeURIComponent(id) + '?result=' + (ok ? action : 'error'));
}
function Confirm() {
  return (
    <label className="block">
      <input type="checkbox" name="confirm" required /> I represent this program and have left out private
      family information.
    </label>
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
  const send = submit.bind(null, id);
  return (
    <article className="mx-auto max-w-2xl px-4 py-10 space-y-5 wrap-anywhere text-bark-700 dark:text-cream-200">
      <Link className="underline" href="/provider">
        ← My listings
      </Link>
      <h1 className="font-display text-2xl font-bold">Provider updates · {listing.name}</h1>
      <p>Signed in as {user.email}. Changes go to local reviewers before publication.</p>
      {result === 'error' && (
        <p role="alert">
          Couldn’t submit. Check the source and look for a pending request or changed proposal. Wait 10
          minutes before sending another update.
        </p>
      )}
      {!listing.approved ? (
        listing.requested ? (
          <p role="status">Your request is awaiting review. Return here to check access.</p>
        ) : (
          <form action={send} className="glass-panel p-5 space-y-4">
            <p>
              {domainMatches(user.email, listing.website)
                ? 'Your email domain matches the camp website.'
                : 'Your email domain differs from the camp website. You can still request a manual check.'}{' '}
              A site admin will independently check the provider’s public contact details. Access applies only
              to this listing and lasts up to one year.
            </p>
            <Confirm />
            <button className="btn-primary" name="action" value="request">
              Request listing access
            </button>
          </form>
        )
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="font-display text-xl font-bold">Proposed changes</h2>
            {listing.proposals.length ? (
              <p>
                These suggestions come from the listed website. Check the details shown here. Staff will
                review your feedback and decide what to publish.
              </p>
            ) : (
              <p>No proposed website changes to check right now.</p>
            )}
            {listing.proposals.map((p) => (
              <div key={p.id} className="glass-panel p-5 space-y-4">
                <dl className="space-y-3">
                  {p.changes.map(({ label, values }) => (
                    <div key={label}>
                      <dt className="font-bold">{label}</dt>
                      {values.map((v, i) => (
                        <dd key={i}>{v}</dd>
                      ))}
                    </div>
                  ))}
                </dl>
                {p.sent ? (
                  <p role="status">Feedback sent for review.</p>
                ) : (
                  <form action={send} className="space-y-4">
                    <input type="hidden" name="proposal" value={p.id} />
                    <input type="hidden" name="version" value={p.version} />
                    <label className="block">
                      How do the details shown here look?
                      <select name="verdict" required className="input-field w-full" defaultValue="">
                        <option disabled value="">
                          Choose a response
                        </option>
                        <option>Looks accurate</option>
                        <option>Needs a correction</option>
                        <option>Unsure</option>
                      </select>
                    </label>
                    <label className="block">
                      Feedback (at least 10 characters for corrections or questions)
                      <textarea name="detail" className="input-field w-full" maxLength={900} />
                    </label>
                    <Confirm />
                    <button name="action" value="feedback" className="btn-primary">
                      Send feedback
                    </button>
                  </form>
                )}
              </div>
            ))}
          </section>
          <section className="glass-panel p-5 space-y-4">
            <h2 className="font-display text-xl font-bold">Suggest an update</h2>
            {listing.pending ? (
              <p role="status">Update sent for review.</p>
            ) : (
              <form action={send} className="space-y-4">
                <label className="block">
                  What should change? Include the season and session. For aftercare, include pickup time and
                  any extra fee.
                  <textarea
                    name="detail"
                    className="input-field w-full"
                    required
                    minLength={10}
                    maxLength={900}
                  />
                </label>
                <label className="block">
                  Public source on {providerHost(listing.website) || 'the listed website'} (HTTPS, no query
                  parameters)
                  <input
                    name="source"
                    type="url"
                    className="input-field w-full"
                    required
                    maxLength={1000}
                    defaultValue={
                      listing.website.startsWith('https://') && !/[?#]/.test(listing.website)
                        ? listing.website
                        : ''
                    }
                  />
                </label>
                <Confirm />
                <button className="btn-primary" name="action" value="update">
                  Submit update
                </button>
              </form>
            )}
          </section>
          <section className="glass-panel p-5 space-y-3">
            <h2 className="font-display text-xl font-bold">Request a website recheck</h2>
            <p>
              Staff decide whether to crawl the listed website again. A request does not start a crawl. One
              request per listing every seven days.
            </p>
            {listing.held ? (
              <p role="status">A recheck was requested recently or is awaiting review.</p>
            ) : (
              <form action={send} className="space-y-4">
                <label className="block">
                  What changed on your website?
                  <textarea
                    name="detail"
                    className="input-field w-full"
                    required
                    minLength={10}
                    maxLength={900}
                  />
                </label>
                <label className="block">
                  <input type="checkbox" name="confirm" required /> I’ve left out private information and want
                  staff to check our site.
                </label>
                <button className="btn-secondary" name="action" value="recrawl">
                  Request recheck
                </button>
              </form>
            )}
          </section>
        </>
      )}
      <Link href="/contact" className="underline">
        Contact CampFit
      </Link>
    </article>
  );
}
