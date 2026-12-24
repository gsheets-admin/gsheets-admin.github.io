import { LitElement, html, nothing } from 'lit';

/**
 * The site header: the brand link, breadcrumbs (when a spreadsheet is open) and the prompt to refresh when
 * the spreadsheet has changed elsewhere. Emits `refresh`.
 */
export class AppHeader extends LitElement {
  static properties = {
    breadcrumbs: { attribute: false }, // { label, href? }[], or null on pages outside a spreadsheet
    isStale: { type: Boolean },
    isRefreshing: { type: Boolean },
  };

  createRenderRoot() {
    return this;
  }

  render() {
    return html`
      <header class="container site-header">
        <a href="#" class="brand" aria-label="gsheets-admin" title="gsheets-admin"><img src="images/gsheets-admin.svg" alt="" width="24" height="24" /></a>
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
                <button type="button" class="linklike" ?disabled=${this.isRefreshing} @click=${() => this.dispatchEvent(new CustomEvent('refresh', { bubbles: true }))}>Refresh</button>
              </small>
            `
          : nothing}
      </header>
    `;
  }
}

customElements.define('app-header', AppHeader);
