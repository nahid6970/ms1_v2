const DEFAULT_BASE = 'http://127.0.0.1:5577';

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'tui_api') return false;
  (async () => {
    const base = String(msg.baseUrl || DEFAULT_BASE).replace(/\/+$/, '');
    const path = String(msg.path || '');
    const method = String(msg.method || 'GET').toUpperCase();
    const opts = { method, headers: {} };
    if (msg.body !== undefined && method !== 'GET') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(msg.body);
    }
    const res = await fetch(`${base}${path}`, opts);
    const raw = await res.text();
    let data = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch (_) {
      throw new Error(`HTTP ${res.status}: Server returned non-JSON. Make sure Terminal TUI is running.`);
    }
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    sendResponse({ ok: true, data });
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message || String(err) });
  });
  return true;
});