import { expect, test } from '@playwright/test';

// A seller issues a policy from the animal's page, then cancels it within the
// cooling-off period and reverses the cancellation (ADR 0029, 0031).
test('a policy is issued from the animal, cancelled and the cancellation reversed', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('combobox', { name: 'Token' }).click();
  await page.getByRole('option', { name: 'dev-seller', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  const search = page.getByRole('searchbox', { name: 'Search for a claim, policy, animal or customer' });
  await search.fill('ani_sixten');
  await search.press('Enter');
  await page.getByRole('button', { name: 'New policy' }).click();
  await expect(page).toHaveURL(/\/policies\/new\?animal=ani_sixten&holder=pty_owner004$/);

  // New policy, step by step: the animal and the customer are filled in, and the products on sale are priced.
  const flow = page.locator('pv-policy-issue');
  await expect(flow.getByRole('region', { name: 'About the animal' })).toContainText('Sixten');
  await flow.getByRole('radio', { name: /^Dog insurance, vet care and life/ }).check();
  // No tariff: the premium is given by hand, and the price step says so before going on.
  await flow.getByRole('button', { name: 'Continue' }).click();
  await expect(flow.getByRole('alert')).toContainText('Give the premium as an amount');
  await flow.getByRole('textbox', { name: 'Premium per term' }).fill('3 600');
  // The customer and the animal came with the page, so continue passes over their steps; they can still be opened.
  await flow.getByRole('button', { name: 'Continue' }).click();
  await expect(flow.getByRole('button', { name: /Information and acceptance$/ })).toHaveAttribute('aria-current', 'step');
  await flow.getByRole('button', { name: /Animal$/ }).click();
  await expect(flow.getByRole('radio', { name: /^Sixten/ })).toBeChecked();
  await flow.getByRole('button', { name: 'Continue' }).click();
  await flow.getByRole('textbox', { name: 'Reference (optional)' }).fill('Call 2026-11-19');
  for (const doc of await flow.locator('wa-checkbox').all()) await doc.click();
  await flow.getByRole('button', { name: 'Continue' }).click();
  await flow.getByRole('button', { name: 'Continue' }).click();
  await expect(flow.getByRole('region', { name: 'Read this to the customer' })).toContainText('Sixten');
  await flow.getByRole('button', { name: 'Issue the policy' }).click();
  await expect(flow.getByRole('heading', { name: 'The policy is issued.' })).toBeVisible();
  await flow.getByRole('link', { name: /^pol_/ }).click();

  await expect(page).toHaveURL(/\/policies\/pol_/);
  await expect(page.getByRole('heading', { level: 1, name: /^Policy for / })).toBeVisible();

  const actions = page.locator('pv-policy-actions');
  await actions.getByRole('button', { name: 'Cancel the policy' }).click();
  await actions.getByRole('combobox', { name: 'Reason' }).click();
  await page.getByRole('option', { name: 'Withdrawal within the cooling-off period' }).click();
  await actions.getByRole('region', { name: 'Cancel the policy' }).getByRole('button', { name: 'Cancel the policy' }).click();
  await expect(actions.getByRole('status')).toContainText('The policy is cancelled.');

  await actions.getByRole('button', { name: 'Reverse the cancellation' }).click();
  await actions.getByRole('region', { name: 'Reverse the cancellation' }).getByRole('button', { name: 'Reverse the cancellation' }).click();
  await expect(actions.getByRole('alert')).toContainText('Write a note.');
  await actions.getByRole('textbox', { name: 'Note, without personal data' }).fill('Withdrawn by mistake on the phone');
  await actions.getByRole('region', { name: 'Reverse the cancellation' }).getByRole('button', { name: 'Reverse the cancellation' }).click();
  await expect(actions.getByRole('status')).toContainText('The cancellation is reversed.');
  await expect(page.getByRole('region', { name: 'History' }).getByRole('listitem')).toHaveCount(3);
});

test("a policy is started from the customer's page, choosing among the customer's animals", async ({ page }) => {
  await page.goto('/');
  await page.getByRole('combobox', { name: 'Token' }).click();
  await page.getByRole('option', { name: 'dev-seller', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  const search = page.getByRole('searchbox', { name: 'Search for a claim, policy, animal or customer' });
  await search.fill('pty_owner004');
  await search.press('Enter');
  await page.getByRole('region', { name: 'Policies as policyholder' }).getByRole('button', { name: 'New policy' }).click();
  await expect(page).toHaveURL(/\/policies\/new\?holder=pty_owner004$/);

  // Price first, from what the customer says about the animal.
  const flow = page.locator('pv-policy-issue');
  await flow.getByRole('combobox', { name: 'Species' }).click();
  await page.getByRole('option', { name: 'Dog', exact: true }).click();
  await flow.getByLabel('Date of birth').fill('2023-04-10');
  await flow.getByRole('button', { name: 'Show the prices' }).click();
  await flow.getByRole('radio', { name: /^Dog insurance Basic/ }).check();
  await expect(flow.getByRole('status', { name: 'Price' })).toContainText('Premium per year');
  // The customer came with the page: continue goes straight to the animal.
  await flow.getByRole('button', { name: 'Continue' }).click();
  await expect(flow.getByRole('button', { name: /Animal$/ })).toHaveAttribute('aria-current', 'step');

  // Kajsa is the customer's one dog born that day, so she is chosen; Sixten can be chosen instead.
  // She is insured already, which the step says and which stops the flow.
  await expect(flow.getByRole('radio', { name: /^Sixten/ })).toBeVisible();
  await expect(flow.getByRole('radio', { name: /^Kajsa/ })).toBeChecked();
  await expect(flow.getByRole('status').filter({ hasText: 'The animal is insured already by' })).toContainText('pol_');
  await flow.getByRole('button', { name: 'Continue' }).click();
  await expect(flow.getByRole('alert')).toContainText('The animal is insured already on the start date');

  // The policies page has the same way in.
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Policies' }).click();
  await page.getByRole('button', { name: 'New policy' }).click();
  await expect(page).toHaveURL(/\/policies\/new$/);
});

test('a customer without an animal of the species gets the register form, without the facts the price step has', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('combobox', { name: 'Token' }).click();
  await page.getByRole('option', { name: 'dev-seller', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  const search = page.getByRole('searchbox', { name: 'Search for a claim, policy, animal or customer' });
  await search.fill('pty_owner004');
  await search.press('Enter');
  await page.getByRole('region', { name: 'Policies as policyholder' }).getByRole('button', { name: 'New policy' }).click();
  const flow = page.locator('pv-policy-issue');
  await flow.getByRole('combobox', { name: 'Species' }).click();
  await page.getByRole('option', { name: 'Cat', exact: true }).click();
  await flow.getByLabel('Date of birth').fill('2025-02-01');
  await flow.getByRole('button', { name: 'Show the prices' }).click();
  await flow.getByRole('radio').first().check();
  await flow.getByRole('button', { name: 'Continue' }).click();

  const form = flow.getByRole('region', { name: 'Register a new animal' });
  await expect(form).toContainText('Cat');
  await expect(form.getByRole('combobox', { name: 'Species' })).toHaveCount(0);
  await expect(form.getByLabel('Date of birth')).toHaveCount(0);
  await expect(form.getByRole('textbox', { name: 'Name' })).toBeVisible();
  await form.getByRole('link', { name: 'Change in the price step' }).click();
  await expect(flow.getByRole('button', { name: /Price$/ })).toHaveAttribute('aria-current', 'step');
});
