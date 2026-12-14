import { expect, type Page } from '@playwright/test';

export async function expectMailPanel(page: Page) {
  const delivery = page.getByRole('region', { name: 'Email delivery' });
  await expect(delivery).toBeVisible();
  await expect(delivery.locator('p').first()).toHaveText(/Registration alerts in the past 7 days · \d+ accepted by Resend · \d+ failed · \d+ pending/);
  await expect(delivery.getByText(/Sender settings are present|Set the sender address/)).toBeVisible();
  await expect(delivery.getByText(/Public inbox hidden|The contact page displays the public inbox/)).toBeVisible();
  await expect(delivery.getByRole('link', { name: 'Sender domains' })).toHaveAttribute('href', 'https://resend.com/domains');
}
