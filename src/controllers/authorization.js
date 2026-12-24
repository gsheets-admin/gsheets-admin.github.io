import * as google from '../data/google/index.js';
import * as sheets from '../data/sheets/index.js';
import { NavState } from '../lib/nav-state.js';

/**
 * Signing in and choosing spreadsheets, for the app (the `host`). Uses the host's `navState`,
 * `sheetContents` and `recentSpreadsheets`, and its `syncWithUrlHash()`.
 */
export class Authorization {
  constructor(host) {
    this.host = host;
  }

  async signIn() {
    const host = this.host;
    try {
      await google.authorize();
      host.sheetContents = null;
      await host.syncWithUrlHash();
    } catch (e) {
      host.showError(e);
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
      this.host.showError(e);
    }
  }

  async requestFileAccess() {
    try {
      if (await google.pickFile(this.host.navState.id)) await this.host.syncWithUrlHash();
    } catch (e) {
      this.host.showError(e);
    }
  }

  /** Fill the landing page's recent-files list, if signed in. It's optional, so failures just leave it empty. */
  async loadRecentSpreadsheets() {
    const host = this.host;
    if (!google.hasToken()) return (host.recentSpreadsheets = []);
    try {
      const files = await sheets.listRecentSpreadsheets();
      host.recentSpreadsheets = files.map((f) => ({ name: f.name, hash: new NavState({ id: f.id }).toString() }));
    } catch (e) {
      console.error(e);
      host.recentSpreadsheets = [];
    }
  }
}
