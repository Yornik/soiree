// @ts-check
/*
 * Tasks: add, set a status, filter down to what is still open.
 *
 * The tasks tab and the overview are two views of one list, so the progress
 * gauge and the "up next" panel are checked alongside the table rather than
 * separately — the bug worth catching is them disagreeing.
 */
const { test, expect } = require('@playwright/test');
const { addTask, gotoTab, openPlanner } = require('./helpers');

const rows = (page) => page.locator('#tasksBody tr:not(:has(td.empty-cell))');

test.beforeEach(async ({ page }) => {
  await openPlanner(page);
  await gotoTab(page, 'tasks');
});

test('a new task starts not-started and empty', async ({ page }) => {
  await page.locator('#addTaskRow').click();

  await expect(rows(page)).toHaveCount(1);
  const row = rows(page).first();
  await expect(row.locator('td').nth(0).locator('input')).toHaveValue('');
  await expect(row.locator('select.status-select')).toHaveValue('not-started');
  await expect(page.locator('body')).not.toHaveClass(/is-empty/);
});

test('statuses drive the progress gauge', async ({ page }) => {
  await addTask(page, { name: 'Confirm final guest count', owner: 'Ada' });
  await addTask(page, { name: 'Send invitations', owner: 'Grace' });

  await expect(page.locator('#taskBarPct')).toHaveText('0%');

  await rows(page).nth(1).locator('select.status-select').selectOption('done');
  await expect(page.locator('#taskBarPct')).toHaveText('50%');
  await expect(page.locator('#statTasks')).toHaveText('1 of 2 done');
  await expect(page.locator('#taskBarFill')).toHaveAttribute('style', /width:\s*50%/);

  await rows(page).nth(0).locator('select.status-select').selectOption('in-progress');
  // In progress is not done: the gauge must not flatter the plan.
  await expect(page.locator('#taskBarPct')).toHaveText('50%');

  await rows(page).nth(0).locator('select.status-select').selectOption('done');
  await expect(page.locator('#taskBarPct')).toHaveText('100%');
  await expect(page.locator('#statTasks')).toHaveText('2 of 2 done');
});

test('the filter pills narrow the table to one status', async ({ page }) => {
  await addTask(page, { name: 'Confirm final guest count', owner: 'Ada', status: 'in-progress' });
  await addTask(page, { name: 'Send invitations', owner: 'Grace' });
  await addTask(page, { name: 'Book the photographer', owner: 'Linus', status: 'done' });

  await expect(rows(page)).toHaveCount(3);

  await page.locator('#taskFilters .pill[data-filter="done"]').click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().locator('td').nth(0).locator('input')).toHaveValue('Book the photographer');
  await expect(page.locator('#taskFilters .pill[data-filter="done"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#taskFilters .pill[data-filter="all"]')).toHaveAttribute('aria-pressed', 'false');

  await page.locator('#taskFilters .pill[data-filter="in-progress"]').click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().locator('td').nth(0).locator('input')).toHaveValue('Confirm final guest count');

  await page.locator('#taskFilters .pill[data-filter="all"]').click();
  await expect(rows(page)).toHaveCount(3);
});

test('a filter that matches nothing says so, and says it differently from an empty list', async ({ page }) => {
  await addTask(page, { name: 'Send invitations', owner: 'Grace', status: 'done' });

  await page.locator('#taskFilters .pill[data-filter="not-started"]').click();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator('#tasksBody .empty-cell')).toHaveText('No tasks with that status.');
});

test('changing a status while filtered removes the row from view', async ({ page }) => {
  await addTask(page, { name: 'Send invitations', owner: 'Grace' });
  await addTask(page, { name: 'Order the cake', owner: 'Ada' });

  await page.locator('#taskFilters .pill[data-filter="not-started"]').click();
  await expect(rows(page)).toHaveCount(2);

  await rows(page).first().locator('select.status-select').selectOption('done');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().locator('td').nth(0).locator('input')).toHaveValue('Order the cake');
});

test('adding a task while filtered shows it rather than filing it out of sight', async ({ page }) => {
  await addTask(page, { name: 'Send invitations', owner: 'Grace', status: 'done' });
  await page.locator('#taskFilters .pill[data-filter="done"]').click();
  await expect(rows(page)).toHaveCount(1);

  // A new task is not-started, so under the "Done" filter it would vanish the
  // moment it was created. The filter resets instead.
  await page.locator('#addTaskRow').click();
  await expect(page.locator('#taskFilters .pill[data-filter="all"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(rows(page)).toHaveCount(2);
});

test('"up next" lists the open tasks, soonest first', async ({ page }) => {
  await addTask(page, { name: 'Send invitations', owner: 'Grace', due: '2030-03-01' });
  await addTask(page, { name: 'Confirm final guest count', owner: 'Ada', due: '2030-01-15' });
  await addTask(page, { name: 'Book the photographer', owner: 'Linus', status: 'done' });
  await addTask(page, { name: 'Order the cake', owner: 'Ada' });

  await gotoTab(page, 'overview');
  await expect(page.locator('#upNextEmpty')).toBeHidden();

  const items = page.locator('#upNextList li');
  await expect(items).toHaveCount(3);
  // Dated tasks first in date order; the undated one brings up the rear rather
  // than jumping the queue. Nothing that is already done appears at all.
  await expect(items.nth(0)).toContainText('Confirm final guest count');
  await expect(items.nth(0).locator('.who')).toHaveText('Ada');
  await expect(items.nth(0).locator('.due')).toHaveText('2030-01-15');
  await expect(items.nth(1)).toContainText('Send invitations');
  await expect(items.nth(2)).toContainText('Order the cake');
  await expect(page.locator('#upNextList')).not.toContainText('Book the photographer');
});

test('removing the last task puts the start screen back', async ({ page }) => {
  await addTask(page, { name: 'Send invitations', owner: 'Grace' });
  await expect(page.locator('body')).not.toHaveClass(/is-empty/);

  await rows(page).first().getByRole('button', { name: 'Remove task' }).click();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator('body')).toHaveClass(/is-empty/);
});

// A column of tasks has to be scannable for what is moving and what is late
// without opening a single dropdown. The row carries its state, and the state
// follows an edit without the table being redrawn under the cursor.
test('a row shows its state, and the filters say how many of each there are', async ({ page }) => {
  // Noon on 3 June where the event is (12 June 2030 at +09:00).
  await page.clock.setFixedTime(new Date('2030-06-03T03:00:00Z'));
  await page.goto('/');
  await gotoTab(page, 'tasks');
  await addTask(page, { name: 'Sign the contract', due: '2030-05-01', status: 'done' });   // done, so not late
  await addTask(page, { name: 'Choose the menu', due: '2030-06-08', status: 'in-progress' });
  await addTask(page, { name: 'Pay the florist', due: '2030-06-02' });                      // yesterday there
  await addTask(page, { name: 'Think about speeches' });

  const rows = page.locator('#tasksBody tr');
  const state = () => rows.evaluateAll((trs) => trs.map((tr) => [tr.getAttribute('data-status'), tr.classList.contains('late')]));
  expect(await state()).toEqual([['done', false], ['in-progress', false], ['not-started', true], ['not-started', false]]);

  const counts = () => page.locator('#taskFilters .pill-count').allTextContents();
  expect(await counts()).toEqual(['4', '2', '1', '1']);

  // Done is struck through; late is in the alarm colour.
  expect(await rows.nth(0).locator('td').first().locator('input').evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('line-through');
  const colour = (el) => getComputedStyle(el).color;
  const late = await rows.nth(2).locator('input[type="date"]').evaluate(colour);
  const onTime = await rows.nth(1).locator('input[type="date"]').evaluate(colour);
  expect(late).not.toBe(onTime);

  // Finishing the late one: the same row, repainted, and the counts move.
  await rows.nth(2).locator('select.status-select').selectOption('done');
  expect(await state()).toEqual([['done', false], ['in-progress', false], ['done', false], ['not-started', false]]);
  expect(await counts()).toEqual(['4', '1', '1', '2']);

  // A new date makes a task late, or not, as it is typed.
  await rows.nth(3).locator('input[type="date"]').fill('2030-06-01');
  expect((await state())[3]).toEqual(['not-started', true]);
  await rows.nth(3).locator('input[type="date"]').fill('2030-06-03');       // today is not late
  expect((await state())[3]).toEqual(['not-started', false]);
});


/*
 * The deployment with no event date, which is a supported one: the countdown
 * is simply not drawn, and "late" falls back to the reader's own today.
 *
 * The Tasks tab did that. Up next computed the day where the event is inline
 * and, with no event to compute it from, marked nothing at all — so a task six
 * years overdue sat in the overview looking like any other while the table two
 * tabs away had it in the alarm colour.
 */
test('with no event date, an overdue task is late in the overview as well as the table', async ({ page }, testInfo) => {
  await page.goto(testInfo.config.metadata.altBaseURL + '/');
  await expect(page.locator('body')).toHaveClass(/is-empty/);
  await gotoTab(page, 'tasks');
  await addTask(page, { name: 'Call the hall', due: '2020-01-01' });

  await expect(page.locator('#tasksBody tr').first()).toHaveClass(/late/);
  // Colour and weight are not read out and do not survive forced colours, so
  // the date field's name says it too.
  await expect(page.locator('#tasksBody tr').first().locator('input[type="date"]'))
    .toHaveAttribute('aria-label', 'Due date, late');

  await gotoTab(page, 'overview');
  const due = page.locator('#upNextList .due').first();
  await expect(due).toHaveClass(/late/);
  await expect(due.locator('.sr-only')).toHaveText('late');
});

test('kanban board is available on an empty plan, creates and edits inline, moves cards, and remembers view mode', async ({ page }) => {
  await page.goto('/');
  await gotoTab(page, 'tasks');

  // Even with zero tasks, the List | Board switcher is visible.
  const boardBtn = page.locator('#v2TaskBar button', { hasText: 'Board' });
  await expect(boardBtn).toBeVisible();
  await boardBtn.click();

  // Three columns render immediately.
  const cols = page.locator('#v2TaskKanban .v2-kanban-col');
  await expect(cols).toHaveCount(3);

  // Create a task inline inside "Not started" without leaving Board view.
  await cols.nth(0).locator('.v2-kanban-add').click();
  const form = cols.nth(0).locator('.v2-kanban-form');
  await expect(form).toBeVisible();
  await form.locator('input[type="text"]').first().fill('Book venue walkthrough');
  await form.locator('input[type="date"]').fill('2026-10-15');
  await form.locator('.v2-kanban-act-primary').click();

  await expect(cols.nth(0).locator('.v2-kanban-card')).toHaveCount(1);
  await expect(cols.nth(0).locator('.v2-kanban-card-title')).toHaveText('Book venue walkthrough');

  // Edit inline without leaving Board view.
  await cols.nth(0).locator('.v2-kanban-edit').click();
  const editForm = cols.nth(0).locator('.v2-kanban-form');
  await editForm.locator('input[type="text"]').first().fill('Confirm venue walkthrough');
  await editForm.locator('.v2-kanban-act-primary').click();
  await expect(cols.nth(0).locator('.v2-kanban-card-title')).toHaveText('Confirm venue walkthrough');

  // Move card right into "In progress".
  await cols.nth(0).locator('.v2-kanban-act[aria-label="Move forward"]').click();
  await expect(cols.nth(0).locator('.v2-kanban-card')).toHaveCount(0);
  await expect(cols.nth(1).locator('.v2-kanban-card')).toHaveCount(1);

  // Board choice persists across reload.
  await page.reload();
  await gotoTab(page, 'tasks');
  await expect(page.locator('#v2TaskKanban')).toBeVisible();
  await expect(page.locator('#v2TaskKanban .v2-kanban-col').nth(1).locator('.v2-kanban-card-title')).toHaveText('Confirm venue walkthrough');
});

test('signed-in planner accounts populate the task owner picker in list and kanban board', async ({ page }) => {
  const userA = { id: '11111111-1111-4111-8111-111111111111', email: 'alex@example.test', role: 'admin', status: 'active' };
  const userB = { id: '22222222-2222-4222-8222-222222222222', email: 'sam@example.test', role: 'editor', status: 'active' };
  const createdPayloads = [];
  const patchedPayloads = [];
  const planTasks = [
    { id: '33333333-3333-4333-8333-333333333333', name: 'Order flowers', owner: userA.email, ownerUserId: userA.id, due: '', status: 'not-started', position: 0, revision: 1 },
  ];

  await page.route('**/config.json', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      eventName: 'Planner Test',
      currency: 'EUR',
      locale: 'en-GB',
      api: true,
      auth: true,
    }),
  }));
  await page.route('**/api/v1/auth/session', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      id: userA.id,
      email: userA.email,
      role: 'admin',
      status: 'active',
      revision: 1,
      hasPassword: true,
      passkeyCount: 0,
    }),
  }));
  await page.route('**/api/v1/people', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ people: [userA, userB] }),
  }));
  await page.route('**/api/v1/users', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ users: [] }),
  }));
  await page.route('**/api/v1/events', (route) => route.abort());
  await page.route('**/api/v1/plan', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      settings: { ceiling: '10000.00', inflationPct: 5, fxRate: 1, splitEvenly: false, sponsorsEnabled: false, revision: 1 },
      sponsors: [],
      budgetItems: [],
      tasks: planTasks,
      notes: [],
      programmeEntries: [],
    }),
  }));
  await page.route('**/api/v1/tasks/**', async (route) => {
    const body = route.request().postDataJSON();
    patchedPayloads.push(body);
    const updated = {
      id: '33333333-3333-4333-8333-333333333333',
      name: body.name || planTasks[0].name,
      owner: body.ownerUserId === userB.id ? userB.email : (body.ownerUserId === userA.id ? userA.email : (body.owner || '')),
      ownerUserId: body.ownerUserId !== undefined ? body.ownerUserId : planTasks[0].ownerUserId,
      due: body.due !== undefined ? body.due : planTasks[0].due,
      status: body.status || planTasks[0].status,
      position: 0,
      revision: planTasks[0].revision + 1,
    };
    planTasks[0] = updated;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(updated),
    });
  });
  await page.route('**/api/v1/tasks', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = route.request().postDataJSON();
    createdPayloads.push(body);
    const created = {
      id: '44444444-4444-4444-8444-444444444444',
      name: body.name || '',
      owner: body.ownerUserId === userB.id ? userB.email : '',
      ownerUserId: body.ownerUserId || null,
      due: body.due || '',
      status: body.status || 'not-started',
      position: 1,
      revision: 1,
    };
    planTasks.push(created);
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify(created),
    });
  });

  await page.goto('/');
  await gotoTab(page, 'tasks');

  // List view renders a real <select class="owner-select"> linked to planner accounts.
  const ownerSelect = page.locator('#tasksBody select.owner-select').first();
  await expect(ownerSelect).toBeVisible();
  await expect(ownerSelect).toHaveValue(userA.id);
  await ownerSelect.selectOption(userB.id);
  await expect.poll(() => patchedPayloads.length).toBeGreaterThan(0);
  expect(patchedPayloads[0].ownerUserId).toBe(userB.id);

  // Switch to Kanban board and create a new card assigned to Sam.
  await page.locator('#v2TaskBar button', { hasText: 'Board' }).click();
  const col0 = page.locator('#v2TaskKanban .v2-kanban-col').nth(0);
  await expect(col0.locator('.v2-kanban-pill-account')).toContainText(userB.email);
  await col0.locator('.v2-kanban-add').click();
  const form = col0.locator('.v2-kanban-form');
  await form.locator('input[type="text"]').fill('Confirm DJ');
  await form.locator('select').selectOption(userB.id);
  await form.locator('.v2-kanban-act-primary').click();
  await expect.poll(() => createdPayloads.length).toBeGreaterThan(0);
  expect(createdPayloads[0].ownerUserId).toBe(userB.id);
});
