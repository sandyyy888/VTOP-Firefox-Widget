// Parsers for VTOP (vtop.vit.ac.in) HTML pages. Each takes a parsed Document
// and returns plain JSON. They are written defensively: column positions are
// read from the header row when one exists, with cli-top's known positions as
// the fallback, so small VTOP layout changes do not break them.

import { collapse, parseVtopDate, titleCase, vtopPercent } from './util.js';
import { slotSessions } from './slots.js';

const BLOCKISH = new Set(['P', 'DIV', 'BR', 'LI', 'TD', 'TH', 'TR', 'SPAN', 'LABEL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'B', 'STRONG', 'FONT', 'OPTION']);

/** textContent, but with a space between separate elements so fields never glue together. */
export function textOf(node) {
  if (!node) return '';
  const parts = [];
  const walk = (n) => {
    if (n.nodeType === 3) {
      parts.push(n.nodeValue);
      return;
    }
    if (n.nodeType !== 1) return;
    const tag = n.tagName.toUpperCase();
    if (tag === 'SCRIPT' || tag === 'STYLE') return;
    const sep = BLOCKISH.has(tag);
    if (sep) parts.push(' ');
    for (const c of n.childNodes) walk(c);
    if (sep) parts.push(' ');
  };
  walk(node);
  return collapse(parts.join(''));
}

const norm = (s) => collapse(s).toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();

/** Direct rows of a table (ignores rows of nested tables). */
function rowsOf(table) {
  return Array.from(table.rows || table.querySelectorAll('tr')).filter((r) => r.closest('table') === table);
}

function cellsOf(row) {
  return Array.from(row.cells || row.querySelectorAll(':scope > td, :scope > th'));
}

/** Find column indexes from a header row. matchers: {key: [regex...]} */
function headerIndex(cells, matchers) {
  const idx = {};
  const texts = cells.map((c) => norm(textOf(c)));
  for (const [key, patterns] of Object.entries(matchers)) {
    const i = texts.findIndex((t) => patterns.some((p) => p.test(t)));
    if (i >= 0) idx[key] = i;
  }
  return idx;
}

// ---------------------------------------------------------------- session

/** Registration number embedded in VTOP pages: let id = "23BME0001"; */
export function parseRegNo(html) {
  const m = /let\s+id\s*=\s*"([^"]+)"/.exec(html || '');
  return m ? m[1] : null;
}

// ---------------------------------------------------------------- semesters

const SEM_ID = /^[A-Z]{2}\d{8}$/;

export function parseSemesters(doc) {
  const selects = [
    ...doc.querySelectorAll('select#semesterSubId, select[name="semesterSubId"], select[id*="semesterSubId"], select[name*="semesterSubId"]'),
  ];
  if (!selects.length) selects.push(...doc.querySelectorAll('select'));
  for (const sel of selects) {
    const seen = new Set();
    const list = [];
    for (const o of sel.querySelectorAll('option')) {
      const id = collapse(o.getAttribute('value'));
      const name = textOf(o);
      if (!id || !name || seen.has(id) || /choose|select/i.test(name)) continue;
      seen.add(id);
      list.push({ id, name: name.replace(/\s*-\s*(VLR|VL|CHN|VLR\s*Campus)$/i, '').trim() || name });
    }
    if (list.length) {
      // Latest first. VTOP ids sort chronologically (VL20252601 = Fall 2025-26, ...05 = Winter).
      if (list.every((s) => SEM_ID.test(s.id))) list.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
      return list;
    }
  }
  return [];
}

// ---------------------------------------------------------------- course text helpers

const COURSE_CODE = /^[A-Z]{2,6}\d{3,4}[A-Z]{0,2}$/;

/** "BCSE302L - Database Systems - Embedded Theory" -> {code, title, type} */
export function splitCourse(text) {
  const t = collapse(text);
  const parts = t.split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return { code: '', title: t, type: '' };
  let code = '';
  if (COURSE_CODE.test(parts[0].replace(/\s+/g, ''))) code = parts.shift().replace(/\s+/g, '');
  let type = '';
  const typeRe = /^(theory only|lab only|embedded theory|embedded lab|embedded project|project|soft skill|online course|.*(theory|lab|project)( only)?)$/i;
  if (parts.length >= 2 && typeRe.test(parts[parts.length - 1])) type = parts.pop();
  let title = parts.join(' - ');
  // "Database Systems ( Embedded Theory )"
  const paren = /^(.*?)\s*\(\s*([^()]*)\s*\)\s*$/.exec(title);
  if (paren && /theory|lab|project|only|embedded/i.test(paren[2])) {
    title = paren[1];
    if (!type) type = paren[2];
  }
  return { code, title: title.trim(), type: type.trim() };
}

function facultyName(text) {
  const t = collapse(text);
  const name = t.split(/\s+-\s+/)[0];
  return titleCase(name);
}

const SLOT_RE = /\b((?:[A-Z]{1,4}\d{1,3})(?:\s*\+\s*[A-Z]{1,4}\d{1,3})*)\b/;

export function isLabType(type, slot) {
  if (/lab/i.test(type || '')) return true;
  return /^L\d+/.test(slot || '');
}

// ---------------------------------------------------------------- attendance

export function parseAttendance(doc) {
  let table = doc.querySelector('table#AttendanceDetailDataTable');
  if (!table) {
    table = Array.from(doc.querySelectorAll('table')).find((t) => /attendance\s+percentage|attended/i.test(textOf(t.rows?.[0] || t)));
  }
  if (!table) return { found: false, items: [] };
  const rows = rowsOf(table);
  let idx = { course: 2, classDetail: 3, faculty: 4, attended: 5, total: 6, percent: 7, debar: 8 };
  const head = rows.find((r) => /attended|percentage/i.test(textOf(r)) && !/^\d+$/.test(textOf(cellsOf(r)[0] || '')));
  if (head) {
    const h = headerIndex(cellsOf(head), {
      course: [/course detail/, /^course$/, /course/],
      classDetail: [/class detail/, /slot/],
      faculty: [/faculty/],
      attended: [/attended/],
      total: [/total/],
      percent: [/percentage/, /%/],
      debar: [/debar/],
    });
    if (h.attended !== undefined && h.total !== undefined) idx = { ...idx, ...h };
  }
  const items = [];
  for (const row of rows) {
    if (row === head) continue;
    const cells = cellsOf(row);
    if (cells.length < 7) continue;
    const at = (k) => (idx[k] !== undefined && cells[idx[k]] ? textOf(cells[idx[k]]) : '');
    const attended = parseInt(at('attended'), 10);
    const total = parseInt(at('total'), 10);
    if (Number.isNaN(attended) || Number.isNaN(total)) continue;
    const course = splitCourse(at('course'));
    if (!course.code && !course.title) continue;
    const classDetail = at('classDetail');
    const slotMatch = SLOT_RE.exec(classDetail.replace(/^[A-Z]{2}\d{8,}\s*-\s*/, ''));
    const pctText = at('percent');
    const pctNum = parseFloat((/(\d+(?:\.\d+)?)/.exec(pctText) || [])[1]);
    const slot = slotMatch ? slotMatch[1].replace(/\s+/g, '') : '';
    items.push({
      code: course.code,
      title: course.title,
      type: course.type,
      slot,
      classDetail,
      faculty: facultyName(at('faculty')),
      attended,
      total,
      percent: Number.isFinite(pctNum) ? pctNum : vtopPercent(attended, total),
      debarStatus: at('debar'),
      isLab: isLabType(course.type, slot),
    });
  }
  return { found: true, items };
}

// ---------------------------------------------------------------- digital assignments

/** doDigitalAssignment: list of courses with a classId to open. */
export function parseDACourses(doc) {
  const out = [];
  const seen = new Set();
  let rows = Array.from(doc.querySelectorAll('tr.tableContent'));
  if (!rows.length) rows = Array.from(doc.querySelectorAll('tr'));
  for (const row of rows) {
    const cells = cellsOf(row);
    if (cells.length < 4) continue;
    const classId = textOf(cells[1]);
    const code = textOf(cells[2]).replace(/\s+/g, '');
    if (!classId || !COURSE_CODE.test(code) || seen.has(classId)) continue;
    seen.add(classId);
    out.push({ classId, code, title: textOf(cells[3]), type: cells[4] ? textOf(cells[4]) : '' });
  }
  return out;
}

const NOT_UPLOADED = /^(|-|n\/?a|nil|none|file not uploaded|not uploaded|not submitted)$/i;

function findQP(cell) {
  if (!cell) return null;
  const btn = cell.querySelector('[data-code][data-classid], [data-code][data-classId]');
  if (btn) {
    const code = btn.getAttribute('data-code');
    const classId = btn.getAttribute('data-classid') || btn.getAttribute('data-classId');
    if (code && classId) return { code, classId };
  }
  for (const el of cell.querySelectorAll('a, button, [onclick]')) {
    const s = `${el.getAttribute('href') || ''} ${el.getAttribute('onclick') || ''}`;
    const m = /vtopDownload\(\s*'([^']+)'/.exec(s) || /vtopDownload\(\s*"([^"]+)"/.exec(s);
    if (m) return { link: m[1].replace(/^\/?vtop\//, '').replace(/^\//, '') };
    const q = /doDownloadQuestion\/?\??[^'"]*code=([^&'"]+)&(?:amp;)?classIdNumber=([^&'"]+)/.exec(s);
    if (q) return { code: decodeURIComponent(q[1]), classId: decodeURIComponent(q[2]) };
  }
  return null;
}

/** processDigitalAssignment: the assignments of one course. */
export function parseDADetail(doc, courseCode = '') {
  const items = [];
  const seen = new Set();
  for (const table of doc.querySelectorAll('table')) {
    const rows = rowsOf(table);
    const headRow = rows.find((r) => {
      const t = cellsOf(r).map((c) => norm(textOf(c)));
      return t.includes('title') && t.some((x) => x.includes('due date'));
    });
    let idx;
    if (headRow) {
      idx = headerIndex(cellsOf(headRow), {
        title: [/^title$/],
        maxMark: [/max/],
        weightage: [/weightage/],
        due: [/due date/],
        qp: [/^qp$/, /question/],
        lastUpdated: [/last updated/, /last upload/, /uploaded on/, /updated/],
      });
    } else {
      idx = { title: 1, maxMark: 2, weightage: 3, due: 4, qp: 5, lastUpdated: 6 };
    }
    if (idx.title === undefined || idx.due === undefined) continue;
    for (const row of rows) {
      if (row === headRow) continue;
      const cells = cellsOf(row);
      if (cells.length <= idx.due) continue;
      const title = textOf(cells[idx.title]);
      const dueText = textOf(cells[idx.due]);
      if (!title || norm(title) === 'title' || title === courseCode) continue;
      if (!headRow && !parseVtopDate(dueText) && dueText !== '-') continue;
      const key = norm(title);
      if (seen.has(key)) continue;
      seen.add(key);
      const lastUpdated = idx.lastUpdated !== undefined && cells[idx.lastUpdated] ? textOf(cells[idx.lastUpdated]) : '';
      const qp = findQP(idx.qp !== undefined ? cells[idx.qp] : null) || findQP(row);
      items.push({
        title,
        maxMark: idx.maxMark !== undefined && cells[idx.maxMark] ? textOf(cells[idx.maxMark]) : '',
        weightage: idx.weightage !== undefined && cells[idx.weightage] ? textOf(cells[idx.weightage]) : '',
        dueDate: parseVtopDate(dueText),
        dueText,
        qp,
        lastUpdated: NOT_UPLOADED.test(lastUpdated) ? '' : lastUpdated,
        submitted: !NOT_UPLOADED.test(lastUpdated) && /\d/.test(lastUpdated),
      });
    }
    if (items.length) break;
  }
  return items;
}

// ---------------------------------------------------------------- exam schedule

function examCategory(text) {
  const t = collapse(text).toUpperCase();
  const compact = t.replace(/[^A-Z0-9]/g, '');
  if (/^CAT(1|I)$/.test(compact) || /CAT\s*-?\s*(1|I)\b/.test(t)) return 'CAT1';
  if (/^CAT(2|II)$/.test(compact) || /CAT\s*-?\s*(2|II)\b/.test(t)) return 'CAT2';
  if (compact.startsWith('FAT') || /FINAL ASSESSMENT/.test(t)) return 'FAT';
  if (compact === 'MT' || /MID\s*TERM/.test(t)) return 'MT';
  return t || 'EXAM';
}

export function parseExams(doc) {
  const items = [];
  let tables = Array.from(doc.querySelectorAll('table.customTable'));
  if (!tables.length) tables = Array.from(doc.querySelectorAll('table'));
  for (const table of tables) {
    let category = '';
    let idx = { code: 1, title: 2, type: 3, classId: 4, slot: 5, date: 6, session: 7, reporting: 8, time: 9, venue: 10, seatLocation: 11, seatNo: 12 };
    for (const row of rowsOf(table)) {
      const secondary = row.querySelector('td.panelHead-secondary, th.panelHead-secondary');
      const cells = cellsOf(row);
      if (secondary || (cells.length === 1 && cells[0].colSpan > 3)) {
        category = examCategory(textOf(secondary || cells[0]));
        continue;
      }
      const texts = cells.map((c) => norm(textOf(c)));
      if (texts.some((t) => t === 'exam date' || t === 'course code')) {
        const h = headerIndex(cells, {
          code: [/course code/],
          title: [/course title/],
          type: [/course type/],
          classId: [/class id/],
          slot: [/^slot$/],
          date: [/exam date/],
          session: [/exam session/, /^session$/],
          reporting: [/reporting/],
          time: [/exam time/],
          venue: [/venue/],
          seatLocation: [/seat location/],
          seatNo: [/seat no/],
        });
        if (h.date !== undefined && h.code !== undefined) idx = { ...idx, ...h };
        continue;
      }
      if (cells.length < 8 || !/^\d+$/.test(textOf(cells[0]))) continue;
      const get = (k) => (idx[k] !== undefined && cells[idx[k]] ? textOf(cells[idx[k]]) : '');
      const clean = (s) => (s === '-' ? '' : s);
      const date = parseVtopDate(get('date'));
      items.push({
        category: category || 'EXAM',
        code: get('code'),
        title: get('title'),
        type: clean(get('type')),
        slot: clean(get('slot')),
        date,
        dateText: get('date'),
        session: clean(get('session')),
        reportingTime: clean(get('reporting')),
        examTime: clean(get('time')),
        venue: clean(get('venue')),
        seatLocation: clean(get('seatLocation')),
        seatNo: clean(get('seatNo')),
      });
    }
  }
  return items;
}

// ---------------------------------------------------------------- timetable

const COURSE_CELL = /^([A-Z]{2,6}\d{3,4}[A-Z]{0,2})\s*-\s*(.+)$/;
const SLOT_VENUE = /^((?:[A-Z]{1,4}\d{1,3})(?:\s*\+\s*[A-Z]{1,4}\d{1,3})*)\s*-\s*(.+)$/;

export function parseTimetable(doc) {
  const courses = [];
  const seen = new Set();
  for (const row of doc.querySelectorAll('tr')) {
    const cells = cellsOf(row);
    if (cells.length < 3) continue;
    const texts = cells.map((c) => textOf(c));
    let ci = COURSE_CELL.test(texts[2] || '') ? 2 : texts.findIndex((t) => COURSE_CELL.test(t));
    let si = SLOT_VENUE.test(texts[7] || '') ? 7 : texts.findIndex((t, i) => i !== ci && SLOT_VENUE.test(t));
    if (ci < 0 || si < 0) continue;
    const cm = COURSE_CELL.exec(texts[ci]);
    const sm = SLOT_VENUE.exec(texts[si]);
    const course = splitCourse(texts[ci]);
    const slot = sm[1].replace(/\s+/g, '');
    const venue = collapse(sm[2]);
    const key = `${cm[1]}|${slot}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const facultyCell = texts[si + 1] || '';
    courses.push({
      code: cm[1],
      title: course.title || cm[2],
      type: course.type,
      slot,
      venue,
      faculty: !facultyCell || /\d{2}-[A-Za-z]{3}-\d{4}/.test(facultyCell) ? '' : facultyName(facultyCell),
      isLab: isLabType(course.type, slot),
    });
  }
  const classes = [];
  for (const c of courses) {
    for (const s of slotSessions(c.slot)) {
      classes.push({ day: s.day, start: s.start, end: s.end, slot: s.slot, code: c.code, title: c.title, venue: c.venue, type: c.type, isLab: c.isLab, faculty: c.faculty });
    }
  }
  classes.sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));
  return { courses, classes };
}

// ---------------------------------------------------------------- academic calendar

export function parseClassGroups(doc) {
  const out = [];
  for (const o of doc.querySelectorAll('select#classGroupId option, select[name="classGroupId"] option')) {
    const id = collapse(o.getAttribute('value'));
    if (!id || out.some((g) => g.id === id)) continue;
    out.push({ id, name: textOf(o) || id });
  }
  return out;
}

/** Month buttons: onclick="processViewCalendar('01-JUL-2026')" */
export function parseCalendarMonths(doc) {
  const out = [];
  for (const el of doc.querySelectorAll('[onclick], a[href]')) {
    const s = `${el.getAttribute('onclick') || ''} ${el.getAttribute('href') || ''}`;
    const re = /['"](\d{2}-[A-Za-z]{3}-\d{4})['"]/g;
    let m;
    while ((m = re.exec(s))) {
      const v = m[1].toUpperCase();
      if (!out.includes(v)) out.push(v);
    }
  }
  return out;
}

const DAY_ORDER = /(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s*day\s*order/i;

/** One processViewCalendar month page -> { "YYYY-MM-DD": {status, dayOrder, notes} } */
export function parseCalendarMonth(doc, calDate) {
  const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(calDate || '');
  const base = m ? parseVtopDate(`01-${m[2]}-${m[3]}`) : null;
  if (!base) return {};
  const [y, mo] = base.split('-').map(Number);
  const daysInMonth = new Date(y, mo, 0).getDate();
  let table = doc.querySelector('table.calendar-table');
  const cells = table ? table.querySelectorAll('td') : doc.querySelectorAll('td');
  const out = {};
  let expected = 1;
  for (const cell of cells) {
    let pieces = Array.from(cell.querySelectorAll('span')).map((s) => textOf(s)).filter(Boolean);
    if (!pieces.length) pieces = textOf(cell).split(/\s{2,}|\n/).map(collapse).filter(Boolean);
    const dayIdx = pieces.findIndex((p) => /^\d{1,2}$/.test(p));
    if (dayIdx < 0) continue;
    const day = Number(pieces[dayIdx]);
    if (day !== expected || day > daysInMonth) continue; // skip filler days from other months
    expected++;
    let status = '';
    let dayOrder = '';
    const notes = [];
    pieces.forEach((p, i) => {
      if (i === dayIdx) return;
      const low = p.toLowerCase();
      const dm = DAY_ORDER.exec(p);
      if (dm) {
        dayOrder = dm[1][0].toUpperCase() + dm[1].slice(1).toLowerCase();
        return;
      }
      if (low.includes('no instructional day')) status = 'No Instructional Day';
      else if (low.includes('holiday')) {
        status = 'Holiday';
        const note = p.replace(/^\(|\)$/g, '').trim();
        if (!/^holiday$/i.test(note)) notes.push(note);
      } else if (/\bexam/i.test(low) || /\b(cat|fat)\b/i.test(low)) {
        if (!status || status === 'Instructional Day') status = 'Exam';
        if (!/^exam(ination)?s?( day)?$/i.test(p)) notes.push(p.replace(/^\(|\)$/g, '').trim());
      } else if (low.includes('instructional day')) {
        if (!status) status = 'Instructional Day';
      } else {
        const note = p.replace(/^\(|\)$/g, '').trim();
        if (note && !/^\d+$/.test(note)) notes.push(note);
      }
    });
    const iso = `${y}-${String(mo).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    out[iso] = { status, dayOrder, notes: [...new Set(notes)] };
  }
  return out;
}
