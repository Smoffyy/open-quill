
export const RETRY_BASE = 1500;
export const RETRY_MAX = 15000;

export function retryDelay(attempt) {
  return Math.min(RETRY_MAX, RETRY_BASE * Math.pow(2, attempt));
}

export function socketUrl(loc) {
  const proto = loc.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${loc.host}/ws`;
}

const OPEN = 1;
const CLOSING = 2;

export function createSocketClient(opts = {}) {
  const makeUrl = typeof opts.url === 'function' ? opts.url : () => opts.url;
  const WS = opts.WebSocketImpl || (typeof WebSocket !== 'undefined' ? WebSocket : null);
  const timers = opts.timers || {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (id) => clearTimeout(id)
  };

  let sock = null;
  let timer = null;
  let attempt = 0;
  let closed = false;

  const clearTimer = () => { if (timer !== null) { timers.clear(timer); timer = null; } };

  function connect() {
    if (sock && (sock.readyState === 0 || sock.readyState === OPEN)) return;
    if (!WS) return;
    closed = false;
    clearTimer();
    const s = new WS(makeUrl());
    sock = s;
    s.onopen = () => {
      if (closed) { try { s.close(); } catch {} return; }
      attempt = 0;
    };
    s.onmessage = (ev) => {
      if (closed) return;
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (opts.onMessage) opts.onMessage(m);
    };
    s.onerror = () => { try { s.close(); } catch {} };
    s.onclose = () => {
      if (sock === s) sock = null;
      if (closed) return;
      const wait = retryDelay(attempt++);
      clearTimer();
      timer = timers.set(() => {
        timer = null;
        if (!opts.shouldReconnect || opts.shouldReconnect()) connect();
      }, wait);
    };
  }

  function send(obj) {
    if (!sock || sock.readyState !== OPEN) {
      if (!sock || sock.readyState >= CLOSING) connect();
      return false;
    }
    try { sock.send(JSON.stringify(obj)); return true; }
    catch { return false; }
  }

  function close() {
    closed = true;
    clearTimer();
    const s = sock;
    sock = null;
    try { if (s) s.close(); } catch {}
  }

  return {
    connect,
    send,
    close,
    isOpen: () => !!sock && sock.readyState === OPEN,
    stats: () => ({ attempt, pending: timer !== null, closed })
  };
}