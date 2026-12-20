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
import { Record } from './record.js';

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

// What each cell's text, formula and links are read from.
const CELL_FIELDS = 'formattedValue,userEnteredValue,hyperlink,textFormatRuns,chipRuns,userEnteredFormat.textFormat.link';

/**
 * A cell's text split into runs (`textFormatRuns` or `chipRuns`): `{ text, run }[]`. Each run lasts
 * until the next one starts; indexes count UTF-16 code units, like JS strings, and Google omits a 0
 * `startIndex`. Text before the first run gets an empty run.
 */
function splitRuns(text, runs) {
  if ((runs[0].startIndex ?? 0) > 0) runs = [{ startIndex: 0 }, ...runs];
  return runs
    .map((run, i) => ({ text: text.slice(run.startIndex ?? 0, runs[i + 1]?.startIndex ?? text.length), run }))
    .filter((s) => s.text);
}

/** A cell's text split where its formatting changes, from its `textFormatRuns`: `{ text, format }[]`. */
const runSegments = (text, runs) => splitRuns(text, runs).map((s) => ({ text: s.text, format: s.run.format ?? {} }));

const sameFormat = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Where a smart chip links: a rich link's URI (e.g. a Drive file's), or a person chip's email address. */
const chipLink = (chip) => chip?.richLinkProperties?.uri ?? (chip?.personProperties ? `mailto:${chip.personProperties.email}` : null);

/**
 * The display segments (`{ text, link }[]`) of a cell with smart chips ("pills" linking to Drive files,
 * people, etc.). When read, a cell's `chipRuns` index its text as displayed (e.g. a Drive file chip's
 * title), each chip lasting until the next run, which may be an unchipped one with an empty chip.
 * (When *written*, each chip is instead an "@" placeholder in the user-entered text.)
 */
const chipSegments = (text, chipRuns) => splitRuns(text, chipRuns).map((s) => ({ text: s.text, link: chipLink(s.run.chip) }));

/**
 * A Record's Cell from the API's CellData. A whole-cell link may be stored as the cell's own text
 * format, or as a single text format run covering all of its text (as Google Sheets' UI does). Text
 * whose formatting varies within it (e.g. a link on only part of it) is `richText`. Text with smart chips is
 * shown with their links, but the chips can't be edited here.
 * @returns {import('./record.js').Cell}
 */
function toCell(c = {}) {
  const formula = 'formulaValue' in (c.userEnteredValue ?? {});
  if (!formula && c.chipRuns?.some((r) => chipLink(r.chip))) {
    const value = c.formattedValue ?? '';
    const segments = chipSegments(value, c.chipRuns);
    return { value, formula, richText: false, smartChips: true, link: null, runFormat: null, segments };
  }
  const value = c.formattedValue ?? '';
  const segments = !formula && value && c.textFormatRuns?.length ? runSegments(value, c.textFormatRuns) : [];
  const richText = segments.some((s) => !sameFormat(s.format, segments[0].format));
  const runFormat = segments.length && !richText ? segments[0].format : null;
  const link = formula || richText ? null : (runFormat?.link?.uri ?? c.userEnteredFormat?.textFormat?.link?.uri ?? null);
  return {
    value,
    formula,
    richText,
    smartChips: false,
    link,
    runFormat,
    // For display. `hyperlink` is also set for =HYPERLINK() formulas and for text Google recognizes as a URL.
    segments: richText
      ? segments.map((s) => ({ text: s.text, link: s.format.link?.uri ?? null }))
      : [{ text: value, link: link ?? c.hyperlink ?? null }],
  };
}

const findMetadata = (entries, key) => entries?.developerMetadata?.find((m) => m.metadataKey === key);

/** @typedef {{ rowIndex: number, metadataId: string }} HeaderRow */

/** @returns {Promise<{ fields: Field[], records: Record[], settings: SheetSettings, headerRow: HeaderRow, detectedHeaderRowIndex: number }>} */
export async function loadRecords(id, sheet) {
  const metadataFields = 'developerMetadata(metadataId,metadataKey)';
  const mask =
    'sheets(developerMetadata(metadataId,metadataKey,metadataValue),' +
    `data(rowData.values(${CELL_FIELDS}),rowMetadata.${metadataFields},columnMetadata.${metadataFields}))`;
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
    const cells = fields.map(({ col }) => toCell(rows[rowIndex][col]));
    if (!cells.some((c) => c.value)) continue;
    const meta = findMetadata(grid.rowMetadata?.[rowIndex], ROW_KEY);
    records.push({ id: meta && String(meta.metadataId), rowIndex, cells });
  }

  await assignIds(id, sheet.sheetId, headerRow, records.filter((r) => !r.id));

  const settingsMeta = findMetadata(res.sheets[0], SETTINGS_KEY);
  const storedSettings = settingsMeta ? JSON.parse(settingsMeta.metadataValue || '{}') : {};
  const settings = { metadataId: settingsMeta?.metadataId ?? null, titleField: storedSettings.titleField ?? null };
  return { fields, records: records.map((r) => new Record(r)), settings, headerRow, detectedHeaderRowIndex: detectHeaderRow(rows) };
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

/**
 * Write only the given cells. Plain values are written `USER_ENTERED`, so input is parsed as if typed
 * into Sheets. A change with a `format` (a text format, e.g. `{ link: { uri } }`, or `{}` for none) is
 * written as text with that format over all of it, replacing the cell's previous text formatting.
 */
export async function updateRecord(id, sheet, recordId, changes /* [{ col, value, format? }] */) {
  if (!changes.length) return;
  const rowIndex = await currentRowIndex(id, recordId);
  const plain = changes.filter((c) => !c.format);
  const formatted = changes.filter((c) => c.format);
  if (plain.length) {
    await request('POST', `${API}/${id}/values:batchUpdate`, {
      valueInputOption: 'USER_ENTERED',
      data: plain.map(({ col, value }) => ({ range: `${quote(sheet.title)}!${colLetter(col)}${rowIndex + 1}`, values: [[value]] })),
    });
  }
  if (formatted.length) {
    await batchUpdate(id, formatted.map(({ col, value, format }) => formattedTextRequest(sheet.sheetId, rowIndex, col, value, format)));
  }
}

/** Request to set a cell to `text` with `format` over all of it (clearing any cell-level link). */
function formattedTextRequest(sheetId, rowIndex, columnIndex, text, format) {
  const cell = {};
  if (text) {
    cell.userEnteredValue = { stringValue: text };
    if (Object.keys(format).length) cell.textFormatRuns = [{ startIndex: 0, format }];
  }
  return {
    updateCells: {
      start: { sheetId, rowIndex, columnIndex },
      rows: [{ values: [cell] }],
      fields: 'userEnteredValue,textFormatRuns,userEnteredFormat.textFormat.link',
    },
  };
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
