/**
 * @typedef {{
 *   value: string,
 *   formula: boolean,
 *   richText: boolean,
 *   smartChips: boolean,
 *   link: string | null,
 *   runFormat: object | null,
 *   segments: { text: string, link: string | null }[],
 * }} Cell
 * - richText: the text's formatting varies within it (e.g. a link on only part of it), which the app can't edit
 * - smartChips: the text has smart chips ("pills" linking to Drive files, people, etc.), which the app can't edit
 * - link: the URL that all of the cell's text links to, if any (not counting formulas or rich text)
 * - runFormat: the text format of a single text format run covering all of the text, if it has one (incl. its link)
 * - segments: the text, split for display into pieces that link somewhere or don't
 */

/** @typedef {{ value: string, link: string | null }} Draft A cell's value (and link) as edited in a form */

const isCell = (c) =>
  typeof c?.value === 'string' &&
  typeof c.formula === 'boolean' &&
  typeof c.richText === 'boolean' &&
  typeof c.smartChips === 'boolean' &&
  (c.link === null || typeof c.link === 'string') &&
  Array.isArray(c.segments);

/** One record: a non-empty row of a sheet, below its header row. Throws on construction if invalid. */
export class Record {
  id; // the `metadataId` of the developer metadata tagging the record's row (see sheets.js)
  rowIndex; // the row's position in the sheet as loaded (from 0); it may since have moved
  cells; // Cell[], parallel to the sheet's fields

  constructor({ id, rowIndex, cells }) {
    if (typeof id !== 'string' || !id) throw new TypeError('Record: id must be a non-empty string');
    if (!Number.isInteger(rowIndex) || rowIndex < 0) throw new TypeError('Record: rowIndex must be an integer >= 0');
    if (!Array.isArray(cells) || !cells.every(isCell)) throw new TypeError('Record: cells must be Cell[]');
    Object.assign(this, { id, rowIndex, cells });
  }

  /** Form drafts for editing the record: `Draft[]`, parallel to the cells. */
  get drafts() {
    return this.cells.map((c) => ({ value: c.value, link: c.link }));
  }

  /** Whether a cell can be edited here: not a formula's result, nor text formatted (or with smart chips) in ways the app can't edit. */
  static isEditable(cell) {
    return !cell.formula && !cell.richText && !cell.smartChips;
  }

  /** Whether any cell contains `query`, ignoring case and surrounding whitespace. An empty query matches everything. */
  matches(query) {
    const q = query.trim().toLowerCase();
    return !q || this.cells.some((c) => c.value.toLowerCase().includes(q));
  }

  /** Whether `drafts` (parallel to the cells) differ from the record's. */
  differsFrom(drafts) {
    return drafts.some((d, i) => d.value !== this.cells[i].value || d.link !== this.cells[i].link);
  }
}
