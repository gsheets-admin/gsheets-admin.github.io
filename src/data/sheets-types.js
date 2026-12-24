// Shared JSDoc typedefs for the records-and-fields view of a sheet (see sheets.js). Types only: this
// file has no runtime code, and is imported with `import('./sheets-types.js').Name`.

/** @typedef {{ sheetId: number, title: string, index?: number }} SheetProperties (index: Google omits a zero one) */
/** @typedef {{ col: number, name: string, id: string | null }} Field (id: from column metadata, if assigned) */
/** @typedef {{ metadataId: number | null, titleField: string | null, hiddenFields: string[] }} SheetSettings (field IDs: titleField, and the fields hidden from the list view) */
/** @typedef {{ rowIndex: number, metadataId: string | null }} HeaderRow (metadataId: null if the row isn't tagged yet) */

export {};
