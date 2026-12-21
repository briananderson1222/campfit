'use server';

import { createHash } from 'node:crypto';
import { storeRequest } from '@/lib/private-requests';
import { Resend } from 'resend';
import { createClient } from '@/lib/supabase/server';
import { contactDestination } from '@/lib/contact';
import { extractLinks } from '@/lib/admin/link-text';

const failed = 'We couldn’t confirm delivery. Keep a copy of your message and try again later.';

export async function contactStaff(_: string, form: FormData): Promise<string> {
  const topic = form.get('topic');
  const message = form.get('message');
  if (topic !== 'Privacy' && topic !== 'Provider' && topic !== 'Camp' && topic !== 'Feedback') return 'Choose a topic.';
  if (typeof message !== 'string' || !message.trim() || message.length > 4000) {
    return 'Enter a message of up to 4,000 characters.';
  }
  // A suggestion is only useful with a page staff can open and read.
  if (topic === 'Camp' && !extractLinks(message).links.length) return 'Paste the camp’s web address so staff can check it.';
  const to = contactDestination();
  const from = process.env.RESEND_FROM_EMAIL;
  const key = process.env.RESEND_API_KEY;
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user?.email || !user.email_confirmed_at) return 'Sign in with a confirmed email address and try again.';
    // A duplicate submit delivers once. Different messages in the same time
    // window get an explicit retry instruction instead of a false success.
    const bucket = Math.floor(Date.now() / 600_000);
    const id = createHash('sha256').update(user.id).digest('hex');
    if (!await storeRequest(id, bucket, user.email, topic, message.trim())) {
      return 'You sent a different message recently. Try again in 10 minutes.';
    }
    if (!to || !from || !key) return 'received';
    const result = await new Resend(key).emails.send({
      from, to, replyTo: user.email, subject: topic === 'Camp' ? 'CampFit camp suggestion' : topic === 'Feedback' ? 'CampFit site feedback' : `CampFit ${topic.toLowerCase()} request`,
      text: `From ${user.email}\n\n${message.trim()}`,
    }, { idempotencyKey: `campfit-contact/${id}/${bucket}` }).catch(() => null);
    return result?.data?.id ? 'sent' : 'received';
  } catch {
    return failed;
  }
}
