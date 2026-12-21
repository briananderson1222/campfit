'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Copy, Flag, Mail, MessageCircleQuestion, RotateCcw } from 'lucide-react';
import { upcoming } from '@/lib/admin/catalog-priority';
import {
  askKey, draftMessage, groupQuestions, mailLink, noteKey, startingPicks,
  type CampQuestions, type ProviderQuestions,
} from '@/lib/admin/provider-questions';
import { areaName } from '@/lib/communities';
import { Dates } from './catalog-panel';

const count = (n: number, one: string) => n + ' ' + one + (n === 1 ? '' : 's');

/** One provider: what to ask, and a draft staff can change before they send it themselves. */
function Provider({ group }: { group: ProviderQuestions }) {
  const [picked, pick] = useState(() => startingPicks(group));
  // Null until staff type in the draft. Their wording is never overwritten.
  const [edited, edit] = useState<string | null>(null);
  const [copied, setCopied] = useState('');
  const message = edited ?? draftMessage(group, picked);
  const mail = mailLink(group, message);
  const total = group.camps.reduce((n, c) => n + c.asks.length + c.notes.length, 0);
  const toggle = (key: string) => {
    const next = new Set(picked);
    if (!next.delete(key)) next.add(key);
    pick(next);
    setCopied('');
  };
  const box = (key: string, text: string) => (
    <label key={key} className="flex min-h-11 items-start gap-2 py-2 text-sm wrap-anywhere">
      <input type="checkbox" className="mt-1" checked={picked.has(key)} disabled={edited !== null} onChange={() => toggle(key)} />
      <span>{text}</span>
    </label>
  );
  return (
    <li>
      <details data-provider-questions>
        <summary className="cursor-pointer py-3 text-sm">
          <strong className="wrap-anywhere">{group.name}</strong>{' '}
          <span className="opacity-75">
            {areaName(group.camps[0].area)} · {count(group.camps.length, 'camp')} · {count(total, 'question')}
          </span>
        </summary>
        <div className="grid gap-4 pb-4 lg:grid-cols-2">
          <ul className="space-y-3" aria-label={'Questions for ' + group.name}>
            {group.camps.map((c) => (
              <li key={c.id}>
                <Link prefetch={false} href={'/admin/camps/' + encodeURIComponent(c.id)} className="inline-flex min-h-11 items-center font-semibold underline wrap-anywhere">
                  {c.name}
                </Link>
                <Dates timing={c.timing} name={c.name} />
                {c.asks.map((ask, i) => box(askKey(c.id, i), ask))}
                {c.notes.map((n) => (
                  <div key={n.id} className="border-l-2 border-amber-500/60 pl-2">
                    <Link prefetch={false} href={'/admin/flags?flag=' + encodeURIComponent(n.id)} className="inline-flex min-h-8 items-center gap-1 text-xs underline">
                      <Flag size={12} aria-hidden /> Staff note · {n.opened}
                    </Link>
                    {box(noteKey(c.id, n.id), n.text)}
                  </div>
                ))}
              </li>
            ))}
          </ul>
          <div className="space-y-2">
            <label className="block text-sm font-semibold">
              Draft message
              <textarea
                className="mt-1 block min-h-64 w-full rounded-xl border border-current/25 bg-transparent p-3 text-sm font-normal"
                value={message}
                placeholder="Tick a question to start the draft."
                onChange={(e) => { edit(e.target.value); setCopied(''); }}
              />
            </label>
            <p className="text-xs">Staff notes are internal. Reword any you include.</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-primary min-h-11 gap-1.5 text-sm"
                disabled={!message.trim()}
                onClick={async () => {
                  try { await navigator.clipboard.writeText(message); setCopied('Copied'); }
                  catch { setCopied('Select the draft to copy it.'); }
                }}
              >
                {copied === 'Copied' ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} Copy
              </button>
              {mail && (
                <a className="btn-secondary min-h-11 gap-1.5 text-sm" href={mail}>
                  <Mail size={16} aria-hidden /> Open in email
                </a>
              )}
              {edited !== null && (
                <button type="button" className="btn-secondary min-h-11 gap-1.5 text-sm" onClick={() => { edit(null); setCopied(''); }}>
                  <RotateCcw size={16} aria-hidden /> Reset draft
                </button>
              )}
            </div>
            <p className="text-xs wrap-anywhere">
              {!group.email ? 'No email on file. Use the contact form on the provider’s site.'
                : mail || !message.trim() ? 'To ' + group.email : 'Too long for an email link. Copy it and send to ' + group.email + '.'}
            </p>
            <p role="status" className="text-sm">{copied}</p>
          </div>
        </div>
      </details>
    </li>
  );
}

export function QuestionsPanel({ questions }: { questions: CampQuestions[] }) {
  const [limit, setLimit] = useState(25);
  useEffect(() => {
    if (window.location.hash === '#questions') document.querySelector('details#questions')?.setAttribute('open', '');
  }, []);
  const groups = groupQuestions(questions);
  if (!groups.length) return null;
  const soon = questions.filter(upcoming).length;
  return (
    <details id="questions" className="glass-panel mb-4 px-4 sm:px-5">
      <summary className="cursor-pointer py-3 font-semibold text-bark-700 dark:text-cream-100">
        <MessageCircleQuestion className="inline mx-1" size={18} aria-hidden />
        Questions for providers · {count(groups.length, 'provider')}
        {soon > 0 && <span className="ml-2 text-sm font-normal">{count(soon, 'camp')} upcoming</span>}
      </summary>
      <p className="text-sm">
        Open address questions and staff notes, soonest dates first. CampFit doesn’t send these. Copy a draft or open it in your email.
      </p>
      <ul className="mt-2 divide-y divide-current/15" aria-label="Providers to ask">
        {groups.slice(0, limit).map((g) => <Provider key={g.key} group={g} />)}
      </ul>
      {groups.length > limit && (
        <button className="btn-secondary mb-4 min-h-11 text-sm" type="button" onClick={() => setLimit((n) => n + 25)}>
          Show more · {groups.length - limit} left
        </button>
      )}
    </details>
  );
}
