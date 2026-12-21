/**
 * Words around a family's registration prep checklist, in English and
 * Spanish. The steps themselves stay exactly as staff entered them.
 */
export type PrepLang = 'en' | 'es';

export const PREP_COPY = {
  en: {
    heading: 'Get ready to register',
    opens: (when: string) => `Opens ${when}. Do these first.`,
    done: (count: number, total: number) => `${count} of ${total} done`,
    allDone: 'All done',
    next: 'Next:',
    by: 'By',
    provider: 'Provider site',
    forStep: (n: number) => ` for step ${n} (opens in a new tab)`,
    stepsFor: (camp: string) => `Steps for ${camp}`,
    forCamp: (camp: string) => ` for ${camp}`,
    doneMark: ' (done)',
    checked: 'Checked by CampFit',
    updated: 'steps updated',
    source: 'Source',
    newTab: ' (opens in a new tab)',
    about: 'About these steps',
    privacy: 'Your check marks stay on this device. CampFit never collects forms. Providers can change their steps, so confirm on their site before you register.',
    past: (n: number) => (n === 1 ? 'One earlier step has passed and is hidden.' : `${n} earlier steps have passed and are hidden.`),
    changed: 'These steps changed on',
    cleared: 'Your earlier check marks were cleared.',
    newer: 'These steps were updated in another tab.',
    reload: 'Reload',
    reloadAfter: 'to see them and your check marks.',
    preview: 'Staff preview',
    previewShort: 'Preview',
    previewTitle: 'Families do not see this yet',
  },
  es: {
    heading: 'Prepárate para inscribirte',
    opens: (when: string) => `Abre ${when}. Haz esto antes.`,
    done: (count: number, total: number) => `${count} de ${total} hechos`,
    allDone: 'Todo listo',
    next: 'Siguiente:',
    by: 'Antes del',
    provider: 'Sitio del proveedor',
    forStep: (n: number) => ` para el paso ${n} (se abre en una pestaña nueva)`,
    stepsFor: (camp: string) => `Pasos para ${camp}`,
    forCamp: (camp: string) => ` para ${camp}`,
    doneMark: ' (hecho)',
    checked: 'Revisado por CampFit',
    updated: 'pasos actualizados',
    source: 'Fuente',
    newTab: ' (se abre en una pestaña nueva)',
    about: 'Sobre estos pasos',
    privacy: 'Tus marcas se guardan solo en este dispositivo. CampFit nunca recoge formularios. El proveedor puede cambiar los pasos: confírmalos en su sitio antes de inscribirte.',
    past: (n: number) => (n === 1 ? 'Un paso anterior ya pasó y está oculto.' : `${n} pasos anteriores ya pasaron y están ocultos.`),
    changed: 'Estos pasos cambiaron el',
    cleared: 'Se borraron tus marcas anteriores.',
    newer: 'Estos pasos se actualizaron en otra pestaña.',
    reload: 'Recarga',
    reloadAfter: 'para verlos con tus marcas.',
    preview: 'Vista previa del equipo',
    previewShort: 'Vista previa',
    previewTitle: 'Las familias aún no lo ven',
  },
} as const;

/** The season chip ("Summer 2027", "2026–27 school year") in the viewer's language. */
export function prepSeasonLabel(label: string, lang: PrepLang): string {
  if (lang === 'en') return label;
  const summer = /^Summer (\d{4})$/.exec(label);
  if (summer) return `Verano ${summer[1]}`;
  const school = /^(\d{4}–\d{2}) school year$/.exec(label);
  return school ? `Año escolar ${school[1]}` : label;
}

/** A civil date (YYYY-MM-DD) as itself, or an instant in Denver, in the viewer's language. */
export function prepDay(value: string, lang: PrepLang, withYear = true): string {
  const civil = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = civil ? new Date(Date.UTC(+civil[1], +civil[2] - 1, +civil[3], 12)) : new Date(value);
  return new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', {
    timeZone: civil ? 'UTC' : 'America/Denver', month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}),
  }).format(date);
}
