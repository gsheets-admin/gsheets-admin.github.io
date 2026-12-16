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
/** The first field cell of each list row (after the row number and ID columns). */
const firstCells = (page) => listRows(page).locator('td:nth-of-type(3)');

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
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Team Roster #${ID.slice(0, 10)}… Google Sheets`); // the Sheets page
    await listRows(page).filter({ hasText: 'People' }).click();

    await expect(page).toHaveURL(`/#/${ID}/0`);
    await expect(page.locator('table.striped thead th')).toHaveText(['', 'ID', 'Name', 'Email', 'Score']); // row number, ID; blank header skipped
    await expect(listRows(page)).toHaveCount(3); // empty row skipped
    await expect(listRows(page).first().locator('td:not(.meta)')).toHaveText(['Alice', 'alice@example.com', '5']);
    await expect(listRows(page).first().locator('td.meta')).toHaveText([/^\s*2\s*$/, /^\s*#\d+\s*$/]);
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
    await openApp(page);
    await listRows(page).filter({ hasText: 'Bob' }).click();
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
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
    await expect(page).toHaveURL('/#/newer');
    await expect(listRows(page)).toHaveText([/Stock/]);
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

  test('chooses a spreadsheet in the Picker, signing in first', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi, { granted: false });
    sheetsApi.pickerChoice = ID;
    await page.goto('/');

    await page.getByRole('button', { name: 'Choose from Google Drive' }).click();

    await expect(page).toHaveURL(`/#/${ID}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Team Roster #${ID.slice(0, 10)}… Google Sheets`);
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
    await expect(page.getByText('1 of 3 records')).toBeVisible();
    await expect(page).toHaveURL(`/#/${ID}/0?q=BOB`);

    await page.reload();
    await expect(page.getByRole('searchbox', { name: 'Search records' })).toHaveValue('BOB');
    await expect(listRows(page)).toHaveCount(1);
  });

  test('title shows the sheet name, then its ID and position, linked and copyable', async ({ page, context, sheetsApi }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    addTestSpreadsheet(sheetsApi);
    await openApp(page, `#/${ID}/42`);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText("Bob's Projects #42 Sheet 2");
    await expect(page.getByRole('link', { name: '#42' })).toHaveAttribute('href', `#/${ID}/42`);
    await expect(page.getByRole('link', { name: 'Sheet 2' })).toHaveCount(0); // positions aren't links

    await page.getByRole('button', { name: 'Copy gsheets-admin link to this sheet' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
    await page.getByRole('button', { name: 'Sheet 2: copy Google Sheets link' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=42`);
  });

  test('the spreadsheet breadcrumb leads to the Sheets page, listing its sheets in tab order', async ({ page, context, sheetsApi }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    addTestSpreadsheet(sheetsApi);
    await openApp(page);

    await page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('link', { name: 'Team Roster' }).click();

    await expect(page).toHaveURL(`/#/${ID}`);
    await expect(page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('listitem')).toHaveText(['Team Roster']);
    await expect(page.getByText('2 sheets')).toBeVisible();
    await expect(page.locator('table.striped thead th')).toHaveText(['', 'ID', 'Name']); // sheet number, ID, name
    await expect(listRows(page)).toHaveText([/^\s*1\s+#0\s+People\s*$/, /^\s*2\s+#42\s+Bob's Projects\s*$/]);
    await expect(page.getByRole('combobox', { name: 'Sheet' })).toBeHidden(); // no current sheet to switch from

    // Title: the name, its #ID linking here, and a button copying its Google Sheets link.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Team Roster #${ID.slice(0, 10)}… Google Sheets`);
    const idLink = page.getByRole('link', { name: `#${ID.slice(0, 10)}…` }); // shortened; the full ID is its tooltip
    await expect(idLink).toHaveAttribute('href', `#/${ID}`);
    await expect(idLink).toHaveAttribute('title', `#${ID}`);
    await page.getByRole('button', { name: 'Copy Google Sheets link to this spreadsheet' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`https://docs.google.com/spreadsheets/d/${ID}/edit`);
    await page.getByRole('button', { name: 'Copy gsheets-admin link to this spreadsheet' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`https://app.test/#/${ID}`);

    const projectsRow = listRows(page).filter({ hasText: "Bob's Projects" });
    await projectsRow.getByRole('button', { name: 'Copy gsheets-admin link to this sheet' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`https://app.test/#/${ID}/42`);
    await expect(projectsRow.getByRole('cell').first()).toHaveText('2'); // just text: Google Sheets links are copied from page titles
    await expect(projectsRow.getByRole('cell').first().getByRole('button')).toHaveCount(0);

    await projectsRow.getByRole('cell', { name: "Bob's Projects" }).click();
    await expect(page).toHaveURL(`/#/${ID}/42`);
    await expect(firstCells(page)).toHaveText(['Apollo']);
  });

  test('switches sheets with the sheet selector', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await page.getByRole('combobox', { name: 'Sheet' }).selectOption({ label: "Bob's Projects" });
    await expect(page).toHaveURL(`/#/${ID}/42`);
    await expect(page.getByRole('heading', { name: "Bob's Projects" })).toBeVisible();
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
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`#${recordId} Row 2`); // no title field yet
    const breadcrumbs = page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('listitem');
    await expect(breadcrumbs).toHaveText(['Team Roster', 'People', `#${recordId}`]);
    await expect(page.getByRole('link', { name: 'View' })).toHaveAttribute('aria-current', 'page');
  });

  test("record page title and row number link to the record and its row, with copy buttons", async ({ page, context, sheetsApi }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await listRows(page).filter({ hasText: 'Bob' }).click();
    const recordId = recordIdFromUrl(page);
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());

    await expect(page.getByRole('link', { name: `#${recordId}`, exact: true })).toHaveAttribute('href', `#/${ID}/0/${recordId}`);
    await expect(page.getByText('Row 3', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Row 3' })).toHaveCount(0); // positions aren't links

    await page.getByRole('button', { name: 'Copy gsheets-admin link to this record' }).click();
    await expect(page.getByRole('button', { name: 'Copied!' })).toBeVisible();
    expect(await clipboard()).toBe(page.url());

    await page.getByText('Row 3', { exact: true }).click(); // the whole "Row 3 <icon>" is the copy button
    expect(await clipboard()).toMatch(/docs\.google\.com.*range=3:3$/);
  });

  test("a record's row number copies its Google Sheets link, or opens it with Cmd/Ctrl held", async ({ page, context, sheetsApi }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await context.route('https://docs.google.com/**', (route) => route.fulfill({ body: 'Google Sheets' }));
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await expect(listRows(page).filter({ hasText: 'Bob' }).getByRole('button', { name: /Google Sheets/ })).toHaveCount(0); // not from the list
    await listRows(page).filter({ hasText: 'Bob' }).click();
    const recordUrl = page.url();
    const bobRowNumber = page.getByRole('button', { name: 'Row 3: copy Google Sheets link' });
    const sheetsLink = `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0&range=3:3`;

    await bobRowNumber.click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(sheetsLink);
    await page.evaluate(() => navigator.clipboard.writeText('unchanged'));

    await page.keyboard.down('ControlOrMeta'); // the icon shows a click will now open the link
    await expect(bobRowNumber).toHaveAttribute('data-opens');
    await page.keyboard.up('ControlOrMeta');
    await expect(bobRowNumber).not.toHaveAttribute('data-opens');

    const popup = page.waitForEvent('popup');
    await bobRowNumber.click({ modifiers: ['ControlOrMeta'] });
    expect((await popup).url()).toBe(sheetsLink);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('unchanged');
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
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Bob #${recordIdFromUrl(page)} Row 3`);

    await page.getByRole('link', { name: 'People' }).click();
    await page.getByRole('button', { name: 'Sheet settings' }).click();
    await page.getByRole('combobox', { name: 'Record name' }).selectOption({ label: 'Record ID' });
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Records are now named by their ID.')).toBeVisible();
    expect(settings()).toEqual([expect.objectContaining({ metadataValue: JSON.stringify({ titleField: null }) })]); // updated in place
  });

  test('copies a record permalink from the list without opening the record', async ({ page, context, sheetsApi }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    const bobRow = listRows(page).filter({ hasText: 'Bob' });

    await bobRow.getByRole('button', { name: 'Copy gsheets-admin link to this record' }).click();

    await expect(bobRow.getByRole('button', { name: 'Copied!' })).toBeVisible();
    await expect(page).toHaveURL(`/#/${ID}/0`); // still on the list
    const permalink = await page.evaluate(() => navigator.clipboard.readText());
    await page.goto(permalink);
    await expect(viewField(page, 'Email')).toHaveText('bob@example.com');
  });

  test('edits a record, writing only the changed cell', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await listRows(page).filter({ hasText: 'Alice' }).click();
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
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
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await page.getByLabel('Email').fill('changed@example.com');
    await page.getByRole('button', { name: 'Cancel' }).click();

    await expect(viewField(page, 'Email')).toHaveText('bob@example.com');
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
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

    await page.getByLabel('Name').fill('Dave');
    await page.getByRole('button', { name: 'Create and add another' }).click();

    await expect(page.getByText('Record created.')).toBeVisible();
    await expect(page).toHaveURL(`/#/${ID}/0/new`);
    await expect(page.getByLabel('Name')).toHaveValue('');
    await expect(page.getByLabel('Name')).toBeFocused();
    expect(sheetsApi.values(ID, 'People')[5]).toEqual(['Dave', '', '', '']);
  });

  test('deletes a record', async ({ page, sheetsApi }) => {
    addTestSpreadsheet(sheetsApi);
    await openApp(page);
    await listRows(page).filter({ hasText: 'Bob' }).click();
    await page.getByRole('link', { name: 'Edit', exact: true }).click();

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Delete' }).click();

    await expect(page.getByText('Record deleted.')).toBeVisible();
    await expect(page).toHaveURL(`/#/${ID}/0`);
    await expect(listRows(page)).toHaveCount(2);
    expect(sheetsApi.values(ID, 'People').map((r) => r[0] ?? '')).toEqual(['Name', 'Alice', '', 'Carol']);
  });
});
