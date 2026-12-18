// Who sees provider pictures on camp pages and in Explore. No server imports:
// client components read this too.
//
// NEXT_PUBLIC_LISTING_PICTURES=everyone shows them to every visitor. Anything
// else, or unset, keeps them to admins while copyright and remote-image
// questions are worked through. It is read at build time, so a change needs
// a redeploy.
export function listingPicturesForEveryone(raw = process.env.NEXT_PUBLIC_LISTING_PICTURES): boolean {
  return raw?.trim().toLowerCase() === 'everyone';
}
