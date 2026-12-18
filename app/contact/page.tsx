import { publicMetadata } from '@/lib/seo/public-metadata';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { CONTACT_ADDRESS, mailSetup } from '@/lib/contact';
import { ContactForm } from './contact-form';

export const metadata = publicMetadata('/contact', 'Contact CampFit',
  'Contact CampFit about your account, privacy, a provider website or a listing correction.');

export default async function ContactPage({ searchParams }: { searchParams: Promise<{ topic?: string }> }) {
  const suggest = (await searchParams).topic === 'camp';
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { showInbox } = mailSetup();
  return (
    <article className="mx-auto max-w-xl px-5 py-12 space-y-5 text-bark-700 dark:text-cream-200">
      <h1 className="font-display text-3xl font-bold">Contact CampFit</h1>
      <p>Run a camp? <Link className="underline font-semibold" href="/provider">Add or manage a camp</Link> with your work email.</p>
      <p>Know a camp we’re missing? Choose <strong>Suggest a camp to add</strong> and paste its web address.</p>
      <p>Ask about your account, your privacy rights or a provider website. Your message and account email
        go to site admins in a private inbox. Messages are removed after 30 days or when resolved. Leave out passwords, booking details and children’s names.</p>
      {showInbox && <p>You can also email <a className="underline" href={`mailto:${CONTACT_ADDRESS}`}>{CONTACT_ADDRESS}</a>.</p>}
      {user ? <ContactForm suggest={suggest} /> : <Link href={suggest ? '/auth/login?next=%2Fcontact%3Ftopic%3Dcamp' : '/auth/login?next=%2Fcontact'} className="btn-primary">Sign in to send a message</Link>}
      <p className="text-sm">To correct dates, fees or other public details, open the camp in the{' '}
        <Link className="underline" href="/">directory</Link> and choose <strong>Report an issue</strong>.
        Those reports go to local reviewers.</p>
    </article>
  );
}
