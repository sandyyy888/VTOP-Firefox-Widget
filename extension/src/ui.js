// DOM helpers and small components shared by the dashboard and the widget.

import { formatDate, relativeDays, timeAgo, to12h } from './util.js';
import { urgency } from './model.js';

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

// Feather-style icon paths (MIT licensed shapes, redrawn).
const ICONS = {
  home: 'M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z',
  clipboard: 'M9 4h6v3H9zM7 5H5v16h14V5h-2M9 12l2 2 4-4',
  check: 'M20 6 9 17l-5-5',
  pie: 'M21 12A9 9 0 1 1 12 3v9zM14 3.3A9 9 0 0 1 20.7 10H14z',
  award: 'M12 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM8.2 13.9 7 22l5-3 5 3-1.2-8.1',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
  calendar: 'M4 5h16v16H4zM16 3v4M8 3v4M4 10h16',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  refresh: 'M23 4v6h-6M1 20v-6h6M3.5 9a9 9 0 0 1 14.8-3.4L23 10M1 14l4.7 4.4A9 9 0 0 0 20.5 15',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  alert: 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  map: 'M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  external: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3',
  sidebar: 'M3 3h18v18H3zM9 3v18',
  folder: 'M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z',
  chevronL: 'M15 18l-6-6 6-6',
  chevronR: 'M9 18l6-6-6-6',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01',
  plug: 'M12 22v-5M9 8V2M15 8V2M18 8v5a6 6 0 0 1-12 0V8z',
  undo: 'M3 7v6h6M3 13a9 9 0 1 0 3-7.7L3 8',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6',
};

export function icon(name, cls = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `i ${cls}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name] || ICONS.info);
  svg.append(path);
  return svg;
}

export function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
}

export function whenLabel(days) {
  if (days === null || days === undefined) return 'no due date';
  return relativeDays(days);
}

/** A row in the assignment lists. opts: {compact, onDownload, onToggle} */
export function assignmentItem(a, opts = {}) {
  const u = a.state === 'pending' ? urgency(a.days) : a.state === 'missed' ? 'high' : 'none';
  const status =
    a.state === 'done'
      ? h('span', { class: 'pill ok' }, icon('check'), a.markedByHand ? 'Done (marked)' : 'Uploaded')
      : a.state === 'missed'
        ? h('span', { class: 'pill bad' }, 'Missed')
        : a.state === 'nodate'
          ? h('span', { class: 'pill' }, 'No due date')
          : h('span', { class: `pill ${u === 'high' ? 'bad' : u === 'mid' ? 'warn' : 'info'}` }, 'Pending');
  const meta = [];
  if (!opts.compact) {
    if (a.maxMark) meta.push(`Max ${a.maxMark}`);
    if (a.weightage) meta.push(`${a.weightage}% weight`);
    if (a.submitted && a.lastUpdated) meta.push(`Uploaded ${a.lastUpdated}`);
  }
  const actions = [];
  if (!opts.compact) {
    if (a.qp && opts.onDownload) {
      actions.push(h('button', { class: 'btn sm', title: 'Download the question paper', onclick: (e) => opts.onDownload(a, e.currentTarget) }, icon('download'), 'QP'));
    }
    if (!a.submitted && opts.onToggle) {
      actions.push(
        h('button', { class: 'btn sm ghost', title: a.markedByHand ? 'Undo' : 'Mark as done (only in this widget)', onclick: () => opts.onToggle(a) }, icon(a.markedByHand ? 'undo' : 'check'), a.markedByHand ? 'Undo' : 'Done'),
      );
    }
  }
  return h(
    'div',
    { class: 'item' },
    h('span', { class: `dot ${u === 'none' ? '' : u}` }),
    h(
      'div',
      { class: 'grow' },
      h('div', { class: 'row wrap' }, h('span', { class: 'code' }, a.courseCode), h('span', { class: 'title ellipsis' }, a.title)),
      h('div', { class: 'sub ellipsis' }, a.courseTitle, meta.length ? ` · ${meta.join(' · ')}` : ''),
    ),
    opts.compact ? null : h('div', { class: 'a-status' }, status),
    opts.compact ? null : h('div', { class: 'a-actions' }, ...actions),
    h(
      'div',
      { class: `when ${a.state === 'pending' || a.state === 'missed' ? u : ''}` },
      h('b', {}, a.dueDate ? formatDate(a.dueDate, { day: 'numeric', month: 'short' }) : '—'),
      h('span', { class: 'small muted' }, a.state === 'done' && !opts.compact ? formatDate(a.dueDate, { weekday: 'short' }) : whenLabel(a.days)),
    ),
  );
}

export function classItem(c, state = '') {
  return h(
    'div',
    { class: `item class-item ${state}` },
    h('div', { class: 'time mono' }, h('b', {}, to12h(c.start)), h('span', { class: 'small muted' }, to12h(c.end))),
    h(
      'div',
      { class: 'grow' },
      h('div', { class: 'row wrap' }, h('span', { class: 'code' }, c.code), h('span', { class: 'title ellipsis' }, c.title)),
      h('div', { class: 'sub' }, `${c.isLab ? 'Lab' : 'Theory'} · ${c.slot} · ${c.venue}`),
    ),
    state === 'now' ? h('span', { class: 'pill ok' }, 'Now') : state === 'next' ? h('span', { class: 'pill info' }, 'Next') : null,
  );
}

export function syncStatus(sync, data) {
  if (sync.running) return h('span', { class: 'row small muted' }, icon('refresh', 'spinning'), sync.progress || 'Syncing…');
  const last = data.updatedAt ? `Updated ${timeAgo(data.updatedAt)}` : 'Not synced yet';
  return h('span', { class: 'small muted' }, last);
}

/** Human advice for a sync error, plus whether the setup page helps. */
export function explainError(err) {
  if (!err) return null;
  const setup = ['no_bridge', 'no_clitop', 'no_config'].includes(err.kind);
  const titles = {
    no_bridge: 'The bridge helper is not installed',
    no_clitop: 'cli-top was not found',
    no_config: 'cli-top is not logged in',
    login_failed: 'cli-top could not log in to VTOP',
    session_stuck: 'VTOP keeps rejecting the session',
    network: 'VTOP is unreachable',
    timeout: 'VTOP is not responding',
    bridge_crashed: 'The bridge helper stopped',
  };
  return { title: titles[err.kind] || 'Could not refresh from VTOP', message: err.message, setup };
}
