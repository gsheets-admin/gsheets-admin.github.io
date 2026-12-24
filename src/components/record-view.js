import { html } from 'lit';
import { LightElement } from '../dom/light-element.js';
import { hashFor } from '../lib/links.js';
import { cellSegments } from './cell-segments.js';

/** A record's read-only page: its View / Edit tabs and its fields. */
export class RecordView extends LightElement {
  static properties = {
    sheetContents: { attribute: false }, // SheetContents
    navState: { attribute: false }, // NavState
    record: { attribute: false },
  };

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
