import { LitElement, html } from 'lit';
import { hashFor } from '../lib/links.js';
import { cellSegments } from './cell-segments.js';

/** A record's read-only page: its View / Edit tabs and its fields. */
export class RecordView extends LitElement {
  static properties = {
    sheetContents: { attribute: false }, // SheetContents
    navState: { attribute: false }, // NavState
    record: { attribute: false },
  };

  createRenderRoot() {
    return this;
  }

  render() {
    const { sheetContents, navState, record } = this;
    return html`
      <nav class="tabs" aria-label="Record">
        <ul>
          <li><a href=${hashFor(navState, { recordId: navState.recordId })} aria-current="page">View</a></li>
          <!-- Editing is disabled for now. -->
          <li><a role="link" aria-disabled="true" title="Not implemented yet!">Edit</a></li>
        </ul>
      </nav>
      <dl class="fields">
        ${sheetContents.fields.map(
          (f, i) => html`
            <div>
              <dt>${f.name}</dt>
              <dd class=${record.cells[i].value ? '' : 'empty'}>${cellSegments(record.cells[i], navState.id)}</dd>
            </div>
          `,
        )}
      </dl>
    `;
  }
}

customElements.define('record-view', RecordView);

/**
 * The new record form, laid out like the view. Emits `create-record` with `{ values, addAnother }`. Its inputs
 * start blank, and go blank again whenever `resetKey` changes.
 */
export class NewRecordForm extends LitElement {
  static properties = {
    sheetContents: { attribute: false }, // SheetContents
    navState: { attribute: false }, // NavState
    isSaving: { type: Boolean },
    resetKey: {},
    values: { state: true }, // string[], parallel to the sheet's fields
  };

  createRenderRoot() {
    return this;
  }

  willUpdate(changed) {
    if (changed.has('resetKey') || !this.values) {
      this.values = this.sheetContents.fields.map(() => '');
    }
  }

  submit(e) {
    e.preventDefault();
    const addAnother = e.submitter?.value === 'add-another';
    this.dispatchEvent(new CustomEvent('create-record', { bubbles: true, detail: { values: this.values, addAnother } }));
  }

  render() {
    const { sheetContents, navState, isSaving } = this;
    return html`
      <form @submit=${this.submit}>
        <p class="subtitle">Adds a row at the end of the sheet.</p>
        <div class="fields">
          ${sheetContents.fields.map(
            (f, i) => html`
              <div>
                <label for="field-${i}">${f.name}</label>
                <input id="field-${i}" .value=${this.values[i] ?? ''} @input=${(e) => (this.values = this.values.with(i, e.target.value))} />
              </div>
            `,
          )}
          <div class="toolbar">
            <button type="submit" ?disabled=${isSaving} aria-busy=${isSaving ? 'true' : 'false'}>Create</button>
            <button type="submit" value="add-another" class="secondary" ?disabled=${isSaving}>Create and add another</button>
            <a role="button" class="secondary outline" href=${hashFor(navState)}>Cancel</a>
          </div>
        </div>
      </form>
    `;
  }
}

customElements.define('new-record-form', NewRecordForm);
