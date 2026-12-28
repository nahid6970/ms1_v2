(() => {
  'use strict';

  const BASE_URL = 'http://127.0.0.1:5577';
  const host = (location.hostname || '').toLowerCase();
  const isKiro = host === 'app.kiro.dev';
  const isGoogle = host === 'accounts.google.com';
  if (!isKiro && !isGoogle) return;

  function tuiApi(path, method = 'GET', body = undefined) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage({ type: 'tui_api', baseUrl: BASE_URL, path, method, body }, (resp) => {
          if (chrome.runtime.lastError || !resp || !resp.ok) {
            reject(new Error(chrome.runtime.lastError?.message || resp?.error || 'bridge error'));
            return;
          }
          resolve(resp.data);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  function dbg(msg) {
    try { console.log('[TUI Kiro Helper]', msg); } catch (_) {}
    tuiApi('/api/kiro/login-debug', 'POST', { msg: `${host}: ${msg}` }).catch(() => {});
  }

  function isVisible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) return false;
    const st = getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0' && !el.disabled;
  }

  function collectAll(root, selector, out = []) {
    if (!root || !root.querySelectorAll) return out;
    root.querySelectorAll(selector).forEach((el) => out.push(el));
    root.querySelectorAll('*').forEach((el) => {
      if (el.shadowRoot) collectAll(el.shadowRoot, selector, out);
    });
    return out;
  }

  function cleanButtonLabel(el) {
    const clone = el.cloneNode(true);
    clone.querySelectorAll('svg, title, desc').forEach((n) => n.remove());
    return String(clone.textContent || el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
  }

  function findKiroGoogleButton() {
    const badRe = /\b(github|builder|organization|aws|terms|privacy|cookie|license|legal)\b/i;
    const matchGoogle = (raw) => {
      const s = String(raw || '').replace(/\s+/g, ' ').trim();
      return Boolean(s && s.length <= 48 && !badRe.test(s) && (/^google/i.test(s) || /\bgoogle\b/i.test(s)));
    };

    const signInBtns = collectAll(document, 'button[class*="signInButton"], button.acme-Button-root');
    const matchedSignIn = signInBtns.find((el) => isVisible(el) && matchGoogle(cleanButtonLabel(el)));
    if (matchedSignIn) return matchedSignIn;

    const nodes = collectAll(document, 'button, a, [role="button"], input[type="button"], input[type="submit"]');
    return nodes.find((el) => isVisible(el) && (
      matchGoogle(cleanButtonLabel(el)) ||
      matchGoogle(el.getAttribute('aria-label')) ||
      matchGoogle(el.getAttribute('title')) ||
      matchGoogle(el.getAttribute('data-provider')) ||
      matchGoogle(el.getAttribute('value'))
    )) || null;
  }

  function fillGoogleEmail(email) {
    const inputs = collectAll(document, 'input#identifierId, input[type="email"], input[name="identifier"]');
    const el = inputs.find(isVisible);
    if (!el) return { found: false, totalInputs: inputs.length };
    if ((el.value || '').trim()) return { found: true, alreadyFilled: true, len: el.value.trim().length };
    el.focus();
    try { document.execCommand('selectAll', false); } catch (_) {}
    let inserted = false;
    try { inserted = document.execCommand('insertText', false, email); } catch (_) {}
    if (!inserted || (el.value || '').trim().toLowerCase() !== email.toLowerCase()) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (setter) setter.call(el, email);
      else el.value = email;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return { found: true, filled: Boolean((el.value || '').trim()), len: (el.value || '').trim().length };
  }

  (async () => {
    let pending;
    try {
      pending = await tuiApi('/api/kiro/login-pending');
    } catch (err) {
      dbg(`login-pending error: ${err.message || err}`);
      return;
    }
    if (!pending || !pending.active) return;

    const email = String(pending.email || '').trim();
    const deadline = Date.now() + 18000;

    if (isKiro) {
      let clicks = 0;
      let lastClickAt = 0;
      let loggedNoBtn = false;
      const timer = setInterval(() => {
        try {
          if (Date.now() > deadline || clicks >= 4) {
            clearInterval(timer);
            return;
          }
          const btn = findKiroGoogleButton();
          if (btn && Date.now() - lastClickAt >= 1500) {
            clicks += 1;
            lastClickAt = Date.now();
            dbg(`clicking Google attempt=${clicks} label=${cleanButtonLabel(btn)}`);
            btn.focus();
            btn.click();
          } else if (!btn && !loggedNoBtn && Date.now() > deadline - 14000) {
            loggedNoBtn = true;
            const btns = collectAll(document, 'button').filter(isVisible).map(cleanButtonLabel);
            dbg(`no Google button found yet; visible buttons=${JSON.stringify(btns.slice(0, 6))}`);
          }
        } catch (err) {
          dbg(`isKiro tick error: ${err.message || err}`);
          clearInterval(timer);
        }
      }, 250);
      return;
    }

    if (isGoogle) {
      if (!email) {
        dbg('empty email, clearing');
        tuiApi('/api/kiro/login-pending/clear', 'POST', {}).catch(() => {});
        return;
      }
      let loggedNoInput = false;
      const timer = setInterval(() => {
        try {
          const res = fillGoogleEmail(email);
          if (res.found && (res.alreadyFilled || res.filled)) {
            clearInterval(timer);
            dbg(`google email result=${JSON.stringify(res)}`);
            tuiApi('/api/kiro/login-pending/clear', 'POST', {}).catch(() => {});
          } else if (Date.now() > deadline) {
            clearInterval(timer);
            if (!loggedNoInput) {
              loggedNoInput = true;
              const allInputs = collectAll(document, 'input').map((i) => `${i.type}:${i.id}:${i.name}:${isVisible(i)}`);
              dbg(`google email timeout; inputs=${JSON.stringify(allInputs.slice(0, 8))}`);
            }
          }
        } catch (err) {
          dbg(`isGoogle tick error: ${err.message || err}`);
          clearInterval(timer);
        }
      }, 250);
    }
  })();
})();