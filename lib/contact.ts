export const CONTACT_ADDRESS = 'hello@camp.fit';

/** Server-only configuration. The destination must never come from a submission. */
export function contactDestination() {
  const address = process.env.CAMPFIT_FORWARD_TO?.trim();
  if (address && /^[^\s,;<>@]+@[^\s,;<>@]+$/.test(address) && address.toLowerCase() !== CONTACT_ADDRESS) {
    return address;
  }
}
