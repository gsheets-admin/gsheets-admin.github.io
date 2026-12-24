import { html, nothing } from 'lit';
import { LightElement } from '../dom/light-element.js';
import { emit } from '../dom/events.js';

/**
 * Where to open a spreadsheet: from Google Drive's picker, a pasted URL, or the recent list. Emits
 * `choose-spreadsheet`, and `open-url` with the pasted text as its detail.
 */
export class LandingPage extends LightElement {
  static properties = {
    recentSpreadsheets: { attribute: false }, // { name, hash }[]
  };

  chooseSpreadsheet() {
    emit(this, 'choose-spreadsheet');
  }

  openUrl(e) {
    e.preventDefault();
    emit(this, 'open-url', this.querySelector('input').value);
  }

  render() {
    const recent = this.recentSpreadsheets ?? [];
    return html`
      <article>
        <header><strong>Open a spreadsheet</strong></header>
        <button @click=${this.chooseSpreadsheet}>Choose from Google Drive</button>
        <p class="or">or paste its URL:</p>
        <form @submit=${this.openUrl}>
          <fieldset role="group">
            <input required placeholder="https://docs.google.com/spreadsheets/d/…/edit#gid=…" aria-label="Google Sheets URL" />
            <button type="submit" class="secondary">Open</button>
          </fieldset>
        </form>
        <small>Row 1 of each sheet is treated as field names.</small>
        ${recent.length
          ? html`
              <section>
                <hr />
                <strong>Recent spreadsheets</strong>
                <ul>
                  ${recent.map((file) => html`<li><a href=${file.hash}>${file.name}</a></li>`)}
                </ul>
              </section>
            `
          : nothing}
      </article>
    `;
  }
}

customElements.define('landing-page', LandingPage);
