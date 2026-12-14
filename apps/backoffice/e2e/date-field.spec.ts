import { expect, test } from '@playwright/test';

// <pv-date>: Vaadin's date picker in Petvold's look, first used for the start
// date in New policy (docs/teknik/designsystem.md#datum).
test('a date is typed or picked in the calendar, and an invalid one is marked without colour', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('combobox', { name: 'Token' }).click();
  await page.getByRole('option', { name: 'dev-seller', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'New policy' }).click();
  await expect(page).toHaveURL(/\/policies\/new$/);

  const field = page.locator('pv-date[label="Start date"]');
  const input = field.getByRole('combobox', { name: 'Start date' });
  const today = await input.inputValue();
  expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  // Typed in the compact form, shown as ISO.
  await input.fill('20990105');
  await input.press('Enter');
  await expect(input).toHaveValue('2099-01-05');
  await expect(field).toHaveJSProperty('value', '2099-01-05');

  // Picked in the calendar, which opens on the day.
  await field.locator('[part~="toggle-button"]').click();
  await expect(page.getByRole('dialog', { name: 'Choose a date' })).toBeVisible();
  await page.getByRole('gridcell', { name: '6 January 2099, Tuesday' }).click();
  await expect(field).toHaveJSProperty('value', '2099-01-06');
  await expect(input).toHaveValue('2099-01-06');

  // A day before today is refused with a message, not a colour.
  await input.fill('2000-01-01');
  await input.press('Enter');
  await expect(field.locator('vaadin-date-picker')).toHaveAttribute('invalid', '');
  await expect(field).toContainText('Give a date as YYYY-MM-DD within the allowed days');
});

test("a customer's date of birth is the same date field, with no day after today", async ({ page }) => {
  await page.goto('/');
  await page.getByRole('combobox', { name: 'Token' }).click();
  await page.getByRole('option', { name: 'dev-seller', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.evaluate(() => (history.pushState({}, '', '/parties/new'), dispatchEvent(new PopStateEvent('popstate'))));
  const field = page.locator('pv-party-register pv-date[label="Date of birth"]');
  const input = field.getByRole('combobox', { name: 'Date of birth' });
  await input.fill('19850314');
  await input.press('Enter');
  await expect(field).toHaveJSProperty('value', '1985-03-14');
  await input.fill('2999-01-01');
  await input.press('Enter');
  await expect(field.locator('vaadin-date-picker')).toHaveAttribute('invalid', '');
});
