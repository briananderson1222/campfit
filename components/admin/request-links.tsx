'use client';

import { useMemo, useState } from 'react';
import { extractLinks } from '@/lib/admin/link-text';
import { LinkIntake } from './link-intake';

/**
 * A private request that names a camp's website, such as a parent's
 * suggestion or a provider's new camp request. One button hands its links to
 * the same intake staff use everywhere else. Nothing is read until staff
 * start it, and the links can be edited first.
 */
export function RequestLinks({ message }: { message: string }) {
  const links = useMemo(() => extractLinks(message).links, [message]);
  const [open, setOpen] = useState(false);
  if (!links.length) return null;
  if (!open) {
    return (
      <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
        {links.length === 1 ? 'Open link intake with this link' : `Open link intake with these ${links.length} links`}
      </button>
    );
  }
  return (
    <div data-testid="request-link-intake" className="rounded-2xl border border-cream-400/60 bg-white/70 p-3 dark:bg-bark-800/60">
      <LinkIntake compact initialText={links.join('\n')} />
    </div>
  );
}
