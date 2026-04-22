// backend/__tests__/csv-utils.test.js
//
// Unit tests for the small CSV helpers. Pure I/O helpers are a good first
// target for tests because they have no external dependencies — we just
// write to a tmp file and read it back.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  readProfilesCsv,
  ensureResultsCsv,
  appendResult
} = require('../csv-utils');

// Creates a unique tmp path for each test. We clean up in afterEach so
// one failing test cannot pollute the next one's filesystem state.
let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bww-csv-'));
});
afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('readProfilesCsv', () => {
  test('parses a simple single-column csv', () => {
    const p = path.join(tmpDir, 'profiles.csv');
    fs.writeFileSync(p, 'url\nhttp://localhost:3000/profile/1\nhttp://localhost:3000/profile/2\n');
    expect(readProfilesCsv(p)).toEqual([
      'http://localhost:3000/profile/1',
      'http://localhost:3000/profile/2'
    ]);
  });

  test('skips blank lines and trims whitespace', () => {
    const p = path.join(tmpDir, 'profiles.csv');
    fs.writeFileSync(p, 'url\n\n  http://localhost:3000/profile/1  \n\nhttp://localhost:3000/profile/2\n');
    expect(readProfilesCsv(p)).toEqual([
      'http://localhost:3000/profile/1',
      'http://localhost:3000/profile/2'
    ]);
  });

  test('returns empty array for a header-only file', () => {
    const p = path.join(tmpDir, 'profiles.csv');
    fs.writeFileSync(p, 'url\n');
    expect(readProfilesCsv(p)).toEqual([]);
  });
});

describe('ensureResultsCsv', () => {
  test('creates the file with a header when missing', () => {
    const p = path.join(tmpDir, 'results.csv');
    ensureResultsCsv(p);
    expect(fs.readFileSync(p, 'utf8')).toBe('url,name,title,status,timestamp\n');
  });

  test('writes a header to an existing but empty file', () => {
    const p = path.join(tmpDir, 'results.csv');
    fs.writeFileSync(p, '');
    ensureResultsCsv(p);
    expect(fs.readFileSync(p, 'utf8')).toBe('url,name,title,status,timestamp\n');
  });

  test('leaves a non-empty file untouched', () => {
    const p = path.join(tmpDir, 'results.csv');
    const existing = 'url,name,title,status,timestamp\nhttp://x,Ada,Eng,ok,2026-01-01T00:00:00Z\n';
    fs.writeFileSync(p, existing);
    ensureResultsCsv(p);
    expect(fs.readFileSync(p, 'utf8')).toBe(existing);
  });
});

describe('appendResult', () => {
  test('appends a plain row after the header', () => {
    const p = path.join(tmpDir, 'results.csv');
    appendResult(p, {
      url: 'http://localhost:3000/profile/1',
      name: 'Ada Lovelace',
      title: 'Engineer at Difference Co',
      status: 'ok',
      timestamp: '2026-01-01T00:00:00Z'
    });
    expect(fs.readFileSync(p, 'utf8')).toBe(
      'url,name,title,status,timestamp\n' +
      'http://localhost:3000/profile/1,Ada Lovelace,Engineer at Difference Co,ok,2026-01-01T00:00:00Z\n'
    );
  });

  test('escapes commas by wrapping the field in double quotes', () => {
    const p = path.join(tmpDir, 'results.csv');
    appendResult(p, {
      url: 'http://x',
      name: 'Doe, Jane',
      title: 'Manager, Ops',
      status: 'ok',
      timestamp: 't'
    });
    const line = fs.readFileSync(p, 'utf8').split('\n')[1];
    expect(line).toBe('http://x,"Doe, Jane","Manager, Ops",ok,t');
  });

  test('escapes embedded double quotes by doubling them', () => {
    const p = path.join(tmpDir, 'results.csv');
    appendResult(p, {
      url: 'http://x',
      name: 'He said "hi"',
      title: 't',
      status: 'ok',
      timestamp: 'ts'
    });
    const line = fs.readFileSync(p, 'utf8').split('\n')[1];
    expect(line).toBe('http://x,"He said ""hi""",t,ok,ts');
  });

  test('handles missing name/title as empty strings', () => {
    const p = path.join(tmpDir, 'results.csv');
    appendResult(p, {
      url: 'http://x',
      name: undefined,
      title: null,
      status: 'failed',
      timestamp: 'ts'
    });
    const line = fs.readFileSync(p, 'utf8').split('\n')[1];
    expect(line).toBe('http://x,,,failed,ts');
  });

  test('appending multiple rows preserves order', () => {
    const p = path.join(tmpDir, 'results.csv');
    appendResult(p, { url: 'a', name: 'A', title: 'ta', status: 'ok', timestamp: '1' });
    appendResult(p, { url: 'b', name: 'B', title: 'tb', status: 'failed', timestamp: '2' });
    const lines = fs.readFileSync(p, 'utf8').split('\n').filter(Boolean);
    expect(lines).toEqual([
      'url,name,title,status,timestamp',
      'a,A,ta,ok,1',
      'b,B,tb,failed,2'
    ]);
  });
});
