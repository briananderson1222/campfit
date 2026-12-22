'use server';

import { currentAccount } from '@/lib/auth/server';
import { suggestSessions } from '@/lib/session-suggestions';

export async function ideasForWeek(start: string) {
  const user = await currentAccount();
  if (!user) return null;
  return suggestSessions(user.id,start);
}
