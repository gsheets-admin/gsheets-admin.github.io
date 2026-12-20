// All navigation state lives in the URL hash, as a path plus optional query:
//
//   #/<id>                           list of the spreadsheet's sheets
//   #/<id>/<gid>                     list of records in a sheet   (?q=<search> filters it)
//   #/<id>/<gid>/<recordId>          view a record
//   #/<id>/<gid>/<recordId>/edit     edit a record
//   #/<id>/<gid>/new                 create a record
//
// `id` is the spreadsheet ID and `gid` the sheet ID, as in Google Sheets' own URLs.
export const NEW_RECORD = 'new';
const EDIT = 'edit';

/** A parsed, validated URL hash. Construct one directly, or with `NavState.parse()`; `toString()` gives the hash. */
export class NavState {
  id;
  gid;
  recordId; // a record id, NEW_RECORD, or null for the list view
  isEditing; // whether an existing record is shown as an edit form rather than read-only
  searchQuery; // filters the list view

  /** Missing or empty `id`, `gid` and `recordId` are treated as null. Throws if the combination is invalid. */
  constructor({ id = null, gid = null, recordId = null, isEditing = false, searchQuery = '' } = {}) {
    for (const [name, value] of Object.entries({ id, gid, recordId })) {
      if (value !== null && typeof value !== 'string') throw new TypeError(`NavState: ${name} must be a string`);
    }
    if (typeof isEditing !== 'boolean') throw new TypeError('NavState: isEditing must be a boolean');
    if (typeof searchQuery !== 'string') throw new TypeError('NavState: searchQuery must be a string');

    this.id = id || null;
    this.gid = gid || null;
    this.recordId = recordId || null;
    this.isEditing = isEditing;
    this.searchQuery = searchQuery;

    // Path segments are positional, so each one needs the ones before it.
    if (this.gid && !this.id) throw new Error('NavState: a sheet needs a spreadsheet');
    if (this.recordId && !this.gid) throw new Error('NavState: a record needs a sheet');
    if (this.isEditing && !this.recordId) throw new Error('NavState: editing needs a record');
    if (this.isEditing && this.recordId === NEW_RECORD) throw new Error('NavState: a new record cannot be edited');
  }

  /** Parse a URL hash such as `location.hash` (with or without the leading `#`). Throws if it's invalid. */
  static parse(hash) {
    const url = new URL(hash.replace(/^#/, '') || '/', 'https://placeholder'); // URL() just needs some base
    const segments = url.pathname.split('/').slice(1).map(decodeURIComponent);
    if (segments.at(-1) === '') segments.pop(); // allow a trailing slash
    const [id, gid, recordId, action, ...rest] = segments;
    if (rest.length || (action !== undefined && action !== EDIT)) {
      throw new Error(`Unrecognized URL: ${hash}`);
    }
    return new NavState({ id, gid, recordId, isEditing: action === EDIT, searchQuery: url.searchParams.get('q') ?? '' });
  }

  /** The state for a pasted Google Sheets URL (or bare spreadsheet ID): its spreadsheet and, if given, sheet. */
  static fromGoogleSheetsUrl(url) {
    const id = url.match(/\/spreadsheets\/d\/([\w-]+)/)?.[1] ?? url.trim();
    const gid = url.match(/[#&?]gid=(\d+)/)?.[1];
    return new NavState({ id, gid });
  }

  /** The hash of this page's sheet (or spreadsheet, if no sheet): just its `id` and `gid`. */
  sheetHash() {
    return new NavState({ id: this.id, gid: this.gid });
  }

  equals(other) {
    return other instanceof NavState && this.toString() === other.toString();
  }

  /** The hash as a string, with its leading `#`. */
  toString() {
    const path = [this.id, this.gid, this.recordId, this.isEditing && EDIT].filter(Boolean).map(encodeURIComponent);
    const query = this.searchQuery ? `?${new URLSearchParams({ q: this.searchQuery })}` : '';
    return `#/${path.join('/')}${query}`;
  }
}
