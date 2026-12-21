/**
 * The reopened-session alert (roadmap M). Plain text, one session, the
 * provider's own link and a one-click stop. Never promises a seat.
 * Sent only by processAlerts in lib/session-availability-repository.ts.
 */
import { Resend } from 'resend';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { formatCampDate } from '@/lib/date-format';
import { observedLine } from '@/lib/session-availability';
import type { ReopenedAlert } from '@/lib/session-availability-repository';

export function reopenedAlertText(alert: ReopenedAlert): { subject: string; text: string } {
  const dates = alert.endDate && alert.endDate !== alert.startDate
    ? `${formatCampDate(alert.startDate)} – ${formatCampDate(alert.endDate)}`
    : formatCampDate(alert.startDate);
  const official = alert.officialUrl ? safeExternalHref(alert.officialUrl) : null;
  return {
    subject: `Open again · ${alert.campName}`,
    text: [
      `${alert.campName} · ${alert.sessionLabel}`,
      [dates, alert.location].filter(Boolean).join(' · '),
      `${observedLine(alert.observedAt, alert.timeZone)} Check availability and register with the provider.`,
      official ? `Provider: ${official}` : null,
      `Details: ${alert.campUrl}`,
      'The provider controls enrollment and its waitlist. CampFit holds no seat and changes nothing in your plans.',
      `You asked CampFit to tell you if this session reopens. Stop these alerts: ${alert.unsubscribeUrl}`,
    ].filter(Boolean).join('\n\n'),
  };
}

let resend: Resend | null = null;

export async function sendReopenedAlert(alert: ReopenedAlert) {
  const key = process.env.RESEND_API_KEY, from = process.env.RESEND_FROM_EMAIL;
  if (!key || !from) throw new Error('Email is not configured.');
  resend ??= new Resend(key);
  const { subject, text } = reopenedAlertText(alert);
  const { data, error } = await resend.emails.send({
    from, to: alert.to, subject, text,
    headers: { 'List-Unsubscribe': `<${alert.unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  }, { idempotencyKey: alert.idempotencyKey });
  if (error || !data?.id) throw new Error('Reopened-session alert was not confirmed.');
}
