import { createClient } from '@/lib/supabase/server';
import { digestEnabled, digestReady, setDigest } from '@/lib/weekly-digest';
import { redirect } from 'next/navigation';

async function changeDigest(form: FormData) {
  'use server';
  const { data:{user} } = await (await createClient()).auth.getUser();
  if (!user) redirect('/auth/login?next=/dashboard');
  const action = form.get('mode');
  if ((action !== 'on' && action !== 'off') || !await setDigest(user,action === 'on')) {
    redirect('/dashboard?digest=error#weekly');
  }
  redirect('/dashboard?digest=updated#weekly');
}

export async function Digest({ member, confirmed, status }: {member:string; confirmed:boolean; status?:string}) {
  const enabled = await digestEnabled(member);
  const ready = digestReady();
  return <form action={changeDigest} id="weekly" className="scroll-mt-24 text-sm border-t py-3 space-y-2">
    <h3 className="font-semibold">Weekly email · {enabled ? ready ? 'On' : 'Paused' : 'Off'}</h3>
    <p>Get a count of new matches and listing updates from all your follows, at most once a week. No email when there’s nothing new.
      Registration reminders are separate.</p>
    {!ready && <p>Weekly delivery is waiting for sender verification. New matches still appear here.</p>}
    {!confirmed && <p>Confirm your email to subscribe.</p>}
    {(enabled || (ready && confirmed)) && <button name="mode" value={enabled?'off':'on'} className="btn-secondary">
      {enabled ? 'Stop weekly emails' : 'Email me new matches'}
    </button>}
    {status === 'error' && <p role="alert">Check your confirmed address, email settings and followed searches, then try again.</p>}
    {status === 'updated' && <p role="status">Email preference updated.</p>}
  </form>;
}
