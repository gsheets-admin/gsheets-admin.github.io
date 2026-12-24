import * as sheets from '../data/sheets/index.js';
import { NEW_RECORD } from '../lib/nav-state.js';
import { hashFor } from '../lib/links.js';

/**
 * Writes to the open sheet, for the app (the `host`): each re-fetches the data and goes to the page that
 * should follow. Uses the host's `sheetContents`, `navState`, `isSaving` and `successMessage`.
 */
export class SheetWrites {
  constructor(host) {
    this.host = host;
  }

  /**
   * Run a write against the sheet, re-fetch records so the page reflects the sheet's new state, and
   * go to the page whose URL hash `write` returns.
   */
  async writeAndRefresh(write, successMessage) {
    const host = this.host;
    host.isSaving = true;
    try {
      const nextHash = await write();
      host.sheetContents = await host.sheetContents.reload();
      host.replaceUrlHash(nextHash);
      host.newRecordKey++;
      host.successMessage = successMessage;
    } catch (e) {
      host.showError(e);
    } finally {
      host.isSaving = false;
    }
  }

  /**
   * Write the changes from the sheet settings form: the header row (a row number from 1), title field and
   * hidden columns, whichever changed.
   */
  saveSettings({ headerRowIndex, titleField, hiddenFields, headerChanged, titleChanged, hiddenChanged }) {
    const { navState, sheetContents } = this.host;
    const { sheet, headerRow, settings } = sheetContents;
    const messages = [];
    if (headerChanged) messages.push(`Row ${headerRowIndex + 1} is now the header row.`);
    if (titleChanged) messages.push(titleField ? `Records are now named by ${titleField.name}.` : 'Records are now named by their ID.');
    if (hiddenChanged) messages.push('Columns shown in the list updated.');
    return this.writeAndRefresh(async () => {
      if (headerChanged) await sheets.setHeaderRow(navState.id, sheet, headerRowIndex, headerRow);
      const changes = {};
      if (titleChanged) changes.titleField = titleField;
      if (hiddenChanged) changes.hiddenFields = hiddenFields;
      if (titleChanged || hiddenChanged) await sheets.setSheetSettings(navState.id, sheet, settings, changes);
      return hashFor(navState, { searchQuery: navState.searchQuery });
    }, messages.join(' '));
  }

  /** List view: hide a column from the list, remembered in the sheet. */
  hideColumn(field) {
    const { navState, sheetContents } = this.host;
    const { sheet, settings } = sheetContents;
    const hiddenFields = [...sheetContents.hiddenFields, field];
    return this.writeAndRefresh(async () => {
      await sheets.setSheetSettings(navState.id, sheet, settings, { hiddenFields });
      return hashFor(navState, { searchQuery: navState.searchQuery });
    }, `Column ${field.name} is now hidden from the list.`);
  }

  /** Create a record from the new record form. `addAnother` stays on a blank form afterwards, for entering several in a row. */
  async createRecord({ values: inputs, addAnother = false }) {
    const host = this.host;
    const values = host.sheetContents.cellValues(inputs);
    await this.writeAndRefresh(async () => {
      const newRecordId = await sheets.createRecord(host.navState.id, host.sheetContents.sheet, values);
      return hashFor(host.navState, { recordId: addAnother ? NEW_RECORD : newRecordId });
    }, 'Record created.');
    if (addAnother) {
      await host.updateComplete;
      const form = host.querySelector('new-record-form');
      await form?.updateComplete;
      form?.querySelector('.fields input')?.focus();
    }
  }
}
