/**
 * Invitation and referral reward words in English and Spanish, picked with
 * useLang(). The reward: 5 free saves, plus 5 for each friend who joins,
 * verifies their email and saves a camp, for both families, up to 25.
 */
import type { Lang } from '@/lib/i18n/translations';

const en = {
  invite: 'Invite',
  aFriend: ' a friend',
  title: 'Invite a friend',
  close: 'Close invitation',
  preparing: 'Preparing your link…',
  failed: 'Could not make a link. Refresh and try again.',
  retry: 'Try again',
  rewardRule: 'When a new parent joins through this link, verifies their email and saves a camp, you each get 5 more free saves.',
  rewardMaxed: 'You have the most free saves (25). Your friend still gets 5 extra saves when they join, verify and save a camp.',
  guest: 'Anyone can join for free.',
  signInFirst: 'Sign in first',
  guestTail: ' to earn extra saves.',
  include: 'Include up to 3 camps (optional)',
  visibility: 'Anyone with the link can see the camps you select. Your saved list and notes stay private.',
  share: 'Share invite',
  copy: 'Copy link',
  email: 'Email',
  link: 'Invitation link',
  copied: 'Invite link copied.',
  copyFallback: 'Select the link below to copy it.',
  shared: 'Invite shared.',
  shareFailed: 'Sharing is unavailable. Copy the link instead.',
  shareTitle: 'Join me on CampFit',
  askCamps: 'Want to look at these camps together?',
  askPlan: 'Want to plan summer camps together on CampFit?',
  askReward: ' Join for free, verify your email and save a camp so we both get 5 extra saves.',
  // Progress
  heading: 'Earn more free saves',
  headingMaxed: 'All referral saves earned',
  headingPremium: 'Invite a friend',
  progress: (limit: number, max: number) => `${limit} of ${max} free saves unlocked`,
  next: (next: number) => `Next friend who joins and saves a camp: ${next} free saves for you, 5 extra for them.`,
  maxed: 'You have the most free saves a referral can unlock. Friends you invite still get 5 extra.',
  premium: 'You have unlimited saves with Premium. Friends you invite get 5 extra free saves.',
  steps: 'How it works',
  step1: 'Share your link',
  step2: 'They verify their email',
  step3: 'They save a camp',
};

type Copy = typeof en;

const es: Copy = {
  invite: 'Invitar',
  aFriend: ' a alguien',
  title: 'Invita a alguien',
  close: 'Cerrar invitación',
  preparing: 'Preparando tu enlace…',
  failed: 'No se pudo crear el enlace. Actualiza e inténtalo de nuevo.',
  retry: 'Reintentar',
  rewardRule: 'Cuando una familia nueva se une con este enlace, verifica su correo y guarda un campamento, cada una recibe 5 guardados gratis más.',
  rewardMaxed: 'Ya tienes el máximo de guardados gratis (25). Tu invitado igual recibe 5 guardados extra al unirse, verificar y guardar un campamento.',
  guest: 'Cualquiera puede unirse gratis.',
  signInFirst: 'Inicia sesión',
  guestTail: ' para ganar guardados extra.',
  include: 'Incluye hasta 3 campamentos (opcional)',
  visibility: 'Quien tenga el enlace verá los campamentos que elijas. Tu lista y tus notas siguen siendo privadas.',
  share: 'Compartir invitación',
  copy: 'Copiar enlace',
  email: 'Correo',
  link: 'Enlace de invitación',
  copied: 'Enlace copiado.',
  copyFallback: 'Selecciona el enlace de abajo para copiarlo.',
  shared: 'Invitación compartida.',
  shareFailed: 'No se puede compartir. Copia el enlace.',
  shareTitle: 'Únete a CampFit conmigo',
  askCamps: '¿Vemos estos campamentos juntos?',
  askPlan: '¿Planeamos juntos los campamentos de verano en CampFit?',
  askReward: ' Únete gratis, verifica tu correo y guarda un campamento para que ambos recibamos 5 guardados extra.',
  heading: 'Gana más guardados gratis',
  headingMaxed: 'Ganaste todos los guardados por invitación',
  headingPremium: 'Invita a alguien',
  progress: (limit, max) => `${limit} de ${max} guardados gratis desbloqueados`,
  next: (next) => `Próxima persona que se una y guarde un campamento: ${next} guardados gratis para ti, 5 extra para ella.`,
  maxed: 'Tienes el máximo de guardados gratis por invitaciones. Tus invitados igual reciben 5 extra.',
  premium: 'Con Premium tienes guardados ilimitados. Tus invitados reciben 5 guardados gratis extra.',
  steps: 'Cómo funciona',
  step1: 'Comparte tu enlace',
  step2: 'Verifica su correo',
  step3: 'Guarda un campamento',
};

export function inviteCopy(lang: Lang): Copy {
  return lang === 'es' ? es : en;
}
