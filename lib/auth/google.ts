import { directory } from '@/lib/communities';

/** The one address people sign in at, whichever copy of the site answers. */
export const siteOrigin = () => process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '') || directory.origin;
/** Registered with Google. Change it there first. */
export const googleBack = () => `${siteOrigin()}/auth/google/back`;
export const GOOGLE_COOKIE = 'google-sign-in';
