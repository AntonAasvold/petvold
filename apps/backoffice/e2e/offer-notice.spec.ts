import { expect, test } from '@playwright/test';

const API = 'http://127.0.0.1:8797';

// An offer's notice (ADR 0047, O3): the recipient is not a party, so the page reads the name and
// email address from the offer.
test("an offer's notice shows the person the offer was made to", async ({ page, request }) => {
  const res = await request.post(`${API}/v1/offers`, {
    headers: { authorization: 'Bearer dev-seller', 'idempotency-key': `e2e-offer-${Date.now()}` },
    data: {
      market: 'SE',
      productVersion: 'SE-HUND-PLUS@2026.1',
      startDate: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10),
      animal: { species: 'dog', birthDate: '2024-03-01' },
      recipient: { name: 'Eva Ek', email: 'eva@example.test' },
      requestedVia: 'phone',
    },
  });
  expect(res.status()).toBe(201);
  const offer = await res.json();
  let noticeId = '';
  await expect(async () => {
    const list = await (await request.get(`${API}/v1/notices?offerId=${offer.id}`, { headers: { authorization: 'Bearer dev-all' } })).json();
    noticeId = list.items[0]?.id ?? '';
    expect(noticeId).not.toBe('');
  }).toPass({ timeout: 15_000 });

  await page.goto('/');
  await page.getByRole('combobox', { name: 'Token' }).click();
  await page.getByRole('option', { name: 'dev-all', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('link', { name: 'New policy' })).toBeVisible();
  // Within the app, as a link does: a new page load would sign out.
  await page.evaluate((path) => (history.pushState(null, '', path), dispatchEvent(new Event('pv-navigate'))), `/notices/${noticeId}`);
  await expect(page.getByText('Eva Ek, eva@example.test')).toBeVisible();
  await expect(page.locator('.pv-badge--id', { hasText: offer.id })).toBeVisible();
});
