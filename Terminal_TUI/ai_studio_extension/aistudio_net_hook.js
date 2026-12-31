(() => {
  'use strict';
  if (window.__tuiAisNetHooked) return;
  window.__tuiAisNetHooked = true;

  const MODEL_PATH_RE = /models\/((?:gemini|gemma|learnlm|imagen|veo|hydrogen|helium)[a-z0-9._-]{0,64})/i;
  const GEN_URL_RE = /(?:StreamGenerateContent|GenerateContent|generateContent|streamGenerateContent)/i;
  const TRACK_URL_RE = /(?:StreamGenerateContent|GenerateContent|CountTokens|generateContent|streamGenerateContent|countTokens|MakerSuiteService)/i;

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

  function emitModel(modelId, isGenerate, url) {
    if (!modelId) return;
    try {
      document.documentElement.dataset.tuiAisModel = modelId;
      if (isGenerate) {
        document.documentElement.dataset.tuiAisModelGenAt = String(Date.now());
      }
    } catch (_) {}
    try {
      window.postMessage(
        {
          source: 'tui-ais-net',
          type: 'net_model',
          modelId,
          isGenerate: Boolean(isGenerate),
          url: String(url || '').slice(0, 200),
        },
        '*'
      );
    } catch (_) {}
  }

  function emitStatus(status, isGenerate, modelId) {
    if (!isGenerate || status !== 429) return;
    try {
      window.postMessage(
        {
          source: 'tui-ais-net',
          type: 'net_status',
          status,
          isGenerate: true,
          modelId: modelId || '',
        },
        '*'
      );
    } catch (_) {}
  }

  // Passive fetch hook (never mutates request/response or stalls streaming)
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (...args) {
      let url = '';
      let isTracked = false;
      let isGenerate = false;
      let modelId = '';
      try {
        const input = args[0];
        const init = args[1] || {};
        url = typeof input === 'string' ? input : (input && input.url ? String(input.url) : '');
        isTracked = TRACK_URL_RE.test(url);
        isGenerate = GEN_URL_RE.test(url);
        if (isTracked) {
          modelId = extractModelFromText(url) || extractModelFromBody(init.body);
          if (modelId) emitModel(modelId, isGenerate, url);
        }
      } catch (_) {}

      const promise = origFetch.apply(this, args);
      if (isGenerate) {
        promise.then(
          (res) => {
            try {
              if (res && res.status === 429) emitStatus(429, true, modelId);
            } catch (_) {}
          },
          () => {}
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
          const modelId = extractModelFromText(meta.url) || extractModelFromBody(body);
          if (modelId) emitModel(modelId, isGenerate, meta.url);
          if (isGenerate) {
            this.addEventListener(
              'loadend',
              () => {
                try {
                  if (this.status === 429) emitStatus(429, true, modelId);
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