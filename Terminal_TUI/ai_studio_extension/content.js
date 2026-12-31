(() => {
  'use strict';

  if (document.getElementById('tui-ais-bridge-host')) return;

  const BASE_URL = 'http://127.0.0.1:5577';
  const CM_TAG = '@' + '@';
  const CM_FILE = CM_TAG + 'FILE:';
  const CM_MODE = CM_TAG + 'MODE:';
  const CM_FROM = CM_TAG + 'FROM:';
  const CM_TO = CM_TAG + 'TO:';
  const CM_AFTER = CM_TAG + 'AFTER:';
  const CM_INSERT = CM_TAG + 'INSERT:';
  const CM_END = CM_TAG + 'END';
  const CM_RUN = CM_TAG + 'RUN:';
  const CM_RUN_END = CM_TAG + 'RUN_END';

  const DEFAULT_EXCLUDES = [
    '.git/', 'node_modules/', '__pycache__/', '.venv/', 'venv/', 'dist/', 'build/',
    '.next/', '.cache/', 'Project_data/', 'chat_uploads/',
    '*.pyc', '*.pyo', '*.log', '*.bak', '*.tmp', '*.lock', 'package-lock.json',
    '*.min.js', '*.min.css', '*.map', '*.png', '*.jpg', '*.jpeg', '*.gif', '*.ico',
    '*.webp', '*.woff', '*.woff2', '*.ttf', '*.zip', '*.pdf', '*.db', '*.sqlite',
    '*.sqlite3', '*.exe', '*.dll',
  ];

  const MUTATING_TOOLS = new Set([
    'write_file', 'replace_file', 'delete_file', 'fuzzy_apply_patch',
    'smart_replace_block', 'replace_lines', 'replace_block', 'apply_patch',
    'insert_after', 'delete_block', 'run_shell_command', 'run_powershell',
    'delete_memory',
  ]);

  const FALLBACK_SYSTEM_FONTS = [
    'Segoe UI', 'Arial', 'Calibri', 'Tahoma', 'Verdana', 'Roboto', 'Outfit', 'Inter',
    'Consolas', 'Cascadia Mono', 'Cascadia Code', 'Fira Code',
    'JetBrains Mono', 'Source Code Pro', 'Hack', 'Courier New', 'monospace',
  ];

  const st = {
    enabled: true,
    expanded: false,
    tab: 'merger', // 'merger' | 'bridge' | 'usage' | 'settings'
    theme: 'light', // 'light' | 'dark'
    uiFont: '',
    monoFont: '',
    fontSize: 12,
    fileFont: 'sans', // 'sans' | 'mono'
    fileWeight: '400', // '400' | '500'
    fontSmooth: 'auto', // 'auto' (ClearType) | 'antialiased'
    panelWidth: 420,
    filesHeight: 196,
    systemFonts: [...FALLBACK_SYSTEM_FONTS],
    systemFontsLoaded: false,
    fontPickerOpen: '', // '' | 'ui' | 'mono'
    fontSearch: '',
    fontKbIdx: -1,
    connected: false,
    projects: [],
    project: '',
    projPickerOpen: false,
    projSearch: '',
    projKbIdx: -1,
    syncActiveProject: false,
    syncTimer: null,
    syncInFlight: false,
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

  const cm = {
    subTab: 'prep', // 'prep' | 'merge' | 'run'
    files: [],
    fileSizes: {},
    selected: new Set(),
    search: '',
    extExpanded: false,
    excludesOpen: false,
    excludePatterns: [...DEFAULT_EXCLUDES],
    excludedCount: 0,
    skipGiantFiles: true,
    maxFileTokensK: 100,
    loadingFiles: false,
    task: '',
    models: [],
    bookmarkedModels: [],
    selectedProvider: '',
    selectedModel: '',
    provPickerOpen: false,
    modelPickerOpen: false,
    modelSearch: '',
    modelKbIdx: -1,
    includeMd: false,
    suggesting: false,
    building: false,
    lastPromptChars: 0,
    responseText: '',
    previewBlocks: null,
    applyResults: null,
    applying: false,
    runCommand: '',
    runShell: 'powershell',
    runRunning: false,
    runResult: null,
  };

  const usageState = {
    date: '',
    resetAt: 0,
    accounts: {},
    caps: {},
    learnedCaps: {},
    detectedAccount: 'default',
    detectedModelId: '',
    detectedModelLabel: '',
    viewAccount: '',
    syncing: false,
  };

  const aisTracker = {
    wasGenerating: false,
    lastTurnCount: 0,
    lastUrl: location.href,
    urlChangedAt: Date.now(),
    lastFinishedAt: 0,
    lastCountedAt: 0,
    pendingTurn: null,
    lastErrorSig: '',
    lastErrorAt: 0,
    lastNetModelId: '',
    lastNetModelAt: 0,
    lastNetCountedAt: 0,
    lastNetReqId: '',
    extInvalidated: false,
    observer: null,
    checkTimer: null,
    pollTimer: null,
    countdownTimer: null,
    netListener: null,
  };

  function isExtInvalidatedError(err) {
    return /extension context invalidated/i.test(String(err?.message || err || ''));
  }

  function isExtensionContextAlive() {
    if (aisTracker.extInvalidated) return false;
    try {
      if (!chrome?.runtime?.id) {
        handleExtensionInvalidated();
        return false;
      }
      return true;
    } catch (_) {
      handleExtensionInvalidated();
      return false;
    }
  }

  function stopAiStudioTracker() {
    if (aisTracker.observer) {
      try { aisTracker.observer.disconnect(); } catch (_) {}
      aisTracker.observer = null;
    }
    if (aisTracker.checkTimer) { clearTimeout(aisTracker.checkTimer); aisTracker.checkTimer = null; }
    if (aisTracker.pollTimer) { clearInterval(aisTracker.pollTimer); aisTracker.pollTimer = null; }
    if (aisTracker.countdownTimer) { clearInterval(aisTracker.countdownTimer); aisTracker.countdownTimer = null; }
    if (aisTracker.netListener) {
      try { window.removeEventListener('message', aisTracker.netListener); } catch (_) {}
      aisTracker.netListener = null;
    }
  }

  function handleExtensionInvalidated() {
    if (aisTracker.extInvalidated) return;
    aisTracker.extInvalidated = true;
    stopAiStudioTracker();
    try { clearTimeout(st.pollTimer); } catch (_) {}
    try { setStatus('Extension was reloaded — press F5 to refresh AI Studio', 'err'); } catch (_) {}
  }

  function fmtUsageTok(tok) {
    const n = Number(tok) || 0;
    if (n >= 1000000) return `${(n / 1000000).toFixed(n >= 10000000 ? 1 : 2)}M`;
    return fmtTokens(n);
  }

  function formatModelIdLabel(modelId) {
    const clean = String(modelId || '').replace(/^models\//i, '').trim();
    if (!clean) return 'No model';
    return clean
      .split(/[-_]+/)
      .filter(Boolean)
      .map((part) => (/^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()))
      .join(' ');
  }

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
      if (!isExtensionContextAlive()) {
        reject(new Error('Extension was reloaded — press F5 to refresh AI Studio'));
        return;
      }
      try {
        chrome.runtime.sendMessage({ type: 'tui_api', baseUrl: BASE_URL, path, method, body }, (resp) => {
          if (chrome.runtime.lastError) {
            const msg = chrome.runtime.lastError.message || '';
            if (isExtInvalidatedError(msg)) {
              handleExtensionInvalidated();
              reject(new Error('Extension was reloaded — press F5 to refresh AI Studio'));
              return;
            }
            reject(new Error(msg));
            return;
          }
          if (!resp || !resp.ok) {
            reject(new Error(resp?.error || 'Could not reach Terminal TUI'));
            return;
          }
          resolve(resp.data);
        });
      } catch (err) {
        if (isExtInvalidatedError(err)) {
          handleExtensionInvalidated();
          reject(new Error('Extension was reloaded — press F5 to refresh AI Studio'));
          return;
        }
        reject(err);
      }
    });
  }

  function cmSelKey(proj) {
    return `tui_ais_cm_sel::${proj || ''}`;
  }

  function loadPrefs() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(
          [
            'tui_ais_enabled', 'tui_ais_project', 'tui_ais_sync_proj',
            'tui_ais_mode', 'tui_ais_pos', 'tui_ais_tab', 'tui_ais_theme',
            'tui_ais_cm_provider', 'tui_ais_cm_model', 'tui_ais_cm_excludes',
            'tui_ais_skip_giant', 'tui_ais_max_tok_k',
            'tui_ais_ui_font', 'tui_ais_mono_font', 'tui_ais_font_size',
            'tui_ais_file_font', 'tui_ais_file_weight', 'tui_ais_font_smooth',
            'tui_ais_panel_width', 'tui_ais_files_height', 'tui_ais_web_usage',
          ],
          (res) => {
            st.enabled = res?.tui_ais_enabled !== false;
            st.syncActiveProject = Boolean(res?.tui_ais_sync_proj);
            if (res?.tui_ais_theme === 'dark' || res?.tui_ais_theme === 'light') st.theme = res.tui_ais_theme;
            if (typeof res?.tui_ais_ui_font === 'string') st.uiFont = res.tui_ais_ui_font;
            if (typeof res?.tui_ais_mono_font === 'string') st.monoFont = res.tui_ais_mono_font;
            if (Number(res?.tui_ais_font_size) >= 10 && Number(res?.tui_ais_font_size) <= 16) st.fontSize = Number(res.tui_ais_font_size);
            if (res?.tui_ais_file_font === 'sans' || res?.tui_ais_file_font === 'mono') st.fileFont = res.tui_ais_file_font;
            if (res?.tui_ais_file_weight === '400' || res?.tui_ais_file_weight === '500') st.fileWeight = res.tui_ais_file_weight;
            if (res?.tui_ais_font_smooth === 'auto' || res?.tui_ais_font_smooth === 'antialiased') st.fontSmooth = res.tui_ais_font_smooth;
            if (Number(res?.tui_ais_panel_width) >= 340 && Number(res?.tui_ais_panel_width) <= 620) st.panelWidth = Number(res.tui_ais_panel_width);
            if (Number(res?.tui_ais_files_height) >= 120 && Number(res?.tui_ais_files_height) <= 420) st.filesHeight = Number(res.tui_ais_files_height);
            if (res?.tui_ais_project) st.project = String(res.tui_ais_project);
            if (res?.tui_ais_mode && ['ask', 'full', 'read'].includes(res.tui_ais_mode)) st.accessMode = res.tui_ais_mode;
            if (res?.tui_ais_tab && ['merger', 'bridge', 'usage', 'settings'].includes(res.tui_ais_tab)) st.tab = res.tui_ais_tab;
            if (res?.tui_ais_web_usage && typeof res.tui_ais_web_usage === 'object') {
              applyUsagePayload(res.tui_ais_web_usage, { skipSaveLocal: true });
            }
            rollUsageDateIfNeeded();
            if (res?.tui_ais_cm_provider) cm.selectedProvider = String(res.tui_ais_cm_provider);
            if (res?.tui_ais_cm_model) cm.selectedModel = String(res.tui_ais_cm_model);
            if (Array.isArray(res?.tui_ais_cm_excludes)) cm.excludePatterns = res.tui_ais_cm_excludes.map(String);
            if (typeof res?.tui_ais_skip_giant === 'boolean') cm.skipGiantFiles = res.tui_ais_skip_giant;
            if (Number(res?.tui_ais_max_tok_k) >= 1) cm.maxFileTokensK = Math.max(1, Math.min(5000, Number(res.tui_ais_max_tok_k)));
            if (res?.tui_ais_pos && typeof res.tui_ais_pos.left === 'number' && typeof res.tui_ais_pos.top === 'number') {
              st.pos = res.tui_ais_pos;
            }
            resolve();
          }
        );
      } catch (_) {
        resolve();
      }
    });
  }

  function savePrefs() {
    try {
      chrome.storage.local.set({
        tui_ais_enabled: st.enabled,
        tui_ais_theme: st.theme,
        tui_ais_ui_font: st.uiFont,
        tui_ais_mono_font: st.monoFont,
        tui_ais_font_size: st.fontSize,
        tui_ais_file_font: st.fileFont,
        tui_ais_file_weight: st.fileWeight,
        tui_ais_font_smooth: st.fontSmooth,
        tui_ais_panel_width: st.panelWidth,
        tui_ais_files_height: st.filesHeight,
        tui_ais_project: st.project,
        tui_ais_sync_proj: st.syncActiveProject,
        tui_ais_mode: st.accessMode,
        tui_ais_tab: st.tab,
        tui_ais_cm_provider: cm.selectedProvider,
        tui_ais_cm_model: cm.selectedModel,
        tui_ais_cm_excludes: cm.excludePatterns,
        tui_ais_skip_giant: cm.skipGiantFiles,
        tui_ais_max_tok_k: cm.maxFileTokensK,
        ...(st.pos ? { tui_ais_pos: st.pos } : {}),
      });
    } catch (_) {}
  }

  function setEnabled(next) {
    st.enabled = Boolean(next);
    if (!st.enabled) {
      st.autoWatch = false;
      clearTimeout(st.pollTimer);
      st.pollTimer = null;
      clearTimeout(st.syncTimer);
      st.syncTimer = null;
      st.projPickerOpen = false;
      host.style.display = 'none';
    } else {
      host.style.display = '';
      if (!st.projects.length) loadProjects();
      if (st.syncActiveProject) scheduleSyncPoll(400);
      render();
    }
  }

  function loadCmSelection(proj) {
    return new Promise((resolve) => {
      if (!proj) { resolve(null); return; }
      const key = cmSelKey(proj);
      try {
        chrome.storage.local.get([key], (res) => {
          resolve(Array.isArray(res?.[key]) ? res[key].map(String) : null);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function saveCmSelection() {
    if (!st.project) return;
    try {
      chrome.storage.local.set({ [cmSelKey(st.project)]: [...cm.selected] });
    } catch (_) {}
  }

  let statusTimer = null;
  function setStatus(msg, kind = '') {
    st.statusMsg = msg;
    st.statusKind = kind;
    clearTimeout(statusTimer);
    const statusEl = container.querySelector('#ais-status-bar');
    const footEl = container.querySelector('#ais-foot');
    if (statusEl) {
      statusEl.textContent = msg;
      statusEl.className = `status ${kind}`;
      statusEl.hidden = !msg;
      if (footEl) footEl.hidden = !msg;
      if (msg) positionPanelFoot();
    } else {
      const miniEl = container.querySelector('#mini-status-bar');
      if (miniEl) {
        miniEl.textContent = msg;
        miniEl.className = `mini-status ${kind}`;
        miniEl.hidden = !msg;
      } else {
        render();
      }
    }
    if (msg) {
      statusTimer = setTimeout(() => {
        if (st.statusMsg === msg) {
          st.statusMsg = '';
          st.statusKind = '';
          const s = container.querySelector('#ais-status-bar') || container.querySelector('#mini-status-bar');
          if (s) { s.textContent = ''; s.hidden = true; }
          const f = container.querySelector('#ais-foot');
          if (f) f.hidden = true;
        }
      }, 4500);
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

  function getLatestModelTurn({ preserveCodeRaw = false } = {}) {
    const outerTurns = [...document.querySelectorAll('ms-chat-turn')];
    const allTurns = outerTurns.length
      ? outerTurns
      : [...document.querySelectorAll('.chat-turn-container')];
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

    if (preserveCodeRaw) {
      const codeBlocks = [...clone.querySelectorAll('ms-code-block')];
      codeBlocks.forEach((blk) => {
        const codeEl = blk.querySelector('pre code, code');
        if (!codeEl) return;
        const raw = codeEl.textContent || '';
        blk.replaceWith(document.createTextNode(`\n${raw}\n`));
      });
      const pres = [...clone.querySelectorAll('pre')];
      pres.forEach((pre) => {
        const codeEl = pre.querySelector('code');
        const raw = (codeEl ? codeEl.textContent : pre.textContent) || '';
        pre.replaceWith(document.createTextNode(`\n${raw}\n`));
      });
      return {
        index: modelTurns.length,
        text: (clone.textContent || '').trim(),
      };
    }

    return {
      index: modelTurns.length,
      text: (clone.innerText || clone.textContent || '').trim(),
    };
  }

  function getUsageModelTurn() {
    const outerTurns = [...document.querySelectorAll('ms-chat-turn')];
    const allTurns = outerTurns.length
      ? outerTurns
      : [...document.querySelectorAll('.chat-turn-container')];
    const cleanCloneText = (t) => {
      const clone = t.cloneNode(true);
      clone.querySelectorAll(
        'ms-thought-chunk, .thought-chunk, .thinking-container, [class*="thought-accordion"], [aria-label*="Thought" i], ' +
        'button, mat-icon, .material-symbols-outlined, .material-icons, .turn-footer, [class*="turn-footer"], .author-label'
      ).forEach((n) => n.remove());
      return (clone.textContent || '')
        .replace(/\bTokens:\s*[\d.kM]+\s*IN\s*\|\s*[\d.kM]+\s*OUT(?:\s*\|\s*[\d.kM]+\s*THINK)?/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
    };
    const isThoughtOnlyText = (txt) => (
      !txt
      || /^\s*[\d.]+s\s*$/.test(txt)
      || (/^Model\b[\s\S]{0,40}\bThought\b/i.test(txt) && !tHasSubstantialContent(txt))
    );
    const tHasSubstantialContent = (txt) => txt.length > 320;

    const modelTurns = [];
    for (const t of allTurns) {
      const role = (t.getAttribute('data-turn-role') || '').toLowerCase();
      if (role === 'user') continue;
      const isModel = role === 'model'
        || Boolean(t.querySelector('[data-turn-role="Model"], .model-prompt-container, .turn-content.model'));
      const isUser = !isModel && Boolean(t.querySelector('[data-turn-role="User"], .user-prompt-container'));
      if (isUser) continue;
      if (!isModel && !t.querySelector('ms-cmark-node, .model-response-text')) continue;
      const txt = cleanCloneText(t);
      if (isThoughtOnlyText(txt)) continue;
      modelTurns.push(txt);
    }
    if (!modelTurns.length) return { index: 0, text: '' };
    return { index: modelTurns.length, text: modelTurns[modelTurns.length - 1] };
  }

  function getLatestModelTurnEl() {
    const outerTurns = [...document.querySelectorAll('ms-chat-turn')];
    const allTurns = outerTurns.length
      ? outerTurns
      : [...document.querySelectorAll('.chat-turn-container')];
    for (let i = allTurns.length - 1; i >= 0; i--) {
      const t = allTurns[i];
      const role = (t.getAttribute('data-turn-role') || '').toLowerCase();
      if (role === 'user') continue;
      const isModel = role === 'model'
        || Boolean(t.querySelector('[data-turn-role="Model"], .model-prompt-container, .turn-content.model'));
      if (!isModel && t.querySelector('[data-turn-role="User"], .user-prompt-container')) continue;
      if (isModel || t.querySelector('ms-cmark-node, .model-response-text, .turn-token-label')) {
        return t;
      }
    }
    return null;
  }

  function parseHumanTokenCount(numStr, suffix) {
    const n = Number(String(numStr || '').replace(/,/g, ''));
    if (!Number.isFinite(n) || n < 0) return 0;
    const s = String(suffix || '').toLowerCase();
    if (s === 'm') return Math.round(n * 1000000);
    if (s === 'k') return Math.round(n * 1000);
    return Math.round(n);
  }

  function detectLatestTurnFooterTokens(prevFooterEl = null) {
    const turnEl = getLatestModelTurnEl();
    if (!turnEl) return null;
    const labelEl = turnEl.querySelector('.turn-token-label');
    if (!labelEl || (prevFooterEl && labelEl === prevFooterEl)) return null;
    const txt = (labelEl.textContent || '').trim();
    if (!txt) return null;
    const mIn = txt.match(/([\d.,]+)\s*([kKmM]?)\s*IN\b/i);
    const mOut = txt.match(/([\d.,]+)\s*([kKmM]?)\s*OUT\b/i);
    const mThink = txt.match(/([\d.,]+)\s*([kKmM]?)\s*THINK\b/i);
    if (!mIn && !mOut) return null;
    return {
      inTokens: mIn ? parseHumanTokenCount(mIn[1], mIn[2]) : 0,
      outTokens: mOut ? parseHumanTokenCount(mOut[1], mOut[2]) : 0,
      thinkTokens: mThink ? parseHumanTokenCount(mThink[1], mThink[2]) : 0,
    };
  }

  // ---- AI Studio Per-Account / Per-Model Daily Usage Tracker ----
  function getPtDateString() {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Los_Angeles',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
    } catch (_) {
      return new Date().toISOString().slice(0, 10);
    }
  }

  function getPtResetSecondsRemaining() {
    if (usageState.resetAt > 0) {
      const diff = Math.round(usageState.resetAt - Date.now() / 1000);
      if (diff > 0 && diff <= 90000) return diff;
    }
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles',
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).formatToParts(new Date());
      const getPart = (t) => Number(parts.find((p) => p.type === t)?.value || 0);
      const h = getPart('hour') % 24;
      const m = getPart('minute');
      const s = getPart('second');
      return Math.max(0, 24 * 3600 - (h * 3600 + m * 60 + s));
    } catch (_) {
      return 0;
    }
  }

  function formatResetCountdown(sec) {
    const s = Math.max(0, Math.round(sec || 0));
    if (s < 60) return '<1m';
    const mins = Math.floor(s / 60);
    const hrs = Math.floor(mins / 60);
    const remM = mins % 60;
    return hrs > 0 ? `${hrs}h ${remM}m` : `${remM}m`;
  }

  function saveUsageLocal() {
    if (!isExtensionContextAlive()) return;
    try {
      chrome.storage.local.set({
        tui_ais_web_usage: {
          date: usageState.date || getPtDateString(),
          resetAt: usageState.resetAt || 0,
          accounts: usageState.accounts,
          caps: usageState.caps,
          learnedCaps: usageState.learnedCaps,
          lastModelId: usageState.detectedModelId,
          lastModelLabel: usageState.detectedModelLabel,
        },
      });
    } catch (err) {
      if (isExtInvalidatedError(err)) handleExtensionInvalidated();
    }
  }

  function rollUsageDateIfNeeded() {
    const ptToday = getPtDateString();
    let changed = false;
    if (usageState.date !== ptToday) {
      usageState.date = ptToday;
      changed = true;
    }
    for (const accKey of Object.keys(usageState.accounts)) {
      const acc = usageState.accounts[accKey];
      if (!acc || typeof acc !== 'object') {
        delete usageState.accounts[accKey];
        changed = true;
        continue;
      }
      if (!acc.models || typeof acc.models !== 'object') acc.models = {};
      if (acc.date !== ptToday) {
        acc.date = ptToday;
        for (const mEntry of Object.values(acc.models)) {
          if (mEntry && typeof mEntry === 'object') {
            mEntry.today_reqs = 0;
            mEntry.today_in_tokens = 0;
            mEntry.today_out_tokens = 0;
            mEntry.exhausted = false;
          }
        }
        changed = true;
      }
    }
    if (changed) saveUsageLocal();
    return changed;
  }

  function applyUsagePayload(data, { skipSaveLocal = false } = {}) {
    if (!data || typeof data !== 'object') return;
    if (data.date) usageState.date = String(data.date);
    if (Number(data.reset_at || data.resetAt) > 0) usageState.resetAt = Number(data.reset_at || data.resetAt);
    if (data.accounts && typeof data.accounts === 'object') usageState.accounts = data.accounts;
    if (data.caps && typeof data.caps === 'object') usageState.caps = data.caps;
    const learned = data.learned_caps || data.learnedCaps;
    if (learned && typeof learned === 'object') usageState.learnedCaps = learned;
    if (!usageState.detectedModelId && data.lastModelId && String(data.lastModelId).toLowerCase() !== 'unknown') {
      usageState.detectedModelId = String(data.lastModelId);
      usageState.detectedModelLabel = String(data.lastModelLabel || data.lastModelId);
    }
    rollUsageDateIfNeeded();
    if (!usageState.detectedModelId) {
      const accKey = String(usageState.detectedAccount || 'default').toLowerCase() || 'default';
      const modelsMap = usageState.accounts?.[accKey]?.models;
      if (modelsMap && typeof modelsMap === 'object') {
        const best = Object.entries(modelsMap)
          .filter(([mid]) => mid && mid !== 'unknown')
          .sort((a, b) => Number(b[1]?.last_used_at || 0) - Number(a[1]?.last_used_at || 0))[0];
        if (best) {
          usageState.detectedModelId = best[0];
          usageState.detectedModelLabel = String(best[1]?.label || best[0]);
        }
      }
    }
    if (!skipSaveLocal) saveUsageLocal();
  }

  async function loadAiStudioUsage() {
    try {
      const data = await tuiApi('/api/browser/aistudio/usage');
      if (data && data.ok) {
        applyUsagePayload(data);
        refreshUsageUi();
      }
    } catch (_) {}
  }

  function normalizeAiStudioModel(rawText) {
    const raw = String(rawText || '').trim();
    if (!raw) return null;
    const noiseExact = new Set([
      'model', 'new', 'preview', 'experimental', 'exp', 'free', 'pro', 'beta',
      'arrow_drop_down', 'expand_more', 'chevron_right', 'tune', 'keyboard_arrow_down',
    ]);
    const lines = raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => {
        if (!s) return false;
        const low = s.toLowerCase();
        if (noiseExact.has(low)) return false;
        if (/^\d+(?:\.\d+)?\s*[mk]\s*tokens?$/i.test(low)) return false;
        return true;
      });
    let label = lines.find((l) => /(gemini|hydrogen|helium|gemma|learnlm|imagen|veo|flash|pro|nano)/i.test(l)) || lines[0] || '';
    label = label
      .replace(/\b(?:arrow_drop_down|expand_more|keyboard_arrow_down|chevron_right)\b/gi, '')
      .replace(/\s+(?:new|preview|exp)\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!label || label.length > 80) return null;
    if (!/(gemini|hydrogen|helium|gemma|learnlm|imagen|veo|flash|pro|nano)/i.test(label)) {
      if (/3\.5|1\.5|2\.0|ultra/i.test(label) && !/^gemini/i.test(label)) {
        label = `Gemini ${label}`;
      }
    }
    const id = label
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    if (!id) return null;
    return { id, label };
  }

  function detectAiStudioModel() {
    // 1. Ground-truth model ID captured from AI Studio's outgoing fetch/XHR hook (prefer latest dataset over stale lastNetModelId)
    const netMid = (document.documentElement?.dataset?.tuiAisModel || aisTracker.lastNetModelId || '').trim().toLowerCase();
    if (netMid && netMid !== 'unknown') {
      return { id: netMid, label: formatModelIdLabel(netMid), source: 'net' };
    }

    // 2. URL parameter if present
    try {
      const u = new URL(location.href);
      const mParam = u.searchParams.get('model') || u.searchParams.get('modelId');
      if (mParam) {
        const cand = normalizeAiStudioModel(mParam.replace(/[-_]/g, ' '));
        if (cand) return cand;
      }
    } catch (_) {}

    // 3. Dedicated model-selector DOM nodes only (avoid generic header/account buttons like "Nahid Flash")
    const directSelectors = [
      'ms-model-selector-v3 button',
      'ms-model-selector button',
      '[data-test-id="model-selector"]',
      '[data-testid*="model-selector" i]',
      '.model-selector-card',
      'ms-run-settings ms-model-selector-v3',
    ];
    const modelNameRe = /(gemini|hydrogen|helium|gemma|learnlm|imagen|veo)/i;

    for (const sel of directSelectors) {
      const nodes = [...document.querySelectorAll(sel)].filter(isVisible);
      for (const el of nodes) {
        if (el === host || host.contains(el)) continue;
        const cand = normalizeAiStudioModel(el.innerText || el.textContent || el.getAttribute('aria-label') || '');
        if (cand && modelNameRe.test(cand.label)) return cand;
      }
    }
    for (const sel of directSelectors) {
      const nodes = [...document.querySelectorAll(sel)];
      for (const el of nodes) {
        if (el === host || host.contains(el)) continue;
        const cand = normalizeAiStudioModel(el.textContent || el.getAttribute('aria-label') || '');
        if (cand && modelNameRe.test(cand.label)) return cand;
      }
    }
    return null;
  }

  function applyDetectedModel(modelId, modelLabel, { fromNetGenerate = false } = {}) {
    const cleanId = String(modelId || '').trim().toLowerCase();
    if (!cleanId || cleanId === 'unknown') return;
    const now = Date.now();
    if (
      !fromNetGenerate
      && aisTracker.lastNetModelId
      && cleanId !== aisTracker.lastNetModelId
      && (now - (aisTracker.lastNetModelAt || 0)) < 6000
    ) {
      return;
    }
    const cleanLabel = String(modelLabel || formatModelIdLabel(cleanId)).trim();

    usageState.manualPinModelId = '';
    aisTracker.lastNetModelId = cleanId;
    if (fromNetGenerate) {
      aisTracker.lastNetModelAt = now;
    }

    // Re-attribute an in-flight turn if it started milliseconds before the real network model arrived
    const p = aisTracker.pendingTurn;
    if (fromNetGenerate && p && (Date.now() - p.startedAt) < 10000 && p.modelId !== cleanId) {
      const oldId = p.modelId;
      const oldLabel = p.modelLabel;
      const oldEntry = ensureLocalUsageEntry(p.account, oldId, oldLabel);
      const undoTok = Math.max(0, Math.round(p.inTokens || 0));
      oldEntry.today_reqs = Math.max(0, Number(oldEntry.today_reqs || 0) - 1);
      oldEntry.total_reqs = Math.max(0, Number(oldEntry.total_reqs || 0) - 1);
      oldEntry.today_in_tokens = Math.max(0, Number(oldEntry.today_in_tokens || 0) - undoTok);
      if (p.prevExhausted) oldEntry.exhausted = true;
      syncUsageBackend({
        action: 'record',
        account: p.account,
        model_id: oldId,
        model_label: oldLabel,
        delta_reqs: -1,
        in_tokens: -undoTok,
        out_tokens: 0,
      });

      const newEntry = ensureLocalUsageEntry(p.account, cleanId, cleanLabel);
      p.prevExhausted = Boolean(newEntry.exhausted);
      newEntry.today_reqs = Number(newEntry.today_reqs || 0) + 1;
      newEntry.total_reqs = Number(newEntry.total_reqs || 0) + 1;
      newEntry.today_in_tokens = Number(newEntry.today_in_tokens || 0) + undoTok;
      newEntry.exhausted = false;
      newEntry.last_used_at = Math.floor(Date.now() / 1000);
      syncUsageBackend({
        action: 'record',
        account: p.account,
        model_id: cleanId,
        model_label: cleanLabel,
        delta_reqs: 1,
        in_tokens: undoTok,
        out_tokens: 0,
      });

      p.modelId = cleanId;
      p.modelLabel = cleanLabel;
    }

    if (cleanId !== usageState.detectedModelId || cleanLabel !== usageState.detectedModelLabel) {
      usageState.detectedModelId = cleanId;
      usageState.detectedModelLabel = cleanLabel;
      ensureLocalUsageEntry(usageState.detectedAccount || 'default', cleanId, cleanLabel);
      saveUsageLocal();
      refreshUsageUi();
    }
  }

  function detectAiStudioAccount() {
    const emailRe = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
    const els = document.querySelectorAll(
      'a[aria-label*="Google Account" i], button[aria-label*="Google Account" i], [aria-label*="@"], [title*="@"], [data-email]'
    );
    for (const el of els) {
      if (el === host || host.contains(el)) continue;
      const cand = el.getAttribute('data-email') || el.getAttribute('aria-label') || el.getAttribute('title') || '';
      const m = cand.match(emailRe);
      if (m) return m[0].toLowerCase();
    }
    return 'default';
  }

  function detectAiStudioContextTokens() {
    const parseMaxFrom = (nodes, requireVisible = false) => {
      let best = 0;
      for (const el of nodes) {
        if (el === host || host.contains(el)) continue;
        if (requireVisible && !isVisible(el)) continue;
        const txt = (el.innerText || el.textContent || el.getAttribute('aria-label') || '').trim();
        const m = txt.match(/([\d,]+)\s*(?:\/\s*[\d,]+\s*)?tokens?/i);
        if (m) {
          const val = Number(m[1].replace(/,/g, ''));
          if (Number.isFinite(val) && val > best) best = val;
        }
      }
      return best;
    };
    const primary = parseMaxFrom(document.querySelectorAll('ms-token-count, [class*="token-count" i]'), false);
    if (primary > 0) return primary;
    return parseMaxFrom(document.querySelectorAll('[aria-label*="token" i]'), true);
  }

  function getEstimatedCapInfo(modelId) {
    const mid = String(modelId || '').toLowerCase();
    if (mid && Number(usageState.caps[mid]) > 0) {
      return { cap: Number(usageState.caps[mid]), source: 'custom' };
    }
    if (mid && Number(usageState.learnedCaps[mid]) > 0) {
      return { cap: Number(usageState.learnedCaps[mid]), source: 'learned' };
    }
    if (/hydrogen|helium/.test(mid)) return { cap: 20, source: 'default' };
    if (/ultra|opus/.test(mid)) return { cap: 15, source: 'default' };
    if (/pro/.test(mid)) return { cap: 25, source: 'default' };
    if (/flash|lite/.test(mid)) return { cap: 50, source: 'default' };
    return { cap: 20, source: 'default' };
  }

  function getModelUsageEntry(account, modelId) {
    rollUsageDateIfNeeded();
    const accKey = String(account || 'default').toLowerCase() || 'default';
    const mid = String(modelId || '').toLowerCase();
    const acc = usageState.accounts[accKey];
    const entry = (acc && acc.models && mid) ? acc.models[mid] : null;
    const capInfo = getEstimatedCapInfo(mid);
    const used = Number(entry?.today_reqs || 0);
    const exhausted = Boolean(entry?.exhausted);
    const left = exhausted ? 0 : Math.max(0, capInfo.cap - used);
    const isDetected = Boolean(mid && mid === String(usageState.detectedModelId || '').toLowerCase());
    const fallbackLabel = mid ? formatModelIdLabel(mid) : 'No model';
    return {
      account: accKey,
      modelId: mid,
      label: String(entry?.label || (isDetected && usageState.detectedModelLabel ? usageState.detectedModelLabel : fallbackLabel)),
      used,
      inTokens: Number(entry?.today_in_tokens || 0),
      outTokens: Number(entry?.today_out_tokens || 0),
      totalReqs: Number(entry?.total_reqs || 0),
      exhausted,
      cap: capInfo.cap,
      capSource: capInfo.source,
      left,
    };
  }

  function ensureLocalUsageEntry(account, modelId, modelLabel) {
    rollUsageDateIfNeeded();
    const ptToday = usageState.date || getPtDateString();
    const accKey = String(account || 'default').toLowerCase() || 'default';
    const mid = String(modelId || 'unknown').toLowerCase();
    if (!usageState.accounts[accKey]) {
      usageState.accounts[accKey] = { date: ptToday, models: {} };
    }
    usageState.accounts[accKey].date = ptToday;
    const models = usageState.accounts[accKey].models || (usageState.accounts[accKey].models = {});
    if (!models[mid]) {
      models[mid] = {
        label: modelLabel || mid,
        today_reqs: 0,
        today_in_tokens: 0,
        today_out_tokens: 0,
        total_reqs: 0,
        exhausted: false,
        last_used_at: 0,
      };
    } else if (modelLabel) {
      models[mid].label = modelLabel;
    }
    return models[mid];
  }

  function syncUsageBackend(payload) {
    tuiApi('/api/browser/aistudio/usage', 'POST', payload)
      .then((res) => {
        if (res && res.ok) {
          applyUsagePayload(res);
          refreshUsageUi();
        }
      })
      .catch((err) => {
        try { console.warn('[TUI Usage sync]', err?.message || err); } catch (_) {}
      });
  }

  function recordUsageDelta({ account, modelId, modelLabel, deltaReqs = 1, inTokens = 0, outTokens = 0 }) {
    if (!modelId) return;
    const dIn = Math.round(inTokens || 0);
    const dOut = Math.round(outTokens || 0);
    const entry = ensureLocalUsageEntry(account, modelId, modelLabel);
    entry.today_reqs = Math.max(0, Number(entry.today_reqs || 0) + deltaReqs);
    if (deltaReqs > 0) {
      entry.total_reqs = Math.max(0, Number(entry.total_reqs || 0) + deltaReqs);
      entry.exhausted = false;
    }
    entry.today_in_tokens = Math.max(0, Number(entry.today_in_tokens || 0) + dIn);
    entry.today_out_tokens = Math.max(0, Number(entry.today_out_tokens || 0) + dOut);
    entry.last_used_at = Math.floor(Date.now() / 1000);
    saveUsageLocal();
    refreshUsageUi();
    syncUsageBackend({
      action: 'record',
      account,
      model_id: modelId,
      model_label: modelLabel,
      delta_reqs: deltaReqs,
      in_tokens: dIn,
      out_tokens: dOut,
    });
  }

  function flushPendingTurnTokens(p, { live = false } = {}) {
    if (!p || p.finalized) return;
    const curTurn = getUsageModelTurn();
    const curLen = (curTurn.text || '').length;
    if (!p.inTokens) {
      const lateIn = detectAiStudioContextTokens();
      if (lateIn > 0) {
        p.inTokens = lateIn;
        recordUsageDelta({
          account: p.account,
          modelId: p.modelId,
          modelLabel: p.modelLabel,
          deltaReqs: 0,
          inTokens: lateIn,
        });
      }
    }
    if (!live) {
      const footer = detectLatestTurnFooterTokens(p.prevTurnFooterEl);
      if (footer) {
        if (!p.inTokens && footer.inTokens > 0) {
          p.inTokens = footer.inTokens;
          recordUsageDelta({
            account: p.account,
            modelId: p.modelId,
            modelLabel: p.modelLabel,
            deltaReqs: 0,
            inTokens: footer.inTokens,
          });
        }
        if (footer.outTokens > 0) {
          const deltaOut = footer.outTokens - (p.outTokensRecorded || 0);
          if (deltaOut !== 0) {
            p.outTokensRecorded = footer.outTokens;
            p.lastOutSyncAt = Date.now();
            recordUsageDelta({
              account: p.account,
              modelId: p.modelId,
              modelLabel: p.modelLabel,
              deltaReqs: 0,
              outTokens: deltaOut,
            });
          }
          return;
        }
      }
    }
    if (curLen > 0) {
      const addedChars = curTurn.index > p.prevTurnCount
        ? curLen
        : Math.max(0, curLen - (p.prevTurnTextLen || 0));
      const totalOutTok = Math.round(addedChars / 4);
      const deltaOut = Math.max(0, totalOutTok - (p.outTokensRecorded || 0));
      if (deltaOut > 0) {
        const now = Date.now();
        p.lastGrowthAt = now;
        if (live && deltaOut < 50 && (now - (p.lastOutSyncAt || 0)) < 2000) {
          return;
        }
        p.outTokensRecorded = totalOutTok;
        p.lastOutSyncAt = now;
        recordUsageDelta({
          account: p.account,
          modelId: p.modelId,
          modelLabel: p.modelLabel,
          deltaReqs: 0,
          outTokens: deltaOut,
        });
      }
    }
  }

  function schedulePendingTurnFinalize(p, delayMs = 800, opts = {}) {
    if (!p || p.finalized || aisTracker.pendingTurn !== p) return;
    if (p.finalizeTimer) {
      clearTimeout(p.finalizeTimer);
      p.finalizeTimer = null;
    }
    if (opts.status === 429) p.saw429 = true;
    p.finalizeTimer = setTimeout(() => {
      p.finalizeTimer = null;
      if (!isExtensionContextAlive() || p.finalized || aisTracker.pendingTurn !== p) return;
      if (!opts.forceError && isGenerating()) {
        return;
      }
      const curTurn = getUsageModelTurn();
      const curLen = (curTurn.text || '').length;
      const err = detectVisibleQuotaError();
      const noReplyAdded = curTurn.index <= p.prevTurnCount && curLen <= (p.prevTurnTextLen || 0) + 40;

      // Wait until reply text finishes arriving and stays stable across consecutive checks
      // (p.lastObservedLen starts undefined on the first check, so always baseline & re-check).
      if (!opts.forceError && !(err && noReplyAdded) && !p.saw429) {
        const retries = Number(p.settleRetries || 0);
        if (p.lastObservedLen === undefined) {
          p.lastObservedLen = curLen;
          p.stableCount = 0;
          p.settleRetries = retries + 1;
          schedulePendingTurnFinalize(p, 900);
          return;
        }
        if (curLen !== p.lastObservedLen && retries < 60) {
          p.lastObservedLen = curLen;
          p.stableCount = 0;
          p.settleRetries = retries + 1;
          flushPendingTurnTokens(p, { live: true });
          schedulePendingTurnFinalize(p, 850);
          return;
        }
        if (noReplyAdded && (p.stableCount || 0) < 3 && retries < 60) {
          p.stableCount = (p.stableCount || 0) + 1;
          p.settleRetries = retries + 1;
          schedulePendingTurnFinalize(p, 900);
          return;
        }
        if ((p.stableCount || 0) < 1 && retries < 60) {
          p.stableCount = (p.stableCount || 0) + 1;
          p.settleRetries = retries + 1;
          schedulePendingTurnFinalize(p, 850);
          return;
        }
      }

      p.finalized = true;
      aisTracker.pendingTurn = null;
      aisTracker.lastFinishedAt = Date.now();

      if ((p.saw429 || err) && noReplyAdded) {
        if (err && err.kind === 'daily') {
          recordUsageLimitHit({
            account: p.account,
            modelId: p.modelId,
            modelLabel: p.modelLabel,
            undoLast: true,
            undoInTokens: p.inTokens,
          });
        } else {
          recordUsageDelta({
            account: p.account,
            modelId: p.modelId,
            modelLabel: p.modelLabel,
            deltaReqs: -1,
            inTokens: -p.inTokens,
            outTokens: -(p.outTokensRecorded || 0),
          });
          if (p.saw429 || (err && err.kind === 'temp')) {
            setStatus('Rate limit (TPM/RPM) — wait ~1 min', 'err');
          }
        }
        if (err) {
          aisTracker.lastErrorSig = simpleHash(err.text);
          aisTracker.lastErrorAt = Date.now();
        }
        return;
      }

      flushPendingTurnTokens(p);
    }, delayMs);
  }

  function recordUsageLimitHit({ account, modelId, modelLabel, undoLast = true, undoInTokens = 0 }) {
    if (!modelId) return;
    const entry = ensureLocalUsageEntry(account, modelId, modelLabel);
    if (undoLast && Number(entry.today_reqs || 0) > 0) {
      entry.today_reqs = Math.max(0, Number(entry.today_reqs || 0) - 1);
      entry.total_reqs = Math.max(0, Number(entry.total_reqs || 0) - 1);
      entry.today_in_tokens = Math.max(0, Number(entry.today_in_tokens || 0) - Math.max(0, Math.round(undoInTokens || 0)));
    }
    entry.exhausted = true;
    entry.last_used_at = Math.floor(Date.now() / 1000);
    if (entry.today_reqs > 0) {
      usageState.learnedCaps[modelId] = entry.today_reqs;
    }
    saveUsageLocal();
    refreshUsageUi();
    setStatus(`${modelLabel || modelId} daily limit reached (${entry.today_reqs} today)`, 'err');
    syncUsageBackend({
      action: 'limit_hit',
      account,
      model_id: modelId,
      model_label: modelLabel,
      undo_last: undoLast,
      undo_in_tokens: Math.max(0, Math.round(undoInTokens || 0)),
      learn_cap: true,
    });
  }

  function detectVisibleQuotaError() {
    // Only inspect real AI Studio alert/snackbar/error banners — never assistant reply text.
    const selectors = [
      'mat-snack-bar-container',
      'simple-snack-bar',
      '.cdk-overlay-container [role="alert"]',
      'ms-chat-turn .error-message',
      'ms-chat-turn .model-error',
      'ms-chat-turn [class*="error-banner" i]',
      '[data-test-id*="error" i]',
    ];
    const texts = [];
    for (const sel of selectors) {
      document.querySelectorAll(sel).forEach((el) => {
        if (!isVisible(el) || el === host || host.contains(el)) return;
        if (el.closest('ms-cmark-node, .model-response-text, pre, code')) return;
        const t = (el.innerText || el.textContent || '').trim();
        if (t && t.length < 500) texts.push(t);
      });
    }
    const combined = texts.join('\n');
    if (!combined) return null;

    const dailyRe = /you(?:'ve| have)?\s+(?:reached|hit|exceeded|used\s+up)\s+(?:your\s+)?(?:daily|free)\s+(?:limit|quota|generation)|out of free generations|daily quota exceeded|quota exceeded for (?:the day|today|free tier)|try again tomorrow/i;
    const tempRe = /too many requests|tokens per minute|requests per minute|rate limit exceeded|resource has been exhausted|high demand|temporarily unavailable|\bhttp\s*429\b|\bstatus\s*429\b/i;

    if (dailyRe.test(combined)) return { kind: 'daily', text: combined.slice(0, 240) };
    if (tempRe.test(combined)) return { kind: 'temp', text: combined.slice(0, 240) };
    return null;
  }

  function refreshUsageUi() {
    if (!st.enabled) return;
    const activeAcc = usageState.detectedAccount || 'default';
    const activeMid = usageState.detectedModelId || '';
    const info = getModelUsageEntry(activeAcc, activeMid);

    if (!st.expanded) {
      const miniPill = container.querySelector('#mini-usage-pill');
      if (miniPill) {
        const cls = info.exhausted || info.left <= 0
          ? 'err'
          : (info.used / Math.max(1, info.cap) >= 0.75 ? 'warn' : (info.used > 0 ? 'ok' : ''));
        miniPill.className = `pill-act usage ${cls}`;
        miniPill.textContent = !activeMid
          ? 'Usage'
          : (info.exhausted ? '0 left' : `${info.used}/${info.capSource === 'custom' ? '' : '~'}${info.cap}`);
        miniPill.title = buildUsageTooltip(info);
      }
    } else if (st.tab === 'usage') {
      const activeInp = shadow.activeElement;
      if (!activeInp || activeInp.id !== 'usage-cap-input') {
        render();
      }
    }
  }

  function buildUsageTooltip(info) {
    const resetTxt = formatResetCountdown(getPtResetSecondsRemaining());
    const prefix = info.capSource === 'custom' ? '' : '~';
    const lines = [
      `Model: ${info.label || 'Detecting…'}`,
      `Account: ${info.account}`,
      info.exhausted
        ? `Today: ${info.used} used · Daily limit reached`
        : `Today: ${info.used} / ${prefix}${info.cap} (~${info.left} left)`,
    ];
    if (info.inTokens > 0 || info.outTokens > 0) {
      lines.push(`Tokens today: ~${fmtTokens(info.inTokens)} in · ~${fmtTokens(info.outTokens)} out`);
    }
    lines.push(`Resets in ${resetTxt} (midnight PT)`);
    lines.push('Click for details & cap settings');
    return lines.join('\n');
  }

  function checkAiStudioPageActivity() {
    // Track usage even when the floating widget is hidden/turned off.
    let changedMeta = false;
    const acc = detectAiStudioAccount();
    if (acc && acc !== usageState.detectedAccount) {
      usageState.detectedAccount = acc;
      changedMeta = true;
    }
    const mdl = detectAiStudioModel();
    if (mdl && mdl.id !== usageState.detectedModelId && !usageState.manualPinModelId) {
      usageState.detectedModelId = mdl.id;
      usageState.detectedModelLabel = mdl.label;
      saveUsageLocal();
      changedMeta = true;
    }
    if (rollUsageDateIfNeeded()) changedMeta = true;

    const now = Date.now();
    const curUrl = location.href;
    const generating = isGenerating();
    const latestTurn = getUsageModelTurn();
    const turnCount = latestTurn.index || 0;

    // Reset baseline when switching chats/URLs so hydrating an existing thread isn't counted
    if (curUrl !== aisTracker.lastUrl) {
      aisTracker.lastUrl = curUrl;
      aisTracker.urlChangedAt = now;
      aisTracker.lastTurnCount = turnCount;
      aisTracker.wasGenerating = generating;
      aisTracker.pendingTurn = null;
      if (changedMeta) refreshUsageUi();
      return;
    }

    const inHydrationCooldown = (now - aisTracker.urlChangedAt) < 2500;
    const inPostGenCooldown = (now - aisTracker.lastFinishedAt) < 6000;

    if (!aisTracker.wasGenerating && generating) {
      // Ignore if the network hook already started/counted this turn, or brief Stop-button flicker
      if (
        aisTracker.pendingTurn
        || (now - aisTracker.lastNetCountedAt) < 4000
        || ((now - aisTracker.lastFinishedAt) < 2500 && (now - aisTracker.lastCountedAt) < 12000)
      ) {
        aisTracker.wasGenerating = true;
        aisTracker.lastTurnCount = turnCount;
        if (changedMeta) refreshUsageUi();
        return;
      }
      const modelId = usageState.detectedModelId || 'unknown';
      const modelLabel = usageState.detectedModelLabel || modelId;
      const inTokens = detectAiStudioContextTokens();
      const prevEntry = ensureLocalUsageEntry(usageState.detectedAccount || 'default', modelId, modelLabel);
      aisTracker.pendingTurn = {
        account: usageState.detectedAccount || 'default',
        modelId,
        modelLabel,
        inTokens,
        outTokensRecorded: 0,
        prevExhausted: Boolean(prevEntry.exhausted),
        prevTurnCount: aisTracker.lastTurnCount,
        prevTurnTextLen: (latestTurn.text || '').length,
        prevTurnFooterEl: getLatestModelTurnEl()?.querySelector('.turn-token-label') || null,
        startedAt: now,
      };
      aisTracker.lastCountedAt = now;
      recordUsageDelta({ account: aisTracker.pendingTurn.account, modelId, modelLabel, deltaReqs: 1, inTokens });
    } else if (aisTracker.wasGenerating && !generating) {
      aisTracker.lastFinishedAt = now;
      if (aisTracker.pendingTurn) {
        schedulePendingTurnFinalize(aisTracker.pendingTurn, 650);
      }
    } else if (
      !generating
      && !aisTracker.pendingTurn
      && !inHydrationCooldown
      && !inPostGenCooldown
      && (now - aisTracker.lastCountedAt) > 3000
      && turnCount === aisTracker.lastTurnCount + 1
    ) {
      // Fallback only for super-fast single-turn replies missed between polls
      const modelId = usageState.detectedModelId || 'unknown';
      const modelLabel = usageState.detectedModelLabel || modelId;
      const inTokens = detectAiStudioContextTokens();
      const outTokens = latestTurn.text ? Math.round(latestTurn.text.length / 4) : 0;
      aisTracker.lastCountedAt = now;
      recordUsageDelta({
        account: usageState.detectedAccount || 'default',
        modelId,
        modelLabel,
        deltaReqs: 1,
        inTokens,
        outTokens,
      });
    }

    if (!generating) {
      const err = detectVisibleQuotaError();
      if (err && err.kind === 'daily') {
        const sig = simpleHash(err.text);
        if (sig !== aisTracker.lastErrorSig || (Date.now() - aisTracker.lastErrorAt) > 15000) {
          aisTracker.lastErrorSig = sig;
          aisTracker.lastErrorAt = Date.now();
          const modelId = usageState.detectedModelId || 'unknown';
          recordUsageLimitHit({
            account: usageState.detectedAccount || 'default',
            modelId,
            modelLabel: usageState.detectedModelLabel || modelId,
            undoLast: false,
          });
        }
      }
    }

    if (aisTracker.pendingTurn && !aisTracker.pendingTurn.finalized) {
      const activePending = aisTracker.pendingTurn;
      flushPendingTurnTokens(activePending, { live: true });
      if (
        !generating
        && !activePending.finalizeTimer
        && activePending.lastGrowthAt
        && (now - activePending.lastGrowthAt) >= 2500
      ) {
        schedulePendingTurnFinalize(activePending, 350);
      }
    }

    aisTracker.wasGenerating = generating;
    aisTracker.lastTurnCount = turnCount;
    if (changedMeta) refreshUsageUi();
  }

  function startAiStudioTracker() {
    if (aisTracker.observer || !isExtensionContextAlive()) return;
    aisTracker.lastTurnCount = getLatestModelTurn().index || 0;
    aisTracker.wasGenerating = isGenerating();

    if (!aisTracker.netListener) {
      aisTracker.netListener = (e) => {
        if (e.source !== window || !e.data || e.data.source !== 'tui-ais-net') return;
        if (!isExtensionContextAlive()) return;
        if (e.data.type === 'net_model' && e.data.modelId) {
          applyDetectedModel(e.data.modelId, formatModelIdLabel(e.data.modelId), {
            fromNetGenerate: Boolean(e.data.isGenerate),
          });
        } else if (e.data.type === 'net_generate_start') {
          const acc = detectAiStudioAccount();
          if (acc && acc !== 'default') usageState.detectedAccount = acc;
          const mid = String(e.data.modelId || usageState.detectedModelId || 'unknown').trim().toLowerCase();
          const label = mid === 'unknown' ? 'unknown' : formatModelIdLabel(mid);
          if (mid !== 'unknown') {
            applyDetectedModel(mid, label, { fromNetGenerate: true });
          }
          const reqId = String(e.data.reqId || '');
          const now = Date.now();
          const sameReq = Boolean(reqId && reqId === aisTracker.lastNetReqId);
          // Count every distinct GenerateContent request (don't let a stale pendingTurn block future turns)
          if (!sameReq && (now - aisTracker.lastNetCountedAt) > 1500) {
            if (reqId) aisTracker.lastNetReqId = reqId;
            aisTracker.lastNetCountedAt = now;
            if ((now - aisTracker.lastCountedAt) > 2500 || !aisTracker.pendingTurn || (now - aisTracker.pendingTurn.startedAt) > 15000) {
              if (aisTracker.pendingTurn && !aisTracker.pendingTurn.finalized) {
                if (aisTracker.pendingTurn.finalizeTimer) clearTimeout(aisTracker.pendingTurn.finalizeTimer);
                flushPendingTurnTokens(aisTracker.pendingTurn);
                aisTracker.pendingTurn.finalized = true;
              }
              const latestTurn = getUsageModelTurn();
              const inTokens = detectAiStudioContextTokens();
              const account = usageState.detectedAccount || 'default';
              const prevEntry = ensureLocalUsageEntry(account, mid, label);
              aisTracker.pendingTurn = {
                account,
                modelId: mid,
                modelLabel: label,
                inTokens,
                outTokensRecorded: 0,
                prevExhausted: Boolean(prevEntry.exhausted),
                prevTurnCount: latestTurn.index || 0,
                prevTurnTextLen: (latestTurn.text || '').length,
                prevTurnFooterEl: getLatestModelTurnEl()?.querySelector('.turn-token-label') || null,
                startedAt: now,
                reqId,
                finalized: false,
                finalizeTimer: null,
              };
              aisTracker.lastCountedAt = now;
              recordUsageDelta({ account, modelId: mid, modelLabel: label, deltaReqs: 1, inTokens });
            } else if (aisTracker.pendingTurn && !aisTracker.pendingTurn.reqId && reqId) {
              aisTracker.pendingTurn.reqId = reqId;
            }
          }
        } else if (e.data.type === 'net_generate_end') {
          const reqId = String(e.data.reqId || '');
          const status = Number(e.data.status) || 0;
          const p = aisTracker.pendingTurn;
          if (p && (!p.reqId || p.reqId === reqId)) {
            if (status === 429) {
              schedulePendingTurnFinalize(p, 400, { status: 429, forceError: true });
            } else if (!isGenerating()) {
              schedulePendingTurnFinalize(p, 900);
            }
          }
        } else if (e.data.type === 'net_status' && e.data.status === 429 && e.data.isGenerate) {
          const mid = String(e.data.modelId || usageState.detectedModelId || '').trim().toLowerCase();
          if (mid && mid !== 'unknown') {
            setTimeout(() => {
              if (!isExtensionContextAlive()) return;
              const err = detectVisibleQuotaError();
              if (err && err.kind === 'daily') {
                recordUsageLimitHit({
                  account: usageState.detectedAccount || 'default',
                  modelId: mid,
                  modelLabel: formatModelIdLabel(mid),
                  undoLast: false,
                });
              }
            }, 400);
          }
        }
      };
      window.addEventListener('message', aisTracker.netListener);
    }

    checkAiStudioPageActivity();

    const scheduleCheck = () => {
      if (aisTracker.checkTimer || !isExtensionContextAlive()) return;
      aisTracker.checkTimer = setTimeout(() => {
        aisTracker.checkTimer = null;
        if (isExtensionContextAlive()) checkAiStudioPageActivity();
      }, 180);
    };
    aisTracker.observer = new MutationObserver((mutations) => {
      const relevant = mutations.some((m) => m.target !== host && !host.contains(m.target));
      if (relevant) scheduleCheck();
    });
    if (document.body) {
      aisTracker.observer.observe(document.body, { childList: true, subtree: true, characterData: false });
    }
    aisTracker.pollTimer = setInterval(() => {
      if (isExtensionContextAlive()) checkAiStudioPageActivity();
      else handleExtensionInvalidated();
    }, 1000);
    aisTracker.countdownTimer = setInterval(() => {
      if (!isExtensionContextAlive()) return;
      if (st.enabled && st.expanded && st.tab === 'usage') refreshUsageUi();
    }, 30000);
  }

  function findSystemTextarea() {
    const sel = 'ms-system-instructions textarea, textarea[aria-label*="system instruction" i], textarea[placeholder*="system instruction" i]';
    let el = [...document.querySelectorAll(sel)].find(isVisible);
    if (el) return el;
    const toggle = [...document.querySelectorAll('button')].find((b) =>
      isVisible(b) && /system instruction/i.test(b.getAttribute('aria-label') || b.innerText || '')
    );
    if (toggle) {
      toggle.click();
      return new Promise((r) => setTimeout(() => {
        r([...document.querySelectorAll(sel)].find(isVisible) || null);
      }, 280));
    }
    return null;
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
    const isField = el.tagName === 'TEXTAREA' || el.tagName === 'INPUT';
    if (isField) {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      const current = String(el.value || '');
      let nextVal;
      if (replace || !current) {
        nextVal = text;
      } else {
        const s = typeof el.selectionStart === 'number' ? el.selectionStart : current.length;
        const e = typeof el.selectionEnd === 'number' ? el.selectionEnd : current.length;
        nextVal = current.slice(0, s) + text + current.slice(e);
      }
      if (setter) setter.call(el, nextVal);
      else el.value = nextVal;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      try {
        el.setSelectionRange(nextVal.length, nextVal.length);
      } catch (_) {}
      return true;
    }
    try {
      if (document.execCommand('insertText', false, text)) return true;
    } catch (_) {}
    el.textContent = replace ? text : (el.textContent || '') + text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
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

  // ---- Shared project loading, active-project sync & searchable picker ----
  function scheduleSyncPoll(delay = 2500) {
    clearTimeout(st.syncTimer);
    if (!st.enabled || !st.syncActiveProject) return;
    st.syncTimer = setTimeout(() => syncActiveProjectOnce(false), delay);
  }

  async function syncActiveProjectOnce(manual = false) {
    if (!st.enabled || (!manual && (!st.syncActiveProject || st.projPickerOpen)) || st.syncInFlight) {
      if (!manual) scheduleSyncPoll(2500);
      return;
    }
    st.syncInFlight = true;
    try {
      const data = await tuiApi('/api/browser/aistudio/active-project');
      const activeName = String(data?.project || '').trim();
      if (!activeName) {
        if (manual) setStatus('No active project reported by Terminal TUI yet');
        return;
      }
      let match = st.projects.find((p) => p.name.toLowerCase() === activeName.toLowerCase());
      if (!match) {
        const projRes = await tuiApi('/api/browser/aistudio/projects').catch(() => null);
        if (Array.isArray(projRes?.projects)) {
          st.projects = projRes.projects;
          match = st.projects.find((p) => p.name.toLowerCase() === activeName.toLowerCase());
        }
      }
      if (!match) return;
      if (match.name !== st.project) {
        selectProjectByName(match.name, { fromSync: true });
        setStatus(`Synced project: ${match.name}`, 'ok');
      } else if (manual) {
        setStatus(`Already synced: ${match.name}`, 'ok');
      }
    } catch (_) {
    } finally {
      st.syncInFlight = false;
      scheduleSyncPoll(2500);
    }
  }

  async function loadProjects() {
    try {
      const data = await tuiApi('/api/browser/aistudio/projects');
      st.connected = true;
      st.projects = Array.isArray(data.projects) ? data.projects : [];
      if (st.projects.length && !st.projects.some((p) => p.name === st.project)) {
        st.project = st.projects[0].name;
        savePrefs();
      }
      if (st.syncActiveProject) {
        await syncActiveProjectOnce(false);
      }
      render();
      if (st.enabled && st.expanded && st.tab === 'merger' && st.project && !cm.files.length) {
        cmLoadFiles();
      }
    } catch (err) {
      st.connected = false;
      setStatus(err.message || 'Terminal TUI offline', 'err');
    }
  }

  function getFilteredProjects() {
    const q = st.projSearch.trim().toLowerCase();
    if (!q) return st.projects;
    return st.projects.filter((p) =>
      String(p.name || '').toLowerCase().includes(q) ||
      String(p.path || '').toLowerCase().includes(q)
    );
  }

  function selectProjectByName(name, { fromSync = false } = {}) {
    if (!name) return;
    st.projPickerOpen = false;
    st.projSearch = '';
    if (!fromSync && st.syncActiveProject && name !== st.project) {
      st.syncActiveProject = false;
      clearTimeout(st.syncTimer);
      st.syncTimer = null;
    }
    if (name === st.project) { render(); return; }
    st.project = name;
    cm.files = [];
    cm.fileSizes = {};
    cm.selected = new Set();
    cm.previewBlocks = null;
    cm.applyResults = null;
    savePrefs();
    render();
    if (st.tab === 'merger' && st.expanded) cmLoadFiles();
    if (!fromSync && !st.syncActiveProject) {
      setStatus(`Switched to ${name}`, 'ok');
    }
  }

  function updateProjPickerListDom() {
    const listEl = container.querySelector('#proj-dd-list');
    if (!listEl) return;
    const filtered = getFilteredProjects();
    if (st.projKbIdx >= filtered.length) st.projKbIdx = filtered.length - 1;
    if (!filtered.length) {
      listEl.innerHTML = `<div class="cm-empty">${st.connected ? 'No matching projects' : 'Terminal TUI offline'}</div>`;
      return;
    }
    listEl.innerHTML = filtered.map((p, idx) => {
      const isCur = p.name === st.project;
      const isKb = st.projKbIdx >= 0 && idx === st.projKbIdx;
      const badge = p.pinned ? '<span class="star">★</span>' : (p.temporary ? '<span class="star" style="color:#38bdf8;">⚡</span>' : '');
      return `
        <button type="button" class="proj-dd-item ${isCur ? 'active' : ''} ${isKb ? 'kb' : ''}" data-pick-proj="${escHtml(p.name)}" title="${escHtml(p.path || p.name)}">
          <span class="proj-dd-name">${badge}${escHtml(p.name)}</span>
          ${isCur ? '<span class="proj-dd-chk">✓</span>' : ''}
        </button>`;
    }).join('');
    listEl.querySelectorAll('[data-pick-proj]').forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); selectProjectByName(b.dataset.pickProj); };
    });
    if (st.projKbIdx >= 0) {
      const kbEl = listEl.children[st.projKbIdx];
      if (kbEl?.scrollIntoView) kbEl.scrollIntoView({ block: 'nearest' });
    }
  }

  // ---- Code Merger feature (separate from Bridge) ----
  function estTokens(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return 0;
    return Math.max(1, Math.round(n / 4));
  }

  function fmtTokens(tok) {
    const n = Number(tok) || 0;
    if (n <= 0) return '0';
    if (n < 1000) return String(n);
    if (n < 100000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
    return `${Math.round(n / 1000)}k`;
  }

  function fmtBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function cmModelProvider(m) {
    const p = String(m?.provider || '').trim().toLowerCase();
    if (p) return p;
    const val = String(m?.val || m || '').toLowerCase();
    if (val.startsWith('codex:')) return 'codex';
    if (val.startsWith('pi:')) return 'pi';
    if (val.startsWith('kiro:')) return 'kiro';
    if (val.startsWith('ollama:')) return 'ollama';
    if (val.startsWith('live:')) return 'live';
    return 'gemini';
  }

  function cmProviderLabel(p) {
    const map = { fav: 'Starred', all: 'All', gemini: 'Gemini', codex: 'Codex', pi: 'Pi', kiro: 'Kiro', ollama: 'Ollama', live: 'Live' };
    return map[p] || (p ? p.charAt(0).toUpperCase() + p.slice(1) : 'Model');
  }

  function cmProviderIcon(p) {
    const key = String(p || 'gemini').toLowerCase();
    if (key === 'fav') {
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.4l2.9 6.03 6.64.91-4.84 4.65 1.18 6.6L12 17.42l-5.88 3.17 1.18-6.6-4.84-4.65 6.64-.91L12 2.4z"/></svg>`;
    }
    if (key === 'codex') {
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="m8 9 3 3-3 3"/><path d="M13 15h3"/></svg>`;
    }
    if (key === 'gemini') {
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c.6 5.2 4.8 9.4 10 10-5.2.6-9.4 4.8-10 10-.6-5.2-4.8-9.4-10-10 5.2-.6 9.4-4.8 10-10z"/></svg>`;
    }
    if (key === 'pi') {
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16"/><path d="M9 6v13"/><path d="M16 6v10c0 1.8.8 3 2.5 3"/></svg>`;
    }
    if (key === 'kiro') {
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3a7 7 0 0 0-7 7v8l2.5-2 2.5 2 2-2 2 2 2.5-2L19 18v-8a7 7 0 0 0-7-7zm-2.5 7.5a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4zm5 0a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4z"/></svg>`;
    }
    if (key === 'ollama') {
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 10V4.8a1.5 1.5 0 0 1 3 0V7.5h3V4.8a1.5 1.5 0 0 1 3 0V10"/><path d="M6 12.8c0-2.9 2.6-5.2 6-5.2s6 2.3 6 5.2v1.6c0 3.4-2.6 5.9-6 5.9s-6-2.5-6-5.9z"/></svg>`;
    }
    if (key === 'live') {
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 12h2M7 8v8M12 4v16M17 9v6M21 12h-2"/></svg>`;
    }
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/></svg>`;
  }

  function cmGetModelProviders() {
    const order = ['gemini', 'codex', 'pi', 'kiro', 'ollama', 'live'];
    const seen = new Set();
    const out = [];
    for (const m of cm.models) {
      const p = cmModelProvider(m);
      if (!seen.has(p)) { seen.add(p); out.push(p); }
    }
    out.sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    return ['fav', ...out];
  }

  function cmModelsForProvider(prov) {
    if (prov === 'fav') {
      const byId = new Map(cm.models.map((m) => [m.val, m]));
      return cm.bookmarkedModels.map((id) => byId.get(id)).filter(Boolean);
    }
    return cm.models.filter((m) => cmModelProvider(m) === prov);
  }

  function cmSyncProviderAndModelSelection() {
    const providers = cmGetModelProviders();
    if (!providers.length) return;
    if (!cm.selectedProvider || !providers.includes(cm.selectedProvider)) {
      if (cm.bookmarkedModels.length && cmModelsForProvider('fav').length) {
        cm.selectedProvider = 'fav';
      } else {
        const fromModel = cm.selectedModel ? cmModelProvider(cm.selectedModel) : '';
        cm.selectedProvider = providers.includes(fromModel) ? fromModel : (providers.find((p) => p !== 'fav') || providers[0]);
      }
    }
    const provModels = cmModelsForProvider(cm.selectedProvider);
    if (provModels.length && !provModels.some((m) => m.val === cm.selectedModel)) {
      cm.selectedModel = provModels[0].val;
    }
  }

  function cmGetFilteredModels() {
    const q = cm.modelSearch.trim().toLowerCase();
    const pool = cm.selectedProvider ? cmModelsForProvider(cm.selectedProvider) : cm.models;
    if (!q) return pool;
    return pool.filter((m) =>
      String(m.label || '').toLowerCase().includes(q) ||
      String(m.val || '').toLowerCase().includes(q) ||
      cmModelProvider(m).includes(q)
    );
  }

  function cmUpdateModelPickerDom() {
    const listEl = container.querySelector('#cm-model-list');
    if (!listEl) return;
    const items = cmGetFilteredModels();
    if (cm.modelKbIdx >= items.length) cm.modelKbIdx = items.length - 1;
    if (!items.length) {
      if (cm.selectedProvider === 'fav' && !cm.modelSearch.trim()) {
        listEl.innerHTML = `<div class="cm-empty">No starred models synced yet.<br/>Restart &amp; refresh Terminal TUI tab once.</div>`;
      } else {
        listEl.innerHTML = `<div class="cm-empty">${cm.models.length ? 'No matching models' : 'No models available'}</div>`;
      }
      return;
    }
    const isFavTab = cm.selectedProvider === 'fav';
    const favSet = new Set(cm.bookmarkedModels);
    listEl.innerHTML = items.map((m, idx) => {
      const p = cmModelProvider(m);
      const isCur = m.val === cm.selectedModel;
      const isKb = cm.modelKbIdx >= 0 && idx === cm.modelKbIdx;
      const isFav = favSet.has(m.val);
      const cleanLabel = String(m.label || m.val).replace(/\s*\(Codex\)\s*$/i, '').trim();
      return `
        <button type="button" class="mp-item ${isCur ? 'active' : ''} ${isKb ? 'kb' : ''}" data-pick-model="${escHtml(m.val)}" title="${escHtml(m.val)}">
          <span class="mp-ico ${escHtml(p)}">${cmProviderIcon(p)}</span>
          <span class="mp-name">${escHtml(cleanLabel)}</span>
          ${isFavTab ? `<span class="mp-prov-tag">${escHtml(cmProviderLabel(p))}</span>` : (isFav ? '<span class="star" style="margin-right:0;font-size:10px;">★</span>' : '')}
          ${isCur ? '<span class="proj-dd-chk">✓</span>' : ''}
        </button>`;
    }).join('');
    listEl.querySelectorAll('[data-pick-model]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        cm.selectedModel = b.dataset.pickModel;
        if (cm.selectedProvider !== 'fav') {
          cm.selectedProvider = cmModelProvider(cm.selectedModel);
        }
        cm.modelPickerOpen = false;
        cm.modelSearch = '';
        savePrefs();
        render();
      };
    });
    if (cm.modelKbIdx >= 0) {
      const kbEl = listEl.children[cm.modelKbIdx];
      if (kbEl?.scrollIntoView) kbEl.scrollIntoView({ block: 'nearest' });
    }
  }

  async function cmRefreshBookmarks() {
    try {
      const bmRes = await tuiApi('/api/browser/aistudio/bookmarked-models');
      if (Array.isArray(bmRes?.models)) {
        cm.bookmarkedModels = bmRes.models.map(String);
        cmSyncProviderAndModelSelection();
      }
    } catch (_) {}
  }

  async function cmLoadModels() {
    if (cm.models.length) {
      if (!cm.bookmarkedModels.length) await cmRefreshBookmarks();
      return;
    }
    const [chatRes, aiRes, bmRes] = await Promise.all([
      tuiApi('/api/chat/models').catch(() => null),
      tuiApi('/api/ai/models').catch(() => null),
      tuiApi('/api/browser/aistudio/bookmarked-models').catch(() => null),
    ]);
    const merged = [];
    const seen = new Set();
    for (const src of [chatRes?.models, aiRes?.models]) {
      for (const m of (Array.isArray(src) ? src : [])) {
        if (!m || !m.val || seen.has(m.val)) continue;
        seen.add(m.val);
        merged.push(m);
      }
    }
    cm.models = merged;
    if (Array.isArray(bmRes?.models)) {
      cm.bookmarkedModels = bmRes.models.map(String);
    }
    cmSyncProviderAndModelSelection();
    if (st.expanded && st.tab === 'merger' && cm.subTab === 'prep') {
      render();
    }
  }

  function cmMaxFileTokens() {
    const k = Math.max(1, Math.min(5000, Number(cm.maxFileTokensK) || 100));
    return Math.round(k * 1000);
  }

  function cmIsGiantFile(rel) {
    if (!Object.prototype.hasOwnProperty.call(cm.fileSizes, rel)) return false;
    return estTokens(cm.fileSizes[rel]) > cmMaxFileTokens();
  }

  function cmPruneGiantSelections() {
    if (!cm.skipGiantFiles) return 0;
    let removed = 0;
    for (const f of [...cm.selected]) {
      if (cmIsGiantFile(f)) {
        cm.selected.delete(f);
        removed += 1;
      }
    }
    if (removed > 0) saveCmSelection();
    return removed;
  }

  function cmGetSortedFilteredFiles() {
    const q = cm.search.trim().toLowerCase();
    const list = q ? cm.files.filter((f) => f.toLowerCase().includes(q)) : cm.files;
    const byTokensDesc = (a, b) => {
      const ta = estTokens(cm.fileSizes[a] || 0);
      const tb = estTokens(cm.fileSizes[b] || 0);
      if (tb !== ta) return tb - ta;
      return a.localeCompare(b);
    };
    const checked = [];
    const unchecked = [];
    for (const f of list) {
      if (cm.selected.has(f)) checked.push(f);
      else unchecked.push(f);
    }
    checked.sort(byTokensDesc);
    return checked.concat(unchecked);
  }

  function cmGetSelectedTotals() {
    let bytes = 0;
    let tokens = 0;
    let knownCount = 0;
    for (const f of cm.selected) {
      if (Object.prototype.hasOwnProperty.call(cm.fileSizes, f)) {
        const b = Number(cm.fileSizes[f]) || 0;
        bytes += b;
        tokens += estTokens(b);
        knownCount += 1;
      }
    }
    return { bytes, tokens, hasSizes: knownCount > 0 };
  }

  function cmGetFileExtKey(rel) {
    const slash = rel.lastIndexOf('/');
    const base = slash >= 0 ? rel.slice(slash + 1) : rel;
    const dot = base.lastIndexOf('.');
    if (dot > 0 && dot < base.length - 1) {
      return base.slice(dot).toLowerCase();
    }
    if (dot === 0 && base.length > 1) {
      return base.toLowerCase();
    }
    return '(no ext)';
  }

  function cmGetExtensionStats() {
    const groups = new Map();
    for (const f of cm.files) {
      const ext = cmGetFileExtKey(f);
      let rec = groups.get(ext);
      if (!rec) {
        rec = { ext, total: 0, eligible: 0, selected: 0, bytes: 0, selectedBytes: 0 };
        groups.set(ext, rec);
      }
      const sz = Number(cm.fileSizes[f]) || 0;
      const skipped = cm.skipGiantFiles && cmIsGiantFile(f);
      rec.total += 1;
      rec.bytes += sz;
      if (!skipped) rec.eligible += 1;
      if (!skipped && cm.selected.has(f)) {
        rec.selected += 1;
        rec.selectedBytes += sz;
      }
    }
    return [...groups.values()].sort((a, b) => {
      if (b.total !== a.total) return b.total - a.total;
      return a.ext.localeCompare(b.ext);
    });
  }

  function cmToggleExtension(ext) {
    const matching = cm.files.filter((f) => cmGetFileExtKey(f) === ext);
    if (!matching.length) return;
    const eligible = cm.skipGiantFiles
      ? matching.filter((f) => !cmIsGiantFile(f))
      : matching;
    if (!eligible.length) {
      setStatus(`All ${ext} files exceed ${cm.maxFileTokensK}k token limit`, 'err');
      return;
    }
    const allEligibleSelected = eligible.every((f) => cm.selected.has(f));
    if (allEligibleSelected) {
      for (const f of matching) cm.selected.delete(f);
      setStatus(`Unselected ${eligible.length} ${ext} file${eligible.length === 1 ? '' : 's'}`, 'ok');
    } else {
      for (const f of eligible) cm.selected.add(f);
      const skippedCount = matching.length - eligible.length;
      const skipMsg = skippedCount ? ` (skipped ${skippedCount} >${cm.maxFileTokensK}k)` : '';
      setStatus(`Selected ${eligible.length} ${ext} file${eligible.length === 1 ? '' : 's'}${skipMsg}`, 'ok');
    }
    saveCmSelection();
    cmUpdateFileListDom();
  }

  function cmUpdateExtStripDom() {
    const extRow = container.querySelector('#cm-ext-row');
    const stripEl = container.querySelector('#cm-ext-strip');
    if (extRow) {
      extRow.hidden = cm.files.length === 0;
    }
    if (!stripEl) return;
    if (!cm.files.length) {
      stripEl.innerHTML = '';
      return;
    }
    const stats = cmGetExtensionStats();
    const collapsedLimit = 4;
    const needToggle = stats.length > collapsedLimit;
    let shown = stats;
    if (needToggle && !cm.extExpanded) {
      const active = stats.filter((g) => g.selected > 0);
      const rest = stats.filter((g) => g.selected === 0);
      shown = [...active, ...rest].slice(0, Math.max(collapsedLimit, active.length));
    }
    const hiddenCount = Math.max(0, stats.length - shown.length);

    const pillsHtml = shown.map((g) => {
      const denom = g.eligible;
      const isAll = denom > 0 && g.selected === denom;
      const isPartial = g.selected > 0 && g.selected < denom;
      const cls = isAll ? 'all' : (isPartial ? 'partial' : '');
      const countTxt = g.selected > 0 ? `${g.selected}/${denom}` : String(denom);
      const skipped = g.total - g.eligible;
      const tokStr = g.bytes > 0 ? ` · ~${fmtTokens(estTokens(g.bytes))} tok` : '';
      const skipStr = skipped > 0 ? ` (${skipped} >${cm.maxFileTokensK}k skipped)` : '';
      const actionHint = denom === 0
        ? 'All files exceed max token limit'
        : (isAll ? 'Click to unselect all' : 'Click to select all');
      const tip = `${g.ext} — ${g.selected}/${denom} selected${skipStr}${tokStr} · ${actionHint}`;
      return `<button type="button" class="cm-ext-pill ${cls}" data-cm-ext="${escHtml(g.ext)}" ${denom === 0 ? 'disabled' : ''} title="${escHtml(tip)}"><span>${escHtml(g.ext)}</span><span class="cm-ext-cnt">${escHtml(countTxt)}</span></button>`;
    }).join('');

    const toggleHtml = needToggle
      ? (cm.extExpanded
        ? `<button type="button" class="cm-ext-pill cm-ext-more" id="cm-ext-more-btn" title="Collapse extra extensions">Less ▴</button>`
        : (hiddenCount > 0
          ? `<button type="button" class="cm-ext-pill cm-ext-more" id="cm-ext-more-btn" title="Show all ${stats.length} file extensions">+${hiddenCount} ▾</button>`
          : ''))
      : '';

    stripEl.innerHTML = pillsHtml + toggleHtml;
    stripEl.querySelectorAll('[data-cm-ext]').forEach((btn) => {
      btn.onclick = () => cmToggleExtension(btn.dataset.cmExt);
    });
    stripEl.querySelector('#cm-ext-more-btn')?.addEventListener('click', () => {
      cm.extExpanded = !cm.extExpanded;
      cmUpdateExtStripDom();
    });
  }

  function cmUpdateFileListDom() {
    const listEl = container.querySelector('#cm-file-list');
    const countEl = container.querySelector('#cm-file-count');
    const tokEl = container.querySelector('#cm-tok-total');
    const loadBtn = container.querySelector('#cm-load-btn');
    const clearBtn = container.querySelector('#cm-search-clear');
    const giantCountEl = container.querySelector('#cm-giant-skipped');
    if (loadBtn) {
      loadBtn.textContent = cm.loadingFiles ? 'Loading…' : 'Load';
      loadBtn.disabled = cm.loadingFiles;
    }
    if (clearBtn) {
      clearBtn.hidden = !cm.search;
    }
    if (countEl) {
      const exTxt = cm.excludedCount ? ` · ⊘ ${cm.excludedCount}` : '';
      countEl.textContent = `${cm.selected.size}/${cm.files.length}${exTxt}`;
    }
    if (giantCountEl) {
      const gCount = cm.skipGiantFiles ? cm.files.filter((f) => cmIsGiantFile(f)).length : 0;
      giantCountEl.hidden = gCount === 0;
      giantCountEl.textContent = `${gCount} skipped`;
    }
    if (tokEl) {
      const tot = cmGetSelectedTotals();
      if (!cm.files.length) {
        tokEl.hidden = true;
      } else if (!cm.selected.size || !tot.hasSizes) {
        tokEl.hidden = false;
        tokEl.textContent = '~0 tok';
        tokEl.title = 'No files selected';
        tokEl.className = 'cm-tok-pill empty';
      } else {
        tokEl.hidden = false;
        tokEl.textContent = `~${fmtTokens(tot.tokens)} tok`;
        tokEl.title = `Selected total: ${fmtBytes(tot.bytes)} (~${tot.tokens.toLocaleString()} tokens)`;
        tokEl.className = `cm-tok-pill${tot.tokens >= 150000 ? ' high' : (tot.tokens >= 50000 ? ' mid' : '')}`;
      }
    }
    cmUpdateExtStripDom();
    if (!listEl) return;
    if (cm.loadingFiles) {
      listEl.innerHTML = `<div class="cm-empty">Scanning project files…</div>`;
      return;
    }
    const items = cmGetSortedFilteredFiles();
    if (!items.length) {
      listEl.innerHTML = `<div class="cm-empty">${cm.files.length ? 'No matching files' : 'Click Load to scan workspace files'}</div>`;
      return;
    }
    const hasAnySize = Object.keys(cm.fileSizes).length > 0;
    listEl.innerHTML = items.map((f) => {
      const isGiant = hasAnySize && cmIsGiantFile(f);
      const isSkipped = cm.skipGiantFiles && isGiant;
      const isChecked = !isSkipped && cm.selected.has(f);
      const lastSlash = f.lastIndexOf('/');
      const dirPart = lastSlash >= 0 ? f.slice(0, lastSlash + 1) : '';
      const namePart = lastSlash >= 0 ? f.slice(lastSlash + 1) : f;
      const dotIdx = f.lastIndexOf('.');
      const ext = dotIdx > lastSlash ? f.slice(dotIdx + 1).toLowerCase() : '';
      const sz = hasAnySize ? (Number(cm.fileSizes[f]) || 0) : -1;
      const tok = sz >= 0 ? estTokens(sz) : 0;
      const tokBadge = sz >= 0
        ? `<span class="cm-file-tok${isGiant || tok >= 80000 ? ' high' : (tok >= 25000 ? ' mid' : '')}" title="${escHtml(`${fmtBytes(sz)} · ~${tok.toLocaleString()} tokens`)}">~${escHtml(fmtTokens(tok))}</span>`
        : '';
      const skipBadge = isSkipped ? `<span class="cm-skip-tag" title="Exceeds ${escHtml(cm.maxFileTokensK)}k max token limit">SKIP</span>` : '';
      return `
        <label class="cm-file-row ${isChecked ? 'checked' : ''} ${isSkipped ? 'giant-skipped' : ''}" title="${escHtml(f)}${sz >= 0 ? ` (${fmtBytes(sz)}, ~${tok.toLocaleString()} tokens)` : ''}${isSkipped ? ` — skipped (>${cm.maxFileTokensK}k tokens)` : ''}">
          <input type="checkbox" data-cm-file="${escHtml(f)}" ${isChecked ? 'checked' : ''} ${isSkipped ? 'disabled' : ''} />
          <span class="cm-file-path">${dirPart ? `<span class="cm-file-dir">${escHtml(dirPart)}</span>` : ''}<span class="cm-file-name">${escHtml(namePart)}</span></span>
          ${skipBadge}
          ${tokBadge}
          ${ext ? `<span class="cm-file-ext">${escHtml(ext.slice(0, 6))}</span>` : `<span class="cm-file-ext empty"></span>`}
        </label>`;
    }).join('');
    listEl.querySelectorAll('[data-cm-file]').forEach((cb) => {
      cb.onchange = () => {
        const fp = cb.dataset.cmFile;
        if (cm.skipGiantFiles && cmIsGiantFile(fp)) {
          cb.checked = false;
          return;
        }
        if (cb.checked) cm.selected.add(fp);
        else cm.selected.delete(fp);
        saveCmSelection();
        cmUpdateFileListDom();
      };
    });
  }

  async function cmLoadFiles() {
    if (!st.project) { setStatus('Select a workspace first', 'err'); return; }
    cm.loadingFiles = true;
    cmUpdateFileListDom();
    try {
      const data = await tuiApi(`/api/project/${encodeURIComponent(st.project)}/code-merger/files`, 'POST', {
        exclude_patterns: cm.excludePatterns,
        max_files: 3000,
      });
      cm.files = Array.isArray(data.files) ? data.files : [];
      cm.fileSizes = (data.file_sizes && typeof data.file_sizes === 'object') ? data.file_sizes : {};
      cm.excludedCount = Number(data.excluded_count) || 0;
      const saved = await loadCmSelection(st.project);
      const valid = new Set(cm.files);
      if (saved && saved.length) {
        cm.selected = new Set(saved.filter((f) => valid.has(f)));
      } else {
        cm.selected = new Set();
      }
      const pruned = cmPruneGiantSelections();
      const skipNote = pruned ? ` · skipped ${pruned} >${cm.maxFileTokensK}k` : '';
      setStatus(`Loaded ${cm.files.length} files (${data.elapsed_ms || 0}ms)${skipNote}${data.truncated ? ' · truncated' : ''}`, 'ok');
    } catch (err) {
      setStatus(err.message || 'Could not list files', 'err');
    } finally {
      cm.loadingFiles = false;
      cmUpdateFileListDom();
    }
  }

  async function cmSuggestFiles() {
    if (!st.project) { setStatus('Select a workspace first', 'err'); return; }
    if (!cm.files.length) await cmLoadFiles();
    if (!cm.files.length) return;
    if (!cm.models.length) await cmLoadModels();
    if (!cm.selectedModel) { setStatus('No AI suggest model available', 'err'); return; }

    const candidates = cm.skipGiantFiles
      ? cm.files.filter((f) => !cmIsGiantFile(f))
      : cm.files;
    if (!candidates.length) {
      setStatus(`All files exceed ${cm.maxFileTokensK}k token limit`, 'err');
      return;
    }

    cm.suggesting = true;
    render();
    try {
      const data = await tuiApi(`/api/project/${encodeURIComponent(st.project)}/code-merger/suggest-files`, 'POST', {
        api_key: '',
        model: cm.selectedModel,
        files: candidates,
        task: cm.task.trim(),
        include_md: cm.includeMd,
      });
      const picked = (Array.isArray(data.selected) ? data.selected : [])
        .filter((f) => !(cm.skipGiantFiles && cmIsGiantFile(f)));
      cm.selected = new Set(picked);
      saveCmSelection();
      setStatus(`AI selected ${picked.length} file${picked.length === 1 ? '' : 's'}${data.md_files_read ? ` (${data.md_files_read} md read)` : ''}`, 'ok');
    } catch (err) {
      setStatus(err.message || 'AI suggest failed', 'err');
    } finally {
      cm.suggesting = false;
      render();
    }
  }

  function cmFormatGuide() {
    return [
      '## RESPONSE FORMAT RULES',
      '',
      `1. Each changed file starts with \`${CM_FILE}\` followed by the relative path.`,
      `2. Use \`${CM_MODE} replace_block\` to replace a specific block of code.`,
      `3. Use \`${CM_MODE} replace_file\` to replace the entire file content.`,
      `4. Use \`${CM_MODE} insert_after\` to insert code after a specific line.`,
      `5. Use \`${CM_MODE} delete_block\` to delete a block of code.`,
      `6. Every change ends with \`${CM_END}\`.`,
      '7. If NO changes are needed for a file, omit it entirely.',
      `8. If you need the user to run a command or script (diagnostic, test, check, etc.), wrap it with \`${CM_RUN} <shell>\` and \`${CM_RUN_END}\` inside its own markdown code block (never inside a \`${CM_FILE}\` block). Supported \`<shell>\` values: \`powershell\`, \`pwsh\`, \`cmd\`, \`python\`, \`bash\`, \`sh\`, and \`js\` (aliases: \`javascript\`, \`browser\`, \`browser_js\`).`,
      `   - Browser JS (\`${CM_RUN} js\`) runs directly in the open page via the extension (no DevTools needed, works on Trusted Types pages), supports \`async/await\`, captures \`console.log\`/\`info\` as \`STDOUT\`, \`console.warn\`/\`error\` as \`STDERR\`, serializes the returned value (objects, errors, DOM elements), and auto-copies the output. On AI Studio, \`@diag\` runs built-in network-hook/DOM/recent-error diagnostics.`,
      '',
      '### Replace a block:',
      '```',
      `${CM_FILE} path/to/file.py`,
      `${CM_MODE} replace_block`,
      CM_FROM,
      'exact original code here',
      CM_TO,
      'new replacement code here',
      CM_END,
      '```',
      '',
      '### Replace entire file:',
      '```',
      `${CM_FILE} path/to/file.py`,
      `${CM_MODE} replace_file`,
      CM_TO,
      'full new file content here',
      CM_END,
      '```',
      '',
      '### Insert after a line:',
      '```',
      `${CM_FILE} path/to/file.py`,
      `${CM_MODE} insert_after`,
      CM_AFTER,
      'exact anchor line',
      CM_INSERT,
      'new lines to insert',
      CM_END,
      '```',
      '',
      '### Delete a block:',
      '```',
      `${CM_FILE} path/to/file.py`,
      `${CM_MODE} delete_block`,
      CM_FROM,
      'exact block to delete',
      CM_END,
      '```',
      '',
      '### Run a command (for one-click grab, run & auto-copy output):',
      '```',
      `${CM_RUN} python`,
      'print("command output here")',
      CM_RUN_END,
      '```',
      '',
      '### Run JavaScript in the open browser page (no DevTools needed):',
      '```',
      `${CM_RUN} js`,
      'console.log("hi");',
      'return { title: document.title, url: location.href };',
      CM_RUN_END,
      '```',
      '',
      `Put ALL \`${CM_FILE}\` / \`${CM_MODE}\` / \`${CM_END}\` patch blocks together inside a single markdown code block.`,
      `Put any \`${CM_RUN}\` / \`${CM_RUN_END}\` command block in its own separate markdown code block so the extension's Run button can detect the shell format and execute it cleanly.`,
      `Outside the code block (after it), include a brief, helpful summary of what changed and anything the user should know (important caveats, edge cases, restart/refresh steps, or follow-up actions). Never start a prose line outside a code block with \`${CM_FILE}\` or \`${CM_RUN}\`.`,
    ].join('\n');
  }

  async function cmBuildPromptText() {
    if (!st.project) throw new Error('Select a workspace first');
    const selectedFiles = cm.files
      .filter((f) => cm.selected.has(f) && !(cm.skipGiantFiles && cmIsGiantFile(f)))
      .sort((a, b) => estTokens(cm.fileSizes[b] || 0) - estTokens(cm.fileSizes[a] || 0));

    const contents = new Array(selectedFiles.length);
    const batchSize = 12;
    for (let i = 0; i < selectedFiles.length; i += batchSize) {
      const slice = selectedFiles.slice(i, i + batchSize);
      const batchRes = await Promise.all(slice.map(async (rel) => {
        try {
          const data = await tuiApi(`/api/project/${encodeURIComponent(st.project)}/file-content?path=${encodeURIComponent(rel)}`);
          return { rel, content: String(data.content ?? '') };
        } catch (err) {
          return { rel, error: err.message || 'read failed' };
        }
      }));
      batchRes.forEach((item, idx) => { contents[i + idx] = item; });
    }

    const parts = [cmFormatGuide(), '', '---', '', `## PROJECT: ${st.project}`, ''];
    if (!selectedFiles.length) {
      parts.push(
        cm.files.length === 0
          ? `_(This workspace is currently empty — use \`${CM_MODE} replace_file\` to create new files.)_`
          : '_(No files attached yet.)_',
        ''
      );
    }
    for (const item of contents) {
      if (item.error) {
        parts.push(`### ${item.rel}`, `\`\`\`\n// Error reading file: ${item.error}\n\`\`\``, '');
      } else {
        parts.push(`### ${item.rel}`, '```', item.content, '```', '');
      }
    }
    if (cm.task.trim()) {
      parts.push('---', '', '## TASK', '', cm.task.trim(), '');
    }
    const text = parts.join('\n');
    cm.lastPromptChars = text.length;
    return { text, count: selectedFiles.length };
  }

  async function cmInjectPrompt() {
    const t0 = performance.now();
    cm.building = true;
    render();
    try {
      const { text, count } = await cmBuildPromptText();
      const el = findPromptInput();
      if (!el) {
        await navigator.clipboard.writeText(text).catch(() => {});
        throw new Error('Prompt box not found — copied to clipboard instead');
      }
      insertTextIntoInput(el, text, false);
      const ms = Math.round(performance.now() - t0);
      const label = count
        ? `${count} file${count === 1 ? '' : 's'}`
        : (cm.files.length === 0 ? 'empty project prompt' : 'prompt (no files)');
      setStatus(`Injected ${label} (${Math.round(text.length / 1000)}k chars · ${ms}ms)`, 'ok');
    } catch (err) {
      setStatus(err.message || 'Build prompt failed', 'err');
    } finally {
      cm.building = false;
      render();
    }
  }

  async function cmCopyPrompt() {
    if (cm.building) return;
    if (!st.project) { setStatus('Select a workspace first', 'err'); return; }
    const t0 = performance.now();
    cm.building = true;
    render();
    try {
      if (!cm.files.length) {
        await cmLoadFiles();
      }
      const { text, count } = await cmBuildPromptText();
      const copied = await copyTextSafe(text);
      if (!copied) throw new Error('Clipboard write failed');
      const ms = Math.round(performance.now() - t0);
      const label = count
        ? `${count} file${count === 1 ? '' : 's'}`
        : (cm.files.length === 0 ? 'empty project prompt' : 'prompt (no files)');
      setStatus(`Copied ${label} (${Math.round(text.length / 1000)}k chars · ${ms}ms)`, 'ok');
    } catch (err) {
      setStatus(err.message || 'Copy failed', 'err');
    } finally {
      cm.building = false;
      render();
    }
  }

  function cmParsePreviewBlocks(raw) {
    let text = String(raw || '').trim();
    if (text.startsWith('```')) {
      const lines = text.split('\n');
      if (lines.length && lines[lines.length - 1].trim() === '```') lines.pop();
      lines.shift();
      text = lines.join('\n');
    }
    const fileSplitRe = new RegExp(`(?=^${CM_FILE})`, 'm');
    const modeRe = new RegExp(`^${CM_MODE}\\s*(\\S+)`, 'm');
    const chunks = text.split(fileSplitRe);
    const out = [];
    for (const chunk of chunks) {
      const c = chunk.trim();
      if (!c.startsWith(CM_FILE)) continue;
      const lines = c.split('\n');
      const file = lines[0].slice(CM_FILE.length).trim();
      const body = lines.slice(1).join('\n');
      const mm = body.match(modeRe);
      out.push({ file, mode: mm ? mm[1].trim() : 'replace_file' });
    }
    return out;
  }

  function cmGrabLatestReply() {
    const turn = getLatestModelTurn({ preserveCodeRaw: true });
    if (!turn.text) {
      setStatus('No AI Studio reply found yet', 'err');
      return;
    }
    cm.responseText = turn.text;
    cm.previewBlocks = cmParsePreviewBlocks(turn.text);
    cm.applyResults = null;
    render();
    setStatus(
      cm.previewBlocks.length
        ? `Grabbed reply: ${cm.previewBlocks.length} file block${cm.previewBlocks.length === 1 ? '' : 's'} detected`
        : 'Grabbed reply (no file change markers found)',
      cm.previewBlocks.length ? 'ok' : ''
    );
  }

  function cmFormatMergeErrors(results) {
    const failed = (results || []).filter((r) => r.status !== 'ok');
    if (!failed.length) return '';
    const lines = [
      `Some patches failed to apply in project "${st.project}". Please return corrected ${CM_FILE} / ${CM_MODE} / ${CM_END} blocks ONLY for the failed file(s):`,
      '',
    ];
    for (const r of failed) {
      lines.push(`### ${r.file} — ${r.message || 'error'}`);
      if (r.detail?.anchor_text) {
        lines.push('Failed anchor snippet:', '```', r.detail.anchor_text, '```');
      }
      if (r.detail?.closest_match?.context_snippet) {
        lines.push(
          `Closest match in current file (near line ${r.detail.closest_match.line_number}):`,
          '```',
          r.detail.closest_match.context_snippet,
          '```'
        );
      }
      lines.push('');
    }
    return lines.join('\n').trim();
  }

  function cmRunBrowserJs(code, timeoutMs = 15000) {
    const trimmed = String(code || '').trim();
    const buildResult = (ok, ms, stdoutRaw, stderrRaw, timedOut = false) => {
      const stdout = String(stdoutRaw || '').trim();
      const stderr = String(stderrRaw || '').trim();
      const parts = [`Browser JS | ${ok ? 'ok' : 'error'} | ${ms}ms`];
      if (stdout) parts.push(`STDOUT:\n\`\`\`\n${stdout}\n\`\`\``);
      if (stderr) parts.push(`STDERR:\n\`\`\`\n${stderr}\n\`\`\``);
      if (!stdout && !stderr) parts.push('(no output)');
      return {
        ok,
        exit_code: timedOut ? -1 : (ok ? 0 : 1),
        duration_ms: ms,
        timed_out: timedOut,
        stdout,
        stderr,
        formatted_output: parts.join('\n\n'),
      };
    };

    if (!trimmed) {
      return Promise.resolve(buildResult(true, 0, '', ''));
    }

    if (trimmed === '@diag' || trimmed === 'diag') {
      return new Promise((resolve) => {
        const execId = `js_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        let settled = false;
        let timer = null;
        const onMsg = (e) => {
          if (e.source !== window || !e.data || e.data.source !== 'tui-ais-js-res' || e.data.execId !== execId) return;
          settled = true;
          clearTimeout(timer);
          window.removeEventListener('message', onMsg);
          resolve(buildResult(Boolean(e.data.ok), Number(e.data.duration_ms) || 0, e.data.stdout, e.data.stderr));
        };
        window.addEventListener('message', onMsg);
        timer = setTimeout(() => {
          if (settled) return;
          window.removeEventListener('message', onMsg);
          const msg = 'Timed out waiting for browser JS hook (press F5 to refresh AI Studio if you just reloaded the extension)';
          resolve({ ...buildResult(false, timeoutMs, '', msg, true), formatted_output: msg });
        }, timeoutMs);
        window.postMessage({ source: 'tui-ais-js-exec', execId, code: trimmed }, '*');
      });
    }

    return new Promise((resolve) => {
      if (!isExtensionContextAlive()) {
        const msg = 'Extension was reloaded — press F5 to refresh AI Studio';
        resolve({ ...buildResult(false, 0, '', msg), formatted_output: msg });
        return;
      }
      const execId = `js_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      let settled = false;
      let timer = null;
      const cleanup = () => {
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
      };
      const onMsg = (e) => {
        if (e.source !== window || !e.data || e.data.source !== 'tui-ais-js-res' || e.data.execId !== execId) return;
        if (settled) return;
        settled = true;
        cleanup();
        resolve(buildResult(Boolean(e.data.ok), Number(e.data.duration_ms) || 0, e.data.stdout, e.data.stderr));
      };
      window.addEventListener('message', onMsg);
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        const msg = 'Timed out waiting for browser JS execution';
        resolve({ ...buildResult(false, timeoutMs, '', msg, true), formatted_output: msg });
      }, timeoutMs);
      try {
        chrome.runtime.sendMessage({ type: 'exec_page_js', code: trimmed, execId }, (resp) => {
          if (settled) return;
          if (chrome.runtime.lastError) {
            settled = true;
            cleanup();
            const errMsg = chrome.runtime.lastError.message || 'Could not execute browser JS';
            if (isExtInvalidatedError(errMsg)) handleExtensionInvalidated();
            resolve(buildResult(false, 0, '', errMsg));
            return;
          }
          if (!resp || !resp.ok) {
            settled = true;
            cleanup();
            resolve(buildResult(false, 0, '', resp?.error || 'Could not execute browser JS'));
            return;
          }
          if (!resp.data?.dispatched) {
            settled = true;
            cleanup();
            const d = resp.data || {};
            resolve(buildResult(Boolean(d.ok), Number(d.duration_ms) || 0, d.stdout, d.stderr));
          }
        });
      } catch (err) {
        if (settled) return;
        settled = true;
        cleanup();
        if (isExtInvalidatedError(err)) handleExtensionInvalidated();
        resolve(buildResult(false, 0, '', err?.message || String(err)));
      }
    });
  }

  async function cmRunPageDiag() {
    if (cm.runRunning) return;
    cm.runRunning = true;
    cm.runShell = 'browser_js';
    cm.runCommand = '@diag';
    cm.runResult = null;
    render();
    try {
      const data = await cmRunBrowserJs('@diag');
      cm.runResult = { ...data, shell: 'browser_js' };
      const copied = data.formatted_output ? await copyTextSafe(data.formatted_output) : false;
      setStatus(`Page Diag · ${data.duration_ms}ms${copied ? ' · Copied' : ''}`, data.ok ? 'ok' : 'err');
    } finally {
      cm.runRunning = false;
      render();
    }
  }

  async function cmRunCommand() {
    const shell = cm.runShell || 'powershell';
    const cmd = cm.runCommand.trim();
    if (!cmd) { setStatus('Enter a command to run', 'err'); return; }
    if (shell !== 'browser_js' && !st.project) { setStatus('Select a workspace first', 'err'); return; }
    cm.runRunning = true;
    cm.runResult = null;
    render();
    try {
      if (shell === 'browser_js') {
        const data = await cmRunBrowserJs(cmd);
        cm.runResult = { ...data, shell: 'browser_js' };
        const copied = data.formatted_output ? await copyTextSafe(data.formatted_output) : false;
        setStatus(`browser_js · ${data.ok ? 'ok' : 'err'} · ${data.duration_ms}ms${copied ? ' · Copied' : ''}`, data.ok ? 'ok' : 'err');
      } else {
        const data = await tuiApi(`/api/project/${encodeURIComponent(st.project)}/code-merger/run-command`, 'POST', {
          command: cmd,
          shell,
          timeout: 60,
        });
        cm.runResult = data;
        setStatus(
          data.timed_out
            ? `Timed out (${data.duration_ms || 0}ms)`
            : `exit=${data.exit_code} · ${data.duration_ms || 0}ms`,
          data.ok ? 'ok' : 'err'
        );
      }
    } catch (err) {
      cm.runResult = { ok: false, exit_code: -1, duration_ms: 0, stdout: '', stderr: err.message || 'Command failed', formatted_output: err.message || 'Command failed' };
      setStatus(err.message || 'Command failed', 'err');
    } finally {
      cm.runRunning = false;
      render();
    }
  }

  function cmNormalizeShell(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (['powershell', 'ps1', 'ps', 'posh'].includes(s)) return 'powershell';
    if (['pwsh', 'powershell-core', 'pwsh.exe'].includes(s)) return 'pwsh';
    if (['cmd', 'bat', 'batch', 'cmd.exe'].includes(s)) return 'cmd';
    if (['python', 'python3', 'py', 'py3'].includes(s)) return 'python';
    if (['bash', 'git-bash'].includes(s)) return 'bash';
    if (['sh', 'shell', 'zsh'].includes(s)) return 'sh';
    if (['js', 'javascript', 'browser', 'browser-js', 'browser_js', 'console', 'page-js'].includes(s)) return 'browser_js';
    return '';
  }

  function cmParseRunBlocks(raw) {
    const lines = String(raw || '').replace(/\r\n/g, '\n').split('\n');
    const startRe = new RegExp(`^${CM_RUN}\\s*(\\S+)[ \\t]*$`, 'i');
    const endRe = new RegExp(`^(?:${CM_RUN_END}|${CM_END})[ \\t]*$`, 'i');
    const fileRe = new RegExp(`^${CM_FILE}`, 'i');
    const blocks = [];
    let current = null;

    for (const line of lines) {
      if (!current) {
        const m = line.match(startRe);
        if (m) {
          const rawShell = m[1].trim();
          current = { rawShell, shell: cmNormalizeShell(rawShell), lines: [] };
        }
        continue;
      }
      if (endRe.test(line)) {
        const command = current.lines.join('\n').replace(/^\n+|\n+$/g, '');
        if (command.trim()) {
          blocks.push({ rawShell: current.rawShell, shell: current.shell, command });
        }
        current = null;
        continue;
      }
      if (fileRe.test(line) || startRe.test(line)) {
        const m = line.match(startRe);
        current = m ? { rawShell: m[1].trim(), shell: cmNormalizeShell(m[1].trim()), lines: [] } : null;
        continue;
      }
      current.lines.push(line);
    }
    return blocks;
  }

  async function cmGrabAndRun() {
    if (cm.runRunning) return;
    const turn = getLatestModelTurn({ preserveCodeRaw: true });
    if (!turn.text) {
      setStatus('No AI Studio reply found yet', 'err');
      return;
    }
    const blocks = cmParseRunBlocks(turn.text);
    if (!blocks.length) {
      setStatus(`No ${CM_RUN} block found in latest reply`, 'err');
      return;
    }
    const invalid = blocks.find((b) => !b.shell);
    if (invalid) {
      setStatus(`Unsupported shell "${invalid.rawShell}" (use powershell, pwsh, cmd, python, bash, sh, js)`, 'err');
      return;
    }
    const needsWorkspace = blocks.some((b) => b.shell !== 'browser_js');
    if (needsWorkspace && !st.project) {
      setStatus('Select a workspace first', 'err');
      return;
    }

    cm.runRunning = true;
    cm.runResult = null;
    cm.runShell = blocks[0].shell;
    cm.runCommand = blocks.length === 1
      ? blocks[0].command
      : blocks.map((b, i) => `# [${i + 1}] ${b.shell}\n${b.command}`).join('\n\n');
    render();

    try {
      const outputs = [];
      const stdoutParts = [];
      const stderrParts = [];
      let allOk = true;
      let anyTimedOut = false;
      let totalMs = 0;
      let lastExit = 0;

      for (let i = 0; i < blocks.length; i++) {
        const blk = blocks[i];
        setStatus(
          blocks.length > 1
            ? `Running ${i + 1}/${blocks.length} (${blk.shell})…`
            : `Running ${blk.shell}…`
        );
        const data = blk.shell === 'browser_js'
          ? await cmRunBrowserJs(blk.command)
          : await tuiApi(`/api/project/${encodeURIComponent(st.project)}/code-merger/run-command`, 'POST', {
              command: blk.command,
              shell: blk.shell,
              timeout: 60,
            });
        totalMs += Number(data.duration_ms) || 0;
        lastExit = data.exit_code;
        if (!data.ok) allOk = false;
        if (data.timed_out) anyTimedOut = true;
        outputs.push(
          blocks.length > 1
            ? `### Command ${i + 1} (${blk.shell})\n${data.formatted_output || ''}`
            : (data.formatted_output || '')
        );
        if (data.stdout) stdoutParts.push(blocks.length > 1 ? `[${i + 1}: ${blk.shell}]\n${data.stdout}` : data.stdout);
        if (data.stderr) stderrParts.push(blocks.length > 1 ? `[${i + 1}: ${blk.shell}]\n${data.stderr}` : data.stderr);
      }

      const combined = outputs.join('\n\n---\n\n').trim();
      cm.runResult = {
        ok: allOk,
        shell: blocks.length === 1 ? blocks[0].shell : `${blocks.length} cmds`,
        exit_code: allOk ? 0 : lastExit,
        duration_ms: totalMs,
        timed_out: anyTimedOut,
        stdout: stdoutParts.join('\n\n'),
        stderr: stderrParts.join('\n\n'),
        formatted_output: combined,
      };

      const copied = combined ? await copyTextSafe(combined) : false;
      const exitTxt = anyTimedOut ? 'TIMEOUT' : `exit=${cm.runResult.exit_code}`;
      const labelShell = blocks.length === 1 ? blocks[0].shell : `${blocks.length} cmds`;
      setStatus(
        `${labelShell} · ${exitTxt} · ${totalMs}ms${copied ? ' · Output copied' : ' · Copy failed'}`,
        allOk && copied ? 'ok' : (allOk ? '' : 'err')
      );
    } catch (err) {
      const errMsg = err.message || 'Command failed';
      cm.runResult = {
        ok: false,
        shell: blocks[0].shell,
        exit_code: -1,
        duration_ms: 0,
        stdout: '',
        stderr: errMsg,
        formatted_output: errMsg,
      };
      const copied = await copyTextSafe(errMsg);
      setStatus(`${errMsg}${copied ? ' (copied)' : ''}`, 'err');
    } finally {
      cm.runRunning = false;
      render();
    }
  }

  async function copyTextSafe(text) {
    if (!text) return false;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;pointer-events:none;';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch (_) {
        return false;
      }
    }
  }

  async function cmApplyMerge() {
    if (!st.project) { setStatus('Select a workspace first', 'err'); return; }
    if (!cm.responseText.trim()) { setStatus('Grab or paste an AI response first', 'err'); return; }
    cm.applying = true;
    cm.applyResults = null;
    render();
    try {
      const data = await tuiApi(`/api/project/${encodeURIComponent(st.project)}/merge-apply`, 'POST', {
        response: cm.responseText,
        backup: false,
      });
      const results = Array.isArray(data.results) ? data.results : [];
      cm.applyResults = results;
      const okCount = results.filter((r) => r.status === 'ok').length;
      const errCount = results.length - okCount;
      let suffix = '';
      if (!st.expanded && errCount > 0) {
        const errText = cmFormatMergeErrors(results);
        if (errText && await copyTextSafe(errText)) {
          suffix = ' · Errors copied';
        }
      }
      setStatus(`Applied ${okCount}${errCount ? ` · Failed ${errCount}` : ''}${suffix}`, errCount ? 'err' : 'ok');
    } catch (err) {
      const errMsg = err.message || 'Merge failed';
      let suffix = '';
      if (!st.expanded && await copyTextSafe(errMsg)) {
        suffix = ' (copied)';
      }
      setStatus(`${errMsg}${suffix}`, 'err');
    } finally {
      cm.applying = false;
      render();
    }
  }

  // ---- Live Tool Bridge feature (kept separate) ----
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
    if (!st.enabled || !st.autoWatch) return;
    st.pollTimer = setTimeout(() => pollOnce(false), ms);
  }

  async function pollOnce(manual = false) {
    if (!st.enabled || st.executing || st.pendingApproval) {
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
        st.tab = 'bridge';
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

  // ---- Shadow DOM Floating UI (Light Theme default + Dark Theme option) ----
  const host = document.createElement('div');
  host.id = 'tui-ais-bridge-host';
  host.style.cssText = 'position:fixed;z-index:2147483640;top:68px;right:18px;';
  const shadow = host.attachShadow({ mode: 'open' });

  const styleEl = document.createElement('style');
  styleEl.textContent = `
    :host {
      all: initial;
      position: fixed;
      z-index: 2147483640;
      display: block;
      font-family: 'Segoe UI', system-ui, sans-serif;
      font-size: 12px;
      font-weight: 400;
      line-height: 1.4;
      letter-spacing: normal;
      font-synthesis: none;
      font-optical-sizing: none;
      font-variant-ligatures: none;
      text-rendering: auto;
      -webkit-font-smoothing: auto;
      -webkit-text-stroke: 0;
      text-shadow: none;
      filter: none;
    }
    * {
      box-sizing: border-box;
      font-family: var(--ui-font, 'Segoe UI', system-ui, sans-serif);
      font-synthesis: none;
      font-optical-sizing: none;
      -webkit-font-smoothing: var(--font-smooth, auto);
      text-rendering: auto;
      text-shadow: none;
      -webkit-text-stroke: 0;
    }
    *::-webkit-scrollbar { width: 6px; height: 6px; }
    *::-webkit-scrollbar-track { background: transparent; }
    *::-webkit-scrollbar-thumb { background: var(--sb-thumb); border-radius: 999px; }
    *::-webkit-scrollbar-thumb:hover { background: var(--sb-thumb-hover); }
    *::-webkit-scrollbar-corner { background: transparent; }
    *::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
    textarea::-webkit-resizer { background-color: var(--bg-surface); }
    @supports not selector(::-webkit-scrollbar) {
      * { scrollbar-width: thin; scrollbar-color: var(--sb-thumb) transparent; }
    }

    /* Soft, low-glare Light theme (muted cool-gray surfaces, easy on the eyes) */
    .root {
      color-scheme: light;
      --bg-panel: #cfd5df;
      --bg-head: #d6dce5;
      --bg-card: #dde2ea;
      --bg-tabs: #c4cbd6;
      --bg-surface: #e4e8ef;
      --bg-subtle: #d1d7e1;
      --bg-hover: #c5ccd8;
      --bg-active: rgba(37, 99, 235, 0.12);
      --border: #adb6c5;
      --border-soft: #c0c8d6;
      --text: #1c2432;
      --text-sec: #384457;
      --text-muted: #505d72;
      --text-ph: #707d92;
      --accent: #2563eb;
      --accent-soft: rgba(37, 99, 235, 0.11);
      --accent-border: rgba(37, 99, 235, 0.34);
      --accent-text: #1e40af;
      --green: #0f8a5f;
      --green-hover: #0c734f;
      --green-soft: rgba(15, 138, 95, 0.10);
      --green-border: rgba(15, 138, 95, 0.35);
      --green-text: #0b6b49;
      --amber-soft: rgba(180, 83, 9, 0.09);
      --amber-border: rgba(217, 119, 6, 0.34);
      --amber-text: #92400e;
      --red-soft: rgba(185, 28, 28, 0.09);
      --red-border: rgba(220, 38, 38, 0.34);
      --red-text: #991b1b;
      --shadow: 0 18px 42px rgba(15, 23, 42, 0.24), 0 0 0 1px rgba(15, 23, 42, 0.06);
      --dd-shadow: 0 12px 28px rgba(15, 23, 42, 0.18);
      --sb-thumb: rgba(100, 116, 139, 0.34);
      --sb-thumb-hover: rgba(37, 99, 235, 0.55);
    }

    /* Soft slate-charcoal Dark theme (balanced contrast, zero text halation) */
    .root.dark {
      color-scheme: dark;
      --bg-panel: #1a1e26;
      --bg-head: #202530;
      --bg-card: #222834;
      --bg-tabs: #151921;
      --bg-surface: #1b202a;
      --bg-subtle: #29303e;
      --bg-hover: #323a4a;
      --bg-active: rgba(148, 163, 184, 0.11);
      --border: rgba(203, 213, 225, 0.15);
      --border-soft: rgba(203, 213, 225, 0.09);
      --text: #c9d1dd;
      --text-sec: #9ea9ba;
      --text-muted: #7c8799;
      --text-ph: #5e687a;
      --accent: #5b9ef7;
      --accent-soft: rgba(91, 158, 247, 0.14);
      --accent-border: rgba(91, 158, 247, 0.34);
      --accent-text: #a5c5f3;
      --green: #1ea377;
      --green-hover: #188a64;
      --green-soft: rgba(30, 163, 119, 0.13);
      --green-border: rgba(52, 211, 153, 0.32);
      --green-text: #83d5b7;
      --amber-soft: rgba(245, 158, 11, 0.12);
      --amber-border: rgba(251, 191, 36, 0.30);
      --amber-text: #dfbb76;
      --red-soft: rgba(239, 68, 68, 0.12);
      --red-border: rgba(248, 113, 113, 0.32);
      --red-text: #e29b9b;
      --shadow: 0 20px 48px rgba(0, 0, 0, 0.56), 0 0 0 1px rgba(255, 255, 255, 0.05);
      --dd-shadow: 0 14px 32px rgba(0, 0, 0, 0.62);
      --sb-thumb: rgba(148, 163, 184, 0.25);
      --sb-thumb-hover: rgba(91, 158, 247, 0.52);
    }

    /* ── Minimal Pill Mode (kept compact & clean) ── */
    .pill-wrap {
      position: relative;
      display: inline-flex;
      flex-direction: column;
      align-items: flex-end;
    }
    .pill {
      display: inline-flex; align-items: center; gap: 6px;
      height: 32px; padding: 0 6px 0 11px; border-radius: 999px;
      background: var(--bg-head); border: 1px solid var(--border);
      color: var(--text); font-size: 12px; font-weight: 500;
      box-shadow: 0 8px 24px rgba(0,0,0,.32); cursor: pointer; user-select: none;
      touch-action: none;
    }
    .pill-label { white-space: nowrap; padding-right: 1px; }
    .pill-sep { width: 1px; height: 14px; background: var(--border-soft); flex-shrink: 0; }
    .pill-act {
      height: 22px; padding: 0 8px; border-radius: 999px;
      border: 1px solid var(--border); background: var(--bg-subtle);
      color: var(--text-sec); font-size: 10.5px; font-weight: 500;
      cursor: pointer; white-space: nowrap; flex-shrink: 0;
      transition: all .12s ease;
    }
    .pill-act:hover:not(:disabled) {
      border-color: var(--accent-border); background: var(--accent-soft); color: var(--accent-text);
    }
    .pill-act.apply.ready {
      border-color: var(--green-border); background: var(--green-soft); color: var(--green-text);
    }
    .pill-act.apply.done {
      border-color: var(--border); background: var(--bg-subtle); color: var(--green-text); opacity: .88;
    }
    .pill-act.apply.err {
      border-color: var(--red-border); background: var(--red-soft); color: var(--red-text);
    }
    .pill-act.apply:hover:not(:disabled) {
      border-color: var(--green); background: var(--green); color: #fff;
    }
    .pill-act.apply.err:hover:not(:disabled) {
      border-color: var(--red-text); background: var(--red-text); color: #fff;
    }
    .pill-act.run.ok {
      border-color: var(--green-border); background: var(--green-soft); color: var(--green-text);
    }
    .pill-act.run.err {
      border-color: var(--red-border); background: var(--red-soft); color: var(--red-text);
    }
    .pill-act.run:hover:not(:disabled) {
      border-color: var(--accent-border); background: var(--accent-soft); color: var(--accent-text);
    }
    .pill-act.usage {
      font-family: var(--mono-font, Consolas, monospace);
      font-size: 10px; padding: 0 7px;
    }
    .pill-act.usage.ok {
      border-color: var(--green-border); background: var(--green-soft); color: var(--green-text);
    }
    .pill-act.usage.warn {
      border-color: var(--amber-border); background: var(--amber-soft); color: var(--amber-text);
    }
    .pill-act.usage.err {
      border-color: var(--red-border); background: var(--red-soft); color: var(--red-text);
    }
    .pill-act:disabled { opacity: .55; cursor: wait; }
    .mini-status {
      position: absolute; top: calc(100% + 5px); right: 0; max-width: 290px;
      padding: 4px 9px; border-radius: 7px;
      background: var(--bg-head); border: 1px solid var(--border);
      color: var(--accent-text); font-size: 10.5px; font-weight: 600; line-height: 1.3;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      box-shadow: 0 8px 20px rgba(0,0,0,.28); pointer-events: none;
    }
    .mini-status[hidden] { display: none; }
    .mini-status.ok { border-color: var(--green-border); background: var(--green-soft); color: var(--green-text); }
    .mini-status.err { border-color: var(--red-border); background: var(--red-soft); color: var(--red-text); }
    .pill-proj-btn {
      display: inline-flex; align-items: center; gap: 4px;
      height: 22px; padding: 0 7px 0 6px; border-radius: 999px;
      cursor: pointer; transition: background .12s ease, color .12s ease;
    }
    .pill-proj-btn:hover, .pill-proj-btn.open {
      background: var(--bg-hover); color: var(--text);
    }
    .pill-chev { font-size: 9.5px; color: var(--text-muted); line-height: 1; }
    .pill-act.sync.active {
      border-color: var(--accent-border); background: var(--accent-soft); color: var(--accent-text);
    }
    .pill-act.icon,
    .pill-act.expand {
      width: 22px; padding: 0;
      display: inline-flex; align-items: center; justify-content: center;
    }
    .pill-act.icon svg,
    .pill-act.expand svg { width: 11px; height: 11px; display: block; pointer-events: none; }
    .pill-act.grab svg { width: 14px; height: 14px; }
    .proj-dd.mini-proj-dd {
      top: calc(100% + 5px); left: auto; right: 0;
      width: 270px; max-width: calc(100vw - 24px);
    }
    .proj-dd.mini-proj-dd.align-left { left: 0; right: auto; }
    .pill:hover { border-color: var(--accent-border); background: var(--bg-subtle); }
    .pill.watching { border-color: var(--green-border); }
    .pill.pending { border-color: var(--amber-border); background: var(--amber-soft); color: var(--amber-text); }
    .pill.dragging { opacity: .85; cursor: move; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--text-muted); flex-shrink: 0; }
    .dot.ok { background: #1ea377; }
    .dot.err { background: #d65c5c; }

    /* ── Full Window Panel ── */
    .panel {
      width: var(--panel-width, 420px); max-width: calc(100vw - 24px); max-height: calc(100vh - 76px);
      display: flex; flex-direction: column;
      background: var(--bg-panel); border: 1px solid var(--border);
      border-radius: 14px; color: var(--text); font-size: var(--ui-size, 12px); font-weight: 400;
      box-shadow: var(--shadow); overflow: hidden;
    }
    .head {
      display: flex; align-items: center; gap: 8px;
      padding: 10px 12px; background: var(--bg-head);
      border-bottom: 1px solid var(--border-soft);
      cursor: move; user-select: none; flex-shrink: 0; touch-action: none;
    }
    .title { font-weight: 500; color: var(--text); font-size: calc(var(--ui-size, 12px) + 0.5px); }
    .head-right { margin-left: auto; display: inline-flex; align-items: center; gap: 2px; }
    .tabs {
      display: grid; grid-template-columns: repeat(4, 1fr);
      background: var(--bg-head); border-bottom: 1px solid var(--border-soft);
      padding: 0 8px; gap: 4px; flex-shrink: 0;
    }
    .tab-btn {
      height: 32px; border: none; background: transparent;
      color: var(--text-muted); font-size: 11.5px; font-weight: 500;
      cursor: pointer; border-bottom: 2px solid transparent;
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      transition: color .12s ease, border-color .12s ease;
    }
    .tab-btn:hover { color: var(--text); }
    .tab-btn.active { color: var(--text); border-bottom-color: var(--accent); }
    .tab-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--green); }

    .watch {
      height: 24px; padding: 0 10px; border-radius: 999px;
      border: 1px solid var(--border); background: var(--bg-surface);
      color: var(--text-sec); font-size: 10.5px; font-weight: 500; cursor: pointer;
      transition: all .12s ease;
    }
    .watch.on { border-color: var(--green-border); background: var(--green-soft); color: var(--green-text); }
    .icon-btn {
      width: 26px; height: 26px; border: 1px solid transparent; border-radius: 7px;
      background: transparent; color: var(--text-muted); cursor: pointer; font-size: 13px; line-height: 1;
      display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
      transition: background .12s ease, color .12s ease;
    }
    .icon-btn svg { width: 14px; height: 14px; display: block; pointer-events: none; }
    .icon-btn:hover { background: var(--bg-hover); color: var(--text); }
    .icon-btn.power:hover { background: var(--red-soft); color: var(--red-text); }

    .body {
      padding: 10px 4px 10px 10px; display: flex; flex-direction: column; gap: 9px;
      flex: 1 1 auto; overflow-y: auto; overflow-x: hidden; scrollbar-gutter: stable; min-height: 0;
    }
    .row { display: flex; align-items: center; gap: 6px; position: relative; }

    /* Grouped section card (overflow visible so popovers never clip) */
    .sec-card {
      background: var(--bg-card); border: 1px solid var(--border-soft);
      border-radius: 10px; padding: 9px 10px;
      display: flex; flex-direction: column; gap: 7px;
      overflow: visible;
    }
    .sec-card.ws-card { padding: 6px; gap: 6px; }
    .sec-head {
      display: flex; align-items: center; justify-content: space-between;
      gap: 6px; min-height: 20px;
    }
    .sec-title {
      font-size: 10px; font-weight: 500; letter-spacing: .05em;
      text-transform: uppercase; color: var(--text-muted);
      display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
    }
    .sec-hint {
      font-size: 10px; font-weight: 400; text-transform: none;
      letter-spacing: 0; color: var(--text-ph);
    }
    .sec-count {
      font-family: var(--mono-font, Consolas, monospace); font-size: 10px; font-weight: 400;
      text-transform: none; letter-spacing: 0; color: var(--text-sec);
      background: var(--bg-subtle); border: 1px solid var(--border-soft);
      padding: 1px 6px; border-radius: 999px;
    }
    .sec-actions { display: inline-flex; align-items: center; gap: 4px; flex-wrap: nowrap; }

    .panel-wrap {
      position: relative;
      display: inline-flex;
      flex-direction: column;
    }
    .panel-foot {
      position: absolute;
      left: 0; right: 0;
      top: calc(100% + 6px);
      z-index: 45;
      padding: 0;
      background: var(--bg-head);
      border-radius: 9px;
      box-shadow: var(--dd-shadow);
      pointer-events: none;
      display: flex;
      flex-direction: column;
    }
    .panel-foot.flip-top {
      top: auto;
      bottom: calc(100% + 6px);
    }
    .panel-foot[hidden] { display: none !important; }
    .panel-foot .status {
      padding: 5px 10px;
      border-radius: 9px;
      word-break: break-word;
    }

    select, input[type="text"], textarea {
      background: var(--bg-surface); border: 1px solid var(--border);
      border-radius: 7px; color: var(--text); font-size: 11.5px; outline: none;
      transition: border-color .12s ease, background .12s ease;
    }
    select:focus, input[type="text"]:focus, textarea:focus { border-color: var(--accent); }
    select { flex: 1; min-width: 0; height: 28px; padding: 0 7px; cursor: pointer; }
    .mode-sel { flex: 0 0 82px; }
    input[type="text"] { flex: 1; min-width: 0; height: 28px; padding: 0 8px; }
    textarea {
      width: 100%; padding: 7px 9px; resize: vertical;
      font-family: var(--mono-font, 'Cascadia Mono', Consolas, monospace);
      font-size: calc(var(--ui-size, 12px) - 0.5px); line-height: 1.45;
    }
    textarea.task-ta {
      font-family: var(--ui-font, Inter, 'Segoe UI', system-ui, sans-serif);
      font-size: calc(var(--ui-size, 12px) - 0.5px); min-height: 46px;
    }
    textarea::placeholder, input::placeholder { color: var(--text-ph); }

    .search-wrap {
      position: relative; flex: 1; min-width: 0;
      display: flex; align-items: center; height: 28px;
      padding: 0 7px 0 8px; gap: 6px; border-radius: 7px;
      background: var(--bg-surface); border: 1px solid var(--border);
      transition: border-color .12s ease;
    }
    .search-wrap:hover { border-color: var(--text-ph); }
    .search-wrap:focus-within { border-color: var(--accent); }
    .proj-dd .search-wrap, .mp-dd .search-wrap {
      height: 28px; padding: 0 6px 2px; gap: 7px;
      border: none; border-bottom: 1px solid var(--border-soft);
      border-radius: 0; background: transparent;
    }
    .proj-dd .search-wrap:focus-within, .mp-dd .search-wrap:focus-within {
      border-bottom-color: var(--accent);
    }
    .search-ico {
      width: 13px; height: 13px; color: var(--text-muted); flex-shrink: 0;
      display: inline-flex; align-items: center; justify-content: center; pointer-events: none;
    }
    .search-ico svg { width: 13px; height: 13px; display: block; }
    .search-wrap input[type="text"],
    .search-wrap input[type="text"]:focus,
    .search-wrap input[type="text"]:hover {
      flex: 1; min-width: 0; height: 100%;
      padding: 0 !important; margin: 0 !important;
      border: none !important; border-radius: 0 !important;
      background: transparent !important; box-shadow: none !important; outline: none !important;
      color: var(--text); font-size: 11.5px;
    }
    .search-clear {
      width: 16px; height: 16px; padding: 0; border: none; border-radius: 4px;
      background: transparent; color: var(--text-muted); font-size: 13px; line-height: 1;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0;
    }
    .search-clear[hidden] { display: none; }
    .search-clear:hover { color: var(--text); background: var(--bg-hover); }

    .proj-wrap { position: relative; flex: 1; min-width: 0; }
    .proj-btn {
      width: 100%; height: 29px; padding: 0 9px; border-radius: 7px;
      border: 1px solid var(--border); background: var(--bg-surface);
      color: var(--text); font-size: 12px; font-weight: 500;
      display: flex; align-items: center; justify-content: space-between; gap: 6px;
      cursor: pointer; text-align: left; transition: all .12s ease;
    }
    .proj-btn:hover { border-color: var(--text-ph); background: var(--bg-subtle); }
    .proj-btn.open { border-color: var(--accent); }
    .proj-btn-lbl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
    .proj-btn-chev { color: var(--text-muted); font-size: 10px; flex-shrink: 0; }
    .star { color: #d99b1a; margin-right: 4px; }
    .proj-dd {
      position: absolute; left: 0; right: 0; top: calc(100% + 4px); z-index: 30;
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: 10px; padding: 5px; box-shadow: var(--dd-shadow);
      display: flex; flex-direction: column; gap: 4px;
    }
    .proj-dd-list { max-height: 195px; overflow-y: auto; overflow-x: hidden; scrollbar-gutter: stable; display: flex; flex-direction: column; gap: 1px; }
    .proj-dd-item {
      width: 100%; border: none; border-radius: 6px; background: transparent;
      color: var(--text-sec); font-size: 11.5px; font-weight: 400; padding: 6px 8px;
      display: flex; align-items: center; justify-content: space-between; gap: 6px;
      text-align: left; cursor: pointer;
    }
    .proj-dd-item:hover, .proj-dd-item.kb { background: var(--bg-hover); color: var(--text); }
    .proj-dd-item.active { background: var(--bg-active); color: var(--accent-text); font-weight: 500; }
    .proj-dd-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
    .proj-dd-chk { color: var(--green); font-size: 11px; flex-shrink: 0; }

    .seg {
      display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 3px;
      padding: 3px; border-radius: 9px; background: var(--bg-tabs);
      border: 1px solid var(--border-soft);
    }
    .seg-btn {
      height: 25px; border: none; border-radius: 6px;
      background: transparent; color: var(--text-muted); font-size: 11px; font-weight: 500;
      cursor: pointer; transition: all .12s ease;
    }
    .seg-btn:hover { color: var(--text); }
    .seg-btn.active {
      background: var(--bg-card); color: var(--text);
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.14);
    }

    .btns { display: flex; flex-wrap: wrap; gap: 5px; }
    .btn {
      height: 27px; padding: 0 10px; border-radius: 7px;
      border: 1px solid var(--border); background: var(--bg-surface);
      color: var(--text-sec); font-size: 11px; font-weight: 500; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center; gap: 4px;
      transition: all .12s ease;
    }
    .btn.xs { height: 22px; padding: 0 7px; font-size: 10px; border-radius: 5px; }
    .btn.xs.active { color: var(--amber-text); background: var(--amber-soft); border-color: var(--amber-border); }
    .btn:hover:not(:disabled) { border-color: var(--text-ph); background: var(--bg-subtle); color: var(--text); }
    .btn:disabled { opacity: .5; cursor: wait; }
    .btn.primary { border-color: var(--green); background: var(--green); color: #eef4f1; }
    .btn.primary:hover:not(:disabled) { background: var(--green-hover); border-color: var(--green-hover); color: #eef4f1; }
    .btn.accent {
      border-color: var(--accent-border); background: var(--accent-soft); color: var(--accent-text);
    }
    .btn.accent:hover:not(:disabled) {
      border-color: var(--accent); background: var(--accent); color: #eef3fa;
    }

    .cm-prep-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
    .cm-prep-actions .btn { height: 31px; font-size: 11.5px; }

    .sync-pill, .md-pill, .star-pill {
      height: 28px; border-radius: 7px; border: 1px solid var(--border);
      background: var(--bg-surface); color: var(--text-muted);
      font-size: 10.5px; font-weight: 500; cursor: pointer; flex-shrink: 0; user-select: none;
      transition: all .12s ease;
    }
    .sync-pill { padding: 0 9px; height: 29px; }
    .md-pill { padding: 0 8px; height: 28px; font-size: 10px; border-radius: 7px; letter-spacing: .04em; }
    .star-pill { padding: 0 8px; font-size: 11.5px; line-height: 1; }
    .sync-pill:hover, .md-pill:hover { border-color: var(--accent-border); color: var(--text); }
    .sync-pill.active { color: var(--accent-text); background: var(--accent-soft); border-color: var(--accent-border); }
    .md-pill.active { color: var(--green-text); background: var(--green-soft); border-color: var(--green-border); }
    .star-pill:hover { border-color: var(--amber-border); color: var(--amber-text); }
    .star-pill.active { color: var(--amber-text); background: var(--amber-soft); border-color: var(--amber-border); }

    .cm-meta { font-size: 10px; color: var(--text-muted); white-space: nowrap; }
    .cm-tok-pill {
      display: inline-flex; align-items: center; height: 21px;
      font-family: var(--mono-font, Consolas, monospace); font-size: 10px; font-weight: 500;
      padding: 0 7px; border-radius: 999px; white-space: nowrap; flex-shrink: 0;
      color: var(--green-text); background: var(--green-soft); border: 1px solid var(--green-border);
    }
    .cm-tok-pill.empty { color: var(--text-muted); background: var(--bg-subtle); border-color: var(--border-soft); }
    .cm-tok-pill.mid { color: var(--amber-text); background: var(--amber-soft); border: 1px solid var(--amber-border); }
    .cm-tok-pill.high { color: var(--red-text); background: var(--red-soft); border: 1px solid var(--red-border); }

    .cm-ext-row { gap: 6px; min-width: 0; align-items: flex-start; padding-top: 1px; }
    .cm-ext-row[hidden] { display: none; }
    .cm-ext-strip {
      flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 4px;
      overflow: visible;
    }
    .cm-ext-pill {
      display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
      height: 21px; padding: 0 7px; border-radius: 6px;
      border: 1px solid var(--border-soft); background: var(--bg-surface);
      color: var(--text-sec); font-family: var(--mono-font, Consolas, monospace); font-size: 10px; font-weight: 500;
      cursor: pointer; white-space: nowrap; user-select: none;
      transition: all .12s ease;
    }
    .cm-ext-pill:hover:not(:disabled) { border-color: var(--border); color: var(--text); background: var(--bg-subtle); }
    .cm-ext-pill.all { border-color: var(--accent-border); background: var(--accent-soft); color: var(--accent-text); }
    .cm-ext-pill.partial { border-color: var(--amber-border); background: var(--amber-soft); color: var(--amber-text); }
    .cm-ext-pill.cm-ext-more {
      border-style: dashed; border-color: var(--border); background: transparent;
      color: var(--text-muted); font-family: var(--ui-font, sans-serif); font-weight: 500;
    }
    .cm-ext-pill.cm-ext-more:hover { color: var(--text); border-color: var(--accent-border); background: var(--accent-soft); }
    .cm-ext-pill:disabled { opacity: .45; cursor: not-allowed; }
    .cm-ext-cnt { font-size: 9px; opacity: .75; font-variant-numeric: tabular-nums; }

    .cm-giant-wrap {
      display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
    }
    .giant-pill {
      height: 28px; padding: 0 8px; border-radius: 7px;
      border: 1px solid var(--border); background: var(--bg-surface);
      color: var(--text-muted); font-size: 10px; font-weight: 500; cursor: pointer; flex-shrink: 0;
      transition: all .12s ease;
    }
    .giant-pill:hover { border-color: var(--text-ph); color: var(--text); }
    .giant-pill.active { color: var(--green-text); background: var(--green-soft); border-color: var(--green-border); }
    .cm-max-tok-wrap {
      display: inline-flex; align-items: center; gap: 2px; height: 28px; padding: 0 6px;
      border-radius: 7px; background: var(--bg-surface); border: 1px solid var(--border);
      color: var(--text-muted); font-size: 10px;
    }
    .cm-max-tok-wrap:focus-within { border-color: var(--accent); }
    .cm-max-tok-wrap input {
      width: 34px; height: 100%; padding: 0; border: none; outline: none; background: transparent;
      color: var(--text); font-family: var(--mono-font, Consolas, monospace); font-size: 10.5px; text-align: right;
    }
    .cm-giant-skipped { color: var(--amber-text); font-weight: 500; font-size: 10px; }

    /* Clean, crisp flat file list (zero faux-bold glow) */
    .cm-files {
      max-height: var(--files-max-h, 196px); overflow-y: auto; overflow-x: hidden; scrollbar-gutter: stable;
      border: 1px solid var(--border-soft); border-radius: 8px;
      background: var(--bg-surface); padding: 2px 0;
      display: flex; flex-direction: column;
    }
    .cm-file-row {
      display: flex; align-items: center; gap: 7px;
      padding: 5px 4px 5px 9px; cursor: pointer;
      font-family: var(--file-font, var(--ui-font, sans-serif));
      font-size: calc(var(--ui-size, 12px) - 0.5px);
      font-weight: var(--file-weight, 400);
      line-height: 1.35; color: var(--text-sec);
      border-bottom: 1px solid var(--border-soft);
      transition: background .1s ease;
    }
    .cm-file-row:last-child { border-bottom: none; }
    .cm-file-row:hover { background: var(--bg-hover); color: var(--text); }
    .cm-file-row.checked {
      background: var(--bg-active); color: var(--text);
      box-shadow: inset 2px 0 0 var(--accent);
    }
    .cm-file-row.giant-skipped { opacity: .48; cursor: not-allowed; }
    .cm-file-row input {
      margin: 0; width: 13px; height: 13px;
      accent-color: var(--accent); cursor: pointer; flex-shrink: 0;
    }
    .cm-file-path {
      flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      letter-spacing: 0;
    }
    .cm-file-dir { color: var(--text-muted); font-weight: 400; }
    .cm-file-name { color: var(--text); font-weight: var(--file-weight, 400); }
    .cm-file-tok {
      min-width: 38px; text-align: right;
      font-family: var(--mono-font, Consolas, monospace);
      font-size: 10px; font-weight: 400; color: var(--text-muted);
      flex-shrink: 0; font-variant-numeric: tabular-nums; white-space: nowrap;
    }
    .cm-file-tok.mid { color: var(--amber-text); }
    .cm-file-tok.high { color: var(--red-text); }
    .cm-file-ext {
      min-width: 30px; text-align: center;
      font-family: var(--mono-font, Consolas, monospace);
      font-size: 9.5px; font-weight: 500;
      color: var(--text-muted); background: var(--bg-subtle);
      padding: 1px 5px; border-radius: 4px;
      flex-shrink: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      text-transform: lowercase;
    }

    /* Settings tab controls */
    .set-row {
      display: flex; align-items: center; justify-content: space-between;
      gap: 10px; min-height: 28px; position: relative;
    }
    .set-lbl {
      font-size: 11px; color: var(--text-sec); font-weight: 400;
      white-space: nowrap; flex-shrink: 0;
    }
    .set-seg {
      display: inline-flex; padding: 2px; border-radius: 7px;
      background: var(--bg-tabs); border: 1px solid var(--border-soft); gap: 2px;
    }
    .set-seg-btn {
      height: 22px; padding: 0 8px; border: none; border-radius: 5px;
      background: transparent; color: var(--text-muted);
      font-size: 10.5px; font-weight: 500; cursor: pointer; white-space: nowrap;
    }
    .set-seg-btn:hover { color: var(--text); }
    .set-seg-btn.active {
      background: var(--bg-card); color: var(--text);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
    }
    .set-range-wrap {
      display: inline-flex; align-items: center; gap: 7px; flex: 1; justify-content: flex-end; min-width: 0;
    }
    .set-range {
      flex: 1; max-width: 150px; height: 4px; accent-color: var(--accent); cursor: pointer;
    }
    .set-val {
      font-family: var(--mono-font, Consolas, monospace);
      font-size: 10.5px; color: var(--text-sec); min-width: 38px; text-align: right;
    }
    .font-wrap { position: relative; flex: 1; min-width: 0; max-width: 230px; }
    .font-dd {
      position: absolute; left: auto; right: 0; top: calc(100% + 4px); z-index: 40;
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: 10px; padding: 5px; box-shadow: var(--dd-shadow);
      display: flex; flex-direction: column; gap: 4px; min-width: 220px; width: 100%;
    }
    .font-dd-list { max-height: 195px; overflow-y: auto; overflow-x: hidden; scrollbar-gutter: stable; display: flex; flex-direction: column; gap: 1px; }
    .set-preview {
      border: 1px solid var(--border-soft); border-radius: 8px;
      background: var(--bg-surface); overflow: hidden;
    }
    .set-preview-code {
      padding: 6px 9px; border-top: 1px solid var(--border-soft);
      font-family: var(--mono-font, Consolas, monospace);
      font-size: calc(var(--ui-size, 12px) - 0.5px);
      color: var(--text-sec); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .cm-file-ext.empty { background: transparent; padding: 0; min-width: 0; }
    .cm-skip-tag {
      font-size: 8.5px; font-weight: 700; padding: 1px 4px; border-radius: 3px; flex-shrink: 0;
      color: var(--amber-text); background: var(--amber-soft); border: 1px solid var(--amber-border);
    }
    .cm-empty { padding: 18px 10px; text-align: center; color: var(--text-muted); font-size: 11px; }

    .cm-excl-box {
      padding: 7px; border-radius: 8px; background: var(--bg-surface);
      border: 1px solid var(--border-soft); display: flex; flex-direction: column; gap: 6px;
    }
    .cm-tags { display: flex; flex-wrap: wrap; gap: 4px; max-height: 64px; overflow-y: auto; overflow-x: hidden; scrollbar-gutter: stable; }
    .cm-tag {
      display: inline-flex; align-items: center; gap: 4px;
      font-family: Consolas, monospace; font-size: 10px; color: var(--text-sec);
      background: var(--bg-subtle); border: 1px solid var(--border-soft); border-radius: 5px; padding: 2px 6px;
    }
    .cm-tag button { border: none; background: transparent; color: var(--text-muted); cursor: pointer; padding: 0; font-size: 11px; line-height: 1; }
    .cm-tag button:hover { color: var(--red-text); }

    /* Provider + full-width non-clipping Model dropdown */
    .cm-suggest-row { position: relative; gap: 5px; }
    .prov-wrap { position: relative; flex: 0 0 92px; }
    .mp-wrap { position: static; flex: 1; min-width: 0; }
    .mp-btn {
      width: 100%; height: 28px; padding: 0 8px; border-radius: 7px;
      border: 1px solid var(--border); background: var(--bg-surface);
      color: var(--text); font-size: 11px; font-weight: 500;
      display: flex; align-items: center; gap: 5px; cursor: pointer; text-align: left;
      transition: all .12s ease;
    }
    .mp-btn:hover, .mp-btn.open { border-color: var(--accent); background: var(--bg-subtle); }
    .mp-btn-lbl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mp-ico { width: 13px; height: 13px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; color: var(--text-muted); }
    .mp-ico svg { width: 13px; height: 13px; display: block; }
    .mp-ico.fav { color: #d99b1a; }
    .mp-ico.gemini { color: #8b5cf6; }
    .mp-ico.codex { color: #38bdf8; }
    .mp-ico.pi { color: #d946ef; }
    .mp-ico.kiro { color: #a78bfa; }
    .mp-ico.ollama { color: #34d399; }
    .mp-ico.live { color: #10b981; }
    .prov-dd {
      position: absolute; left: 0; bottom: calc(100% + 5px); z-index: 36;
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: 10px; padding: 4px; box-shadow: var(--dd-shadow);
      display: flex; flex-direction: column; gap: 2px; min-width: 162px;
    }
    .prov-sep { height: 1px; background: var(--border-soft); margin: 2px 4px; }
    .mp-dd {
      position: absolute; left: 0; right: 0; width: auto; bottom: calc(100% + 5px); z-index: 35;
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: 10px; padding: 5px 6px 6px; box-shadow: var(--dd-shadow);
      display: flex; flex-direction: column; gap: 5px;
    }
    .mp-list { max-height: 195px; overflow-y: auto; overflow-x: hidden; scrollbar-gutter: stable; display: flex; flex-direction: column; gap: 1px; }
    .mp-item {
      width: 100%; border: none; border-radius: 6px; background: transparent;
      color: var(--text-sec); font-size: 11px; padding: 6px 8px;
      display: flex; align-items: center; gap: 6px; text-align: left; cursor: pointer;
    }
    .mp-item:hover, .mp-item.kb { background: var(--bg-hover); color: var(--text); }
    .mp-item.active { background: var(--bg-active); color: var(--accent-text); font-weight: 600; }
    .mp-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mp-count { font-size: 9.5px; color: var(--text-muted); margin-left: auto; flex-shrink: 0; }
    .mp-prov-tag {
      font-size: 9.5px; color: var(--text-muted); background: var(--bg-subtle);
      border: 1px solid var(--border-soft); padding: 0 5px; border-radius: 4px; flex-shrink: 0;
    }

    .chk-lbl { display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; color: var(--text-sec); cursor: pointer; white-space: nowrap; user-select: none; }
    .chk-lbl input { margin: 0; accent-color: var(--accent); }

    .cm-ok-banner {
      border-radius: 8px; background: var(--green-soft);
      border: 1px solid var(--green-border); overflow: hidden;
    }
    .cm-ok-banner summary {
      list-style: none; cursor: pointer; display: flex; align-items: center; gap: 7px;
      padding: 7px 10px; font-size: 11px; font-weight: 600; color: var(--green-text); user-select: none;
    }
    .cm-ok-banner summary::-webkit-details-marker { display: none; }
    .cm-ok-hint { margin-left: auto; font-size: 9.5px; font-weight: 500; opacity: .78; }
    .cm-ok-list {
      border-top: 1px solid var(--green-border); padding: 6px 2px 6px 8px;
      display: flex; flex-direction: column; gap: 3px; max-height: 115px; overflow-y: auto; overflow-x: hidden; scrollbar-gutter: stable;
      background: var(--bg-surface);
    }
    .cm-ok-sub { display: flex; align-items: center; gap: 6px; font-family: Consolas, monospace; font-size: 10px; color: var(--text-sec); }

    .cm-res-list {
      max-height: 150px; overflow-y: auto; overflow-x: hidden; scrollbar-gutter: stable; display: flex; flex-direction: column; gap: 4px;
    }
    .cm-res-row {
      display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 6px; font-size: 10.5px;
      font-family: var(--mono-font, Consolas, monospace); background: var(--bg-surface); border: 1px solid var(--border-soft);
    }
    .cm-res-row.ok { border-color: var(--green-border); background: var(--green-soft); color: var(--green-text); }
    .cm-res-row.err { border-color: var(--red-border); background: var(--red-soft); color: var(--red-text); flex-direction: column; align-items: flex-start; gap: 3px; }
    .cm-res-mode { font-size: 9px; font-weight: 500; padding: 1px 5px; border-radius: 4px; background: var(--accent-soft); color: var(--accent-text); flex-shrink: 0; }
    .cm-err-pre {
      width: 100%; margin: 3px 0 0; padding: 6px 7px; border-radius: 5px;
      background: var(--bg-surface); border: 1px solid var(--red-border);
      color: var(--text); font-family: var(--mono-font, Consolas, monospace); font-size: 9.5px;
      line-height: 1.4; overflow-x: auto; max-height: 95px; white-space: pre;
    }
    .cm-err-det { width: 100%; }
    .cm-err-det summary { cursor: pointer; color: var(--text-muted); font-size: 9.5px; user-select: none; }
    .cm-err-det summary:hover { color: var(--text); }

    .cm-run-meta { display: flex; align-items: center; gap: 6px; font-size: 10.5px; }
    .cm-run-badge { padding: 1px 7px; border-radius: 999px; font-weight: 500; font-size: 9.5px; font-family: var(--mono-font, Consolas, monospace); }
    .cm-run-badge.ok { color: var(--green-text); background: var(--green-soft); border: 1px solid var(--green-border); }
    .cm-run-badge.err { color: var(--red-text); background: var(--red-soft); border: 1px solid var(--red-border); }
    .cm-run-out {
      margin: 0; padding: 7px 9px; border-radius: 7px; background: var(--bg-surface); border: 1px solid var(--border-soft);
      color: var(--text); font-family: var(--mono-font, Consolas, monospace); font-size: 10.5px; line-height: 1.4;
      max-height: 180px; overflow: auto; white-space: pre-wrap; word-break: break-word;
    }
    .cm-run-out.stderr { border-color: var(--red-border); color: var(--red-text); }

    .approval {
      padding: 9px; border-radius: 9px; background: var(--amber-soft); border: 1px solid var(--amber-border);
      display: flex; flex-direction: column; gap: 6px;
    }
    .approval-title { font-size: 11px; font-weight: 500; color: var(--amber-text); }
    .approval-pre {
      font-family: var(--mono-font, Consolas, monospace); font-size: 10.5px; background: var(--bg-surface);
      border: 1px solid var(--border-soft); border-radius: 6px; padding: 6px 7px;
      max-height: 95px; overflow: auto; white-space: pre-wrap; word-break: break-word; color: var(--text);
    }
    .allow { background: var(--green-soft); border-color: var(--green-border); color: var(--green-text); }
    .all { background: var(--accent-soft); border-color: var(--accent-border); color: var(--accent-text); }
    .deny { background: var(--red-soft); border-color: var(--red-border); color: var(--red-text); }
    .status {
      font-size: 11px; color: var(--text-sec); line-height: 1.3;
      padding: 3px 6px; border-radius: 6px; background: var(--bg-subtle);
      border: 1px solid var(--border-soft);
    }
    .status[hidden] { display: none; }
    .status.ok { color: var(--green-text); background: var(--green-soft); border-color: var(--green-border); }
    .status.err { color: var(--red-text); background: var(--red-soft); border-color: var(--red-border); }
    .logs {
      max-height: 150px; overflow-y: auto; overflow-x: hidden; scrollbar-gutter: stable; display: flex; flex-direction: column; gap: 3px;
    }
    .log {
      display: flex; align-items: center; gap: 6px; padding: 4px 7px; border-radius: 6px;
      background: var(--bg-surface); border: 1px solid var(--border-soft); font-family: var(--mono-font, Consolas, monospace); font-size: 10.5px;
    }
    .log.error, .log.denied { border-color: var(--red-border); color: var(--red-text); }
    .log-name { font-weight: 500; color: var(--text); flex-shrink: 0; }
    .log-args { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-muted); }
    .log-dur { color: var(--green-text); flex-shrink: 0; }
    .usage-hero {
      display: flex; flex-direction: column; gap: 8px;
    }
    .usage-top {
      display: flex; align-items: flex-start; justify-content: space-between; gap: 8px;
    }
    .usage-model-name {
      font-size: 12.5px; font-weight: 600; color: var(--text);
      line-height: 1.25; word-break: break-word;
    }
    .usage-acct {
      font-size: 10px; color: var(--text-muted); margin-top: 2px;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .usage-left-pill {
      font-family: var(--mono-font, Consolas, monospace);
      font-size: 10.5px; font-weight: 600; padding: 2px 8px; border-radius: 999px;
      border: 1px solid var(--green-border); background: var(--green-soft); color: var(--green-text);
      white-space: nowrap; flex-shrink: 0;
    }
    .usage-left-pill.warn { border-color: var(--amber-border); background: var(--amber-soft); color: var(--amber-text); }
    .usage-left-pill.err { border-color: var(--red-border); background: var(--red-soft); color: var(--red-text); }
    .usage-bar-track {
      width: 100%; height: 7px; border-radius: 999px; background: var(--bg-subtle); overflow: hidden;
    }
    .usage-bar-fill {
      height: 100%; border-radius: 999px; background: var(--green); transition: width .25s ease;
    }
    .usage-bar-fill.warn { background: #d97706; }
    .usage-bar-fill.err { background: #dc2626; }
    .usage-meta-row {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      font-size: 10.5px; color: var(--text-sec); flex-wrap: wrap;
    }
    .usage-mono { font-family: var(--mono-font, Consolas, monospace); }
    .usage-ctrls {
      display: flex; align-items: center; gap: 5px; flex-wrap: wrap;
      padding-top: 4px; border-top: 1px solid var(--border-soft);
    }
    .usage-cap-lbl { font-size: 10.5px; color: var(--text-sec); margin-left: auto; }
    .usage-cap-inp {
      width: 54px; height: 24px; padding: 0 6px; border-radius: 6px;
      border: 1px solid var(--border); background: var(--bg-surface); color: var(--text);
      font-family: var(--mono-font, Consolas, monospace); font-size: 11px; outline: none;
    }
    .usage-cap-inp:focus { border-color: var(--accent); }
    .usage-list {
      display: flex; flex-direction: column; gap: 5px; max-height: 190px; overflow-y: auto;
    }
    .usage-row {
      display: flex; flex-direction: column; gap: 4px; padding: 6px 8px;
      border-radius: 8px; background: var(--bg-surface); border: 1px solid var(--border-soft);
    }
    .usage-row.active { border-color: var(--accent-border); }
    .usage-row-top {
      display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11px;
    }
    .usage-row-name {
      font-weight: 500; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .usage-row-val {
      font-family: var(--mono-font, Consolas, monospace); font-size: 10.5px; color: var(--text-sec); flex-shrink: 0;
    }
    .usage-row-del {
      width: 18px; height: 18px; padding: 0; border-radius: 5px;
      border: 1px solid transparent; background: transparent;
      color: var(--text-muted); font-size: 12px; line-height: 1;
      cursor: pointer; flex-shrink: 0;
      display: inline-flex; align-items: center; justify-content: center;
    }
    .usage-row-del:hover {
      background: var(--red-soft); border-color: var(--red-border); color: var(--red-text);
    }
    .usage-note {
      font-size: 10px; line-height: 1.4; color: var(--text-muted);
    }
  `;
  const container = document.createElement('div');
  shadow.appendChild(styleEl);
  shadow.appendChild(container);
  document.documentElement.appendChild(host);

  function applyHostPos() {
    if (!st.pos) {
      host.style.left = 'auto';
      host.style.right = '18px';
      host.style.top = '68px';
      return;
    }
    host.style.right = 'auto';
    host.style.left = Math.max(6, Math.min(window.innerWidth - 90, st.pos.left)) + 'px';
    host.style.top = Math.max(6, Math.min(window.innerHeight - 40, st.pos.top)) + 'px';
  }

  function positionPanelFoot() {
    const footEl = container.querySelector('#ais-foot');
    const panelEl = container.querySelector('.panel');
    if (!footEl || !panelEl || footEl.hidden) return;
    const rect = panelEl.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    footEl.classList.toggle('flip-top', spaceBelow < 46 && spaceAbove > spaceBelow);
  }

  window.addEventListener('resize', () => {
    if (st.pos) applyHostPos();
    positionPanelFoot();
  });

  function bindDrag(el, { allowButtons = false, onClick = null } = {}) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (!allowButtons && e.target.closest('button, select, input')) return;
      const rect = host.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const ox = e.clientX - rect.left;
      const oy = e.clientY - rect.top;
      let moved = false;

      const onMove = (mv) => {
        if (!moved && Math.hypot(mv.clientX - startX, mv.clientY - startY) < 4) return;
        moved = true;
        el.classList.add('dragging');
        st.pos = {
          left: Math.max(6, Math.min(window.innerWidth - 90, mv.clientX - ox)),
          top: Math.max(6, Math.min(window.innerHeight - 40, mv.clientY - oy)),
        };
        applyHostPos();
        positionPanelFoot();
      };
      const onUp = (upEv) => {
        el.classList.remove('dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (moved) {
          el.dataset.justDragged = '1';
          setTimeout(() => { delete el.dataset.justDragged; }, 80);
          savePrefs();
        } else if (typeof onClick === 'function') {
          onClick(upEv);
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  function renderMergerBodyHtml() {
    if (cm.subTab === 'prep') {
      const exclHtml = cm.excludesOpen ? `
        <div class="cm-excl-box">
          <div class="row">
            <input type="text" id="cm-excl-input" placeholder="Add pattern (e.g. tests/ or *.map)" />
            <button type="button" class="btn" id="cm-excl-add">Add</button>
          </div>
          <div class="cm-tags">
            ${cm.excludePatterns.map((p, i) => `<span class="cm-tag">${escHtml(p)}<button type="button" data-cm-rm-ex="${i}">×</button></span>`).join('')}
          </div>
        </div>` : '';

      const providers = cmGetModelProviders();
      if (providers.length && (!cm.selectedProvider || !providers.includes(cm.selectedProvider))) {
        const fromModel = cm.selectedModel ? cmModelProvider(cm.selectedModel) : '';
        cm.selectedProvider = providers.includes(fromModel) ? fromModel : (providers.find((p) => p !== 'fav') || providers[0]);
      }
      const activeProv = cm.selectedProvider || 'gemini';
      const provModels = cmModelsForProvider(activeProv);
      const curModelObj = provModels.find((m) => m.val === cm.selectedModel) || provModels[0] || null;
      const curModelLabel = curModelObj
        ? String(curModelObj.label || curModelObj.val).replace(/\s*\(Codex\)\s*$/i, '').trim()
        : (activeProv === 'fav' ? 'No starred yet' : (cm.models.length ? 'Select model…' : 'Loading…'));

      const searchSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7.5"/><path d="m21 21-4.3-4.3"/></svg>`;
      const provDdHtml = cm.provPickerOpen ? `
        <div class="prov-dd" id="cm-prov-dd">
          ${providers.map((p, idx) => {
            const cnt = cmModelsForProvider(p).length;
            const isCur = p === activeProv;
            const sep = (idx === 0 && p === 'fav' && providers.length > 1) ? `<div class="prov-sep"></div>` : '';
            return `
              <button type="button" class="mp-item ${isCur ? 'active' : ''}" data-pick-prov="${escHtml(p)}">
                <span class="mp-ico ${escHtml(p)}">${cmProviderIcon(p)}</span>
                <span class="mp-name">${escHtml(cmProviderLabel(p))}</span>
                <span class="mp-count">${cnt}</span>
                ${isCur ? '<span class="proj-dd-chk">✓</span>' : ''}
              </button>${sep}`;
          }).join('')}
        </div>` : '';

      const modelDdHtml = cm.modelPickerOpen ? `
        <div class="mp-dd" id="cm-model-dd">
          <div class="search-wrap">
            <span class="search-ico">${searchSvg}</span>
            <input type="text" id="cm-model-search" value="${escHtml(cm.modelSearch)}" placeholder="Search ${escHtml(cmProviderLabel(activeProv))} models…" autocomplete="off" />
          </div>
          <div class="mp-list" id="cm-model-list"></div>
        </div>` : '';

      return `
        <div class="seg">
          <button type="button" class="seg-btn active" data-cm-sub="prep">Prep</button>
          <button type="button" class="seg-btn" data-cm-sub="merge">Merge</button>
          <button type="button" class="seg-btn" data-cm-sub="run">Run</button>
        </div>
        <div class="sec-card">
          <div class="sec-head">
            <span class="sec-title">Files <span class="sec-count" id="cm-file-count">${cm.selected.size}/${cm.files.length}</span></span>
            <div class="sec-actions">
              <button type="button" class="btn xs" id="cm-load-btn">${cm.loadingFiles ? 'Loading…' : 'Load'}</button>
              <button type="button" class="btn xs" id="cm-all-btn" title="Select all visible files">All</button>
              <button type="button" class="btn xs" id="cm-none-btn" title="Clear selection">None</button>
              <button type="button" class="btn xs ${cm.excludesOpen ? 'active' : ''}" id="cm-excl-toggle" title="Exclude patterns">⊘ Excludes</button>
            </div>
          </div>
          <div class="row">
            <div class="search-wrap">
              <span class="search-ico">${searchSvg}</span>
              <input type="text" id="cm-search" value="${escHtml(cm.search)}" placeholder="Filter files…" autocomplete="off" />
              <button type="button" class="search-clear" id="cm-search-clear" title="Clear filter" aria-label="Clear filter" ${cm.search ? '' : 'hidden'}>×</button>
            </div>
            <div class="cm-giant-wrap">
              <button type="button" class="giant-pill ${cm.skipGiantFiles ? 'active' : ''}" id="cm-skip-giant-btn" aria-pressed="${cm.skipGiantFiles ? 'true' : 'false'}" title="Skip files larger than max token limit">Skip</button>
              <div class="cm-max-tok-wrap" title="Maximum tokens per file in thousands (e.g. 100 = 100k tokens)">
                <input type="number" id="cm-max-tok-input" min="1" max="5000" step="10" value="${escHtml(cm.maxFileTokensK)}" />
                <span>k</span>
              </div>
            </div>
          </div>
          ${exclHtml}
          <div class="row cm-ext-row" id="cm-ext-row" ${cm.files.length ? '' : 'hidden'}>
            <span class="cm-tok-pill empty" id="cm-tok-total">~0 tok</span>
            <span class="cm-giant-skipped" id="cm-giant-skipped" hidden></span>
            <div class="cm-ext-strip" id="cm-ext-strip"></div>
          </div>
          <div class="cm-files" id="cm-file-list"></div>
        </div>
        <div class="sec-card">
          <div class="sec-head">
            <span class="sec-title">Task <span class="sec-hint">optional</span></span>
          </div>
          <textarea id="cm-task" class="task-ta" rows="2" placeholder="Describe what you want the AI to build, refactor, or fix…">${escHtml(cm.task)}</textarea>
        </div>
        <div class="sec-card">
          <div class="sec-head">
            <span class="sec-title">AI File Picker</span>
          </div>
          <div class="row cm-suggest-row">
            <div class="prov-wrap" id="cm-prov-wrap">
              <button type="button" class="mp-btn ${cm.provPickerOpen ? 'open' : ''}" id="cm-prov-btn" title="Select AI provider or Starred models">
                <span class="mp-ico ${escHtml(activeProv)}">${cmProviderIcon(activeProv)}</span>
                <span class="mp-btn-lbl">${escHtml(cmProviderLabel(activeProv))}</span>
                <span class="proj-btn-chev">▾</span>
              </button>
              ${provDdHtml}
            </div>
            <button type="button" class="md-pill ${cm.includeMd ? 'active' : ''}" id="cm-inc-md" aria-pressed="${cm.includeMd ? 'true' : 'false'}" title="Click to include project .md docs in AI Suggest">+ MD</button>
            <div class="mp-wrap" id="cm-model-wrap">
              <button type="button" class="mp-btn ${cm.modelPickerOpen ? 'open' : ''}" id="cm-model-btn" title="${escHtml(cm.selectedModel || 'Select model')}">
                <span class="mp-btn-lbl">${escHtml(curModelLabel)}</span>
                <span class="proj-btn-chev">▾</span>
              </button>
              ${modelDdHtml}
            </div>
            <button type="button" class="btn accent" id="cm-suggest-btn" ${cm.suggesting ? 'disabled' : ''} style="padding:0 10px;height:28px;flex-shrink:0;">${cm.suggesting ? '…' : 'Suggest'}</button>
          </div>
        </div>
        <div class="cm-prep-actions">
          <button type="button" class="btn primary" id="cm-inject-btn" ${cm.building ? 'disabled' : ''}>${cm.building ? 'Building…' : 'Inject Prompt'}</button>
          <button type="button" class="btn" id="cm-copy-btn" ${cm.building ? 'disabled' : ''}>Copy Prompt</button>
        </div>`;
    }

    if (cm.subTab === 'run') {
      const rr = cm.runResult;
      const outHtml = rr ? `
        <div class="sec-card">
          <div class="cm-run-meta">
            <span class="cm-run-badge ${rr.ok ? 'ok' : 'err'}">${rr.timed_out ? 'TIMEOUT' : `exit=${rr.exit_code}`}</span>
            <span class="cm-meta">${escHtml(rr.shell || cm.runShell)} · ${rr.duration_ms || 0}ms</span>
            <div class="sec-actions" style="margin-left:auto;">
              <button type="button" class="btn xs" id="cm-run-copy-btn">Copy</button>
              <button type="button" class="btn xs accent" id="cm-run-send-btn">Send to AI</button>
            </div>
          </div>
          ${rr.stdout ? `<pre class="cm-run-out">${escHtml(rr.stdout)}</pre>` : ''}
          ${rr.stderr ? `<pre class="cm-run-out stderr">${escHtml(rr.stderr)}</pre>` : ''}
          ${(!rr.stdout && !rr.stderr) ? `<div class="cm-empty">(no output)</div>` : ''}
        </div>` : '';

      return `
        <div class="seg">
          <button type="button" class="seg-btn" data-cm-sub="prep">Prep</button>
          <button type="button" class="seg-btn" data-cm-sub="merge">Merge</button>
          <button type="button" class="seg-btn active" data-cm-sub="run">Run</button>
        </div>
        <div class="sec-card">
          <div class="sec-head">
            <span class="sec-title">Command</span>
            <select id="cm-run-shell" title="Shell or Browser JS to run command in" style="flex:0 0 118px;height:24px;font-size:11px;">
              <option value="powershell" ${cm.runShell === 'powershell' ? 'selected' : ''}>powershell</option>
              <option value="pwsh" ${cm.runShell === 'pwsh' ? 'selected' : ''}>pwsh</option>
              <option value="cmd" ${cm.runShell === 'cmd' ? 'selected' : ''}>cmd</option>
              <option value="python" ${cm.runShell === 'python' ? 'selected' : ''}>python</option>
              <option value="bash" ${cm.runShell === 'bash' ? 'selected' : ''}>bash</option>
              <option value="browser_js" ${cm.runShell === 'browser_js' ? 'selected' : ''}>browser js</option>
            </select>
          </div>
          <textarea id="cm-run-cmd" rows="4" placeholder="Paste workspace command or browser JS (select 'browser js' or type @diag)… Ctrl+Enter to run">${escHtml(cm.runCommand)}</textarea>
          <div class="row" style="justify-content:space-between;">
            ${rr ? `<button type="button" class="btn" id="cm-run-clear-btn">Clear</button>` : '<span></span>'}
            <div class="btns">
              <button type="button" class="btn" id="cm-run-diag-btn" ${cm.runRunning ? 'disabled' : ''} title="Run built-in AI Studio page diagnostics &amp; copy output (no DevTools needed)">Page Diag</button>
              <button type="button" class="btn accent" id="cm-run-grab-btn" ${cm.runRunning ? 'disabled' : ''} title="Grab ${escHtml(CM_RUN)} command (workspace or js) from latest AI Studio reply, run it &amp; auto-copy output">Grab &amp; Run</button>
              <button type="button" class="btn primary" id="cm-run-btn" ${cm.runRunning ? 'disabled' : ''}>${cm.runRunning ? 'Running…' : '▶ Run'}</button>
            </div>
          </div>
        </div>
        ${outHtml}`;
    }

    const previewHtml = (cm.previewBlocks && !cm.applyResults) ? `
      <div class="sec-card">
        <div class="sec-head">
          <span class="sec-title">Preview <span class="sec-count">${cm.previewBlocks.length}</span></span>
        </div>
        <div class="cm-res-list">
          ${cm.previewBlocks.length
            ? cm.previewBlocks.map((b) => `<div class="cm-res-row"><span class="cm-res-mode">${escHtml(b.mode)}</span><span class="cm-file-path">${escHtml(b.file)}</span></div>`).join('')
            : `<div class="cm-empty">No ${escHtml(CM_FILE)} blocks detected</div>`}
        </div>
      </div>` : '';

    const resultsHtml = cm.applyResults ? (() => {
      if (!cm.applyResults.length) {
        return `<div class="cm-empty">No merge blocks applied.</div>`;
      }
      const okCount = cm.applyResults.filter((r) => r.status === 'ok').length;
      const failed = cm.applyResults.filter((r) => r.status !== 'ok');
      const uniqueFiles = new Set(cm.applyResults.map((r) => r.file)).size;
      if (!failed.length) {
        return `
          <details class="cm-ok-banner">
            <summary>
              <span>✓</span>
              <span>Applied ${okCount} change${okCount === 1 ? '' : 's'} across ${uniqueFiles} file${uniqueFiles === 1 ? '' : 's'}</span>
              <span class="cm-ok-hint">details</span>
            </summary>
            <div class="cm-ok-list">
              ${cm.applyResults.map((r) => `<div class="cm-ok-sub"><span class="cm-res-mode">${escHtml(r.mode || 'ok')}</span><span class="cm-file-path">${escHtml(r.file)}</span></div>`).join('')}
            </div>
          </details>`;
      }
      return `
        <div class="sec-card">
          <div class="sec-head">
            <span class="sec-title">Results</span>
            <div class="sec-actions">
              <button type="button" class="btn xs accent" id="cm-send-errs-btn" title="Send failed patch details &amp; closest lines back to AI Studio">Send to AI</button>
              <button type="button" class="btn xs" id="cm-copy-errs-btn">Copy</button>
            </div>
          </div>
          <div class="cm-res-list">
            ${okCount ? `<div class="cm-res-row ok"><span>✓</span><span>${okCount} change${okCount === 1 ? '' : 's'} applied</span></div>` : ''}
            ${failed.map((r) => `
              <div class="cm-res-row err">
                <div>✕ ${escHtml(r.file)} — ${escHtml(r.message || 'error')}</div>
                ${(r.detail?.closest_match?.context_snippet || r.detail?.anchor_text) ? `
                  <details class="cm-err-det">
                    <summary>${r.detail?.closest_match?.line_number ? `Closest match near line ${r.detail.closest_match.line_number} — view details` : 'View error details'}</summary>
                    ${r.detail?.closest_match?.context_snippet ? `<pre class="cm-err-pre">${escHtml(r.detail.closest_match.context_snippet)}</pre>` : ''}
                    ${r.detail?.anchor_text ? `<pre class="cm-err-pre" style="opacity:.8;">${escHtml(r.detail.anchor_text)}</pre>` : ''}
                  </details>` : ''}
              </div>`
            ).join('')}
          </div>
        </div>`;
    })() : '';

    return `
      <div class="seg">
        <button type="button" class="seg-btn" data-cm-sub="prep">Prep</button>
        <button type="button" class="seg-btn active" data-cm-sub="merge">Merge</button>
        <button type="button" class="seg-btn" data-cm-sub="run">Run</button>
      </div>
      <div class="sec-card">
        <div class="sec-head">
          <span class="sec-title">AI Response</span>
          <div class="sec-actions">
            <button type="button" class="btn xs accent" id="cm-grab-btn" title="Grab latest AI Studio model response automatically">Grab Latest</button>
            <button type="button" class="btn xs" id="cm-paste-btn">Paste</button>
            <button type="button" class="btn xs" id="cm-clear-btn">Clear</button>
          </div>
        </div>
        <textarea id="cm-resp" rows="6" placeholder="Click 'Grab Latest' or paste AI response here…">${escHtml(cm.responseText)}</textarea>
      </div>
      <div class="cm-prep-actions">
        <button type="button" class="btn primary" id="cm-apply-btn" ${cm.applying ? 'disabled' : ''}>${cm.applying ? 'Applying…' : 'Apply Changes'}</button>
        <button type="button" class="btn" id="cm-preview-btn">Preview</button>
      </div>
      ${previewHtml}
      ${resultsHtml}`;
  }

  function renderBridgeBodyHtml() {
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

    return `
      <div class="sec-card">
        <div class="sec-head">
          <span class="sec-title">Workspace Bridge</span>
          <button type="button" class="watch ${st.autoWatch ? 'on' : ''}" id="watch-btn">${st.autoWatch ? 'Auto: ON' : 'Auto: OFF'}</button>
        </div>
        <div class="row" style="justify-content:space-between;">
          <span class="cm-meta" style="font-size:11px;color:var(--text-sec);">Permission mode</span>
          <select id="mode-sel" class="mode-sel" title="Access mode" style="flex:0 0 110px;">
            <option value="ask" ${st.accessMode === 'ask' ? 'selected' : ''}>Ask</option>
            <option value="full" ${st.accessMode === 'full' ? 'selected' : ''}>Full</option>
            <option value="read" ${st.accessMode === 'read' ? 'selected' : ''}>Read</option>
          </select>
        </div>
      </div>
      <div class="sec-card">
        <div class="sec-head">
          <span class="sec-title">Protocol &amp; Actions</span>
        </div>
        <div class="btns">
          <button type="button" class="btn primary" id="inj-sys-btn" title="Insert protocol into AI Studio System Instructions">Inject System</button>
          <button type="button" class="btn accent" id="run-btn" title="Check latest model response for [[TUI_TOOL]] calls">Run Pending</button>
          <button type="button" class="btn" id="inj-prompt-btn" title="Insert protocol into prompt box">Inject Prompt</button>
          <button type="button" class="btn" id="copy-prompt-btn">Copy</button>
          <button type="button" class="btn" id="copy-schema-btn">Schemas</button>
        </div>
      </div>
      ${approvalHtml}
      ${logsHtml ? `<div class="sec-card"><div class="sec-head"><span class="sec-title">Activity Log <span class="sec-count">${st.logs.length}</span></span></div>${logsHtml}</div>` : ''}`;
  }

  function renderUsageBodyHtml() {
    rollUsageDateIfNeeded();
    const accountKeys = Object.keys(usageState.accounts || {});
    const activeAcc = (usageState.viewAccount && usageState.accounts[usageState.viewAccount])
      ? usageState.viewAccount
      : (usageState.detectedAccount || 'default');
    const activeMid = usageState.detectedModelId || '';
    const info = getModelUsageEntry(activeAcc, activeMid);
    const pct = info.cap > 0 ? Math.min(100, Math.round((info.used / info.cap) * 100)) : 0;
    const lvl = info.exhausted || info.left <= 0 ? 'err' : (pct >= 75 ? 'warn' : '');
    const prefix = info.capSource === 'custom' ? '' : '~';
    const resetTxt = formatResetCountdown(getPtResetSecondsRemaining());

    const accObj = usageState.accounts[activeAcc];
    const modelsMap = (accObj && accObj.models) ? accObj.models : {};
    const sortedModels = Object.entries(modelsMap).sort((a, b) => {
      if (a[0] === activeMid) return -1;
      if (b[0] === activeMid) return 1;
      return (Number(b[1]?.today_reqs || 0) - Number(a[1]?.today_reqs || 0)) || String(a[0]).localeCompare(String(b[0]));
    });

    const knownModelIds = Object.keys(modelsMap || {});
    const commonModels = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-helium', 'gemini-hydrogen'];
    const modelSelectionOptions = Array.from(new Set([activeMid, ...knownModelIds, ...commonModels])).filter((m) => m && m !== 'unknown');

    const modelRowsHtml = sortedModels.length ? sortedModels.map(([mid, m]) => {
      const mInfo = getModelUsageEntry(activeAcc, mid);
      const mPct = mInfo.cap > 0 ? Math.min(100, Math.round((mInfo.used / mInfo.cap) * 100)) : 0;
      const mLvl = mInfo.exhausted || mInfo.left <= 0 ? 'err' : (mPct >= 75 ? 'warn' : '');
      const mPref = mInfo.capSource === 'custom' ? '' : '~';
      const tokStr = (mInfo.inTokens + mInfo.outTokens) > 0 ? ` · ~${fmtUsageTok(mInfo.inTokens + mInfo.outTokens)} tok` : '';
      return `
        <div class="usage-row ${mid === activeMid ? 'active' : ''}">
          <div class="usage-row-top">
            <span class="usage-row-name" title="${escHtml(mid)}">${escHtml(mInfo.label)}</span>
            <span class="usage-row-val">${mInfo.used}/${mPref}${mInfo.cap}${mInfo.exhausted ? ' · LIMIT' : tokStr}</span>
            <button type="button" class="usage-row-del" data-usage-del-model="${escHtml(mid)}" title="Remove ${escHtml(mInfo.label)} entry" aria-label="Remove ${escHtml(mInfo.label)} entry">×</button>
          </div>
          <div class="usage-bar-track"><div class="usage-bar-fill ${mLvl}" style="width:${mInfo.exhausted ? 100 : mPct}%"></div></div>
        </div>`;
    }).join('') : `<div class="cm-empty">Send a prompt in AI Studio to start tracking today's model usage.</div>`;

    const accountOptions = Array.from(new Set([activeAcc, ...accountKeys])).filter(Boolean);
    const accSelectHtml = accountOptions.length > 1 ? `
      <select id="usage-acc-sel" class="mode-sel" style="flex:0 0 auto;max-width:175px;height:22px;font-size:10.5px;">
        ${accountOptions.map((a) => `<option value="${escHtml(a)}" ${a === activeAcc ? 'selected' : ''}>${escHtml(a)}</option>`).join('')}
      </select>` : `<span class="sec-hint">${escHtml(activeAcc)}</span>`;

    return `
      <div class="sec-card">
        <div class="sec-head">
          <span class="sec-title">Current Model Today</span>
          <select id="usage-model-sel" class="mode-sel" style="flex:0 1 185px;max-width:185px;height:24px;font-size:11px;" title="Select active tracked model">
            ${modelSelectionOptions.map((mId) => {
              const mInf = getModelUsageEntry(activeAcc, mId);
              return `<option value="${escHtml(mId)}" ${mId === activeMid ? 'selected' : ''}>${escHtml(mInf.label)}</option>`;
            }).join('')}
            <option value="__custom__" ${!modelSelectionOptions.includes(activeMid) ? 'selected' : ''}>+ Add model…</option>
          </select>
        </div>
        <div class="usage-hero">
          <div class="usage-top">
            <div style="min-width:0;">
              <div class="usage-model-name">${escHtml(info.label || 'Open a chat to detect model')}</div>
              <div class="usage-acct" title="${escHtml(activeAcc)}">Account: ${escHtml(activeAcc)} · PT ${escHtml(usageState.date || getPtDateString())}</div>
            </div>
            <span class="usage-left-pill ${lvl}">
              ${!activeMid ? 'No model' : (info.exhausted ? 'Limit reached' : `${prefix}${info.left} left`)}
            </span>
          </div>
          <div class="usage-bar-track">
            <div class="usage-bar-fill ${lvl}" style="width:${info.exhausted ? 100 : pct}%"></div>
          </div>
          <div class="usage-meta-row">
            <span class="usage-mono"><strong>${info.used}</strong> / ${prefix}${info.cap} turns${info.capSource === 'learned' ? ' (learned)' : ''}</span>
            <span>Resets in <strong>${escHtml(resetTxt)}</strong></span>
          </div>
          <div class="usage-meta-row">
            <span>Tokens today: <strong class="usage-mono">~${fmtUsageTok(info.inTokens)}</strong> in · <strong class="usage-mono">~${fmtUsageTok(info.outTokens)}</strong> out</span>
            <span>All-time: <strong class="usage-mono">${info.totalReqs}</strong></span>
          </div>
          ${activeMid ? `
          <div class="usage-ctrls">
            <button type="button" class="btn xs" id="usage-dec-btn" title="Subtract 1 from today's count">−1</button>
            <button type="button" class="btn xs" id="usage-inc-btn" title="Add 1 to today's count">+1</button>
            <button type="button" class="btn xs" id="usage-reset-btn" title="Reset today's count for this model">Reset</button>
            ${info.exhausted ? `<button type="button" class="btn xs primary" id="usage-unmark-btn">Clear Limit</button>` : ''}
            <span class="usage-cap-lbl">Cap</span>
            <input type="number" class="usage-cap-inp" id="usage-cap-input" min="1" max="5000" value="${escHtml(info.cap)}" title="Estimated daily request limit for ${escHtml(info.label)}" />
            <button type="button" class="btn xs accent" id="usage-cap-save">Save</button>
          </div>` : ''}
        </div>
      </div>

      <div class="sec-card">
        <div class="sec-head">
          <span class="sec-title">Models Today</span>
          ${accSelectHtml}
        </div>
        <div class="usage-list">${modelRowsHtml}</div>
      </div>

      <div class="usage-note">
        Auto-detects the active model from AI Studio's network requests (even when the right sidebar is closed) and resets at midnight PT.
      </div>`;
  }

  async function loadSystemFonts() {
    try {
      const data = await tuiApi('/api/browser/aistudio/fonts');
      if (Array.isArray(data?.fonts) && data.fonts.length) {
        st.systemFonts = data.fonts;
        st.systemFontsLoaded = true;
        if (st.tab === 'settings' && st.expanded) render();
      }
    } catch (_) {
      st.systemFontsLoaded = true;
    }
  }

  function getFilteredFonts() {
    const q = (st.fontSearch || '').trim().toLowerCase();
    const list = st.systemFonts.length ? st.systemFonts : FALLBACK_SYSTEM_FONTS;
    const all = ['', ...list];
    if (!q) return all;
    return all.filter((f) => (f ? f.toLowerCase().includes(q) : 'system default'.includes(q)));
  }

  function updateFontPickerListDom() {
    const listEl = container.querySelector('#font-dd-list');
    if (!listEl || !st.fontPickerOpen) return;
    const filtered = getFilteredFonts();
    const current = st.fontPickerOpen === 'mono' ? st.monoFont : st.uiFont;
    if (!filtered.length) {
      listEl.innerHTML = `<div class="cm-empty">No matching fonts</div>`;
      return;
    }
    listEl.innerHTML = filtered.slice(0, 180).map((f, idx) => {
      const active = f === current;
      const kb = idx === st.fontKbIdx;
      const label = f || 'System Default';
      const fontCss = f ? `"${escHtml(f.replace(/"/g, ''))}", sans-serif` : 'inherit';
      return `
        <button type="button" class="proj-dd-item ${active ? 'active' : ''} ${kb ? 'kb' : ''}" data-pick-font="${escHtml(f)}" style="font-family:${fontCss};">
          <span class="proj-dd-name">${escHtml(label)}</span>
          ${active ? '<span class="proj-dd-chk">✓</span>' : ''}
        </button>`;
    }).join('');
    listEl.querySelectorAll('[data-pick-font]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const val = b.dataset.pickFont || '';
        if (st.fontPickerOpen === 'mono') st.monoFont = val;
        else st.uiFont = val;
        st.fontPickerOpen = '';
        st.fontSearch = '';
        savePrefs();
        render();
      };
    });
    const kbEl = listEl.querySelector('.kb') || listEl.querySelector('.active');
    if (kbEl && st.fontKbIdx >= 0) kbEl.scrollIntoView({ block: 'nearest' });
  }

  function renderSettingsBodyHtml() {
    const searchSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7.5"/><path d="m21 21-4.3-4.3"/></svg>`;
    const fontDd = (kind) => st.fontPickerOpen === kind ? `
      <div class="font-dd" id="font-dd">
        <div class="search-wrap">
          <span class="search-ico">${searchSvg}</span>
          <input type="text" id="font-search" value="${escHtml(st.fontSearch)}" placeholder="Search system fonts…" autocomplete="off" />
        </div>
        <div class="font-dd-list" id="font-dd-list"></div>
      </div>` : '';

    return `
      <div class="sec-card">
        <div class="sec-head">
          <span class="sec-title">Appearance</span>
        </div>
        <div class="set-row">
          <span class="set-lbl">Theme</span>
          <div class="set-seg">
            <button type="button" class="set-seg-btn ${st.theme === 'light' ? 'active' : ''}" data-set-theme="light">Light</button>
            <button type="button" class="set-seg-btn ${st.theme === 'dark' ? 'active' : ''}" data-set-theme="dark">Dark</button>
          </div>
        </div>
        <div class="set-row">
          <span class="set-lbl">Panel width</span>
          <div class="set-range-wrap">
            <input type="range" class="set-range" id="set-width-range" min="360" max="580" step="10" value="${escHtml(st.panelWidth)}" />
            <span class="set-val" id="set-width-val">${escHtml(st.panelWidth)}px</span>
          </div>
        </div>
        <div class="set-row">
          <span class="set-lbl">File list height</span>
          <div class="set-seg">
            <button type="button" class="set-seg-btn ${st.filesHeight <= 150 ? 'active' : ''}" data-set-fh="140">Compact</button>
            <button type="button" class="set-seg-btn ${st.filesHeight > 150 && st.filesHeight < 250 ? 'active' : ''}" data-set-fh="196">Normal</button>
            <button type="button" class="set-seg-btn ${st.filesHeight >= 250 ? 'active' : ''}" data-set-fh="280">Tall</button>
          </div>
        </div>
      </div>

      <div class="sec-card">
        <div class="sec-head">
          <span class="sec-title">Typography</span>
          <span class="sec-hint">${st.systemFontsLoaded ? `${st.systemFonts.length} fonts` : 'loading…'}</span>
        </div>
        <div class="set-row">
          <span class="set-lbl">UI font</span>
          <div class="font-wrap" id="font-wrap-ui">
            <button type="button" class="proj-btn ${st.fontPickerOpen === 'ui' ? 'open' : ''}" id="font-btn-ui" style="height:27px;font-size:11px;">
              <span class="proj-btn-lbl">${escHtml(st.uiFont || 'System Default')}</span>
              <span class="proj-btn-chev">▾</span>
            </button>
            ${fontDd('ui')}
          </div>
        </div>
        <div class="set-row">
          <span class="set-lbl">Mono font</span>
          <div class="font-wrap" id="font-wrap-mono">
            <button type="button" class="proj-btn ${st.fontPickerOpen === 'mono' ? 'open' : ''}" id="font-btn-mono" style="height:27px;font-size:11px;">
              <span class="proj-btn-lbl">${escHtml(st.monoFont || 'System Default')}</span>
              <span class="proj-btn-chev">▾</span>
            </button>
            ${fontDd('mono')}
          </div>
        </div>
        <div class="set-row">
          <span class="set-lbl">Text size</span>
          <div class="set-seg">
            ${[11, 12, 13, 14].map((sz) => `<button type="button" class="set-seg-btn ${st.fontSize === sz ? 'active' : ''}" data-set-fsize="${sz}">${sz}px</button>`).join('')}
          </div>
        </div>
        <div class="set-row">
          <span class="set-lbl">File list style</span>
          <div class="set-seg">
            <button type="button" class="set-seg-btn ${st.fileFont === 'sans' ? 'active' : ''}" data-set-ffont="sans">Clean Sans</button>
            <button type="button" class="set-seg-btn ${st.fileFont === 'mono' ? 'active' : ''}" data-set-ffont="mono">Mono</button>
          </div>
        </div>
        <div class="set-row">
          <span class="set-lbl">File weight</span>
          <div class="set-seg">
            <button type="button" class="set-seg-btn ${st.fileWeight === '400' ? 'active' : ''}" data-set-fweight="400">Regular</button>
            <button type="button" class="set-seg-btn ${st.fileWeight === '500' ? 'active' : ''}" data-set-fweight="500">Medium</button>
          </div>
        </div>
        <div class="set-row">
          <span class="set-lbl">Font rendering</span>
          <div class="set-seg">
            <button type="button" class="set-seg-btn ${st.fontSmooth === 'auto' ? 'active' : ''}" data-set-fsmooth="auto">ClearType</button>
            <button type="button" class="set-seg-btn ${st.fontSmooth === 'antialiased' ? 'active' : ''}" data-set-fsmooth="antialiased">Smooth</button>
          </div>
        </div>
      </div>

      <div class="sec-card">
        <div class="sec-head">
          <span class="sec-title">Preview</span>
          <button type="button" class="btn xs" id="set-reset-btn">Reset Defaults</button>
        </div>
        <div class="set-preview">
          <div class="cm-file-row checked" style="border-bottom:none;">
            <input type="checkbox" checked tabindex="-1" style="pointer-events:none;" />
            <span class="cm-file-path"><span class="cm-file-dir">md/core/</span><span class="cm-file-name">FEATURES.md</span></span>
            <span class="cm-file-tok">~24.3k</span>
            <span class="cm-file-ext">md</span>
          </div>
          <div class="set-preview-code">const model = 'gpt-6-luna'; // 1234567890</div>
        </div>
      </div>`;
  }

  function rootInlineCssVars() {
    const uiF = st.uiFont
      ? `"${st.uiFont.replace(/"/g, '')}", 'Segoe UI', system-ui, sans-serif`
      : `'Segoe UI', system-ui, sans-serif`;
    const monoF = st.monoFont
      ? `"${st.monoFont.replace(/"/g, '')}", Consolas, 'Cascadia Mono', monospace`
      : `Consolas, 'Cascadia Mono', monospace`;
    const fileF = st.fileFont === 'mono' ? monoF : uiF;
    return [
      `--ui-font:${uiF}`,
      `--mono-font:${monoF}`,
      `--file-font:${fileF}`,
      `--ui-size:${st.fontSize}px`,
      `--file-weight:${st.fileWeight}`,
      `--font-smooth:${st.fontSmooth || 'auto'}`,
      `--panel-width:${st.panelWidth}px`,
      `--files-max-h:${st.filesHeight}px`,
    ].join(';');
  }

  function applyLiveAppearanceVars() {
    const rootEl = container.querySelector('.root');
    if (rootEl) rootEl.style.cssText = rootInlineCssVars();
  }

  function wireProjPickerDropdown() {
    if (!st.projPickerOpen) return;
    updateProjPickerListDom();
    const projSearchEl = container.querySelector('#proj-search');
    if (projSearchEl) {
      projSearchEl.oninput = (e) => {
        st.projSearch = e.target.value;
        st.projKbIdx = st.projSearch.trim() ? 0 : -1;
        updateProjPickerListDom();
      };
      projSearchEl.onkeydown = (e) => {
        const filtered = getFilteredProjects();
        if (e.key === 'ArrowDown' && filtered.length) {
          e.preventDefault();
          st.projKbIdx = (st.projKbIdx + 1) % filtered.length;
          updateProjPickerListDom();
        } else if (e.key === 'ArrowUp' && filtered.length) {
          e.preventDefault();
          st.projKbIdx = st.projKbIdx <= 0 ? filtered.length - 1 : st.projKbIdx - 1;
          updateProjPickerListDom();
        } else if (e.key === 'Enter' && filtered.length) {
          e.preventDefault();
          const pick = filtered[st.projKbIdx >= 0 ? st.projKbIdx : 0];
          if (pick) selectProjectByName(pick.name);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          st.projPickerOpen = false;
          render();
        }
      };
    }
  }

  function render() {
    if (!st.enabled) {
      host.style.display = 'none';
      return;
    }
    host.style.display = '';
    const dotCls = st.connected ? 'ok' : 'err';
    const rootCls = `root${st.theme === 'dark' ? ' dark' : ''}`;
    const projSearchSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7.5"/><path d="m21 21-4.3-4.3"/></svg>`;
    const syncIconSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`;
    const copyIconSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
    const grabIconSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 11V6a2 2 0 0 0-4 0"/><path d="M14 10V4a2 2 0 0 0-4 0v2"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/></svg>`;
    const expandIconSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`;
    const runIconSvg = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;

    if (!st.expanded) {
      const pendingTxt = st.pendingApproval ? ' · Approval!' : (st.autoWatch ? ' · Auto' : '');
      const miniBlkCount = cm.previewBlocks?.length || 0;
      const miniHasResults = Array.isArray(cm.applyResults) && cm.applyResults.length > 0;
      const miniOkCount = miniHasResults ? cm.applyResults.filter((r) => r.status === 'ok').length : 0;
      const miniErrCount = miniHasResults ? cm.applyResults.length - miniOkCount : 0;
      let miniApplyCls = '';
      let miniApplyLabel = 'Apply';
      let miniApplyTitle = 'Apply grabbed response to workspace';
      if (cm.applying) {
        miniApplyLabel = '…';
        miniApplyTitle = 'Applying changes…';
      } else if (miniHasResults) {
        if (miniErrCount > 0) {
          miniApplyCls = 'err';
          miniApplyLabel = `Failed (${miniErrCount})`;
          miniApplyTitle = `${miniOkCount} applied, ${miniErrCount} failed — expand panel to inspect`;
        } else {
          miniApplyCls = 'done';
          miniApplyLabel = 'Applied ✓';
          miniApplyTitle = `Applied ${miniOkCount} change${miniOkCount === 1 ? '' : 's'}`;
        }
      } else if (cm.responseText.trim()) {
        miniApplyCls = 'ready';
        miniApplyLabel = miniBlkCount ? `Apply (${miniBlkCount})` : 'Apply';
        miniApplyTitle = miniBlkCount ? `Apply ${miniBlkCount} grabbed file block${miniBlkCount === 1 ? '' : 's'}` : 'Apply grabbed response to workspace';
      }

      let miniRunCls = '';
      let miniRunTitle = `Grab ${CM_RUN} command from latest reply, run it & copy output`;
      if (cm.runRunning) {
        miniRunTitle = 'Running grabbed command…';
      } else if (cm.runResult) {
        if (cm.runResult.ok) {
          miniRunCls = 'ok';
          miniRunTitle = `Last run OK (${cm.runResult.shell || 'cmd'} · ${cm.runResult.duration_ms || 0}ms) — click to grab & run again`;
        } else {
          miniRunCls = 'err';
          const lastStatus = cm.runResult.timed_out ? 'TIMEOUT' : `exit=${cm.runResult.exit_code}`;
          miniRunTitle = `Last run failed (${cm.runResult.shell || 'cmd'} · ${lastStatus}) — click to grab & run again`;
        }
      }

      const alignLeft = Boolean(st.pos && st.pos.left < 180);
      const miniProjDropdownHtml = st.projPickerOpen ? `
        <div class="proj-dd mini-proj-dd ${alignLeft ? 'align-left' : ''}" id="proj-dd">
          <div class="search-wrap">
            <span class="search-ico">${projSearchSvg}</span>
            <input type="text" id="proj-search" value="${escHtml(st.projSearch)}" placeholder="Search workspaces…" autocomplete="off" />
          </div>
          <div class="proj-dd-list" id="proj-dd-list"></div>
        </div>` : '';

      container.innerHTML = `
        <div class="${rootCls}">
          <div class="pill-wrap">
            <div class="pill ${st.autoWatch ? 'watching' : ''} ${st.pendingApproval ? 'pending' : ''}" id="open-btn" title="Drag to move">
              <span class="dot ${dotCls}"></span>
              <span class="pill-proj-btn ${st.projPickerOpen ? 'open' : ''}" id="mini-proj-btn" role="button" tabindex="0" aria-expanded="${st.projPickerOpen ? 'true' : 'false'}" title="${escHtml(st.project || 'Select workspace')} · Click to switch workspace · Drag to move">
                <span class="pill-label">${st.project ? escHtml(st.project.slice(0, 16)) : 'Workspace'}${pendingTxt}</span>
                <span class="pill-chev">▾</span>
              </span>
              <button type="button" class="pill-act icon sync ${st.syncActiveProject ? 'active' : ''}" id="mini-sync-btn" aria-pressed="${st.syncActiveProject ? 'true' : 'false'}" aria-label="Sync active project from Terminal TUI" title="Sync active project from Terminal TUI (${st.syncActiveProject ? 'ON' : 'OFF'})">${syncIconSvg}</button>
              <span class="pill-sep" aria-hidden="true"></span>
              <button type="button" class="pill-act icon copy" id="mini-copy-btn" ${cm.building ? 'disabled' : ''} aria-label="Copy merge prompt" title="${cm.building ? 'Building prompt…' : 'Copy merge prompt (selected files)'}">${cm.building ? '…' : copyIconSvg}</button>
              <button type="button" class="pill-act icon grab" id="mini-grab-btn" aria-label="Grab latest AI Studio reply" title="Grab latest AI Studio reply">${grabIconSvg}</button>
              <button type="button" class="pill-act apply ${miniApplyCls}" id="mini-apply-btn" ${cm.applying ? 'disabled' : ''} title="${escHtml(miniApplyTitle)}">${miniApplyLabel}</button>
              <button type="button" class="pill-act icon run ${miniRunCls}" id="mini-run-btn" ${cm.runRunning ? 'disabled' : ''} aria-label="Grab and run command from latest reply" title="${escHtml(miniRunTitle)}">${cm.runRunning ? '…' : runIconSvg}</button>
              <button type="button" class="pill-act expand" id="mini-expand-btn" title="Expand panel" aria-label="Expand panel">${expandIconSvg}</button>
            </div>
            ${miniProjDropdownHtml}
            <div class="mini-status ${escHtml(st.statusKind)}" id="mini-status-bar" ${st.statusMsg && !st.projPickerOpen ? '' : 'hidden'}>${escHtml(st.statusMsg)}</div>
          </div>
        </div>`;

      const toggleMiniProjPicker = () => {
        st.projPickerOpen = !st.projPickerOpen;
        st.projSearch = '';
        st.projKbIdx = -1;
        if (st.projPickerOpen && !st.projects.length) loadProjects();
        render();
        if (st.projPickerOpen) {
          setTimeout(() => container.querySelector('#proj-search')?.focus(), 0);
        }
      };

      const openBtnEl = container.querySelector('#open-btn');
      bindDrag(openBtnEl, { allowButtons: false });
      container.querySelector('#mini-proj-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (openBtnEl?.dataset.justDragged === '1') return;
        toggleMiniProjPicker();
      });
      container.querySelector('#mini-proj-btn')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleMiniProjPicker();
        }
      });
      wireProjPickerDropdown();

      container.querySelector('#mini-sync-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        st.projPickerOpen = false;
        st.syncActiveProject = !st.syncActiveProject;
        savePrefs();
        if (st.syncActiveProject) {
          syncActiveProjectOnce(true);
        } else {
          clearTimeout(st.syncTimer);
          st.syncTimer = null;
          setStatus('Project sync turned off');
        }
        render();
      });
      const miniInfo = getModelUsageEntry(usageState.detectedAccount || 'default', usageState.detectedModelId || '');
      const miniUsageCls = miniInfo.exhausted || miniInfo.left <= 0
        ? 'err'
        : (miniInfo.used / Math.max(1, miniInfo.cap) >= 0.75 ? 'warn' : (miniInfo.used > 0 ? 'ok' : ''));
      const miniUsageText = !usageState.detectedModelId
        ? 'Usage'
        : (miniInfo.exhausted ? '0 left' : `${miniInfo.used}/${miniInfo.capSource === 'custom' ? '' : '~'}${miniInfo.cap}`);
      const miniExpandBtn = container.querySelector('#mini-expand-btn');
      if (miniExpandBtn && miniExpandBtn.parentNode) {
        const uBtn = document.createElement('button');
        uBtn.type = 'button';
        uBtn.id = 'mini-usage-pill';
        uBtn.className = `pill-act usage ${miniUsageCls}`;
        uBtn.textContent = miniUsageText;
        uBtn.title = buildUsageTooltip(miniInfo);
        uBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          st.projPickerOpen = false;
          st.expanded = true;
          st.tab = 'usage';
          savePrefs();
          if (!st.projects.length) loadProjects();
          loadAiStudioUsage();
          render();
        });
        miniExpandBtn.parentNode.insertBefore(uBtn, miniExpandBtn);
      }

      container.querySelector('#mini-grab-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        st.projPickerOpen = false;
        cmGrabLatestReply();
      });
      container.querySelector('#mini-copy-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        st.projPickerOpen = false;
        cmCopyPrompt();
      });
      container.querySelector('#mini-apply-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        st.projPickerOpen = false;
        cmApplyMerge();
      });
      container.querySelector('#mini-run-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        st.projPickerOpen = false;
        cmGrabAndRun();
      });
      container.querySelector('#mini-expand-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        st.projPickerOpen = false;
        st.expanded = true;
        if (!st.projects.length) loadProjects();
        else if (st.tab === 'merger' && !cm.files.length) cmLoadFiles();
        if (st.tab === 'merger' && !cm.models.length) cmLoadModels();
        render();
      });
      return;
    }

    const curProjObj = st.projects.find((p) => p.name === st.project);
    const projBtnLabel = curProjObj
      ? `${curProjObj.pinned ? '<span class="star">★</span>' : ''}${escHtml(curProjObj.name)}`
      : escHtml(st.connected ? 'Select project…' : 'Terminal TUI offline');

    const projDropdownHtml = st.projPickerOpen ? `
      <div class="proj-dd" id="proj-dd">
        <div class="search-wrap">
          <span class="search-ico">${projSearchSvg}</span>
          <input type="text" id="proj-search" value="${escHtml(st.projSearch)}" placeholder="Search projects…" autocomplete="off" />
        </div>
        <div class="proj-dd-list" id="proj-dd-list"></div>
      </div>` : '';

    const themeSvg = st.theme === 'light'
      ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`
      : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></svg>`;
    const powerSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/></svg>`;
    const minSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><line x1="6" y1="12" x2="18" y2="12"/></svg>`;
    const refreshSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>`;

    const showWsCard = st.tab !== 'settings' && st.tab !== 'usage';
    const bodyHtml = st.tab === 'merger'
      ? renderMergerBodyHtml()
      : (st.tab === 'bridge'
        ? renderBridgeBodyHtml()
        : (st.tab === 'usage' ? renderUsageBodyHtml() : renderSettingsBodyHtml()));

    container.innerHTML = `
      <div class="${rootCls}" style="${escHtml(rootInlineCssVars())}">
        <div class="panel-wrap">
        <div class="panel">
          <div class="head" id="drag-head">
            <span class="dot ${dotCls}"></span>
            <span class="title">Terminal TUI</span>
            <div class="head-right">
              <button type="button" class="icon-btn" id="theme-btn" title="${st.theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}" aria-label="Toggle theme">${themeSvg}</button>
              <button type="button" class="icon-btn power" id="off-btn" title="Turn off widget (re-enable from Chrome toolbar icon)" aria-label="Turn off widget">${powerSvg}</button>
              <button type="button" class="icon-btn" id="min-btn" title="Minimize" aria-label="Minimize">${minSvg}</button>
            </div>
          </div>
          <div class="tabs">
            <button type="button" class="tab-btn ${st.tab === 'merger' ? 'active' : ''}" data-tab="merger">Merger</button>
            <button type="button" class="tab-btn ${st.tab === 'bridge' ? 'active' : ''}" data-tab="bridge">Bridge${st.autoWatch ? '<span class="tab-dot"></span>' : ''}</button>
            <button type="button" class="tab-btn ${st.tab === 'usage' ? 'active' : ''}" data-tab="usage">Usage</button>
            <button type="button" class="tab-btn ${st.tab === 'settings' ? 'active' : ''}" data-tab="settings">Settings</button>
          </div>
          <div class="body">
            ${showWsCard ? `
            <div class="sec-card ws-card">
              <div class="row">
                <div class="proj-wrap" id="proj-wrap">
                  <button type="button" class="proj-btn ${st.projPickerOpen ? 'open' : ''}" id="proj-btn">
                    <span class="proj-btn-lbl">${projBtnLabel}</span>
                    <span class="proj-btn-chev">▾</span>
                  </button>
                  ${projDropdownHtml}
                </div>
                <button type="button" class="sync-pill ${st.syncActiveProject ? 'active' : ''}" id="sync-proj-btn" aria-pressed="${st.syncActiveProject ? 'true' : 'false'}" title="Sync active project from Terminal TUI (${st.syncActiveProject ? 'ON' : 'OFF'})">Sync</button>
                <button type="button" class="icon-btn" id="ref-btn" title="Refresh workspaces" aria-label="Refresh workspaces">${refreshSvg}</button>
              </div>
            </div>` : ''}
            ${bodyHtml}
          </div>
        </div>
        <div class="panel-foot" id="ais-foot" ${st.statusMsg ? '' : 'hidden'}>
          <div class="status ${escHtml(st.statusKind)}" id="ais-status-bar">${escHtml(st.statusMsg)}</div>
        </div>
        </div>
      </div>`;

    positionPanelFoot();
    bindDrag(container.querySelector('#drag-head'));
    container.querySelector('#theme-btn').onclick = () => {
      st.theme = st.theme === 'light' ? 'dark' : 'light';
      savePrefs();
      render();
    };
    container.querySelector('#min-btn').onclick = () => { st.projPickerOpen = false; st.fontPickerOpen = ''; st.expanded = false; render(); };
    container.querySelector('#off-btn').onclick = () => { setEnabled(false); savePrefs(); };
    container.querySelector('#ref-btn')?.addEventListener('click', () => loadProjects());
    container.querySelector('#sync-proj-btn')?.addEventListener('click', () => {
      st.syncActiveProject = !st.syncActiveProject;
      savePrefs();
      if (st.syncActiveProject) {
        syncActiveProjectOnce(true);
      } else {
        clearTimeout(st.syncTimer);
        st.syncTimer = null;
        setStatus('Project sync turned off');
      }
      render();
    });
    const projBtnEl = container.querySelector('#proj-btn');
    if (projBtnEl) {
      projBtnEl.onclick = (e) => {
        e.stopPropagation();
        cm.provPickerOpen = false;
        cm.modelPickerOpen = false;
        st.fontPickerOpen = '';
        st.projPickerOpen = !st.projPickerOpen;
        st.projSearch = '';
        st.projKbIdx = -1;
        render();
        if (st.projPickerOpen) {
          setTimeout(() => container.querySelector('#proj-search')?.focus(), 0);
        }
      };
    }
    wireProjPickerDropdown();

    container.querySelectorAll('[data-tab]').forEach((b) => {
      b.onclick = () => {
        st.projPickerOpen = false;
        st.fontPickerOpen = '';
        cm.provPickerOpen = false;
        cm.modelPickerOpen = false;
        st.tab = b.dataset.tab;
        savePrefs();
        render();
        if (st.tab === 'merger') {
          if (!cm.models.length) cmLoadModels();
          if (st.project && !cm.files.length) cmLoadFiles();
        } else if (st.tab === 'usage') {
          loadAiStudioUsage();
        } else if (st.tab === 'settings' && !st.systemFontsLoaded) {
          loadSystemFonts();
        }
      };
    });

    if (st.tab === 'merger') {
      container.querySelectorAll('[data-cm-sub]').forEach((b) => {
        b.onclick = () => { cm.subTab = b.dataset.cmSub; render(); };
      });
      if (cm.subTab === 'prep') {
        cmUpdateFileListDom();
        container.querySelector('#cm-search').oninput = (e) => { cm.search = e.target.value; cmUpdateFileListDom(); };
        container.querySelector('#cm-search-clear')?.addEventListener('click', () => {
          cm.search = '';
          const inp = container.querySelector('#cm-search');
          if (inp) { inp.value = ''; inp.focus(); }
          cmUpdateFileListDom();
        });
        container.querySelector('#cm-load-btn').onclick = () => cmLoadFiles();
        container.querySelector('#cm-all-btn').onclick = () => {
          let skipped = 0;
          cmGetSortedFilteredFiles().forEach((f) => {
            if (cm.skipGiantFiles && cmIsGiantFile(f)) { skipped += 1; return; }
            cm.selected.add(f);
          });
          saveCmSelection();
          cmUpdateFileListDom();
          if (skipped > 0) setStatus(`Skipped ${skipped} giant file${skipped === 1 ? '' : 's'} (>${cm.maxFileTokensK}k tok)`, 'ok');
        };
        container.querySelector('#cm-none-btn').onclick = () => {
          cm.selected.clear();
          saveCmSelection();
          cmUpdateFileListDom();
        };
        container.querySelector('#cm-skip-giant-btn').onclick = (e) => {
          cm.skipGiantFiles = !cm.skipGiantFiles;
          savePrefs();
          e.currentTarget.classList.toggle('active', cm.skipGiantFiles);
          e.currentTarget.setAttribute('aria-pressed', cm.skipGiantFiles ? 'true' : 'false');
          const removed = cmPruneGiantSelections();
          cmUpdateFileListDom();
          if (removed > 0) {
            setStatus(`Skipped ${removed} file${removed === 1 ? '' : 's'} over ${cm.maxFileTokensK}k tokens`, 'ok');
          }
        };
        container.querySelector('#cm-max-tok-input').oninput = (e) => {
          const val = parseInt(e.target.value, 10);
          if (!Number.isFinite(val) || val < 1) return;
          cm.maxFileTokensK = Math.min(5000, val);
          savePrefs();
          cmPruneGiantSelections();
          cmUpdateFileListDom();
        };
        container.querySelector('#cm-excl-toggle').onclick = () => { cm.excludesOpen = !cm.excludesOpen; render(); };
        container.querySelector('#cm-excl-add')?.addEventListener('click', () => {
          const inp = container.querySelector('#cm-excl-input');
          const pat = (inp?.value || '').trim();
          if (!pat || cm.excludePatterns.includes(pat)) return;
          cm.excludePatterns.push(pat);
          savePrefs();
          render();
          cmLoadFiles();
        });
        container.querySelectorAll('[data-cm-rm-ex]').forEach((b) => {
          b.onclick = () => {
            cm.excludePatterns.splice(Number(b.dataset.cmRmEx), 1);
            savePrefs();
            render();
            cmLoadFiles();
          };
        });
        container.querySelector('#cm-task').oninput = (e) => { cm.task = e.target.value; };
        container.querySelector('#cm-prov-btn').onclick = async (e) => {
          e.stopPropagation();
          st.projPickerOpen = false;
          cm.modelPickerOpen = false;
          cm.provPickerOpen = !cm.provPickerOpen;
          if (cm.provPickerOpen) {
            if (!cm.models.length) await cmLoadModels();
            else if (!cm.bookmarkedModels.length) await cmRefreshBookmarks();
          }
          render();
        };
        if (cm.provPickerOpen) {
          container.querySelectorAll('[data-pick-prov]').forEach((b) => {
            b.onclick = (e) => {
              e.stopPropagation();
              const nextProv = b.dataset.pickProv;
              cm.selectedProvider = nextProv;
              cm.provPickerOpen = false;
              const pModels = cmModelsForProvider(nextProv);
              if (pModels.length && !pModels.some((m) => m.val === cm.selectedModel)) {
                cm.selectedModel = pModels[0].val;
              }
              savePrefs();
              render();
            };
          });
        }
        container.querySelector('#cm-model-btn').onclick = async (e) => {
          e.stopPropagation();
          st.projPickerOpen = false;
          cm.provPickerOpen = false;
          cm.modelPickerOpen = !cm.modelPickerOpen;
          cm.modelSearch = '';
          cm.modelKbIdx = -1;
          if (cm.modelPickerOpen) {
            if (!cm.models.length) await cmLoadModels();
            else if (!cm.bookmarkedModels.length) await cmRefreshBookmarks();
          }
          render();
          if (cm.modelPickerOpen) {
            setTimeout(() => container.querySelector('#cm-model-search')?.focus(), 0);
          }
        };
        if (cm.modelPickerOpen) {
          cmUpdateModelPickerDom();
          const mSearchEl = container.querySelector('#cm-model-search');
          if (mSearchEl) {
            mSearchEl.oninput = (e) => {
              cm.modelSearch = e.target.value;
              cm.modelKbIdx = cm.modelSearch.trim() ? 0 : -1;
              cmUpdateModelPickerDom();
            };
            mSearchEl.onkeydown = (e) => {
              const items = cmGetFilteredModels();
              if (e.key === 'ArrowDown' && items.length) {
                e.preventDefault();
                cm.modelKbIdx = (cm.modelKbIdx + 1) % items.length;
                cmUpdateModelPickerDom();
              } else if (e.key === 'ArrowUp' && items.length) {
                e.preventDefault();
                cm.modelKbIdx = cm.modelKbIdx <= 0 ? items.length - 1 : cm.modelKbIdx - 1;
                cmUpdateModelPickerDom();
              } else if (e.key === 'Enter' && items.length) {
                e.preventDefault();
                const pick = items[cm.modelKbIdx >= 0 ? cm.modelKbIdx : 0];
                if (pick) {
                  cm.selectedModel = pick.val;
                  if (cm.selectedProvider !== 'fav') {
                    cm.selectedProvider = cmModelProvider(cm.selectedModel);
                  }
                  cm.modelPickerOpen = false;
                  cm.modelSearch = '';
                  savePrefs();
                  render();
                }
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cm.modelPickerOpen = false;
                render();
              }
            };
          }
        }
        container.querySelector('#cm-inc-md').onclick = (e) => {
          cm.includeMd = !cm.includeMd;
          e.currentTarget.classList.toggle('active', cm.includeMd);
          e.currentTarget.setAttribute('aria-pressed', cm.includeMd ? 'true' : 'false');
        };
        container.querySelector('#cm-suggest-btn').onclick = () => cmSuggestFiles();
        container.querySelector('#cm-inject-btn').onclick = () => cmInjectPrompt();
        container.querySelector('#cm-copy-btn').onclick = () => cmCopyPrompt();
      } else if (cm.subTab === 'run') {
        container.querySelector('#cm-run-shell').onchange = (e) => { cm.runShell = e.target.value; };
        const shellEl = container.querySelector('#cm-run-shell');
        if (shellEl) {
          shellEl.onchange = (e) => { cm.runShell = e.target.value; };
        }
        const cmdEl = container.querySelector('#cm-run-cmd');
        if (cmdEl) {
          cmdEl.oninput = (e) => { cm.runCommand = e.target.value; };
          cmdEl.onkeydown = (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              cmRunCommand();
            }
          };
        }
        container.querySelector('#cm-run-btn').onclick = () => cmRunCommand();
        container.querySelector('#cm-run-diag-btn')?.addEventListener('click', () => cmRunPageDiag());
        container.querySelector('#cm-run-grab-btn')?.addEventListener('click', () => cmGrabAndRun());
        container.querySelector('#cm-run-clear-btn')?.addEventListener('click', () => {
          cm.runResult = null;
          render();
        });
        container.querySelector('#cm-run-copy-btn')?.addEventListener('click', async () => {
          const text = cm.runResult?.formatted_output || '';
          if (!text) return;
          try {
            await navigator.clipboard.writeText(text);
            setStatus('Copied command output', 'ok');
          } catch (_) {
            setStatus('Copy failed', 'err');
          }
        });
        container.querySelector('#cm-run-send-btn')?.addEventListener('click', () => {
          const text = cm.runResult?.formatted_output || '';
          if (!text) return;
          const el = findPromptInput();
          if (!el) {
            navigator.clipboard.writeText(text).catch(() => {});
            setStatus('Prompt box not found — copied output instead', 'err');
            return;
          }
          insertTextIntoInput(el, text + '\n\n', false);
          setStatus('Inserted command output into prompt box', 'ok');
        });
      } else {
        container.querySelector('#cm-grab-btn').onclick = () => cmGrabLatestReply();
        container.querySelector('#cm-paste-btn').onclick = async () => {
          try {
            cm.responseText = await navigator.clipboard.readText();
            cm.previewBlocks = cmParsePreviewBlocks(cm.responseText);
            cm.applyResults = null;
            render();
          } catch (_) {
            setStatus('Clipboard read blocked — paste manually with Ctrl+V', 'err');
          }
        };
        container.querySelector('#cm-clear-btn').onclick = () => {
          cm.responseText = '';
          cm.previewBlocks = null;
          cm.applyResults = null;
          render();
        };
        container.querySelector('#cm-resp').oninput = (e) => { cm.responseText = e.target.value; };
        container.querySelector('#cm-preview-btn').onclick = () => {
          cm.applyResults = null;
          cm.previewBlocks = cmParsePreviewBlocks(cm.responseText);
          render();
        };
        container.querySelector('#cm-apply-btn').onclick = () => cmApplyMerge();
        container.querySelector('#cm-copy-errs-btn')?.addEventListener('click', async () => {
          const text = cmFormatMergeErrors(cm.applyResults);
          if (!text) return;
          try {
            await navigator.clipboard.writeText(text);
            setStatus('Copied merge error details', 'ok');
          } catch (_) {
            setStatus('Copy failed', 'err');
          }
        });
        container.querySelector('#cm-send-errs-btn')?.addEventListener('click', () => {
          const text = cmFormatMergeErrors(cm.applyResults);
          if (!text) return;
          const el = findPromptInput();
          if (!el) {
            navigator.clipboard.writeText(text).catch(() => {});
            setStatus('Prompt box not found — copied errors instead', 'err');
            return;
          }
          insertTextIntoInput(el, text + '\n\n', false);
          setStatus('Inserted merge error details into prompt box', 'ok');
        });
      }
    } else if (st.tab === 'bridge') {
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
    } else if (st.tab === 'usage') {
      const activeAcc = (usageState.viewAccount && usageState.accounts[usageState.viewAccount])
        ? usageState.viewAccount
        : (usageState.detectedAccount || 'default');
      const activeMid = usageState.detectedModelId || '';
      const activeLabel = usageState.detectedModelLabel || activeMid;

      const adjustUsage = (patch) => {
        if (!activeMid) return;
        const entry = ensureLocalUsageEntry(activeAcc, activeMid, activeLabel);
        if (patch.reset) {
          entry.today_reqs = 0;
          entry.today_in_tokens = 0;
          entry.today_out_tokens = 0;
          entry.exhausted = false;
        } else if (patch.clearExhausted) {
          entry.exhausted = false;
        } else if (typeof patch.delta === 'number') {
          entry.today_reqs = Math.max(0, Number(entry.today_reqs || 0) + patch.delta);
          if (patch.delta < 0 && entry.today_reqs === 0) entry.exhausted = false;
        }
        saveUsageLocal();
        render();
        syncUsageBackend({
          action: patch.clearExhausted ? 'clear_exhausted' : 'adjust',
          account: activeAcc,
          model_id: activeMid,
          model_label: activeLabel,
          ...(patch.reset ? { reset: true } : {}),
          ...(typeof patch.delta === 'number' ? { delta: patch.delta } : {}),
        });
      };

      container.querySelector('#usage-dec-btn')?.addEventListener('click', () => adjustUsage({ delta: -1 }));
      container.querySelector('#usage-inc-btn')?.addEventListener('click', () => adjustUsage({ delta: 1 }));
      container.querySelector('#usage-reset-btn')?.addEventListener('click', () => adjustUsage({ reset: true }));
      container.querySelector('#usage-unmark-btn')?.addEventListener('click', () => adjustUsage({ clearExhausted: true }));
      container.querySelector('#usage-acc-sel')?.addEventListener('change', (e) => {
        usageState.viewAccount = e.target.value;
        render();
      });
      container.querySelector('#usage-model-sel')?.addEventListener('change', (e) => {
        const val = e.target.value;
        if (val === '__custom__') {
          const name = prompt('Enter model name (e.g. Gemini 3.5 Flash Lite):', 'Gemini 3.5 Flash Lite');
          if (!name || !name.trim()) {
            render();
            return;
          }
          const cleanName = name.trim();
          const cand = normalizeAiStudioModel(cleanName) || { id: cleanName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-'), label: cleanName };
          usageState.manualPinModelId = cand.id;
          aisTracker.lastNetModelId = cand.id;
          try { document.documentElement.dataset.tuiAisModel = cand.id; } catch (_) {}
          usageState.detectedModelId = cand.id;
          usageState.detectedModelLabel = cand.label;
          ensureLocalUsageEntry(activeAcc, cand.id, cand.label);
          saveUsageLocal();
          render();
          syncUsageBackend({ action: 'record', account: activeAcc, model_id: cand.id, model_label: cand.label, delta_reqs: 0, in_tokens: 0, out_tokens: 0 });
        } else {
          const mInf = getModelUsageEntry(activeAcc, val);
          const cleanLabel = mInf.label || formatModelIdLabel(val);
          usageState.manualPinModelId = val;
          aisTracker.lastNetModelId = val;
          try { document.documentElement.dataset.tuiAisModel = val; } catch (_) {}
          usageState.detectedModelId = val;
          usageState.detectedModelLabel = cleanLabel;
          ensureLocalUsageEntry(activeAcc, val, cleanLabel);
          saveUsageLocal();
          render();
          syncUsageBackend({ action: 'record', account: activeAcc, model_id: val, model_label: cleanLabel, delta_reqs: 0, in_tokens: 0, out_tokens: 0 });
        }
      });
      container.querySelectorAll('[data-usage-del-model]').forEach((btn) => {
        btn.onclick = () => {
          const mid = btn.dataset.usageDelModel;
          if (!mid) return;
          const accModels = usageState.accounts?.[activeAcc]?.models;
          if (accModels && mid in accModels) {
            delete accModels[mid];
          }
          if (usageState.detectedModelId === mid) {
            usageState.detectedModelId = '';
            usageState.detectedModelLabel = '';
          }
          saveUsageLocal();
          render();
          syncUsageBackend({ action: 'delete_model', account: activeAcc, model_id: mid });
        };
      });
      const saveCap = () => {
        if (!activeMid) return;
        const val = Number(container.querySelector('#usage-cap-input')?.value);
        if (!Number.isFinite(val) || val < 1) return;
        const cleanCap = Math.max(1, Math.min(10000, Math.round(val)));
        usageState.caps[activeMid] = cleanCap;
        saveUsageLocal();
        render();
        setStatus(`Saved cap ~${cleanCap}/day for ${activeLabel}`, 'ok');
        syncUsageBackend({ action: 'set_cap', model_id: activeMid, cap: cleanCap });
      };
      container.querySelector('#usage-cap-save')?.addEventListener('click', saveCap);
      container.querySelector('#usage-cap-input')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          saveCap();
        }
      });
    } else {
      if (!st.systemFontsLoaded) loadSystemFonts();
      container.querySelectorAll('[data-set-theme]').forEach((b) => {
        b.onclick = () => {
          st.theme = b.dataset.setTheme === 'dark' ? 'dark' : 'light';
          savePrefs();
          render();
        };
      });
      const widthRange = container.querySelector('#set-width-range');
      const widthVal = container.querySelector('#set-width-val');
      if (widthRange) {
        widthRange.oninput = (e) => {
          st.panelWidth = Math.max(360, Math.min(580, Number(e.target.value) || 420));
          if (widthVal) widthVal.textContent = `${st.panelWidth}px`;
          applyLiveAppearanceVars();
        };
        widthRange.onchange = () => savePrefs();
      }
      container.querySelectorAll('[data-set-fh]').forEach((b) => {
        b.onclick = () => {
          st.filesHeight = Number(b.dataset.setFh) || 196;
          savePrefs();
          render();
        };
      });
      container.querySelectorAll('[data-set-fsize]').forEach((b) => {
        b.onclick = () => {
          st.fontSize = Number(b.dataset.setFsize) || 12;
          savePrefs();
          render();
        };
      });
      container.querySelectorAll('[data-set-ffont]').forEach((b) => {
        b.onclick = () => {
          st.fileFont = b.dataset.setFfont === 'mono' ? 'mono' : 'sans';
          savePrefs();
          render();
        };
      });
      container.querySelectorAll('[data-set-fweight]').forEach((b) => {
        b.onclick = () => {
          st.fileWeight = b.dataset.setFweight === '500' ? '500' : '400';
          savePrefs();
          render();
        };
      });
      container.querySelectorAll('[data-set-fsmooth]').forEach((b) => {
        b.onclick = () => {
          st.fontSmooth = b.dataset.setFsmooth === 'antialiased' ? 'antialiased' : 'auto';
          savePrefs();
          render();
        };
      });
      ['ui', 'mono'].forEach((kind) => {
        const fBtn = container.querySelector(`#font-btn-${kind}`);
        if (fBtn) {
          fBtn.onclick = (e) => {
            e.stopPropagation();
            st.projPickerOpen = false;
            st.fontPickerOpen = st.fontPickerOpen === kind ? '' : kind;
            st.fontSearch = '';
            st.fontKbIdx = -1;
            render();
            if (st.fontPickerOpen) {
              setTimeout(() => container.querySelector('#font-search')?.focus(), 0);
            }
          };
        }
      });
      if (st.fontPickerOpen) {
        updateFontPickerListDom();
        const fSearchEl = container.querySelector('#font-search');
        if (fSearchEl) {
          fSearchEl.oninput = (e) => {
            st.fontSearch = e.target.value;
            st.fontKbIdx = st.fontSearch.trim() ? 0 : -1;
            updateFontPickerListDom();
          };
          fSearchEl.onkeydown = (e) => {
            const filtered = getFilteredFonts();
            if (e.key === 'ArrowDown' && filtered.length) {
              e.preventDefault();
              st.fontKbIdx = (st.fontKbIdx + 1) % Math.min(filtered.length, 180);
              updateFontPickerListDom();
            } else if (e.key === 'ArrowUp' && filtered.length) {
              e.preventDefault();
              const maxLen = Math.min(filtered.length, 180);
              st.fontKbIdx = st.fontKbIdx <= 0 ? maxLen - 1 : st.fontKbIdx - 1;
              updateFontPickerListDom();
            } else if (e.key === 'Enter' && filtered.length) {
              e.preventDefault();
              const pick = filtered[st.fontKbIdx >= 0 ? st.fontKbIdx : 0];
              if (pick !== undefined) {
                if (st.fontPickerOpen === 'mono') st.monoFont = pick;
                else st.uiFont = pick;
                st.fontPickerOpen = '';
                st.fontSearch = '';
                savePrefs();
                render();
              }
            } else if (e.key === 'Escape') {
              e.preventDefault();
              st.fontPickerOpen = '';
              render();
            }
          };
        }
      }
      container.querySelector('#set-reset-btn')?.addEventListener('click', () => {
        st.uiFont = '';
        st.monoFont = '';
        st.fontSize = 12;
        st.fileFont = 'sans';
        st.fileWeight = '400';
        st.fontSmooth = 'auto';
        st.panelWidth = 420;
        st.filesHeight = 196;
        st.fontPickerOpen = '';
        savePrefs();
        render();
        setStatus('Appearance settings reset', 'ok');
      });
    }
  }

  shadow.addEventListener('click', (e) => {
    let changed = false;
    if (st.projPickerOpen && !e.target.closest('#proj-wrap, #proj-dd, #mini-proj-btn')) {
      st.projPickerOpen = false;
      changed = true;
    }
    if (st.fontPickerOpen && !e.target.closest('#font-wrap-ui, #font-wrap-mono, #font-dd')) {
      st.fontPickerOpen = '';
      changed = true;
    }
    if (cm.provPickerOpen && !e.target.closest('#cm-prov-wrap')) {
      cm.provPickerOpen = false;
      changed = true;
    }
    if (cm.modelPickerOpen && !e.target.closest('#cm-model-wrap')) {
      cm.modelPickerOpen = false;
      changed = true;
    }
    if (changed) render();
  });

  document.addEventListener('click', (e) => {
    if (e.target === host || e.composedPath?.().includes(host)) return;
    if (st.projPickerOpen || st.fontPickerOpen || cm.provPickerOpen || cm.modelPickerOpen) {
      st.projPickerOpen = false;
      st.fontPickerOpen = '';
      cm.provPickerOpen = false;
      cm.modelPickerOpen = false;
      render();
    }
  });

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.tui_ais_enabled) {
        setEnabled(changes.tui_ais_enabled.newValue !== false);
      }
      if (changes.tui_ais_pos && !changes.tui_ais_pos.newValue) {
        st.pos = null;
        applyHostPos();
      }
    });
  } catch (_) {}

  (async () => {
    await loadPrefs();
    applyHostPos();
    render();
    loadAiStudioUsage();
    startAiStudioTracker();
    if (st.enabled) {
      loadProjects();
      if (st.tab === 'settings') loadSystemFonts();
    }
  })();
})();