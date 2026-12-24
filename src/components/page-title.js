import { html } from 'lit';
import { LightElement } from '../dom/light-element.js';
import { hashFor, rowUrl, sheetUrl, spreadsheetHash, spreadsheetUrl } from '../lib/links.js';
import { placePopover } from '../dom/popover.js';

/** The page's heading: the name of the spreadsheet, sheet or record being shown, with links to it. */
export class PageTitle extends LightElement {
  static properties = {
    sheetContents: { attribute: false }, // SheetContents
    navState: { attribute: false }, // NavState
    currentRecord: { attribute: false }, // the record being shown, if any
  };

  /**
   * A page's name, then its type, a permalink and a link to it in Google Sheets (`sheetsLabel` names it
   * for screen readers), each a link; `extra` is any further detail.
   */
  recordRef({ name, nameClass, type, permalink, sheetsHref, sheetsLabel, extra }) {
    return html`
      <span class="record-ref">
        <span class=${nameClass ?? ''}>${name}</span>
        <span class="detail page-type">${type}</span>
        <span class="detail">
          <a class="ref" aria-label="Permanent link to this page" title="Permanent link to this page" href=${permalink}><img src="images/gsheets-admin.svg" alt="" /></a>
        </span>
        <span class="detail">
          <a class="ref" href=${sheetsHref} aria-label=${sheetsLabel} target="_blank" rel="noopener" title="Open in Google Sheets"><img src="images/google-sheets.svg" alt="" /></a>
        </span>
        ${extra}
      </span>
    `;
  }

  heading() {
    const { sheetContents, navState, currentRecord } = this;
    const { sheet } = sheetContents;
    const id = navState.id;
    if (!sheet) {
      return this.recordRef({
        name: sheetContents.title, type: 'Spreadsheet',
        permalink: spreadsheetHash(id), sheetsHref: spreadsheetUrl(id), sheetsLabel: 'Google Sheets',
      });
    }
    if (currentRecord) {
      return this.recordRef({
        name: sheetContents.recordTitle(currentRecord), nameClass: 'record-name', type: 'Record',
        permalink: hashFor(navState, { recordId: navState.recordId }),
        sheetsHref: rowUrl(id, navState.gid, currentRecord), sheetsLabel: `Row ${currentRecord.rowIndex + 1}`,
      });
    }
    if (navState.recordId) return html`<span>${sheet.title}</span>`; // a record that doesn't exist
    return this.recordRef({
      name: sheet.title, type: 'Sheet',
      permalink: hashFor(navState), sheetsHref: sheetUrl(id, navState.gid), sheetsLabel: `Sheet ${sheetContents.sheetNumber(sheet)}`,
      extra: html`
        <span class="detail">
          <button
            type="button" class="kebab" aria-label="Sheet settings" title="Sheet settings" popovertarget="sheet-settings"
            @click=${(e) => placePopover(document.getElementById('sheet-settings'), e.currentTarget)}></button>
        </span>
      `,
    });
  }

  render() {
    return html`<div class="page-title"><h1>${this.heading()}</h1></div>`;
  }
}

customElements.define('page-title', PageTitle);
