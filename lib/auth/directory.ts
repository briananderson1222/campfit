import { createClient } from '@supabase/supabase-js';
import { fromSupabase, type Account } from './account';

/** Every account. Uses the service key, so call it only after an admin check. */
export async function listAccounts(): Promise<Account[]> {
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const accounts: Account[] = [];
  const perPage = 1000;
  for (let page = 1; ; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    accounts.push(...data.users.map(fromSupabase));
    if (data.users.length < perPage || !data.nextPage) return accounts;
  }
}
