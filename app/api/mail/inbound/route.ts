import { Resend } from 'resend';
import { CONTACT_ADDRESS, contactDestination } from '@/lib/contact';

const received = () => new Response(null, { status: 204 });
const retry = () => new Response(null, { status: 503 });
const forCampFit = (to: string[]) => to.some(value => value.trim().toLowerCase() === CONTACT_ADDRESS);

export async function POST(request: Request) {
  const apiKey = process.env.RESEND_INBOUND_API_KEY;
  const webhookSecret = process.env.RESEND_INBOUND_WEBHOOK_SECRET;
  const destination = contactDestination();
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !webhookSecret || !destination || !from) return retry();

  const resend = new Resend(apiKey);
  let event;
  try {
    event = resend.webhooks.verify({
      payload: await request.text(),
      headers: {
        id: request.headers.get('svix-id') ?? '',
        timestamp: request.headers.get('svix-timestamp') ?? '',
        signature: request.headers.get('svix-signature') ?? '',
      },
      webhookSecret,
    });
  } catch {
    return new Response(null, { status: 400 });
  }

  // Resend can notify the same endpoint about every domain in a team.
  if (event.type !== 'email.received' || !forCampFit(event.data.to)) return received();

  try {
    const { data: email } = await resend.emails.receiving.get(event.data.email_id);
    if (!email) return retry();
    if (email.id !== event.data.email_id || !forCampFit(email.to)) return received();
    if (Object.keys(email.headers ?? {}).some(key => key.toLowerCase() === 'x-campfit-forwarded')) return received();

    // Send a text preview and preserve HTML and attachments inside the original
    // message. Never put sender-supplied HTML into CampFit's own email body.
    const raw = email.raw?.download_url;
    const attachments = [];
    if (email.attachments.length || !email.text?.trim()) {
      if (!raw || !raw.startsWith('https://')) return retry();
      const response = await fetch(raw, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (!response.ok) return retry();
      attachments.push({ filename: 'original.eml', contentType: 'message/rfc822', content: Buffer.from(await response.arrayBuffer()).toString('base64') });
    }
    const sender = email.from.replace(/[\r\n]/g, ' ');
    const subject = email.subject.replace(/[\r\n]/g, ' ').trim() || '(no subject)';
    const address = sender.match(/<([^<>]+)>$/)?.[1] ?? sender;
    const replyTo = /^[^\s,;<>@]+@[^\s,;<>@]+$/.test(address) ? address : undefined;
    const { data } = await resend.emails.send({
      from,
      to: destination,
      subject: `[CampFit] ${subject}`.slice(0, 250),
      replyTo,
      text: [
        `Message to ${CONTACT_ADDRESS} from ${sender}`,
        attachments.length ? 'Open original.eml for the complete message and any attachments.' : '',
        email.text,
      ].filter(Boolean).join('\n\n'),
      attachments,
      headers: { 'X-CampFit-Forwarded': '1', 'Auto-Submitted': 'auto-generated' },
    }, { idempotencyKey: `campfit-inbound/${email.id}` });
    return data?.id ? received() : retry();
  } catch {
    // Request a later delivery without exposing message bodies or signed URLs.
    return retry();
  }
}
