import { currentAccount } from '@/lib/auth/server';

export async function account() {
  const user = await currentAccount();
  return user?.email && user.emailConfirmed ? { id: user.id, email: user.email, name: '' } : null;
}
