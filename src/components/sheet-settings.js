import { LitElement, html, nothing } from 'lit';
import { placePopover } from '../dom/popover.js';

/**
 * The sheet settings popover (opened by a button elsewhere that targets `#sheet-settings`). Renders into
 * the light DOM, like the other components. It owns the form's inputs, and tells its container when the
 * form is submitted with a `save` event whose detail is `{ headerRowIndex, titleField, hiddenFields }` plus
 * `headerChanged`, `titleChanged` and `hiddenChanged` flags.
 */
export class SheetSettings extends LitElement {
  static properties = {
    sheetContents: { attribute: false }, // SheetContents
    isSaving: { type: Boolean },
    // The form's inputs, set back to the saved settings whenever `sheetContents` is replaced:
    headerRowInput: { state: true }, // a row number from 1, as typed
    titleFieldInput: { state: true }, // a field's `col`, or '' for none
    hiddenColumnsInput: { state: true }, // the fields to hide, as `String(col)`s
    menuField: { state: true }, // the hidden field whose menu is open
  };

  createRenderRoot() {
    return this;
  }

  willUpdate(changed) {
    if (changed.has('sheetContents') && this.sheetContents) this.resetInputs();
  }

  resetInputs() {
    const { headerRow, titleField, hiddenFields } = this.sheetContents;
    this.headerRowInput = String(headerRow.rowIndex + 1);
    this.titleFieldInput = String(titleField?.col ?? '');
    this.hiddenColumnsInput = hiddenFields.map((f) => String(f.col));
  }

  get hiddenChanged() {
    const saved = this.sheetContents.hiddenFields.map((f) => String(f.col));
    return saved.length !== this.hiddenColumnsInput.length || saved.some((c) => !this.hiddenColumnsInput.includes(c));
  }

  get titleChanged() {
    return this.titleFieldInput !== String(this.sheetContents.titleField?.col ?? '');
  }

  get headerChanged() {
    return this.headerRowInput !== String(this.sheetContents.headerRow.rowIndex + 1);
  }

  willShow(field) {
    return !this.hiddenColumnsInput.includes(String(field.col));
  }

  submit(e) {
    e.preventDefault();
    const headerRowIndex = Number(this.headerRowInput) - 1;
    if (!Number.isInteger(headerRowIndex) || headerRowIndex < 0) return;
    const { fields } = this.sheetContents;
    this.dispatchEvent(
      new CustomEvent('save', {
        bubbles: true,
        detail: {
          headerRowIndex,
          titleField: fields.find((f) => String(f.col) === this.titleFieldInput) ?? null,
          hiddenFields: fields.filter((f) => this.hiddenColumnsInput.includes(String(f.col))),
          headerChanged: this.headerChanged,
          titleChanged: this.titleChanged,
          hiddenChanged: this.hiddenChanged,
        },
      }),
    );
  }

  openMenu(field, button) {
    this.menuField = field;
    placePopover(this.querySelector('#hidden-column-menu'), button);
  }

  /** Show or hide the menu's column in the list (saved with the form). */
  setMenuColumnShown(shown) {
    this.querySelector('#hidden-column-menu').hidePopover();
    const col = String(this.menuField.col);
    const others = this.hiddenColumnsInput.filter((c) => c !== col);
    this.hiddenColumnsInput = shown ? others : [...others, col];
  }

  render() {
    if (!this.sheetContents) return nothing;
    const { fields, hiddenFields } = this.sheetContents;
    const menuWillShow = this.menuField && this.willShow(this.menuField);
    return html`
      <div id="sheet-settings" class="sheet-settings" popover role="dialog" aria-labelledby="sheet-settings-heading">
        <button type="button" class="close" aria-label="Close" title="Close" popovertarget="sheet-settings" popovertargetaction="hide">&times;</button>
        <form class="fields" @submit=${this.submit}>
          <h2 id="sheet-settings-heading">Sheet settings</h2>
          <div>
            <label for="setting-header-row">Header row</label>
            <div>
              <div class="with-action">
                <input
                  id="setting-header-row" type="number" min="1" step="1" required
                  .value=${this.headerRowInput} ?disabled=${this.isSaving}
                  @input=${(e) => (this.headerRowInput = e.target.value)} />
                <button
                  type="button" class="linklike" ?disabled=${this.isSaving} title="Detect the header row again, as if none were saved"
                  @click=${() => (this.headerRowInput = String(this.sheetContents.detectedHeaderRowIndex + 1))}>
                  Re-detect
                </button>
              </div>
              <small>The row holding the field names, counted as in Google Sheets.</small>
            </div>
          </div>
          <div>
            <label for="setting-record-name">Record name</label>
            <div>
              <select id="setting-record-name" ?disabled=${this.isSaving} @change=${(e) => (this.titleFieldInput = e.target.value)}>
                <option value="" ?selected=${this.titleFieldInput === ''}>Record ID</option>
                ${fields.map((f) => html`<option value=${String(f.col)} ?selected=${this.titleFieldInput === String(f.col)}>[${f.name}]</option>`)}
              </select>
              <small>Which field names each record. Used to determine page heading for individual records.</small>
            </div>
          </div>
          <div>
            <label id="setting-hidden-columns-label">Hidden columns</label>
            <div>
              <table class="hidden-columns" aria-labelledby="setting-hidden-columns-label" ?hidden=${!hiddenFields.length}>
                <tbody>
                  ${hiddenFields.map(
                    (f) => html`
                      <tr>
                        <td>
                          <div class="column-heading">
                            <span class=${this.willShow(f) ? 'will-show' : ''} title=${this.willShow(f) ? 'Will be shown on save' : ''}>${f.name}</span>
                            <button
                              type="button" class="kebab" ?disabled=${this.isSaving} popovertarget="hidden-column-menu"
                              aria-label="Column settings: ${f.name}" title="Column settings: ${f.name}"
                              @click=${(e) => this.openMenu(f, e.currentTarget)}></button>
                          </div>
                        </td>
                      </tr>
                    `,
                  )}
                </tbody>
              </table>
              <!-- Inside the settings popover, so opening it doesn't close the settings. -->
              <div id="hidden-column-menu" class="column-menu" popover>
                <button type="button" class="linklike" ?hidden=${menuWillShow} @click=${() => this.setMenuColumnShown(true)}>Show column in list view</button>
                <button type="button" class="linklike" ?hidden=${!menuWillShow} @click=${() => this.setMenuColumnShown(false)}>Hide column in list view</button>
              </div>
              <small ?hidden=${hiddenFields.length}><em>None. Hide a column from its heading's settings menu in the list.</em></small>
              <small>Fields the list view leaves out; records still show all of them. Showing a column again takes effect on Save.</small>
            </div>
          </div>
          <div class="toolbar">
            <button
              type="submit" ?disabled=${this.isSaving || !(this.headerChanged || this.titleChanged || this.hiddenChanged)}
              aria-busy=${this.isSaving ? 'true' : 'false'}>
              Save
            </button>
          </div>
        </form>
      </div>
    `;
  }
}

customElements.define('sheet-settings', SheetSettings);
