'use server';

import { createHash } from 'node:crypto';
import { storeRequest } from '@/lib/private-requests';
import { newCampMessage } from '@/lib/provider';
import { account } from './account';

export async function submitCamp(_: string, form: FormData) {
  const user = await account();
  if (!user) return 'Sign in with a confirmed work email to send a request.';
  const message = newCampMessage(form);
  if (!message)
    return 'Check the required details and use a public HTTPS website without tracking parameters or a fragment.';
  const sender = createHash('sha256').update(user.id).digest('hex');
  try {
    return (await storeRequest(sender, Math.floor(Date.now() / 600000), user.email, 'Provider', message))
      ? 'received'
      : 'You sent another request recently. Please try again in 10 minutes.';
  } catch {
    return 'We couldn’t confirm your request. Keep a copy and try again later.';
  }
}
