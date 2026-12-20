import * as sheets from './sheets.js';
import { NavState } from './nav-state.js';
import { Record } from './record.js';

/**
 * Everything loaded from Google Sheets for one page's spreadsheet and (optionally) sheet: the spreadsheet's
 * properties and, for a sheet, its fields, records and settings. Throws on construction if inconsistent.
 */
export class LoadedSheet {
  navState; // NavState of the spreadsheet / sheet this was loaded for (`id` and `gid` only)
  spreadsheet; // the spreadsheet's properties, from sheets.getSpreadsheet()
  sheet; // properties of the selected sheet, { sheetId, title, index }, or null for the spreadsheet's Sheets page
  fields; // sheets.Field[]
  records; // Record[]
  settings; // the sheet's settings, stored in its developer metadata: sheets.SheetSettings
  headerRow; // which row of the sheet holds the field names: sheets.HeaderRow
  detectedHeaderRowIndex; // what header row detection picks for the sheet, ignoring any saved choice

  constructor({
    navState,
    spreadsheet,
    fields = [],
    records = [],
    settings = { metadataId: null, titleField: null },
    headerRow = { rowIndex: 0, metadataId: null },
    detectedHeaderRowIndex = 0,
  }) {
    if (!(navState instanceof NavState) || !navState.id) throw new TypeError('LoadedSheet: navState must be a NavState with an id');
    if (typeof spreadsheet?.properties?.title !== 'string' || !Array.isArray(spreadsheet.sheets)) {
      throw new TypeError('LoadedSheet: spreadsheet must have properties.title and sheets');
    }
    this.navState = navState.sheetHash();
    this.spreadsheet = spreadsheet;
    this.sheet = LoadedSheet.findSheet(spreadsheet, navState.gid);

    if (!this.sheet && (fields.length || records.length)) throw new Error('LoadedSheet: only a sheet has fields and records');
    if (!fields.every((f) => Number.isInteger(f.col) && f.col >= 0 && typeof f.name === 'string')) {
      throw new TypeError('LoadedSheet: fields must be { col: integer, name: string, id }[]');
    }
    if (new Set(fields.map((f) => f.col)).size !== fields.length) throw new Error('LoadedSheet: field columns must be unique');
    for (const index of [headerRow.rowIndex, detectedHeaderRowIndex]) {
      if (!Number.isInteger(index) || index < 0) throw new TypeError('LoadedSheet: row indexes must be integers >= 0');
    }
    for (const r of records) {
      if (!(r instanceof Record)) throw new TypeError('LoadedSheet: records must be Records');
      if (r.cells.length !== fields.length) throw new Error(`LoadedSheet: record ${r.id} doesn't have one cell per field`);
      if (r.rowIndex <= headerRow.rowIndex) throw new Error(`LoadedSheet: record ${r.id} isn't below the header row`);
    }
    if (new Set(records.map((r) => r.id)).size !== records.length) throw new Error('LoadedSheet: record IDs must be unique');

    Object.assign(this, { fields, records, settings, headerRow, detectedHeaderRowIndex });
  }

  /** Load the page's spreadsheet and (if `navState` has a `gid`) sheet. Pass `spreadsheet` to reuse already-loaded properties. */
  static async load(navState, spreadsheet = null) {
    spreadsheet ??= await sheets.getSpreadsheet(navState.id);
    const sheet = LoadedSheet.findSheet(spreadsheet, navState.gid);
    const sheetData = sheet ? await sheets.loadRecords(navState.id, sheet) : {};
    return new LoadedSheet({ navState, spreadsheet, ...sheetData });
  }

  /** The properties of the spreadsheet's sheet with ID `gid` (null if `gid` is). Throws if there's no such sheet. */
  static findSheet(spreadsheet, gid) {
    if (gid == null) return null;
    const sheet = spreadsheet.sheets.map((s) => s.properties).find((s) => String(s.sheetId) === gid);
    if (!sheet) throw new Error(`No sheet with gid=${gid} in this spreadsheet`);
    return sheet;
  }

  /** Load the sheet's data again (e.g. after a write), keeping the spreadsheet's properties. */
  reload() {
    return LoadedSheet.load(this.navState, this.spreadsheet);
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

  /**
   * Cell writes (`{ col, value, format? }[]`, for sheets.js) to save form `drafts` (`Draft[]`, parallel to the
   * fields): all of them for a new record, or just the changed ones for an existing `record`. A cell
   * whose text is formatted all over (e.g. a whole-cell link) keeps that format, with the edited link.
   */
  cellWrites(drafts, record = null) {
    return this.fields.flatMap((f, i) => {
      const { value, link } = drafts[i];
      const cell = record?.cells[i];
      if (cell && value === cell.value && link === cell.link) return [];
      if (!cell?.link && !cell?.runFormat) return [{ col: f.col, value }];
      const { link: _, ...format } = cell.runFormat ?? {};
      const uri = link?.trim();
      if (uri) format.link = { uri };
      return [{ col: f.col, value: value || uri || '', format }]; // linked text can't be empty: show the URL, as Google Sheets does
    });
  }
}
