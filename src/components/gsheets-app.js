import { html, nothing } from 'lit';
import { LightElement } from '../dom/light-element.js';
import * as google from '../data/google/index.js';
import { SheetContents } from '../data/sheets/contents.js';
import { NEW_RECORD, NavState } from '../lib/nav-state.js';
import { hashFor, spreadsheetHash } from '../lib/links.js';
import { Authorization } from '../controllers/authorization.js';
import { NewDataWatcher } from '../controllers/new-data-watcher.js';
import { SheetWrites } from '../controllers/sheet-writes.js';
import * as status from './status-screens.js';
import './app-header.js';
import './landing-page.js';
import './page-title.js';
import './sheets-page.js';
import './list-view.js';
import './new-record-form.js';
import './record-view.js';

/**
 * The app: the page's header and footer, and whichever screen the URL hash and sign-in state call for. It
 * owns the state and navigation; the components it renders are given data as properties and tell it what
 * the user did with events, and controllers (see ../controllers/) do the rest of the work on its state.
 * Renders into the light DOM, so the page's CSS applies.
 */
export class GsheetsApp extends LightElement {
  static properties = {
    // The URL hash's state. Replaced on navigation, and when the search box changes.
    navState: { state: true },
    // What the page is showing:
    // 'landing' | 'needs-config' | 'needs-sign-in' | 'needs-file-access' | 'loading' | 'error' | 'ready'
    phase: { state: true },
    errorMessage: { state: true },
    successMessage: { state: true },
    // The spreadsheet & sheet data last loaded (which may be for another page); changes in place when
    // the new data watcher finds a newer version, so that calls `requestUpdate()`.
    sheetContents: { state: true },
    recentSpreadsheets: { state: true }, // for the landing page: { name, hash }[]
    isSaving: { state: true },
    isRefreshing: { state: true },
    newRecordKey: { state: true }, // changed to blank the new record form
  };

  authorization = new Authorization(this);
  newData = new NewDataWatcher(this);
  writes = new SheetWrites(this);

  constructor() {
    super();
    Object.assign(this, {
      navState: new NavState(),
      phase: 'loading',
      errorMessage: null,
      successMessage: null,
      sheetContents: null,
      recentSpreadsheets: [],
      isSaving: false,
      isRefreshing: false,
      newRecordKey: 0,
    });
    this.addEventListener('search', (e) => this.search(e.detail));
    this.addEventListener('save', (e) => this.writes.saveSettings(e.detail));
    this.addEventListener('hide-column', (e) => this.writes.hideColumn(e.detail));
    this.addEventListener('create-record', (e) => this.writes.createRecord(e.detail));
    this.addEventListener('choose-spreadsheet', () => this.authorization.chooseSpreadsheet());
    this.addEventListener('refresh', () => this.newData.refresh());
    this.addEventListener('open-url', (e) => (location.hash = NavState.fromGoogleSheetsUrl(e.detail).toString()));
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
    this.syncWithUrlHash();
  }

  // ---- derived state ----

  get isNewRecord() {
    return this.navState.recordId === NEW_RECORD;
  }

  /** The existing record selected in the URL, or null (list view, new record, or not found). */
  get currentRecord() {
    return this.sheetContents?.findRecord(this.navState.recordId) ?? null;
  }

  /** Breadcrumbs for the current page within a sheet: `{ label, href }`, the last (current page) without an href. */
  get breadcrumbs() {
    const { title, sheet } = this.sheetContents;
    const crumbs = [{ label: title, href: spreadsheetHash(this.navState.id) }];
    if (sheet) crumbs.push({ label: sheet.title, href: hashFor(this.navState) });
    if (this.isNewRecord) crumbs.push({ label: 'New record' });
    else if (this.currentRecord) crumbs.push({ label: this.sheetContents.recordTitle(this.currentRecord) });
    return crumbs.map((c, i) => (i === crumbs.length - 1 ? { label: c.label } : c));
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
      return this.authorization.loadRecentSpreadsheets();
    }
    if (!this.navState.sheetHash().equals(this.sheetContents?.navState)) await this.loadSelectedSheet();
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

  // ---- loading ----

  async loadSelectedSheet() {
    if (!google.hasToken()) return (this.phase = 'needs-sign-in');
    this.phase = 'loading';
    try {
      this.sheetContents = await SheetContents.load(this.navState);
      this.phase = 'ready';
    } catch (e) {
      // With the drive.file scope, a file the user hasn't picked for this app looks nonexistent.
      if (e.status === 403 || e.status === 404) this.phase = 'needs-file-access';
      else this.showError(e);
    }
  }

  /** Show an error: the sign-in screen if the token has expired (401), otherwise the error screen. */
  showError(e) {
    console.error(e);
    if (e.status === 401) return (this.phase = 'needs-sign-in');
    this.errorMessage = e.message;
    this.phase = 'error';
  }

  // ---- rendering ----

  updated() {
    // Tab title: the open spreadsheet's name, or just the app name when none is open.
    const name = this.navState.id && this.phase === 'ready' ? this.sheetContents?.title : null;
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
        return status.needsSignIn({ onSignIn: () => this.authorization.signIn() });
      case 'needs-file-access':
        return status.needsFileAccess({ onSelect: () => this.authorization.requestFileAccess() });
      case 'loading':
        return status.loading();
      case 'error':
        return status.failed({ message: this.errorMessage });
      default:
        return nothing;
    }
  }

  renderContent() {
    const { sheetContents, navState, isSaving, currentRecord } = this;
    if (!sheetContents.sheet) return html`<sheets-page .sheetContents=${sheetContents} .spreadsheetId=${navState.id}></sheets-page>`;
    if (!navState.recordId) {
      return html`<list-view .sheetContents=${sheetContents} .navState=${navState} .isSaving=${isSaving}></list-view>`;
    }
    if (this.isNewRecord) {
      return html`<new-record-form .sheetContents=${sheetContents} .navState=${navState} .isSaving=${isSaving} .resetKey=${this.newRecordKey}></new-record-form>`;
    }
    if (currentRecord) {
      return html`<record-view .sheetContents=${sheetContents} .navState=${navState} .record=${currentRecord}></record-view>`;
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
      <app-header
        .breadcrumbs=${ready ? this.breadcrumbs : null}
        .isStale=${ready && this.sheetContents.isStale}
        .isRefreshing=${this.isRefreshing}></app-header>

      <main class="container">
        ${this.renderScreen()}
        ${ready
          ? html`<page-title .sheetContents=${this.sheetContents} .navState=${this.navState} .currentRecord=${this.currentRecord}></page-title>`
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
