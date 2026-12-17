import { SUMMER_YEAR } from '@/lib/types';
import Link from 'next/link';
import { providerHost } from '@/lib/provider';
import type { listingFor } from '@/lib/listing-access';

function Confirm() {
  return (
    <label className="block">
      <input type="checkbox" name="confirm" required /> I represent this program and have left out private
      family information.
    </label>
  );
}
type Listing = Omit<NonNullable<Awaited<ReturnType<typeof listingFor>>>, 'approved' | 'requested'> & {
  approved: boolean;
  requested: boolean;
};

export function ProviderListing({
  listing,
  match,
  actor,
  result,
}: {
  listing: Listing;
  match: boolean;
  result?: string;
  actor: { email: string; send: (form: FormData) => Promise<void> } | { preview: string };
}) {
  const preview = 'preview' in actor;
  const send = preview ? undefined : actor.send;
  return (
    <article className="mx-auto max-w-2xl px-4 py-10 space-y-5 wrap-anywhere text-bark-700 dark:text-cream-200">
      <Link className="underline" href={preview ? actor.preview : '/provider'}>
        ← My listings
      </Link>
      <h1 className="font-display text-2xl font-bold">Provider updates · {listing.name}</h1>
      <p>{!preview && <>Signed in as {actor.email}. </>}Changes go to local reviewers before publication.</p>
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
          <ProviderForm send={send} panel>
            <p>
              {match
                ? 'Your email domain matches the camp website.'
                : 'Your email domain differs from the camp website. You can still request a manual check.'}{' '}
              A site admin will independently check the provider’s public contact details. Access applies only
              to this listing and lasts up to one year.
            </p>
            <Confirm />
            <button className="btn-primary" name="action" value="request">
              Request listing access
            </button>
          </ProviderForm>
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
                  <ProviderForm send={send}>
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
                  </ProviderForm>
                )}
              </div>
            ))}
          </section>
          <section className="glass-panel p-5 space-y-4">
            <h2 className="font-display text-xl font-bold">Suggest an update</h2>
            {listing.pending ? (
              <p role="status">Update sent for review.</p>
            ) : (
              <ProviderForm send={send}>
                {!!listing.details?.fields.length && (
                  <section aria-label="Missing listing details" className="space-y-3">
                    <h3 className="font-bold">Fill in missing details</h3>
                    <p>
                      These details are missing for all or some sessions in {SUMMER_YEAR}. Fill in any you
                      know. Include dates and the applicable location or track. If care isn’t offered, say so.
                    </p>
                    {listing.details.sessions.length > 0 && (
                      <details>
                        <summary className="cursor-pointer underline">
                          Listed sessions ({listing.details.sessions.length})
                        </summary>
                        <ul className="text-sm max-h-56 overflow-y-auto divide-y divide-current/20">
                          {listing.details.sessions.map((session, i) => (
                            <li className="py-2" key={i}>
                              {session}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                    <input type="hidden" name="detailsVersion" value={listing.details.version} />
                    {listing.details.fields.map(({ key, label }) => (
                      <label key={key} className="block font-semibold">
                        {label}
                        <input
                          className="input-field mt-1 w-full font-normal"
                          type="text"
                          maxLength={350}
                          name={'missing.' + key}
                        />
                      </label>
                    ))}
                    <p className="text-sm">
                      Or describe another correction below. Staff will check your source before updating the
                      listing.
                    </p>
                  </section>
                )}
                <label className="block">
                  What should change? Include the season and session. For aftercare, include pickup time and
                  any extra fee.
                  <textarea
                    name="detail"
                    className="input-field w-full"
                    required={!listing.details?.fields.length}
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
              </ProviderForm>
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
              <ProviderForm send={send}>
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
              </ProviderForm>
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

function ProviderForm({
  send,
  panel,
  children,
}: {
  send?: (form: FormData) => Promise<void>;
  panel?: boolean;
  children: React.ReactNode;
}) {
  const className = 'space-y-4 min-w-0' + (panel ? ' glass-panel p-5' : '');
  return send ? (
    <form action={send} className={className}>
      {children}
    </form>
  ) : (
    <fieldset disabled className={className}>
      {children}
    </fieldset>
  );
}
