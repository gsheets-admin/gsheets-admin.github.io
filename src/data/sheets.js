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
//
// This module orchestrates: sheets-api.js sends requests, sheets-api-requests.js builds their bodies,
// and sheets-api-responses.js interprets the responses.
import { Record } from '../lib/record.js';
import { parseSheet } from './sheets-api-responses.js';
import * as api from './sheets-api.js';
import * as requests from './sheets-api-requests.js';

/** @typedef {import('./sheets-types.js').Field} Field */
/** @typedef {import('./sheets-types.js').SheetSettings} SheetSettings */
/** @typedef {import('./sheets-types.js').HeaderRow} HeaderRow */

/**
 * The spreadsheets this app can open, most recently used first. With the `drive.file` scope, Drive
 * lists only the files the user has picked for this app, which makes it a "recent files" list.
 * @returns {Promise<{ id: string, name: string }[]>}
 */
export async function listRecentSpreadsheets() {
  return (await api.listSpreadsheetFiles()).files;
}

export const getSpreadsheet = api.fetchSpreadsheet;

/**
 * The spreadsheet file's version: a number (as a string) that Drive increases whenever the file changes
 * in any way, including edits made in Google Sheets. It's a cheap way to check whether anything changed,
 * as the Sheets API has no way to ask for just what changed.
 */
export async function getVersion(id) {
  return (await api.fetchFileVersion(id)).version;
}

/** Tag the header row (if it isn't yet) and the given rows with metadata, in one request. Returns the new IDs, or null if nothing was written. */
async function assignIds(id, sheetId, headerRow, rowIndexes) {
  const tagsHeader = !headerRow.metadataId;
  const reqs = [
    ...(tagsHeader ? [requests.tagHeaderRow(sheetId, headerRow.rowIndex)] : []),
    ...rowIndexes.map((rowIndex) => requests.tagRow(sheetId, rowIndex)),
  ];
  if (!reqs.length) return null;
  const ids = (await api.batchUpdate(id, reqs)).replies.map(requests.createdMetadataId);
  return { headerMetadataId: tagsHeader ? ids.shift() : headerRow.metadataId, recordIds: ids };
}

/** @returns {Promise<{ fields: Field[], records: Record[], settings: SheetSettings, headerRow: HeaderRow, detectedHeaderRowIndex: number, wroteIds: boolean }>} (wroteIds: whether loading changed the sheet, by tagging rows with IDs) */
export async function loadRecords(id, sheet) {
  const parsed = parseSheet((await api.fetchSheetGrid(id, sheet.title)).sheets[0]);
  const untagged = parsed.records.filter((r) => !r.id);
  const assigned = await assignIds(id, sheet.sheetId, parsed.headerRow, untagged.map((r) => r.rowIndex));

  let { headerRow, records } = parsed;
  if (assigned) {
    headerRow = { ...headerRow, metadataId: assigned.headerMetadataId };
    const newIds = new Map(untagged.map((r, i) => [r.rowIndex, assigned.recordIds[i]]));
    records = records.map((r) => ({ ...r, id: r.id ?? newIds.get(r.rowIndex) }));
  }
  return {
    fields: parsed.fields,
    records: records.map((r) => new Record(r)),
    settings: parsed.settings,
    headerRow,
    detectedHeaderRowIndex: parsed.detectedHeaderRowIndex,
    wroteIds: assigned !== null,
  };
}

/** Make the sheet's row at `rowIndex` its header row, replacing the previous one's tag. */
export async function setHeaderRow(id, sheet, rowIndex, headerRow) {
  await api.batchUpdate(id, [
    ...(headerRow.metadataId ? [requests.untagMetadata(headerRow.metadataId)] : []),
    requests.tagHeaderRow(sheet.sheetId, rowIndex),
  ]);
}

/** A field's ID, first creating one (as column metadata) if it doesn't have one yet. */
async function ensureFieldId(id, sheet, field) {
  if (field.id) return field.id;
  const { replies } = await api.batchUpdate(id, [requests.tagColumn(sheet.sheetId, field.col)]);
  return requests.createdMetadataId(replies[0]);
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
  await api.batchUpdate(id, [requests.saveSettings(sheet.sheetId, settings.metadataId, { titleField, hiddenFields })]);
}

/** Append a row and give it an ID. Returns the new record's ID. */
export async function createRecord(id, sheet, values /* [{ col, value }] */) {
  const res = await api.appendRow(id, sheet.title, requests.appendRowBody(values));
  const { replies } = await api.batchUpdate(id, [requests.tagRow(sheet.sheetId, requests.appendedRowIndex(res))]);
  return requests.createdMetadataId(replies[0]);
}
