"use client";

import Link from 'next/link';
import { useLang } from '@/lib/i18n/lang-context';

type Section = { id: string; heading: string; body: string[] };

/**
 * Terms of use in plain words. Draft until reviewed; it states only how the app
 * behaves today, never a price, a refund promise or a benefit we have not built.
 */
const en = {
  title: 'Terms of use',
  draft: 'Draft under review. These terms describe how CampFit works today and may change before they take effect.',
  updated: 'Last updated: draft, December 20, 2026',
  sections: [
    { id: 'use', heading: 'Using CampFit', body: [
      'CampFit helps families find, compare and save camps. Searching, comparing and planning are free.',
      'Camp details come from providers and public sources. Confirm dates, prices and rules with the camp before you register. CampFit does not run camps or take tuition; you register and pay the provider directly.',
    ] },
    { id: 'premium', heading: 'Premium', body: [
      'Premium removes the limit on saved camps. Free includes a set number of saves, shown on Saved and on Free & Premium.',
      'New purchases are paused. Signed-in families get a free Premium preview January 1 through February 28, 2027, Mountain time. The preview requires no card and never starts a subscription.',
      'Existing paid plans keep their terms. Monthly plans renew until cancelled. Season passes end on the date shown at purchase. Stripe processes payments.',
    ] },
    { id: 'cancel', heading: 'Cancelling and billing', body: [
      'Cancel anytime from Manage billing on Saved. Cancelling stops future renewals; Premium continues until the end of the period you paid for.',
      'If a payment fails, use Update payment method on Saved. Premium may pause until payment succeeds.',
      'When Premium ends, your saved camps stay. To save more, remove a camp or earn more free saves by inviting parents.',
      'Questions about a charge? Contact us and include the email you sign in with.',
    ] },
    { id: 'conduct', heading: 'Fair use', body: [
      'Use CampFit for your family’s planning. Do not scrape it, misuse invites, or submit false camp information.',
    ] },
    { id: 'changes', heading: 'Changes', body: [
      'We will update this page and its date when these terms change.',
    ] },
  ] as Section[],
  contact: 'Contact CampFit',
  privacy: 'Privacy Policy',
};

const es: typeof en = {
  title: 'Términos de uso',
  draft: 'Borrador en revisión. Estos términos describen cómo funciona CampFit hoy y pueden cambiar antes de entrar en vigor.',
  updated: 'Última actualización: borrador, 20 de diciembre de 2026',
  sections: [
    { id: 'use', heading: 'Uso de CampFit', body: [
      'CampFit ayuda a las familias a encontrar, comparar y guardar campamentos. Buscar, comparar y planificar es gratis.',
      'Los detalles provienen de los proveedores y fuentes públicas. Confirma fechas, precios y reglas con el campamento antes de inscribirte. CampFit no organiza campamentos ni cobra matrículas; te inscribes y pagas directamente al proveedor.',
    ] },
    { id: 'premium', heading: 'Premium', body: [
      'Premium elimina el límite de campamentos guardados. Gratis incluye un número de guardados que se muestra en Guardados y en Gratis y Premium.',
      'Las compras nuevas están en pausa. Las familias que inicien sesión pueden probar Premium gratis del 1 de enero al 28 de febrero de 2027, hora de la montaña. La prueba no requiere tarjeta ni inicia una suscripción.',
      'Los planes de pago existentes mantienen sus condiciones. Los planes mensuales se renuevan hasta su cancelación. Los pases de temporada terminan en la fecha indicada al comprar. Stripe procesa los pagos.',
    ] },
    { id: 'cancel', heading: 'Cancelación y facturación', body: [
      'Cancela cuando quieras desde Administrar facturación en Guardados. Al cancelar se detienen las renovaciones; Premium continúa hasta el final del período pagado.',
      'Si un pago falla, usa Actualizar método de pago en Guardados. Premium puede pausarse hasta que el pago se complete.',
      'Cuando Premium termina, tus campamentos guardados se conservan. Para guardar más, quita uno o gana guardados gratis invitando a otros padres.',
      '¿Preguntas sobre un cargo? Contáctanos con el correo con el que inicias sesión.',
    ] },
    { id: 'conduct', heading: 'Uso justo', body: [
      'Usa CampFit para planificar para tu familia. No lo copies de forma automatizada, no abuses de las invitaciones ni envíes información falsa.',
    ] },
    { id: 'changes', heading: 'Cambios', body: [
      'Actualizaremos esta página y su fecha cuando cambien estos términos.',
    ] },
  ],
  contact: 'Contactar a CampFit',
  privacy: 'Política de privacidad',
};

export function TermsPage() {
  const copy = useLang().lang === 'es' ? es : en;
  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-6 py-12 sm:py-16">
      <p role="note" className="mb-8 rounded-2xl border border-terracotta-300/60 bg-terracotta-50 dark:bg-terracotta-500/10 px-5 py-4 text-sm text-bark-600 dark:text-cream-300">{copy.draft}</p>
      <h1 className="font-display text-4xl sm:text-5xl font-extrabold text-bark-700 dark:text-cream-200 tracking-tight mb-3">{copy.title}</h1>
      <p className="text-sm text-bark-300 dark:text-cream-500 mb-10">{copy.updated}</p>
      {copy.sections.map(section => (
        <section key={section.id} id={section.id} className="mb-8 scroll-mt-24">
          <h2 className="font-display text-2xl font-bold text-bark-700 dark:text-cream-200 mb-3">{section.heading}</h2>
          {section.body.map(text => <p key={text} className="text-bark-500 dark:text-cream-400 leading-relaxed mb-3">{text}</p>)}
        </section>
      ))}
      <p className="flex flex-wrap gap-4 text-sm">
        <Link href="/contact" prefetch={false} className="underline underline-offset-4 py-2">{copy.contact}</Link>
        <Link href="/privacy" prefetch={false} className="underline underline-offset-4 py-2">{copy.privacy}</Link>
      </p>
    </div>
  );
}
