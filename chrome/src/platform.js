// Browser-specific parts, Chrome/Edge version (replaces extension/src/platform.js
// in the Chrome build). Chrome's background is a service worker, which has no
// HTML parser, so the sync runs in a hidden offscreen page (offscreen.js) while
// VTOP requests still go through the service worker's bridge connection.
import { BridgeError } from './bridge.js';

let progressHook = null;

async function ensureOffscreen() {
  const url = browser.runtime.getURL('pages/offscreen.html');
  const open = await browser.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
  if (open.length) return;
  try {
    await browser.offscreen.createDocument({ url, reasons: ['DOM_PARSER'], justification: 'Read VTOP pages' });
  } catch (e) {
    if (!/single offscreen|already/i.test(e.message || '')) throw e;
  }
}

export async function collect(_bridge, prev, settings, force, onProgress) {
  await ensureOffscreen();
  progressHook = onProgress;
  try {
    const r = await browser.runtime.sendMessage({ target: 'offscreen', type: 'sync', prev, settings, force });
    if (!r || !r.ok) {
      throw Object.assign(new BridgeError(r?.error?.kind || 'error', r?.error?.message || 'The sync stopped unexpectedly.'), { debug: r?.debug });
    }
    return { data: r.data, debug: r.debug };
  } finally {
    progressHook = null;
  }
}

/** Messages from the offscreen page. */
export function handlePlatformMessage(msg, { bridge, wrap }) {
  if (msg?.type === 'bridge-call') return wrap(bridge.call(msg.op, msg.payload || {}, msg.timeoutMs));
  if (msg?.type === 'sync-progress') return Promise.resolve(progressHook ? progressHook(msg.progress) : null);
  return undefined;
}

/** sidePanel.open must run inside the click, so the window id is looked up beforehand. */
export function sidebarOpener() {
  let windowId = null;
  browser.windows.getCurrent().then((w) => (windowId = w.id), () => {});
  return () => browser.sidePanel.open({ windowId });
}

export function openSidebarFromCommand(tab) {
  if (tab?.windowId != null) browser.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  else browser.windows.getLastFocused().then((w) => browser.sidePanel.open({ windowId: w.id })).catch(() => {});
}
