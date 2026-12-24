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
/** The first field cell of each list row (after the row number column). */
const firstCells = (page) => listRows(page).locator('td:nth-of-type(2)');

/** A field's value on a record's read-only view page. */
const viewField = (page, name) =>
  page.locator('dl.fields > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`) }) }).locator('dd');

/** Record ID from the current URL, for a record page. */
const recordIdFromUrl = (page) => new URL(page.url()).hash.split('/')[3];

test.describe('startup', () => {
  test('explains when the deployment has no config.js', async ({ page }) => {
    await page.route('https://app.test/config.js', (route) => route.fulfill({ status: 404 }));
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
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Team Roster Spreadsheet'); // the Sheets page
    await listRows(page).filter({ hasText: 'People' }).click();

    await expect(page).toHaveURL(`/#/${ID}/0`);
    await expect(page.locator('table.striped thead th')).toHaveText(['', 'Name', 'Email', 'Score']); // row number; blank header skipped
    await expect(listRows(page)).toHaveCount(3); // empty row skipped
    await expect(listRows(page).first().locator('td:not(.meta)')).toHaveText(['Alice', 'alice@example.com', '5']);
    await expect(listRows(page).first().locator('td.meta')).toHaveText(['2']);
    // Every cell links to the record, so the whole row can be opened in a new tab or have its link copied.
    const aliceLinks = listRows(page).first().getByRole('link');
    await expect(aliceLinks).toHaveCount(4);
    for (const link of await aliceLinks.all()) await expect(link).toHaveAttribute('href', /^#\/.+\/0\/.+/);
    await expect(page.getByText('3 records')).toBeVisible();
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
    await openApp(page, `#/${ID}/0/new`);
    await page.getByLabel('Name', { exact: true }).fill('Dave');

    sheetsApi.expireToken();
    await page.getByRole('button', { name: 'Create', exact: true }).click();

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
    await expect(page).toHaveURL('/#/newer');
    await expect(listRows(page)).toHaveText([/Stock/]);
  });

  test('going back from the landing page shows the sheet again', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await expect(listRows(page)).toHaveCount(3);

    await page.getByRole('link', { name: 'gsheets-admin', exact: true }).click();
    await expect(page.getByLabel('Google Sheets URL')).toBeVisible();
    await page.goBack();

    await expect(listRows(page)).toHaveCount(3);
  });

  test('chooses a spreadsheet in the Picker, signing in first', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi, { granted: false });
    sheetsApi.pickerChoice = ID;
    await page.goto('/');

    await page.getByRole('button', { name: 'Choose from Google Drive' }).click();

    await expect(page).toHaveURL(`/#/${ID}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Team Roster Spreadsheet');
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
    expect(metadata.map((m) => m.length)).toEqual([1, 1, 1, 0, 1]); // the header gets its own tag; the empty row gets none
    expect(metadata[1][0]).toMatchObject({ metadataKey: 'r', visibility: 'PROJECT' });

    await page.reload();
    await expect(listRows(page)).toHaveCount(3);
    expect(sheetsApi.requestsMatching('POST', /:batchUpdate$/)).toHaveLength(1);
  });

  test('detects a header row that is not row 1, skipping title and blank rows above it', async ({ page, sheetsApi }) => {
    sheetsApi.addSpreadsheet({
      id: ID,
      title: 'Report',
      sheets: [
        {
          sheetId: 0,
          title: 'People',
          rows: [['Q3 Roster'], [], ['Name', 'Email'], ['Alice', 'alice@example.com'], ['Bob', 'bob@example.com']],
        },
      ],
    });
    await openApp(page);
    await expect(listRows(page)).toHaveCount(2);
    await expect(firstCells(page)).toHaveText(['Alice', 'Bob']);
    await expect(page.getByRole('columnheader', { name: 'Email' })).toBeVisible();
    expect(sheetsApi.rowMetadata(ID, 'People').map((m) => m.length)).toEqual([0, 0, 1, 1, 1]);
    expect(sheetsApi.rowMetadata(ID, 'People')[2][0]).toMatchObject({ metadataKey: 'h', visibility: 'PROJECT' });
  });

  test('lets you choose a different header row in the sheet settings, remembered in the sheet', async ({ page, sheetsApi }) => {
    sheetsApi.addSpreadsheet({
      id: ID,
      title: 'Report',
      sheets: [{ sheetId: 0, title: 'People', rows: [['Name', 'Email'], ['Group A'], ['Id', 'Phone'], ['Alice', '555-1234']] }],
    });
    await openApp(page);
    await expect(listRows(page)).toHaveCount(3);

    await page.getByRole('button', { name: 'Sheet settings' }).click();
    await page.getByLabel('Header row').fill('3');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Row 3 is now the header row.')).toBeVisible();
    await expect(listRows(page)).toHaveCount(1);
    await expect(page.getByRole('columnheader', { name: 'Phone' })).toBeVisible();

    const tags = sheetsApi.rowMetadata(ID, 'People').map((m) => m.filter((x) => x.metadataKey === 'h').length);
    expect(tags).toEqual([0, 0, 1, 0]); // moved, not duplicated

    await page.reload();
    await expect(page.getByRole('columnheader', { name: 'Phone' })).toBeVisible();

    await page.getByRole('button', { name: 'Sheet settings' }).click();
    await page.getByRole('button', { name: 'Re-detect' }).click(); // ignores the saved choice
    await expect(page.getByLabel('Header row')).toHaveValue('1');
    await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test("record permalinks keep working when rows move in the sheet", async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await listRows(page).filter({ hasText: 'Carol' }).click();
    await expect(page.getByRole('link', { name: 'Row 5' })).toBeVisible();
    const permalink = page.url();

    sheetsApi.insertRow(ID, 'People', 1, ['Zed', '', 'zed@example.com', '1']);
    await page.reload();
    expect(page.url()).toBe(permalink);

    await expect(viewField(page, 'Email')).toHaveText('carol@example.com');
    await expect(page.getByRole('link', { name: 'Row 6' })).toBeVisible();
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
    await expect(page.getByText('1 of 3 records')).toBeVisible();
    await expect(page).toHaveURL(`/#/${ID}/0?q=BOB`);

    await page.reload();
    await expect(page.getByRole('searchbox', { name: 'Search records' })).toHaveValue('BOB');
    await expect(listRows(page)).toHaveCount(1);
  });

  test('title shows the sheet name, with permanent and Google Sheets links', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page, `#/${ID}/42`);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText("Bob's Projects Sheet");
    await expect(page.getByRole('heading', { level: 1 }).getByRole('link', { name: 'Permanent link to this page' })).toHaveAttribute('href', `#/${ID}/42`);
    await expect(page.getByRole('link', { name: 'Sheet 2' })).toHaveAttribute('href', `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=42`);
    await expect(page.getByRole('link', { name: 'Sheet 2' })).toHaveAttribute('target', '_blank');
  });

  test('the tab title names the open spreadsheet, or just the app when none is open', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await expect(page).toHaveTitle('Team Roster - gsheets-admin');

    await page.getByRole('link', { name: 'gsheets-admin', exact: true }).first().click();
    await expect(page).toHaveTitle('gsheets-admin');
  });

  test('the title says what kind of page it is', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page, `#/${ID}`);
    await expect(page.locator('.page-type')).toHaveText('Spreadsheet');
    await page.getByRole('link', { name: 'People' }).first().click();
    await expect(page.locator('.page-type')).toHaveText('Sheet');
    await listRows(page).filter({ hasText: 'Alice' }).click();
    await expect(page.locator('.page-type')).toHaveText('Record');
  });

  test('the spreadsheet breadcrumb leads to the Sheets page, listing its sheets in tab order', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);

    await page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('link', { name: 'Team Roster' }).click();

    await expect(page).toHaveURL(`/#/${ID}`);
    await expect(page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('listitem')).toHaveText(['Team Roster']);
    await expect(page.getByText('2 sheets')).toBeVisible();
    await expect(page.locator('table.striped thead th')).toHaveText(['', 'Name']); // sheet number, name
    await expect(listRows(page)).toHaveText([/^\s*1\s+People\s*$/, /^\s*2\s+Bob's Projects\s*$/]);
    await expect(page.getByRole('combobox', { name: 'Sheet' })).toBeHidden(); // no current sheet to switch from

    // Title: the name, a permanent link here, and a Google Sheets link opening in a new tab.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Team Roster Spreadsheet');
    await expect(page.getByRole('heading', { level: 1 }).getByRole('link', { name: 'Permanent link to this page' })).toHaveAttribute('href', `#/${ID}`);
    const sheetsLink = page.getByRole('link', { name: 'Google Sheets' });
    await expect(sheetsLink).toHaveAttribute('href', `https://docs.google.com/spreadsheets/d/${ID}/edit`);
    await expect(sheetsLink).toHaveAttribute('target', '_blank');

    const projectsRow = listRows(page).filter({ hasText: "Bob's Projects" });
    await expect(projectsRow.getByRole('link')).toHaveCount(2); // every cell links to the sheet
    for (const link of await projectsRow.getByRole('link').all()) await expect(link).toHaveAttribute('href', `#/${ID}/42`);
    await expect(projectsRow.getByRole('cell').first()).toHaveText('2'); // Google Sheets links are in page titles
    await expect(projectsRow.getByRole('button')).toHaveCount(0);
    await projectsRow.getByRole('cell', { name: "Bob's Projects" }).click();
    await expect(page).toHaveURL(`/#/${ID}/42`);
    await expect(firstCells(page)).toHaveText(['Apollo']);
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

    const recordId = recordIdFromUrl(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`#${recordId} Record`); // no title field yet
    const breadcrumbs = page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('listitem');
    await expect(breadcrumbs).toHaveText(['Team Roster', 'People', `#${recordId}`]);
    await expect(page.getByRole('link', { name: 'View' })).toHaveAttribute('aria-current', 'page');
  });

  test("record page title has a permanent link and a Google Sheets link to its row", async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await listRows(page).filter({ hasText: 'Bob' }).click();
    const recordId = recordIdFromUrl(page);

    await expect(page.getByRole('heading', { level: 1 }).getByRole('link', { name: 'Permanent link to this page' })).toHaveAttribute('href', `#/${ID}/0/${recordId}`);
    await expect(page.getByRole('link', { name: 'Row 3' })).toHaveAttribute('target', '_blank');
  });

  test("a record's row link opens its Google Sheets page in a new tab", async ({ page, context, sheetsApi }) => {
    await context.route('https://docs.google.com/**', (route) => route.fulfill({ body: 'Google Sheets' }));
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await expect(listRows(page).filter({ hasText: 'Bob' }).getByRole('link', { name: /Google Sheets|Row/ })).toHaveCount(0); // not from the list
    await listRows(page).filter({ hasText: 'Bob' }).click();
    const recordUrl = page.url();
    const sheetsLink = `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0&range=3:3`;

    const popup = page.waitForEvent('popup');
    await page.getByRole('link', { name: 'Row 3' }).click();
    expect((await popup).url()).toBe(sheetsLink);
    expect(page.url()).toBe(recordUrl); // stayed on the record
  });

  test('titles records by a chosen field, saved in the sheet', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);

    await page.getByRole('button', { name: 'Sheet settings' }).click();
    await page.getByRole('combobox', { name: 'Record name' }).selectOption({ label: '[Name]' });
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Records are now named by Name.')).toBeVisible();

    const [[nameColumnId], ...otherColumns] = sheetsApi.columnMetadata(ID, 'People');
    expect(nameColumnId).toMatchObject({ metadataKey: 'c', visibility: 'PROJECT' });
    expect(otherColumns.flat()).toEqual([]); // only the chosen field gets an ID
    const settings = () => sheetsApi.sheetMetadata(ID, 'People');
    expect(settings()).toEqual([
      expect.objectContaining({ metadataKey: 'settings', visibility: 'PROJECT', metadataValue: JSON.stringify({ titleField: String(nameColumnId.metadataId) }) }),
    ]);

    await page.reload(); // the choice is read back from the sheet
    await listRows(page).filter({ hasText: 'Bob' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bob Record');

    await page.getByRole('link', { name: 'People' }).click();
    await page.getByRole('button', { name: 'Sheet settings' }).click();
    await page.getByRole('combobox', { name: 'Record name' }).selectOption({ label: 'Record ID' });
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Records are now named by their ID.')).toBeVisible();
    expect(settings()).toEqual([expect.objectContaining({ metadataValue: JSON.stringify({ titleField: null }) })]); // updated in place
  });

  test('closes the column menu by clicking its button again, and the sheet settings with its x', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);

    const menuButton = page.getByRole('button', { name: 'Column settings: Email' });
    const hideItem = page.getByRole('button', { name: 'Hide column in list view' });
    await menuButton.click();
    await expect(hideItem).toBeVisible();
    await menuButton.click();
    await expect(hideItem).toBeHidden();

    await page.getByRole('button', { name: 'Sheet settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Sheet settings' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
  });

  test('hides columns via the column menu or sheet settings, remembered in the sheet', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);

    await page.getByRole('button', { name: 'Column settings: Email' }).click();
    await page.getByRole('button', { name: 'Hide column in list view' }).click();
    await expect(page.getByText('Column Email is now hidden from the list.')).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Email' })).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Score' })).toBeVisible();
    await expect(listRows(page).first()).not.toContainText('alice@example.com');

    const [, , [emailColumnId]] = sheetsApi.columnMetadata(ID, 'People');
    expect(sheetsApi.sheetMetadata(ID, 'People')).toEqual([
      expect.objectContaining({ metadataValue: JSON.stringify({ titleField: null, hiddenFields: [String(emailColumnId.metadataId)] }) }),
    ]);

    await page.reload(); // read back from the sheet
    await expect(page.getByRole('columnheader', { name: 'Email' })).toHaveCount(0);
    await listRows(page).first().click();
    await expect(viewField(page, 'Email')).toHaveText('alice@example.com'); // still on the record page

    await page.getByRole('link', { name: 'People' }).click();
    await page.getByRole('button', { name: 'Sheet settings' }).click();
    const hiddenTable = page.getByRole('table', { name: 'Hidden columns' });
    await expect(hiddenTable.getByRole('cell')).toHaveCount(1); // only the hidden ones
    await expect(hiddenTable.getByRole('cell')).toContainText('Email');
    await hiddenTable.getByRole('button', { name: 'Column settings: Email' }).click();
    await page.getByRole('button', { name: 'Show column in list view' }).click();
    await expect(hiddenTable.getByTitle('Will be shown on save')).toHaveText('Email'); // marked, not removed yet
    await hiddenTable.getByRole('button', { name: 'Column settings: Email' }).click(); // undo
    await page.getByRole('button', { name: 'Hide column in list view' }).click();
    await expect(hiddenTable.getByTitle('Will be shown on save')).toHaveCount(0);
    await hiddenTable.getByRole('button', { name: 'Column settings: Email' }).click();
    await page.getByRole('button', { name: 'Show column in list view' }).click();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('columnheader', { name: 'Email' })).toBeVisible();
    expect(sheetsApi.sheetMetadata(ID, 'People')).toEqual([
      expect.objectContaining({ metadataValue: JSON.stringify({ titleField: null }) }),
    ]);
  });

  test('the Edit tab is disabled for now', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await listRows(page).filter({ hasText: 'Alice' }).click();
    const edit = page.getByRole('link', { name: 'Edit', exact: true });
    await expect(edit).toHaveAttribute('aria-disabled', 'true');
    await expect(edit).toHaveAttribute('title', 'Not implemented yet!');
    await expect(edit).not.toHaveAttribute('href');
  });

  test('creates a record', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await page.getByRole('button', { name: 'New record' }).click();
    await expect(page).toHaveURL(`/#/${ID}/0/new`);

    await page.getByLabel('Name', { exact: true }).fill('Dave');
    await page.getByLabel('Email').fill('dave@example.com');
    await page.getByRole('button', { name: 'Create', exact: true }).click();

    await expect(page.getByText('Record created.')).toBeVisible();
    await expect(viewField(page, 'Name')).toHaveText('Dave');

    const rows = sheetsApi.values(ID, 'People');
    expect(rows[5]).toEqual(['Dave', '', 'dave@example.com', '']); // appended after Carol
    const [metadata] = sheetsApi.rowMetadata(ID, 'People')[5];
    expect(String(metadata.metadataId)).toBe(recordIdFromUrl(page));
  });

  test('"Create and add another" saves and starts a blank form', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page, `#/${ID}/0/new`);

    await page.getByLabel('Name', { exact: true }).fill('Dave');
    await page.getByRole('button', { name: 'Create and add another' }).click();

    await expect(page.getByText('Record created.')).toBeVisible();
    await expect(page).toHaveURL(`/#/${ID}/0/new`);
    await expect(page.getByLabel('Name')).toHaveValue('');
    await expect(page.getByLabel('Name')).toBeFocused();
    expect(sheetsApi.values(ID, 'People')[5]).toEqual(['Dave', '', '', '']);
  });
});

test.describe('links', () => {
  /** A sheet with links of every kind: whole-cell (as a text run, or the cell's own format), partial, =HYPERLINK(), and unsafe. */
  function addLinkSpreadsheet(sheetsApi) {
    sheetsApi.addSpreadsheet({
      id: ID,
      title: 'Links',
      sheets: [
        {
          sheetId: 0,
          title: 'Sites',
          rows: [
            ['Name', 'Website', 'Notes', 'Docs', 'Home'],
            [
              'Alice',
              { value: "Alice's site", link: 'https://alice.example.com/' },
              {
                value: 'See the docs here',
                runs: [{ format: {} }, { startIndex: 8, format: { link: { uri: 'https://docs.example.com/' } } }, { startIndex: 12, format: {} }],
              },
              { formula: '=HYPERLINK("https://docs.example.com/","Docs")', value: 'Docs', hyperlink: 'https://docs.example.com/' },
              { value: 'Home', cellLink: 'https://home.example.com/' },
            ],
            ['Bob', { value: 'Other sheet', link: '#gid=42' }, { value: 'Sneaky', link: 'javascript:alert(1)' }, '', ''],
          ],
        },
      ],
    });
  }

  async function openRecord(page, name) {
    await openApp(page);
    await firstCells(page).filter({ hasText: name }).click(); // not the middle of the row, which may be a link
  }

  test("the list links a cell's linked text there, and the rest of the cell to the record", async ({ page, context, sheetsApi }) => {
    await context.route('https://*.example.com/**', (route) => route.fulfill({ body: 'External' }));
    addLinkSpreadsheet(sheetsApi);
    await openApp(page);
    const alice = listRows(page).filter({ hasText: 'Alice' });
    const notes = alice.locator('td:nth-of-type(4)');
    await expect(notes).toHaveText('See the docs here');
    await expect(notes.getByRole('link', { name: 'docs', exact: true })).toHaveAttribute('href', 'https://docs.example.com/');
    await expect(alice.locator('td:nth-of-type(3)').getByRole('link', { name: "Alice's site" }).last()).toHaveAttribute('target', '_blank');
    await expect(listRows(page).filter({ hasText: 'Bob' }).getByRole('link', { name: 'Sneaky' })).toHaveAttribute('href', /^#\//); // only to the record

    const listUrl = page.url();
    const popup = page.waitForEvent('popup');
    await notes.getByRole('link', { name: 'docs', exact: true }).click();
    expect((await popup).url()).toBe('https://docs.example.com/');
    expect(page.url()).toBe(listUrl);

    // Clicks on unlinked text pass through it to the record link (so click where it is, not on it).
    const text = await notes.getByText('See the', { exact: true }).boundingBox();
    await page.mouse.click(text.x + text.width / 2, text.y + text.height / 2);
    await expect(page).toHaveURL(new RegExp(`#/${ID}/0/\\d+$`));
    await expect(viewField(page, 'Name')).toHaveText('Alice');

    await page.goBack();
    const box = await notes.boundingBox();
    await notes.click({ position: { x: box.width - 4, y: box.height - 4 } }); // past the text
    await expect(viewField(page, 'Name')).toHaveText('Alice');
  });

  test('a record page shows linked text as links, opening in a new tab', async ({ page, sheetsApi }) => {
    addLinkSpreadsheet(sheetsApi);
    await openRecord(page, 'Alice');

    const website = viewField(page, 'Website').getByRole('link');
    await expect(website).toHaveText("Alice's site");
    await expect(website).toHaveAttribute('href', 'https://alice.example.com/');
    await expect(website).toHaveAttribute('target', '_blank');
    // Only the linked part of partly linked text.
    await expect(viewField(page, 'Notes')).toHaveText('See the docs here');
    await expect(viewField(page, 'Notes').getByRole('link')).toHaveText('docs');
    await expect(viewField(page, 'Notes').getByRole('link')).toHaveAttribute('href', 'https://docs.example.com/');
    await expect(viewField(page, 'Docs').getByRole('link')).toHaveAttribute('href', 'https://docs.example.com/');
    await expect(viewField(page, 'Home').getByRole('link')).toHaveAttribute('href', 'https://home.example.com/');
  });

  test('links within the spreadsheet go to it in Google Sheets; unsafe links are plain text', async ({ page, sheetsApi }) => {
    addLinkSpreadsheet(sheetsApi);
    await openRecord(page, 'Bob');

    await expect(viewField(page, 'Website').getByRole('link')).toHaveAttribute('href', `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=42`);
    await expect(viewField(page, 'Notes')).toHaveText('Sneaky');
    await expect(viewField(page, 'Notes').getByRole('link')).toHaveCount(0);
    await expect(viewField(page, 'Docs')).toHaveText(''); // shown as a dash
  });

  test('smart chips link to what they stand for', async ({ page, sheetsApi }) => {
    const doc = 'https://docs.google.com/document/d/doc123/edit';
    const folder = 'https://drive.google.com/drive/folders/folder456';
    sheetsApi.addSpreadsheet({
      id: ID,
      title: 'Chips',
      sheets: [
        {
          sheetId: 0,
          title: 'Projects',
          rows: [
            ['Name', 'Spec', 'Notes'],
            [
              'Apollo',
              { value: 'Apollo spec', chipRuns: [{ chip: { richLinkProperties: { uri: doc, mimeType: 'application/vnd.google-apps.document' } } }] },
              {
                value: 'Jane Doe owns Apollo files.',
                // Runs index the displayed text, each chip lasting until the next run (which may have an empty chip).
                chipRuns: [
                  { chip: { personProperties: { email: 'jane@example.com' } } },
                  { startIndex: 8, chip: {} },
                  { startIndex: 14, chip: { richLinkProperties: { uri: folder, mimeType: 'application/vnd.google-apps.folder' } } },
                  { startIndex: 26, chip: {} },
                ],
              },
            ],
          ],
        },
      ],
    });
    await openApp(page);

    const row = listRows(page).first();
    await expect(row.locator('td:nth-of-type(3)').getByRole('link', { name: 'Apollo spec' }).last()).toHaveAttribute('href', doc);
    await expect(row.locator('td:nth-of-type(4)')).toHaveText('Jane Doe owns Apollo files.');

    await firstCells(page).click();
    await expect(viewField(page, 'Spec').getByRole('link')).toHaveAttribute('href', doc);
    const notes = viewField(page, 'Notes').getByRole('link');
    await expect(notes).toHaveText(['Jane Doe', 'Apollo files']);
    await expect(notes.first()).toHaveAttribute('href', 'mailto:jane@example.com');
    await expect(notes.last()).toHaveAttribute('href', folder);
  });
});

test.describe('new data from elsewhere', () => {
  const POLL_MS = 10_000;
  const banner = (page) => page.getByText('Spreadsheet has been updated.');

  test('offers a refresh when the spreadsheet changed, and loads the new data on request', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await page.clock.install();
    await openApp(page);
    await expect(listRows(page)).toHaveCount(3);

    await page.clock.runFor(POLL_MS);
    await expect(banner(page)).toBeHidden();

    sheetsApi.insertRow(ID, 'People', 1, ['Zed', '', 'zed@example.com', '1']);
    await expect(listRows(page)).toHaveCount(3); // not applied on its own
    await page.clock.runFor(POLL_MS);
    await expect(banner(page)).toBeVisible();
    await expect(listRows(page)).toHaveCount(3);

    await page.getByRole('button', { name: 'Refresh', exact: true }).click();

    await expect(listRows(page)).toHaveCount(4);
    await expect(banner(page)).toBeHidden();
  });

  test("doesn't flag the app's own writes", async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await page.clock.install();
    await openApp(page, `#/${ID}/0/new`);
    await page.getByLabel('Name', { exact: true }).fill('Dave');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByText('Record created.')).toBeVisible();

    await page.clock.runFor(POLL_MS * 2);

    await expect(banner(page)).toBeHidden();
  });

  test('just dismisses the prompt when a refresh finds nothing different', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await page.clock.install();
    await openApp(page);
    await expect(listRows(page)).toHaveCount(3);

    sheetsApi.touch(ID); // e.g. a change to another sheet's formatting
    await page.clock.runFor(POLL_MS);
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();

    await expect(banner(page)).toBeHidden();
    await expect(listRows(page)).toHaveCount(3);
  });

  test('picks up a renamed spreadsheet too', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await page.clock.install();
    await openApp(page);
    await expect(page.getByRole('navigation', { name: 'breadcrumb' })).toContainText('Team Roster');

    sheetsApi.renameSpreadsheet(ID, 'Renamed Roster');
    await page.clock.runFor(POLL_MS);
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();

    await expect(page.getByRole('navigation', { name: 'breadcrumb' })).toContainText('Renamed Roster');
    await expect(banner(page)).toBeHidden();
  });

  test('keeps a half-filled new record form when refreshing', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await page.clock.install();
    await openApp(page, `#/${ID}/0/new`);
    await page.getByLabel('Name', { exact: true }).fill('Dave');

    sheetsApi.insertRow(ID, 'People', 1, ['Zed', '', 'zed@example.com', '1']);
    await page.clock.runFor(POLL_MS);
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();

    await expect(banner(page)).toBeHidden();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Dave');
  });
});
