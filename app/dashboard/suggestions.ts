'use server';

import { createClient } from '@/lib/supabase/server';
import { suggestSessions } from '@/lib/session-suggestions';

export async function ideasForWeek(start: string) {
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) return null;
  return suggestSessions(user.id,start);
}
