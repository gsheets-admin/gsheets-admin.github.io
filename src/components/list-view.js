import { LitElement, html, nothing } from 'lit';
import { NEW_RECORD } from '../lib/nav-state.js';
import { hashFor, hasLinks } from '../lib/links.js';
import { placePopover } from '../dom/popover.js';
import { cellSegments } from './cell-segments.js';
import './sheet-settings.js';

/**
 * A sheet's records, with a search box, the sheet settings and a column menu. Emits `search` (the query as
 * its detail) and `hide-column` (a field); the sheet settings' `save` event bubbles through it.
 */
export class ListView extends LitElement {
  static properties = {
    sheetContents: { attribute: false }, // SheetContents
    navState: { attribute: false }, // NavState
    isSaving: { type: Boolean },
    menuField: { state: true }, // the field whose column heading menu is open
  };

  createRenderRoot() {
    return this;
  }

  search(e) {
    this.dispatchEvent(new CustomEvent('search', { bubbles: true, detail: e.target.value }));
  }

  openMenu(field, button) {
    this.menuField = field;
    placePopover(this.querySelector('#column-menu'), button);
  }

  hideMenuColumn() {
    this.querySelector('#column-menu').hidePopover();
    this.dispatchEvent(new CustomEvent('hide-column', { bubbles: true, detail: this.menuField }));
  }

  render() {
    const { sheetContents, navState } = this;
    const id = navState.id;
    const total = sheetContents.records.length;
    const records = sheetContents.search(navState.searchQuery);
    const noun = total === 1 ? 'record' : 'records';
    const columns = sheetContents.listColumns;
    return html`
      <section>
        <p class="subtitle">${records.length === total ? `${total} ${noun}` : `${records.length} of ${total} ${noun}`}</p>
        <div class="toolbar">
          <input type="search" placeholder="Search" aria-label="Search records" .value=${navState.searchQuery} @input=${this.search} />
          <a role="button" href=${hashFor(navState, { recordId: NEW_RECORD })}>New record</a>
        </div>
        <sheet-settings .sheetContents=${sheetContents} .isSaving=${this.isSaving}></sheet-settings>
        <div id="column-menu" class="column-menu" popover>
          <button type="button" class="linklike" ?disabled=${this.isSaving} @click=${this.hideMenuColumn}>Hide column in list view</button>
        </div>
        <div class="overflow-auto">
          <table class="striped listing">
            <thead>
              <tr>
                <th class="meta ordinal" aria-label="Row number" title="Row number in Google Sheets"></th>
                ${columns.map(
                  (col) => html`
                    <th>
                      <div class="column-heading">
                        <span>${col.field.name}</span>
                        <button
                          type="button" class="kebab" popovertarget="column-menu"
                          aria-label="Column settings: ${col.field.name}" title="Column settings: ${col.field.name}"
                          @click=${(e) => this.openMenu(col.field, e.currentTarget)}></button>
                      </div>
                    </th>
                  `,
                )}
              </tr>
            </thead>
            <tbody>
              ${records.map((r) => {
                const href = hashFor(navState, { recordId: r.id });
                return html`
                  <tr class="linked">
                    <td class="meta ordinal"><a href=${href} tabindex="-1">${r.rowIndex + 1}</a></td>
                    ${columns.map((col, n) => {
                      const cell = r.cells[col.index];
                      const links = hasLinks(cell, id);
                      return html`
                        <td class=${links ? 'with-links' : nothing}>
                          <a href=${href} tabindex=${n === 0 ? nothing : '-1'} title=${cell.value} aria-label=${links ? cell.value : nothing}>${links ? '' : cell.value}</a>
                          <!-- A cell with links: its text sits over the record link, which shows through except where the text links elsewhere. -->
                          ${links ? html`<div class="cell-text" title=${cell.value}>${cellSegments(cell, id, { tabbable: false })}</div>` : nothing}
                        </td>
                      `;
                    })}
                  </tr>
                `;
              })}
            </tbody>
          </table>
        </div>
        ${records.length ? nothing : html`<p><em>No records.</em></p>`}
      </section>
    `;
  }
}

customElements.define('list-view', ListView);
