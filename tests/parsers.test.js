import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { fixture, calendarPage, monthsPage, shift, vtopDate, holidayDate, workingSaturday } from './mockvtop.js';
import * as P from '../extension/src/parsers.js';
import { attendanceAdvice, parseVtopDate, isoDate, daysUntil } from '../extension/src/util.js';

const doc = (html) => new JSDOM(html).window.document;
const now = new Date();
const iso = (n) => isoDate(shift(now, n));

test('semesters: latest first, placeholder skipped, campus suffix dropped', () => {
  const s = P.parseSemesters(doc(fixture('semesters.html')));
  assert.deepEqual(s.map((x) => x.id), ['VL20262701', 'VL20252605', 'VL20252601']);
  assert.equal(s[0].name, 'Fall Semester 2026-27');
});

test('attendance: header-driven columns, labs, percentages', () => {
  const a = P.parseAttendance(doc(fixture('attendance.html')));
  assert.equal(a.found, true);
  assert.equal(a.items.length, 3);
  const [dme, lab, hmt] = a.items;
  assert.deepEqual(
    { code: dme.code, title: dme.title, type: dme.type, slot: dme.slot, faculty: dme.faculty, attended: dme.attended, total: dme.total, percent: dme.percent },
    { code: 'BMEE301L', title: 'Design of Machine Elements', type: 'Embedded Theory', slot: 'A1+TA1', faculty: 'Ramesh Kumar S', attended: 28, total: 34, percent: 83 },
  );
  assert.equal(lab.isLab, true);
  assert.equal(lab.slot, 'L31+L32');
  assert.equal(hmt.percent, 67);
});

test('attendance: cli-top fixture layout (no header)', () => {
  const html = `<table id="AttendanceDetailDataTable"><tbody><tr>
    <td>1</td><td>-</td><td><span>CSE2001 - Algorithms - Theory Only</span></td><td>-</td>
    <td><span>DR ADA LOVELACE - 1001</span></td><td><span>8</span></td><td><span>10</span></td>
    <td><span><span>80%</span></span></td></tr></tbody></table>`;
  const a = P.parseAttendance(doc(html));
  assert.equal(a.items.length, 1);
  assert.equal(a.items[0].title, 'Algorithms');
  assert.equal(a.items[0].faculty, 'Dr Ada Lovelace');
  assert.equal(a.items[0].percent, 80);
});

test('attendance advice follows the 74.01% rule', () => {
  assert.equal(attendanceAdvice(8, 10).canMiss, 0); // cli-top: "Can miss 0"
  assert.equal(attendanceAdvice(28, 34).canMiss, 3); // 28/37 = 75.6%, 28/38 = 73.7%
  assert.equal(attendanceAdvice(20, 30).mustAttend, 9); // 29/39 = 74.4%, 28/38 = 73.7%
  assert.equal(attendanceAdvice(16, 22, true).mustAttend, 1); // labs in sessions: 8/11 -> 9/12 = 75%
  assert.equal(attendanceAdvice(0, 0).text, 'No classes yet');
});

test('DA course list', () => {
  const c = P.parseDACourses(doc(fixture('da_list.html')));
  assert.deepEqual(c.map((x) => [x.classId, x.code]), [['VL2026270100512', 'BMEE301L'], ['VL2026270100600', 'BMEE402L']]);
});

test('DA detail: due dates, QP links, submission status, nested tables ignored', () => {
  const items = P.parseDADetail(doc(fixture('da_detail_VL2026270100512.html')), 'BMEE301L');
  assert.equal(items.length, 3);
  assert.deepEqual(items[0], {
    title: 'Digital Assignment - I', maxMark: '10', weightage: '10', dueDate: iso(2), dueText: vtopDate(shift(now, 2)),
    qp: { code: 'DA01QP', classId: 'VL2026270100512' }, lastUpdated: '', submitted: false,
  });
  assert.equal(items[1].submitted, true);
  assert.deepEqual(items[1].qp, { link: 'examinations/downloadSTudentDA/DA02QP/VL2026270100512' });
  assert.equal(items[2].qp, null);
  assert.equal(items[2].dueDate, iso(9));
  const hmt = P.parseDADetail(doc(fixture('da_detail_VL2026270100600.html')), 'BMEE402L');
  assert.equal(hmt[0].submitted, false); // "File Not Uploaded"
  assert.equal(hmt[1].submitted, false); // "N/A"
  assert.equal(daysUntil(hmt[0].dueDate), 0);
});

test('DA detail: cli-top fixture layout', () => {
  const html = `<table class="customTable">
    <tr class="tableHeader"><td>Sl.No.</td><td>Title</td><td>Description</td><td>Start Date</td><td>Due Date</td><td>QP</td><td>Last Updated</td><td>Upload</td><td>Status</td></tr>
    <tr class="tableContent"><td>1</td><td>Assignment One</td><td>Processes</td><td>01-Dec-2019</td><td>01-Jan-2020</td>
    <td><button data-code="QP-DA" data-classid="CLASS-DA">Download</button></td><td>N/A</td><td><input name="code" value="EDIT-DA"></td><td>Pending</td></tr></table>`;
  const [a] = P.parseDADetail(doc(html));
  assert.equal(a.dueDate, '2020-01-01');
  assert.deepEqual(a.qp, { code: 'QP-DA', classId: 'CLASS-DA' });
});

test('exam schedule: categories, columns, blanks', () => {
  const e = P.parseExams(doc(fixture('exams.html')));
  assert.equal(e.length, 3);
  assert.equal(e[0].category, 'CAT1');
  assert.equal(e[1].category, 'FAT');
  assert.equal(e[1].date, iso(6));
  assert.equal(e[1].examTime, '09:30 AM - 12:30 PM');
  assert.equal(e[1].reportingTime, '09:15 AM');
  assert.equal(e[1].venue, 'MB-G01');
  assert.equal(e[1].seatNo, '14');
  assert.equal(e[2].venue, ''); // "-" means not allotted yet
});

test('exam schedule: cli-top fixture layout', () => {
  const html = `<table class="customTable"><tbody>
    <tr><td class="panelHead-secondary" colspan="13">CAT1</td></tr>
    <tr><td>1</td><td>CSE3001</td><td>Compiler Design</td><td>-</td><td>-</td><td>D1</td>
    <td>31-Dec-2099</td><td>-</td><td>8:45 AM</td><td>9:00 AM - 12:00 PM</td><td>SJT-101</td><td>A</td><td>42</td></tr></tbody></table>`;
  const [x] = P.parseExams(doc(html));
  assert.deepEqual([x.category, x.code, x.slot, x.date, x.venue, x.seatNo], ['CAT1', 'CSE3001', 'D1', '2099-12-31', 'SJT-101', '42']);
});

test('timetable: courses, slots expanded to weekly classes, NIL skipped', () => {
  const t = P.parseTimetable(doc(fixture('timetable.html')));
  assert.deepEqual(t.courses.map((c) => [c.code, c.slot, c.venue]), [
    ['BMEE301L', 'A1+TA1', 'SJT304'],
    ['BMEE301P', 'L31+L32', 'GDN131'],
    ['BMEE402L', 'B1+TB1', 'MB224'],
  ]);
  assert.equal(t.courses[0].title, 'Design of Machine Elements');
  assert.equal(t.courses[0].type, 'Embedded Theory');
  assert.equal(t.courses[0].faculty, 'Ramesh Kumar S');
  const mon = t.classes.filter((c) => c.day === 1).map((c) => `${c.start} ${c.slot}`);
  assert.deepEqual(mon, ['08:00 A1', '11:00 TB1', '14:00 L31+L32']);
  assert.equal(t.classes.length, 3 + 1 + 3);
});

test('timetable: cli-top fixture layout', () => {
  const html = '<table class="table"><tbody><tr><td>1</td><td>-</td><td>CSE1001 - Algorithms</td><td>-</td><td>-</td><td>-</td><td>-</td><td>A1 - SJT-101</td></tr></tbody></table>';
  const t = P.parseTimetable(doc(html));
  assert.equal(t.courses[0].title, 'Algorithms');
  assert.equal(t.classes.length, 2);
});

test('calendar: class groups, months, days with filler, holiday notes and day order', () => {
  assert.deepEqual(P.parseClassGroups(doc(fixture('classgroups.html'))).map((g) => g.id), ['ALL', 'COMB']);
  const months = P.parseCalendarMonths(doc(monthsPage(now)));
  assert.equal(months.length, 6);
  const cur = months[4];
  const days = P.parseCalendarMonth(doc(calendarPage(cur, now)), cur);
  const inMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  assert.equal(Object.keys(days).length, inMonth);
  const h = holidayDate(now);
  if (h.getMonth() === now.getMonth()) {
    assert.equal(days[isoDate(h)].status, 'Holiday');
    assert.deepEqual(days[isoDate(h)].notes, ['Founders Day']);
  }
  const sat = workingSaturday(now);
  if (sat.getMonth() === now.getMonth()) assert.equal(days[isoDate(sat)].dayOrder, 'Monday');
});

test('calendar: holiday and day order on every weekday (fixture is not date-dependent)', () => {
  const dayOf = (target, today) => {
    const cal = `01-${vtopDate(target).slice(3)}`.toUpperCase();
    return P.parseCalendarMonth(doc(calendarPage(cal, today)), cal)[isoDate(target)];
  };
  for (let i = 0; i < 14; i++) {
    const today = shift(now, i);
    assert.equal(dayOf(holidayDate(today), today).status, 'Holiday', isoDate(today));
    assert.equal(dayOf(workingSaturday(today), today).dayOrder, 'Monday', isoDate(today));
  }
});

test('calendar: cli-top holiday cell', () => {
  const html = '<table class="calendar-table"><tr><td><span>1</span><span>Instructional Day</span></td><td><span>2</span><span>No Instructional Day</span><span>(Friday Day order)</span><span>(Festival)</span></td></tr></table>';
  const d = P.parseCalendarMonth(doc(html), '01-MAR-2026');
  assert.deepEqual(d['2026-03-02'], { status: 'No Instructional Day', dayOrder: 'Friday', notes: ['Festival'] });
});

test('dates', () => {
  assert.equal(parseVtopDate('02-Jan-2026'), '2026-01-02');
  assert.equal(parseVtopDate('02-JAN-2026'), '2026-01-02');
  assert.equal(parseVtopDate('31/12/2026 11:42 PM'), '2026-12-31');
  assert.equal(parseVtopDate('31-Feb-2026'), null);
  assert.equal(parseVtopDate('-'), null);
  assert.equal(P.parseRegNo('<script>let id = "23BME0001";</script>'), '23BME0001');
});
