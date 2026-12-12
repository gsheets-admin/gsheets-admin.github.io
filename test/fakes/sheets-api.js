// In-memory stand-in for the parts of the Google Sheets API (and the Drive API's file list) the app
// uses, served to the browser via Playwright request interception (see test/fixtures.js).
//
// It models what the app relies on, not the whole API:
// - Each row is an object holding its cells and its developer metadata, so inserting/deleting rows
//   moves metadata along with its row, as in the real API.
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
 * Cell values as tests write them: '' / undefined for empty, a string for a plain value, or
 * `{ formula, value }` for a formula and its computed value.
 */
function toCell(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'string') return v.startsWith('=') ? { formula: v, value: '' } : { value: v };
  return { formula: v.formula, value: v.value };
}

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
      sheets: sheets.map((s) => ({ sheetId: s.sheetId, title: s.title, rows: s.rows.map((r) => this.#newRow(r)) })),
    });
  }

  // ---- helpers for tests ----

  /** The sheet's values as a 2D array of strings, trailing empty cells/rows included as ''. */
  values(id, sheetTitle) {
    return this.#sheetByTitle(this.#spreadsheet(id), sheetTitle).rows.map((r) => r.cells.map((c) => c?.value ?? ''));
  }

  /** Developer metadata on each row: an array (per row) of `{ metadataId, metadataKey, visibility }`. */
  rowMetadata(id, sheetTitle) {
    return this.#sheetByTitle(this.#spreadsheet(id), sheetTitle).rows.map((r) => r.metadata);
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
    if (this.pickerAction === 'cancel') return { action: 'cancel' };
    const ids = fileIds.split(',');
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
      sheets: ss.sheets.map(({ sheetId, title }) => ({ properties: { sheetId, title } })),
    };
  }

  #getGrid(ss, range) {
    const sheet = this.#sheetByTitle(ss, parseRange(range).title);
    const lastNonEmpty = sheet.rows.findLastIndex((r) => r.cells.some((c) => c?.value || c?.formula));
    const cellJson = (c) => {
      if (!c) return {};
      const userEnteredValue = c.formula ? { formulaValue: c.formula } : { stringValue: c.value };
      return c.value ? { formattedValue: c.value, userEnteredValue } : { userEnteredValue };
    };
    const gridRowCount = Math.max(sheet.rows.length, 1000); // like a real sheet's mostly-empty grid
    return {
      sheets: [
        {
          data: [
            {
              rowData: sheet.rows.slice(0, lastNonEmpty + 1).map((r) => (r.cells.length ? { values: r.cells.map(cellJson) } : {})),
              rowMetadata: Array.from({ length: gridRowCount }, (_, i) => {
                const metadata = sheet.rows[i]?.metadata ?? [];
                return metadata.length ? { developerMetadata: metadata.map(({ metadataId, metadataKey }) => ({ metadataId, metadataKey })) } : {};
              }),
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
        const { sheetId, dimension, startIndex, endIndex } = dm.location?.dimensionRange ?? {};
        if (dimension !== 'ROWS' || endIndex !== startIndex + 1) {
          throw new HttpError(501, 'Fake Sheets API only supports metadata on a single row');
        }
        const sheet = this.#sheetById(ss, sheetId);
        return () => {
          while (sheet.rows.length <= startIndex) sheet.rows.push(this.#newRow([]));
          const metadata = { metadataId: this.#nextMetadataId++, metadataKey: dm.metadataKey, visibility: dm.visibility };
          sheet.rows[startIndex].metadata.push(metadata);
          replies.push({
            createDeveloperMetadata: { developerMetadata: { ...metadata, location: this.#rowLocation(sheet, startIndex) } },
          });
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
