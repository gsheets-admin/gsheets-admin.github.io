// The sheet settings form and the list view's column menus: part of the `app` component (see ../app.js).
import * as sheets from '../sheets.js';

export default {
  titleFieldInput: '', // the sheet settings form's title field (a field's `col`, or '' for none)
  columnMenuField: null, // the field whose header menu is open, in the list view
  hiddenColumnsInput: [], // the sheet settings form's hidden fields, as `String(col)`s
  headerRowInput: '', // the sheet settings form's header row number (from 1), while being edited

  /** Settings form: set the header row field back to what detection picks (saved only when the form is). */
  redetectHeaderRow() {
    this.headerRowInput = String(this.loadedSheet.detectedHeaderRowIndex + 1);
  },

  get hasSettingsChanges() {
    const { headerRow, titleField } = this.loadedSheet;
    return (
      this.headerRowInput !== String(headerRow.rowIndex + 1) ||
      this.titleFieldInput !== String(titleField?.col ?? '') ||
      this.hiddenColumnsChanged
    );
  },

  get hiddenColumnsChanged() {
    const saved = this.loadedSheet.hiddenFields.map((f) => String(f.col));
    return saved.length !== this.hiddenColumnsInput.length || saved.some((c) => !this.hiddenColumnsInput.includes(c));
  },

  /** Set the settings form's inputs to the sheet's saved settings. */
  resetSettingsInputs() {
    this.headerRowInput = String(this.loadedSheet.headerRow.rowIndex + 1);
    this.titleFieldInput = String(this.loadedSheet.titleField?.col ?? '');
    this.hiddenColumnsInput = this.loadedSheet.hiddenFields.map((f) => String(f.col));
  },

  /** Save the sheet settings form: the header row (a row number from 1) and title field, whichever changed. */
  saveSettings() {
    const headerRowIndex = Number(this.headerRowInput) - 1;
    if (!Number.isInteger(headerRowIndex) || headerRowIndex < 0) return;
    const { sheet, fields, headerRow, settings } = this.loadedSheet;
    const headerChanged = headerRowIndex !== headerRow.rowIndex;
    const titleChanged = this.titleFieldInput !== String(this.loadedSheet.titleField?.col ?? '');
    const titleField = fields.find((f) => String(f.col) === this.titleFieldInput) ?? null;
    const hiddenChanged = this.hiddenColumnsChanged;
    const hiddenFields = fields.filter((f) => this.hiddenColumnsInput.includes(String(f.col)));
    const messages = [];
    if (headerChanged) messages.push(`Row ${headerRowIndex + 1} is now the header row.`);
    if (titleChanged) messages.push(titleField ? `Records are now named by ${titleField.name}.` : 'Records are now named by their ID.');
    if (hiddenChanged) messages.push('Columns shown in the list updated.');
    return this.writeAndRefresh(async () => {
      if (headerChanged) await sheets.setHeaderRow(this.navState.id, sheet, headerRowIndex, headerRow);
      const changes = {};
      if (titleChanged) changes.titleField = titleField;
      if (hiddenChanged) changes.hiddenFields = hiddenFields;
      if (titleChanged || hiddenChanged) await sheets.setSheetSettings(this.navState.id, sheet, settings, changes);
      return this.hashFor({ searchQuery: this.navState.searchQuery });
    }, messages.join(' '));
  },

  /** List view: hide a column from the list, remembered in the sheet. */
  hideColumn(field) {
    const { sheet, settings } = this.loadedSheet;
    const hiddenFields = [...this.loadedSheet.hiddenFields, field];
    return this.writeAndRefresh(async () => {
      await sheets.setSheetSettings(this.navState.id, sheet, settings, { hiddenFields });
      return this.hashFor({ searchQuery: this.navState.searchQuery });
    }, `Column ${field.name} is now hidden from the list.`);
  },

  /** Anchor a popover just below its menu button (the popover itself is shown by the browser). */
  placePopover(id, button) {
    const { left, bottom } = button.getBoundingClientRect();
    Object.assign(document.getElementById(id).style, { inset: 'auto', top: `${bottom + 4}px`, left: `${left}px` });
  },

  /** Point the column menu (a popover the button toggles) at a field's header. */
  openColumnMenu(field, button) {
    this.columnMenuField = field;
    this.placePopover('column-menu', button);
  },

  /** Sheet settings form: point the menu (toggled by the button) at a hidden column's row. */
  openHiddenColumnMenu(field, button) {
    this.columnMenuField = field;
    this.placePopover('hidden-column-menu', button);
  },

  /** Sheet settings form: show the menu's column in the list again (saved with the form). */
  showMenuColumn() {
    document.getElementById('hidden-column-menu').hidePopover();
    this.hiddenColumnsInput = this.hiddenColumnsInput.filter((c) => c !== String(this.columnMenuField.col));
  },

  /** Sheet settings form: whether a saved-hidden column is set to be shown again on Save. */
  willShow(field) {
    return !this.hiddenColumnsInput.includes(String(field.col));
  },

  /** Sheet settings form: undo showing the menu's column (it stays hidden). */
  keepMenuColumnHidden() {
    document.getElementById('hidden-column-menu').hidePopover();
    this.hiddenColumnsInput = [...this.hiddenColumnsInput, String(this.columnMenuField.col)];
  },

  hideMenuColumn() {
    document.getElementById('column-menu').hidePopover();
    return this.hideColumn(this.columnMenuField);
  },
};
