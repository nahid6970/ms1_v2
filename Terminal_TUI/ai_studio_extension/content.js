(() => {
  'use strict';

  if (document.getElementById('tui-ais-bridge-host')) return;

  const BASE_URL = 'http://127.0.0.1:5577';
  const MUTATING_TOOLS = new Set([
    'write_file', 'replace_file', 'delete_file', 'fuzzy_apply_patch',
    'smart_replace_block', 'replace_lines', 'replace_block', 'apply_patch',
    'insert_after', 'delete_block', 'run_shell_command', 'run_powershell',
    'delete_memory',
  ]);

  const st = {
    expanded: false,
    connected: false,
    projects: [],
    project: '',
    accessMode: 'ask',
    autoWatch: false,
    allowAllSession: false,
    executing: false,
    pendingApproval: null,
    processedTurns: new Set(),
    logs: [],
    statusMsg: '',
    statusKind: '',
    pollTimer: null,
    pos: null,
  };

  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function simpleHash(str) {
    let h = 5381;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    }
    return (h >>> 0).toString(36);
  }

  function tuiApi(path, method = 'GET', body = undefined) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage({ type: 'tui_api', baseUrl: BASE_URL, path, method, body }, (resp) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (!resp || !resp.ok) {
            reject(new Error(resp?.error || 'Could not reach Terminal TUI'));
            return;
          }
          resolve(resp.data);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  function loadPrefs() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(['tui_ais_project', 'tui_ais_mode', 'tui_ais_pos'], (res) => {
          if (res?.tui_ais_project) st.project = String(res.tui_ais_project);
          if (res?.tui_ais_mode && ['ask', 'full', 'read'].includes(res.tui_ais_mode)) st.accessMode = res.tui_ais_mode;
          if (res?.tui_ais_pos && typeof res.tui_ais_pos.left === 'number' && typeof res.tui_ais_pos.top === 'number') {
            st.pos = res.tui_ais_pos;
          }
          resolve();
        });
      } catch (_) {
        resolve();
      }
    });
  }

  function savePrefs() {
    try {
      chrome.storage.local.set({
        tui_ais_project: st.project,
        tui_ais_mode: st.accessMode,
        ...(st.pos ? { tui_ais_pos: st.pos } : {}),
      });
    } catch (_) {}
  }

  function setStatus(msg, kind = '') {
    st.statusMsg = msg;
    st.statusKind = kind;
    render();
    if (msg) {
      setTimeout(() => {
        if (st.statusMsg === msg) {
          st.statusMsg = '';
          st.statusKind = '';
          render();
        }
      }, 4000);
    }
  }

  // ---- AI Studio DOM helpers ----
  function isVisible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  }

  function isGenerating() {
    return Boolean([...document.querySelectorAll('button')].find((btn) => {
      if (!isVisible(btn)) return false;
      const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
      const txt = (btn.innerText || '').trim().toLowerCase();
      if (aria.includes('stop') && !aria.includes('recording')) return true;
      if (txt === 'stop' || txt === 'stop generating') return true;
      const icon = btn.querySelector('mat-icon, .material-symbols-outlined, .material-icons');
      const iconTxt = (icon?.textContent || '').trim().toLowerCase();
      return (iconTxt === 'stop' || iconTxt === 'stop_circle') && !!btn.closest('ms-run-button, .run-button, footer, [class*="prompt"]');
    }));
  }

  function getLatestModelTurn() {
    const allTurns = [...document.querySelectorAll('ms-chat-turn, .chat-turn-container')];
    const modelTurns = allTurns.filter((t) => {
      const role = (t.getAttribute('data-turn-role') || '').toLowerCase();
      if (role === 'user') return false;
      if (role === 'model') return true;
      if (t.querySelector('[data-turn-role="Model"], .model-prompt-container, .turn-content.model')) return true;
      if (t.querySelector('[data-turn-role="User"], .user-prompt-container')) return false;
      return Boolean(t.querySelector('ms-cmark-node, .model-response-text'));
    });
    if (!modelTurns.length) return { index: 0, text: '' };
    const clone = modelTurns[modelTurns.length - 1].cloneNode(true);
    clone.querySelectorAll('ms-thought-chunk, .thought-chunk, .thinking-container, [class*="thought-accordion"], [aria-label*="Thought" i]').forEach((n) => n.remove());
    return {
      index: modelTurns.length,
      text: (clone.innerText || clone.textContent || '').trim(),
    };
  }

  function parseToolBlocks(text) {
    if (!text) return [];
    const calls = [];
    const patterns = [
      /\[\[TUI_TOOL\]\]\s*([\s\S]*?)\s*\[\[\/TUI_TOOL\]\]/g,
      /```tui-tool\s*([\s\S]*?)\s*```/gi,
    ];
    const seenSpans = [];
    for (const pat of patterns) {
      let m;
      while ((m = pat.exec(text)) !== null) {
        const start = m.index;
        const end = m.index + m[0].length;
        if (seenSpans.some(([s, e]) => !(end <= s || start >= e))) continue;
        seenSpans.push([start, end]);
        let raw = m[1].trim();
        if (raw.startsWith('```')) {
          const lines = raw.split(/\r?\n/);
          if (lines.length && lines[0].startsWith('```')) lines.shift();
          if (lines.length && lines[lines.length - 1].trim() === '```') lines.pop();
          raw = lines.join('\n').trim();
        }
        let parsed;
        try {
          parsed = JSON.parse(raw);
        } catch (_) {
          continue;
        }
        const items = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of items) {
          if (!item || typeof item !== 'object') continue;
          const name = String(item.name || item.tool || '').trim();
          if (!name) continue;
          const args = (item.args && typeof item.args === 'object')
            ? item.args
            : ((item.arguments && typeof item.arguments === 'object') ? item.arguments : {});
          calls.push({
            id: `ext_${calls.length + 1}_${Date.now().toString(36)}`,
            kind: 'tui_tool',
            name,
            args,
            mutating: MUTATING_TOOLS.has(name),
          });
        }
      }
    }
    return calls;
  }

  async function findSystemTextarea() {
    const sel = 'ms-system-instructions textarea, textarea[aria-label*="system instruction" i], textarea[placeholder*="system instruction" i]';
    let el = [...document.querySelectorAll(sel)].find(isVisible);
    if (el) return el;
    const toggle = [...document.querySelectorAll('button')].find((b) =>
      isVisible(b) && /system instruction/i.test(b.getAttribute('aria-label') || b.innerText || '')
    );
    if (toggle) {
      toggle.click();
      await new Promise((r) => setTimeout(r, 280));
      el = [...document.querySelectorAll(sel)].find(isVisible);
    }
    return el || null;
  }

  function findPromptInput() {
    const selectors = [
      'ms-autosize-textarea textarea',
      'textarea[aria-label*="Type something" i]',
      'textarea[aria-label*="Enter a prompt" i]',
      'textarea[placeholder*="Type something" i]',
      'footer textarea',
      '.prompt-input-wrapper textarea',
      'textarea',
    ];
    for (const sel of selectors) {
      const found = [...document.querySelectorAll(sel)].filter((el) =>
        isVisible(el) && !el.disabled && !el.readOnly && !el.closest('ms-system-instructions')
      );
      if (found.length) return found[found.length - 1];
    }
    const ce = [...document.querySelectorAll('[contenteditable="true"]')].filter((el) =>
      isVisible(el) && !el.closest('ms-system-instructions')
    );
    return ce.length ? ce[ce.length - 1] : null;
  }

  function insertTextIntoInput(el, text, replace = false) {
    if (!el) return false;
    el.focus();
    if (replace && ('value' in el)) {
      el.select?.();
    }
    let inserted = false;
    try {
      inserted = document.execCommand('insertText', false, text);
    } catch (_) {
      inserted = false;
    }
    if (!inserted && ('value' in el)) {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      const nextVal = replace ? text : (el.value + text);
      if (setter) setter.call(el, nextVal);
      else el.value = nextVal;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return true;
  }

  function submitPrompt(el) {
    setTimeout(() => {
      const runBtn = [...document.querySelectorAll('ms-run-button button, button.run-button, button[aria-label="Run"], button[type="submit"]')]
        .find((b) => isVisible(b) && !b.disabled);
      if (runBtn) {
        runBtn.click();
        return;
      }
      if (el) {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: true, bubbles: true }));
        el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', ctrlKey: true, bubbles: true }));
      }
    }, 150);
  }

  // ---- Bridge actions ----
  async function loadProjects() {
    try {
      const data = await tuiApi('/api/browser/aistudio/projects');
      st.connected = true;
      st.projects = Array.isArray(data.projects) ? data.projects : [];
      if (st.projects.length && !st.projects.some((p) => p.name === st.project)) {
        st.project = st.projects[0].name;
        savePrefs();
      }
      render();
    } catch (err) {
      st.connected = false;
      setStatus(err.message || 'Terminal TUI offline', 'err');
    }
  }

  async function fetchProtocol() {
    const qs = new URLSearchParams({ project: st.project, access_mode: st.accessMode });
    return tuiApi(`/api/browser/aistudio/protocol?${qs.toString()}`);
  }

  async function injectProtocol(target = 'system') {
    if (!st.project) { setStatus('Select a workspace first', 'err'); return; }
    try {
      const data = await fetchProtocol();
      const text = (data.prompt || '') + '\n\n';
      const el = target === 'system' ? await findSystemTextarea() : findPromptInput();
      if (!el) {
        const fallback = findPromptInput();
        if (!fallback) throw new Error('Could not find AI Studio input box');
        insertTextIntoInput(fallback, text, false);
        setStatus('Inserted into prompt box (System Instructions not open)', 'ok');
        return;
      }
      insertTextIntoInput(el, text, target === 'system');
      setStatus(`Injected into ${target === 'system' ? 'System Instructions' : 'prompt box'}`, 'ok');
    } catch (err) {
      setStatus(err.message || 'Inject failed', 'err');
    }
  }

  async function copyProtocol() {
    try {
      const data = await fetchProtocol();
      await navigator.clipboard.writeText(data.prompt || '');
      setStatus('Copied workspace bridge prompt', 'ok');
    } catch (err) {
      setStatus(err.message || 'Copy failed', 'err');
    }
  }

  async function copySchemas() {
    try {
      const data = await fetchProtocol();
      const schemas = data.function_declarations || [];
      await navigator.clipboard.writeText(JSON.stringify(schemas, null, 2));
      setStatus(`Copied ${schemas.length} JSON schemas`, 'ok');
    } catch (err) {
      setStatus(err.message || 'Copy failed', 'err');
    }
  }

  function schedulePoll(ms = 1200) {
    clearTimeout(st.pollTimer);
    if (!st.autoWatch) return;
    st.pollTimer = setTimeout(() => pollOnce(false), ms);
  }

  async function pollOnce(manual = false) {
    if (st.executing || st.pendingApproval) {
      if (!manual) schedulePoll(1200);
      return;
    }
    try {
      if (isGenerating()) {
        if (manual) setStatus('AI Studio is still generating…');
        return;
      }
      const turn = getLatestModelTurn();
      const calls = parseToolBlocks(turn.text);
      if (!calls.length) {
        if (manual) setStatus('No [[TUI_TOOL]] calls found in latest reply');
        return;
      }
      const turnKey = `${location.pathname}:${turn.index}:${simpleHash(turn.text)}`;
      if (!manual && st.processedTurns.has(turnKey)) return;
      st.processedTurns.add(turnKey);

      const needsApproval = st.accessMode === 'ask' && !st.allowAllSession && calls.some((c) => c.mutating);
      if (needsApproval) {
        st.pendingApproval = { calls };
        st.expanded = true;
        render();
        return;
      }
      await executeCalls(calls, false);
    } finally {
      if (!st.pendingApproval) schedulePoll(1200);
    }
  }

  async function decideApproval(decision) {
    const pending = st.pendingApproval;
    if (!pending) return;
    st.pendingApproval = null;
    if (decision === 'allow_all') st.allowAllSession = true;
    render();
    await executeCalls(pending.calls, decision === 'deny');
    schedulePoll(1200);
  }

  async function executeCalls(calls, denied = false) {
    st.executing = true;
    render();
    try {
      const data = await tuiApi('/api/browser/aistudio/execute', 'POST', {
        project: st.project,
        access_mode: st.accessMode,
        calls,
        denied,
        send_to_page: false,
      });
      if (Array.isArray(data.results)) {
        st.logs = [...data.results.slice().reverse(), ...st.logs].slice(0, 14);
      }
      const reply = String(data.reply_text || '');
      if (reply) {
        const promptEl = findPromptInput();
        if (!promptEl) {
          await navigator.clipboard.writeText(reply).catch(() => {});
          throw new Error('Results copied to clipboard (prompt box not found)');
        }
        insertTextIntoInput(promptEl, reply, true);
        submitPrompt(promptEl);
      }
      setStatus(`Sent ${calls.length} tool result${calls.length === 1 ? '' : 's'} to AI Studio`, 'ok');
    } catch (err) {
      setStatus(err.message || 'Execution failed', 'err');
    } finally {
      st.executing = false;
      render();
    }
  }

  // ---- Shadow DOM Floating UI ----
  const host = document.createElement('div');
  host.id = 'tui-ais-bridge-host';
  host.style.cssText = 'position:fixed;z-index:2147483640;top:68px;right:18px;';
  const shadow = host.attachShadow({ mode: 'open' });

  const styleEl = document.createElement('style');
  styleEl.textContent = `
    * { box-sizing: border-box; font-family: Inter, 'Segoe UI', system-ui, sans-serif; }
    .pill {
      display: inline-flex; align-items: center; gap: 7px;
      height: 32px; padding: 0 11px; border-radius: 999px;
      background: #0f1722; border: 1px solid rgba(56,189,248,.42);
      color: #e2e8f0; font-size: 12px; font-weight: 600;
      box-shadow: 0 8px 24px rgba(0,0,0,.55); cursor: pointer; user-select: none;
    }
    .pill:hover { border-color: rgba(56,189,248,.8); background: #152030; }
    .pill.watching { border-color: rgba(52,211,153,.7); }
    .pill.pending { border-color: rgba(251,191,36,.85); color: #fde68a; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #64748b; flex-shrink: 0; }
    .dot.ok { background: #34d399; box-shadow: 0 0 8px rgba(52,211,153,.85); }
    .dot.err { background: #f87171; }
    .panel {
      width: 326px; max-width: calc(100vw - 24px);
      background: #0d131d; border: 1px solid rgba(148,163,184,.28);
      border-radius: 12px; color: #e2e8f0; font-size: 12px;
      box-shadow: 0 18px 46px rgba(0,0,0,.72); overflow: hidden;
    }
    .head {
      display: flex; align-items: center; gap: 7px;
      padding: 8px 10px; background: #131c2b;
      border-bottom: 1px solid rgba(148,163,184,.16);
      cursor: move; user-select: none;
    }
    .title { font-weight: 700; color: #f8fafc; font-size: 12px; }
    .head-right { margin-left: auto; display: inline-flex; align-items: center; gap: 5px; }
    .watch {
      height: 22px; padding: 0 9px; border-radius: 999px;
      border: 1px solid rgba(148,163,184,.28); background: rgba(148,163,184,.1);
      color: #cbd5e1; font-size: 11px; font-weight: 700; cursor: pointer;
    }
    .watch.on { border-color: rgba(52,211,153,.65); background: rgba(16,185,129,.22); color: #6ee7b7; }
    .icon-btn {
      width: 22px; height: 22px; border: 1px solid transparent; border-radius: 5px;
      background: transparent; color: #94a3b8; cursor: pointer; font-size: 14px; line-height: 1;
    }
    .icon-btn:hover { background: rgba(255,255,255,.1); color: #fff; }
    .body { padding: 9px 10px; display: flex; flex-direction: column; gap: 8px; }
    .row { display: flex; align-items: center; gap: 6px; }
    select {
      flex: 1; min-width: 0; height: 27px; padding: 0 7px; border-radius: 6px;
      border: 1px solid rgba(148,163,184,.26); background: #090d14;
      color: #f1f5f9; font-size: 11.5px; outline: none;
    }
    .mode-sel { flex: 0 0 74px; }
    .btns { display: flex; flex-wrap: wrap; gap: 5px; }
    .btn {
      height: 25px; padding: 0 8px; border-radius: 6px;
      border: 1px solid rgba(148,163,184,.24); background: rgba(255,255,255,.04);
      color: #cbd5e1; font-size: 11px; font-weight: 600; cursor: pointer;
    }
    .btn:hover { border-color: rgba(56,189,248,.55); background: rgba(56,189,248,.14); color: #f0f9ff; }
    .btn.primary { border-color: rgba(52,211,153,.5); background: rgba(16,185,129,.16); color: #a7f3d0; }
    .btn.primary:hover { background: rgba(16,185,129,.3); color: #ecfdf5; }
    .approval {
      padding: 8px; border-radius: 8px;
      background: rgba(245,158,11,.1); border: 1px solid rgba(251,191,36,.42);
      display: flex; flex-direction: column; gap: 6px;
    }
    .approval-title { font-size: 11px; font-weight: 700; color: #fde68a; }
    .approval-pre {
      font-family: Consolas, monospace; font-size: 10.5px;
      background: rgba(6,9,15,.85); border: 1px solid rgba(148,163,184,.16);
      border-radius: 5px; padding: 5px 6px; max-height: 90px; overflow: auto;
      white-space: pre-wrap; word-break: break-word; color: #e2e8f0;
    }
    .allow { background: rgba(16,185,129,.22); border-color: rgba(52,211,153,.6); color: #a7f3d0; }
    .all { background: rgba(59,130,246,.22); border-color: rgba(96,165,250,.55); color: #bfdbfe; }
    .deny { background: rgba(239,68,68,.2); border-color: rgba(248,113,113,.55); color: #fecaca; }
    .status { font-size: 11px; color: #7dd3fc; line-height: 1.3; }
    .status.ok { color: #6ee7b7; }
    .status.err { color: #fca5a5; }
    .logs {
      max-height: 135px; overflow-y: auto;
      display: flex; flex-direction: column; gap: 3px;
      border-top: 1px solid rgba(148,163,184,.12); padding-top: 6px;
    }
    .log {
      display: flex; align-items: center; gap: 6px;
      padding: 3px 6px; border-radius: 5px;
      background: rgba(255,255,255,.035); font-family: Consolas, monospace; font-size: 10.5px;
    }
    .log.error, .log.denied { color: #fca5a5; }
    .log-name { font-weight: 700; color: #f8fafc; flex-shrink: 0; }
    .log-args { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #94a3b8; }
    .log-dur { color: #6ee7b7; flex-shrink: 0; }
  `;
  const container = document.createElement('div');
  shadow.appendChild(styleEl);
  shadow.appendChild(container);
  document.documentElement.appendChild(host);

  function applyHostPos() {
    if (!st.pos) return;
    host.style.right = 'auto';
    host.style.left = Math.max(6, Math.min(window.innerWidth - 110, st.pos.left)) + 'px';
    host.style.top = Math.max(6, Math.min(window.innerHeight - 44, st.pos.top)) + 'px';
  }

  function bindDrag(el) {
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, select, input')) return;
      e.preventDefault();
      const rect = host.getBoundingClientRect();
      const ox = e.clientX - rect.left;
      const oy = e.clientY - rect.top;
      const onMove = (mv) => {
        st.pos = {
          left: Math.max(6, Math.min(window.innerWidth - 110, mv.clientX - ox)),
          top: Math.max(6, Math.min(window.innerHeight - 44, mv.clientY - oy)),
        };
        applyHostPos();
      };
      const onUp = () => {
        savePrefs();
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  function render() {
    const dotCls = st.connected ? 'ok' : 'err';
    if (!st.expanded) {
      const pendingTxt = st.pendingApproval ? ' · Approval!' : (st.autoWatch ? ' · Auto' : '');
      container.innerHTML = `
        <button type="button" class="pill ${st.autoWatch ? 'watching' : ''} ${st.pendingApproval ? 'pending' : ''}" id="open-btn" title="Open Terminal TUI Bridge">
          <span class="dot ${dotCls}"></span>
          <span>TUI${st.project ? `: ${escHtml(st.project.slice(0, 16))}` : ''}${pendingTxt}</span>
        </button>`;
      container.querySelector('#open-btn').onclick = () => {
        st.expanded = true;
        if (!st.projects.length) loadProjects();
        render();
      };
      return;
    }

    const optsHtml = st.projects.length
      ? st.projects.map((p) => `<option value="${escHtml(p.name)}" ${p.name === st.project ? 'selected' : ''}>${p.pinned ? '★ ' : ''}${escHtml(p.name)}</option>`).join('')
      : `<option value="">${st.connected ? 'No workspaces' : 'Terminal TUI offline'}</option>`;

    const approvalHtml = st.pendingApproval ? `
      <div class="approval">
        <div class="approval-title">Approve ${st.pendingApproval.calls.length} workspace tool${st.pendingApproval.calls.length === 1 ? '' : 's'}?</div>
        <div class="approval-pre">${escHtml(st.pendingApproval.calls.map((c) => `${c.name}(${JSON.stringify(c.args || {})})`).join('\n'))}</div>
        <div class="row">
          <button type="button" class="btn allow" id="ap-allow">Allow</button>
          <button type="button" class="btn all" id="ap-all">Allow all</button>
          <button type="button" class="btn deny" id="ap-deny">Deny</button>
        </div>
      </div>` : '';

    const logsHtml = st.logs.length ? `
      <div class="logs">
        ${st.logs.map((l) => `
          <div class="log ${escHtml(l.status || 'done')}" title="${escHtml(l.result || '')}">
            <span class="log-name">${escHtml(l.name)}</span>
            <span class="log-args">${escHtml(JSON.stringify(l.args || {}))}</span>
            <span class="log-dur">${l.status === 'done' ? `${l.elapsed_ms || 0}ms` : escHtml(l.status)}</span>
          </div>`).join('')}
      </div>` : '';

    container.innerHTML = `
      <div class="panel">
        <div class="head" id="drag-head">
          <span class="dot ${dotCls}"></span>
          <span class="title">TUI Bridge</span>
          <div class="head-right">
            <button type="button" class="watch ${st.autoWatch ? 'on' : ''}" id="watch-btn">${st.autoWatch ? 'Auto: ON' : 'Auto: OFF'}</button>
            <button type="button" class="icon-btn" id="min-btn" title="Minimize">–</button>
          </div>
        </div>
        <div class="body">
          <div class="row">
            <select id="proj-sel" title="Active Terminal TUI workspace">${optsHtml}</select>
            <select id="mode-sel" class="mode-sel" title="Access mode">
              <option value="ask" ${st.accessMode === 'ask' ? 'selected' : ''}>Ask</option>
              <option value="full" ${st.accessMode === 'full' ? 'selected' : ''}>Full</option>
              <option value="read" ${st.accessMode === 'read' ? 'selected' : ''}>Read</option>
            </select>
            <button type="button" class="icon-btn" id="ref-btn" title="Refresh workspaces">↻</button>
          </div>
          <div class="btns">
            <button type="button" class="btn primary" id="inj-sys-btn" title="Insert protocol into AI Studio System Instructions">Inject System</button>
            <button type="button" class="btn" id="inj-prompt-btn" title="Insert protocol into prompt box">Inject Prompt</button>
            <button type="button" class="btn" id="copy-prompt-btn">Copy</button>
            <button type="button" class="btn" id="copy-schema-btn">Schemas</button>
            <button type="button" class="btn" id="run-btn" title="Check latest model response for [[TUI_TOOL]] calls">Run Pending</button>
          </div>
          ${approvalHtml}
          ${st.statusMsg ? `<div class="status ${escHtml(st.statusKind)}">${escHtml(st.statusMsg)}</div>` : ''}
          ${logsHtml}
        </div>
      </div>`;

    bindDrag(container.querySelector('#drag-head'));
    container.querySelector('#min-btn').onclick = () => { st.expanded = false; render(); };
    container.querySelector('#ref-btn').onclick = () => loadProjects();
    container.querySelector('#proj-sel').onchange = (e) => { st.project = e.target.value; savePrefs(); render(); };
    container.querySelector('#mode-sel').onchange = (e) => {
      st.accessMode = e.target.value;
      if (st.accessMode !== 'full') st.allowAllSession = false;
      savePrefs();
    };
    container.querySelector('#watch-btn').onclick = () => {
      st.autoWatch = !st.autoWatch;
      if (st.autoWatch) schedulePoll(250);
      else clearTimeout(st.pollTimer);
      render();
    };
    container.querySelector('#inj-sys-btn').onclick = () => injectProtocol('system');
    container.querySelector('#inj-prompt-btn').onclick = () => injectProtocol('prompt');
    container.querySelector('#copy-prompt-btn').onclick = () => copyProtocol();
    container.querySelector('#copy-schema-btn').onclick = () => copySchemas();
    container.querySelector('#run-btn').onclick = () => pollOnce(true);
    container.querySelector('#ap-allow')?.addEventListener('click', () => decideApproval('allow'));
    container.querySelector('#ap-all')?.addEventListener('click', () => decideApproval('allow_all'));
    container.querySelector('#ap-deny')?.addEventListener('click', () => decideApproval('deny'));
  }

  (async () => {
    await loadPrefs();
    applyHostPos();
    render();
    loadProjects();
  })();
})();