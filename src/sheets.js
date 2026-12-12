// Records-and-fields view of a Google Sheet.
//
// - Row 1 holds field names; every non-empty row below it is a record.
// - Each record's permanent ID is the `metadataId` of a developer metadata entry attached to its
//   row. Google moves the metadata along with the row when rows are inserted, deleted, or moved,
//   so writes look up the row's *current* position from its ID immediately before writing.
import { request } from './google.js';

const API = 'https://sheets.googleapis.com/v4/spreadsheets';
// One metadata entry per record row, and all of them count toward Sheets' per-sheet metadata size
// limit, so the key is a single character. PROJECT visibility keeps them private to this app's Google
// Cloud project, so other apps' metadata can't collide with this generic key.
const ROW_KEY = 'r';

/** @typedef {{ col: number, name: string }} Field */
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
  const fields = 'spreadsheetUrl,properties.title,sheets.properties(sheetId,title)';
  return request('GET', `${API}/${id}?fields=${encodeURIComponent(fields)}`);
}

/** @returns {Promise<{ fields: Field[], records: Record_[] }>} */
export async function loadRecords(id, sheet) {
  const mask = 'sheets.data(rowData.values(formattedValue,userEnteredValue),rowMetadata.developerMetadata(metadataId,metadataKey))';
  const res = await request(
    'GET',
    `${API}/${id}?ranges=${encodeURIComponent(quote(sheet.title))}&fields=${encodeURIComponent(mask)}`,
  );
  const grid = res.sheets[0].data[0];
  const rows = (grid.rowData ?? []).map((r) => r.values ?? []);

  const fields = (rows[0] ?? []).map((c, col) => ({ col, name: c.formattedValue ?? '' })).filter((f) => f.name);

  const records = [];
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex++) {
    const cells = fields.map(({ col }) => {
      const c = rows[rowIndex][col] ?? {};
      return { value: c.formattedValue ?? '', formula: 'formulaValue' in (c.userEnteredValue ?? {}) };
    });
    if (!cells.some((c) => c.value)) continue;
    const meta = grid.rowMetadata?.[rowIndex]?.developerMetadata?.find((m) => m.metadataKey === ROW_KEY);
    records.push({ id: meta && String(meta.metadataId), rowIndex, cells });
  }

  await assignRowIds(id, sheet.sheetId, records.filter((r) => !r.id));
  return { fields, records };
}

function rowMetadataRequest(sheetId, rowIndex) {
  return {
    createDeveloperMetadata: {
      developerMetadata: {
        metadataKey: ROW_KEY,
        visibility: 'PROJECT',
        location: { dimensionRange: { sheetId, dimension: 'ROWS', startIndex: rowIndex, endIndex: rowIndex + 1 } },
      },
    },
  };
}

async function assignRowIds(id, sheetId, records) {
  if (!records.length) return;
  const { replies } = await request('POST', `${API}/${id}:batchUpdate`, {
    requests: records.map((r) => rowMetadataRequest(sheetId, r.rowIndex)),
  });
  replies.forEach((reply, i) => (records[i].id = String(reply.createDeveloperMetadata.developerMetadata.metadataId)));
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
  const { replies } = await request('POST', `${API}/${id}:batchUpdate`, {
    requests: [rowMetadataRequest(sheet.sheetId, rowIndex)],
  });
  return String(replies[0].createDeveloperMetadata.developerMetadata.metadataId);
}

export async function deleteRecord(id, sheet, recordId) {
  const rowIndex = await currentRowIndex(id, recordId);
  await request('POST', `${API}/${id}:batchUpdate`, {
    requests: [{ deleteDimension: { range: { sheetId: sheet.sheetId, dimension: 'ROWS', startIndex: rowIndex, endIndex: rowIndex + 1 } } }],
  });
}
