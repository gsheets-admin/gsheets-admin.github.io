import Alpine from 'https://cdn.jsdelivr.net/npm/alpinejs@3.17.6/dist/module.esm.js';
import * as google from './google.js';
import * as sheets from './sheets.js';
import { LoadedSheet } from './loaded-sheet.js';
import { NavState } from './nav-state.js';
import { includeViews } from './views/include.js';
import sheetSettings from './app/sheet-settings.js';
import records from './app/records.js';
import links from './app/links.js';
import './components/sheets-page.js';

// How often to check whether the spreadsheet has changed (see `checkForNewData`).
const POLL_INTERVAL_MS = 10_000;

/**
 * Merge objects' members into one, keeping getters as getters (unlike spread or `Object.assign`, which
 * would call them once and keep the value).
 */
const compose = (...parts) =>
  parts.reduce((merged, part) => Object.defineProperties(merged, Object.getOwnPropertyDescriptors(part)), {});

// The page's state and its navigation, loading and authorization; the rest is split by area into ./app/*.js.
Alpine.data('app', () => compose(sheetSettings, records, links, {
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
  recentSpreadsheets: [], // for the landing page: { name, hash }[]

  // ---- user input ----
  // (the forms' own inputs are in the parts below)
  isSaving: false,
  isRefreshing: false,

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
    setInterval(() => this.checkForNewData(), POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', () => this.checkForNewData());
    this.syncWithUrlHash();
  },

  // ---- new data from elsewhere ----

  /**
   * Ask Drive whether the spreadsheet has changed since it was loaded (a cheap request, unlike loading
   * it), and if so set `loadedSheet.isStale`, which shows a prompt to refresh. Doesn't check while the tab
   * is hidden, while saving, or once it already knows there's new data; errors are ignored (an expired
   * token will surface when the user next does something).
   */
  async checkForNewData() {
    const loaded = this.loadedSheet;
    if (document.hidden || this.phase !== 'ready' || !loaded || loaded.isStale || this.isSaving || this.isRefreshing || !google.hasToken()) return;
    try {
      const version = await sheets.getVersion(loaded.navState.id);
      if (loaded === this.loadedSheet && !this.isSaving) loaded.latestVersion = version;
    } catch (e) {
      console.warn('Checking for new data failed', e);
    }
  },

  /** Load the page's data again, on request. Only dismisses the prompt if nothing the app shows has changed. */
  async refresh() {
    this.isRefreshing = true;
    try {
      const next = await this.loadedSheet.reload();
      if (this.loadedSheet.hasSameData(next)) {
        Object.assign(this.loadedSheet, { version: next.version, latestVersion: next.version });
        return;
      }
      const fieldsChanged = next.fields.length !== this.loadedSheet.fields.length;
      this.loadedSheet = next;
      this.resetSettingsInputs();
      if (fieldsChanged) this.resetNewRecordValues(); // otherwise keep any half-filled new record form
    } catch (e) {
      this.showError(e);
    } finally {
      this.isRefreshing = false;
    }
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
    this.resetNewRecordValues();
  },

  /**
   * URL hash for a page within the current spreadsheet & sheet. With no arguments, that's the list
   * view; pass e.g. `{ recordId }` for a record's page.
   */
  hashFor({ gid = this.navState.gid, recordId, searchQuery } = {}) {
    return new NavState({ id: this.navState.id, gid, recordId, searchQuery }).toString();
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
    else if (this.currentRecord) crumbs.push({ label: this.loadedSheet.recordTitle(this.currentRecord) });
    return crumbs.map((c, i) => (i === crumbs.length - 1 ? { label: c.label } : c));
  },

  get pageTitle() {
    if (this.isNewRecord) return 'New record';
    if (this.currentRecord) return this.loadedSheet.recordTitle(this.currentRecord);
    return this.loadedSheet.sheet?.title ?? this.loadedSheet.title;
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
      this.resetNewRecordValues();
      this.successMessage = successMessage;
    } catch (e) {
      this.showError(e);
    } finally {
      this.isSaving = false;
    }
  },

}));

await includeViews(); // before Alpine looks at the page
Alpine.start();
