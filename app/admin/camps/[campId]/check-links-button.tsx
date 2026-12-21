'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ScanSearch } from 'lucide-react';
import { checkLinks } from './check-links';

export function CheckLinksButton({ id }: { id: string }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function check() {
    setBusy(true);
    try {
      const states = await checkLinks(id);
      setMessage(
        !states?.length
          ? 'No eligible public links'
          : states.includes('missing')
            ? 'Missing page found'
            : states.includes('unknown')
              ? 'Some links could not be checked'
              : states.length === 1
                ? 'One page loaded'
                : 'Both pages loaded',
      );
    } catch {
      setMessage('Check unavailable');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <button
        type="button"
        className="btn-secondary min-h-11 gap-1.5 text-sm"
        disabled={busy}
        onClick={check}
        title="Check public links without AI. Results are reused for one hour."
      >
        <ScanSearch className="size-4" aria-hidden />
        {busy ? 'Checking…' : 'Check links'}
      </button>
      <div role="status" className="text-sm">
        {message && (
          <Link prefetch={false} className="underline" href="/admin/source-checks#catalog">
            {message} · Catalog checks
          </Link>
        )}
      </div>
    </div>
  );
}
