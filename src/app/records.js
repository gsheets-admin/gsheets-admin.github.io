// The list view and record pages: part of the `app` component (see ../app.js).
import * as sheets from '../sheets.js';
import { NEW_RECORD } from '../nav-state.js';

export default {
  newRecordValues: [], // the new record form's values: string[], parallel to `fields`

  // ---- list view ----

  get matchingRecords() {
    return this.loadedSheet.search(this.navState.searchQuery);
  },

  get recordCountText() {
    const total = this.loadedSheet.records.length;
    const noun = total === 1 ? 'record' : 'records';
    const matching = this.matchingRecords.length;
    return matching === total ? `${total} ${noun}` : `${matching} of ${total} ${noun}`;
  },

  // ---- record pages ----

  get isNewRecord() {
    return this.navState.recordId === NEW_RECORD;
  },

  /** The existing record selected in the URL, or null (list view, new record, or not found). */
  get currentRecord() {
    return this.loadedSheet?.findRecord(this.navState.recordId) ?? null;
  },

  resetNewRecordValues() {
    this.newRecordValues = (this.loadedSheet?.fields ?? []).map(() => '');
  },

  /** Create a record from the new record form. `addAnother` stays on a blank form afterwards, for entering several in a row. */
  async createRecord({ addAnother = false } = {}) {
    const values = this.loadedSheet.cellValues(this.newRecordValues);
    await this.writeAndRefresh(async () => {
      const newRecordId = await sheets.createRecord(this.navState.id, this.loadedSheet.sheet, values);
      return this.hashFor({ recordId: addAnother ? NEW_RECORD : newRecordId });
    }, 'Record created.');
    if (addAnother) this.$nextTick(() => document.querySelector('.fields input')?.focus());
  },
};
