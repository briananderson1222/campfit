// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChatModelPicker, parseChatModelCatalog, type ChatModelPickerValue } from '@/components/admin/chat-model-picker';

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const picker = () => screen.getByRole('combobox', { name: 'Chat model' }) as HTMLSelectElement;
const optionLabels = () => Array.from(picker().options).map((option) => `${option.value}=${option.textContent}`);
const respond = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }) as Response);

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = respond({ models: [{ id: 'glm-5.2@zai', label: 'glm-5.2', provider: 'zai' }] });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('offers the crawler default and configured models, and reports choices', async () => {
  const onChange = vi.fn();
  render(<ChatModelPicker value="standard" onChange={onChange} />);
  expect(optionLabels()).toEqual(['standard=Crawler default']);
  await flush();
  expect(fetchMock).toHaveBeenCalledWith('/api/admin/chat/models', expect.objectContaining({ cache: 'no-store' }));
  expect(optionLabels()).toEqual(['standard=Crawler default', 'glm-5.2@zai=glm-5.2']);
  expect(picker().className).toMatch(/h-11/);

  fireEvent.change(picker(), { target: { value: 'glm-5.2@zai' } });
  expect(onChange).toHaveBeenCalledWith('glm-5.2@zai');
});

it('keeps a custom selection when the catalog fails, and retries on focus', async () => {
  fetchMock = respond({}, false);
  vi.stubGlobal('fetch', fetchMock);
  const onChange = vi.fn();
  render(<ChatModelPicker value="glm-5.2@zai" onChange={onChange} />);
  await flush();
  expect(picker().value).toBe('glm-5.2@zai');
  expect(optionLabels()).toEqual(['standard=Crawler default', 'glm-5.2@zai=glm-5.2 (zai)']);
  expect(screen.getByText(/could not be loaded/)).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();

  vi.stubGlobal('fetch', respond({ models: [{ id: 'glm-5.2@zai', label: 'glm-5.2', provider: 'zai' }] }));
  fireEvent.focus(picker());
  await flush();
  expect(optionLabels()).toEqual(['standard=Crawler default', 'glm-5.2@zai=glm-5.2']);
  expect(picker().value).toBe('glm-5.2@zai');
});

it('keeps a selection the catalog no longer offers and says so', async () => {
  fetchMock = respond({ models: [] });
  vi.stubGlobal('fetch', fetchMock);
  const onChange = vi.fn();
  render(<ChatModelPicker value="old-model@acme" onChange={onChange} />);
  await flush();
  expect(picker().value).toBe('old-model@acme');
  expect(optionLabels()).toContain('old-model@acme=old-model (acme) – not available');
  expect(picker().getAttribute('aria-invalid')).toBe('true');
  expect(onChange).not.toHaveBeenCalled();
});

it('keeps a retry selection and can be disabled', async () => {
  const { rerender } = render(<ChatModelPicker value="retry" onChange={() => {}} />);
  await flush();
  expect(picker().value).toBe('retry');
  rerender(<ChatModelPicker value="retry" onChange={() => {}} disabled />);
  expect(picker().disabled).toBe(true);
});

it('survives a network error without changing the selection', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
  const onChange = vi.fn((value: ChatModelPickerValue) => value);
  render(<ChatModelPicker value="standard" onChange={onChange} />);
  await flush();
  expect(optionLabels()).toEqual(['standard=Crawler default']);
  expect(onChange).not.toHaveBeenCalled();
});

it('ignores malformed and duplicate catalog entries and names same-label providers', () => {
  expect(parseChatModelCatalog(null)).toBeNull();
  expect(parseChatModelCatalog({ models: 'nope' })).toBeNull();
  expect(
    parseChatModelCatalog({
      models: [
        { id: 'glm-5.2@zai', label: 'glm-5.2', provider: 'zai' },
        { id: 'glm-5.2@zai', label: 'dupe', provider: 'zai' },
        { id: 'standard', label: 'x', provider: 'y' },
        { id: '@zai', label: 'x', provider: 'zai' },
        { id: 'a@b', label: '', provider: 'b' },
        { id: 'glm-5.2@other', label: 'glm-5.2', provider: 'other', apiKey: 'secret' },
      ],
    }),
  ).toEqual([
    { id: 'glm-5.2@zai', label: 'glm-5.2', provider: 'zai' },
    { id: 'glm-5.2@other', label: 'glm-5.2', provider: 'other' },
  ]);
});

it('labels models with the same name by provider', async () => {
  vi.stubGlobal('fetch', respond({ models: [
    { id: 'glm-5.2@zai', label: 'glm-5.2', provider: 'zai' },
    { id: 'glm-5.2@other', label: 'glm-5.2', provider: 'other' },
  ] }));
  render(<ChatModelPicker value="standard" onChange={() => {}} />);
  await flush();
  expect(optionLabels()).toEqual(['standard=Crawler default', 'glm-5.2@zai=glm-5.2 (zai)', 'glm-5.2@other=glm-5.2 (other)']);
});
