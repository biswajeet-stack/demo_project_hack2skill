/**
 * Parsers that turn whatever the user brings (journal notes, calendar exports,
 * expense/activity CSVs, project logs, retrospectives) into one normalised
 * "evidence record" shape.
 *
 * This module runs in the browser (so raw files never leave the device) and is
 * imported unchanged by the Node test-suite.
 *
 * @typedef {'journal'|'calendar'|'expense'|'activity'|'project'|'retro'|'note'} RecordType
 *
 * @typedef {Object} EvidenceRecord
 * @property {string} id            Stable citation id, e.g. "E12".
 * @property {string} source        Original file name.
 * @property {RecordType} type
 * @property {string|null} date     ISO date (YYYY-MM-DD) or null when unknown.
 * @property {string} text          Human-readable content, clipped.
 * @property {number} [amount]      Money spent (expenses).
 * @property {string} [category]
 * @property {number} [durationMin] Event/activity length in minutes.
 * @property {boolean} private      Excluded from anything shareable.
 */

export const RECORD_TYPES = Object.freeze([
  'journal', 'calendar', 'expense', 'activity', 'project', 'retro', 'note',
]);

export const MAX_TEXT_LENGTH = 600;

const MONTHS = Object.freeze({
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
});

const pad = (n) => String(n).padStart(2, '0');

function toIso(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(y) || y < 1900 || y > 2100) return null;
  if (!Number.isInteger(m) || m < 1 || m > 12) return null;
  if (!Number.isInteger(d) || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return null; // e.g. 31 Feb
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * Extract the first recognisable date from a string.
 * Supports ISO (2026-03-14), compact ICS (20260314T...), "March 14, 2026",
 * "14 March 2026", month headings ("March 2026") and US slashes (3/14/2026).
 * @param {string} raw
 * @returns {string|null}
 */
export function normalizeDate(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  const s = raw.trim();

  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return toIso(m[1], m[2], m[3]);

  m = s.match(/^(\d{4})(\d{2})(\d{2})(?:T|$)/);
  if (m) return toIso(m[1], m[2], m[3]);

  m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return toIso(m[3], m[1], m[2]);

  const monthName = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  m = s.match(new RegExp(`${monthName}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})`, 'i'));
  if (m) return toIso(m[3], MONTHS[m[1].toLowerCase()], m[2]);

  m = s.match(new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s+${monthName}\\s+(\\d{4})`, 'i'));
  if (m) return toIso(m[3], MONTHS[m[2].toLowerCase()], m[1]);

  m = s.match(new RegExp(`${monthName}\\s+(\\d{4})`, 'i'));
  if (m) return toIso(m[2], MONTHS[m[1].toLowerCase()], 1);

  return null;
}

/** Collapse whitespace and clip to MAX_TEXT_LENGTH. */
export function cleanText(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH - 1)}…` : text;
}

/**
 * Guess the record type from a file name.
 * @param {string} fileName
 * @returns {RecordType}
 */
export function inferType(fileName) {
  const name = fileName.toLowerCase();
  if (name.endsWith('.ics')) return 'calendar';
  if (/retro|review|postmortem/.test(name)) return 'retro';
  if (/expense|spend|budget|transaction|bank/.test(name)) return 'expense';
  if (/activity|fitness|workout|steps|habit|strava/.test(name)) return 'activity';
  if (/project|log|sprint|jira|task/.test(name)) return 'project';
  if (/journal|diary|notes?/.test(name)) return 'journal';
  return name.endsWith('.csv') ? 'activity' : 'note';
}

/**
 * RFC 4180-style CSV parser (quoted fields, escaped quotes, CRLF).
 * @param {string} text
 * @returns {string[][]}
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
}

function findColumn(headers, pattern) {
  return headers.findIndex((h) => pattern.test(h));
}

/**
 * Convert CSV text into records, detecting date/amount/category/duration columns.
 * @param {string} text
 * @param {{source: string, type: RecordType}} meta
 * @returns {Omit<EvidenceRecord,'id'|'private'>[]}
 */
export function csvToRecords(text, { source, type }) {
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const col = {
    date: findColumn(headers, /date|day|when|time/),
    amount: findColumn(headers, /amount|cost|price|spend|total|value/),
    category: findColumn(headers, /categor|type|tag|kind/),
    duration: findColumn(headers, /duration|minutes|mins|hours/),
  };

  return rows.slice(1).map((cells) => {
    const record = {
      source,
      type,
      date: col.date >= 0 ? normalizeDate(cells[col.date] ?? '') : null,
      text: cleanText(headers.map((h, i) => `${h}: ${cells[i] ?? ''}`).join('; ')),
    };
    if (col.amount >= 0) {
      const amount = Number.parseFloat(String(cells[col.amount]).replace(/[^0-9.-]/g, ''));
      if (Number.isFinite(amount)) record.amount = amount;
    }
    if (col.category >= 0 && cells[col.category]) record.category = cleanText(cells[col.category]).slice(0, 60);
    if (col.duration >= 0) {
      const raw = Number.parseFloat(cells[col.duration]);
      if (Number.isFinite(raw)) record.durationMin = /hour/.test(headers[col.duration]) ? raw * 60 : raw;
    }
    return record;
  });
}

function icsDateTime(value) {
  const m = value.match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0));
}

/**
 * Parse an iCalendar (.ics) export into calendar records.
 * @param {string} text
 * @param {{source: string}} meta
 */
export function icsToRecords(text, { source }) {
  // Unfold continuation lines (RFC 5545 §3.1).
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const records = [];
  let event = null;

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') event = {};
    else if (line === 'END:VEVENT' && event) {
      const start = icsDateTime(event.DTSTART ?? '');
      const end = icsDateTime(event.DTEND ?? '');
      const record = {
        source,
        type: 'calendar',
        date: normalizeDate(event.DTSTART ?? ''),
        text: cleanText([event.SUMMARY, event.DESCRIPTION].filter(Boolean).join(' — ').replace(/\\n/g, ' ').replace(/\\,/g, ',')),
      };
      if (start !== null && end !== null && end > start) record.durationMin = Math.round((end - start) / 60000);
      if (record.text) records.push(record);
      event = null;
    } else if (event) {
      const sep = line.indexOf(':');
      if (sep > 0) {
        const key = line.slice(0, sep).split(';')[0].toUpperCase();
        event[key] = line.slice(sep + 1);
      }
    }
  }
  return records;
}

const ENTRY_START = /^(#{1,6}\s+.*|\s*[-*]?\s*(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}\/\d{4}|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}).*)$/i;

/**
 * Split free text (journal, project log, retro) into dated entries.
 * Entries start at a markdown heading or a line beginning with a date; a
 * heading with a month but no day (e.g. "## March 2026") dates the entries
 * beneath it that carry no date of their own.
 * @param {string} text
 * @param {{source: string, type: RecordType}} meta
 */
export function textToRecords(text, { source, type }) {
  const lines = text.split(/\r?\n/);
  const entries = [];
  let current = null;
  let inheritedDate = null;

  const flush = () => {
    // A heading with no body (document title, month header) is structure, not evidence.
    const bareHeading = current?.heading && current.lines.filter((l) => l.trim()).length <= 1;
    if (current && !bareHeading && cleanText(current.lines.join(' '))) {
      entries.push({ source, type, date: current.date, text: cleanText(current.lines.join(' ')) });
    }
  };

  for (const line of lines) {
    if (ENTRY_START.test(line)) {
      flush();
      const date = normalizeDate(line);
      const isMonthHeading = /^#{1,6}\s/.test(line) && date && !/\d{1,2}(st|nd|rd|th)?[,\s]+\d{4}|\d{4}-\d{1,2}-\d{1,2}/.test(line);
      if (isMonthHeading) inheritedDate = date;
      current = { date: date ?? inheritedDate, heading: /^#{1,6}\s/.test(line), lines: [line.replace(/^#{1,6}\s+/, '')] };
    } else if (line.trim() === '' && current && current.lines.length > 1 && !current.date) {
      flush();
      current = null;
    } else {
      if (!current) current = { date: inheritedDate, lines: [] };
      current.lines.push(line);
    }
  }
  flush();
  return entries;
}

/**
 * Parse any supported file into records (without ids).
 * @param {string} fileName
 * @param {string} text
 * @param {RecordType} [typeOverride]
 */
export function parseFile(fileName, text, typeOverride) {
  const type = RECORD_TYPES.includes(typeOverride) ? typeOverride : inferType(fileName);
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.ics') || text.includes('BEGIN:VCALENDAR')) return icsToRecords(text, { source: fileName });
  if (lower.endsWith('.csv')) return csvToRecords(text, { source: fileName, type });
  return textToRecords(text, { source: fileName, type });
}
