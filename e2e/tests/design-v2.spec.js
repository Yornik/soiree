// @ts-check
/*
 * Cross-module integration tests for Design v2 ("New") and the Classic switch.
 *
 * Verifies the seams where Overview, Budget, Tasks, and the base design switch
 * meet: default-on-load behavior, localStorage hygiene, Classic restoration,
 * sponsor jump-to-budget, quick-done from Overview, negative headroom alarm,
 * Tasks urgency/owner controls, and zero CSP violations across the whole flow.
 */
const { test, expect } = require('@playwright/test');
const {
  addBudgetLine,
  addSponsor,
  addTask,
  budgetRow,
  gotoTab,
  openPlanner,
  tagLine,
} = require('./helpers');

test('loads in New design by default, persists Classic opt-in, and restores cleanly', async ({ page }) => {
  await openPlanner(page);

  await expect(page.locator('html')).toHaveAttribute('data-design', 'modern');
  await expect(page.locator('#designSwitch [data-design-choice="modern"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#designSwitch [data-design-choice="classic"]')).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => localStorage.getItem('soiree.design'))).toBeNull();

  // Switch to Classic: persists in localStorage and survives reload.
  await page.locator('#designSwitch [data-design-choice="classic"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-design', 'classic');
  await expect(page.locator('#designSwitch [data-design-choice="classic"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('soiree.design'))).toBe('classic');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-design', 'classic');
  await expect(page.locator('#designSwitch [data-design-choice="classic"]')).toHaveAttribute('aria-pressed', 'true');

  // Switch back to New: clears localStorage key back to default.
  await page.locator('#designSwitch [data-design-choice="modern"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-design', 'modern');
  expect(await page.evaluate(() => localStorage.getItem('soiree.design'))).toBeNull();
});

test('cross-module v2 seams work together with zero CSP violations', async ({ page }) => {
  const cspViolations = [];
  await page.addInitScript(() => {
    window.__v2Csp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__v2Csp.push(`${e.effectiveDirective} | ${e.blockedURI}`);
    });
  });

  await openPlanner(page);

  // Seed Budget with two sponsors, mixed paid/partial/unpaid lines, and an over-ceiling buffer.
  await gotoTab(page, 'budget');
  await expect(page.locator('#v2ContextBar')).toBeVisible();
  await page.locator('#ceilingInput').fill('3000');
  await page.locator('#inflationInput').fill('10');

  await addSponsor(page, { code: 'NL1', name: 'Ada' });
  await addSponsor(page, { code: 'DK1', name: 'Grace' });

  await addBudgetLine(page, { item: 'Venue rental', unit: 2000, qty: 1, paid: 2000 });
  await addBudgetLine(page, { item: 'Catering deposit', unit: 1000, qty: 1, paid: 400 });
  await addBudgetLine(page, { item: 'Flowers', unit: 500, qty: 1, paid: 0 });
  await tagLine(budgetRow(page, 0), ['NL1']);
  await tagLine(budgetRow(page, 1), ['DK1']);
  await tagLine(budgetRow(page, 2), ['DK1']);

  // Negative headroom gets the alarm class, and the formatted preview + paid summary card appear.
  await expect(page.locator('#sumHeadroom')).toHaveClass(/over/);
  await expect(page.locator('#panel-budget .v2-field-preview').first()).toBeVisible();
  await expect(page.locator('#panel-budget .v2-summary-paid')).toBeVisible();

  // Budget payment status filter hides non-matching rows non-destructively.
  await page.locator('#panel-budget .v2-budget-bar button', { hasText: /Paid/ }).first().click();
  await expect(page.locator('#budgetBody tr:not(.v2-filtered-out)')).toHaveCount(1);
  await page.locator('#panel-budget .v2-budget-bar button', { hasText: /All/ }).first().click();
  await expect(page.locator('#budgetBody tr:not(.v2-filtered-out)')).toHaveCount(3);

  // Seed Tasks with overdue, upcoming, and done items (including mixed-case owner).
  await gotoTab(page, 'tasks');
  await expect(page.locator('#v2ContextBar')).toBeVisible();
  await addTask(page, { name: 'Book venue', owner: 'Ada', due: '2025-01-10', status: 'done' });
  await addTask(page, { name: 'Confirm menu', owner: 'ADA', due: '2025-02-01', status: 'not-started' });
  await addTask(page, { name: 'Print menus', owner: 'Grace', due: '2030-05-01', status: 'in-progress' });

  // Tasks toolbar appears with deduplicated owner filter & due hints.
  await expect(page.locator('#panel-tasks .v2-task-bar')).toBeVisible();
  await expect(page.locator('#panel-tasks .v2-due-hint').first()).toBeVisible();

  // Overview shows compact masthead (context bar hidden), sponsor mini-summary, and quick-done button.
  await gotoTab(page, 'overview');
  await expect(page.locator('#v2ContextBar')).toBeHidden();
  await expect(page.locator('#panel-overview .v2-sponsor-mini')).toBeVisible();

  // Quick-done on Overview marks the first open task ("Confirm menu") as done.
  await page.locator('#upNextList .v2-quick-done').first().click();
  await expect(page.locator('#statTasks')).toHaveText('2 of 3 done');

  // Clicking a sponsor row in Overview jumps to Budget and filters by that sponsor.
  await page.locator('#panel-overview .v2-sponsor-mini-row', { hasText: 'NL1' }).click();
  await expect(page.locator('#tab-budget')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#budgetSearch')).toHaveValue('NL1');

  // Switching to Classic hides v2-only chrome and clears v2 filters cleanly.
  await page.locator('#designSwitch [data-design-choice="classic"]').click();
  await expect(page.locator('#v2ContextBar')).toBeHidden();
  await expect(page.locator('#panel-budget .v2-budget-bar')).toBeHidden();

  await gotoTab(page, 'overview');
  await expect(page.locator('#panel-overview .v2-sponsor-mini')).toHaveCount(0);
  await expect(page.locator('#upNextList .v2-quick-done')).toHaveCount(0);

  const violations = await page.evaluate(() => window.__v2Csp || []);
  cspViolations.push(...violations);
  expect(cspViolations, 'zero CSP violations across v2 and classic flows').toEqual([]);
});
