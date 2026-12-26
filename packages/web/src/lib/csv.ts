type Cell = string | number | boolean | null

// Keep numbers and booleans typed, and formula-like strings literal in spreadsheets.
function cell(value: Cell) {
  if (value === null) return ''
  if (typeof value !== 'string') return String(value)
  const text = /^\s*[=+@-]/u.test(value) ? "'" + value : value
  return '"' + text.replaceAll('"', '""') + '"'
}

export function csv(columns: string[], rows: Cell[][]) {
  const lines = rows.map((row) => row.map(cell).join(','))
  return '\ufeff' + [columns.join(','), ...lines].join('\r\n') + '\r\n'
}
