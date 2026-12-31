const DEFAULT_BASE = 'http://127.0.0.1:5577';

const TUI_JS_STARTED = '__tui_started__';

async function execPageJsInTab(sender, rawCode, rawExecId) {
  const code = String(rawCode || '').trim();
  const execId = String(rawExecId || '').trim();
  if (!code) return { dispatched: false, ok: true, duration_ms: 0, stdout: '', stderr: '' };
  if (!execId) throw new Error('Missing execId for browser JS execution.');

  let userScriptsApi = null;
  try {
    userScriptsApi = chrome.userScripts;
  } catch (_) {}
  if (!userScriptsApi || typeof userScriptsApi.execute !== 'function') {
    throw new Error(
      'Enable "Allow User Scripts" in chrome://extensions -> Details for "Terminal TUI — AI Studio Bridge" (required on Chrome 138+ to bypass AI Studio Trusted Types).'
    );
  }

  const tabId = sender?.tab?.id;
  if (typeof tabId !== 'number') {
    throw new Error('Could not determine the active AI Studio tab.');
  }
  const target = { tabId };
  if (typeof sender.frameId === 'number') target.frameIds = [sender.frameId];

  const buildWrapper = (fnBody) => `(() => {
  const __execId = ${JSON.stringify(execId)};
  const __t0 = performance.now();
  const __post = (payload) => {
    try {
      window.postMessage({ source: 'tui-ais-js-res', execId: __execId, ...payload }, '*');
    } catch (_) {}
  };
  const __run = async () => ${fnBody};
  Promise.resolve()
    .then(() => {
      if (typeof window.__tuiAisExecFn === 'function') {
        return window.__tuiAisExecFn(__run);
      }
      return __run().then(
        (v) => {
          let s = '';
          if (v !== undefined) {
            try { s = typeof v === 'string' ? v : JSON.stringify(v, null, 2); } catch (_) { s = String(v); }
          }
          return { ok: true, stdout: s, stderr: '' };
        },
        (e) => ({ ok: false, stdout: '', stderr: e && e.stack ? String(e.stack) : String(e) })
      );
    })
    .then(
      (r) => __post({
        ok: Boolean(r && r.ok),
        stdout: r && r.stdout ? String(r.stdout) : '',
        stderr: r && r.stderr ? String(r.stderr) : '',
        duration_ms: Math.max(0, Math.round(performance.now() - __t0)),
      }),
      (e) => __post({
        ok: false,
        stdout: '',
        stderr: e && e.stack ? String(e.stack) : String(e),
        duration_ms: Math.max(0, Math.round(performance.now() - __t0)),
      })
    );
  return ${JSON.stringify(TUI_JS_STARTED)};
})()`;

  const wrapExpr = (src) => buildWrapper(`(\n${src}\n)`);
  const wrapBlock = (src) => buildWrapper(`{\n${src}\n}`);

  const runInjected = async (wrappedCode) => {
    const results = await userScriptsApi.execute({
      target,
      world: 'MAIN',
      injectImmediately: true,
      js: [{ code: wrappedCode }],
    });
    const first = Array.isArray(results) ? results[0] : null;
    if (first && first.error !== undefined) {
      const errText = typeof first.error === 'string'
        ? first.error
        : (first.error?.message || JSON.stringify(first.error));
      return { started: false, error: errText, rawResults: results };
    }
    return {
      started: Boolean(first && first.result === TUI_JS_STARTED),
      error: '',
      rawResults: results,
    };
  };

  let attempt;
  try {
    attempt = await runInjected(wrapExpr(code));
  } catch (err) {
    attempt = { started: false, error: err?.message || String(err), rawResults: null };
  }
  if (!attempt.started) {
    try {
      attempt = await runInjected(wrapBlock(code));
    } catch (err) {
      attempt = { started: false, error: err?.message || String(err), rawResults: null };
    }
  }
  if (!attempt.started) {
    const detail = attempt.error
      || `Script did not execute (userScripts result: ${JSON.stringify(attempt.rawResults)})`;
    throw new Error(detail);
  }
  return { dispatched: true };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return false;
  if (msg.type === 'exec_page_js') {
    execPageJsInTab(sender, msg.code, msg.execId)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
  if (msg.type !== 'tui_api') return false;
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