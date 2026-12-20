/** @typedef {{ value: string, formula: boolean }} Cell */

/** One record: a non-empty row of a sheet, below its header row. Throws on construction if invalid. */
export class Record {
  id; // the `metadataId` of the developer metadata tagging the record's row (see sheets.js)
  rowIndex; // the row's position in the sheet as loaded (from 0); it may since have moved
  cells; // Cell[], parallel to the sheet's fields

  constructor({ id, rowIndex, cells }) {
    if (typeof id !== 'string' || !id) throw new TypeError('Record: id must be a non-empty string');
    if (!Number.isInteger(rowIndex) || rowIndex < 0) throw new TypeError('Record: rowIndex must be an integer >= 0');
    if (!Array.isArray(cells) || !cells.every((c) => typeof c?.value === 'string' && typeof c.formula === 'boolean')) {
      throw new TypeError('Record: cells must be { value: string, formula: boolean }[]');
    }
    Object.assign(this, { id, rowIndex, cells });
  }

  /** The cells' values. */
  get values() {
    return this.cells.map((c) => c.value);
  }

  /** Whether any cell contains `query`, ignoring case and surrounding whitespace. An empty query matches everything. */
  matches(query) {
    const q = query.trim().toLowerCase();
    return !q || this.cells.some((c) => c.value.toLowerCase().includes(q));
  }

  /** Whether `values` (parallel to the cells) differ from the record's. */
  differsFrom(values) {
    return values.some((v, i) => v !== this.cells[i].value);
  }
}
