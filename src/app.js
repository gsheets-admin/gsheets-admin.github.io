import Alpine from 'https://cdn.jsdelivr.net/npm/alpinejs@3.17.6/dist/module.esm.js';
import * as google from './google.js';
import * as sheets from './sheets.js';
import { LoadedSheet } from './loaded-sheet.js';
import { Record } from './record.js';
import { NEW_RECORD, NavState } from './nav-state.js';

Alpine.data('app', () => ({
  // ---- state mirrored from the URL hash ----
  // Replaced on navigation; `searchQuery` is also edited in place by the search box (and copied back to the URL).
  navState: new NavState(),

  // ---- what the page is showing ----
  // 'landing' | 'needs-config' | 'needs-sign-in' | 'needs-file-access' | 'loading' | 'error' | 'ready'
  phase: 'loading',
  errorMessage: null,
  successMessage: null,

  // ---- data loaded from Google Sheets ----
  loadedSheet: null, // LoadedSheet: the spreadsheet & sheet data last loaded, which may be for another page
  titleFieldInput: '', // the sheet settings form's title field (a field's `col`, or '' for none)
  headerRowInput: '', // the sheet settings form's header row number (from 1), while being edited
  recentSpreadsheets: [], // for the landing page: { name, hash }[]

  // ---- user input ----
  drafts: [], // form values for the current record: Draft[] (see record.js), parallel to `fields`
  isSaving: false,

  async init() {
    // Tab title: the open spreadsheet's name, or just the app name when none is open.
    Alpine.effect(() => {
      const name = this.navState.id && this.phase === 'ready' ? this.loadedSheet?.title : null;
      document.title = name ? `${name} - gsheets-admin` : 'gsheets-admin';
    });
    if (!google.isConfigured()) return (this.phase = 'needs-config');
    window.addEventListener('hashchange', () => this.syncWithUrlHash());
    try {
      await google.init();
    } catch (e) {
      return this.showError(e);
    }
    this.syncWithUrlHash();
  },

  // ---- navigation ----

  /** Update state from the URL hash, loading the sheet's data if a different sheet is selected. */
  async syncWithUrlHash() {
    try {
      this.navState = NavState.parse(location.hash);
    } catch (e) {
      return this.showError(e);
    }
    this.successMessage = null;
    if (!this.navState.id) {
      this.phase = 'landing';
      return this.loadRecentSpreadsheets();
    }
    if (!this.navState.sheetHash().equals(this.loadedSheet?.navState)) await this.loadSelectedSheet();
    else this.phase = 'ready'; // already loaded, e.g. when coming back from the landing page
    this.resetDraftValues();
  },

  /**
   * URL hash for a page within the current spreadsheet & sheet. With no arguments, that's the list
   * view; pass e.g. `{ recordId }` for a record's page.
   */
  hashFor({ gid = this.navState.gid, recordId, isEditing, searchQuery } = {}) {
    return new NavState({ id: this.navState.id, gid, recordId, isEditing, searchQuery }).toString();
  },

  /** Navigate without adding a history entry (e.g. after a write), updating state to match. */
  replaceUrlHash(hash) {
    history.replaceState(null, '', hash);
    this.navState = NavState.parse(hash);
  },

  /** Keep the search box's contents in the URL, without a history entry for every keystroke. */
  syncSearchQueryToUrl() {
    history.replaceState(null, '', this.hashFor({ searchQuery: this.navState.searchQuery }));
  },

  openPastedSpreadsheetUrl(url) {
    location.hash = NavState.fromGoogleSheetsUrl(url).toString();
  },

  // ---- page header ----

  /** Breadcrumbs for the current page within a sheet: `{ label, href }`, the last (current page) without an href. */
  get breadcrumbs() {
    const { title, sheet } = this.loadedSheet;
    const crumbs = [{ label: title, href: this.spreadsheetHash() }];
    if (sheet) crumbs.push({ label: sheet.title, href: this.hashFor() });
    if (this.isNewRecord) crumbs.push({ label: 'New record' });
    else if (this.currentRecord) {
      crumbs.push({ label: this.loadedSheet.recordTitle(this.currentRecord), href: this.hashFor({ recordId: this.navState.recordId }) });
      if (this.navState.isEditing) crumbs.push({ label: 'Edit' });
    }
    return crumbs.map((c, i) => (i === crumbs.length - 1 ? { label: c.label } : c));
  },

  get pageTitle() {
    if (this.isNewRecord) return 'New record';
    if (this.currentRecord) return this.loadedSheet.recordTitle(this.currentRecord);
    return this.loadedSheet.sheet?.title ?? this.loadedSheet.title;
  },

  /** Settings form: set the header row field back to what detection picks (saved only when the form is). */
  redetectHeaderRow() {
    this.headerRowInput = String(this.loadedSheet.detectedHeaderRowIndex + 1);
  },

  get hasSettingsChanges() {
    const { headerRow, titleField } = this.loadedSheet;
    return this.headerRowInput !== String(headerRow.rowIndex + 1) || this.titleFieldInput !== String(titleField?.col ?? '');
  },

  /** Set the settings form's inputs to the sheet's saved settings. */
  resetSettingsInputs() {
    this.headerRowInput = String(this.loadedSheet.headerRow.rowIndex + 1);
    this.titleFieldInput = String(this.loadedSheet.titleField?.col ?? '');
  },

  /** Save the sheet settings form: the header row (a row number from 1) and title field, whichever changed. */
  saveSettings() {
    const headerRowIndex = Number(this.headerRowInput) - 1;
    if (!Number.isInteger(headerRowIndex) || headerRowIndex < 0) return;
    const { sheet, fields, headerRow, settings } = this.loadedSheet;
    const headerChanged = headerRowIndex !== headerRow.rowIndex;
    const titleChanged = this.titleFieldInput !== String(this.loadedSheet.titleField?.col ?? '');
    const titleField = fields.find((f) => String(f.col) === this.titleFieldInput) ?? null;
    const messages = [];
    if (headerChanged) messages.push(`Row ${headerRowIndex + 1} is now the header row.`);
    if (titleChanged) messages.push(titleField ? `Records are now named by ${titleField.name}.` : 'Records are now named by their ID.');
    return this.writeAndRefresh(async () => {
      if (headerChanged) await sheets.setHeaderRow(this.navState.id, sheet, headerRowIndex, headerRow);
      if (titleChanged) await sheets.setTitleField(this.navState.id, sheet, titleField, settings);
      return this.hashFor({ searchQuery: this.navState.searchQuery });
    }, messages.join(' '));
  },

  /** Anchor the sheet settings popover just below its menu button (the popover itself is shown by the browser). */
  placeSettingsPopover(button) {
    const { left, bottom } = button.getBoundingClientRect();
    Object.assign(document.getElementById('sheet-settings').style, { inset: 'auto', top: `${bottom + 4}px`, left: `${left}px` });
  },

  // ---- loading & authorization ----

  async loadSelectedSheet() {
    if (!google.hasToken()) return (this.phase = 'needs-sign-in');
    this.phase = 'loading';
    try {
      this.loadedSheet = await LoadedSheet.load(this.navState);
      this.resetSettingsInputs();
      this.phase = 'ready';
    } catch (e) {
      // With the drive.file scope, a file the user hasn't picked for this app looks nonexistent.
      if (e.status === 403 || e.status === 404) this.phase = 'needs-file-access';
      else this.showError(e);
    }
  },

  /** Fill the landing page's recent-files list, if signed in. It's optional, so failures just leave it empty. */
  async loadRecentSpreadsheets() {
    if (!google.hasToken()) return (this.recentSpreadsheets = []);
    try {
      const files = await sheets.listRecentSpreadsheets();
      this.recentSpreadsheets = files.map((f) => ({ name: f.name, hash: new NavState({ id: f.id }).toString() }));
    } catch (e) {
      console.error(e);
      this.recentSpreadsheets = [];
    }
  },

  async signIn() {
    try {
      await google.authorize();
      this.loadedSheet = null;
      await this.syncWithUrlHash();
    } catch (e) {
      this.showError(e);
    }
  },

  /** Landing page: pick any spreadsheet in Google's Picker (signing in first if needed) and open it. */
  async chooseSpreadsheet() {
    try {
      if (!google.hasToken()) await google.authorize(); // called before any await, so the popup isn't blocked
      const id = await google.chooseSpreadsheet();
      if (id) location.hash = new NavState({ id }).toString();
      else await this.loadRecentSpreadsheets(); // we may have just signed in
    } catch (e) {
      this.showError(e);
    }
  },

  async requestFileAccess() {
    if (await google.pickFile(this.navState.id)) await this.syncWithUrlHash();
  },

  showError(e) {
    console.error(e);
    if (e.status === 401) return (this.phase = 'needs-sign-in');
    this.errorMessage = e.message;
    this.phase = 'error';
  },

  // ---- list view ----

  get matchingRecords() {
    return this.loadedSheet.search(this.navState.searchQuery);
  },

  get recordCountText() {
    const total = this.loadedSheet.records.length;
    const noun = total === 1 ? 'record' : 'records';
    const matching = this.matchingRecords.length;
    return matching === total ? `${total} ${noun}` : `${matching} of ${total} ${noun}`;
  },

  // ---- record pages ----

  get isNewRecord() {
    return this.navState.recordId === NEW_RECORD;
  },

  /** The existing record selected in the URL, or null (list view, new record, or not found). */
  get currentRecord() {
    return this.loadedSheet?.findRecord(this.navState.recordId) ?? null;
  },

  /** Whether the edit form differs from the current record (only meaningful for an existing record). */
  get hasUnsavedChanges() {
    return this.currentRecord?.differsFrom(this.drafts) ?? false;
  },

  resetDraftValues() {
    this.drafts = this.currentRecord?.drafts ?? (this.loadedSheet?.fields ?? []).map(() => ({ value: '', link: null }));
  },

  /** Whether the edit form can change the current record's `i`th cell (a new record's always can). */
  isEditable(i) {
    return !this.currentRecord || Record.isEditable(this.currentRecord.cells[i]);
  },

  /** Whether any of a cell's text links somewhere (that `cellLinkHref` allows). */
  hasLinks(cell) {
    return cell.segments.some((s) => this.cellLinkHref(s.link));
  },

  /** Why the edit form can't change the current record's `i`th cell, or null if it can. */
  readonlyReason(i) {
    const cell = this.currentRecord?.cells[i];
    if (cell?.formula) return 'Computed by a formula; edit it in Google Sheets.';
    if (cell?.smartChips) return 'Smart chip; edit it in Google Sheets.';
    if (cell?.richText) return 'Nontrivial formatting; edit in Google Sheets.';
    return null;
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

  /**
   * Run a write against the sheet, re-fetch records so the page reflects the sheet's new state, and
   * go to the page whose URL hash `write` returns.
   */
  async writeAndRefresh(write, successMessage) {
    this.isSaving = true;
    try {
      const nextHash = await write();
      this.loadedSheet = await this.loadedSheet.reload();
      this.resetSettingsInputs();
      this.replaceUrlHash(nextHash);
      this.resetDraftValues();
      this.successMessage = successMessage;
    } catch (e) {
      this.showError(e);
    } finally {
      this.isSaving = false;
    }
  },

  /** Save the form. For a new record, `addAnother` stays on a blank form afterwards, for entering several in a row. */
  async saveRecord({ addAnother = false } = {}) {
    const { sheet } = this.loadedSheet;
    if (this.isNewRecord) {
      const values = this.loadedSheet.cellWrites(this.drafts);
      await this.writeAndRefresh(async () => {
        const newRecordId = await sheets.createRecord(this.navState.id, sheet, values);
        return this.hashFor({ recordId: addAnother ? NEW_RECORD : newRecordId });
      }, 'Record created.');
      if (addAnother) this.$nextTick(() => document.querySelector('.fields input:not([readonly])')?.focus());
      return;
    }
    const changedValues = this.loadedSheet.cellWrites(this.drafts, this.currentRecord);
    return this.writeAndRefresh(async () => {
      await sheets.updateRecord(this.navState.id, sheet, this.navState.recordId, changedValues);
      return this.hashFor({ recordId: this.navState.recordId });
    }, 'Saved.');
  },

  deleteRecord() {
    if (!confirm('Delete this record? This deletes the whole row from the sheet.')) return;
    return this.writeAndRefresh(async () => {
      await sheets.deleteRecord(this.navState.id, this.loadedSheet.sheet, this.navState.recordId);
      return this.hashFor();
    }, 'Record deleted.');
  },
}));

Alpine.start();
