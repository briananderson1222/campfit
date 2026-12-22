'use server';

import { revalidatePath } from 'next/cache';
import { requireAdminAccess } from '@/lib/admin/access';
import { getCampCommunitySlug, getProviderCommunitySlug } from '@/lib/admin/community-access';
import { askAgain, askTarget, closeAsk, decideContact, findContact, recordAsk, type OutreachResult } from '@/lib/admin/provider-outreach';
import type { AskTarget } from '@/lib/admin/provider-questions';
import { readCatalogPage } from '@/lib/ingestion/read-catalog-page';

// Admins, and moderators for their own communities. No model, and nothing here contacts a provider.
async function staff(value: unknown): Promise<{ target: AskTarget; email: string } | null> {
  const target = askTarget(value);
  if (!target) return null;
  const area = await (target.kind === 'provider' ? getProviderCommunitySlug : getCampCommunitySlug)(target.id);
  if (!area) return null;
  const auth = await requireAdminAccess({ communitySlug: area, allowModerator: true });
  return 'error' in auth ? null : { target, email: auth.access.email };
}
const refresh = () => revalidatePath('/admin/source-checks');

/** Look at up to five providers' own sites at once. Returns how many were checked. */
export async function lookForContacts(values: unknown): Promise<number> {
  if (!Array.isArray(values) || !values.length || values.length > 5) return 0;
  const allowed = (await Promise.all(values.map(staff))).filter((w) => w !== null);
  const done = await Promise.allSettled(allowed.map((w) => findContact(w.target, w.email, readCatalogPage)));
  return done.filter((d) => d.status === 'fulfilled').length;
}

export async function decideEmail(value: unknown, email: unknown, use: unknown): Promise<OutreachResult | null> {
  const who = await staff(value);
  if (!who || typeof email !== 'string' || typeof use !== 'boolean') return null;
  const result = await decideContact(who.target, email, use, who.email);
  refresh();
  return result;
}

const steps = { asked: recordAsk, again: askAgain, answered: closeAsk };
export async function setAsked(value: unknown, step: unknown): Promise<OutreachResult | null> {
  const who = await staff(value);
  if (!who || (step !== 'asked' && step !== 'again' && step !== 'answered')) return null;
  const result = await steps[step](who.target, who.email);
  refresh();
  return result;
}
