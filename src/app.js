import Alpine from 'https://cdn.jsdelivr.net/npm/alpinejs@3.17.6/dist/module.esm.js';
import * as google from './google.js';
import * as sheets from './sheets.js';

// All navigation state lives in the URL hash, as a path plus optional query:
//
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
  sheet: null, // properties of the selected sheet: { sheetId, title }
  fields: [],
  records: [],
  recentSpreadsheets: [], // for the landing page: { name, hash }[]

  // ---- user input ----
  draftValues: [], // form values for the current record, parallel to `fields`
  isSaving: false,

  async init() {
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

  // ---- loading & authorization ----

  async loadSelectedSheet() {
    if (!google.hasToken()) return (this.phase = 'needs-sign-in');
    this.phase = 'loading';
    try {
      this.spreadsheet = await sheets.getSpreadsheet(this.id);
      const allSheets = this.spreadsheet.sheets.map((s) => s.properties);
      this.sheet = this.gid == null ? allSheets[0] : allSheets.find((s) => String(s.sheetId) === this.gid);
      if (!this.sheet) throw new Error(`No sheet with gid=${this.gid} in this spreadsheet`);
      if (this.gid == null) {
        this.gid = String(this.sheet.sheetId);
        history.replaceState(null, '', this.hashFor({ searchQuery: this.searchQuery }));
      }
      await this.fetchRecords();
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
    const base = `https://docs.google.com/spreadsheets/d/${this.id}/edit#gid=${this.gid}`;
    return record ? `${base}&range=${record.rowIndex + 1}:${record.rowIndex + 1}` : base;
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

  saveRecord() {
    const values = this.fields.map((f, i) => ({ col: f.col, value: this.draftValues[i] }));
    if (this.isNewRecord) {
      return this.writeAndRefresh(async () => {
        const newRecordId = await sheets.createRecord(this.id, this.sheet, values);
        return this.hashFor({ recordId: newRecordId });
      }, 'Record created.');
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
