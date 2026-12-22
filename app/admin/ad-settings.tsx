import { siteHost } from '@/lib/host';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { requireAdminAccess } from '@/lib/admin/access';
import { adSettings, updateAds } from '@/lib/ad-settings';
import { audienceHost } from '@/lib/audience-settings';

async function change(form: FormData) {
  'use server';
  const auth = await requireAdminAccess();
  if ('error' in auth || !auth.access.isAdmin || !audienceHost(siteHost(await headers()))) notFound();
  const saved = await updateAds(auth.access, form);
  redirect('/admin/insights?ads=' + (saved ? 'saved' : 'error') + '#ads');
}

export async function AdSettingsPanel({ result }: { result?: string }) {
  if (!audienceHost(siteHost(await headers()))) return null;
  const ads = await adSettings().catch(() => null);
  return (
    <section id="ads" className="glass-panel p-5 text-sm space-y-3 scroll-mt-24 wrap-anywhere" aria-labelledby="ads-heading">
      <h2 id="ads-heading" className="font-display text-lg font-bold text-bark-700">
        Ads · {ads ? (ads.enabled ? 'On' : 'Off') : 'Unavailable'}
      </h2>
      <p>
        One small ad above the footer on home, community and camp pages. Only US visitors who aren’t signed in can see
        it. Any account, free or paid, never does.
      </p>
      {result === 'error' && <p role="alert">Couldn’t save. Check the current setting and the ad unit ID.</p>}
      {result === 'saved' && <p role="status">Saved. New page views use this setting.</p>}
      {ads && (
        <form action={change} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="version" value={ads.version} />
          {!ads.enabled && (
            <label className="block">
              Ad unit ID
              <input
                className="input-field mt-1 block w-48"
                name="slot"
                inputMode="numeric"
                pattern="[0-9]{10}"
                maxLength={10}
                placeholder="10 digits"
                defaultValue={ads.slot ?? ''}
                required
                autoComplete="off"
              />
            </label>
          )}
          <button className={ads.enabled ? 'btn-primary min-h-11' : 'btn-secondary min-h-11'} name="action" value={ads.enabled ? 'off' : 'on'}>
            {ads.enabled ? 'Turn ads off' : 'Turn ads on'}
          </button>
        </form>
      )}
      {ads && !ads.enabled && (
        <p>
          Needs an approved site in{' '}
          <a className="underline" href="https://adsense.google.com/" target="_blank" rel="noopener noreferrer">
            AdSense ↗
          </a>
          . Create a fixed-size display unit, paste its data-ad-slot number here, and keep Auto ads off. Finish the
          privacy policy first.
        </p>
      )}
    </section>
  );
}
