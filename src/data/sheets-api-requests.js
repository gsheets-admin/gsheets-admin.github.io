// Pure builders of Sheets API request bodies from app data (and a reader of one response), for
// sheets-api.js to send. Everything private to this app is tagged as PROJECT-visible developer
// metadata, which keeps it private to this app's Google Cloud project, so other apps' metadata can't
// collide with the generic keys.
import { COLUMN_KEY, HEADER_KEY, ROW_KEY, SETTINGS_KEY } from './sheets-metadata-keys.js';

function createMetadata(metadataKey, location, metadataValue) {
  return { createDeveloperMetadata: { developerMetadata: { metadataKey, metadataValue, visibility: 'PROJECT', location } } };
}

const dimensionLocation = (sheetId, dimension, index) => ({
  dimensionRange: { sheetId, dimension, startIndex: index, endIndex: index + 1 },
});

export const tagRow = (sheetId, rowIndex) => createMetadata(ROW_KEY, dimensionLocation(sheetId, 'ROWS', rowIndex));
export const tagHeaderRow = (sheetId, rowIndex) => createMetadata(HEADER_KEY, dimensionLocation(sheetId, 'ROWS', rowIndex));
export const tagColumn = (sheetId, col) => createMetadata(COLUMN_KEY, dimensionLocation(sheetId, 'COLUMNS', col));

export const untagMetadata = (metadataId) => ({
  deleteDeveloperMetadata: { dataFilter: { developerMetadataLookup: { metadataId: Number(metadataId) } } },
});

/** Requests to save the sheet's settings: an update of their metadata entry, or its creation if `metadataId` is null. */
export function saveSettings(sheetId, metadataId, { titleField, hiddenFields }) {
  const value = JSON.stringify({ titleField, ...(hiddenFields.length && { hiddenFields }) });
  return metadataId
    ? {
        updateDeveloperMetadata: {
          dataFilters: [{ developerMetadataLookup: { metadataId } }],
          developerMetadata: { metadataValue: value },
          fields: 'metadataValue',
        },
      }
    : createMetadata(SETTINGS_KEY, { sheetId }, value);
}

/** The metadataId (as a string) from the reply to a `createDeveloperMetadata` request. */
export const createdMetadataId = (reply) => String(reply.createDeveloperMetadata.developerMetadata.metadataId);

/** Body for appending one row of `[{ col, value }]`, leaving other columns blank. */
export function appendRowBody(values) {
  const row = [];
  for (const { col, value } of values) row[col] = value;
  return { values: [Array.from(row, (v) => v ?? '')] };
}

/** The (0-based) index of the row an append response says it wrote to. */
export const appendedRowIndex = (res) => Number(res.updates.updatedRange.match(/!\$?[A-Z]+\$?(\d+)/)[1]) - 1;
