/**
 * Registration reminder email (lib/registration-reminders.ts). One message
 * per account per batch, sent with the batch ID as the idempotency key.
 *
 * CAMPFIT_REGISTRATION_REMINDERS_TRANSPORT=log sends nothing and logs only a
 * count, for dry runs; the ledger records those rows as skipped ('dry-run'),
 * never as sent. Any other value uses Resend.
 */
import { Resend } from 'resend';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { eventTitle, formatEventDay, formatEventTime } from '@/lib/registration-events';
import type { ReminderItem, ReminderPayload } from '@/lib/registration-reminders';

let client: Resend | null = null;

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function when(item: ReminderItem) {
  const time = formatEventTime(item);
  return formatEventDay(item.localDate, 'en', true) + (time ? `, ${time}` : '');
}

function line(item: ReminderItem) {
  const label = item.correction ? (item.unconfirmed ? 'Correction · no longer confirmed' : 'Correction · new details') : null;
  const scope = item.sessions.length ? `Sessions: ${item.sessions.join(', ')}` : null;
  return { label, title: `${eventTitle(item)} · ${item.campName}`, when: when(item), scope };
}

/** Subject, text and HTML for one batch. Pure, for tests and previews. */
export function renderRegistrationReminder(payload: ReminderPayload) {
  const correction = payload.items.some((i) => i.correction);
  const subject = correction ? 'Correction · camp registration dates' : 'Coming up · camp registration dates';
  const lines = payload.items.map(line);
  const intro = correction
    ? 'A registration date we reminded you about has changed. The latest details are below.'
    : 'Registration dates you asked CampFit to remind you about are coming up.';
  const footer = 'You get these because you asked for reminders on a camp you saved. Turn them off in Saved: https://camp.fit/dashboard';
  const text = [
    intro,
    ...payload.items.map((item, i) => [
      lines[i].label, lines[i].title, lines[i].when, lines[i].scope,
      item.unconfirmed ? 'Check this date with the provider before you plan around it.' : null,
      item.campUrl, safeExternalHref(item.officialUrl) ? `Provider: ${safeExternalHref(item.officialUrl)}` : null,
    ].filter(Boolean).join('\n')),
    'Dates come from the provider’s own page. Confirm with them before you register.',
    footer,
  ].join('\n\n');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
<body style="font-family:Helvetica,Arial,sans-serif;background:#FDFBF7;margin:0;padding:24px 12px;color:#3B1F0E">
<div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #E8E0D4;border-radius:16px;padding:24px">
<p style="font-weight:800;font-size:18px;margin:0 0 16px">Camp<span style="color:#C45C3A">Fit</span></p>
<p style="font-size:15px;line-height:1.5;margin:0 0 16px">${escapeHtml(intro)}</p>
${payload.items.map((item, i) => {
    const l = lines[i];
    const official = safeExternalHref(item.officialUrl);
    return `<div style="border-top:1px solid #E8E0D4;padding:12px 0">
${l.label ? `<p style="margin:0 0 4px;font-size:12px;font-weight:700;color:#B45309;text-transform:uppercase">${escapeHtml(l.label)}</p>` : ''}
<p style="margin:0;font-size:15px;font-weight:700">${escapeHtml(l.title)}</p>
<p style="margin:2px 0 0;font-size:14px">${escapeHtml(l.when)}</p>
${l.scope ? `<p style="margin:2px 0 0;font-size:13px;color:#8C7B68">${escapeHtml(l.scope)}</p>` : ''}
${item.unconfirmed ? '<p style="margin:2px 0 0;font-size:13px;color:#B45309">Check this date with the provider before you plan around it.</p>' : ''}
<p style="margin:6px 0 0;font-size:13px"><a href="${escapeHtml(item.campUrl)}" style="color:#2D6A4F">Camp details</a>${official ? ` · <a href="${escapeHtml(official)}" style="color:#2D6A4F">Provider page</a>` : ''}</p>
</div>`;
  }).join('\n')}
<p style="font-size:12px;color:#8C7B68;margin:16px 0 0">Dates come from the provider’s own page. Confirm with them before you register.</p>
</div>
<p style="font-size:12px;color:#B8A89A;text-align:center">${escapeHtml(footer.replace(/: https.*$/, '.'))} <a href="https://camp.fit/dashboard">Manage reminders</a></p>
</body></html>`;
  return { subject, text, html };
}

export async function sendRegistrationReminders(payload: ReminderPayload, idempotencyKey: string): Promise<void | 'logged'> {
  if (process.env.CAMPFIT_REGISTRATION_REMINDERS_TRANSPORT === 'log') {
    console.info('[registration-reminders] log transport: 1 email,', payload.items.length, 'items');
    return 'logged';
  }
  const key = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!key || !from) throw new Error('Email is not configured');
  client ??= new Resend(key);
  const { subject, text, html } = renderRegistrationReminder(payload);
  const { data, error } = await client.emails.send({ from, to: payload.to, subject, text, html }, { idempotencyKey });
  if (error || !data?.id) throw new Error('Resend did not confirm acceptance of the registration reminder.');
}
