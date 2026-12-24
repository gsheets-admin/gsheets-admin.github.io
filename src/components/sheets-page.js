import { LitElement, html } from 'https://cdn.jsdelivr.net/npm/lit@3.3.1/+esm';
import { NavState } from '../nav-state.js';

/**
 * A spreadsheet's list of sheets. Spike of a Lit component: it renders into the light DOM (so Pico and
 * style.css apply as usual), and is given its data as properties by the Alpine app that contains it.
 */
export class SheetsPage extends LitElement {
  static properties = {
    loadedSheet: { attribute: false }, // LoadedSheet
    spreadsheetId: {},
  };

  createRenderRoot() {
    return this;
  }

  sheetHash(sheet) {
    return new NavState({ id: this.spreadsheetId, gid: String(sheet.sheetId) }).toString();
  }

  render() {
    const sheets = this.loadedSheet?.allSheets ?? [];
    return html`
      <section>
        <p class="subtitle">${sheets.length} ${sheets.length === 1 ? 'sheet' : 'sheets'}</p>
        <div class="overflow-auto">
          <table class="striped listing">
            <thead>
              <tr>
                <th class="meta ordinal" aria-label="Sheet number" title="Sheet number in Google Sheets"></th>
                <th>Name</th>
              </tr>
            </thead>
            <tbody>
              ${sheets.map(
                (s) => html`
                  <tr class="linked">
                    <td class="meta ordinal"><a href=${this.sheetHash(s)} tabindex="-1">${this.loadedSheet.sheetNumber(s)}</a></td>
                    <td><a href=${this.sheetHash(s)}>${s.title}</a></td>
                  </tr>
                `,
              )}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }
}

customElements.define('sheets-page', SheetsPage);
