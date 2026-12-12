import { test, expect } from './fixtures.js';

const ID = 'spreadsheet-abc';

/** A spreadsheet with a few quirks: a blank-headed column, an empty row, a formula, and a sheet title needing quotes. */
function addTestSpreadsheet(sheetsApi, { granted = true } = {}) {
  sheetsApi.addSpreadsheet({
    id: ID,
    title: 'Team Roster',
    granted,
    sheets: [
      {
        sheetId: 0,
        title: 'People',
        rows: [
          ['Name', '', 'Email', 'Score'],
          ['Alice', 'ignored', 'alice@example.com', { formula: '=LEN(A2)', value: '5' }],
          ['Bob', '', 'bob@example.com', '3'],
          [],
          ['Carol', '', 'carol@example.com', '7'],
        ],
      },
      { sheetId: 42, title: "Bob's Projects", rows: [['Project'], ['Apollo']] },
    ],
  });
}

/** Load the app at `hash` and sign in, ending on the list (or whatever page `hash` names). */
async function openApp(page, hash = `#/${ID}/0`) {
  await page.goto(hash);
  await page.getByRole('button', { name: 'Sign in with Google' }).click();
}

const listRows = (page) => page.locator('table.striped tbody tr');

/** A field's value on a record's read-only view page. */
const viewField = (page, name) =>
  page.locator('.record-fields > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`) }) }).locator('dd');

/** Record ID from the current URL, for a record page. */
const recordIdFromUrl = (page) => new URL(page.url()).hash.split('/')[3];

test.describe('startup', () => {
  test('explains when the deployment has no config.js', async ({ page }) => {
    await page.route('http://app.test/config.js', (route) => route.fulfill({ status: 404 }));
    await page.goto('/');
    await expect(page.getByText('Not configured')).toBeVisible();
  });

  test('opens a pasted Google Sheets URL from the landing page', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Google Sheets URL').fill(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=42`);
    await page.getByRole('button', { name: 'Open' }).click();
    await expect(page).toHaveURL(`/#/${ID}/42`);
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  });

  test('signs in, asks for access to the spreadsheet, then lists its records', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi, { granted: false });
    await openApp(page, `#/${ID}`);

    await page.getByRole('button', { name: 'Select spreadsheet' }).click();

    await expect(page.getByRole('heading', { name: 'People' })).toBeVisible();
    await expect(page).toHaveURL(`/#/${ID}/0`); // defaults to the first sheet
    await expect(page.locator('table.striped thead th')).toHaveText(['Name', 'Email', 'Score']); // blank header skipped
    await expect(listRows(page)).toHaveCount(3); // empty row skipped
    await expect(listRows(page).first().locator('td')).toHaveText(['Alice', 'alice@example.com', '5']);
  });

  test('stays on the access screen if the picker is cancelled', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi, { granted: false });
    sheetsApi.pickerAction = 'cancel';
    await openApp(page);
    await page.getByRole('button', { name: 'Select spreadsheet' }).click();
    await expect(page.getByRole('button', { name: 'Select spreadsheet' })).toBeVisible();
  });

  test('returns to the sign-in screen when the token stops working', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await listRows(page).filter({ hasText: 'Bob' }).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Email').fill('robert@example.com');

    sheetsApi.expireToken();
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  });

  test('stays signed in after reloading the page', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await expect(listRows(page)).toHaveCount(3);

    await page.reload();

    await expect(listRows(page)).toHaveCount(3);
  });

  test('forgets a stored token that stops working', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await expect(listRows(page)).toHaveCount(3);

    sheetsApi.expireToken();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  });
});

test.describe('landing page', () => {
  test('lists spreadsheets picked for the app, most recent first, when signed in', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    sheetsApi.addSpreadsheet({ id: 'other', title: 'Budget', granted: false, sheets: [{ sheetId: 0, title: 'Sheet1', rows: [['Item']] }] });
    sheetsApi.addSpreadsheet({ id: 'newer', title: 'Inventory', sheets: [{ sheetId: 7, title: 'Stock', rows: [['SKU'], ['A-1']] }] });
    await openApp(page);
    await expect(listRows(page)).toHaveCount(3);

    await page.goto('/');
    const recent = page.locator('main section', { hasText: 'Recent spreadsheets' }).getByRole('listitem');
    await expect(recent).toHaveText(['Inventory', 'Team Roster']); // 'Budget' wasn't picked

    await page.getByRole('link', { name: 'Inventory' }).click();
    await expect(page).toHaveURL('/#/newer/7');
    await expect(listRows(page)).toHaveText(['A-1']);
  });

  test('going back from the landing page shows the sheet again', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await expect(listRows(page)).toHaveCount(3);

    await page.getByRole('link', { name: 'gsheets-admin' }).click();
    await expect(page.getByLabel('Google Sheets URL')).toBeVisible();
    await page.goBack();

    await expect(listRows(page)).toHaveCount(3);
  });

  test("doesn't list spreadsheets when signed out", async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await page.goto('/');
    await expect(page.getByLabel('Google Sheets URL')).toBeVisible();
    await expect(page.getByText('Recent spreadsheets')).toBeHidden();
    expect(sheetsApi.requestsMatching('GET', /drive/)).toHaveLength(0);
  });
});

test.describe('record IDs', () => {
  test('assigns each record a permanent ID once, on first load', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await expect(listRows(page)).toHaveCount(3);

    const metadata = sheetsApi.rowMetadata(ID, 'People');
    expect(metadata.map((m) => m.length)).toEqual([0, 1, 1, 0, 1]); // not on the header or empty row
    expect(metadata[1][0]).toMatchObject({ metadataKey: 'r', visibility: 'PROJECT' });

    await page.reload();
    await expect(listRows(page)).toHaveCount(3);
    expect(sheetsApi.requestsMatching('POST', /:batchUpdate$/)).toHaveLength(1);
  });

  test("record permalinks keep working when rows move in the sheet", async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await listRows(page).filter({ hasText: 'Carol' }).click();
    await expect(page.getByText('Row 5')).toBeVisible();
    const permalink = page.url();

    sheetsApi.insertRow(ID, 'People', 1, ['Zed', '', 'zed@example.com', '1']);
    await page.reload();
    expect(page.url()).toBe(permalink);

    await expect(viewField(page, 'Email')).toHaveText('carol@example.com');
    await expect(page.getByText('Row 6')).toBeVisible();
  });

  test('shows "Record not found" for an unknown record ID', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page, `#/${ID}/0/999999`);
    await expect(page.getByText('Record not found')).toBeVisible();
    await page.getByRole('link', { name: 'Back to all records' }).click();
    await expect(listRows(page)).toHaveCount(3);
  });
});

test.describe('list', () => {
  test('search filters records and is kept in the URL', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);

    await page.getByRole('searchbox', { name: 'Search records' }).fill('BOB');
    await expect(listRows(page)).toHaveCount(1);
    await expect(listRows(page)).toContainText('bob@example.com');
    await expect(page).toHaveURL(`/#/${ID}/0?q=BOB`);

    await page.reload();
    await expect(page.getByRole('searchbox', { name: 'Search records' })).toHaveValue('BOB');
    await expect(listRows(page)).toHaveCount(1);
  });

  test('switches sheets with the sheet selector', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await page.getByRole('combobox', { name: 'Sheet' }).selectOption({ label: "Bob's Projects" });
    await expect(page).toHaveURL(`/#/${ID}/42`);
    await expect(page.getByRole('heading', { name: "Bob's Projects" })).toBeVisible();
    await expect(listRows(page)).toHaveText(['Apollo']);
  });
});

test.describe('records', () => {
  test('opens a read-only view of a record from the list', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await listRows(page).filter({ hasText: 'Alice' }).click();

    await expect(page).toHaveURL(new RegExp(`#/${ID}/0/\\d+$`));
    await expect(viewField(page, 'Name')).toHaveText('Alice');
    await expect(viewField(page, 'Email')).toHaveText('alice@example.com');
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
  });

  test('edits a record, writing only the changed cell', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await listRows(page).filter({ hasText: 'Alice' }).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await expect(page).toHaveURL(/\/edit$/);

    await expect(page.getByLabel('Score')).not.toBeEditable(); // formula
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
    await page.getByLabel('Email').fill('alice@new.example.com');
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(page.getByText('Saved.')).toBeVisible();
    await expect(page).not.toHaveURL(/\/edit$/);
    await expect(viewField(page, 'Email')).toHaveText('alice@new.example.com');

    expect(sheetsApi.values(ID, 'People')[1]).toEqual(['Alice', 'ignored', 'alice@new.example.com', '5']);
    const [update] = sheetsApi.requestsMatching('POST', /\/values:batchUpdate$/);
    expect(update.body.data).toEqual([{ range: "'People'!C2", values: [['alice@new.example.com']] }]);
  });

  test('Cancel discards unsaved edits', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await listRows(page).filter({ hasText: 'Bob' }).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Email').fill('changed@example.com');
    await page.getByRole('button', { name: 'Cancel' }).click();

    await expect(viewField(page, 'Email')).toHaveText('bob@example.com');
    await page.getByRole('button', { name: 'Edit' }).click();
    await expect(page.getByLabel('Email')).toHaveValue('bob@example.com');
    expect(sheetsApi.requestsMatching('POST', /\/values:batchUpdate$/)).toHaveLength(0);
  });

  test('creates a record', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await page.getByRole('button', { name: 'New record' }).click();
    await expect(page).toHaveURL(`/#/${ID}/0/new`);

    await page.getByLabel('Name').fill('Dave');
    await page.getByLabel('Email').fill('dave@example.com');
    await page.getByRole('button', { name: 'Create' }).click();

    await expect(page.getByText('Record created.')).toBeVisible();
    await expect(viewField(page, 'Name')).toHaveText('Dave');

    const rows = sheetsApi.values(ID, 'People');
    expect(rows[5]).toEqual(['Dave', '', 'dave@example.com', '']); // appended after Carol
    const [metadata] = sheetsApi.rowMetadata(ID, 'People')[5];
    expect(String(metadata.metadataId)).toBe(recordIdFromUrl(page));
  });

  test('deletes a record', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await listRows(page).filter({ hasText: 'Bob' }).click();
    await page.getByRole('button', { name: 'Edit' }).click();

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Delete' }).click();

    await expect(page.getByText('Record deleted.')).toBeVisible();
    await expect(page).toHaveURL(`/#/${ID}/0`);
    await expect(listRows(page)).toHaveCount(2);
    expect(sheetsApi.values(ID, 'People').map((r) => r[0] ?? '')).toEqual(['Name', 'Alice', '', 'Carol']);
  });
});
