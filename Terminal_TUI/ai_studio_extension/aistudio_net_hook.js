(() => {
  'use strict';
  if (window.__tuiAisNetHooked) return;
  window.__tuiAisNetHooked = true;

  const MODEL_PATH_RE = /models\/((?:gemini|gemma|learnlm|imagen|veo|hydrogen|helium)[a-z0-9._-]{0,64})/i;
  const GEN_URL_RE = /(?:StreamGenerateContent|GenerateContent|CreateInteraction|generateContent|streamGenerateContent|createInteraction)/i;
  const INTERACTION_STREAM_RE = /(?:GetInteractionStream|getInteractionStream)/i;
  const TRACK_URL_RE = /(?:StreamGenerateContent|GenerateContent|CreateInteraction|GetInteractionStream|CountTokens|generateContent|streamGenerateContent|createInteraction|getInteractionStream|countTokens)/i;
  let reqSeq = 0;
  let activeInteraction = null;

  // Ring buffer of recent page errors/warnings for 1-click diagnostics
  const recentErrors = [];
  const pushRecentError = (kind, args) => {
    try {
      const msg = [...args].map((a) => (typeof a === 'string' ? a : (a?.message || String(a)))).join(' ').slice(0, 320);
      if (!msg) return;
      recentErrors.push({ ts: Date.now(), kind, msg });
      if (recentErrors.length > 25) recentErrors.shift();
    } catch (_) {}
  };

  const origConsoleLog = console.log.bind(console);
  const origConsoleInfo = console.info.bind(console);
  const origConsoleWarn = console.warn.bind(console);
  const origConsoleError = console.error.bind(console);

  console.warn = function (...args) {
    pushRecentError('warn', args);
    return origConsoleWarn(...args);
  };
  console.error = function (...args) {
    pushRecentError('error', args);
    return origConsoleError(...args);
  };
  window.addEventListener('error', (e) => {
    pushRecentError('onerror', [e?.message || 'Script error', e?.filename ? `${e.filename}:${e.lineno || 0}` : '']);
  });
  window.addEventListener('unhandledrejection', (e) => {
    pushRecentError('rejection', [e?.reason?.message || String(e?.reason || 'Unhandled rejection')]);
  });

  function extractModelFromText(txt) {
    if (!txt || typeof txt !== 'string') return '';
    const m = txt.match(MODEL_PATH_RE);
    return m && m[1] ? m[1].toLowerCase() : '';
  }

  function decodeSlice(bytes) {
    try {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    } catch (_) {
      return '';
    }
  }

  function extractModelFromBody(body) {
    try {
      if (!body) return '';
      if (typeof body === 'string') {
        const len = body.length;
        if (len <= 8192) return extractModelFromText(body);
        return extractModelFromText(body.slice(0, 4096)) || extractModelFromText(body.slice(len - 4096));
      }
      if (body instanceof URLSearchParams) {
        return extractModelFromText(body.toString());
      }
      if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
        const u8 = body instanceof ArrayBuffer
          ? new Uint8Array(body)
          : new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
        const len = u8.byteLength;
        if (len <= 8192) return extractModelFromText(decodeSlice(u8));
        return (
          extractModelFromText(decodeSlice(u8.subarray(0, 4096))) ||
          extractModelFromText(decodeSlice(u8.subarray(len - 4096)))
        );
      }
    } catch (_) {}
    return '';
  }

  function postNet(payload) {
    try {
      window.postMessage({ source: 'tui-ais-net', ...payload }, '*');
    } catch (_) {}
  }

  function emitModel(modelId, isGenerate, url) {
    if (!modelId) return;
    try {
      document.documentElement.dataset.tuiAisModel = modelId;
      if (isGenerate) {
        document.documentElement.dataset.tuiAisModelGenAt = String(Date.now());
      }
    } catch (_) {}
    postNet({
      type: 'net_model',
      modelId,
      isGenerate: Boolean(isGenerate),
      url: String(url || '').slice(0, 200),
    });
  }

  function emitGenerateStart(reqId, modelId, url) {
    try {
      const prev = Number(document.documentElement.dataset.tuiAisGenCount || 0);
      document.documentElement.dataset.tuiAisGenCount = String(prev + 1);
      if (modelId) document.documentElement.dataset.tuiAisModel = modelId;
      document.documentElement.dataset.tuiAisModelGenAt = String(Date.now());
    } catch (_) {}
    postNet({
      type: 'net_generate_start',
      reqId,
      modelId: modelId || '',
      url: String(url || '').slice(0, 200),
    });
  }

  function emitGenerateEnd(reqId, modelId, status) {
    postNet({
      type: 'net_generate_end',
      reqId,
      modelId: modelId || '',
      status: Number(status) || 0,
    });
    if (status === 429) {
      postNet({
        type: 'net_status',
        status: 429,
        isGenerate: true,
        modelId: modelId || '',
      });
    }
  }

  function safeSerialize(val) {
    if (val === undefined) return '';
    if (typeof val === 'string') return val;
    if (typeof val === 'number' || typeof val === 'boolean' || val === null) return String(val);
    if (val instanceof Error) return `${val.name}: ${val.message}${val.stack ? '\n' + val.stack : ''}`;
    const seen = new WeakSet();
    try {
      return JSON.stringify(
        val,
        (_k, v) => {
          if (typeof v === 'bigint') return String(v);
          if (typeof v === 'function') return `[Function ${v.name || 'anonymous'}]`;
          if (v instanceof Element) return `<${v.tagName.toLowerCase()}${v.id ? '#' + v.id : ''}>`;
          if (v instanceof Set) return [...v];
          if (v instanceof Map) return Object.fromEntries(v);
          if (v && typeof v === 'object') {
            if (seen.has(v)) return '[Circular]';
            seen.add(v);
          }
          return v;
        },
        2
      );
    } catch (_) {
      return String(val);
    }
  }

  function builtInDiag() {
    const tokenEls = [...document.querySelectorAll('ms-token-count, [class*="token-count" i]')].map((el) =>
      (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()
    ).filter(Boolean);
    return {
      hooked: Boolean(window.__tuiAisNetHooked),
      url: location.href,
      model: document.documentElement.dataset.tuiAisModel || '',
      genCount: Number(document.documentElement.dataset.tuiAisGenCount || 0),
      genAt: document.documentElement.dataset.tuiAisModelGenAt || '',
      turns: document.querySelectorAll('ms-chat-turn, .chat-turn-container').length,
      tokenTexts: tokenEls.slice(0, 5),
      hasUi: Boolean(document.getElementById('tui-ais-bridge-host')),
      recentErrors: recentErrors.slice(-10),
    };
  }

  async function runWithConsoleCapture(fn) {
    const prevLog = console.log;
    const prevInfo = console.info;
    const prevWarn = console.warn;
    const prevError = console.error;
    const logLines = [];
    const errLines = [];
    const tap = (bucket, next) => (...args) => {
      try {
        bucket.push(args.map((a) => (typeof a === 'string' ? a : safeSerialize(a))).join(' '));
      } catch (_) {}
      return next.apply(console, args);
    };

    console.log = tap(logLines, prevLog);
    console.info = tap(logLines, prevInfo);
    console.warn = tap(errLines, prevWarn);
    console.error = tap(errLines, prevError);

    try {
      const res = await fn();
      const resStr = res !== undefined ? safeSerialize(res) : '';
      const outParts = [];
      if (logLines.length) outParts.push(logLines.join('\n'));
      if (resStr) outParts.push(resStr);
      return {
        ok: true,
        stdout: outParts.join('\n').slice(0, 24000),
        stderr: errLines.join('\n').slice(0, 8000),
      };
    } catch (err) {
      return {
        ok: false,
        stdout: logLines.join('\n').slice(0, 12000),
        stderr: safeSerialize(err).slice(0, 8000),
      };
    } finally {
      console.log = prevLog;
      console.info = prevInfo;
      console.warn = prevWarn;
      console.error = prevError;
    }
  }

  window.__tuiAisExecFn = runWithConsoleCapture;

  async function executePageJs(rawCode) {
    const trimmed = String(rawCode || '').trim();
    if (!trimmed) return { ok: true, stdout: '', stderr: '' };
    if (trimmed === '@diag' || trimmed === 'diag') {
      return { ok: true, stdout: safeSerialize(builtInDiag()), stderr: '' };
    }
    return {
      ok: false,
      stdout: '',
      stderr: 'Arbitrary JS must run via chrome.userScripts.execute (AI Studio enforces Trusted Types). Reload the extension and enable "Allow User Scripts".',
    };
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'tui-ais-js-exec') return;
    const execId = String(e.data.execId || '');
    const t0 = performance.now();
    Promise.resolve(executePageJs(e.data.code))
      .then((res) => {
        window.postMessage(
          {
            source: 'tui-ais-js-res',
            execId,
            ok: Boolean(res.ok),
            duration_ms: Math.max(0, Math.round(performance.now() - t0)),
            stdout: res.stdout || '',
            stderr: res.stderr || '',
          },
          '*'
        );
      })
      .catch((err) => {
        window.postMessage(
          {
            source: 'tui-ais-js-res',
            execId,
            ok: false,
            duration_ms: Math.max(0, Math.round(performance.now() - t0)),
            stdout: '',
            stderr: safeSerialize(err),
          },
          '*'
        );
      });
  });

  // Passive fetch hook (never mutates request/response or stalls streaming)
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (...args) {
      let url = '';
      let isTracked = false;
      let isGenerate = false;
      let isCreateInteraction = false;
      let isInteractionStream = false;
      let modelId = '';
      let reqId = '';
      try {
        const input = args[0];
        const init = args[1] || {};
        url = typeof input === 'string' ? input : (input && input.url ? String(input.url) : '');
        isTracked = TRACK_URL_RE.test(url);
        isGenerate = GEN_URL_RE.test(url);
        isCreateInteraction = /CreateInteraction/i.test(url);
        isInteractionStream = INTERACTION_STREAM_RE.test(url);
        if (isTracked) {
          modelId = extractModelFromText(url) || extractModelFromBody(init.body);
          if (modelId) emitModel(modelId, isGenerate, url);
        }
        if (isGenerate) {
          reqId = `ng_${Date.now().toString(36)}_${++reqSeq}`;
          if (isCreateInteraction) {
            activeInteraction = {
              reqId,
              modelId: modelId || document.documentElement.dataset.tuiAisModel || '',
              at: Date.now(),
            };
          }
          emitGenerateStart(reqId, modelId, url);
        }
      } catch (_) {}

      const promise = origFetch.apply(this, args);
      if (isGenerate && reqId) {
        promise.then(
          (res) => {
            try {
              const status = res ? res.status : 0;
              if (!isCreateInteraction || status === 429 || status >= 400 || status === 0) {
                emitGenerateEnd(reqId, modelId, status);
              }
            } catch (_) {}
          },
          () => {
            try {
              emitGenerateEnd(reqId, modelId, 0);
            } catch (_) {}
          }
        );
      } else if (isInteractionStream) {
        const streamGen = activeInteraction && (Date.now() - activeInteraction.at) < 300000 ? activeInteraction : null;
        promise.then(
          (res) => {
            try {
              if (streamGen) emitGenerateEnd(streamGen.reqId, modelId || streamGen.modelId, res ? res.status : 0);
            } catch (_) {}
          },
          () => {
            try {
              if (streamGen) emitGenerateEnd(streamGen.reqId, modelId || streamGen.modelId, 0);
            } catch (_) {}
          }
        );
      }
      return promise;
    };
  }

  // Passive XMLHttpRequest hook (AI Studio often uses XHR for RPC calls)
  const xhrMeta = new WeakMap();
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  if (typeof origOpen === 'function' && typeof origSend === 'function') {
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      try {
        xhrMeta.set(this, { url: String(url || ''), method: String(method || '') });
      } catch (_) {}
      return origOpen.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.send = function (body) {
      try {
        const meta = xhrMeta.get(this);
        if (meta && TRACK_URL_RE.test(meta.url)) {
          const isGenerate = GEN_URL_RE.test(meta.url);
          const isCreateInteraction = /CreateInteraction/i.test(meta.url);
          const isInteractionStream = INTERACTION_STREAM_RE.test(meta.url);
          const modelId = extractModelFromText(meta.url) || extractModelFromBody(body);
          if (modelId) emitModel(modelId, isGenerate, meta.url);
          if (isGenerate) {
            const reqId = `ng_${Date.now().toString(36)}_${++reqSeq}`;
            if (isCreateInteraction) {
              activeInteraction = {
                reqId,
                modelId: modelId || document.documentElement.dataset.tuiAisModel || '',
                at: Date.now(),
              };
            }
            emitGenerateStart(reqId, modelId, meta.url);
            this.addEventListener(
              'loadend',
              () => {
                try {
                  const status = this.status || 0;
                  if (!isCreateInteraction || status === 429 || status >= 400 || status === 0) {
                    emitGenerateEnd(reqId, modelId, status);
                  }
                } catch (_) {}
              },
              { once: true }
            );
          } else if (isInteractionStream) {
            const streamGen = activeInteraction && (Date.now() - activeInteraction.at) < 300000 ? activeInteraction : null;
            this.addEventListener(
              'loadend',
              () => {
                try {
                  if (streamGen) {
                    emitGenerateEnd(streamGen.reqId, modelId || streamGen.modelId, this.status || 0);
                  }
                } catch (_) {}
              },
              { once: true }
            );
          }
        }
      } catch (_) {}
      return origSend.call(this, body);
    };
  }
})();