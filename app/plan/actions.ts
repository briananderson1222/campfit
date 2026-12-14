'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { changePlan, inviteOrJoin } from '@/lib/family-plans';

export async function editPlan(form: FormData) {
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user?.email || !user.email_confirmed_at) redirect('/auth/login?next=/plan');
  const parent = { id: user.id, name: user.user_metadata?.name || '', email: user.email };
  const action = form.get('action');
  let dest = '/plan';
  try {
    if (action === 'invite' || action === 'join') {
      const id = await inviteOrJoin(parent, action === 'join' ? { code: String(form.get('code') || '') }
        : { area: String(form.get('area')), email: String(form.get('email') || ''), extra:String(form.get('extra') || '') });
      dest += id ? '?id='+id : '?error='+action;
    } else {
      const id = String(form.get('id'));
      const ok = await changePlan(user.id, id, form);
      if (ok && action !== 'end') {
        dest += '?id='+encodeURIComponent(id)+'&saved=1';
        if (form.has('session')) dest += '#choices';
      } else if (!ok) dest += '?id='+encodeURIComponent(id)+'&error=update';
    }
  } catch { dest = '/plan?error=update'; }
  revalidatePath('/plan');
  redirect(dest);
}
