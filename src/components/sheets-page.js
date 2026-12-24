import { html } from 'lit';
import { LightElement } from '../dom/light-element.js';
import { sheetHash } from '../lib/links.js';

/**
 * A spreadsheet's list of sheets. It renders into the light DOM (so Pico and
 * style.css apply as usual), and is given its data as properties by the app that contains it.
 */
export class SheetsPage extends LightElement {
  static properties = {
    sheetContents: { attribute: false }, // SheetContents
    spreadsheetId: {},
  };

  sheetHash(sheet) {
    return sheetHash(this.spreadsheetId, String(sheet.sheetId));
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
