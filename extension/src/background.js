import './compat.js';
import { Bridge, BridgeError } from './bridge.js';
import { collect, handlePlatformMessage, openSidebarFromCommand } from './platform.js';
import { getSettings, getAll } from './store.js';
import { badgeInfo, pendingAssignments, upcomingExams, attendanceRows } from './model.js';
import { isoDate, formatDate, relativeDays, daysUntil } from './util.js';

const bridge = new Bridge(async () => {
  const s = await getSettings();
  return { cliTopPath: s.cliTopPath.trim(), configPath: s.configPath.trim() };
});

let running = null;

async function setSync(patch) {
  const { sync = {} } = await browser.storage.local.get('sync');
  const next = { ...sync, ...patch };
  await browser.storage.local.set({ sync: next });
  return next;
}

async function sync({ force = false, reason = 'manual' } = {}) {
  if (running) return running;
  running = (async () => {
    const startedAt = Date.now();
    await setSync({ running: true, startedAt, progress: 'Connecting to VTOP…', reason });
    try {
      const { data: prev = {} } = await browser.storage.local.get('data');
      const settings = await getSettings();
      const { data, debug } = await collect(bridge, prev, settings, force, (p) => setSync({ progress: p }));
      await browser.storage.local.set({ data, debug: { at: Date.now(), pages: debug || {} } });
      const sectionErrors = ['assignments', 'attendance', 'exams', 'timetable', 'calendar'].filter((k) => data[k]?.error);
      await setSync({ running: false, progress: '', lastSuccess: Date.now(), lastError: null, partial: sectionErrors, finishedAt: Date.now() });
      await refreshBadge();
      await checkNotifications();
      return { ok: true };
    } catch (e) {
      const err = { kind: e.kind || 'error', message: e.message || String(e), at: Date.now() };
      await browser.storage.local.set({ debug: { at: Date.now(), pages: e.debug || {} } });
      await setSync({ running: false, progress: '', lastError: err, finishedAt: Date.now() });
      await refreshBadge();
      return { ok: false, error: err };
    } finally {
      running = null;
    }
  })();
  return running;
}

// ------------------------------------------------------------------ badge

async function refreshBadge() {
  const { data = {}, marks = {}, sync: st = {} } = await browser.storage.local.get(['data', 'marks', 'sync']);
  const settings = await getSettings();
  const hasData = Boolean(data.updatedAt);
  let text = '';
  let color = '#6b7280';
  let title = 'VTOP Widget';
  if (!hasData && st.lastError) {
    text = '!';
    title = `VTOP Widget — ${st.lastError.message}`;
  } else if (settings.showBadge) {
    const b = badgeInfo(data, marks);
    if (b.count) {
      text = String(b.count);
      color = b.urgent ? '#dc2626' : '#d97706';
      title = `VTOP Widget — ${b.count} assignment${b.count > 1 ? 's' : ''} due in the next 3 days`;
    }
  }
  await browser.action.setBadgeText({ text });
  await browser.action.setBadgeBackgroundColor({ color });
  if (browser.action.setBadgeTextColor) await browser.action.setBadgeTextColor({ color: '#ffffff' });
  await browser.action.setTitle({ title });
}

// ------------------------------------------------------------------ notifications

async function notify(id, title, message) {
  await browser.notifications.create(id, {
    type: 'basic',
    iconUrl: browser.runtime.getURL('icons/icon-96.png'),
    title,
    message,
  });
}

async function checkNotifications() {
  const settings = await getSettings();
  if (!settings.notifications) return;
  const { data = {}, marks = {}, notified = {} } = await browser.storage.local.get(['data', 'marks', 'notified']);
  if (!data.updatedAt) return;
  const today = isoDate();
  const fresh = [];
  const mark = (key) => {
    if (notified[key]) return false;
    notified[key] = Date.now();
    return true;
  };

  const due = pendingAssignments(data, marks).filter((a) => a.days !== null && a.days <= settings.remindDays && mark(`da:${a.id}:${today}`));
  if (due.length === 1) {
    const a = due[0];
    fresh.push(['da', `${a.courseCode}: ${a.title}`, `Due ${relativeDays(a.days)} (${formatDate(a.dueDate)}). Not uploaded on VTOP yet.`]);
  } else if (due.length > 1) {
    fresh.push(['da', `${due.length} assignments due soon`, due.slice(0, 4).map((a) => `• ${a.courseCode} ${a.title} — ${relativeDays(a.days)}`).join('\n')]);
  }

  for (const e of upcomingExams(data)) {
    const days = daysUntil(e.date);
    if (days > 1) break;
    if (mark(`ex:${e.code}:${e.date}:${today}`)) {
      fresh.push([
        `ex-${e.code}`,
        `${e.category} ${relativeDays(days)}: ${e.code} ${e.title}`,
        [e.examTime && `Time: ${e.examTime}`, e.reportingTime && `Report by ${e.reportingTime}`, e.venue && `Venue: ${e.venue}`, e.seatNo && `Seat ${e.seatNo}`].filter(Boolean).join(' · ') || 'Check the exam schedule.',
      ]);
    }
  }

  for (const r of attendanceRows(data)) {
    if (r.danger && mark(`att:${r.code}:${r.type}:${r.attended}/${r.total}`)) {
      fresh.push([`att-${r.code}`, `Attendance below 75%: ${r.code}`, `${r.title} — ${r.percent}% (${r.attended}/${r.total}). ${r.advice.text}.`]);
    }
  }

  // forget keys older than 45 days
  const cutoff = Date.now() - 45 * 86400000;
  for (const [k, t] of Object.entries(notified)) if (t < cutoff) delete notified[k];
  await browser.storage.local.set({ notified });
  for (const [id, title, msg] of fresh) await notify(`${id}-${Date.now()}`, title, msg);
}

// ------------------------------------------------------------------ windows ("apps")

const APP_SIZES = { dashboard: [1240, 860], exams: [880, 760] };

async function openApp(app = 'dashboard', view = '') {
  const path = app === 'exams' ? 'pages/app.html?app=exams' : `pages/app.html${view ? `#${view}` : ''}`;
  const url = browser.runtime.getURL(path);
  const base = browser.runtime.getURL(app === 'exams' ? 'pages/app.html?app=exams' : 'pages/app.html');
  const wins = await browser.windows.getAll({ populate: true, windowTypes: ['popup', 'normal'] });
  for (const w of wins) {
    const t = (w.tabs || []).find((tab) => tab.url && (app === 'exams' ? tab.url.startsWith(base) : tab.url.startsWith(base) && !tab.url.includes('app=exams')));
    if (t) {
      if (view && app !== 'exams') await browser.tabs.update(t.id, { url });
      await browser.tabs.update(t.id, { active: true });
      await browser.windows.update(w.id, { focused: true });
      return;
    }
  }
  const [width, height] = APP_SIZES[app] || APP_SIZES.dashboard;
  await browser.windows.create({ url, type: 'popup', width, height });
}

// ------------------------------------------------------------------ downloads

async function downloadQP(a) {
  if (!a.qp) throw new BridgeError('no_qp', 'No question paper is attached to this assignment.');
  const settings = await getSettings();
  const form = { x: String(Math.floor(Date.now() / 1000)) };
  let path;
  if (a.qp.code && a.qp.classId) {
    path = '/vtop/examinations/doDownloadQuestion/';
    form.code = a.qp.code;
    form.classIdNumber = a.qp.classId;
  } else if (a.qp.link) {
    path = `/vtop/${a.qp.link.replace(/^\/+/, '')}`;
  } else {
    throw new BridgeError('no_qp', 'No question paper is attached to this assignment.');
  }
  const r = await bridge.call('download', {
    path,
    form,
    folder: `DA/${a.courseCode} ${a.courseTitle}`,
    fileName: `${a.title} - QP`,
    open: settings.openDownloads,
  });
  return r.file;
}

// ------------------------------------------------------------------ wiring

function handleMessage(msg) {
  const wrap = (p) =>
    p.then(
      (value) => ({ ok: true, value }),
      (e) => ({ ok: false, error: { kind: e.kind || 'error', message: e.message || String(e) } }),
    );
  if (msg?.target === 'offscreen') return undefined;
  switch (msg?.type) {
    case 'sync':
      return sync({ force: Boolean(msg.force), reason: 'manual' });
    case 'ping':
      return wrap(bridge.call('ping', { live: Boolean(msg.live) }, 200_000).then((r) => ({ ...r.info, version: r.version })));
    case 'relogin':
      return wrap(bridge.call('relogin', {}).then((r) => r.info));
    case 'download':
      return wrap(downloadQP(msg.assignment));
    case 'openFolder':
      return wrap(bridge.call('openFolder', {}).then((r) => r.file));
    case 'openApp':
      return wrap(openApp(msg.app, msg.view));
    case 'badge':
      return wrap(refreshBadge());
    default:
      return handlePlatformMessage(msg, { bridge, wrap });
  }
}

// sendResponse + `return true` works in both Firefox and Chrome (Chrome ignores
// a returned promise).
browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const p = handleMessage(msg);
  if (!p) return false;
  p.then(sendResponse, (e) => sendResponse({ ok: false, error: { kind: e.kind || 'error', message: e.message || String(e) } }));
  return true;
});

async function schedule() {
  const s = await getSettings();
  const period = Math.max(0.5, Number(s.refreshHours) || 3) * 60;
  const existing = await browser.alarms.get('sync');
  if (!existing || existing.periodInMinutes !== period) {
    await browser.alarms.create('sync', { delayInMinutes: Math.min(period, 5), periodInMinutes: period });
  }
  if (!(await browser.alarms.get('remind'))) await browser.alarms.create('remind', { delayInMinutes: 1, periodInMinutes: 60 });
}

browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'sync') sync({ reason: 'scheduled' });
  if (alarm.name === 'remind') {
    refreshBadge();
    checkNotifications();
  }
});

browser.notifications.onClicked.addListener((id) => {
  openApp(id.startsWith('ex-') ? 'exams' : 'dashboard', id.startsWith('att-') ? 'attendance' : id.startsWith('da') ? 'assignments' : '');
  browser.notifications.clear(id);
});

browser.storage.onChanged.addListener((changes) => {
  if (changes.settings) {
    schedule();
    refreshBadge();
  }
  if (changes.marks) refreshBadge();
});

async function startup() {
  await schedule();
  await refreshBadge();
  const { sync: st = {}, data = {} } = await getAll();
  const s = await getSettings();
  const age = Date.now() - (st.lastSuccess || 0);
  // Clear a "running" flag left over from a browser that was closed mid-sync.
  if (st.running) await setSync({ running: false, progress: '' });
  if (!data.updatedAt || age > Math.min(1, s.refreshHours) * 3600_000) sync({ reason: 'startup' });
}

browser.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') browser.tabs.create({ url: browser.runtime.getURL('pages/app.html#setup') });
});
// The background (page in Firefox, service worker in Chrome) is (re)loaded on
// browser start and whenever an event wakes it.
startup();

browser.commands.onCommand.addListener((name, tab) => {
  if (name === 'open-sidebar') openSidebarFromCommand(tab); // Chrome/Edge side panel
  if (name === 'open-dashboard') openApp('dashboard');
  if (name === 'open-exams') openApp('exams');
});
