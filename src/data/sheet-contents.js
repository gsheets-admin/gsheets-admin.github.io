import * as sheets from './sheets.js';
import { NavState } from '../lib/nav-state.js';
import { Record } from '../lib/record.js';

/**
 * Everything loaded from Google Sheets for one page's spreadsheet and (optionally) sheet: the spreadsheet's
 * properties and, for a sheet, its fields, records and settings. Throws on construction if inconsistent.
 */
export class SheetContents {
  navState; // NavState of the spreadsheet / sheet this was loaded for (`id` and `gid` only)
  spreadsheet; // the spreadsheet's properties, from sheets.getSpreadsheet()
  sheet; // properties of the selected sheet, import('./sheets-types.js').SheetProperties, or null for the spreadsheet's Sheets page
  fields; // import('./sheets-types.js').Field[]
  records; // Record[]
  settings; // the sheet's settings, stored in its developer metadata: import('./sheets-types.js').SheetSettings
  headerRow; // which row of the sheet holds the field names: import('./sheets-types.js').HeaderRow
  detectedHeaderRowIndex; // what header row detection picks for the sheet, ignoring any saved choice
  version; // the spreadsheet's Drive version (see sheets.getVersion()) when this was loaded, or null if unknown
  latestVersion; // the newest version seen since (by polling); differs from `version` if the spreadsheet has changed

  constructor({
    navState,
    spreadsheet,
    fields = [],
    records = [],
    settings = { metadataId: null, titleField: null, hiddenFields: [] },
    headerRow = { rowIndex: 0, metadataId: null },
    detectedHeaderRowIndex = 0,
    version = null,
  }) {
    if (!(navState instanceof NavState) || !navState.id) throw new TypeError('SheetContents: navState must be a NavState with an id');
    if (typeof spreadsheet?.properties?.title !== 'string' || !Array.isArray(spreadsheet.sheets)) {
      throw new TypeError('SheetContents: spreadsheet must have properties.title and sheets');
    }
    this.navState = navState.sheetHash();
    this.spreadsheet = spreadsheet;
    this.sheet = SheetContents.findSheet(spreadsheet, navState.gid);

    if (!this.sheet && (fields.length || records.length)) throw new Error('SheetContents: only a sheet has fields and records');
    if (!fields.every((f) => Number.isInteger(f.col) && f.col >= 0 && typeof f.name === 'string')) {
      throw new TypeError('SheetContents: fields must be { col: integer, name: string, id }[]');
    }
    if (new Set(fields.map((f) => f.col)).size !== fields.length) throw new Error('SheetContents: field columns must be unique');
    for (const index of [headerRow.rowIndex, detectedHeaderRowIndex]) {
      if (!Number.isInteger(index) || index < 0) throw new TypeError('SheetContents: row indexes must be integers >= 0');
    }
    for (const r of records) {
      if (!(r instanceof Record)) throw new TypeError('SheetContents: records must be Records');
      if (r.cells.length !== fields.length) throw new Error(`SheetContents: record ${r.id} doesn't have one cell per field`);
      if (r.rowIndex <= headerRow.rowIndex) throw new Error(`SheetContents: record ${r.id} isn't below the header row`);
    }
    if (new Set(records.map((r) => r.id)).size !== records.length) throw new Error('SheetContents: record IDs must be unique');

    Object.assign(this, { fields, records, settings, headerRow, detectedHeaderRowIndex, version, latestVersion: version });
  }

  /** Load the page's spreadsheet and (if `navState` has a `gid`) sheet. Pass `spreadsheet` to reuse already-loaded properties. */
  static async load(navState, spreadsheet = null) {
    // The version is read first, so a change made while loading shows up as newer than what was loaded.
    let version = await sheets.getVersion(navState.id);
    spreadsheet ??= await sheets.getSpreadsheet(navState.id);
    const sheet = SheetContents.findSheet(spreadsheet, navState.gid);
    const { wroteIds, ...loaded } = sheet ? await sheets.loadRecords(navState.id, sheet) : {};
    if (wroteIds) version = await sheets.getVersion(navState.id); // that was our own change
    return new SheetContents({ navState, spreadsheet, version, ...loaded });
  }

  /** The properties of the spreadsheet's sheet with ID `gid` (null if `gid` is). Throws if there's no such sheet. */
  static findSheet(spreadsheet, gid) {
    if (gid == null) return null;
    const sheet = spreadsheet.sheets.map((s) => s.properties).find((s) => String(s.sheetId) === gid);
    if (!sheet) throw new Error(`No sheet with gid=${gid} in this spreadsheet`);
    return sheet;
  }

  /**
   * Load everything again (e.g. after a write or when the spreadsheet changed elsewhere), including the
   * spreadsheet's properties, since its title and tabs may have changed. Records that haven't changed
   * are the same objects as in this one.
   */
  async reload() {
    const next = await SheetContents.load(this.navState);
    const old = new Map(this.records.map((r) => [r.id, r]));
    next.records = next.records.map((r) => (old.get(r.id)?.equals(r) ? old.get(r.id) : r));
    return next;
  }

  /** Whether the spreadsheet is known to have changed since this was loaded. */
  get isStale() {
    return this.latestVersion !== this.version;
  }

  /** Whether `other` (another load of the same sheet) has the same data as this, ignoring versions. */
  hasSameData(other) {
    const data = (l) => JSON.stringify([l.spreadsheet, l.fields, l.settings, l.headerRow, l.detectedHeaderRowIndex, l.records]);
    return data(this) === data(other);
  }

  get title() {
    return this.spreadsheet.properties.title;
  }

  /** The spreadsheet's sheets' properties, in tab order: `{ sheetId, title, index }[]`. */
  get allSheets() {
    return this.spreadsheet.sheets.map((s) => s.properties);
  }

  /** A sheet's position (from 1) among the spreadsheet's tabs. */
  sheetNumber(sheet) {
    return (sheet.index ?? 0) + 1; // Google may omit a zero index
  }

  /** The field whose value names each record, if the sheet has one set (see `sheets.setTitleField`). */
  get titleField() {
    return this.fields.find((f) => f.id && f.id === this.settings.titleField) ?? null;
  }

  /** The list view's columns: the fields not hidden, each with its index among all fields (`{ field, index }[]`). */
  get listColumns() {
    return this.fields.map((field, index) => ({ field, index })).filter(({ field }) => !this.isHidden(field));
  }

  /** The fields hidden from the list view. */
  get hiddenFields() {
    return this.fields.filter((f) => this.isHidden(f));
  }

  isHidden(field) {
    return !!field.id && this.settings.hiddenFields.includes(field.id);
  }

  /** A record's name: its title field's value, or '' if there's no title field (or it's empty). */
  recordName(record) {
    const titleIndex = this.fields.indexOf(this.titleField);
    return (titleIndex >= 0 && record.cells[titleIndex].value) || '';
  }

  /** A record's display title: its name, or its ID (as `#<id>`) if it has none. */
  recordTitle(record) {
    return this.recordName(record) || `#${record.id}`;
  }

  findRecord(id) {
    return this.records.find((r) => r.id === id) ?? null;
  }

  /** The records containing `query` (see `Record.matches`). */
  search(query) {
    return this.records.filter((r) => r.matches(query));
  }

  /** Cell values (`{ col, value }[]`, for sheets.js) for a new record's form `values` (`string[]`, parallel to the fields). */
  cellValues(values) {
    return this.fields.map((f, i) => ({ col: f.col, value: values[i] }));
  }
}
