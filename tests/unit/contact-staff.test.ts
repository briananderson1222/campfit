import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mailSetup } from '@/lib/contact';
import { contactStaff } from '@/app/contact/actions';

const getUser = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser } }) }));
const storeRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/private-requests', () => ({ storeRequest }));
const network = vi.fn();
const form = new FormData();
form.set('topic', 'Provider');
form.set('message', 'Please check our programs.');
form.set('to', 'unrelated@example.test');
form.set('from', 'request@example.test');

beforeEach(() => {
  vi.stubEnv('CAMPFIT_FORWARD_TO', 'staff@example.test');
  vi.stubEnv('RESEND_API_KEY', 'fixture');
  vi.stubEnv('RESEND_FROM_EMAIL', 'notifications@example.test');
  storeRequest.mockReset().mockResolvedValue(true);
  vi.stubGlobal('fetch', network);
  getUser.mockResolvedValue({ data: { user: { id: 'user', email: 'real@example.test', email_confirmed_at: '2026-11-01' } } });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  network.mockReset();
  getUser.mockReset();
});

it('accepts messages only with an authenticated, confirmed reply address', async () => {
  for (const user of [null, { email: 'new@example.test' }]) {
    getUser.mockResolvedValueOnce({ data: { user } });
    expect(await contactStaff('', form)).toContain('Sign in');
  }
  expect(network).not.toHaveBeenCalled();
});

it('uses only the configured mailbox and verified account, with a retry key', async () => {
  network.mockResolvedValueOnce(Response.json({ id: 'sent' }));
  expect(await contactStaff('', form)).toBe('sent');
  const [url, request] = network.mock.calls[0]!;
  expect(url).toBe('https://api.resend.com/emails');
  expect(new Headers(request.headers).get('Idempotency-Key')).toMatch(/^campfit-contact\//);
  expect(JSON.parse(request.body)).toMatchObject({
    to: 'staff@example.test', from: 'notifications@example.test', reply_to: 'real@example.test',
    text: 'From real@example.test\n\nPlease check our programs.',
  });
  expect(request.body).not.toContain('unrelated@example.test');
});

it('rejects invalid messages and does not claim delivery when sending fails', async () => {
  const draft = new FormData();
  draft.set('topic', 'Privacy');
  for (const value of ['   ', 'x'.repeat(4001)]) {
    draft.set('message', value);
    expect(await contactStaff('', draft)).toContain('4,000');
  }
  expect(network).not.toHaveBeenCalled();
  storeRequest.mockResolvedValueOnce(false);
  expect(await contactStaff('', form)).toContain('10 minutes');
  network.mockRejectedValueOnce(new Error('private detail'));
  expect(await contactStaff('', form)).toBe('received');
  expect(storeRequest).toHaveBeenCalledWith(expect.any(String),expect.any(Number),'real@example.test','Provider','Please check our programs.');
  storeRequest.mockRejectedValueOnce(new Error('private detail'));
  expect(await contactStaff('', form)).toContain('couldn’t confirm');
});

it('takes a camp suggestion only with a link staff can open', async () => {
  const suggestion = new FormData();
  suggestion.set('topic', 'Camp');
  suggestion.set('message', 'My kids loved the theatre camp on Colfax.');
  expect(await contactStaff('', suggestion)).toContain('web address');
  expect(storeRequest).not.toHaveBeenCalled();
  suggestion.set('message', 'My kids loved this one: www.camp.example/summer');
  network.mockResolvedValueOnce(Response.json({ id: 'sent' }));
  expect(await contactStaff('', suggestion)).toBe('sent');
  expect(storeRequest).toHaveBeenCalledWith(expect.any(String), expect.any(Number), 'real@example.test', 'Camp', 'My kids loved this one: www.camp.example/summer');
  expect(JSON.parse(network.mock.calls[0]![1].body).subject).toBe('CampFit camp suggestion');
  suggestion.set('topic', 'Other');
  expect(await contactStaff('', suggestion)).toBe('Choose a topic.');
});

it('takes private site feedback as its own admin topic', async () => {
  const feedback = new FormData();
  feedback.set('topic', 'Feedback');
  feedback.set('message', 'The calendar was hard to read on my phone.');
  network.mockResolvedValueOnce(Response.json({ id: 'sent' }));
  expect(await contactStaff('', feedback)).toBe('sent');
  expect(storeRequest).toHaveBeenCalledWith(expect.any(String), expect.any(Number), 'real@example.test', 'Feedback', 'The calendar was hard to read on my phone.');
  expect(JSON.parse(network.mock.calls[0]![1].body).subject).toBe('CampFit site feedback');
});

it('keeps the public address hidden until forwarding and explicit confirmation are present', () => {
  vi.stubEnv('RESEND_INBOUND_API_KEY', 'incoming');
  vi.stubEnv('RESEND_INBOUND_WEBHOOK_SECRET', 'signature');
  vi.stubEnv('CAMPFIT_PUBLIC_INBOX_VERIFIED', 'false');
  expect(mailSetup()).toEqual({ sending: true, destination: true, forwarding: true, showInbox: false });
  vi.stubEnv('CAMPFIT_PUBLIC_INBOX_VERIFIED', 'true');
  expect(mailSetup().showInbox).toBe(true);
  vi.stubEnv('RESEND_INBOUND_WEBHOOK_SECRET', ' ');
  expect(mailSetup().showInbox).toBe(false);
  vi.stubEnv('CAMPFIT_FORWARD_TO', 'hello@camp.fit');
  expect(mailSetup().destination).toBe(false);
});
