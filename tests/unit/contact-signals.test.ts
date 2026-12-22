import { expect, it } from 'vitest';
import { contactSignals } from '@/lib/ingestion/contact-signals';

const at = (html: string, url = 'https://www.river.example.net/camps') => contactSignals(html, url);

it('puts the provider’s own camp or general inbox before a person or an outside address', () => {
  expect(at(`<p>jo.smith@river.example.net or river@gmail.com</p><a href="mailto:Info@River.example.net?subject=Hi">Write</a>
    <p>camps@river.example.net</p>`).emails).toEqual([
    'camps@river.example.net', 'info@river.example.net', 'jo.smith@river.example.net', 'river@gmail.com']);
  expect(at('<div>office@river.example.net</div><div>Call us</div>').emails).toEqual(['office@river.example.net']);
});

it('skips inboxes that cannot answer, placeholders, files, scripts and recipient lists', () => {
  expect(at(`<p>noreply@river.example.net privacy@river.example.net jobs@river.example.net donations@river.example.net
    adacoordinator@river.example.net webmarketing@river.example.net pr_office@river.example.net nhscommunications@river.example.net
    you@example.com logo@2x.png a@sentry.io</p><script>var x="hidden@river.example.net"</script>
    <a href="mailto:a@river.example.net,b@river.example.net">All</a><a href="mailto:?bcc=c@river.example.net">Share</a>`).emails).toEqual([]);
  // A site that hides its address from automated readers keeps it hidden.
  expect(at('<a class="__cf_email__" data-cfemail="543931143127606c">[email protected]</a>').emails).toEqual([]);
});

it('follows contact links only on the provider’s own site', () => {
  expect(at(`<a href="/contact-us#form">Contact</a><a href="https://facebook.com/contact">Contact</a><a href="http://river.example.net/contact">Contact</a>
    <a href="https://river.example.net/about">About</a><a href="tel:1">Contact</a>`).contactPages).toEqual(['https://www.river.example.net/contact-us']);
});
