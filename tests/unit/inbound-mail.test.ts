import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/mail/inbound/route';

const signingKey = Buffer.from('fixture signing secret');
const recipient = 'hello@camp.fit';
const address = 'operator@example.test';
const input = {
  id: 'inbound-id', to: [recipient], from: 'Provider <provider@example.test>', subject: 'Camp dates',
  headers: {}, text: 'Please check Tuesday.', html: '<img src="https://example.test/tracking">',
  attachments: [], raw: { download_url: 'https://example.test/signed' },
};
const network = vi.fn();
function hook(to = [recipient], ageSeconds = 0, type = 'email.received') {
  const timestamp = Math.floor(Date.now() / 1000) - ageSeconds;
  const body = JSON.stringify({ type, data: { email_id: input.id, to } });
  const signature = createHmac('sha256', signingKey).update(`event.${timestamp}.${body}`).digest('base64');
  return new Request('https://camp.fit/api/mail/inbound', {
    method: 'POST', body,
    headers: { 'svix-id': 'event', 'svix-timestamp': String(timestamp), 'svix-signature': 'v1,' + signature },
  });
}
beforeEach(() => {
  vi.stubEnv('RESEND_INBOUND_API_KEY', 'fixture');
  vi.stubEnv('RESEND_INBOUND_WEBHOOK_SECRET', 'whsec_' + signingKey.toString('base64'));
  vi.stubEnv('RESEND_FROM_EMAIL', 'CampFit <notifications@example.test>');
  vi.stubEnv('CAMPFIT_FORWARD_TO', address);
  vi.stubGlobal('fetch', network);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  network.mockReset();
});

it('requires a valid recent signature and ignores other recipients and events before reading mail', async () => {
  const unsigned = hook();
  unsigned.headers.delete('svix-signature');
  expect((await POST(unsigned)).status).toBe(400);
  expect((await POST(hook([recipient], 600))).status).toBe(400);
  expect((await POST(hook(['prefix-' + recipient]))).status).toBe(204);
  expect((await POST(hook([recipient], 0, 'email.sent'))).status).toBe(204);
  vi.stubEnv('CAMPFIT_FORWARD_TO', recipient);
  expect((await POST(hook())).status).toBe(503);
  expect(network).not.toHaveBeenCalled();
});

it('rechecks the received message and suppresses loops', async () => {
  for (const item of [{ to: ['other@example.test'] }, { id: 'different' }, { headers: { 'x-campfit-forwarded': '1' } }]) {
    network.mockResolvedValueOnce(Response.json({ ...input, ...item }));
    expect((await POST(hook())).status).toBe(204);
  }
  expect(network).toHaveBeenCalledTimes(3);
});

it('forwards text to one configured destination and keeps a stable retry key', async () => {
  for (const status of [503, 204]) {
    network.mockResolvedValueOnce(Response.json(input))
      .mockResolvedValueOnce(status === 503 ? Response.json({ message: 'failed' }, { status: 503 }) : Response.json({ id: 'out' }));
    expect((await POST(hook(['HELLO@camp.fit']))).status).toBe(status);
    const [url, request] = network.mock.calls.at(-1)!;
    expect(url).toBe('https://api.resend.com/emails');
    expect(new Headers(request.headers).get('Idempotency-Key')).toBe('campfit-inbound/inbound-id');
    expect(JSON.parse(request.body)).toMatchObject({
      to: address, subject: '[CampFit] Camp dates', reply_to: 'provider@example.test',
      text: expect.stringContaining(input.text), headers: { 'X-CampFit-Forwarded': '1' },
    });
    expect(request.body).not.toContain('tracking');
  }
});

it('keeps the original message with attachments and retries unavailable originals', async () => {
  const original = { ...input, attachments: [{ id: 'file' }] };
  network.mockResolvedValueOnce(Response.json(original)).mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect((await POST(hook())).status).toBe(503);
  network.mockResolvedValueOnce(Response.json(original)).mockResolvedValueOnce(new Response('fixture MIME data'))
    .mockResolvedValueOnce(Response.json({ id: 'out' }));
  expect((await POST(hook())).status).toBe(204);
  expect(JSON.parse(network.mock.calls.at(-1)![1].body).attachments).toMatchObject([
    { filename: 'original.eml', content: Buffer.from('fixture MIME data').toString('base64') },
  ]);
});
