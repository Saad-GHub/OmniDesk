// CSV export. Pure functions only so this is unit-testable.

/**
 * Quotes a value for CSV. Text starting with = + - @ would run as a formula when the file is
 * opened in Excel, and some of our text comes from outside, so it gets a leading apostrophe.
 */
function csvCell(value) {
  let text = value instanceof Date ? value.toISOString() : String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** `columns` is [[header, row => value], ...]. The BOM makes Excel read it as UTF-8. */
function toCsv(rows, columns) {
  const lines = [columns.map(([header]) => csvCell(header)), ...rows.map(row => columns.map(([, read]) => csvCell(read(row))))];
  return `\uFEFF${lines.map(line => line.join(',')).join('\r\n')}\r\n`;
}

module.exports = { csvCell, toCsv };
