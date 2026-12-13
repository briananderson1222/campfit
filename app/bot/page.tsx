import type { Metadata } from 'next';
import Link from 'next/link';
import { BOT_INFO_URL } from '@/lib/ingestion/crawler-identity';

export const metadata: Metadata = {
  title: 'CampFitBot and listing corrections',
  description: 'How CampFit checks public camp schedules and how providers can report changes or control crawling.',
  alternates: { canonical: BOT_INFO_URL },
};

export default function BotPage() {
  return (
    <article className="mx-auto max-w-2xl px-5 py-12 text-bark-600 dark:text-cream-200 space-y-8">
      <header>
        <h1 className="font-display text-3xl font-bold mb-3">About CampFitBot</h1>
        <p>CampFitBot reads public camp pages to help families find programs. We use software, including AI,
          to compare details like dates, ages and tuition. Staff can check proposed changes against a saved
          copy of the source. A visit from CampFitBot doesn’t confirm that a session has space.</p>
      </header>
      <section>
        <h2 className="font-display text-xl font-bold mb-2">Correct a listing</h2>
        <p>Find your camp in the <Link className="underline" href="/c/denver">Denver directory</Link> and
          choose <strong>Report an issue</strong>. Sign in and include the program, location, season and a
          public link showing the correction. You can also report a camp that has closed. Please leave out
          children’s names and booking details.</p>
      </section>
      <section>
        <h2 className="font-display text-xl font-bold mb-2">Control visits to your site</h2>
        <p>Use the <code>CampFitBot</code> user agent in your site’s <code>robots.txt</code>.
          To ask CampFitBot to skip the whole site, add these lines at the site root.</p>
        <pre className="mt-3 rounded-xl p-4 bg-cream-200 dark:bg-bark-700">{'User-agent: CampFitBot\nDisallow: /'}</pre>
        <p className="mt-3">This applies to future visits. To change an existing listing, send a correction separately.</p>
        <Link className="inline-block mt-3 underline" href="/contact">Contact CampFit about a website</Link>
      </section>
    </article>
  );
}
