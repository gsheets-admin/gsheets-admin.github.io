// Thin wrappers over the Google Sheets and Drive endpoints this app uses: they build URLs and field
// masks, send the request, and return the raw response. Request bodies come from sheets-api-requests.js
// and responses are interpreted by sheets-api-responses.js.
import { request } from './google.js';

const API = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';

const quote = (sheetTitle) => `'${sheetTitle.replaceAll("'", "''")}'`;

// What each cell's text, formula and links are read from.
const CELL_FIELDS = 'formattedValue,userEnteredValue,hyperlink,textFormatRuns,chipRuns,userEnteredFormat.textFormat.link';
const METADATA_FIELDS = 'developerMetadata(metadataId,metadataKey)';
const GRID_MASK =
  'sheets(developerMetadata(metadataId,metadataKey,metadataValue),' +
  `data(rowData.values(${CELL_FIELDS}),rowMetadata.${METADATA_FIELDS},columnMetadata.${METADATA_FIELDS}))`;

/** The Drive files that are spreadsheets, most recently used first (up to 10). */
export function listSpreadsheetFiles() {
  const params = new URLSearchParams({
    q: "mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false",
    orderBy: 'recency desc',
    pageSize: '10',
    fields: 'files(id,name)',
  });
  return request('GET', `${DRIVE}?${params}`);
}

export function fetchSpreadsheet(id) {
  const fields = 'spreadsheetUrl,properties.title,sheets.properties(sheetId,title,index)';
  return request('GET', `${API}/${id}?fields=${encodeURIComponent(fields)}`);
}

export const fetchFileVersion = (id) => request('GET', `${DRIVE}/${id}?fields=version`);

/** One sheet's cells and the app's metadata on it. */
export function fetchSheetGrid(id, sheetTitle) {
  return request('GET', `${API}/${id}?ranges=${encodeURIComponent(quote(sheetTitle))}&fields=${encodeURIComponent(GRID_MASK)}`);
}

export const batchUpdate = (id, requests) => request('POST', `${API}/${id}:batchUpdate`, { requests });

export function appendRow(id, sheetTitle, body) {
  return request(
    'POST',
    `${API}/${id}/values/${encodeURIComponent(`${quote(sheetTitle)}!A1`)}:append` +
      '?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS',
    body,
  );
}
