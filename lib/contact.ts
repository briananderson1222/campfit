export const CONTACT_ADDRESS = 'hello@camp.fit';

/** Server-only configuration. The destination must never come from a submission. */
export function contactDestination() {
  const address = process.env.CAMPFIT_FORWARD_TO?.trim();
  if (address && /^[^\s,;<>@]+@[^\s,;<>@]+$/.test(address) && address.toLowerCase() !== CONTACT_ADDRESS) {
    return address;
  }
}

/** Configuration only. Resend can reject a sender even with every setting present. */
export function mailSetup() {
  const sender = !!process.env.RESEND_FROM_EMAIL?.trim();
  const destination = !!contactDestination();
  const sending = sender && !!process.env.RESEND_API_KEY?.trim();
  const forwarding = sender && destination && !!process.env.RESEND_INBOUND_API_KEY?.trim()
    && !!process.env.RESEND_INBOUND_WEBHOOK_SECRET?.trim();
  return {
    sending, destination, forwarding,
    showInbox: forwarding && process.env.CAMPFIT_PUBLIC_INBOX_VERIFIED === 'true',
  };
}
