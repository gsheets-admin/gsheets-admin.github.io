// Links to pages in this app and in Google Sheets: part of the `app` component (see ../app.js).
import { NavState } from '../nav-state.js';

export default {
  /** Whether any of a cell's text links somewhere (that `cellLinkHref` allows). */
  hasLinks(cell) {
    return cell.segments.some((s) => this.cellLinkHref(s.link));
  },

  /**
   * Where a link in a cell goes: resolved against the spreadsheet's URL (Google Sheets' links to sheets
   * and ranges within the spreadsheet look like `#gid=123`), or null if it isn't a web, email or phone link.
   */
  cellLinkHref(link) {
    if (!link) return null;
    try {
      const url = new URL(link, this.googleSheetsSpreadsheetUrl());
      return ['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  },

  /** Link to the sheet in Google Sheets' own UI, highlighting the record's row if given. */
  googleSheetsUrl(record) {
    const base = this.googleSheetsSheetUrl(this.navState.gid);
    return record ? `${base}&range=${record.rowIndex + 1}:${record.rowIndex + 1}` : base;
  },

  googleSheetsSheetUrl(gid) {
    return `${this.googleSheetsSpreadsheetUrl()}#gid=${gid}`;
  },

  googleSheetsSpreadsheetUrl() {
    return `https://docs.google.com/spreadsheets/d/${this.navState.id}/edit`;
  },

  /**
   * The spreadsheet's ID shortened for display, like a short git hash: its first 10 characters (as long as
   * a typical sheet or record ID; 60 bits of a random ID, so effectively unique) followed by an ellipsis.
   */
  get shortSpreadsheetId() {
    return this.navState.id.length > 10 ? `${this.navState.id.slice(0, 10)}…` : this.navState.id;
  },

  /** URL hash for the spreadsheet's Sheets page. */
  spreadsheetHash() {
    return new NavState({ id: this.navState.id }).toString();
  },
};
