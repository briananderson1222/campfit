import Link from 'next/link';
import { providerListings } from '@/lib/listing-access';
import { account } from './account';
import { ProviderTools } from './provider-tools';
import { ProviderNav } from './provider-nav';
import { providerSees, seasonRollout } from '@/lib/provider-season-repository';
import { insightsRollout } from '@/lib/insight-store';

export const metadata = { title: 'Add or manage a camp', robots: { index: false, follow: false } };
export default async function ProviderHome() {
  const user = await account();
  return (
    <article className="mx-auto max-w-2xl px-4 py-10 space-y-6 text-bark-700 dark:text-cream-200 wrap-anywhere">
      <header className="space-y-3">
        <p className="text-sm font-bold uppercase tracking-widest">For providers</p>
        <h1 className="font-display text-3xl font-bold">Add or manage a camp</h1>
        <p>
          Submit a missing camp or find an existing listing. CampFit checks your role with the provider before
          granting access to each camp.
        </p>
      </header>
      {user ? (
        <>
          <ProviderNav
            current="listings"
            season={providerSees(seasonRollout(), user.id)}
            insights={providerSees(insightsRollout(), user.id)}
          />
          <p>
            Signed in as <strong>{user.email}</strong>
          </p>
          <ProviderTools listings={await providerListings(user.id, user.email)} />
        </>
      ) : (
        <section className="glass-panel p-5 space-y-4">
          <h2 className="text-xl font-bold">Start with your work email</h2>
          <p>
            Confirm your email so we can suggest camps with a matching website. Once approved, you can send
            updates, check proposed details and request a website recheck. Staff review changes before
            publication.
          </p>
          <div className="flex gap-3 flex-wrap">
            <Link className="btn-primary" href="/auth/login?next=%2Fprovider">
              Sign in
            </Link>
            <Link className="btn-secondary" href="/auth/signup?next=%2Fprovider">
              Create an account
            </Link>
          </div>
        </section>
      )}
      <p>
        Need help with a listing?{' '}
        <Link className="underline" href="/contact">
          Contact CampFit
        </Link>
      </p>
    </article>
  );
}
