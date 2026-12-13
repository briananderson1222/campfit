'use client';

import { useState } from 'react';

export function SharePlan({ code }: { code: string }) {
  const [url,setUrl] = useState('');
  const [copied,setCopied] = useState(false);
  async function copy() {
    const invite = window.location.origin+'/plan#join='+encodeURIComponent(code);
    setUrl(invite);
    try { await navigator.clipboard.writeText(invite); setCopied(true); }
    catch { setCopied(false); }
  }
  return <div className="space-y-2">
    <button type="button" className="btn-primary" onClick={copy}>{copied ? 'Link copied' : 'Copy private link'}</button>
    {url && <input className="input-field w-full" aria-label="Private plan link" readOnly value={url} onFocus={e => e.target.select()} />}
  </div>;
}
