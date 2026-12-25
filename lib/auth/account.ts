// Sign-in, without naming who provides it. The rest of CampFit imports only:
//   lib/auth/server.ts     who is signed in (pages, routes, actions)
//   lib/auth/client.ts     sign in, sign up, sign out (browser)
//   lib/auth/proxy.ts      keep a session fresh on each request
//   lib/auth/directory.ts  every account (admin)
// app/auth/google goes to Google itself, so Google shows camp.fit.
// Supabase is behind them today. To change provider, rewrite those four files
// and keep account ids: plans, saves and billing all point at them.
import type { User } from '@supabase/supabase-js';

export type Account = {
  id: string;
  email?: string;
  emailConfirmed: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  name: string;
  /** The signed invitation stored at sign-up. Set by the visitor, so verify it before trusting it. */
  invite?: unknown;
};

/** Only for the files above. */
export function fromSupabase(user: User): Account {
  const name = user.user_metadata?.name;
  return {
    id: user.id, email: user.email, emailConfirmed: !!user.email_confirmed_at,
    createdAt: user.created_at, lastSignInAt: user.last_sign_in_at ?? null,
    name: typeof name === 'string' ? name : '', invite: user.user_metadata?.campfit_invite,
  };
}
