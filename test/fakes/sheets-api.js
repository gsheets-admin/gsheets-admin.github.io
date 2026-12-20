// In-memory stand-in for the parts of the Google Sheets API (and the Drive API's file list) the app
// uses, served to the browser via Playwright request interception (see test/fixtures.js).
//
// It models what the app relies on, not the whole API:
// - Each row is an object holding its cells and its developer metadata, so inserting/deleting rows
//   moves metadata along with its row, as in the real API. Column and sheet-level metadata are kept
//   per sheet (the fake can't insert or delete columns).
// - A spreadsheet is invisible (404, and absent from Drive's file list) until "picked" in the Picker,
//   as with the `drive.file` scope. The file list puts the most recently picked first.
// - Requests need the current fake access token, or get a 401.
//
// It encodes our *understanding* of the API: tests passing against it doesn't prove the real API
// behaves the same way.

const BASE_PATH = '/v4/spreadsheets/';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Cell values as tests write them: '' / undefined for empty, a string for a plain value,
 * `{ formula, value, hyperlink? }` for a formula and its computed value (`hyperlink` for =HYPERLINK()),
 * `{ value, link }` for text linked all over (stored as Google Sheets' UI does: as one text format run),
 * `{ value, runs?, cellLink? }` for text with the given `textFormatRuns` and/or a cell-level link, or
 * `{ value, chipRuns }` for text with smart chips. As read from the real API, `chipRuns` index the
 * text as displayed (a chip's title, not the "@" placeholder used when writing chips), and include the
 * unchipped runs between chips, with empty chips.
 *
 * Stored as `{ value, formula?, hyperlink?, runs?, cellLink?, chipRuns? }`, or null for empty.
 */
function toCell(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'string') return v.startsWith('=') ? { formula: v, value: '' } : { value: v };
  if (v.formula) return { formula: v.formula, value: v.value, hyperlink: v.hyperlink };
  if (v.link) return { value: v.value, runs: [{ format: { link: { uri: v.link } } }] };
  if (v.chipRuns) return { value: v.value, chipRuns: v.chipRuns };
  return { value: v.value, runs: v.runs, cellLink: v.cellLink };
}

const UPDATE_CELLS_FIELDS = 'userEnteredValue,textFormatRuns,userEnteredFormat.textFormat.link';

const colIndex = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

function colLetter(col) {
  let s = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Parse `'Sheet Title'!C5`, `Title!A1`, or `'Sheet Title'` into `{ title, row, col }` (0-based). */
function parseRange(range) {
  const m = range.match(/^(?:'((?:[^']|'')*)'|([^!']+))(?:!([A-Z]+)(\d+))?$/);
  if (!m) throw new HttpError(400, `Fake Sheets API can't parse range: ${range}`);
  const title = m[1] != null ? m[1].replaceAll("''", "'") : m[2];
  return { title, col: m[3] ? colIndex(m[3]) : null, row: m[4] ? Number(m[4]) - 1 : null };
}

const formatTitle = (title) => (/^[A-Za-z0-9_]+$/.test(title) ? title : `'${title.replaceAll("'", "''")}'`);

export class FakeSheetsApi {
  token = 'fake-token-1';
  /** Every request the app made: `{ method, path, body }`, with `path` URL-decoded. */
  requests = [];
  /** What the fake Picker does when shown: 'pick' the requested file, or 'cancel'. */
  pickerAction = 'pick';
  /** The spreadsheet the "user" chooses when the Picker opens without a preselected file. */
  pickerChoice = null;

  #spreadsheets = new Map();
  #nextMetadataId = 1000;
  #lastGrantedAt = 0; // stands in for Drive's "recency" ordering

  /**
   * @param {{ id: string, title: string, granted?: boolean,
   *           sheets: { sheetId: number, title: string, rows: any[][] }[] }} spreadsheet
   */
  addSpreadsheet({ id, title, granted = true, sheets }) {
    this.#spreadsheets.set(id, {
      title,
      granted,
      grantedAt: granted ? ++this.#lastGrantedAt : null,
      sheets: sheets.map((s) => ({
        sheetId: s.sheetId,
        title: s.title,
        rows: s.rows.map((r) => this.#newRow(r)),
        columnMetadata: [], // per column: array of metadata
        metadata: [], // sheet-level
      })),
    });
  }

  // ---- helpers for tests ----

  /** The sheet's values as a 2D array of strings, trailing empty cells/rows included as ''. */
  values(id, sheetTitle) {
    return this.#sheetByTitle(this.#spreadsheet(id), sheetTitle).rows.map((r) => r.cells.map((c) => c?.value ?? ''));
  }

  /** A cell as stored (see `toCell`), or null if empty. */
  cell(id, sheetTitle, rowIndex, col) {
    return this.#sheetByTitle(this.#spreadsheet(id), sheetTitle).rows[rowIndex]?.cells[col] ?? null;
  }

  /** Developer metadata on each row: an array (per row) of `{ metadataId, metadataKey, visibility }`. */
  rowMetadata(id, sheetTitle) {
    return this.#sheetByTitle(this.#spreadsheet(id), sheetTitle).rows.map((r) => r.metadata);
  }

  /** Developer metadata on each column (up to the last with any), like `rowMetadata`. */
  columnMetadata(id, sheetTitle) {
    return Array.from(this.#sheetByTitle(this.#spreadsheet(id), sheetTitle).columnMetadata, (m) => m ?? []);
  }

  /** Sheet-level developer metadata: `{ metadataId, metadataKey, metadataValue, visibility }[]`. */
  sheetMetadata(id, sheetTitle) {
    return this.#sheetByTitle(this.#spreadsheet(id), sheetTitle).metadata;
  }

  /** Simulate someone inserting a row in Google Sheets' own UI. */
  insertRow(id, sheetTitle, rowIndex, values) {
    this.#sheetByTitle(this.#spreadsheet(id), sheetTitle).rows.splice(rowIndex, 0, this.#newRow(values));
  }

  /** Simulate the access token expiring: the app's current token stops working. */
  expireToken() {
    this.token = `fake-token-${Number(this.token.split('-').pop()) + 1}`;
  }

  /** Requests of a given method whose path (URL-decoded) matches `pattern`. */
  requestsMatching(method, pattern) {
    return this.requests.filter((r) => r.method === method && pattern.test(r.path));
  }

  // ---- hooks for the fake Google client libraries ----

  issueToken() {
    return this.token;
  }

  pick(fileIds) {
    const ids = fileIds ? fileIds.split(',') : [this.pickerChoice].filter(Boolean);
    if (this.pickerAction === 'cancel' || !ids.length) return { action: 'cancel' };
    for (const id of ids) {
      const ss = this.#spreadsheets.get(id);
      if (ss) Object.assign(ss, { granted: true, grantedAt: ++this.#lastGrantedAt });
    }
    return { action: 'picked', docs: ids.map((id) => ({ id })) };
  }

  // ---- HTTP ----

  /** Playwright route handler for https://sheets.googleapis.com/** and https://www.googleapis.com/drive/v3/files */
  async handle(route) {
    const req = route.request();
    const url = new URL(req.url());
    const path = decodeURIComponent(url.pathname + url.search);
    const body = req.postData() ? JSON.parse(req.postData()) : undefined;
    this.requests.push({ method: req.method(), path, body });
    try {
      if (req.headers().authorization !== `Bearer ${this.token}`) throw new HttpError(401, 'Invalid Credentials');
      const json = this.#dispatch(req.method(), url, body);
      await route.fulfill({ json });
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      await route.fulfill({ status: e.status, json: { error: { code: e.status, message: e.message } } });
    }
  }

  #dispatch(method, url, body) {
    if (url.hostname === 'www.googleapis.com') {
      if (method === 'GET' && url.pathname === '/drive/v3/files') return this.#listFiles(url.searchParams);
      throw new HttpError(501, `Fake Drive API doesn't implement ${method} ${url.pathname}`);
    }
    const rest = decodeURIComponent(url.pathname).slice(BASE_PATH.length);
    const [, id, suffix] = rest.match(/^([^/:]+)(.*)$/);
    const ss = this.#spreadsheet(id);

    if (method === 'GET' && suffix === '') {
      return url.searchParams.has('ranges') ? this.#getGrid(ss, url.searchParams.get('ranges')) : this.#getProperties(id, ss);
    }
    if (method === 'POST' && suffix === ':batchUpdate') return this.#batchUpdate(ss, body);
    if (method === 'GET' && suffix.startsWith('/developerMetadata/')) {
      return this.#getMetadata(ss, Number(suffix.split('/').pop()));
    }
    if (method === 'POST' && suffix === '/values:batchUpdate') return this.#valuesBatchUpdate(ss, body);
    const append = suffix.match(/^\/values\/(.+):append$/);
    if (method === 'POST' && append) return this.#append(ss, parseRange(append[1]), url.searchParams, body);

    throw new HttpError(501, `Fake Sheets API doesn't implement ${method} ${url.pathname}`);
  }

  #listFiles(params) {
    if (!params.get('q')?.includes("mimeType = 'application/vnd.google-apps.spreadsheet'")) {
      throw new HttpError(501, 'Fake Drive API only lists spreadsheets');
    }
    const files = [...this.#spreadsheets]
      .filter(([, ss]) => ss.granted)
      .sort(([, a], [, b]) => b.grantedAt - a.grantedAt)
      .map(([id, ss]) => ({ id, name: ss.title }));
    return { files: files.slice(0, Number(params.get('pageSize') ?? 100)) };
  }

  #getProperties(id, ss) {
    return {
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}/edit`,
      properties: { title: ss.title },
      sheets: ss.sheets.map(({ sheetId, title }, index) => ({ properties: { sheetId, title, index } })),
    };
  }

  #getGrid(ss, range) {
    const sheet = this.#sheetByTitle(ss, parseRange(range).title);
    const lastNonEmpty = sheet.rows.findLastIndex((r) => r.cells.some((c) => c?.value || c?.formula));
    const cellJson = (c) => {
      if (!c) return {};
      const userEnteredValue = c.formula ? { formulaValue: c.formula } : { stringValue: c.value };
      // `hyperlink` is set when the cell links to exactly one place.
      const links = new Set((c.formula ? [c.hyperlink] : [...(c.runs ?? []).map((r) => r.format?.link?.uri), c.cellLink]).filter(Boolean));
      return {
        ...(c.value && { formattedValue: c.value }),
        userEnteredValue,
        ...(links.size === 1 && { hyperlink: [...links][0] }),
        ...(c.runs && { textFormatRuns: c.runs }),
        ...(c.chipRuns && { chipRuns: c.chipRuns }),
        ...(c.cellLink && { userEnteredFormat: { textFormat: { link: { uri: c.cellLink } } } }),
      };
    };
    const gridRowCount = Math.max(sheet.rows.length, 1000); // like a real sheet's mostly-empty grid
    const gridColumnCount = Math.max(...sheet.rows.map((r) => r.cells.length), sheet.columnMetadata.length, 26);
    const metadataJson = (metadata) =>
      metadata?.length ? { developerMetadata: metadata.map(({ metadataId, metadataKey }) => ({ metadataId, metadataKey })) } : {};
    return {
      sheets: [
        {
          ...(sheet.metadata.length && {
            developerMetadata: sheet.metadata.map(({ metadataId, metadataKey, metadataValue }) => ({ metadataId, metadataKey, metadataValue })),
          }),
          data: [
            {
              rowData: sheet.rows.slice(0, lastNonEmpty + 1).map((r) => (r.cells.length ? { values: r.cells.map(cellJson) } : {})),
              rowMetadata: Array.from({ length: gridRowCount }, (_, i) => metadataJson(sheet.rows[i]?.metadata)),
              columnMetadata: Array.from({ length: gridColumnCount }, (_, i) => metadataJson(sheet.columnMetadata[i])),
            },
          ],
        },
      ],
    };
  }

  #batchUpdate(ss, { requests }) {
    // Validate everything first: the real API applies a batch atomically.
    const replies = [];
    const actions = requests.map((request) => {
      const [type] = Object.keys(request);
      if (type === 'createDeveloperMetadata') {
        const dm = request.createDeveloperMetadata.developerMetadata;
        if (!dm.metadataKey) throw new HttpError(400, 'metadataKey is required');
        if (!['DOCUMENT', 'PROJECT'].includes(dm.visibility)) throw new HttpError(400, 'visibility is required');
        const newMetadata = () => ({
          metadataId: this.#nextMetadataId++,
          metadataKey: dm.metadataKey,
          ...(dm.metadataValue != null && { metadataValue: dm.metadataValue }),
          visibility: dm.visibility,
        });
        const reply = (metadata, location) => replies.push({ createDeveloperMetadata: { developerMetadata: { ...metadata, location } } });

        if (dm.location?.sheetId != null) {
          const sheet = this.#sheetById(ss, dm.location.sheetId);
          return () => {
            const metadata = newMetadata();
            sheet.metadata.push(metadata);
            reply(metadata, { locationType: 'SHEET', sheetId: sheet.sheetId });
          };
        }
        const { sheetId, dimension, startIndex, endIndex } = dm.location?.dimensionRange ?? {};
        if (endIndex !== startIndex + 1) throw new HttpError(501, 'Fake Sheets API only supports metadata on a single row or column');
        const sheet = this.#sheetById(ss, sheetId);
        if (dimension === 'COLUMNS') {
          return () => {
            const metadata = newMetadata();
            (sheet.columnMetadata[startIndex] ??= []).push(metadata);
            reply(metadata, { locationType: 'COLUMN', dimensionRange: { sheetId, dimension, startIndex, endIndex } });
          };
        }
        if (dimension !== 'ROWS') throw new HttpError(400, `Invalid dimension: ${dimension}`);
        return () => {
          while (sheet.rows.length <= startIndex) sheet.rows.push(this.#newRow([]));
          const metadata = newMetadata();
          sheet.rows[startIndex].metadata.push(metadata);
          reply(metadata, this.#rowLocation(sheet, startIndex));
        };
      }
      if (type === 'updateDeveloperMetadata') {
        const { dataFilters, developerMetadata, fields } = request.updateDeveloperMetadata;
        if (fields !== 'metadataValue') throw new HttpError(501, 'Fake Sheets API only updates metadataValue');
        const targets = dataFilters.map(({ developerMetadataLookup }) => {
          const metadataId = developerMetadataLookup?.metadataId;
          const found = this.#allMetadata(ss).find((m) => m.metadataId === metadataId);
          if (!found) throw new HttpError(501, 'Fake Sheets API only looks up existing metadata by metadataId');
          return found;
        });
        return () => {
          for (const m of targets) m.metadataValue = developerMetadata.metadataValue;
          replies.push({ updateDeveloperMetadata: { developerMetadata: targets } });
        };
      }
      if (type === 'deleteDeveloperMetadata') {
        const metadataId = request.deleteDeveloperMetadata.dataFilter?.developerMetadataLookup?.metadataId;
        if (!this.#allMetadata(ss).some((m) => m.metadataId === metadataId)) {
          throw new HttpError(501, 'Fake Sheets API only deletes existing metadata by metadataId');
        }
        return () => {
          for (const sheet of ss.sheets) {
            for (const row of sheet.rows) row.metadata = row.metadata.filter((m) => m.metadataId !== metadataId);
            sheet.metadata = sheet.metadata.filter((m) => m.metadataId !== metadataId);
            sheet.columnMetadata = sheet.columnMetadata.map((ms) => ms?.filter((m) => m.metadataId !== metadataId));
          }
          replies.push({ deleteDeveloperMetadata: { deletedDeveloperMetadata: [] } });
        };
      }
      if (type === 'updateCells') {
        const { start, rows, fields } = request.updateCells;
        if (fields !== UPDATE_CELLS_FIELDS) throw new HttpError(501, `Fake Sheets API only updates cells' ${UPDATE_CELLS_FIELDS}`);
        if (rows.length !== 1 || rows[0].values.length !== 1) throw new HttpError(501, 'Fake Sheets API only updates single cells');
        const sheet = this.#sheetById(ss, start.sheetId);
        const { userEnteredValue, textFormatRuns, userEnteredFormat } = rows[0].values[0];
        const value = userEnteredValue?.stringValue ?? '';
        if (userEnteredValue && !('stringValue' in userEnteredValue)) throw new HttpError(501, 'Fake Sheets API only writes stringValue cells');
        if (textFormatRuns?.some((r) => !(r.startIndex >= 0 && r.startIndex < value.length))) {
          throw new HttpError(400, 'textFormatRuns must start within the text');
        }
        return () => {
          while (sheet.rows.length <= start.rowIndex) sheet.rows.push(this.#newRow([]));
          const cellLink = userEnteredFormat?.textFormat?.link?.uri;
          sheet.rows[start.rowIndex].cells[start.columnIndex] = value ? { value, runs: textFormatRuns, cellLink } : null;
          replies.push({});
        };
      }
      if (type === 'deleteDimension') {
        const { sheetId, dimension, startIndex, endIndex } = request.deleteDimension.range;
        if (dimension !== 'ROWS') throw new HttpError(501, 'Fake Sheets API only deletes rows');
        const sheet = this.#sheetById(ss, sheetId);
        return () => {
          sheet.rows.splice(startIndex, endIndex - startIndex);
          replies.push({});
        };
      }
      throw new HttpError(501, `Fake Sheets API doesn't implement batchUpdate request ${type}`);
    });
    actions.forEach((apply) => apply());
    return { replies };
  }

  #getMetadata(ss, metadataId) {
    for (const sheet of ss.sheets) {
      const rowIndex = sheet.rows.findIndex((r) => r.metadata.some((m) => m.metadataId === metadataId));
      if (rowIndex >= 0) {
        const metadata = sheet.rows[rowIndex].metadata.find((m) => m.metadataId === metadataId);
        return { ...metadata, location: this.#rowLocation(sheet, rowIndex) };
      }
    }
    throw new HttpError(404, `No developer metadata with ID ${metadataId}`);
  }

  #valuesBatchUpdate(ss, { valueInputOption, data }) {
    if (valueInputOption !== 'USER_ENTERED') throw new HttpError(501, 'Fake Sheets API only supports USER_ENTERED');
    for (const { range, values } of data) {
      const { title, row, col } = parseRange(range);
      if (row == null || values.length !== 1 || values[0].length !== 1) {
        throw new HttpError(501, 'Fake Sheets API only supports single-cell value updates');
      }
      const sheet = this.#sheetByTitle(ss, title);
      while (sheet.rows.length <= row) sheet.rows.push(this.#newRow([]));
      sheet.rows[row].cells[col] = toCell(values[0][0]);
    }
    return { totalUpdatedCells: data.length };
  }

  #append(ss, { title }, params, { values }) {
    if (params.get('valueInputOption') !== 'USER_ENTERED') throw new HttpError(501, 'Fake Sheets API only supports USER_ENTERED');
    if (params.get('insertDataOption') !== 'INSERT_ROWS') throw new HttpError(501, 'Fake Sheets API only supports INSERT_ROWS');
    const sheet = this.#sheetByTitle(ss, title);
    // The real API appends after the last row of the "table" found at the given range; for a sheet
    // that's one contiguous table, that's after the last non-empty row.
    const rowIndex = sheet.rows.findLastIndex((r) => r.cells.some((c) => c)) + 1;
    sheet.rows.splice(rowIndex, 0, ...values.map((v) => this.#newRow(v)));
    const width = Math.max(...values.map((v) => v.length));
    const first = rowIndex + 1;
    const last = rowIndex + values.length;
    return { updates: { updatedRange: `${formatTitle(title)}!A${first}:${colLetter(width - 1)}${last}` } };
  }

  // ---- internals ----

  #allMetadata(ss) {
    return ss.sheets.flatMap((sheet) => [...sheet.metadata, ...sheet.columnMetadata.flat(), ...sheet.rows.flatMap((r) => r.metadata)]);
  }

  #newRow(values) {
    return { cells: values.map(toCell), metadata: [] };
  }

  #rowLocation(sheet, rowIndex) {
    return {
      locationType: 'ROW',
      dimensionRange: { sheetId: sheet.sheetId, dimension: 'ROWS', startIndex: rowIndex, endIndex: rowIndex + 1 },
    };
  }

  #spreadsheet(id) {
    const ss = this.#spreadsheets.get(id);
    // With the drive.file scope, files the user hasn't picked for the app look nonexistent.
    if (!ss?.granted) throw new HttpError(404, 'Requested entity was not found.');
    return ss;
  }

  #sheetByTitle(ss, title) {
    const sheet = ss.sheets.find((s) => s.title === title);
    if (!sheet) throw new HttpError(400, `Unable to parse range: ${title}`);
    return sheet;
  }

  #sheetById(ss, sheetId) {
    const sheet = ss.sheets.find((s) => s.sheetId === sheetId);
    if (!sheet) throw new HttpError(400, `No grid with id: ${sheetId}`);
    return sheet;
  }
}
