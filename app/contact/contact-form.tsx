'use client';

import { useActionState, useState } from 'react';
import { contactStaff } from './actions';

export function ContactForm({ suggest = false }: { suggest?: boolean }) {
  const [result, action, pending] = useActionState(contactStaff, '');
  const [message, setMessage] = useState('');
  const [topic, setTopic] = useState(suggest ? 'Camp' : 'Privacy');
  const control = 'block w-full mt-1 rounded-xl border border-bark-300 bg-white dark:bg-bark-800 p-3 font-normal';
  return result === 'sent' || result === 'received' ? (
    <p role="status" className="font-semibold">Your request is in the private CampFit inbox. A site admin can reply to your account email.</p>
  ) : (
    <form action={action} className="space-y-4">
      <label className="block font-semibold">Topic
        <select name="topic" className={control} value={topic} disabled={pending} onChange={e => setTopic(e.target.value)}>
          <option value="Privacy">Privacy or account request</option>
          <option value="Provider">Provider or crawler question</option>
          <option value="Camp">Suggest a camp to add</option>
        </select>
      </label>
      {topic === 'Camp' && <p>Paste the camp’s web address. Staff check the page before anything is listed.</p>}
      <label className="block font-semibold">Message
        <textarea name="message" className={control} required maxLength={4000} rows={6}
          readOnly={pending} value={message} onChange={e => setMessage(e.target.value)} />
      </label>
      {result && <p role="alert">{result}</p>}
      <button type="submit" className="btn-primary" disabled={pending || !message.trim()}>
        {pending ? 'Sending…' : 'Send private message'}
      </button>
    </form>
  );
}
