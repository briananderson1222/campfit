import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { CONTACT_ADDRESS, contactDestination } from '@/lib/contact';
import { ContactForm } from './contact-form';

export const metadata = {
  title: 'Contact CampFit',
  alternates: { canonical: 'https://camp.fit/contact' },
};

export default async function ContactPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const inboxReady = process.env.CAMPFIT_PUBLIC_INBOX_VERIFIED === 'true' && !!contactDestination()
    && !!process.env.RESEND_INBOUND_API_KEY && !!process.env.RESEND_INBOUND_WEBHOOK_SECRET && !!process.env.RESEND_FROM_EMAIL;
  return (
    <article className="mx-auto max-w-xl px-5 py-12 space-y-5 text-bark-700 dark:text-cream-200">
      <h1 className="font-display text-3xl font-bold">Contact CampFit</h1>
      <p>Ask about your account, your privacy rights or a provider website. Your message and account email
        go directly to the site owner. Leave out passwords, booking details and children’s names.</p>
      {inboxReady && <p>You can also email <a className="underline" href={`mailto:${CONTACT_ADDRESS}`}>{CONTACT_ADDRESS}</a>.</p>}
      {user ? <ContactForm /> : <Link href="/auth/login?next=%2Fcontact" className="btn-primary">Sign in to send a message</Link>}
      <p className="text-sm">To correct dates, fees or other public details, open the camp in the{' '}
        <Link className="underline" href="/c/denver">directory</Link> and choose <strong>Report an issue</strong>.
        Those reports go to local reviewers.</p>
    </article>
  );
}
