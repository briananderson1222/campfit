'use client';

import { useActionState, useState } from 'react';
import { connectCommand } from '@kontourai/directory';
import { Bot, Check, Copy } from 'lucide-react';
import { endKey, makeKey, type KeyResult } from './actions';

type Item = { id: string; name: string; used: string };

function CopyField({ id, label, value }: { id: string; label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      (document.getElementById(id) as HTMLInputElement | null)?.select();
    }
  }
  return (
    <div>
      <label htmlFor={id} className="font-semibold">{label}</label>
      <div className="mt-1 flex gap-2">
        <input id={id} readOnly value={value} onFocus={(event) => event.target.select()} className="input-field min-w-0 flex-1 font-mono text-sm" />
        <button type="button" onClick={copy} className="btn-secondary min-h-11 shrink-0 inline-flex items-center gap-1.5" aria-label={`Copy: ${label}`}>
          {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
          <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
    </div>
  );
}

export function AssistantKeys({ address, keys }: { address: string; keys: Item[] }) {
  const [result, make, making] = useActionState<KeyResult, FormData>(makeKey, {});
  return (
    <div className="space-y-4 text-sm">
      <p className="max-w-2xl">
        It gets the same reports as Ask CampFit, for the areas you look after. It can’t change, start or send anything.
        Emails, phone numbers and links are left out.
      </p>

      {result.key && (
        <section className="glass-panel space-y-4 p-5" role="status" aria-label="New key">
          <p><strong>Copy this now.</strong> The key isn’t shown again.</p>
          <CopyField id="agent-command" label="For Claude Code, run this" value={connectCommand({ name: 'campfit', address, key: result.key })} />
          <CopyField id="agent-address" label="For anything else, the address" value={address} />
          <CopyField id="agent-key" label="And the key, as a bearer token" value={result.key} />
        </section>
      )}

      {keys.length > 0 && (
        <section className="glass-panel p-5" aria-labelledby="agent-keys">
          <h2 id="agent-keys" className="font-display text-lg font-bold text-bark-700">Your keys</h2>
          <ul className="mt-2 divide-y divide-current/15">
            {keys.map((key) => (
              <li key={key.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <Bot size={18} aria-hidden />
                <span className="min-w-0 flex-1 wrap-anywhere"><strong>{key.name}</strong><span className="block">{key.used}</span></span>
                <form action={endKey}>
                  <input type="hidden" name="id" value={key.id} />
                  <button className="btn-secondary min-h-11" aria-label={`End this key: ${key.name}`}>End this key</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}

      <form action={make} className="glass-panel flex flex-wrap items-end gap-3 p-5">
        <label className="block min-w-0 flex-1 basis-56">
          Which assistant is it for?
          <input name="name" className="input-field mt-1 block w-full" maxLength={60} placeholder="Claude" autoComplete="off" required />
        </label>
        <button className="btn-primary min-h-11" disabled={making}>{making ? 'Making…' : 'Make a key'}</button>
        {result.message && <p role="alert" className="basis-full">{result.message}</p>}
      </form>
    </div>
  );
}
