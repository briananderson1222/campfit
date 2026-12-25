import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { AdminHeading } from '@/components/admin/workspace';
import { requireAdminAccess } from '@/lib/admin/access';
import { listAgentKeys } from '@/lib/admin/agent-keys';
import { siteHost } from '@/lib/host';
import { AssistantKeys } from './assistant-keys';

export const dynamic = 'force-dynamic';

const day = (at: Date) => at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Denver' });

export default async function AssistantsPage() {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) redirect('/admin');
  const [keys, h] = await Promise.all([listAgentKeys(auth.access.userId), headers()]);
  const host = siteHost(h) ?? 'camp.fit';
  const address = `${/^(?:localhost|127\.0\.0\.1)(?::|$)/.test(host) ? 'http' : 'https'}://${host}/api/assistant-tools`;
  return (
    <div>
      <AdminHeading title="Assistants" description="Let an assistant you already use, such as Claude, look things up here for you." />
      <AssistantKeys
        address={address}
        keys={keys.map((key) => ({ id: key.id, name: key.name, used: key.lastUsedAt ? `Last used ${day(key.lastUsedAt)}` : 'Not used yet' }))}
      />
    </div>
  );
}
