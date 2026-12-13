import { expect, test, type Page } from '@playwright/test';

const API = 'http://127.0.0.1:8797';

async function signIn(page: Page, token: string) {
  await page.goto('/');
  await page.getByRole('combobox', { name: 'Token' }).click();
  await page.getByRole('option', { name: token, exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
}

// Send as offer (ADR 0047, O6): the price from the first step goes to someone who is not a customer,
// and the offer's page leads back to New policy with the offer filled in.
test('a seller sends the price as an offer, and takes it out from the offer', async ({ page }) => {
  const email = `eva-${Date.now()}@example.test`;
  await signIn(page, 'dev-seller');
  await page.getByRole('link', { name: 'New policy' }).click();
  const flow = page.locator('pv-policy-issue');
  await flow.getByRole('combobox', { name: 'Species' }).click();
  await page.getByRole('option', { name: 'Dog', exact: true }).click();
  await flow.getByLabel('Date of birth').fill('2022-05-01');
  await flow.getByRole('textbox', { name: 'Postal code (optional)' }).fill('111 22');
  await flow.getByRole('button', { name: 'Show the prices' }).click();
  await flow.getByRole('radio', { name: /^Dog insurance Basic/ }).check();
  await expect(flow.getByRole('status', { name: 'Price' })).toContainText('Premium per year');

  await flow.getByRole('button', { name: 'Send as offer' }).click();
  await flow.getByRole('button', { name: 'Send the offer' }).click();
  await expect(flow.getByRole('alert')).toContainText('Give the name of the person the offer is for.');
  await flow.getByRole('textbox', { name: 'Name', exact: true }).fill('Eva Ek');
  await flow.getByRole('textbox', { name: 'Email address' }).fill(email);
  await flow.getByRole('textbox', { name: "The animal's name (optional)" }).fill('Rex');
  await flow.getByRole('button', { name: 'Send the offer' }).click();
  await expect(flow.getByRole('heading', { name: 'The offer is made.' })).toBeVisible();
  await flow.getByRole('link', { name: /^ofr_/ }).click();

  await expect(page).toHaveURL(/\/offers\/ofr_/);
  const detail = page.locator('pv-offer-detail');
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText('Offer for Rex');
  await expect(detail.getByText(`Eva Ek, ${email}`)).toBeVisible();
  await expect(detail.locator('.title .pv-badge', { hasText: 'Open' })).toBeVisible();

  // The Offers page finds it by the email address.
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Offers' }).click();
  const list = page.locator('pv-offers');
  await list.getByRole('textbox', { name: 'Email address or offer number' }).fill(email);
  await list.getByRole('button', { name: 'Search' }).click();
  await expect(list.getByRole('grid', { name: 'Offers' }).getByRole('row')).toHaveCount(2);
  await list.getByRole('grid', { name: 'Offers' }).getByRole('row').nth(1).click();

  // Take out: New policy with the offer filled in.
  await detail.getByRole('button', { name: 'Take out' }).click();
  await expect(page).toHaveURL(/\/policies\/new\?offer=ofr_/);
  await expect(flow.getByRole('radio', { name: /^Dog insurance Basic/ })).toBeChecked();
  await expect(flow.getByRole('status', { name: 'Price' }).locator('..')).toContainText('The offer ofr_');
  await expect(flow.getByRole('button', { name: 'Send as offer' })).toHaveCount(0);
});

// An erasure request from someone who is not a customer (ADR 0047 §6): found by email, erased at once.
test("a privacy officer finds a person's offer by email address and erases it", async ({ page, request }) => {
  const email = `bo-${Date.now()}@example.test`;
  const res = await request.post(`${API}/v1/offers`, {
    headers: { authorization: 'Bearer dev-seller', 'idempotency-key': `e2e-erase-${Date.now()}` },
    data: {
      market: 'SE',
      productVersion: 'SE-HUND-PLUS@2026.1',
      startDate: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10),
      animal: { species: 'dog', birthDate: '2024-03-01', name: 'Bamse' },
      recipient: { name: 'Bo Ek', email },
      requestedVia: 'email',
    },
  });
  expect(res.status()).toBe(201);
  const offer = await res.json();

  await signIn(page, 'dev-privacy');
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Offers' }).click();
  const list = page.locator('pv-offers');
  await list.getByRole('textbox', { name: 'Email address or offer number' }).fill(email);
  await list.getByRole('button', { name: 'Search' }).click();
  await list.getByRole('grid', { name: 'Offers' }).getByRole('row').nth(1).click();

  const detail = page.locator('pv-offer-detail');
  await expect(detail.locator('.pv-badge--id')).toHaveText(offer.id);
  const erase = detail.getByRole('region', { name: 'Erase personal data' });
  await expect(erase).toContainText('The offer is withdrawn first.');
  await erase.getByRole('textbox', { name: 'How the person asked, and when' }).fill('Asked by email today');
  await erase.getByRole('button', { name: 'Erase' }).click();
  await expect(detail.getByRole('status')).toContainText('The personal data is erased.');
  await expect(detail.getByRole('heading', { level: 1 })).toHaveText('Offer');
  await expect(detail.locator('.title .pv-badge', { hasText: 'Erased' })).toBeVisible();
  await expect(detail.getByText(email)).toHaveCount(0);
  await expect(detail.getByRole('region', { name: 'Erase personal data' })).toHaveCount(0);
});
