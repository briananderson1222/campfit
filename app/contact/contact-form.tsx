'use client';

import { useActionState, useState } from 'react';
import { CheckCircle2, Loader2, Send } from 'lucide-react';
import { useLang } from '@/lib/i18n/lang-context';
import { contactStaff } from './actions';
import { CONTACT_TOPICS, contactCopy, ICON_BY_TOPIC, type ContactTopic } from './copy';

export function ContactForm({ topic: initial = 'Privacy', email }: { topic?: ContactTopic; email: string }) {
  const copy = contactCopy(useLang().lang);
  const [result, action, pending] = useActionState(contactStaff, '');
  const [message, setMessage] = useState('');
  const [topic, setTopic] = useState<ContactTopic>(initial);
  const control = 'block w-full mt-1 rounded-xl border border-bark-300 bg-white dark:bg-bark-800 p-3 font-normal';
  if (result === 'sent' || result === 'received') {
    return <p role="status" className="flex gap-2 font-semibold"><CheckCircle2 className="w-5 h-5 shrink-0 text-pine-600" aria-hidden />{copy.sent}</p>;
  }
  const Icon = ICON_BY_TOPIC[topic];
  const hint = topic === 'Camp' ? copy.campHint : topic === 'Feedback' ? copy.feedbackHint : null;
  return (
    <form id="message" action={action} className="space-y-4 scroll-mt-24">
      <label className="block font-semibold">{copy.topic}
        <span className="relative block">
        <Icon className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 mt-0.5 w-5 h-5 text-pine-600 dark:text-pine-300" aria-hidden />
        <select name="topic" className={control + ' pl-10'} value={topic} disabled={pending} onChange={e => setTopic(e.target.value as ContactTopic)}>
          {Object.values(CONTACT_TOPICS).map(value => <option key={value} value={value}>{copy.options[value]}</option>)}
        </select>
        </span>
      </label>
      {hint && <p id="message-hint" className="text-sm">{hint}</p>}
      <label className="block font-semibold">{copy.message}
        <textarea name="message" className={control} required maxLength={4000} rows={6} aria-describedby={hint ? 'message-hint' : undefined}
          readOnly={pending} value={message} onChange={e => setMessage(e.target.value)} />
      </label>
      <p className="text-xs text-bark-500 dark:text-cream-400 [overflow-wrap:anywhere]">{copy.replyTo(email)}</p>
      {result && <p role="alert">{copy.errors[result] ?? result}</p>}
      <button type="submit" className="btn-primary gap-1.5 w-full sm:w-auto" disabled={pending || !message.trim()}>
        {pending ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Send className="w-4 h-4" aria-hidden />}
        {pending ? copy.sending : copy.send}
      </button>
    </form>
  );
}
