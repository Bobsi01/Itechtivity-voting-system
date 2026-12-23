function escapeCsvField(field: unknown): string {

  if (field === null || field === undefined) {
    return '""';
  }

  // A leading formula character would run as a formula when the file is opened in a spreadsheet
  const text = String(field);
  const safeText = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;

  return `"${safeText.replace(/"/g, '""')}"`;
}

/** Builds a CSV that Excel opens as UTF-8, so names such as Peña stay readable. */
export function buildCsv(header: string[], rows: unknown[][]): string {

  return `\uFEFF${[header, ...rows].map((row) => row.map(escapeCsvField).join(',')).join('\r\n')}`;
}
