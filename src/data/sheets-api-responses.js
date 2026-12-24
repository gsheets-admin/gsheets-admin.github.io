// Pure transformations from the Sheets API's JSON into the app's records-and-fields data.
import { detectHeaderRow } from '../lib/detect-header-row.js';
import { COLUMN_KEY, HEADER_KEY, ROW_KEY, SETTINGS_KEY } from './sheets-metadata-keys.js';

/** @typedef {import('./sheets-types.js').Field} Field */
/** @typedef {import('./sheets-types.js').SheetSettings} SheetSettings */
/** @typedef {import('./sheets-types.js').HeaderRow} HeaderRow */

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
 * @returns {import('../lib/record.js').Cell}
 */
export function parseCell(c = {}) {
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

/** Per-sheet settings from the sheet-level metadata entry (JSON), if it has one. */
function parseSettings(sheet) {
  const meta = findMetadata(sheet, SETTINGS_KEY);
  const stored = meta ? JSON.parse(meta.metadataValue || '{}') : {};
  return {
    metadataId: meta?.metadataId ?? null,
    titleField: stored.titleField ?? null,
    hiddenFields: stored.hiddenFields ?? [],
  };
}

/**
 * The records-and-fields view of one sheet's API response (a `sheets[0]` entry, requested for a single
 * range). The header row is the one tagged with metadata, or else the detected one. Records' IDs are
 * null for rows not tagged yet.
 * @returns {{ fields: Field[], records: { id: string | null, rowIndex: number, cells: import('../lib/record.js').Cell[] }[], settings: SheetSettings, headerRow: HeaderRow, detectedHeaderRowIndex: number }}
 */
export function parseSheet(sheet) {
  const grid = sheet.data[0];
  const rows = (grid.rowData ?? []).map((r) => r.values ?? []);
  const detectedHeaderRowIndex = detectHeaderRow(rows);

  const taggedRow = grid.rowMetadata?.findIndex((m) => findMetadata(m, HEADER_KEY)) ?? -1;
  const headerRow = {
    rowIndex: taggedRow >= 0 ? taggedRow : detectedHeaderRowIndex,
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
    const cells = fields.map(({ col }) => parseCell(rows[rowIndex][col]));
    if (!cells.some((c) => c.value)) continue;
    const meta = findMetadata(grid.rowMetadata?.[rowIndex], ROW_KEY);
    records.push({ id: meta ? String(meta.metadataId) : null, rowIndex, cells });
  }
  return { fields, records, settings: parseSettings(sheet), headerRow, detectedHeaderRowIndex };
}
