// Derived views over the cached VTOP data, shared by the dashboard, the
// widget and the background (badge + notifications). Pure functions.

import { daysUntil, isoDate, fromIso, minutesOf, attendanceAdvice, ATTENDANCE_TARGET } from './util.js';

export function allAssignments(data, marks = {}) {
  const out = [];
  for (const course of data.assignments?.courses || []) {
    for (const a of course.items || []) {
      const days = a.dueDate ? daysUntil(a.dueDate) : null;
      const done = Boolean(a.submitted || marks[a.id]);
      let state;
      if (done) state = 'done';
      else if (days === null) state = 'nodate';
      else if (days < 0) state = 'missed';
      else state = 'pending';
      out.push({ ...a, courseCode: course.code, courseTitle: course.title, classId: course.classId, days, done, markedByHand: Boolean(marks[a.id]) && !a.submitted, state });
    }
  }
  return out.sort((a, b) => {
    const ad = a.dueDate || '9999';
    const bd = b.dueDate || '9999';
    return ad < bd ? -1 : ad > bd ? 1 : a.courseCode.localeCompare(b.courseCode);
  });
}

export function pendingAssignments(data, marks) {
  return allAssignments(data, marks).filter((a) => a.state === 'pending');
}

export function assignmentBucket(a) {
  if (a.state === 'missed') return 'Overdue';
  if (a.days === null) return 'No due date';
  if (a.days === 0) return 'Due today';
  if (a.days === 1) return 'Due tomorrow';
  if (a.days <= 7) return 'This week';
  if (a.days <= 14) return 'Next week';
  return 'Later';
}

export function urgency(days) {
  if (days === null || days === undefined) return 'none';
  if (days <= 1) return 'high';
  if (days <= 3) return 'mid';
  return 'low';
}

export function attendanceRows(data) {
  return (data.attendance?.items || []).map((r) => ({
    ...r,
    advice: attendanceAdvice(r.attended, r.total, r.isLab),
    ratio: r.total ? r.attended / r.total : 1,
    danger: r.total > 0 && r.attended / r.total < ATTENDANCE_TARGET,
  }));
}

export function attendanceAlerts(data) {
  return attendanceRows(data)
    .filter((r) => r.danger || (r.total > 0 && r.advice.canMiss === 0))
    .sort((a, b) => a.ratio - b.ratio);
}

export function upcomingExams(data, now = new Date()) {
  const today = isoDate(now);
  return (data.exams?.items || []).filter((e) => e.date && e.date >= today).sort((a, b) => (a.date + examStart(a)).localeCompare(b.date + examStart(b)));
}

export function pastExams(data, now = new Date()) {
  const today = isoDate(now);
  return (data.exams?.items || []).filter((e) => !e.date || e.date < today);
}

function examStart(e) {
  const m = /(\d{1,2}):(\d{2})\s*([AP]M)?/i.exec(e.examTime || e.reportingTime || '');
  if (!m) return '99:99';
  let h = Number(m[1]) % 12;
  if (m[3] && m[3].toUpperCase() === 'PM') h += 12;
  if (!m[3] && Number(m[1]) === 12) h = 12;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

/** Start time of an exam as a Date (for countdowns), or null. */
export function examDateTime(e) {
  const d = fromIso(e.date);
  if (!d) return null;
  const t = examStart(e);
  if (t !== '99:99') {
    const [h, m] = t.split(':').map(Number);
    d.setHours(h, m);
  }
  return d;
}

const WEEKDAY = { Sunday: 0, Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6 };

/**
 * Classes that actually happen on a date, using the academic calendar for
 * holidays and working Saturdays that follow another day's timetable.
 */
export function daySchedule(data, iso = isoDate()) {
  const date = fromIso(iso);
  const cal = data.calendar?.days?.[iso] || null;
  let weekday = date.getDay();
  let note = '';
  let off = false;
  if (cal) {
    if (cal.dayOrder && WEEKDAY[cal.dayOrder] !== undefined) {
      weekday = WEEKDAY[cal.dayOrder];
      if (weekday !== date.getDay()) note = `${cal.dayOrder} day order`;
    } else if (cal.status === 'Holiday' || cal.status === 'No Instructional Day') {
      off = true;
      note = cal.notes?.length ? cal.notes.join(', ') : cal.status;
    }
    if (cal.status === 'Exam') note = cal.notes?.length ? cal.notes.join(', ') : 'Exam day';
  }
  const classes = off ? [] : (data.timetable?.classes || []).filter((c) => c.day === weekday);
  return { iso, weekday, classes, off, note, calendar: cal };
}

/** Index of the class happening now (or the next one) in a day's list. */
export function currentClassIndex(classes, now = new Date()) {
  const mins = now.getHours() * 60 + now.getMinutes();
  let next = -1;
  for (let i = 0; i < classes.length; i++) {
    const s = minutesOf(classes[i].start);
    const e = minutesOf(classes[i].end);
    if (mins >= s && mins < e) return { now: i, next: i + 1 < classes.length ? i + 1 : -1 };
    if (s > mins && next === -1) next = i;
  }
  return { now: -1, next };
}

export function badgeInfo(data, marks) {
  const due = pendingAssignments(data, marks).filter((a) => a.days !== null && a.days <= 3);
  const urgent = due.some((a) => a.days <= 1);
  return { count: due.length, urgent };
}
