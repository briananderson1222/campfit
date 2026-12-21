import { requireAdminAccess } from '@/lib/admin/access';
import { availabilitySwitches } from '@/lib/session-availability';
import { listBindings, listSources, quarantineQueue, shadowMetrics } from '@/lib/session-availability-repository';
import { AvailabilityConsole, SwitchChips } from './availability-console';

export const dynamic = 'force-dynamic';

/** Admins only: availability sources, imports, bindings and the shadow evidence. */
export default async function AvailabilityAdminPage() {
  const auth = await requireAdminAccess();
  if ('error' in auth || !auth.access.isAdmin) return null;
  const switches = availabilitySwitches();
  const modes = { display: switches.display.mode, ingest: switches.ingest.mode, alerts: switches.alerts.mode, live: switches.live };
  const off = modes.display === 'off' && modes.ingest === 'off' && modes.alerts === 'off';
  let data: Awaited<ReturnType<typeof load>> | null = null;
  let missing = false;
  if (!off) {
    try { data = await load(); } catch (err) {
      missing = true;
      console.error('[availability] admin read failed', err instanceof Error ? err.message : err);
    }
  }
  return (
    <main className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-xl font-extrabold text-bark-700 dark:text-cream-100 sm:text-2xl">Session availability</h1>
        <SwitchChips modes={modes} />
      </header>
      {off && <p className="text-sm text-bark-500 dark:text-cream-300">All switches are off. Nothing is read, imported or sent.</p>}
      {missing && <p role="alert" className="text-sm font-semibold text-amber-800 dark:text-amber-200">Migration 065 is not applied.</p>}
      {data && <AvailabilityConsole {...data} canWrite={modes.ingest !== 'off'} />}
    </main>
  );
}

async function load() {
  const [sources, bindings, queue, metrics] = await Promise.all([listSources(), listBindings(), quarantineQueue(), shadowMetrics()]);
  return { sources, bindings, queue, metrics };
}
