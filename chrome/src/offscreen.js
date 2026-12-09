// Chrome/Edge only. Their background is a service worker, which has no HTML
// parser, so the sync runs in this hidden offscreen page. VTOP requests still
// go through the service worker, which owns the connection to vtop-bridge.
import './compat.js';
import { Bridge, BridgeError } from './bridge.js';
import { Syncer, syncAll } from './sync.js';

class ProxyBridge extends Bridge {
  async call(op, payload = {}, timeoutMs) {
    const r = await browser.runtime.sendMessage({ type: 'bridge-call', op, payload, timeoutMs });
    if (!r || !r.ok) throw new BridgeError(r?.error?.kind || 'unknown', r?.error?.message || 'The VTOP bridge did not answer.');
    return r.value;
  }
}

browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen' || msg.type !== 'sync') return false;
  const syncer = new Syncer(new ProxyBridge(), {
    onProgress: (progress) => browser.runtime.sendMessage({ type: 'sync-progress', progress }).catch(() => {}),
  });
  syncAll(syncer, msg.prev || {}, msg.settings, { force: Boolean(msg.force) }).then(
    (data) => sendResponse({ ok: true, data, debug: syncer.debug }),
    (e) => sendResponse({ ok: false, error: { kind: e.kind || 'error', message: e.message || String(e) }, debug: syncer.debug }),
  );
  return true;
});
