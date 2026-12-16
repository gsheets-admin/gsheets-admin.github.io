// Records-and-fields view of a Google Sheet.
//
// - A header row holds field names; every non-empty row below it is a record. The header row is
//   usually row 1, but is detected if the sheet has title or blank rows above it. The chosen row is
//   tagged with metadata (like record rows), so the choice survives rows moving, and can be changed.
// - Each record's permanent ID is the `metadataId` of a developer metadata entry attached to its
//   row. Google moves the metadata along with the row when rows are inserted, deleted, or moved,
//   so writes look up the row's *current* position from its ID immediately before writing.
// - Fields get IDs the same way, from column metadata, but only when a setting needs to refer to one
//   (e.g. the title field).
// - Per-sheet settings are JSON in one sheet-level metadata entry.
import { request } from './google.js';

const API = 'https://sheets.googleapis.com/v4/spreadsheets';
// One metadata entry per record row (and per field with an ID), and all of them count toward
// Sheets' per-sheet metadata size limit, so those keys are a single character. PROJECT visibility
// keeps them private to this app's Google Cloud project, so other apps' metadata can't collide with
// these generic keys.
const ROW_KEY = 'r';
const HEADER_KEY = 'h';
const COLUMN_KEY = 'c';
const SETTINGS_KEY = 'settings';

/** @typedef {{ col: number, name: string, id: string | null }} Field (id: from column metadata, if assigned) */
/** @typedef {{ metadataId: number | null, titleField: string | null }} SheetSettings (titleField: a field ID) */
/** @typedef {{ value: string, formula: boolean }} Cell */
/** @typedef {{ id: string, rowIndex: number, cells: Cell[] }} Record_ (cells are parallel to fields) */

const quote = (sheetTitle) => `'${sheetTitle.replaceAll("'", "''")}'`;

function colLetter(col) {
  let s = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/**
 * The spreadsheets this app can open, most recently used first. With the `drive.file` scope, Drive
 * lists only the files the user has picked for this app, which makes it a "recent files" list.
 * @returns {Promise<{ id: string, name: string }[]>}
 */
export async function listRecentSpreadsheets() {
  const params = new URLSearchParams({
    q: "mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false",
    orderBy: 'recency desc',
    pageSize: '10',
    fields: 'files(id,name)',
  });
  const res = await request('GET', `https://www.googleapis.com/drive/v3/files?${params}`);
  return res.files;
}

export function getSpreadsheet(id) {
  const fields = 'spreadsheetUrl,properties.title,sheets.properties(sheetId,title,index)';
  return request('GET', `${API}/${id}?fields=${encodeURIComponent(fields)}`);
}

const HEADER_SCAN_ROWS = 10;

/**
 * Index of the header row, for a sheet that doesn't have one chosen yet: of the top few rows, the one
 * reaching furthest right, i.e. with the rightmost non-empty cell (the first, on a tie). That skips
 * blank rows and short title rows above the header, and tolerates blank cells inside it. Row 0 if
 * all are empty.
 */
export function detectHeaderRow(rows) {
  let best = 0;
  let bestReach = -1;
  rows.slice(0, HEADER_SCAN_ROWS).forEach((row, i) => {
    const reach = row.findLastIndex((c) => c.formattedValue);
    if (reach > bestReach) [best, bestReach] = [i, reach];
  });
  return best;
}

const findMetadata = (entries, key) => entries?.developerMetadata?.find((m) => m.metadataKey === key);

/** @typedef {{ rowIndex: number, metadataId: string }} HeaderRow */

/** @returns {Promise<{ fields: Field[], records: Record_[], settings: SheetSettings, headerRow: HeaderRow, detectedHeaderRowIndex: number }>} */
export async function loadRecords(id, sheet) {
  const metadataFields = 'developerMetadata(metadataId,metadataKey)';
  const mask =
    'sheets(developerMetadata(metadataId,metadataKey,metadataValue),' +
    `data(rowData.values(formattedValue,userEnteredValue),rowMetadata.${metadataFields},columnMetadata.${metadataFields}))`;
  const res = await request(
    'GET',
    `${API}/${id}?ranges=${encodeURIComponent(quote(sheet.title))}&fields=${encodeURIComponent(mask)}`,
  );
  const grid = res.sheets[0].data[0];
  const rows = (grid.rowData ?? []).map((r) => r.values ?? []);

  // The header row is the one tagged with metadata, or else the detected one (and then it gets tagged).
  const taggedRow = grid.rowMetadata?.findIndex((m) => findMetadata(m, HEADER_KEY)) ?? -1;
  const headerRow = {
    rowIndex: taggedRow >= 0 ? taggedRow : detectHeaderRow(rows),
    metadataId: taggedRow >= 0 ? String(findMetadata(grid.rowMetadata[taggedRow], HEADER_KEY).metadataId) : null,
  };
  const fields = (rows[headerRow.rowIndex] ?? [])
    .map((c, col) => {
      const meta = findMetadata(grid.columnMetadata?.[col], COLUMN_KEY);
      return { col, name: c.formattedValue ?? '', id: meta ? String(meta.metadataId) : null };
    })
    .filter((f) => f.name);

  const records = [];
  for (let rowIndex = headerRow.rowIndex + 1; rowIndex < rows.length; rowIndex++) {
    const cells = fields.map(({ col }) => {
      const c = rows[rowIndex][col] ?? {};
      return { value: c.formattedValue ?? '', formula: 'formulaValue' in (c.userEnteredValue ?? {}) };
    });
    if (!cells.some((c) => c.value)) continue;
    const meta = findMetadata(grid.rowMetadata?.[rowIndex], ROW_KEY);
    records.push({ id: meta && String(meta.metadataId), rowIndex, cells });
  }

  await assignIds(id, sheet.sheetId, headerRow, records.filter((r) => !r.id));

  const settingsMeta = findMetadata(res.sheets[0], SETTINGS_KEY);
  const storedSettings = settingsMeta ? JSON.parse(settingsMeta.metadataValue || '{}') : {};
  const settings = { metadataId: settingsMeta?.metadataId ?? null, titleField: storedSettings.titleField ?? null };
  return { fields, records, settings, headerRow, detectedHeaderRowIndex: detectHeaderRow(rows) };
}

const batchUpdate = (id, requests) => request('POST', `${API}/${id}:batchUpdate`, { requests });

/** Request to create PROJECT-visible metadata (private to this app's Google Cloud project). */
function createMetadataRequest(metadataKey, location, metadataValue) {
  return { createDeveloperMetadata: { developerMetadata: { metadataKey, metadataValue, visibility: 'PROJECT', location } } };
}

const dimensionLocation = (sheetId, dimension, index) => ({
  dimensionRange: { sheetId, dimension, startIndex: index, endIndex: index + 1 },
});
const rowMetadataRequest = (sheetId, rowIndex) => createMetadataRequest(ROW_KEY, dimensionLocation(sheetId, 'ROWS', rowIndex));
const headerMetadataRequest = (sheetId, rowIndex) => createMetadataRequest(HEADER_KEY, dimensionLocation(sheetId, 'ROWS', rowIndex));
const createdMetadataId = (reply) => String(reply.createDeveloperMetadata.developerMetadata.metadataId);

/** Tag the header row (if it isn't yet) and the given records' rows with metadata, in one request. */
async function assignIds(id, sheetId, headerRow, records) {
  const requests = [];
  if (!headerRow.metadataId) requests.push(headerMetadataRequest(sheetId, headerRow.rowIndex));
  const tagsHeader = requests.length;
  requests.push(...records.map((r) => rowMetadataRequest(sheetId, r.rowIndex)));
  if (!requests.length) return;
  const { replies } = await batchUpdate(id, requests);
  if (tagsHeader) headerRow.metadataId = createdMetadataId(replies[0]);
  records.forEach((r, i) => (r.id = createdMetadataId(replies[tagsHeader + i])));
}

/** Make the sheet's row at `rowIndex` its header row, replacing the previous one's tag. */
export async function setHeaderRow(id, sheet, rowIndex, headerRow) {
  const requests = [];
  if (headerRow.metadataId) {
    requests.push({ deleteDeveloperMetadata: { dataFilter: { developerMetadataLookup: { metadataId: Number(headerRow.metadataId) } } } });
  }
  requests.push(headerMetadataRequest(sheet.sheetId, rowIndex));
  await batchUpdate(id, requests);
}

/**
 * Make `field` (or none, if null) the sheet's title field: the field whose value names each record.
 * Gives the field an ID first if it doesn't have one yet.
 */
export async function setTitleField(id, sheet, field, settings) {
  let titleField = null;
  if (field) {
    titleField = field.id;
    if (!titleField) {
      const { replies } = await batchUpdate(id, [createMetadataRequest(COLUMN_KEY, dimensionLocation(sheet.sheetId, 'COLUMNS', field.col))]);
      titleField = createdMetadataId(replies[0]);
    }
  }
  const value = JSON.stringify({ titleField });
  await batchUpdate(id, [
    settings.metadataId
      ? {
          updateDeveloperMetadata: {
            dataFilters: [{ developerMetadataLookup: { metadataId: settings.metadataId } }],
            developerMetadata: { metadataValue: value },
            fields: 'metadataValue',
          },
        }
      : createMetadataRequest(SETTINGS_KEY, { sheetId: sheet.sheetId }, value),
  ]);
}

async function currentRowIndex(id, recordId) {
  const meta = await request('GET', `${API}/${id}/developerMetadata/${recordId}`);
  return meta.location.dimensionRange.startIndex;
}

/** Write only the given cells (`USER_ENTERED`, so input is parsed as if typed into Sheets). */
export async function updateRecord(id, sheet, recordId, changes /* [{ col, value }] */) {
  if (!changes.length) return;
  const row = (await currentRowIndex(id, recordId)) + 1;
  await request('POST', `${API}/${id}/values:batchUpdate`, {
    valueInputOption: 'USER_ENTERED',
    data: changes.map(({ col, value }) => ({ range: `${quote(sheet.title)}!${colLetter(col)}${row}`, values: [[value]] })),
  });
}

/** Append a row and give it an ID. Returns the new record's ID. */
export async function createRecord(id, sheet, values /* [{ col, value }] */) {
  const row = [];
  for (const { col, value } of values) row[col] = value;
  const res = await request(
    'POST',
    `${API}/${id}/values/${encodeURIComponent(`${quote(sheet.title)}!A1`)}:append` +
      '?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS',
    { values: [Array.from(row, (v) => v ?? '')] },
  );
  const rowIndex = Number(res.updates.updatedRange.match(/!\$?[A-Z]+\$?(\d+)/)[1]) - 1;
  const { replies } = await batchUpdate(id, [rowMetadataRequest(sheet.sheetId, rowIndex)]);
  return createdMetadataId(replies[0]);
}

export async function deleteRecord(id, sheet, recordId) {
  const rowIndex = await currentRowIndex(id, recordId);
  await batchUpdate(id, [{ deleteDimension: { range: dimensionLocation(sheet.sheetId, 'ROWS', rowIndex).dimensionRange } }]);
}
