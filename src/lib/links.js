// Links to pages in this app and in Google Sheets, and to what a cell's text links to.
import { NavState } from './nav-state.js';

export const spreadsheetUrl = (id) => `https://docs.google.com/spreadsheets/d/${id}/edit`;

export const sheetUrl = (id, gid) => `${spreadsheetUrl(id)}#gid=${gid}`;

/** Link to a record's row in Google Sheets' own UI, highlighting it. */
export const rowUrl = (id, gid, record) => `${sheetUrl(id, gid)}&range=${record.rowIndex + 1}:${record.rowIndex + 1}`;

/** URL hash for the spreadsheet's Sheets page. */
export const spreadsheetHash = (id) => new NavState({ id }).toString();

/** URL hash for a sheet's list view (`gid` a string). */
export const sheetHash = (id, gid) => new NavState({ id, gid }).toString();

/**
 * URL hash for a page within the current spreadsheet & sheet. With no options, that's the list view; pass
 * e.g. `{ recordId }` for a record's page.
 */
export function hashFor(navState, { gid = navState.gid, recordId, searchQuery } = {}) {
  return new NavState({ id: navState.id, gid, recordId, searchQuery }).toString();
}

/**
 * Where a link in a cell goes: resolved against the spreadsheet's URL (Google Sheets' links to sheets
 * and ranges within the spreadsheet look like `#gid=123`), or null if it isn't a web, email or phone link.
 */
export function cellLinkHref(link, spreadsheetId) {
  if (!link) return null;
  try {
    const url = new URL(link, spreadsheetUrl(spreadsheetId));
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/** Whether any of a cell's text links somewhere (that `cellLinkHref` allows). */
export const hasLinks = (cell, spreadsheetId) => cell.segments.some((s) => cellLinkHref(s.link, spreadsheetId));
