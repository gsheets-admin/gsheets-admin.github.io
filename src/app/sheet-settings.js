// Saving the sheet settings form (see ../components/sheet-settings.js) and the list view's column menu: part of the `app` component (see ../app.js).
import * as sheets from '../sheets.js';
import { placePopover } from '../popover.js';

export default {
  columnMenuField: null, // the field whose header menu is open, in the list view

  /**
   * Write the changes from the sheet settings form (a `<sheet-settings>` component's `save` event):
   * the header row (a row number from 1), title field and hidden columns, whichever changed.
   */
  saveSettings({ headerRowIndex, titleField, hiddenFields, headerChanged, titleChanged, hiddenChanged }) {
    const { sheet, headerRow, settings } = this.loadedSheet;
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

  placePopover(id, button) {
    placePopover(document.getElementById(id), button);
  },

  /** Point the column menu (a popover the button toggles) at a field's header. */
  openColumnMenu(field, button) {
    this.columnMenuField = field;
    this.placePopover('column-menu', button);
  },

  hideMenuColumn() {
    document.getElementById('column-menu').hidePopover();
    return this.hideColumn(this.columnMenuField);
  },
};
