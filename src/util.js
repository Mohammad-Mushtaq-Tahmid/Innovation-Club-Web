// Small helpers: validation, formatting, CSV and calendar output.
import crypto from 'node:crypto';
import nunjucks from 'nunjucks';
import { skillMap } from './matching.js';

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';        // no 0/O/1/I to avoid typos
export const SID_RE = /^[A-Za-z0-9._-]{3,24}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const URL_RE = /^https?:\/\/[^\s<>"']+$/i;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const makeRefCode = () => 'IC-' + Array.from({ length: 6 }, () => REF_ALPHABET[crypto.randomInt(REF_ALPHABET.length)]).join('');
export const slugify = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item';
export const isEmail = (v) => EMAIL_RE.test(v) && v.length <= 120;
export const isUrl = (v) => URL_RE.test(v) && v.length <= 300;
export const isTime = (v) => TIME_RE.test(v);
export function isDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v ?? '');
  if (!m) return false;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
}
/** Collapse whitespace and cap the length. */
export const clean = (value, limit) => String(value ?? '').split(/\s+/).filter(Boolean).join(' ').slice(0, limit);
export const cleanSkills = (raw, limit = 20) => [...skillMap(raw).values()].slice(0, limit).join(', ');
export const splitSkills = (raw) => [...skillMap(raw).values()];

const pad = (n) => String(n).padStart(2, '0');
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => isoDate(new Date());
export const daysFromToday = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };

/** Only follow redirects that stay inside /admin (no open redirects). */
export const safeNext = (target, fallback) =>
  target && target.startsWith('/admin') && !target.startsWith('//') ? target : fallback;

// ---- template filters ------------------------------------------------------------
export function fdate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '');
  if (!m) return value ?? '';
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
export const timerange = (e) => (e.start_time && e.end_time ? `${e.start_time}\u2013${e.end_time}` : e.start_time || '');
/** Cuts at a word boundary and lets a string run 5 characters over before truncating (Jinja's rules). */
export function truncate(value, length = 255, killwords = false, end = '...', leeway = 5) {
  const s = String(value ?? '');
  if (s.length <= length + leeway) return s;
  if (killwords) return s.slice(0, length - end.length) + end;
  const head = s.slice(0, length - end.length), i = head.lastIndexOf(' ');
  return (i >= 0 ? head.slice(0, i) : head) + end;
}
/** 'AI/ML' -> 'aiml', 'Graphics' -> 'graphics': a class name for the category's colour. */
export const tagSlug = (tag) => String(tag ?? '').toLowerCase().replace(/[^a-z0-9]/g, '') || 'other';
export const cut = (value, n) => String(value ?? '').slice(0, n);
export const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
/** Plain text -> escaped <p> blocks. A blank line starts a new paragraph. */
export function paragraphs(text) {
  const blocks = String(text ?? '').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  return nunjucks.runtime.markSafe(blocks.map((b) => `<p>${escapeHtml(b).replaceAll('\n', '<br>')}</p>`).join(''));
}

// ---- CSV ---------------------------------------------------------------------------
/** Stops spreadsheet formula injection: applicants control this text. */
const safeCell = (v) => { const s = v == null ? '' : String(v); return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; };
const quote = (s) => (/[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
export function sendCsv(res, filename, header, rows) {
  // BOM so Excel opens UTF-8 (for example Chinese names) correctly
  const body = '\ufeff' + [header, ...rows].map((r) => r.map((c) => quote(safeCell(c))).join(',')).join('\r\n') + '\r\n';
  res.type('text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="${filename}"`).send(body);
}

// ---- calendar (.ics) ---------------------------------------------------------------
const icsText = (s) => String(s ?? '').replaceAll('\\', '\\\\').replaceAll(';', '\\;').replaceAll(',', '\\,').replaceAll('\n', '\\n');
const stamp = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
const at = (date, time) => { const [y, mo, d] = date.split('-').map(Number); const [h, mi] = time.split(':').map(Number); return new Date(y, mo - 1, d, h, mi); };

function vevent(e, host, baseUrl) {
  const lines = ['BEGIN:VEVENT', `UID:event-${e.id}@${host}`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}`];
  if (e.start_time) {
    const start = at(e.event_date, e.start_time);
    let end = e.end_time ? at(e.event_date, e.end_time) : new Date(start.getTime() + 2 * 3600e3);
    if (end <= start) end = new Date(start.getTime() + 2 * 3600e3);
    lines.push(`DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`);
  } else {
    const [y, m, d] = e.event_date.split('-').map(Number);
    const next = new Date(y, m - 1, d + 1);
    lines.push(`DTSTART;VALUE=DATE:${y}${pad(m)}${pad(d)}`, `DTEND;VALUE=DATE:${next.getFullYear()}${pad(next.getMonth() + 1)}${pad(next.getDate())}`);
  }
  lines.push(`SUMMARY:${icsText(e.title)}`);
  if (e.location) lines.push(`LOCATION:${icsText(e.location)}`);                  // an empty LOCATION line is legal but untidy
  lines.push(`DESCRIPTION:${icsText((e.description ?? '').slice(0, 400))}`, `URL:${baseUrl}events/${e.slug}`, 'END:VEVENT');
  return lines;
}

export function sendIcs(res, events, name, host, baseUrl, filename) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Innovation Club//Website//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${icsText(name)}`];
  for (const e of events) lines.push(...vevent(e, host, baseUrl));
  lines.push('END:VCALENDAR');
  res.type('text/calendar; charset=utf-8').set('Content-Disposition', `inline; filename="${filename}"`).send(lines.join('\r\n') + '\r\n');
}

/** Wraps a parsed form body with the same get/getlist API the templates already use. */
export class Form {
  constructor(body = {}) { this.body = body ?? {}; }
  get(key, dflt = '') { const v = this.body[key]; return v === undefined ? dflt : String(Array.isArray(v) ? v[0] : v); }
  getlist(key) { const v = this.body[key]; return v === undefined ? [] : (Array.isArray(v) ? v : [v]).map(String); }
  entries() { return Object.entries(this.body); }
}
