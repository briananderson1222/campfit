'use server';

import { revalidatePath } from 'next/cache';
import { notFound } from 'next/navigation';
import { requireAdminAccess } from '@/lib/admin/access';
import { endAgentKey, makeAgentKey } from '@/lib/admin/agent-keys';

export type KeyResult = { key?: string; message?: string };

async function staff() {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) notFound();
  return auth.access;
}

/** The key goes back once, in this reply only. It is never in an address, a cookie or a log. */
export async function makeKey(_: KeyResult, form: FormData): Promise<KeyResult> {
  const made = await makeAgentKey(await staff(), form.get('name'));
  if (!made.ok) return { message: made.message };
  revalidatePath('/admin/assistants');
  return { key: made.key };
}

export async function endKey(form: FormData) {
  await endAgentKey((await staff()).userId, form.get('id'));
  revalidatePath('/admin/assistants');
}
