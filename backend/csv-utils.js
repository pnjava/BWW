// backend/csv-utils.js
//
// Small helpers for reading profiles.csv and appending to results.csv.
// Both versions of the project (extension and backend) share the same
// CSV schema so the files are interchangeable.

const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse/sync');

const RESULTS_HEADER = 'url,name,title,status,timestamp\n';

// Parses a CSV file that has a single `url` column. Returns an array of
// URL strings. Blank lines are ignored.
function readProfilesCsv(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const rows = parse(raw, { columns: true, skip_empty_lines: true, trim: true });
  return rows.map(r => r.url).filter(Boolean);
}

// Ensures `results.csv` exists at the given path with the correct header.
// Safe to call repeatedly — only writes if the file is missing or empty.
function ensureResultsCsv(filePath) {
  const exists = fs.existsSync(filePath);
  const empty  = exists && fs.statSync(filePath).size === 0;
  if (!exists || empty) {
    fs.writeFileSync(filePath, RESULTS_HEADER);
  }
}

// Appends a single result row. We escape any embedded commas or quotes in
// name/title by wrapping those fields in double quotes.
function appendResult(filePath, row) {
  ensureResultsCsv(filePath);
  const safe = v => {
    const s = String(v ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const line = [row.url, safe(row.name), safe(row.title), row.status, row.timestamp].join(',') + '\n';
  fs.appendFileSync(filePath, line);
}

module.exports = {
  readProfilesCsv,
  ensureResultsCsv,
  appendResult,
  RESULTS_PATH: path.resolve(__dirname, '..', 'results.csv')
};
