/**
 * @typedef {{ value: string, segments: { text: string, link: string | null }[] }} Cell
 * - segments: the text, split for display into pieces that link somewhere or don't
 */

const isCell = (c) => typeof c?.value === 'string' && Array.isArray(c.segments);

/** One record: a non-empty row of a sheet, below its header row. Throws on construction if invalid. */
export class Record {
  id; // the `metadataId` of the developer metadata tagging the record's row (see data/sheets/index.js)
  rowIndex; // the row's position in the sheet as loaded (from 0); it may since have moved
  cells; // Cell[], parallel to the sheet's fields

  constructor({ id, rowIndex, cells }) {
    if (typeof id !== 'string' || !id) throw new TypeError('Record: id must be a non-empty string');
    if (!Number.isInteger(rowIndex) || rowIndex < 0) throw new TypeError('Record: rowIndex must be an integer >= 0');
    if (!Array.isArray(cells) || !cells.every(isCell)) throw new TypeError('Record: cells must be Cell[]');
    Object.assign(this, { id, rowIndex, cells });
  }

  /** Whether `other` is the same record in the same place with the same cells. */
  equals(other) {
    return this.id === other.id && this.rowIndex === other.rowIndex && JSON.stringify(this.cells) === JSON.stringify(other.cells);
  }

  /** Whether any cell contains `query`, ignoring case and surrounding whitespace. An empty query matches everything. */
  matches(query) {
    const q = query.trim().toLowerCase();
    return !q || this.cells.some((c) => c.value.toLowerCase().includes(q));
  }
}
