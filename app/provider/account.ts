import { createClient } from '@/lib/supabase/server';

export async function account() {
  const {
    data: { user },
  } = await (await createClient()).auth.getUser();
  return user?.email && user.email_confirmed_at ? { id: user.id, email: user.email, name: '' } : null;
}
