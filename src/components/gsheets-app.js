import { LitElement, html, nothing } from 'lit';
import * as google from '../google.js';
import * as sheets from '../sheets.js';
import { LoadedSheet } from '../loaded-sheet.js';
import { NEW_RECORD, NavState } from '../nav-state.js';
import { hashFor, spreadsheetHash } from '../links.js';
import * as status from './status-screens.js';
import './landing-page.js';
import './page-title.js';
import './sheets-page.js';
import './list-view.js';
import './record-pages.js';

// How often to check whether the spreadsheet has changed (see `checkForNewData`).
const POLL_INTERVAL_MS = 10_000;

/**
 * The app: the page's header and footer, and whichever screen the URL hash and sign-in state call for. It
 * owns all the state, loading and writing; the components it renders are given data as properties and tell
 * it what the user did with events. Renders into the light DOM, so the page's CSS applies.
 */
export class GsheetsApp extends LitElement {
  static properties = {
    // The URL hash's state. Replaced on navigation, and when the search box changes.
    navState: { state: true },
    // What the page is showing:
    // 'landing' | 'needs-config' | 'needs-sign-in' | 'needs-file-access' | 'loading' | 'error' | 'ready'
    phase: { state: true },
    errorMessage: { state: true },
    successMessage: { state: true },
    // The spreadsheet & sheet data last loaded (which may be for another page); changes in place when
    // `checkForNewData` finds a newer version, so that calls `requestUpdate()`.
    loadedSheet: { state: true },
    recentSpreadsheets: { state: true }, // for the landing page: { name, hash }[]
    isSaving: { state: true },
    isRefreshing: { state: true },
    newRecordKey: { state: true }, // changed to blank the new record form
  };

  constructor() {
    super();
    Object.assign(this, {
      navState: new NavState(),
      phase: 'loading',
      errorMessage: null,
      successMessage: null,
      loadedSheet: null,
      recentSpreadsheets: [],
      isSaving: false,
      isRefreshing: false,
      newRecordKey: 0,
    });
    this.addEventListener('search', (e) => this.search(e.detail));
    this.addEventListener('save', (e) => this.saveSettings(e.detail));
    this.addEventListener('hide-column', (e) => this.hideColumn(e.detail));
    this.addEventListener('create-record', (e) => this.createRecord(e.detail));
    this.addEventListener('choose-spreadsheet', () => this.chooseSpreadsheet());
    this.addEventListener('open-url', (e) => (location.hash = NavState.fromGoogleSheetsUrl(e.detail).toString()));
  }

  createRenderRoot() {
    return this;
  }

  async connectedCallback() {
    super.connectedCallback();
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
  }

  // ---- derived state ----

  get isNewRecord() {
    return this.navState.recordId === NEW_RECORD;
  }

  /** The existing record selected in the URL, or null (list view, new record, or not found). */
  get currentRecord() {
    return this.loadedSheet?.findRecord(this.navState.recordId) ?? null;
  }

  /** Breadcrumbs for the current page within a sheet: `{ label, href }`, the last (current page) without an href. */
  get breadcrumbs() {
    const { title, sheet } = this.loadedSheet;
    const crumbs = [{ label: title, href: spreadsheetHash(this.navState.id) }];
    if (sheet) crumbs.push({ label: sheet.title, href: hashFor(this.navState) });
    if (this.isNewRecord) crumbs.push({ label: 'New record' });
    else if (this.currentRecord) crumbs.push({ label: this.loadedSheet.recordTitle(this.currentRecord) });
    return crumbs.map((c, i) => (i === crumbs.length - 1 ? { label: c.label } : c));
  }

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
      if (loaded === this.loadedSheet && !this.isSaving) {
        loaded.latestVersion = version;
        this.requestUpdate();
      }
    } catch (e) {
      console.warn('Checking for new data failed', e);
    }
  }

  /** Load the page's data again, on request. Only dismisses the prompt if nothing the app shows has changed. */
  async refresh() {
    this.isRefreshing = true;
    try {
      const next = await this.loadedSheet.reload();
      if (this.loadedSheet.hasSameData(next)) {
        Object.assign(this.loadedSheet, { version: next.version, latestVersion: next.version });
        this.requestUpdate();
        return;
      }
      const fieldsChanged = next.fields.length !== this.loadedSheet.fields.length;
      this.loadedSheet = next;
      if (fieldsChanged) this.newRecordKey++; // otherwise keep any half-filled new record form
    } catch (e) {
      this.showError(e);
    } finally {
      this.isRefreshing = false;
    }
  }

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
    this.newRecordKey++;
  }

  /** Navigate without adding a history entry (e.g. after a write), updating state to match. */
  replaceUrlHash(hash) {
    history.replaceState(null, '', hash);
    this.navState = NavState.parse(hash);
  }

  /** Keep the search box's contents in the URL, without a history entry for every keystroke. */
  search(searchQuery) {
    this.navState = new NavState({ ...this.navState, searchQuery });
    history.replaceState(null, '', this.navState.toString());
  }

  // ---- loading & authorization ----

  async loadSelectedSheet() {
    if (!google.hasToken()) return (this.phase = 'needs-sign-in');
    this.phase = 'loading';
    try {
      this.loadedSheet = await LoadedSheet.load(this.navState);
      this.phase = 'ready';
    } catch (e) {
      // With the drive.file scope, a file the user hasn't picked for this app looks nonexistent.
      if (e.status === 403 || e.status === 404) this.phase = 'needs-file-access';
      else this.showError(e);
    }
  }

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
  }

  async signIn() {
    try {
      await google.authorize();
      this.loadedSheet = null;
      await this.syncWithUrlHash();
    } catch (e) {
      this.showError(e);
    }
  }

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
  }

  async requestFileAccess() {
    if (await google.pickFile(this.navState.id)) await this.syncWithUrlHash();
  }

  showError(e) {
    console.error(e);
    if (e.status === 401) return (this.phase = 'needs-sign-in');
    this.errorMessage = e.message;
    this.phase = 'error';
  }

  // ---- writing ----

  /**
   * Run a write against the sheet, re-fetch records so the page reflects the sheet's new state, and
   * go to the page whose URL hash `write` returns.
   */
  async writeAndRefresh(write, successMessage) {
    this.isSaving = true;
    try {
      const nextHash = await write();
      this.loadedSheet = await this.loadedSheet.reload();
      this.replaceUrlHash(nextHash);
      this.newRecordKey++;
      this.successMessage = successMessage;
    } catch (e) {
      this.showError(e);
    } finally {
      this.isSaving = false;
    }
  }

  /**
   * Write the changes from the sheet settings form: the header row (a row number from 1), title field and
   * hidden columns, whichever changed.
   */
  saveSettings({ headerRowIndex, titleField, hiddenFields, headerChanged, titleChanged, hiddenChanged }) {
    const { sheet, headerRow, settings } = this.loadedSheet;
    const messages = [];
    if (headerChanged) messages.push(`Row ${headerRowIndex + 1} is now the header row.`);
    if (titleChanged) messages.push(titleField ? `Records are now named by ${titleField.name}.` : 'Records are now named by their ID.');
    if (hiddenChanged) messages.push('Columns shown in the list updated.');
    return this.writeAndRefresh(async () => {
      if (headerChanged) await sheets.setHeaderRow(this.navState.id, sheet, headerRowIndex, headerRow);
      const changes = {};
      if (titleChanged) changes.titleField = titleField;
      if (hiddenChanged) changes.hiddenFields = hiddenFields;
      if (titleChanged || hiddenChanged) await sheets.setSheetSettings(this.navState.id, sheet, settings, changes);
      return hashFor(this.navState, { searchQuery: this.navState.searchQuery });
    }, messages.join(' '));
  }

  /** List view: hide a column from the list, remembered in the sheet. */
  hideColumn(field) {
    const { sheet, settings } = this.loadedSheet;
    const hiddenFields = [...this.loadedSheet.hiddenFields, field];
    return this.writeAndRefresh(async () => {
      await sheets.setSheetSettings(this.navState.id, sheet, settings, { hiddenFields });
      return hashFor(this.navState, { searchQuery: this.navState.searchQuery });
    }, `Column ${field.name} is now hidden from the list.`);
  }

  /** Create a record from the new record form. `addAnother` stays on a blank form afterwards, for entering several in a row. */
  async createRecord({ values: inputs, addAnother = false }) {
    const values = this.loadedSheet.cellValues(inputs);
    await this.writeAndRefresh(async () => {
      const newRecordId = await sheets.createRecord(this.navState.id, this.loadedSheet.sheet, values);
      return hashFor(this.navState, { recordId: addAnother ? NEW_RECORD : newRecordId });
    }, 'Record created.');
    if (addAnother) {
      await this.updateComplete;
      const form = this.querySelector('new-record-form');
      await form?.updateComplete;
      form?.querySelector('.fields input')?.focus();
    }
  }

  // ---- rendering ----

  updated() {
    // Tab title: the open spreadsheet's name, or just the app name when none is open.
    const name = this.navState.id && this.phase === 'ready' ? this.loadedSheet?.title : null;
    document.title = name ? `${name} - gsheets-admin` : 'gsheets-admin';
  }

  /** What the page shows besides its header: a status screen, or (once loaded) the page's title and content. */
  renderScreen() {
    switch (this.phase) {
      case 'landing':
        return html`<landing-page .recentSpreadsheets=${this.recentSpreadsheets}></landing-page>`;
      case 'needs-config':
        return status.needsConfig();
      case 'needs-sign-in':
        return status.needsSignIn({ onSignIn: () => this.signIn() });
      case 'needs-file-access':
        return status.needsFileAccess({ onSelect: () => this.requestFileAccess() });
      case 'loading':
        return status.loading();
      case 'error':
        return status.failed({ message: this.errorMessage });
      default:
        return nothing;
    }
  }

  renderContent() {
    const { loadedSheet, navState, isSaving, currentRecord } = this;
    if (!loadedSheet.sheet) return html`<sheets-page .loadedSheet=${loadedSheet} .spreadsheetId=${navState.id}></sheets-page>`;
    if (!navState.recordId) {
      return html`<list-view .loadedSheet=${loadedSheet} .navState=${navState} .isSaving=${isSaving}></list-view>`;
    }
    if (this.isNewRecord) {
      return html`<new-record-form .loadedSheet=${loadedSheet} .navState=${navState} .isSaving=${isSaving} .resetKey=${this.newRecordKey}></new-record-form>`;
    }
    if (currentRecord) {
      return html`<record-view .loadedSheet=${loadedSheet} .navState=${navState} .record=${currentRecord}></record-view>`;
    }
    return html`
      <article>
        <header><strong>Record not found</strong></header>
        It may have been deleted. <a href=${hashFor(navState)}>Back to all records</a>
      </article>
    `;
  }

  render() {
    const ready = this.phase === 'ready';
    return html`
      <header class="container site-header">
        <a href="#" class="brand" aria-label="gsheets-admin" title="gsheets-admin"><img src="images/gsheets-admin.svg" alt="" width="24" height="24" /></a>
        ${ready
          ? html`
              <nav aria-label="breadcrumb">
                <ul>
                  ${this.breadcrumbs.map((c) => html`<li>${c.href ? html`<a href=${c.href}>${c.label}</a>` : html`<span>${c.label}</span>`}</li>`)}
                </ul>
              </nav>
            `
          : nothing}
        <!-- Off to the side in the page header, so it neither draws the eye nor shifts the page's content. -->
        ${ready && this.loadedSheet.isStale
          ? html`
              <small class="new-data" role="status">
                Spreadsheet has been updated.
                <button type="button" class="linklike" ?disabled=${this.isRefreshing} @click=${() => this.refresh()}>Refresh</button>
              </small>
            `
          : nothing}
      </header>

      <main class="container">
        ${this.renderScreen()}
        ${ready
          ? html`<page-title .loadedSheet=${this.loadedSheet} .navState=${this.navState} .currentRecord=${this.currentRecord}></page-title>`
          : nothing}
        ${this.successMessage ? html`<p class="notice">${this.successMessage}</p>` : nothing}
        ${ready ? this.renderContent() : nothing}
      </main>

      <footer class="container site-footer">
        <small><a href="https://github.com/gsheets-admin/gsheets-admin.github.io" target="_blank" rel="noopener">gsheets-admin on GitHub</a></small>
      </footer>
    `;
  }
}

customElements.define('gsheets-app', GsheetsApp);
