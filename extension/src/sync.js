// Reads everything from VTOP through the bridge and stores it. Each section is
// fetched independently, so one failing page never wipes the others: the last
// good copy is kept and marked with the error.

import * as P from './parsers.js';
import { hashKey, isoDate } from './util.js';

const HOUR = 3600_000;
const FATAL = new Set(['no_bridge', 'no_clitop', 'no_config', 'login_failed', 'bridge_crashed', 'session_stuck']);

const utcForm = (semId) => ({ semesterSubId: semId, x: new Date().toUTCString() });
const menuForm = () => ({ verifyMenu: 'true', nocache: String(Date.now()) });
const stamp = () => String(Math.floor(Date.now() / 1000));

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
    }
  });
  await Promise.all(workers);
  return out;
}

export class Syncer {
  constructor(bridge, { onProgress } = {}) {
    this.bridge = bridge;
    this.onProgress = onProgress || (() => {});
    this.debug = {};
  }

  async doc(path, form, label) {
    const { html, regNo } = await this.bridge.page(path, form);
    if (regNo) this.regNo = regNo;
    if (label) this.debug[label] = html.length > 300_000 ? html.slice(0, 300_000) : html;
    return new DOMParser().parseFromString(html, 'text/html');
  }

  async semesters() {
    const d = await this.doc('/vtop/academics/common/StudentAttendance', menuForm(), 'semesters');
    const list = P.parseSemesters(d);
    if (!list.length) throw Object.assign(new Error('VTOP did not list any semesters'), { kind: 'parse' });
    return list;
  }

  async daCourses(semId) {
    const d = await this.doc('/vtop/examinations/doDigitalAssignment', utcForm(semId), `da_list_${semId}`);
    return P.parseDACourses(d);
  }

  async attendance(semId) {
    await this.doc('/vtop/academics/common/StudentAttendance', menuForm()).catch(() => {});
    const d = await this.doc('/vtop/processViewStudentAttendance', utcForm(semId), 'attendance');
    return P.parseAttendance(d);
  }

  async assignments(semId, courses) {
    const list = courses || (await this.daCourses(semId));
    const detailed = await mapLimit(list, 3, async (c) => {
      const d = await this.doc('/vtop/examinations/processDigitalAssignment', { classId: c.classId, x: stamp() }, `da_${c.code}`);
      const items = P.parseDADetail(d, c.code).map((a) => ({ ...a, id: hashKey(c.classId, a.title) }));
      return { ...c, items };
    });
    return detailed;
  }

  async exams(semId) {
    const d = await this.doc('/vtop/examinations/doSearchExamScheduleForStudent', utcForm(semId), `exams_${semId}`);
    return P.parseExams(d);
  }

  async timetable(semId) {
    const d = await this.doc('/vtop/processViewTimeTable', utcForm(semId), 'timetable');
    return P.parseTimetable(d);
  }

  async calendar(semId, wantedGroup) {
    await this.doc('/vtop/academics/common/CalendarPreview', menuForm()).catch(() => {});
    const gdoc = await this.doc('/vtop/getDateForSemesterPreview', { paramReturnId: 'getDateForSemesterPreview', semSubId: semId, x: stamp() }, 'calendar_groups');
    const groups = P.parseClassGroups(gdoc);
    const group = groups.find((g) => g.id === wantedGroup) || groups.find((g) => g.id.toUpperCase() === 'COMB') || groups[0] || { id: 'COMB', name: 'Combined' };
    const mdoc = await this.doc('/vtop/getListForSemester', { paramReturnId: 'getListForSemester', semSubId: semId, classGroupId: group.id, x: stamp() }, 'calendar_months');
    const months = P.parseCalendarMonths(mdoc);
    const days = {};
    await mapLimit(months, 2, async (calDate) => {
      const d = await this.doc('/vtop/processViewCalendar', { calDate, semSubId: semId, classGroupId: group.id, x: stamp() }, `calendar_${calDate}`);
      Object.assign(days, P.parseCalendarMonth(d, calDate));
    });
    return { groups, classGroupId: group.id, classGroupName: group.name, months, days };
  }
}

function errInfo(e) {
  return { kind: e.kind || 'error', message: e.message || String(e), at: Date.now() };
}

/**
 * Full refresh. `prev` is the stored data; returns the new data object.
 * Throws only for problems that make every section impossible (bridge/login).
 */
export async function syncAll(syncer, prev, settings, { force = false } = {}) {
  const data = { ...prev };
  const now = Date.now();
  const stale = (section, hours) => force || !data[section]?.updatedAt || now - data[section].updatedAt > hours * HOUR || data[section].error;
  const progress = syncer.onProgress;

  // 1. Semesters (cached for a day)
  progress('Finding your semester…');
  if (stale('semesterList', 24) || !data.semesterList?.items?.length) {
    data.semesterList = { items: await syncer.semesters(), updatedAt: Date.now() };
  }
  const semesters = data.semesterList.items;

  // 2. Which semester? The user's choice, else the latest one with registered courses.
  let sem = semesters.find((s) => s.id === settings.semesterId);
  let daCourses = null;
  if (!sem) {
    const cached = data.semester && semesters.find((s) => s.id === data.semester.id);
    if (cached && !force && data.semester.auto && now - (data.semester.pickedAt || 0) < 24 * HOUR) {
      data.semester = { ...cached, auto: true, pickedAt: data.semester.pickedAt };
      sem = cached;
    } else {
      for (const s of semesters.slice(0, 4)) {
        const courses = await syncer.daCourses(s.id).catch((e) => {
          if (FATAL.has(e.kind)) throw e;
          return [];
        });
        if (courses.length) {
          sem = s;
          daCourses = courses;
          break;
        }
      }
      sem = sem || semesters[0];
      data.semester = { ...sem, auto: true, pickedAt: now };
    }
  } else {
    data.semester = { ...sem, auto: false, pickedAt: now };
  }
  if (syncer.regNo) data.regNo = syncer.regNo;

  const semChanged = (section) => data[section]?.semesterId !== sem.id;
  const run = async (section, label, fn) => {
    progress(label);
    try {
      const value = await fn();
      data[section] = { ...value, semesterId: sem.id, updatedAt: Date.now(), error: null };
    } catch (e) {
      if (FATAL.has(e.kind)) throw e;
      data[section] = { ...(semChanged(section) ? {} : data[section] || {}), semesterId: data[section]?.semesterId || sem.id, error: errInfo(e) };
    }
  };

  await run('assignments', 'Reading assignments…', async () => ({ courses: await syncer.assignments(sem.id, daCourses) }));
  await run('attendance', 'Reading attendance…', async () => {
    const r = await syncer.attendance(sem.id);
    return { items: r.items, found: r.found };
  });
  await run('exams', 'Reading exam schedule…', async () => {
    let items = await syncer.exams(sem.id);
    let examSem = sem;
    if (!items.length) {
      // Between semesters the upcoming FATs belong to the previous one.
      const idx = semesters.findIndex((s) => s.id === sem.id);
      const older = semesters[idx + 1];
      if (older) {
        const olderItems = await syncer.exams(older.id).catch(() => []);
        const today = isoDate();
        if (olderItems.some((e) => e.date && e.date >= today)) {
          items = olderItems;
          examSem = older;
        }
      }
    }
    return { items, examSemester: { id: examSem.id, name: examSem.name } };
  });
  if (stale('timetable', 12) || semChanged('timetable')) {
    await run('timetable', 'Reading timetable…', () => syncer.timetable(sem.id));
  }
  const groupChanged = settings.classGroupId && data.calendar?.classGroupId !== settings.classGroupId;
  if (stale('calendar', 24) || semChanged('calendar') || groupChanged) {
    await run('calendar', 'Reading academic calendar…', () => syncer.calendar(sem.id, settings.classGroupId));
  }
  data.updatedAt = Date.now();
  return data;
}
