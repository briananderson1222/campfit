'use client';

import Link from 'next/link';
import { useActionState, useState } from 'react';
import type { providerListings } from '@/lib/listing-access';
import { submitCamp } from './actions';

type Listings = Awaited<ReturnType<typeof providerListings>>;
function ListingsList({ items, preview }: { items: Listings; preview?: string }) {
  return (
    <ul className="divide-y divide-pine-500/20">
      {items.map((item) => (
        <li key={item.id}>
          <Link
            href={(preview ? preview + '&camp=' : '/provider/') + encodeURIComponent(item.id)}
            prefetch={false}
            className="flex flex-wrap gap-2 items-center justify-between py-4 group"
          >
            <span className="min-w-0">
              <strong className="group-hover:underline">{item.name}</strong>
              <span className="block text-sm">{[item.city, item.host].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="text-sm font-semibold underline">
              {item.approved
                ? item.pending
                  ? 'Update pending'
                  : 'Manage listing'
                : item.requested
                  ? 'Access pending'
                  : 'Request access'}{' '}
              →
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
export function ProviderTools({ listings, preview }: { listings: Listings; preview?: string }) {
  const [query, setQuery] = useState('');
  const [status, send, busy] = useActionState(submitCamp, '');
  const [draft, setDraft] = useState<Record<string, string>>({});
  const mine = listings.filter((l) => l.requested);
  const matches = listings.filter((l) => l.match && !l.requested);
  const search = query.trim().toLowerCase();
  const found = search
    ? listings.filter((l) =>
        [l.name, l.city, l.host, l.organization].some((s) => s?.toLowerCase().includes(search)),
      )
    : [];
  return (
    <>
      {mine.length > 0 && (
        <section className="glass-panel p-5">
          <h2 className="text-xl font-bold">My listings</h2>
          <ListingsList preview={preview} items={mine} />
        </section>
      )}
      <section className="glass-panel p-5 space-y-3">
        <h2 className="font-display text-xl font-bold">Find your camp</h2>
        <p>
          Search by camp, organization, city or website. If your work email uses a different domain, you can
          still request access.
        </p>
        <label className="block font-semibold">
          Search listings
          <input
            className="input-field w-full mt-1"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Camp name or website"
          />
        </label>
        {search ? (
          <>
            <p role="status">
              {found.length
                ? `${found.length} matching listings`
                : 'No matches. Try a shorter name or request a new listing below.'}
            </p>
            <ListingsList preview={preview} items={found} />
          </>
        ) : (
          matches.length > 0 && (
            <>
              <h3 className="font-semibold">Matches your email domain</h3>
              <ListingsList preview={preview} items={matches} />
            </>
          )
        )}
        <a href="#add" className="underline font-semibold">
          Missing a camp? Request a new listing
        </a>
      </section>
      <section id="add" className="glass-panel p-5 space-y-4 scroll-mt-24">
        <h2 className="font-display text-xl font-bold">Add a camp</h2>
        {status === 'received' ? (
          <p role="status">
            Request received. CampFit staff will check your website and can contact you at your account email.
            Your camp is awaiting review.
          </p>
        ) : (
          <>
            <p>
              Send a private request to CampFit staff. Include only public program details. We remove requests
              when resolved or after 30 days.
            </p>
            <form
              action={preview ? undefined : send}
              onSubmit={preview ? (event) => event.preventDefault() : undefined}
            >
              <fieldset disabled={!!preview} className="space-y-4 min-w-0">
                {(
                  [
                    ['organization', 'Organization', 150],
                    ['camp', 'Camp name', 150],
                    ['city', 'City', 100],
                    ['website', 'Official HTTPS page without tracking parameters', 1000],
                    ['season', 'Season and dates, including year', 200],
                    ['hours', 'Daily hours, aftercare pickup and fees (optional)', 300],
                  ] as const
                ).map(([name, label, max]) => (
                  <label key={name} className="block font-semibold">
                    {label}
                    <input
                      name={name}
                      value={draft[name] ?? ''}
                      onChange={(e) => setDraft({ ...draft, [name]: e.target.value })}
                      className="input-field mt-1 w-full"
                      type={name === 'website' ? 'url' : 'text'}
                      required={name !== 'hours'}
                      maxLength={max}
                    />
                  </label>
                ))}
                <label className="block font-semibold">
                  Ages, tuition and other details (optional)
                  <textarea
                    name="notes"
                    value={draft.notes ?? ''}
                    onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                    rows={3}
                    maxLength={900}
                    className="input-field w-full mt-1"
                  />
                </label>
                <label className="block">
                  <input type="checkbox" name="confirm" required /> I represent this program and have left out
                  private family information.
                </label>
                {status && <p role="alert">{status}</p>}
                <button disabled={busy} className="btn-primary">
                  {busy ? 'Sending…' : 'Send camp for review'}
                </button>
              </fieldset>
            </form>
          </>
        )}
      </section>
    </>
  );
}
