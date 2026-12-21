/**
 * Contact page words in English and Spanish, picked with useLang().
 * Server action results stay in English (tests and logs); the form translates
 * the known ones for display.
 */
import { MapPinPlus, MessageSquareHeart, ServerCog, ShieldCheck } from 'lucide-react';
import type { Lang } from '@/lib/i18n/translations';

/** URL topic → stored PrivateRequest topic (migration 069 adds Feedback). */
export const CONTACT_TOPICS = { feedback: 'Feedback', camp: 'Camp', privacy: 'Privacy', provider: 'Provider' } as const;
export type ContactSlug = keyof typeof CONTACT_TOPICS;
export type ContactTopic = (typeof CONTACT_TOPICS)[ContactSlug];

export const TOPIC_ICONS = { feedback: MessageSquareHeart, camp: MapPinPlus, privacy: ShieldCheck, provider: ServerCog } as const;
export const ICON_BY_TOPIC = { Feedback: MessageSquareHeart, Camp: MapPinPlus, Privacy: ShieldCheck, Provider: ServerCog } as const;

export function contactSlug(value: unknown): ContactSlug | null {
  return typeof value === 'string' && Object.hasOwn(CONTACT_TOPICS, value) ? value as ContactSlug : null;
}

const en = {
  title: 'Contact CampFit',
  intro: 'What can we help with?',
  topics: {
    feedback: { label: 'Site feedback', hint: 'Ideas, bugs, anything confusing' },
    camp: { label: 'Suggest a camp', hint: 'Paste its web address' },
    privacy: { label: 'Privacy or account', hint: 'Your data and your rights' },
    provider: { label: 'Provider or crawler', hint: 'Questions about our site visits' },
  } as Record<ContactSlug, { label: string; hint: string }>,
  options: { Feedback: 'Site feedback', Camp: 'Suggest a camp to add', Privacy: 'Privacy or account request', Provider: 'Provider or crawler question' } as Record<ContactTopic, string>,
  run: { label: 'Run a camp?', hint: 'Add or manage it' },
  fix: { label: 'Fix a listing', hint: 'On the camp page, choose Report an issue' },
  choose: 'Choose a topic',
  more: 'More options',
  adminsOnly: 'Site admins only',
  replyTo: (email: string) => `Admins see your account email (${email}) so they can reply.`,
  retention: 'Deleted after 30 days or when resolved',
  leaveOut: 'No passwords, booking details or children’s names',
  topic: 'Topic',
  message: 'Message',
  feedbackHint: 'What worked, what didn’t, and on which page.',
  campHint: 'Paste the camp’s web address. Staff check the page before anything is listed.',
  send: 'Send private message',
  sending: 'Sending…',
  sent: 'Your request is in the private CampFit inbox. A site admin can reply to your account email.',
  signIn: 'Sign in to send a message',
  orEmail: 'Or email',
  feedbackLink: 'Send feedback',
  errors: {} as Record<string, string>,
};

export type ContactCopy = typeof en;

const es: ContactCopy = {
  title: 'Contactar a CampFit',
  intro: '¿En qué te ayudamos?',
  topics: {
    feedback: { label: 'Comentarios del sitio', hint: 'Ideas, errores, algo confuso' },
    camp: { label: 'Sugerir un campamento', hint: 'Pega su dirección web' },
    privacy: { label: 'Privacidad o cuenta', hint: 'Tus datos y tus derechos' },
    provider: { label: 'Proveedor o rastreador', hint: 'Preguntas sobre nuestras visitas' },
  },
  options: { Feedback: 'Comentarios del sitio', Camp: 'Sugerir un campamento', Privacy: 'Privacidad o cuenta', Provider: 'Proveedor o rastreador' },
  run: { label: '¿Diriges un campamento?', hint: 'Agrégalo o adminístralo' },
  fix: { label: 'Corregir un anuncio', hint: 'En la página del campamento, elige Reportar un problema' },
  choose: 'Elige un tema',
  more: 'Más opciones',
  adminsOnly: 'Solo administradores del sitio',
  replyTo: (email) => `Los administradores ven el correo de tu cuenta (${email}) para responder.`,
  retention: 'Se borra a los 30 días o al resolverse',
  leaveOut: 'Sin contraseñas, datos de reserva ni nombres de niños',
  topic: 'Tema',
  message: 'Mensaje',
  feedbackHint: 'Qué funcionó, qué no y en qué página.',
  campHint: 'Pega la dirección web del campamento. El equipo revisa la página antes de publicar algo.',
  send: 'Enviar mensaje privado',
  sending: 'Enviando…',
  sent: 'Tu mensaje está en la bandeja privada de CampFit. Un administrador puede responder al correo de tu cuenta.',
  signIn: 'Inicia sesión para enviar un mensaje',
  orEmail: 'O escribe a',
  feedbackLink: 'Enviar comentarios',
  errors: {
    'Choose a topic.': 'Elige un tema.',
    'Enter a message of up to 4,000 characters.': 'Escribe un mensaje de hasta 4.000 caracteres.',
    'Paste the camp’s web address so staff can check it.': 'Pega la dirección web del campamento para que el equipo la revise.',
    'Sign in with a confirmed email address and try again.': 'Inicia sesión con un correo confirmado e inténtalo de nuevo.',
    'You sent a different message recently. Try again in 10 minutes.': 'Enviaste otro mensaje hace poco. Inténtalo en 10 minutos.',
    'We couldn’t confirm delivery. Keep a copy of your message and try again later.': 'No pudimos confirmar el envío. Guarda una copia de tu mensaje e inténtalo más tarde.',
  },
};

export function contactCopy(lang: Lang): ContactCopy {
  return lang === 'es' ? es : en;
}
