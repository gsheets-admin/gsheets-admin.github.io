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
/** @typedef {{ metadataId: number | null, titleField: string | null, hiddenFields: string[] }} SheetSettings (field IDs: titleField, and the fields hidden from the list view) */

const quote = (sheetTitle) => `'${sheetTitle.replaceAll("'", "''")}'`;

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

/**
 * The spreadsheet file's version: a number (as a string) that Drive increases whenever the file changes
 * in any way, including edits made in Google Sheets. It's a cheap way to check whether anything changed,
 * as the Sheets API has no way to ask for just what changed.
 */
export async function getVersion(id) {
  const res = await request('GET', `https://www.googleapis.com/drive/v3/files/${id}?fields=version`);
  return res.version;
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
 * whose formatting varies within it (e.g. a link on only part of it) is split where it changes.
 * @returns {import('./record.js').Cell}
 */
function toCell(c = {}) {
  const value = c.formattedValue ?? '';
  const formula = 'formulaValue' in (c.userEnteredValue ?? {});
  if (!formula && c.chipRuns?.some((r) => chipLink(r.chip))) return { value, segments: chipSegments(value, c.chipRuns) };
  const runs = !formula && value && c.textFormatRuns?.length ? runSegments(value, c.textFormatRuns) : [];
  if (runs.some((s) => !sameFormat(s.format, runs[0].format))) {
    return { value, segments: runs.map((s) => ({ text: s.text, link: s.format.link?.uri ?? null })) };
  }
  const link = formula ? null : (runs[0]?.format.link?.uri ?? c.userEnteredFormat?.textFormat?.link?.uri ?? null);
  // `hyperlink` is also set for =HYPERLINK() formulas and for text Google recognizes as a URL.
  return { value, segments: [{ text: value, link: link ?? c.hyperlink ?? null }] };
}

const findMetadata = (entries, key) => entries?.developerMetadata?.find((m) => m.metadataKey === key);

/** @typedef {{ rowIndex: number, metadataId: string }} HeaderRow */

/** @returns {Promise<{ fields: Field[], records: Record[], settings: SheetSettings, headerRow: HeaderRow, detectedHeaderRowIndex: number, wroteIds: boolean }>} (wroteIds: whether loading changed the sheet, by tagging rows with IDs) */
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

  const wroteIds = await assignIds(id, sheet.sheetId, headerRow, records.filter((r) => !r.id));

  const settingsMeta = findMetadata(res.sheets[0], SETTINGS_KEY);
  const storedSettings = settingsMeta ? JSON.parse(settingsMeta.metadataValue || '{}') : {};
  const settings = {
    metadataId: settingsMeta?.metadataId ?? null,
    titleField: storedSettings.titleField ?? null,
    hiddenFields: storedSettings.hiddenFields ?? [],
  };
  return { fields, records: records.map((r) => new Record(r)), settings, headerRow, detectedHeaderRowIndex: detectHeaderRow(rows), wroteIds };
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

/** Tag the header row (if it isn't yet) and the given records' rows with metadata, in one request. Returns whether it wrote anything. */
async function assignIds(id, sheetId, headerRow, records) {
  const requests = [];
  if (!headerRow.metadataId) requests.push(headerMetadataRequest(sheetId, headerRow.rowIndex));
  const tagsHeader = requests.length;
  requests.push(...records.map((r) => rowMetadataRequest(sheetId, r.rowIndex)));
  if (!requests.length) return false;
  const { replies } = await batchUpdate(id, requests);
  if (tagsHeader) headerRow.metadataId = createdMetadataId(replies[0]);
  records.forEach((r, i) => (r.id = createdMetadataId(replies[tagsHeader + i])));
  return true;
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

/** A field's ID, first creating one (as column metadata) if it doesn't have one yet. */
async function ensureFieldId(id, sheet, field) {
  if (field.id) return field.id;
  const { replies } = await batchUpdate(id, [createMetadataRequest(COLUMN_KEY, dimensionLocation(sheet.sheetId, 'COLUMNS', field.col))]);
  return createdMetadataId(replies[0]);
}

/** Save the sheet's settings, creating their metadata entry if there isn't one yet. */
async function writeSettings(id, sheet, settings, { titleField, hiddenFields }) {
  const value = JSON.stringify({ titleField, ...(hiddenFields.length && { hiddenFields }) });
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

/**
 * Change the sheet's settings, keeping those not mentioned in `changes`: `titleField` (a Field or null; the
 * field whose value names each record) and `hiddenFields` (Field[]; those hidden from the list view).
 * Gives the fields involved IDs first if they don't have any yet.
 */
export async function setSheetSettings(id, sheet, settings, changes) {
  const ids = new Map(); // so a field used twice gets one ID
  const idOf = async (field) => {
    if (!ids.has(field.col)) ids.set(field.col, await ensureFieldId(id, sheet, field));
    return ids.get(field.col);
  };
  let { titleField, hiddenFields } = settings;
  if ('titleField' in changes) titleField = changes.titleField ? await idOf(changes.titleField) : null;
  if ('hiddenFields' in changes) {
    hiddenFields = [];
    for (const field of changes.hiddenFields) hiddenFields.push(await idOf(field));
  }
  await writeSettings(id, sheet, settings, { titleField, hiddenFields });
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
