// Talks to the native vtop-bridge program over native messaging (Firefox, Chrome, Edge).

export const HOST = 'vtop_bridge';

export class BridgeError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

async function gunzipBase64(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

export class Bridge {
  constructor(getPaths) {
    this.getPaths = getPaths;
    this.port = null;
    this.nextId = 1;
    this.pending = new Map();
    this.idleTimer = null;
  }

  _connect() {
    if (this.port) return this.port;
    const port = browser.runtime.connectNative(HOST);
    port.onMessage.addListener((msg) => {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      p.resolve(msg);
      this._armIdle();
    });
    port.onDisconnect.addListener((p) => {
      const raw = (p && p.error && p.error.message) || '';
      const missing = /no such native application|not found|manifest|does not exist|access to the specified native/i.test(raw);
      const err = missing
        ? new BridgeError('no_bridge', 'The VTOP bridge helper is not installed. Run vtop-bridge once (see Settings → Setup).')
        : new BridgeError('bridge_crashed', `The VTOP bridge stopped unexpectedly${raw ? `: ${raw}` : ''}.`);
      for (const [, pend] of this.pending) {
        clearTimeout(pend.timer);
        pend.reject(err);
      }
      this.pending.clear();
      if (this.port === port) this.port = null;
    });
    this.port = port;
    return port;
  }

  _armIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.pending.size === 0 && this.port) {
        try {
          this.port.disconnect();
        } catch {}
        this.port = null;
      }
    }, 90_000);
  }

  close() {
    clearTimeout(this.idleTimer);
    if (this.port) {
      try {
        this.port.disconnect();
      } catch {}
      this.port = null;
    }
  }

  async call(op, payload = {}, timeoutMs = 200_000) {
    const paths = await this.getPaths();
    const id = this.nextId++;
    const port = this._connect();
    const msg = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new BridgeError('timeout', 'VTOP did not answer in time. It may be down or very slow; try again later.'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        port.postMessage({ id, op, paths, ...payload });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new BridgeError('no_bridge', `Could not start the VTOP bridge: ${e.message}`));
      }
    });
    if (!msg.ok) throw new BridgeError(msg.errorKind || 'unknown', msg.error || 'Unknown bridge error');
    return msg;
  }

  /** POST a VTOP page and return its HTML. */
  async page(path, form = {}, method = 'POST') {
    const msg = await this.call('fetch', { path, form, method });
    const html = msg.encoding === 'gzip+base64' ? await gunzipBase64(msg.body) : msg.body || '';
    return { html, regNo: msg.regNo };
  }
}
