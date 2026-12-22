'use client';

import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AtSign, BellRing, Check, CheckCheck, Copy, ExternalLink, Flag, Hourglass, Mail, MessageCircleQuestion, RotateCcw, Search, Send, X,
} from 'lucide-react';
import { upcoming } from '@/lib/admin/catalog-priority';
import {
  askKey, draftMessage, groupQuestions, mailLink, noteAskKey, noteAsks, noteKey, startingPicks, targetKey,
  type CampQuestions, type Outreach, type ProviderQuestions,
} from '@/lib/admin/provider-questions';
import { safeExternalHref } from '@/lib/admin/safe-url';
import type { OutreachResult } from '@/lib/admin/provider-outreach';
import { areaName } from '@/lib/communities';
import { Dates } from './catalog-panel';
import { decideEmail, lookForContacts, setAsked } from './outreach-actions';

const count = (n: number, one: string) => n + ' ' + one + (n === 1 ? '' : 's');

const tool = 'btn-secondary min-h-11 gap-1.5 text-sm';

function SiteLink({ url, text }: { url: string | null; text: string }) {
  const href = safeExternalHref(url);
  return href ? (
    <a href={href} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-11 items-center gap-1 text-sm underline">
      {text} <ExternalLink size={13} aria-hidden />
    </a>
  ) : null;
}

/** Who to write to, and whether someone already did. */
function Contact({ group, outreach }: { group: ProviderQuestions; outreach: Outreach }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [status, setStatus] = useState('');
  const run = (work: () => Promise<OutreachResult | number | null>, done: string) =>
    start(async () => {
      try {
        const result = await work();
        setStatus(result === 'stale' ? 'Someone already changed this. The latest is shown.' : result ? done : 'Unavailable. Try again.');
      } catch {
        setStatus('Unavailable. Try again.');
      }
      router.refresh();
    });
  const { contact, ask } = outreach;
  const suggested = !group.email && contact?.status === 'email' && contact.decision === 'pending' ? contact.email : null;
  return (
    <div className="space-y-2 rounded-xl border border-current/15 p-3">
      <div className="flex flex-wrap items-center gap-2">
        {suggested ? (
          <div role="group" aria-label={'Suggested email for ' + group.name} className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-sm wrap-anywhere"><AtSign size={14} aria-hidden /> <strong>{suggested}</strong></span>
            <SiteLink url={contact!.source} text="Found here" />
            <button type="button" className={tool} disabled={busy} onClick={() => run(() => decideEmail(group.target, suggested, true), 'Email saved')}>
              <Check size={16} aria-hidden /> Use this email
            </button>
            <button type="button" className={tool} disabled={busy} onClick={() => run(() => decideEmail(group.target, suggested, false), 'Dismissed')}>
              <X size={16} aria-hidden /> Not right
            </button>
          </div>
        ) : group.email ? (
          <span className="inline-flex items-center gap-1 text-sm wrap-anywhere"><AtSign size={14} aria-hidden /> {group.email}</span>
        ) : (
          <span className="text-sm">
            {!contact ? 'No email on file' : contact.status === 'unreachable' ? 'Site could not be read · ' + contact.checked : 'No email found · ' + contact.checked}
          </span>
        )}
        {contact?.contactPage && <SiteLink url={contact.contactPage} text="Contact page" />}
        {!group.email && !suggested && (
          <button type="button" className={tool} disabled={busy} onClick={() => run(() => lookForContacts([group.target]), 'Checked')}>
            <Search size={16} aria-hidden /> {contact ? 'Look again' : 'Find contact'}
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {ask ? (
          <>
            <span className={'inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs ' + (ask.overdue ? 'bg-amber-500/15 font-semibold' : 'bg-current/5')}>
              {ask.overdue ? <BellRing size={13} aria-hidden /> : <Hourglass size={13} aria-hidden />} Asked {ask.asked} by {ask.by}
            </span>
            <button type="button" className={tool} disabled={busy} onClick={() => run(() => setAsked(group.target, 'answered'), 'Closed')}>
              <CheckCheck size={16} aria-hidden /> Got an answer
            </button>
            <button type="button" className={tool} disabled={busy} onClick={() => run(() => setAsked(group.target, 'again'), 'Recorded')}>
              <Send size={16} aria-hidden /> Asked again
            </button>
          </>
        ) : (
          <button type="button" className={tool} disabled={busy} onClick={() => run(() => setAsked(group.target, 'asked'), 'Recorded')}>
            <Send size={16} aria-hidden /> Mark as asked
          </button>
        )}
      </div>
      <p role="status" className="text-sm">{status}</p>
    </div>
  );
}

/** One provider: what to ask, and a draft staff can change before they send it themselves. */
function Provider({ group, outreach }: { group: ProviderQuestions; outreach: Outreach }) {
  const [picked, pick] = useState(() => startingPicks(group));
  // Null until staff type in the draft. Their wording is never overwritten.
  const [edited, edit] = useState<string | null>(null);
  const [copied, setCopied] = useState('');
  const message = edited ?? draftMessage(group, picked);
  const mail = mailLink(group, message);
  const total = group.camps.reduce((n, c) => n + c.asks.length + noteAsks(c).length + c.notes.filter((x) => !x.asks.length).length, 0);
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
                {noteAsks(c).map((ask) => box(noteAskKey(c.id, ask), ask))}
                {c.notes.map((n) => (
                  <div key={n.id} className="border-l-2 border-amber-500/60 pl-2">
                    <Link prefetch={false} href={'/admin/flags?flag=' + encodeURIComponent(n.id)} className="inline-flex min-h-8 items-center gap-1 text-xs underline">
                      <Flag size={12} aria-hidden /> Staff note · {n.opened}
                    </Link>
                    {n.asks.length ? <p className="pb-1 text-sm wrap-anywhere opacity-75">{n.text}</p> : box(noteKey(c.id, n.id), n.text)}
                  </div>
                ))}
              </li>
            ))}
          </ul>
          <div className="space-y-2">
            <Contact group={group} outreach={outreach} />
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
              {!group.email ? 'Copy the draft into the provider’s contact form.'
                : mail || !message.trim() ? 'To ' + group.email : 'Too long for an email link. Copy it and send to ' + group.email + '.'}
            </p>
            <p role="status" className="text-sm">{copied}</p>
          </div>
        </div>
      </details>
    </li>
  );
}

type View = 'todo' | 'waiting' | 'due' | 'suggested';

export function QuestionsPanel({ questions, outreach }: { questions: CampQuestions[]; outreach: Record<string, Outreach> }) {
  const router = useRouter();
  const [limit, setLimit] = useState(25);
  const [view, setView] = useState<View>('todo');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [found, setFound] = useState('');
  useEffect(() => {
    if (window.location.hash === '#questions') document.querySelector('details#questions')?.setAttribute('open', '');
  }, []);
  const groups = groupQuestions(questions);
  if (!groups.length) return null;
  const of = (g: ProviderQuestions) => outreach[targetKey(g.target)] ?? {};
  const views: Record<View, [string, typeof Send, ProviderQuestions[]]> = {
    todo: ['To ask', MessageCircleQuestion, groups.filter((g) => !of(g).ask)],
    due: ['Follow up', BellRing, groups.filter((g) => of(g).ask?.overdue)],
    waiting: ['Waiting', Hourglass, groups.filter((g) => of(g).ask && !of(g).ask!.overdue)],
    suggested: ['Emails to check', AtSign, groups.filter((g) => !g.email && of(g).contact?.status === 'email' && of(g).contact!.decision === 'pending')],
  };
  // An emptied view falls back to the list, so the last action never leaves a blank panel.
  const current = views[view][2].length ? view : 'todo';
  const listed = views[current][2];
  const unread = groups.filter((g) => !g.email && !of(g).contact);
  const soon = questions.filter(upcoming).length;
  async function findAll() {
    const targets = unread.map((g) => g.target);
    let checked = 0;
    setFound('');
    try {
      for (let i = 0; i < targets.length; i += 5) {
        setProgress({ done: i, total: targets.length });
        checked += await lookForContacts(targets.slice(i, i + 5));
      }
      setFound('Checked ' + count(checked, 'provider') + '.');
    } catch {
      setFound('Stopped after ' + count(checked, 'provider') + '. Try again to finish.');
    }
    setProgress(null);
    router.refresh();
  }
  return (
    <details id="questions" className="glass-panel mb-4 px-4 sm:px-5">
      <summary className="cursor-pointer py-3 font-semibold text-bark-700 dark:text-cream-100">
        <MessageCircleQuestion className="inline mx-1" size={18} aria-hidden />
        Questions for providers · {count(views.todo[2].length, 'provider')} to ask
        {views.due[2].length > 0 && <span className="ml-2 text-sm font-normal">{views.due[2].length} to follow up</span>}
        {soon > 0 && <span className="ml-2 text-sm font-normal">{count(soon, 'camp')} upcoming</span>}
      </summary>
      <p className="text-sm">
        Soonest dates first. CampFit doesn’t send these. Copy a draft or open it in your email, then mark it as asked.
      </p>
      <div className="my-3 flex flex-wrap gap-2" role="group" aria-label="Filter provider questions">
        {(Object.keys(views) as View[]).map((k) => {
          const [name, Icon, rows] = views[k];
          return rows.length > 0 && (
            <button key={k} type="button" aria-pressed={current === k} onClick={() => { setView(k); setLimit(25); }}
              className={'min-h-11 gap-1.5 text-sm ' + (current === k ? 'btn-primary' : 'btn-secondary')}>
              <Icon size={16} aria-hidden /> {name} · {rows.length}
            </button>
          );
        })}
        {(unread.length > 0 || progress) && (
          <button type="button" className={tool} disabled={!!progress} onClick={findAll}>
            <Search size={16} aria-hidden /> {progress ? `Checking ${progress.done} of ${progress.total}` : 'Find contacts · ' + unread.length}
          </button>
        )}
      </div>
      <p role="status" className="text-sm">{progress ? 'Reading providers’ own sites. Keep this page open.' : found}</p>
      <ul className="mt-2 divide-y divide-current/15" aria-label="Providers to ask">
        {listed.slice(0, limit).map((g) => <Provider key={g.key} group={g} outreach={of(g)} />)}
      </ul>
      {listed.length > limit && (
        <button className="btn-secondary mb-4 min-h-11 text-sm" type="button" onClick={() => setLimit((n) => n + 25)}>
          Show more · {listed.length - limit} left
        </button>
      )}
    </details>
  );
}
