// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LangProvider } from '@/lib/i18n/lang-context';

vi.mock('@/app/contact/actions', () => ({ contactStaff: vi.fn(async () => '') }));
import { ContactView } from '@/app/contact/contact-view';
import { contactSlug } from '@/app/contact/copy';

afterEach(() => { cleanup(); document.cookie = 'lang=; max-age=0; path=/'; });

it('guests pick from icon tiles and keep the topic through sign-in', () => {
  expect(contactSlug('feedback')).toBe('feedback');
  expect(contactSlug('Feedback')).toBeNull();
  expect(contactSlug('toString')).toBeNull();
  render(<LangProvider><ContactView topic="feedback" email={null} inbox={null} /></LangProvider>);
  for (const name of ['Site feedback', 'Suggest a camp', 'Privacy or account', 'Provider or crawler', 'Run a camp\\?', 'Fix a listing'])
    expect(screen.getByRole('link', { name: new RegExp('^' + name) })).toBeTruthy();
  expect(screen.getByRole('link', { name: /^Site feedback/ }).getAttribute('aria-current')).toBe('true');
  expect(screen.getByRole('link', { name: 'Sign in to send a message' }).getAttribute('href')).toBe('/auth/login?next=%2Fcontact%3Ftopic%3Dfeedback');
  expect(screen.getByText('Deleted after 30 days or when resolved')).toBeTruthy();
  expect(screen.queryByLabelText('Topic')).toBeNull();
  cleanup();
  render(<LangProvider><ContactView topic={null} email={null} inbox={null} /></LangProvider>);
  expect(screen.getByRole('link', { name: 'Sign in to send a message' }).getAttribute('href')).toBe('/auth/login?next=%2Fcontact');
});

it('signed in, one topic dropdown keeps the draft and says the account email goes along', () => {
  render(<LangProvider><ContactView topic="feedback" email="parent@example.test" inbox="hello@camp.fit" /></LangProvider>);
  expect(screen.queryByRole('link', { name: /^Site feedback/ })).toBeNull();
  const topic = screen.getByLabelText('Topic') as HTMLSelectElement;
  expect(topic.value).toBe('Feedback');
  expect(screen.getByText('What worked, what didn’t, and on which page.')).toBeTruthy();
  const message = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
  fireEvent.change(message, { target: { value: 'Draft text' } });
  fireEvent.change(topic, { target: { value: 'Camp' } });
  expect(message.value).toBe('Draft text');
  expect(screen.getByText(/Paste the camp’s web address/)).toBeTruthy();
  expect(screen.getByText('Admins see your account email (parent@example.test) so they can reply.')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'hello@camp.fit' })).toBeTruthy();
});

it('speaks Spanish', async () => {
  document.cookie = 'lang=es; path=/';
  render(<LangProvider><ContactView topic="feedback" email={null} inbox={null} /></LangProvider>);
  expect(await screen.findByRole('link', { name: /^Comentarios del sitio/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Inicia sesión para enviar un mensaje' })).toBeTruthy();
});
