// A fake VTOP used by the unit tests and the end-to-end Firefox test.
// Dates in fixtures are written as {{+N}} (N days from today) so the data is
// always "current"; {{+N time}} adds a time of day like VTOP's upload stamps.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');

export function vtopDate(d) {
  return `${pad(d.getDate())}-${MON[d.getMonth()]}-${d.getFullYear()}`;
}

export function shift(now, days) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
}

export function fixture(name, now = new Date()) {
  const raw = fs.readFileSync(path.join(DIR, name), 'utf8');
  return raw.replace(/\{\{([+-]\d+)( time)?\}\}/g, (_, n, time) => {
    const d = shift(now, Number(n));
    return time ? `${vtopDate(d)} 11:42 PM` : vtopDate(d);
  });
}

/** Semester months: from 4 months ago through next month. */
export function calendarMonths(now = new Date()) {
  const out = [];
  for (let i = -4; i <= 1; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    out.push(`01-${MON[d.getMonth()].toUpperCase()}-${d.getFullYear()}`);
  }
  return out;
}

export function monthsPage(now = new Date()) {
  return `<div>${calendarMonths(now)
    .map((m) => `<a class="btn btn-md btn-primary" onclick="processViewCalendar('${m}')">${m.slice(3, 6)}</a>`)
    .join('\n')}</div>`;
}

/** The fake working Saturday (next Saturday) with a "Monday Day Order". */
export function workingSaturday(now = new Date()) {
  return shift(now, ((6 - now.getDay() + 7) % 7) || 7);
}

/** The fake holiday: 3 days from today, moved a day later if that is the working Saturday. */
export function holidayDate(now = new Date()) {
  const h = shift(now, 3);
  return h.getTime() === workingSaturday(now).getTime() ? shift(now, 4) : h;
}

/**
 * A month in VTOP's calendar layout: weekday header, leading filler days from the
 * previous month, then each day with a status span. Today+3 is a holiday,
 * the next Saturday is a working "Monday Day Order" day.
 */
export function calendarPage(calDate, now = new Date()) {
  const [, monStr, yStr] = calDate.split('-');
  const mon = MON.findIndex((m) => m.toUpperCase() === monStr.toUpperCase());
  const year = Number(yStr);
  const first = new Date(year, mon, 1);
  const days = new Date(year, mon + 1, 0).getDate();
  const holiday = holidayDate(now);
  const sat = workingSaturday(now);
  let html = '<table class="calendar-table"><thead><tr>';
  html += ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<th><span>${d}</span></th>`).join('');
  html += '</tr></thead><tbody><tr>';
  const prevDays = new Date(year, mon, 0).getDate();
  for (let i = first.getDay() - 1; i >= 0; i--) html += `<td class="disabled"><span>${prevDays - i}</span></td>`;
  for (let d = 1; d <= days; d++) {
    const date = new Date(year, mon, d);
    const same = (x) => x.getFullYear() === year && x.getMonth() === mon && x.getDate() === d;
    let spans;
    if (same(holiday)) spans = ['Holiday', '(Founders Day)'];
    else if (same(sat)) spans = ['Instructional Day', '(Monday Day Order)'];
    else if (date.getDay() === 0 || date.getDay() === 6) spans = ['No Instructional Day'];
    else spans = ['Instructional Day'];
    html += `<td><span>${d}</span>${spans.map((s) => `<span>${s}</span>`).join('')}</td>`;
    if (date.getDay() === 6) html += '</tr><tr>';
  }
  html += '</tr></tbody></table>';
  return html;
}

const LOGIN_PAGE = '<html><form id="vtopLoginForm"><div id="captchaBlock"><img src="data:image/jpeg;base64,AAAA"></div><input name="captchaStr"></form></html>';

/**
 * Starts the fake portal. Only the session id in `validSession()` is accepted;
 * anything else gets VTOP's "Session Timed Out" page.
 */
export function startMockVtop({ port = 0, validSession = () => 'good', csrf = 'csrf-good', regNo = '23BME0001', log = [] } = {}) {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const form = Object.fromEntries(new URLSearchParams(body));
      const cookies = Object.fromEntries((req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((c) => c.split('=')));
      const url = new URL(req.url, 'http://x');
      const entry = { path: url.pathname, form, accepted: false };
      log.push(entry);
      const send = (status, html, type = 'text/html;charset=UTF-8') => {
        res.writeHead(status, { 'Content-Type': type });
        res.end(html);
      };
      if (cookies.JSESSIONID !== validSession()) return send(200, '<html><body>Session Timed Out</body></html>');
      if (req.method === 'POST' && (form._csrf !== csrf || form.authorizedID !== regNo)) return send(200, LOGIN_PAGE);
      entry.accepted = true;
      const now = new Date();
      switch (url.pathname) {
        case '/vtop/init/page':
          return send(200, `<script>var csrfValue = "${csrf}"; let id = "${regNo}";</script>`);
        case '/vtop/academics/common/StudentAttendance':
          return send(200, fixture('semesters.html', now));
        case '/vtop/processViewStudentAttendance':
          return send(200, form.semesterSubId === 'VL20262701' ? fixture('attendance.html', now) : '<table id="AttendanceDetailDataTable"><tbody></tbody></table>');
        case '/vtop/examinations/doDigitalAssignment':
          return send(200, form.semesterSubId === 'VL20262701' ? fixture('da_list.html', now) : '<table></table>');
        case '/vtop/examinations/processDigitalAssignment':
          try {
            return send(200, fixture(`da_detail_${form.classId}.html`, now));
          } catch {
            return send(200, '<table></table>');
          }
        case '/vtop/examinations/doDownloadQuestion/':
        case '/vtop/examinations/downloadSTudentDA/DA02QP/VL2026270100512':
          res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="qp.pdf"' });
          return res.end('%PDF-1.4\n% fake question paper\n');
        case '/vtop/examinations/doSearchExamScheduleForStudent':
          return send(200, form.semesterSubId === 'VL20262701' ? fixture('exams.html', now) : '<table class="customTable"></table>');
        case '/vtop/processViewTimeTable':
          return send(200, fixture('timetable.html', now));
        case '/vtop/academics/common/CalendarPreview':
          return send(200, '<div>Calendar</div>');
        case '/vtop/getDateForSemesterPreview':
          return send(200, fixture('classgroups.html', now));
        case '/vtop/getListForSemester':
          return send(200, monthsPage(now));
        case '/vtop/processViewCalendar':
          return send(200, calendarPage(form.calDate, now));
        default:
          return send(404, '<html><body><h1>HTTP Status 404 – Not Found</h1></body></html>');
      }
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || 8765);
  startMockVtop({ port }).then(() => console.log(`mock VTOP on http://127.0.0.1:${port}`));
}
