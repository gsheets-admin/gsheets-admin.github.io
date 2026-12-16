import Alpine from 'https://cdn.jsdelivr.net/npm/alpinejs@3.17.6/dist/module.esm.js';
import * as google from './google.js';
import * as sheets from './sheets.js';

// All navigation state lives in the URL hash, as a path plus optional query:
//
//   #/<id>                           list of the spreadsheet's sheets
//   #/<id>/<gid>                     list of records in a sheet   (?q=<search> filters it)
//   #/<id>/<gid>/<recordId>          view a record
//   #/<id>/<gid>/<recordId>/edit     edit a record
//   #/<id>/<gid>/new                 create a record
//
// `id` is the spreadsheet ID and `gid` the sheet ID, as in Google Sheets' own URLs.
const NEW_RECORD = 'new';
const EDIT = 'edit';

function parseUrlHash() {
  const url = new URL(location.hash.slice(1) || '/', 'https://placeholder'); // URL() just needs some base
  const [id, gid, recordId, action] = url.pathname.split('/').slice(1).map(decodeURIComponent);
  return {
    id: id || null,
    gid: gid || null,
    recordId: recordId || null,
    isEditing: action === EDIT,
    searchQuery: url.searchParams.get('q') ?? '',
  };
}

function buildUrlHash({ id, gid, recordId, isEditing, searchQuery }) {
  const path = [];
  for (const segment of [id, gid, recordId, isEditing && EDIT]) {
    if (!segment) break; // segments are positional, so stop at the first missing one
    path.push(encodeURIComponent(segment));
  }
  const query = searchQuery ? `?${new URLSearchParams({ q: searchQuery })}` : '';
  return `#/${path.join('/')}${query}`;
}

Alpine.data('app', () => ({
  // ---- state mirrored from the URL hash ----
  id: null,
  gid: null,
  recordId: null, // a record id, NEW_RECORD, or null for the list view
  isEditing: false, // whether an existing record is shown as an edit form rather than read-only
  searchQuery: '', // filters the list view

  // ---- what the page is showing ----
  // 'landing' | 'needs-config' | 'needs-sign-in' | 'needs-file-access' | 'loading' | 'error' | 'ready'
  phase: 'loading',
  errorMessage: null,
  successMessage: null,

  // ---- data loaded from Google Sheets ----
  loadedSheetKey: null, // `${id}/${gid}` (spreadsheet id / sheet id) of the data currently in `fields`/`records`
  spreadsheet: null,
  sheet: null, // properties of the selected sheet: { sheetId, title, index }
  fields: [],
  records: [],
  settings: { metadataId: null, titleField: null }, // the sheet's settings, stored in its developer metadata
  headerRow: { rowIndex: 0, metadataId: null }, // which row of the sheet holds the field names
  titleFieldInput: '', // the sheet settings form's title field (a field's `col`, or '' for none)
  headerRowInput: '', // the sheet settings form's header row number (from 1), while being edited
  recentSpreadsheets: [], // for the landing page: { name, hash }[]

  // ---- user input ----
  draftValues: [], // form values for the current record, parallel to `fields`
  detectedHeaderRowIndex: 0, // what header row detection picks for the sheet as loaded, ignoring any saved choice
  isSaving: false,
  copiedKey: null, // briefly identifies the copy button just used, to show it worked
  isNewTabModifierHeld: false, // Cmd/Ctrl is down, so `copyOrOpen` buttons will open rather than copy

  async init() {
    // Track Cmd/Ctrl, so `copyOrOpen` buttons can show which action a click will do. Pointer moves
    // catch a key pressed while the page wasn't focused; blur catches one released elsewhere.
    const trackModifier = (e) => (this.isNewTabModifierHeld = e.metaKey || e.ctrlKey);
    for (const type of ['keydown', 'keyup', 'pointermove']) window.addEventListener(type, trackModifier);
    window.addEventListener('blur', () => (this.isNewTabModifierHeld = false));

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
    Object.assign(this, parseUrlHash());
    this.successMessage = null;
    if (!this.id) {
      this.phase = 'landing';
      return this.loadRecentSpreadsheets();
    }
    if (`${this.id}/${this.gid}` !== this.loadedSheetKey) await this.loadSelectedSheet();
    else this.phase = 'ready'; // already loaded, e.g. when coming back from the landing page
    this.resetDraftValues();
  },

  /**
   * URL hash for a page within the current spreadsheet & sheet. With no arguments, that's the list
   * view; pass e.g. `{ recordId }` for a record's page.
   */
  hashFor({ gid = this.gid, recordId, isEditing, searchQuery } = {}) {
    return buildUrlHash({ id: this.id, gid, recordId, isEditing, searchQuery });
  },

  /** Navigate without adding a history entry (e.g. after a write), updating state to match. */
  replaceUrlHash(hash) {
    history.replaceState(null, '', hash);
    Object.assign(this, parseUrlHash());
  },

  /** Keep the search box's contents in the URL, without a history entry for every keystroke. */
  syncSearchQueryToUrl() {
    history.replaceState(null, '', this.hashFor({ searchQuery: this.searchQuery }));
  },

  openPastedSpreadsheetUrl(url) {
    const id = url.match(/\/spreadsheets\/d\/([\w-]+)/)?.[1] ?? url.trim();
    const gid = url.match(/[#&?]gid=(\d+)/)?.[1];
    location.hash = buildUrlHash({ id, gid });
  },

  // ---- page header ----

  /** Breadcrumbs for the current page within a sheet: `{ label, href }`, the last (current page) without an href. */
  get breadcrumbs() {
    const crumbs = [{ label: this.spreadsheet.properties.title, href: this.spreadsheetHash() }];
    if (this.sheet) crumbs.push({ label: this.sheet.title, href: this.hashFor() });
    if (this.isNewRecord) crumbs.push({ label: 'New record' });
    else if (this.currentRecord) {
      crumbs.push({ label: this.recordTitle(this.currentRecord), href: this.hashFor({ recordId: this.recordId }) });
      if (this.isEditing) crumbs.push({ label: 'Edit' });
    }
    return crumbs.map((c, i) => (i === crumbs.length - 1 ? { label: c.label } : c));
  },

  get pageTitle() {
    if (this.isNewRecord) return 'New record';
    if (this.currentRecord) return this.recordTitle(this.currentRecord);
    return this.sheet?.title ?? this.spreadsheet.properties.title;
  },

  /** The spreadsheet's sheets' properties, in tab order: `{ sheetId, title, index }[]`. */
  get allSheets() {
    return this.spreadsheet.sheets.map((s) => s.properties);
  },

  /** A sheet's position (from 1) among the spreadsheet's tabs. */
  sheetNumber(sheet) {
    return (sheet.index ?? 0) + 1; // Google may omit a zero index
  },

  /** The field whose value names each record, if the sheet has one set (see `setTitleField`). */
  get titleField() {
    return this.fields.find((f) => f.id && f.id === this.settings.titleField) ?? null;
  },

  /** A record's name: its title field's value, or '' if there's no title field (or it's empty). */
  recordName(record) {
    const titleIndex = this.fields.indexOf(this.titleField);
    return (titleIndex >= 0 && record.cells[titleIndex].value) || '';
  },

  /** A record's display title: its name, or its ID (as `#<id>`) if it has none. */
  recordTitle(record) {
    return this.recordName(record) || `#${record.id}`;
  },

  /** Settings form: set the header row field back to what detection picks (saved only when the form is). */
  redetectHeaderRow() {
    this.headerRowInput = String(this.detectedHeaderRowIndex + 1);
  },

  get hasSettingsChanges() {
    return this.headerRowInput !== String(this.headerRow.rowIndex + 1) || this.titleFieldInput !== String(this.titleField?.col ?? '');
  },

  /** Save the sheet settings form: the header row (a row number from 1) and title field, whichever changed. */
  saveSettings() {
    const headerRowIndex = Number(this.headerRowInput) - 1;
    if (!Number.isInteger(headerRowIndex) || headerRowIndex < 0) return;
    const headerChanged = headerRowIndex !== this.headerRow.rowIndex;
    const titleChanged = this.titleFieldInput !== String(this.titleField?.col ?? '');
    const titleField = this.fields.find((f) => String(f.col) === this.titleFieldInput) ?? null;
    const messages = [];
    if (headerChanged) messages.push(`Row ${headerRowIndex + 1} is now the header row.`);
    if (titleChanged) messages.push(titleField ? `Records are now named by ${titleField.name}.` : 'Records are now named by their ID.');
    return this.writeAndRefresh(async () => {
      if (headerChanged) await sheets.setHeaderRow(this.id, this.sheet, headerRowIndex, this.headerRow);
      if (titleChanged) await sheets.setTitleField(this.id, this.sheet, titleField, this.settings);
      return this.hashFor({ searchQuery: this.searchQuery });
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
      this.spreadsheet = await sheets.getSpreadsheet(this.id);
      if (this.gid == null) {
        // The Sheets page: just the spreadsheet's list of sheets.
        Object.assign(this, { sheet: null, fields: [], records: [] });
      } else {
        this.sheet = this.allSheets.find((s) => String(s.sheetId) === this.gid);
        if (!this.sheet) throw new Error(`No sheet with gid=${this.gid} in this spreadsheet`);
        await this.fetchRecords();
      }
      this.loadedSheetKey = `${this.id}/${this.gid}`;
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
      this.recentSpreadsheets = files.map((f) => ({ name: f.name, hash: buildUrlHash({ id: f.id }) }));
    } catch (e) {
      console.error(e);
      this.recentSpreadsheets = [];
    }
  },

  async fetchRecords() {
    Object.assign(this, await sheets.loadRecords(this.id, this.sheet));
    this.headerRowInput = String(this.headerRow.rowIndex + 1);
    this.titleFieldInput = String(this.titleField?.col ?? '');
  },

  async signIn() {
    try {
      await google.authorize();
      this.loadedSheetKey = null;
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
      if (id) location.hash = buildUrlHash({ id });
      else await this.loadRecentSpreadsheets(); // we may have just signed in
    } catch (e) {
      this.showError(e);
    }
  },

  async requestFileAccess() {
    if (await google.pickFile(this.id)) await this.syncWithUrlHash();
  },

  showError(e) {
    console.error(e);
    if (e.status === 401) return (this.phase = 'needs-sign-in');
    this.errorMessage = e.message;
    this.phase = 'error';
  },

  // ---- list view ----

  get matchingRecords() {
    const q = this.searchQuery.trim().toLowerCase();
    if (!q) return this.records;
    return this.records.filter((r) => r.cells.some((c) => c.value.toLowerCase().includes(q)));
  },

  get recordCountText() {
    const total = this.records.length;
    const noun = total === 1 ? 'record' : 'records';
    const matching = this.matchingRecords.length;
    return matching === total ? `${total} ${noun}` : `${matching} of ${total} ${noun}`;
  },

  /** The absolute URL for a page's hash (e.g. a record's), to paste into a chat or a doc. */
  absoluteUrl(hash) {
    return new URL(hash, location.href).href;
  },

  /** A copy button's label: `label`, or "Copied!" just after it was used. */
  copyLabel(key, label) {
    return this.copiedKey === key ? 'Copied!' : label;
  },

  /** The modifier key that opens links in a new tab: Cmd on Apple platforms, Ctrl elsewhere. */
  newTabModifier: /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl',

  /** Copy `url`; or, if Cmd/Ctrl is held (as when clicking a link to open it in a new tab), open it in a new tab. */
  copyOrOpen(event, url, key) {
    if (event.metaKey || event.ctrlKey) return void window.open(url, '_blank', 'noopener');
    return this.copyToClipboard(url, key);
  },

  /** Copy `text`, then mark the button identified by `key` as copied for a moment. */
  async copyToClipboard(text, key) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      return console.error(e);
    }
    this.copiedKey = key;
    setTimeout(() => {
      if (this.copiedKey === key) this.copiedKey = null;
    }, 2000);
  },

  // ---- record pages ----

  get isNewRecord() {
    return this.recordId === NEW_RECORD;
  },

  /** The existing record selected in the URL, or null (list view, new record, or not found). */
  get currentRecord() {
    return this.records.find((r) => r.id === this.recordId) ?? null;
  },

  get hasUnsavedChanges() {
    return this.draftValues.some((v, i) => v !== (this.currentRecord?.cells[i].value ?? ''));
  },

  resetDraftValues() {
    this.draftValues = this.fields.map((_, i) => this.currentRecord?.cells[i].value ?? '');
  },

  /** Link to the sheet in Google Sheets' own UI, highlighting the record's row if given. */
  googleSheetsUrl(record) {
    const base = this.googleSheetsSheetUrl(this.gid);
    return record ? `${base}&range=${record.rowIndex + 1}:${record.rowIndex + 1}` : base;
  },

  googleSheetsSheetUrl(gid) {
    return `${this.googleSheetsSpreadsheetUrl()}#gid=${gid}`;
  },

  googleSheetsSpreadsheetUrl() {
    return `https://docs.google.com/spreadsheets/d/${this.id}/edit`;
  },

  /**
   * The spreadsheet's ID shortened for display, like a short git hash: its first 10 characters (as long as
   * a typical sheet or record ID; 60 bits of a random ID, so effectively unique) followed by an ellipsis.
   */
  get shortSpreadsheetId() {
    return this.id.length > 10 ? `${this.id.slice(0, 10)}…` : this.id;
  },

  /** URL hash for the spreadsheet's Sheets page. */
  spreadsheetHash() {
    return buildUrlHash({ id: this.id });
  },

  /**
   * Run a write against the sheet, re-fetch records so the page reflects the sheet's new state, and
   * go to the page whose URL hash `write` returns.
   */
  async writeAndRefresh(write, successMessage) {
    this.isSaving = true;
    try {
      const nextHash = await write();
      await this.fetchRecords();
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
    const values = this.fields.map((f, i) => ({ col: f.col, value: this.draftValues[i] }));
    if (this.isNewRecord) {
      await this.writeAndRefresh(async () => {
        const newRecordId = await sheets.createRecord(this.id, this.sheet, values);
        return this.hashFor({ recordId: addAnother ? NEW_RECORD : newRecordId });
      }, 'Record created.');
      if (addAnother) this.$nextTick(() => document.querySelector('.fields input:not([readonly])')?.focus());
      return;
    }
    const changedValues = values.filter((_, i) => this.draftValues[i] !== this.currentRecord.cells[i].value);
    return this.writeAndRefresh(async () => {
      await sheets.updateRecord(this.id, this.sheet, this.recordId, changedValues);
      return this.hashFor({ recordId: this.recordId });
    }, 'Saved.');
  },

  deleteRecord() {
    if (!confirm('Delete this record? This deletes the whole row from the sheet.')) return;
    return this.writeAndRefresh(async () => {
      await sheets.deleteRecord(this.id, this.sheet, this.recordId);
      return this.hashFor();
    }, 'Record deleted.');
  },
}));

Alpine.start();
