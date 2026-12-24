import { html, nothing } from 'lit';
import { LightElement } from '../dom/light-element.js';
import { emit } from '../dom/events.js';

/**
 * The site header: the brand link (with the site's name when no spreadsheet is open), breadcrumbs (when a spreadsheet is open) and the prompt to refresh when
 * the spreadsheet has changed elsewhere. Emits `refresh`.
 */
export class AppHeader extends LightElement {
  static properties = {
    breadcrumbs: { attribute: false }, // { label, href? }[], or null on pages outside a spreadsheet
    isStale: { type: Boolean },
    isRefreshing: { type: Boolean },
  };

  render() {
    return html`
      <header class="container site-header">
        <a href="#" class="brand" aria-label="gsheets-admin" title="gsheets-admin">
          <img src="images/gsheets-admin.svg" alt="" width="24" height="24" />
          ${this.breadcrumbs ? nothing : html`<h1 class="site-name">gsheets-admin</h1>`}
        </a>
        ${this.breadcrumbs
          ? html`
              <nav aria-label="breadcrumb">
                <ul>
                  ${this.breadcrumbs.map((c) => html`<li>${c.href ? html`<a href=${c.href}>${c.label}</a>` : html`<span>${c.label}</span>`}</li>`)}
                </ul>
              </nav>
            `
          : nothing}
        <!-- Off to the side in the page header, so it neither draws the eye nor shifts the page's content. -->
        ${this.isStale
          ? html`
              <small class="new-data" role="status">
                Spreadsheet has been updated.
                <button type="button" class="linklike" ?disabled=${this.isRefreshing} @click=${() => emit(this, 'refresh')}>Refresh</button>
              </small>
            `
          : nothing}
      </header>
    `;
  }
}

customElements.define('app-header', AppHeader);
