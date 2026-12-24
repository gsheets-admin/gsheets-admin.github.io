import * as google from '../data/google/index.js';
import * as sheets from '../data/sheets/index.js';

// How often to check whether the spreadsheet has changed (see `check`).
const POLL_INTERVAL_MS = 10_000;

/**
 * Notices when the open spreadsheet is changed elsewhere, for the app (the `host`), and reloads it on
 * request. Uses the host's `sheetContents`, `phase`, `isSaving` and `isRefreshing`.
 */
export class NewDataWatcher {
  constructor(host) {
    this.host = host;
    this.onVisibilityChange = () => this.check();
    host.addController(this);
  }

  hostConnected() {
    this.timer = setInterval(() => this.check(), POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  hostDisconnected() {
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
  }

  /**
   * Ask Drive whether the spreadsheet has changed since it was loaded (a cheap request, unlike loading
   * it), and if so set `sheetContents.isStale`, which shows a prompt to refresh. Doesn't check while the tab
   * is hidden, while saving, or once it already knows there's new data; errors are ignored (an expired
   * token will surface when the user next does something).
   */
  async check() {
    const host = this.host;
    const loaded = host.sheetContents;
    if (document.hidden || host.phase !== 'ready' || !loaded || loaded.isStale || host.isSaving || host.isRefreshing || !google.hasToken()) return;
    try {
      const version = await sheets.getVersion(loaded.navState.id);
      if (loaded === host.sheetContents && !host.isSaving) {
        loaded.latestVersion = version;
        host.requestUpdate(); // `sheetContents` changed in place
      }
    } catch (e) {
      console.warn('Checking for new data failed', e);
    }
  }

  /** Load the page's data again, on request. Only dismisses the prompt if nothing the app shows has changed. */
  async refresh() {
    const host = this.host;
    host.isRefreshing = true;
    try {
      const next = await host.sheetContents.reload();
      if (host.sheetContents.hasSameData(next)) {
        Object.assign(host.sheetContents, { version: next.version, latestVersion: next.version });
        host.requestUpdate();
        return;
      }
      const fieldsChanged = next.fields.length !== host.sheetContents.fields.length;
      host.sheetContents = next;
      if (fieldsChanged) host.newRecordKey++; // otherwise keep any half-filled new record form
    } catch (e) {
      host.showError(e);
    } finally {
      host.isRefreshing = false;
    }
  }
}
