// Header row inference for sheets that don't have one chosen yet.
const HEADER_SCAN_ROWS = 10;

/**
 * Index of the header row, for a sheet that doesn't have one chosen yet: of the top few rows, the one
 * reaching furthest right, i.e. with the rightmost non-empty cell (the first, on a tie). That skips
 * blank rows and short title rows above the header, and tolerates blank cells inside it. Row 0 if
 * all are empty.
 * @param {{ formattedValue?: string }[][]} rows the sheet's rows of API CellData
 */
export function detectHeaderRow(rows) {
  let best = 0;
  let bestReach = -1;
  rows.slice(0, HEADER_SCAN_ROWS).forEach((row, i) => {
    const reach = row.findLastIndex((c) => c.formattedValue);
    if (reach > bestReach) [best, bestReach] = [i, reach];
  });
  return best;
}
