/**
 * CSV writing for exports.
 *
 * Three details that make the difference between "a file" and "a file Excel opens
 * correctly in an Indian gym office":
 *   - a UTF-8 BOM, so ₹ and Tamil names are not mojibake;
 *   - CRLF line endings, which is what Excel on Windows expects;
 *   - every cell escaped, and any cell that starts with a formula character
 *     neutralised (spreadsheet formula injection is a real risk when member names
 *     come from a form).
 */

/** @param {number} paise */
export function paiseToRupees(paise) {
  const value = Number(paise ?? 0);
  return (value / 100).toFixed(2);
}

/**
 * Escape one cell. Exported for tests: the rules are the part worth pinning.
 * @param {unknown} value
 */
export function escapeCell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);

  // A leading = + - @ (or tab/CR) makes Excel/Sheets treat the cell as a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;

  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

/**
 * @param {Array<{header:string, key:string, format?:(row:any)=>unknown}>} columns
 * @param {Array<Record<string, any>>} rows
 */
export function buildCsv(columns, rows) {
  const header = columns.map((column) => escapeCell(column.header)).join(',');
  const lines = rows.map((row) =>
    columns.map((column) => escapeCell(column.format ? column.format(row) : row[column.key])).join(','),
  );
  return `\uFEFF${[header, ...lines].join('\r\n')}\r\n`;
}

/**
 * @param {string} prefix
 * @param {string} from
 * @param {string} to
 */
export function csvFileName(prefix, from, to) {
  return `${prefix}-${from}-to-${to}.csv`;
}
