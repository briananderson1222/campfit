import { siteHost } from '@/lib/host';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { requireAdminAccess } from '@/lib/admin/access';
import { audienceHost, destination, updateDestination } from '@/lib/audience-settings';

async function change(form: FormData) {
  'use server';
  const auth = await requireAdminAccess();
  if ('error' in auth || !auth.access.isAdmin || !audienceHost(siteHost(await headers()))) notFound();
  const saved = await updateDestination(auth.access, form);
  redirect('/admin/insights?analytics=' + (saved ? 'saved' : 'error') + '#activity');
}

export async function AudienceSettings({ result }: { result?: string }) {
  if (!audienceHost(siteHost(await headers()))) return null;
  const config = await destination().catch(() => null);
  if (!config) return <p>Google Analytics settings are temporarily unavailable.</p>;
  return (
    <section
      className="my-4 rounded-xl border border-current/20 p-4 space-y-2 wrap-anywhere"
      aria-label="Google Analytics 4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          Google Analytics 4 · {config.stream ? `Configured for ${config.stream}` : 'Off'}
        </h3>
        <a
          href={
            config.stream === 'G-B2FZ10RW3Y'
              ? 'https://analytics.google.com/analytics/web/#/a421394791p570760864/reports/intelligenthome'
              : 'https://analytics.google.com/analytics/web/'
          }
          className="underline"
          target="_blank"
          rel="noopener noreferrer"
        >
          Open Google Analytics ↗
        </a>
      </div>
      <p>
        See returning visitors, browsers and approximate cities for people who opt in. Counts start after
        setup.
      </p>
      {result === 'error' && (
        <p role="alert">Couldn’t save. Check the current setting, measurement ID and confirmation.</p>
      )}
      {result === 'saved' && <p role="status">Setting saved.</p>}
      {config.stream && (
        <p>
          Check Realtime in Google Analytics after accepting analytics on a public camp page. Configuration
          alone doesn’t confirm delivery.
        </p>
      )}
      <details open={result === 'error'}>
        <summary className="cursor-pointer underline py-2">
          {config.stream ? 'Disconnect stream' : 'Set up Google Analytics'}
        </summary>
        <form action={change} className="space-y-3 max-w-xl">
          <input type="hidden" name="version" value={config.version} />
          {!config.stream && (
            <>
              <p>
                In Google Analytics, create or select the CampFit property with Denver time. Under Admin →
                Data streams add a Web stream for https://camp.fit. Turn off Enhanced measurement and leave
                Google signals and advertising features off.
              </p>
              <label className="block">
                Measurement ID
                <input
                  className="input-field mt-1 w-full"
                  name="stream"
                  placeholder="G-XXXXXXXXXX"
                  pattern="[Gg]-[a-zA-Z0-9]{10}"
                  maxLength={12}
                  required
                  autoComplete="off"
                />
              </label>
            </>
          )}
          <label className="block">
            <input type="checkbox" name="confirm" required />{' '}
            {config.stream
              ? 'Stop Google Analytics for new page loads. Existing Google reports will remain.'
              : 'I verified the CampFit stream, disabled Enhanced measurement and reviewed the privacy settings.'}
          </label>
          <button className="btn-secondary" name="action" value={config.stream ? 'disconnect' : 'connect'}>
            {config.stream ? 'Disconnect Google Analytics' : 'Connect Google Analytics'}
          </button>
        </form>
      </details>
    </section>
  );
}
