'use client';

import { useState } from 'react';
import { Link2 } from 'lucide-react';
import { CAMPAIGN, channels } from '@/lib/registration-campaign';

export function CampaignLink() {
  const [channel, setChannel] = useState<keyof typeof channels>('pta');
  const [area, setArea] = useState('denver');
  const [copied, setCopied] = useState('');
  const url = 'https://camp.fit/c/' + area + '?' + new URLSearchParams({
    utm_campaign: CAMPAIGN, utm_source: channel, utm_medium: channels[channel].medium,
  });
  return (
    <details>
      <summary className="cursor-pointer font-semibold">Create a local campaign link</summary>
      <div className="mt-3 flex flex-wrap gap-2">
        <select aria-label="Directory" className="rounded-lg p-2" value={area} onChange={e => setArea(e.target.value)}>
          <option value="denver">Denver</option>
          <option value="colorado">Colorado</option>
          <option value="albuquerque">Albuquerque</option>
          <option value="austin">Austin</option>
        </select>
        <select aria-label="Channel" className="rounded-lg p-2" value={channel} onChange={e => setChannel(e.target.value as keyof typeof channels)}>
          {Object.entries(channels).map(([key, item]) => <option key={key} value={key}>{item.name}</option>)}
        </select>
        <button className="btn-secondary gap-2" type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(url); setCopied(url); }
          catch { setCopied('manual'); }
        }}><Link2 className="size-4" aria-hidden />{copied === url ? 'Copied' : 'Copy link'}</button>
      </div>
      <input aria-label="Campaign URL" readOnly value={url} onFocus={e => e.target.select()} className="w-full p-2 mt-2 rounded-lg text-xs" />
      <p role="status">{copied === 'manual' ? 'Select the link above to copy it.' : ''}</p>
    </details>
  );
}
