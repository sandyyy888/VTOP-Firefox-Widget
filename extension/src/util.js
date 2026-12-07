// Small shared helpers (dates, text, attendance maths). No browser APIs here so
// the module can be unit-tested in Node.

export const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const pad = (n) => String(n).padStart(2, '0');

/** Local calendar date as "YYYY-MM-DD". */
export function isoDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "YYYY-MM-DD" -> local Date at midnight. */
export function fromIso(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

/**
 * Parse VTOP dates: "02-Jan-2026", "02-JAN-2026", "02/01/2026", "2026-01-02",
 * "02 Jan 2026". Returns "YYYY-MM-DD" or null.
 */
export function parseVtopDate(text) {
  if (!text) return null;
  const s = String(text).trim();
  let m = /(\d{1,2})[-\s/.]([A-Za-z]{3,9})[-\s/.,]*(\d{4})/.exec(s);
  if (m) {
    const mon = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    if (mon >= 0) return valid(Number(m[3]), mon + 1, Number(m[1]));
  }
  m = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /(\d{1,2})[/.](\d{1,2})[/.](\d{4})/.exec(s);
  if (m) return valid(Number(m[3]), Number(m[2]), Number(m[1])); // VTOP uses day-first
  return null;
}

function valid(y, mo, d) {
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

/** Whole days from today (local) to an ISO date; negative = past. */
export function daysUntil(iso, now = new Date()) {
  const d = fromIso(iso);
  if (!d) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((d - today) / 86400000);
}

export function relativeDays(n) {
  if (n === null || n === undefined) return '';
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  if (n < 0) return `${-n} days ago`;
  if (n < 7) return `in ${n} days`;
  const w = Math.floor(n / 7);
  return n % 7 === 0 ? `in ${w} week${w > 1 ? 's' : ''}` : `in ${n} days`;
}

export function formatDate(iso, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  const d = fromIso(iso);
  return d ? d.toLocaleDateString('en-IN', opts) : '—';
}

export function timeAgo(ts, now = Date.now()) {
  if (!ts) return 'never';
  const s = Math.round((now - ts) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d > 1 ? 's' : ''} ago`;
}

export function minutesOf(hhmm) {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function to12h(hhmm) {
  const mins = minutesOf(hhmm);
  if (mins === null) return hhmm || '';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${pad(m)} ${suffix}`;
}

export function collapse(s) {
  return String(s ?? '').replace(/[\s ]+/g, ' ').trim();
}

export function titleCase(s) {
  return collapse(s).toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase());
}

/**
 * VIT attendance rule: 75% after rounding up, i.e. >= 74.01%. Labs are marked
 * per hour but held as 2-hour sessions, so they are counted in sessions.
 */
export const ATTENDANCE_TARGET = 0.7401;

export function attendanceAdvice(attended, total, isLab = false, target = ATTENDANCE_TARGET) {
  let a = attended;
  let t = total;
  if (isLab) {
    a = Math.floor(a / 2);
    t = Math.floor(t / 2);
  }
  const unit = isLab ? 'lab' : 'class';
  if (t <= 0) return { canMiss: 0, mustAttend: 0, unit, text: 'No classes yet' };
  if (a / t >= target) {
    const canMiss = Math.max(0, Math.floor(a / target - t + 1e-9));
    return {
      canMiss,
      mustAttend: 0,
      unit,
      text: canMiss === 0 ? `Don't miss the next ${unit}` : `Can skip ${canMiss} ${unit}${canMiss > 1 ? (isLab ? 's' : 'es') : ''}`,
    };
  }
  const mustAttend = Math.ceil((target * t - a) / (1 - target) - 1e-9);
  return {
    canMiss: 0,
    mustAttend,
    unit,
    text: `Attend ${mustAttend} more ${unit}${mustAttend > 1 ? (isLab ? 's' : 'es') : ''}`,
  };
}

/** Percentage the way VTOP shows it (rounded up). */
export function vtopPercent(attended, total) {
  if (!total) return 0;
  return Math.ceil((attended / total) * 100 - 1e-9);
}

export function hashKey(...parts) {
  const s = parts.join('|');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}
