import { publicMetadata } from '@/lib/seo/public-metadata';
import { createClient } from '@/lib/supabase/server';
import { CONTACT_ADDRESS, mailSetup } from '@/lib/contact';
import { contactSlug } from './copy';
import { ContactView } from './contact-view';

export const metadata = publicMetadata('/contact', 'Contact CampFit',
  'Send CampFit site feedback, suggest a camp, or ask about your account, privacy or a provider website.');

export default async function ContactPage({ searchParams }: { searchParams: Promise<{ topic?: string }> }) {
  const topic = contactSlug((await searchParams).topic);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { showInbox } = mailSetup();
  return <ContactView topic={topic} email={user ? user.email ?? '' : null} inbox={showInbox ? CONTACT_ADDRESS : null} />;
}
