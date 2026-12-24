import { LitElement, html } from 'lit';
import { NavState } from '../lib/nav-state.js';

/**
 * A spreadsheet's list of sheets. It renders into the light DOM (so Pico and
 * style.css apply as usual), and is given its data as properties by the app that contains it.
 */
export class SheetsPage extends LitElement {
  static properties = {
    sheetContents: { attribute: false }, // SheetContents
    spreadsheetId: {},
  };

  createRenderRoot() {
    return this;
  }

  sheetHash(sheet) {
    return new NavState({ id: this.spreadsheetId, gid: String(sheet.sheetId) }).toString();
  }

  render() {
    const sheets = this.sheetContents?.allSheets ?? [];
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
                    <td class="meta ordinal"><a href=${this.sheetHash(s)} tabindex="-1">${this.sheetContents.sheetNumber(s)}</a></td>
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
