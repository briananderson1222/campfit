// @vitest-environment jsdom
/**
 * Chat field edits (lib/admin/chat-edit.ts, components/admin/chat-edit-card.tsx):
 * reading one unambiguous typed command without a model, the shared value
 * rules, strict request bodies, and a card that saves only a confirmed
 * preview and starts over when anything changes.
 */
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  isChatEditRequest,
  CHAT_EDIT_COMMAND_MAX,
  CHAT_EDIT_MAX,
  checkChatEditValue,
  parseChatEdit,
  parseChatEditRequest,
  type ChatEditPreview,
} from '@/lib/admin/chat-edit';
import { ChatEditCard } from '@/components/admin/chat-edit-card';

describe('parseChatEdit', () => {
  it('reads one plain command per allowed field', () => {
    expect(isChatEditRequest('Would you edit the city?')).toBe(true);
    expect(isChatEditRequest('What changed on the website?')).toBe(false);
    expect(parseChatEdit('Could you change the city to Boulder')).toEqual({ field: 'city', value: 'Boulder' });
    expect(parseChatEdit('change the city to Boulder')).toEqual({ field: 'city', value: 'Boulder' });
    expect(parseChatEdit('Update the address to 21 Oak St')).toEqual({ field: 'address', value: '21 Oak St' });
    expect(parseChatEdit('set registration status to waitlist')).toEqual({ field: 'registrationStatus', value: 'WAITLIST' });
    expect(parseChatEdit('set website to https://example.org/program')).toEqual({
      field: 'websiteUrl',
      value: 'https://example.org/program',
    });
    expect(parseChatEdit('please set the zip code to 80302.')).toEqual({ field: 'zip', value: '80302' });
    expect(parseChatEdit("change the camp's name to \"River Clay Studio\"")).toEqual({ field: 'name', value: 'River Clay Studio' });
    expect(parseChatEdit('set the neighborhood to Highland')).toEqual({ field: 'neighborhood', value: 'Highland' });
    expect(parseChatEdit('set the status to coming soon')).toEqual({ field: 'registrationStatus', value: 'COMING_SOON' });
    expect(parseChatEdit('update the description to Clay and glaze for ages 8 to 12')).toEqual({
      field: 'description',
      value: 'Clay and glaze for ages 8 to 12',
    });
    expect(parseChatEdit('update the description to Kids paint and make pottery all week')?.value).toBe('Kids paint and make pottery all week');
    expect(parseChatEdit('change the address to 21 Oak St, Suite 5')).toEqual({ field: 'address', value: '21 Oak St, Suite 5' });
  });

  it('reads nothing ambiguous, out of scope or unsafe', () => {
    for (const text of [
      '',
      'Boulder',
      'what is the city?',
      'should I change the city to Boulder?',
      "don't change the city to Boulder",
      'change the city',
      'change the city to',
      'change the city to Boulder and set the zip to 80302',
      'change the city to Boulder, then update the zip to 80302',
      'change the city to Boulder; set website to https://a.example',
      'change the city to Boulder and the zip to 80302',
      'change the notes to call back',
      'set the contact email to a@b.example',
      'set the phone to 555-0100',
      'set the schedule to June 9',
      'set the price to $300',
      'set dataConfidence to VERIFIED',
      'mark it verified',
      'set the verification to verified',
      'set registration status to unknown',
      'set registration status to banana',
      'clear the city',
      'change the city to nothing',
      'change the city to none',
      'set the zip to 8030',
      'set website to example.org',
      'set website to javascript:alert(1)',
      'set website to https://user:pw@example.org',
      'change the city to Boulder\nset zip to 80302',
      'change the city to Bou‮der',
      'change the name to Untitled item 4',
      `change the city to ${'x'.repeat(CHAT_EDIT_COMMAND_MAX)}`,
    ])
      expect(parseChatEdit(text), text).toBeNull();
  });
});

describe('checkChatEditValue', () => {
  it('normalizes values and never clears', () => {
    expect(checkChatEditValue('city', '  Fort   Collins ')).toEqual({ value: 'Fort Collins' });
    expect(checkChatEditValue('registrationStatus', 'Open')).toEqual({ value: 'OPEN' });
    expect(checkChatEditValue('zip', '80302-1234')).toEqual({ value: '80302-1234' });
    for (const [field, value] of [
      ['city', ''],
      ['city', '   '],
      ['address', 'n/a'],
      ['city', 42],
      ['city', null],
      ['city', 'Den<script>'],
      ['address', 'https://evil.example'],
      ['description', 'short'],
      ['name', 'x'.repeat(CHAT_EDIT_MAX.name + 1)],
      ['websiteUrl', 'https://localhost'],
      ['registrationStatus', 'UNKNOWN'],
      ['registrationStatus', '__proto__'],
      ['registrationStatus', 'constructor'],
      ['city', 'Line\nbreak'],
    ] as const)
      expect('error' in checkChatEditValue(field, value), `${field}=${String(value)}`).toBe(true);
  });
});

describe('parseChatEditRequest', () => {
  const ticket = '0b3a3c4e-1111-4222-8333-944455556666';
  const hash = 'a'.repeat(64);
  const commit = { action: 'commit', campId: 'camp-1', field: 'city', value: 'Boulder', currentHash: hash, ticket, confirmed: true };

  it('accepts exactly the preview and commit shapes', () => {
    expect(parseChatEditRequest({ action: 'preview', campId: 'camp-1', field: 'city', value: ' Boulder ' })).toEqual({
      request: { kind: 'preview', campId: 'camp-1', field: 'city', value: 'Boulder' },
    });
    expect(parseChatEditRequest(commit)).toEqual({
      request: { kind: 'commit', campId: 'camp-1', field: 'city', value: 'Boulder', currentHash: hash, ticket },
    });
  });

  it('rejects extra keys, other fields, unconfirmed and reshaped commits', () => {
    for (const body of [
      null,
      [],
      'x',
      { action: 'delete', campId: 'camp-1', field: 'city', value: 'Boulder' },
      { action: 'preview', campId: 'camp-1', field: 'city', value: 'Boulder', extra: 1 },
      { action: 'preview', campId: 'camp-1', field: 'city' },
      { action: 'preview', campId: 'camp-1', field: 'notes', value: 'x' },
      { action: 'preview', campId: 'camp-1', field: 'dataConfidence', value: 'VERIFIED' },
      { action: 'preview', campId: 'camp-1', field: 'contactEmail', value: 'a@b.example' },
      { action: 'preview', campId: '../x', field: 'city', value: 'Boulder' },
      { action: 'preview', campId: 'x'.repeat(129), field: 'city', value: 'Boulder' },
      { action: 'preview', campId: 'camp-1', field: 'city', value: '' },
      { ...commit, confirmed: false },
      { ...commit, confirmed: 'true' },
      { ...commit, ticket: 'not-a-ticket' },
      { ...commit, currentHash: 'short' },
      { ...commit, value: ' Boulder' },
      { ...commit, model: 'x' },
      (({ confirmed: _c, ...rest }) => rest)(commit),
    ])
      expect('error' in parseChatEditRequest(body), JSON.stringify(body)).toBe(true);
  });
});

// ── card ─────────────────────────────────────────────────────────────────

const PREVIEW: ChatEditPreview = {
  ticket: '0b3a3c4e-1111-4222-8333-944455556666',
  campId: 'camp-1',
  campName: 'River Clay Studio',
  field: 'city',
  label: 'City',
  current: 'Denver',
  currentHash: 'b'.repeat(64),
  proposed: 'Boulder',
  pendingReviews: 2,
  listingVerified: true,
  expiresInMinutes: 15,
};

function respond(status: number, body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
}

function mount(command: string) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  render(createElement(ChatEditCard, { campId: 'camp-1', command, onClose, onSaved }));
  return { onClose, onSaved };
}

const bodies = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ChatEditCard', () => {
  it('previews, requires the specific confirmation, then saves once', async () => {
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => respond(200, { preview: PREVIEW }))
      .mockImplementationOnce(() => respond(200, { ok: true, campId: 'camp-1', field: 'city', value: 'Boulder' }));
    vi.stubGlobal('fetch', fetchMock);
    const { onSaved } = mount('change the city to Boulder');

    expect((screen.getByLabelText('Field') as HTMLSelectElement).value).toBe('city');
    expect((screen.getByLabelText('New city') as HTMLInputElement).value).toBe('Boulder');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Preview edit' })));

    expect(screen.getByTestId('chat-edit-camp').textContent).toBe('River Clay Studio');
    expect(screen.getByTestId('chat-edit-current').textContent).toBe('Denver');
    expect(screen.getByTestId('chat-edit-proposed').textContent).toBe('Boulder');
    const cautions = screen.getByTestId('chat-edit-cautions').textContent ?? '';
    expect(cautions).toMatch(/verification is\s+withdrawn/);
    expect(cautions).toMatch(/2 pending reviews/);
    expect(cautions).toMatch(/expires in 15 minutes/);

    const save = screen.getByRole('button', { name: 'Save city' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(save);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('checkbox', { name: /city of River Clay Studio should be “Boulder”/ }));
    await act(async () => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodies(fetchMock)).toEqual([
      { action: 'preview', campId: 'camp-1', field: 'city', value: 'Boulder' },
      {
        action: 'commit', campId: 'camp-1', field: 'city', value: 'Boulder',
        currentHash: PREVIEW.currentHash, ticket: PREVIEW.ticket, confirmed: true,
      },
    ]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toMatch(/not reviewed/);
  });

  it('drops the preview when the value changes', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respond(200, { preview: PREVIEW })));
    mount('change the city to Boulder');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Preview edit' })));
    expect(screen.queryByTestId('chat-edit-preview')).not.toBeNull();
    fireEvent.change(screen.getByLabelText('New city'), { target: { value: 'Golden' } });
    expect(screen.queryByTestId('chat-edit-preview')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save city' })).toBeNull();
  });

  it('returns to the form with the server message on a stale save', async () => {
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => respond(200, { preview: PREVIEW }))
      .mockImplementationOnce(() => respond(409, { error: 'This preview is no longer current. Preview the edit again.' }));
    vi.stubGlobal('fetch', fetchMock);
    const { onSaved } = mount('change the city to Boulder');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Preview edit' })));
    fireEvent.click(screen.getByRole('checkbox'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save city' })));
    expect(screen.getByRole('alert').textContent).toMatch(/Preview the edit again/);
    expect(screen.queryByTestId('chat-edit-preview')).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('opens an empty form for an empty or unreadable command and checks values before sending', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mount('');
    expect(screen.queryByTestId('chat-edit-unread')).toBeNull();
    expect((screen.getByLabelText('Field') as HTMLSelectElement).value).toBe('');
    cleanup();

    mount('change the city to Boulder and the zip to 80302');
    expect(screen.getByTestId('chat-edit-unread')).not.toBeNull();
    fireEvent.change(screen.getByLabelText('Field'), { target: { value: 'zip' } });
    fireEvent.change(screen.getByLabelText('New zip code'), { target: { value: '803' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Preview edit' })));
    expect(screen.getByRole('alert').textContent).toMatch(/5-digit/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
