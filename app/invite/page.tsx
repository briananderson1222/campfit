import Link from 'next/link';
import { GrowthPing } from '@/components/growth';
import { SaveButton } from '@/components/save-button';
import { SignupForm } from '@/components/signup-form';
import { getCampBySlug } from '@/lib/camp-repository';
import { seasonSessions } from '@/lib/season-coverage';
import { formatCampDate } from '@/lib/date-format';
import { invitePath, sharedSlugs } from '@/lib/invite-links';
import { signupProof } from '@/lib/referrals';
import { routes } from '@/lib/routes';
import { createClient } from '@/lib/supabase/server';
import { formatAgeBand } from '@/lib/utils';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'You’re invited to CampFit',
  description: 'Explore camps with a friend and keep a private list of your favorites.',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
  openGraph: { title: 'Let’s plan summer camps together', description: 'See camps and save your favorites for free on CampFit.' },
};

type Params = Promise<{ camps?: string | string[]; ref?: string | string[] }>;

export default async function InvitePage({ searchParams }: { searchParams: Params }) {
  const params = await searchParams;
  const slugs = sharedSlugs(params.camps);
  const ref = typeof params.ref === 'string' ? params.ref : '';
  const supabase = await createClient();
  const [{ data: { user } }, results] = await Promise.all([
    supabase.auth.getUser(), Promise.all(slugs.map((slug) => getCampBySlug(slug))),
  ]);
  const camps = results.filter(camp => camp !== null)
    .filter((camp, index, all) => all.findIndex(other => other.id === camp.id) === index);
  const proof = !user && ref ? await signupProof(ref) : null;
  const next = invitePath(proof ? ref : null, camps.map(camp => camp.slug));
  const community = camps[0]?.communitySlug ?? 'denver';
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-8 sm:py-14 text-bark-600 dark:text-cream-200">
      <div className="grid gap-8 md:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)] items-start">
        <section className="min-w-0">
          <h1 className="font-display font-extrabold text-3xl sm:text-4xl tracking-tight">
            {user ? (camps.length ? 'Camps a friend shared' : 'Find a camp together') : 'You’re invited to CampFit'}
          </h1>
          <p className="my-4">{user ? 'Save a favorite to your own private list.' : 'Explore camps with a friend. Only you can see what you save.'}</p>
          {proof && <p className="rounded-2xl p-4 bg-pine-100 text-pine-800 text-sm mb-5">
            <GrowthPing event="invite_landing" />
            <strong>5 extra free saves each.</strong> Join here as a new parent, verify your email and save any camp to unlock the bonus for both families.
          </p>}
          {!user && camps.length > 1 &&
            <a href="#join" className="btn-primary md:hidden mb-4">Join free</a>}
          {params.camps && camps.length < Math.max(1, slugs.length) && <p className="mb-3 text-sm">Some camps are no longer available.</p>}
          <div className="space-y-3">
            {camps.map(camp => {
              const starts = seasonSessions(camp).map(s => s.startDate).sort();
              return <article key={camp.id} className="glass-panel p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1 basis-44 [overflow-wrap:anywhere]">
                  <h2 className="font-display font-bold text-lg">
                    <Link href={routes.campDetail(camp.communitySlug, camp.slug)} target="_blank" rel="noreferrer" className="underline underline-offset-4">{camp.name}</Link>
                  </h2>
                  <p className="text-sm mt-1">{[camp.city || camp.displayName, ...camp.ageGroups.slice(0, 2).map(formatAgeBand)].filter(Boolean).join(' · ')}</p>
                  {starts.length > 0 && <p className="text-sm mt-1">{starts.length === 1 ? 'Starts ' : 'First session starts '}{formatCampDate(starts[0])}</p>}
                </div>
                {user && <SaveButton campId={camp.id} showLabel />}
              </article>;
            })}
          </div>
          <div className="flex flex-wrap items-center gap-4 mt-6 text-sm">
            {camps.length > 1 && camps.every(camp => camp.communitySlug === community) &&
              <Link className="btn-secondary" target="_blank" rel="noreferrer" href={routes.communityCompare(community, camps.map(camp => camp.slug))}>Compare camps</Link>}
            <Link className="underline" target={user ? undefined : '_blank'} rel="noreferrer" href={routes.community(community)}>Browse all camps</Link>
          </div>
        </section>
        {user ? <Link href="/dashboard" className="btn-primary">View saved camps</Link> :
          <div id="join" className="scroll-mt-24"><SignupForm next={next} invitation={proof} /></div>}
      </div>
    </div>
  );
}
