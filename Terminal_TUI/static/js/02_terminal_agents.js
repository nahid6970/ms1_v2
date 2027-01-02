        function renderBanglaRows(term, paneDiv) {
            // ── Get the xterm screen container and measurements ──────────────
            // xterm 5.x DOM renderer puts rows in .xterm-rows inside .xterm-screen
            const screen = paneDiv.querySelector('.xterm-screen');
            if (!screen) return;

            // Cell dimensions — try internal API first, fall back to DOM measurement
            let cellH = 0, cellW = 0, cellPadTop = 0, cellPadLeft = 0;
            try {
                const dims = term._core._renderService.dimensions;
                cellH       = dims.css.cell.height;
                cellW       = dims.css.cell.width;
                cellPadTop  = dims.css.canvas.top  || 0;
                cellPadLeft = dims.css.canvas.left || 0;
            } catch (e) {
                // Fallback: measure from first row div
                const firstRow = screen.querySelector('.xterm-rows > div');
                if (!firstRow) return;
                cellH = firstRow.getBoundingClientRect().height;
                cellW = cellH * 0.6; // approximate
            }

            if (cellH < 1) return;

            // ── Which buffer rows are currently visible? ─────────────────────
            const buf        = term.buffer.active;
            const viewportY  = buf.viewportY;   // top scrollback row of viewport
            const visRows    = term.rows;

            // ── Remove old overlays, rebuild only for visible Bangla rows ────
            // Reuse existing overlay divs by key (row index) to avoid thrash
            const existing = {};
            paneDiv.querySelectorAll('.bangla-row-overlay').forEach(el => {
                existing[el.dataset.row] = el;
            });
            const seen = new Set();

            for (let vi = 0; vi < visRows; vi++) {
                const bufRow = viewportY + vi;
                const html   = _banglaRowHtml(term, bufRow);

                if (html === null) {
                    // No Bangla on this row — remove overlay if it exists
                    if (existing[bufRow]) {
                        existing[bufRow].remove();
                        delete existing[bufRow];
                    }
                    continue;
                }

                // Position: top of this visible row inside .xterm-screen
                const topPx = cellPadTop + vi * cellH;

                let overlay = existing[bufRow];
                if (!overlay) {
                    overlay = document.createElement('div');
                    overlay.className = 'bangla-row-overlay';
                    overlay.dataset.row = bufRow;
                    screen.appendChild(overlay);
                }
                seen.add(String(bufRow));

                // Get background color from terminal theme or default to black
                let termBg = '#000';
                try { termBg = term.options.theme.background || '#000'; } catch (e) {}

                overlay.style.top        = `${topPx}px`;
                overlay.style.height     = `${cellH}px`;
                overlay.style.fontSize   = `${term.options.fontSize || 14}px`;
                overlay.style.lineHeight = `${cellH}px`;
                overlay.style.background = termBg;
                overlay.style.paddingLeft = `${cellPadLeft}px`;
                overlay.innerHTML = html;
            }

            // Remove overlays for rows that scrolled out of view
            Object.keys(existing).forEach(key => {
                if (!seen.has(key)) existing[key].remove();
            });
        }

        let agentSavedSessions = [];
        let selectedAgentSessionKeys = new Set();
        let agentSessionSelectionMode = false;
        let agentSessionShowAll = false;

        function agentSessionsApiUrl(project) {
            return `/api/agent/sessions?project=${encodeURIComponent(project || '')}${agentSessionShowAll ? '&all=1' : ''}`;
        }

        function agentSessionCountLabel(count) {
            return `${count} saved ${count === 1 ? 'session' : 'sessions'} ${agentSessionShowAll ? 'across all workspaces' : 'in this workspace'}`;
        }

        function syncAgentSessionShowAllButton() {
            const btn = document.getElementById('agent-session-all-workspaces-toggle');
            if (!btn) return;
            btn.setAttribute('aria-pressed', agentSessionShowAll ? 'true' : 'false');
            btn.style.borderColor = agentSessionShowAll ? 'rgba(167,139,250,.55)' : '#333';
            btn.style.background = agentSessionShowAll ? 'rgba(124,58,237,.18)' : '#111';
            btn.style.color = agentSessionShowAll ? '#ddd6fe' : '#c4c4c4';
        }

        async function toggleAgentSessionShowAll() {
            agentSessionShowAll = !agentSessionShowAll;
            selectedAgentSessionKeys.clear();
            syncAgentSessionShowAllButton();
            const title = document.getElementById('agent-session-picker-title');
            const count = document.getElementById('agent-session-picker-count');
            const list = document.getElementById('agent-session-list');
            if (title) title.textContent = agentSessionShowAll ? 'All saved AI agent sessions' : `Continue a chat in ${activeProject}`;
            if (count) count.textContent = 'Loading saved sessions…';
            if (list) list.innerHTML = '<div style="padding:24px 12px;text-align:center;color:#888;font-size:.8rem;">Loading agent sessions…</div>';
            try {
                const response = await fetch(agentSessionsApiUrl(activeProject));
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not load agent sessions.');
                agentSavedSessions = data.sessions || [];
                if (count) count.textContent = agentSessionCountLabel(agentSavedSessions.length);
                filterAgentSessions();
            } catch (error) {
                if (count) count.textContent = 'Could not load saved sessions';
                if (list) list.innerHTML = `<div style="padding:24px 12px;text-align:center;color:#fca5a5;font-size:.8rem;">${escapeHtml(String(error.message || error))}</div>`;
            }
        }
        let codexLimitsAutoRefreshIntervalId = null;
        let codexUsageAccounts = [];
        let codexDefaultHome = '';
        let kiroUsageAccounts = [];
        let kiroDefaultHome = '';
        let codexLimitsLoadInFlight = false;
        let codexLimitsRefreshQueued = false;
        let kiroUsageLoadInFlight = false;
        let kiroUsageRefreshQueued = false;

        function _formatGeminiProxyStatusText(data) {
            const url = data.url ? ` (${data.url})` : '';
            if (!data.enabled) return `Proxy is disabled in tui_config.json${url}.`;
            if (data.running) return data.autoStart
                ? `Proxy is running${url}. Auto-start is on.`
                : `Proxy is running${url}. Auto-start is off.`;
            return data.autoStart
                ? `Proxy is stopped${url}. Auto-start is on.`
                : `Proxy is stopped${url}. Auto-start is off.`;
        }

        async function loadGeminiProxySettings() {
            const checkboxStart = document.getElementById('settings-gemini-proxy-auto-start');
            const checkboxOnUse = document.getElementById('settings-gemini-proxy-auto-start-on-use');
            const status = document.getElementById('settings-gemini-proxy-status');
            if (!checkboxStart) return;
            try {
                const response = await fetch('/api/ai/proxy-status', { cache: 'no-store' });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not load Gemini CLI proxy settings.');
                checkboxStart.checked = data.autoStart !== false;
                if (checkboxOnUse) checkboxOnUse.checked = data.autoStartOnUse !== false;
                if (status) status.textContent = _formatGeminiProxyStatusText(data);
            } catch (error) {
                if (status) status.textContent = `Gemini CLI proxy status unavailable: ${String(error.message || error)}`;
            }
        }

        async function saveGeminiProxyAutoStart(enabled) {
            const checkbox = document.getElementById('settings-gemini-proxy-auto-start');
            const status = document.getElementById('settings-gemini-proxy-status');
            if (checkbox) checkbox.disabled = true;
            try {
                const response = await fetch('/api/ai/proxy-status', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ autoStart: Boolean(enabled) }),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not save Gemini CLI proxy setting.');
                if (checkbox) checkbox.checked = data.autoStart !== false;
                if (status) status.textContent = _formatGeminiProxyStatusText(data);
            } catch (error) {
                if (checkbox) checkbox.checked = !enabled;
                if (status) status.textContent = `Could not save setting: ${String(error.message || error)}`;
            } finally {
                if (checkbox) checkbox.disabled = false;
            }
        }

        async function saveGeminiProxyAutoStartOnUse(enabled) {
            const checkbox = document.getElementById('settings-gemini-proxy-auto-start-on-use');
            const status = document.getElementById('settings-gemini-proxy-status');
            if (checkbox) checkbox.disabled = true;
            try {
                const response = await fetch('/api/ai/proxy-status', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ autoStartOnUse: Boolean(enabled) }),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not save Gemini CLI proxy setting.');
                if (checkbox) checkbox.checked = data.autoStartOnUse !== false;
                const checkboxStart = document.getElementById('settings-gemini-proxy-auto-start');
                if (checkboxStart) checkboxStart.checked = data.autoStart !== false;
                if (status) status.textContent = _formatGeminiProxyStatusText(data);
            } catch (error) {
                if (checkbox) checkbox.checked = !enabled;
                if (status) status.textContent = `Could not save setting: ${String(error.message || error)}`;
            } finally {
                if (checkbox) checkbox.disabled = false;
            }
        }

        async function loadAIResetWarmupSettings() {
            const checkbox = document.getElementById('settings-ai-reset-warmup-enabled');
            const status = document.getElementById('settings-ai-reset-warmup-status');
            try {
                const response = await fetch('/api/ai-usage/reset-warmup');
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not load reset warm-up settings.');
                if (checkbox) checkbox.checked = data.enabled === true;
                if (!status) return;
                const rows = Object.values((data.state || {}).statuses || {});
                const completedRows = rows.filter(row => row.state === 'completed');
                const completed = completedRows.length;
                const warmedModels = [...new Set(completedRows.flatMap(row => Array.isArray(row.modelsWarmed) ? row.modelsWarmed : []))];
                const modelNote = warmedModels.length ? ` Models warmed: ${warmedModels.join(' + ')}.` : '';
                const failed = rows.filter(row => row.state === 'failed' || row.state === 'unavailable');
                if (!data.enabled) {
                    status.textContent = 'Automatic reset warm-up is off.';
                } else if (failed.length) {
                    status.textContent = `Watching ${data.accounts.length} account(s); ${completed} warm-up(s) completed.${modelNote} ${failed[0].accountName || failed[0].provider}: ${failed[0].error || failed[0].state}`;
                } else {
                    status.textContent = `Watching ${data.accounts.length} account(s); ${completed} warm-up(s) completed since setup.${modelNote}`;
                }
            } catch (error) {
                if (status) status.textContent = `Reset warm-up status unavailable: ${String(error.message || error)}`;
            }
        }

        const defaultCliAccountSettingIds = {
            codex: 'settings-default-codex-cli-enabled',
            kiro: 'settings-default-kiro-cli-enabled',
            antigravity: 'settings-default-antigravity-cli-enabled',
        };

        async function loadDefaultCliAccountSettings() {
            try {
                const response = await fetch('/api/ai-usage/default-cli');
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not load default CLI account settings.');
                Object.entries(defaultCliAccountSettingIds).forEach(([provider, id]) => {
                    const checkbox = document.getElementById(id);
                    if (checkbox) checkbox.checked = data.enabled?.[provider] !== false;
                });
            } catch (error) {
                console.warn('Could not load default CLI account settings:', error);
            }
        }

        async function saveDefaultCliAccountSetting(provider, enabled) {
            const checkbox = document.getElementById(defaultCliAccountSettingIds[provider]);
            if (!checkbox) return;
            checkbox.disabled = true;
            try {
                const response = await fetch('/api/ai-usage/default-cli', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ provider, enabled: Boolean(enabled) }),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not save default CLI account setting.');
                checkbox.checked = data.enabled?.[provider] !== false;
                if (provider === 'codex') loadCodexLimits(true);
                else if (provider === 'kiro') loadKiroUsage(true);
                else if (provider === 'antigravity') loadAntigravityUsage(true);
            } catch (error) {
                checkbox.checked = !enabled;
                alert(String(error.message || error));
            } finally {
                checkbox.disabled = false;
            }
        }

        async function saveAIResetWarmupEnabled(enabled) {
            const status = document.getElementById('settings-ai-reset-warmup-status');
            try {
                const response = await fetch('/api/ai-usage/reset-warmup', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ enabled: Boolean(enabled) })
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not save reset warm-up settings.');
                if (status) status.textContent = data.enabled
                    ? 'Automatic warm-up is on. Full weekly/monthly windows will be started; later resets will be detected from quota changes.'
                    : 'Automatic reset warm-up is off.';
                if (data.enabled) window.setTimeout(loadAIResetWarmupSettings, 1200);
            } catch (error) {
                if (status) status.textContent = `Could not save reset warm-up setting: ${String(error.message || error)}`;
                const checkbox = document.getElementById('settings-ai-reset-warmup-enabled');
                if (checkbox) checkbox.checked = !enabled;
            }
        }

        async function manuallyWarmUsageAccount(button, provider, accountId, family = '') {
            if (!button || button.disabled) return;
            const modalStatus = provider === 'antigravity' ? document.getElementById('antigravity-usage-comparison-status') : null;
            const setModalStatus = (text, color = '') => {
                if (!modalStatus) return;
                modalStatus.textContent = text;
                modalStatus.style.color = color || 'var(--text-muted)';
            };
            const warmStartedAt = Date.now();
            button.disabled = true;
            button.setAttribute('aria-busy', 'true');
            button.dataset.warmState = 'running';
            button.title = 'Sending a short prompt to this account';
            button.setAttribute('aria-label', `Warming ${button.dataset.warmLabel || 'account'}`);
            button.style.color = '#fbbf24';
            button.style.borderColor = 'rgba(251,191,36,.55)';
            button.style.background = 'rgba(245,158,11,.1)';
            setModalStatus(`Warming ${button.dataset.warmLabel || 'account'}…`, '#fbbf24');
            const icon = button.querySelector('svg');
            if (icon) icon.style.animation = 'quota-warm-spin .8s linear infinite';
            try {
                const response = await fetch('/api/ai-usage/reset-warmup/manual', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ provider, accountId, family })
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not start warm-up.');
                button.title = 'Warm-up running…';
                const statusKey = `${provider}:${accountId || 'default'}`;
                for (let attempt = 0; attempt < 75; attempt += 1) {
                    await new Promise(resolve => window.setTimeout(resolve, 1200));
                    const statusResponse = await fetch('/api/ai-usage/reset-warmup');
                    const statusData = await statusResponse.json();
                    const warmStatus = statusData.state?.statuses?.[statusKey];
                    if (warmStatus?.state === 'completed') {
                        button.dataset.warmState = 'passed';
                        const summary = `Warm-up complete${warmStatus.modelsWarmed?.length ? `: ${warmStatus.modelsWarmed.join(', ')}` : ''}`;
                        button.title = summary;
                        button.setAttribute('aria-label', `Warm-up complete for ${button.dataset.warmLabel || 'account'}`);
                        setModalStatus(`${button.dataset.warmLabel || 'Account'} — ${summary}`, '#6ee7b7');
                        return;
                    }
                    if (warmStatus?.state === 'failed') {
                        button.dataset.warmState = 'failed';
                        throw new Error(warmStatus.error || 'Warm-up failed.');
                    }
                }
                throw new Error('Warm-up is still running. Check the settings status shortly.');
            } catch (error) {
                const message = String(error.message || error);
                button.title = message;
                setModalStatus(`${button.dataset.warmLabel || 'Account'} — ${message}`, '#fda4af');
                if (button.dataset.warmState !== 'passed') {
                    button.dataset.warmState = 'failed';
                    button.setAttribute('aria-label', `Warm-up failed for ${button.dataset.warmLabel || 'account'}`);
                }
            } finally {
                const animationRemaining = 850 - (Date.now() - warmStartedAt);
                if (animationRemaining > 0) await new Promise(resolve => window.setTimeout(resolve, animationRemaining));
                button.disabled = false;
                button.removeAttribute('aria-busy');
                if (icon) icon.style.animation = '';
                if (button.dataset.warmState === 'passed') {
                    button.style.color = '#34d399';
                    button.style.borderColor = 'rgba(52,211,153,.62)';
                    button.style.background = 'rgba(16,185,129,.12)';
                } else if (button.dataset.warmState === 'failed') {
                    button.style.color = '#fb7185';
                    button.style.borderColor = 'rgba(251,113,133,.62)';
                    button.style.background = 'rgba(244,63,94,.12)';
                }
            }
        }

        function createWarmupIconButton(provider, accountId, family, label) {
            if (!document.getElementById('quota-warm-icon-animation')) {
                const style = document.createElement('style');
                style.id = 'quota-warm-icon-animation';
                style.textContent = '@keyframes quota-warm-spin{to{transform:rotate(360deg)}}';
                document.head.appendChild(style);
            }
            const button = document.createElement('button');
            button.type = 'button';
            button.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7v5h-5"/><path d="M4 17v-5h5"/><path d="M5.6 9a7 7 0 0 1 11.6-2L20 12M4 12l2.8 5a7 7 0 0 0 11.6-2"/></svg>';
            button.title = `Warm ${label}`;
            button.setAttribute('aria-label', `Warm ${label}`);
            button.dataset.warmLabel = label;
            button.style.cssText = 'width:23px;height:22px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:1px solid rgba(148,163,184,.32);border-radius:5px;background:transparent;color:var(--text-secondary);cursor:pointer;vertical-align:middle;';
            button.onmouseenter = () => { button.style.borderColor = '#22d3ee'; button.style.color = '#67e8f9'; };
            button.onmouseleave = () => {
                if (button.dataset.warmState === 'passed') {
                    button.style.borderColor = 'rgba(52,211,153,.62)';
                    button.style.color = '#34d399';
                    button.style.background = 'rgba(16,185,129,.12)';
                } else if (button.dataset.warmState === 'failed') {
                    button.style.borderColor = 'rgba(251,113,133,.62)';
                    button.style.color = '#fb7185';
                    button.style.background = 'rgba(244,63,94,.12)';
                } else {
                    button.style.borderColor = 'rgba(148,163,184,.32)';
                    button.style.color = 'var(--text-secondary)';
                    button.style.background = 'transparent';
                }
            };
            button.onclick = () => manuallyWarmUsageAccount(button, provider, accountId, family);
            return button;
        }

        function getSelectedCodexUsageAccount() {
            return localStorage.getItem('codex-usage-account') || '';
        }

        function getSelectedKiroUsageAccount() {
            return localStorage.getItem('kiro-usage-account') || '';
        }

        async function loadCodexUsageAccounts() {
            const response = await fetch('/api/codex/accounts');
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not load Codex accounts.');
            codexUsageAccounts = Array.isArray(data.accounts) ? data.accounts : [];
            codexDefaultHome = String(data.defaultCodexHome || '');
            const select = document.getElementById('settings-codex-usage-account');
            if (select) {
                const selected = getSelectedCodexUsageAccount();
                select.innerHTML = '<option value="">Default (current CLI login)</option>' + codexUsageAccounts.map(account =>
                    `<option value="${escapeHtml(account.id)}">${escapeHtml(account.name)}</option>`
                ).join('');
                select.value = codexUsageAccounts.some(account => account.id === selected) ? selected : '';
                if (selected && !select.value) localStorage.removeItem('codex-usage-account');
            }
            const list = document.getElementById('settings-codex-account-list');
            if (list) list.innerHTML = codexUsageAccounts.length ? codexUsageAccounts.map(account =>
                `<div id="codex-account-row-${escapeHtml(account.id)}" data-testid="codex-usage-account" style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px 8px;background:var(--bg-main);border:1px solid var(--border-color);border-radius:5px;font-size:.72rem;min-width:0;">
                    <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(account.codexHome)}"><strong>${escapeHtml(account.name)}</strong><span style="color:var(--text-muted);"> · ${escapeHtml(account.codexHome)}</span></span>
                    <span style="display:flex;gap:4px;flex:none;">
                        <button type="button" aria-label="Rename ${escapeHtml(account.name)}" onclick="openCodexAccountEditRow('${escapeHtml(account.id)}')" title="Rename" style="padding:2px 6px;background:transparent;border:1px solid var(--border-color);border-radius:4px;color:var(--text-secondary);cursor:pointer;line-height:1;"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
                        <button type="button" aria-label="Remove ${escapeHtml(account.name)}" onclick="removeCodexUsageAccount('${escapeHtml(account.id)}')" style="padding:2px 7px;background:transparent;border:1px solid var(--border-color);border-radius:4px;color:var(--text-secondary);cursor:pointer;font-size:.7rem;">Remove</button>
                    </span>
                </div>`
            ).join('') : '<div style="font-size:.68rem;color:var(--text-muted);">No additional Codex profiles added.</div>';
        }

        function selectCodexUsageAccount(accountId) {
            if (accountId) localStorage.setItem('codex-usage-account', accountId);
            else localStorage.removeItem('codex-usage-account');
            const settingsSelect = document.getElementById('settings-codex-usage-account');
            if (settingsSelect) settingsSelect.value = accountId || '';
            closeCodexUsageAccountMenu();
            loadCodexLimits(true);
            if (document.getElementById('agent-session-picker-modal')?.classList.contains('show')) openAgentSessionPicker();
            
            // Update the default PowerShell profile with the new CODEX_HOME
            updatePowerShellCodexProfile(accountId);
        }
        
        async function updatePowerShellCodexProfile(accountId) {
            try {
                const response = await fetch('/api/codex/set-profile', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ accountId: accountId || '' })
                });
                const data = await response.json();
                if (response.ok) {
                    showNotification(`PowerShell profile updated. New commands will use: ${data.codexHome}`, 'success', 4000);
                } else {
                    console.warn('Failed to update PowerShell profile:', data.error);
                }
            } catch (error) {
                console.error('Error updating PowerShell profile:', error);
            }
        }

        const CODEX_LAST_STUDIO_KEY = 'codex-comparison-last-studio-account';
        function getLastCodexStudioAccount() {
            try { return localStorage.getItem(CODEX_LAST_STUDIO_KEY) || ''; } catch (_) { return ''; }
        }
        function applyCodexStudioBtnState(btn, isLast, isHovered = false) {
            if (!btn) return;
            btn.dataset.lastClicked = isLast ? 'true' : 'false';
            btn.style.borderColor = isHovered ? '#c084fc' : (isLast ? '#a855f7' : 'var(--border-color)');
            btn.style.background = isLast ? 'rgba(168, 85, 247, 0.22)' : 'transparent';
            btn.style.color = isHovered ? '#c084fc' : (isLast ? '#e9d5ff' : 'var(--text-secondary)');
            btn.style.boxShadow = isLast ? '0 0 0 1px rgba(168, 85, 247, 0.35), 0 0 8px rgba(168, 85, 247, 0.25)' : 'none';
        }
        function updateCodexStudioBtnTooltip(btn, email) {
            if (!btn) return;
            const suffix = btn.dataset.lastClicked === 'true' ? ' (last opened)' : '';
            btn.title = (email ? `Open AI Studio login with ${email}` : 'Open AI Studio') + suffix;
            btn.setAttribute('aria-label', (email ? `Open Google AI Studio login with ${email}` : 'Open Google AI Studio') + suffix);
        }

        function buildAiStudioIconSvg(uid) {
            const s = String(uid || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
            return `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 938 757"><defs><linearGradient id="ais-u-${s}" x1="0" y1="0" x2="1" y2="0" gradientUnits="objectBoundingBox"><stop offset="0%" stop-color="#08b96b"/><stop offset="34%" stop-color="#08b96b"/><stop offset="57%" stop-color="#168ed9"/><stop offset="100%" stop-color="#3182f6"/></linearGradient><radialGradient id="ais-ug-${s}" cx="59%" cy="95%" r="48%"><stop offset="0%" stop-color="#b8d938" stop-opacity=".72"/><stop offset="55%" stop-color="#15b994" stop-opacity=".25"/><stop offset="100%" stop-color="#15b994" stop-opacity="0"/></radialGradient><linearGradient id="ais-l-${s}" x1="0" y1="0" x2="1" y2="0" gradientUnits="objectBoundingBox"><stop offset="0%" stop-color="#3282f6"/><stop offset="43%" stop-color="#3282f6"/><stop offset="68%" stop-color="#f4bc12"/><stop offset="100%" stop-color="#f0444b"/></linearGradient><radialGradient id="ais-lg-${s}" cx="61%" cy="60%" r="47%"><stop offset="0%" stop-color="#ffc20c" stop-opacity=".75"/><stop offset="56%" stop-color="#a3a94d" stop-opacity=".26"/><stop offset="100%" stop-color="#3282f6" stop-opacity="0"/></radialGradient><clipPath id="ais-uc-${s}"><path d="M315 58H727C772 58 807 93 807 138c0 31-18 57-44 71L379 401c-20 12-42 19-64 19-99 0-179-80-179-179S216 58 315 58Z"/></clipPath><clipPath id="ais-lc-${s}"><path d="M217 723c-45 0-80-35-80-80 0-32 18-58 46-73l367-193c24-12 49-16 73-16 101 0 184 82 184 183S724 723 623 723H217Z"/></clipPath></defs><g clip-path="url(#ais-uc-${s})"><rect x="130" y="50" width="700" height="390" fill="url(#ais-u-${s})"/><rect x="130" y="50" width="700" height="390" fill="url(#ais-ug-${s})"/></g><g clip-path="url(#ais-lc-${s})"><rect x="125" y="350" width="700" height="390" fill="url(#ais-l-${s})"/><rect x="125" y="350" width="700" height="390" fill="url(#ais-lg-${s})"/></g></svg>`;
        }

        async function refreshCodexExtraAccountsCount() {
            const badge = document.getElementById('codex-extra-accounts-count');
            if (!badge) return;
            try {
                const response = await fetch('/api/kiro-studio/accounts', { cache: 'no-store' });
                if (!response.ok) return;
                const data = await response.json();
                const count = Array.isArray(data.accounts) ? data.accounts.length : 0;
                badge.textContent = String(count);
                badge.style.display = count > 0 ? 'inline-block' : 'none';
            } catch (_) {}
        }

        function closeKiroStudioAccountsModal() {
            document.getElementById('kiro-studio-accounts-modal')?.classList.remove('show');
        }

        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && document.getElementById('kiro-studio-accounts-modal')?.classList.contains('show')) {
                event.preventDefault();
                event.stopImmediatePropagation();
                closeKiroStudioAccountsModal();
            }
        }, true);

        function renderKiroStudioAccountsRows(accounts) {
            const rows = document.getElementById('kiro-studio-accounts-rows');
            if (!rows) return;
            rows.replaceChildren();
            if (!accounts.length) {
                const tr = document.createElement('tr');
                const td = document.createElement('td');
                td.colSpan = 2;
                td.textContent = 'No extra accounts added yet.';
                td.style.cssText = 'padding:14px 4px;color:var(--text-muted);';
                tr.appendChild(td);
                rows.appendChild(tr);
                return;
            }
            const kiroSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" width="14" height="14" aria-hidden="true" focusable="false" style="display:block;"><path d="M18.8 0H5.2A5.2 5.2 0 000 5.2v13.6A5.2 5.2 0 005.2 24h13.6a5.2 5.2 0 005.2-5.2V5.2A5.2 5.2 0 0018.8 0z" fill="#9046FF"/><path d="M7.97 16.376c-1.644 3.642 1.86 4.556 4.443 2.424.76 2.39 3.608.607 4.631-1.247 2.251-4.084 1.342-8.249 1.108-9.108-1.6-5.859-9.6-5.869-10.976.03-.323 1.033-.328 2.206-.507 3.423-.09.617-.16 1.009-.393 1.655-.139.373-.323.7-.62 1.257-.458.865-.264 2.53 2.101 1.665l.224-.1h-.01l-.001.001z" fill="#fff"/><path d="M12.722 10.985c-.656 0-.755-.785-.755-1.252 0-.423.074-.756.218-.97a.61.61 0 01.537-.283c.229 0 .428.095.567.289.159.218.243.55.243.964 0 .785-.303 1.252-.805 1.252h-.005zm2.703 0c-.656 0-.755-.785-.755-1.252 0-.423.074-.756.219-.97a.61.61 0 01.536-.283c.229 0 .428.095.567.289.159.218.243.55.243.964 0 .785-.303 1.252-.805 1.252h-.005z" fill="#000"/></svg>';
            const status = document.getElementById('kiro-studio-accounts-status');

            for (const acc of accounts) {
                const tr = document.createElement('tr');
                tr.style.borderBottom = '1px solid rgba(255,255,255,.06)';

                const accountCell = document.createElement('td');
                accountCell.style.cssText = 'padding:7px 8px 7px 4px;vertical-align:middle;';
                const nameEl = document.createElement('div');
                nameEl.style.cssText = 'font-weight:600;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:410px;';
                nameEl.textContent = acc.name ? `${acc.name} · ${acc.email}` : acc.email;
                accountCell.appendChild(nameEl);

                const actionCell = document.createElement('td');
                actionCell.style.cssText = 'padding:7px 4px 7px 8px;text-align:center;vertical-align:middle;white-space:nowrap;';
                const box = document.createElement('div');
                box.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:0;';

                const studioKey = `extra:${acc.id}`;
                const studioBtn = document.createElement('button');
                studioBtn.type = 'button';
                studioBtn.dataset.testid = 'kiro-studio-extra-ais';
                studioBtn.dataset.studioKey = studioKey;
                studioBtn.dataset.email = acc.email;
                studioBtn.innerHTML = buildAiStudioIconSvg(studioKey);
                studioBtn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:1px solid var(--border-color);border-radius:6px;background:transparent;color:var(--text-secondary);cursor:pointer;transition:border-color .14s,background .14s,color .14s,box-shadow .14s;';
                applyCodexStudioBtnState(studioBtn, getLastCodexStudioAccount() === studioKey, false);
                updateCodexStudioBtnTooltip(studioBtn, acc.email);
                studioBtn.onmouseenter = () => applyCodexStudioBtnState(studioBtn, studioBtn.dataset.lastClicked === 'true', true);
                studioBtn.onmouseleave = () => applyCodexStudioBtnState(studioBtn, studioBtn.dataset.lastClicked === 'true', false);
                studioBtn.onclick = async () => {
                    try { localStorage.setItem(CODEX_LAST_STUDIO_KEY, studioKey); } catch (_) {}
                    rows.querySelectorAll('[data-testid="kiro-studio-extra-ais"]').forEach(btn => {
                        applyCodexStudioBtnState(btn, btn.dataset.studioKey === studioKey, btn === studioBtn);
                        updateCodexStudioBtnTooltip(btn, btn.dataset.email || '');
                    });
                    const continueUrl = encodeURIComponent('https://aistudio.google.com/');
                    const loginUrl = `https://accounts.google.com/AccountChooser?Email=${encodeURIComponent(acc.email)}&continue=${continueUrl}`;
                    const incognitoCmd = `start chrome --incognito "${loginUrl}"`;
                    try {
                        const response = await fetch('/api/open-external-command', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ command: incognitoCmd })
                        });
                        const result = await response.json().catch(() => ({}));
                        if (!response.ok && status) status.textContent = `Could not open AI Studio: ${result.error || response.statusText}`;
                        else if (status) status.textContent = `Opened Google AI Studio in Chrome incognito (${acc.email}).`;
                    } catch (error) {
                        if (status) status.textContent = `Error opening AI Studio: ${error.message || error}`;
                    }
                };

                const kiroBtn = document.createElement('button');
                kiroBtn.type = 'button';
                kiroBtn.title = `Logout Kiro CLI & login with Google in incognito (${acc.email})`;
                kiroBtn.setAttribute('aria-label', kiroBtn.title);
                kiroBtn.innerHTML = kiroSvg;
                kiroBtn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;margin-left:4px;border:1px solid var(--border-color);border-radius:6px;background:transparent;color:var(--text-secondary);cursor:pointer;';
                kiroBtn.onmouseenter = () => { kiroBtn.style.borderColor = '#9046FF'; };
                kiroBtn.onmouseleave = () => { kiroBtn.style.borderColor = 'var(--border-color)'; };
                kiroBtn.onclick = async () => {
                    if (kiroBtn.disabled) return;
                    kiroBtn.disabled = true;
                    kiroBtn.style.opacity = '0.55';
                    if (status) status.textContent = `Logging out Kiro CLI and starting Google login (${acc.email})...`;
                    try {
                        const response = await fetch('/api/kiro/login', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ email: acc.email })
                        });
                        const result = await response.json().catch(() => ({}));
                        if (!response.ok) {
                            if (status) status.textContent = `Could not start Kiro login: ${result.error || response.statusText}`;
                        } else if (result.incognito) {
                            if (status) status.textContent = `Opened Kiro Google login in Chrome incognito for ${acc.email}${result.loggedOut ? ' (logged out previous session)' : ''}.`;
                        } else if (status) {
                            status.textContent = result.note || `Started Kiro login for ${acc.email}.`;
                        }
                    } catch (error) {
                        if (status) status.textContent = `Error starting Kiro login: ${error.message || error}`;
                    } finally {
                        kiroBtn.disabled = false;
                        kiroBtn.style.opacity = '';
                    }
                };

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.title = `Remove ${acc.email}`;
                delBtn.setAttribute('aria-label', `Remove ${acc.email}`);
                delBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';
                delBtn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;margin-left:4px;border:1px solid var(--border-color);border-radius:6px;background:transparent;color:var(--text-muted);cursor:pointer;';
                delBtn.onmouseenter = () => { delBtn.style.borderColor = '#ef4444'; delBtn.style.color = '#f87171'; };
                delBtn.onmouseleave = () => { delBtn.style.borderColor = 'var(--border-color)'; delBtn.style.color = 'var(--text-muted)'; };
                delBtn.onclick = () => deleteKiroStudioAccount(acc.id);

                box.append(studioBtn, kiroBtn, delBtn);
                actionCell.appendChild(box);
                tr.append(accountCell, actionCell);
                rows.appendChild(tr);
            }
        }

        async function loadKiroStudioAccounts() {
            const status = document.getElementById('kiro-studio-accounts-status');
            try {
                const response = await fetch('/api/kiro-studio/accounts', { cache: 'no-store' });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Failed to load accounts');
                const accounts = Array.isArray(data.accounts) ? data.accounts : [];
                renderKiroStudioAccountsRows(accounts);
                const badge = document.getElementById('codex-extra-accounts-count');
                if (badge) {
                    badge.textContent = String(accounts.length);
                    badge.style.display = accounts.length > 0 ? 'inline-block' : 'none';
                }
                if (status) status.textContent = `${accounts.length} saved account${accounts.length === 1 ? '' : 's'}.`;
            } catch (error) {
                if (status) status.textContent = error.message || 'Could not load extra accounts.';
            }
        }

        async function addKiroStudioAccount() {
            const nameInput = document.getElementById('kiro-studio-add-name');
            const emailInput = document.getElementById('kiro-studio-add-email');
            const addBtn = document.getElementById('kiro-studio-add-btn');
            const status = document.getElementById('kiro-studio-accounts-status');
            const name = (nameInput?.value || '').trim();
            const email = (emailInput?.value || '').trim();
            if (!email) { emailInput?.focus(); return; }
            if (addBtn) addBtn.disabled = true;
            try {
                const response = await fetch('/api/kiro-studio/accounts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name, email })
                });
                const data = await response.json().catch(() => ({}));
                if (!response.ok) {
                    if (status) status.textContent = data.error || 'Could not add account.';
                    return;
                }
                if (nameInput) nameInput.value = '';
                if (emailInput) emailInput.value = '';
                const accounts = Array.isArray(data.accounts) ? data.accounts : [];
                renderKiroStudioAccountsRows(accounts);
                const badge = document.getElementById('codex-extra-accounts-count');
                if (badge) {
                    badge.textContent = String(accounts.length);
                    badge.style.display = accounts.length > 0 ? 'inline-block' : 'none';
                }
                if (status) status.textContent = `Added ${email}.`;
                emailInput?.focus();
            } catch (error) {
                if (status) status.textContent = error.message || 'Could not add account.';
            } finally {
                if (addBtn) addBtn.disabled = false;
            }
        }

        async function deleteKiroStudioAccount(accountId) {
            const status = document.getElementById('kiro-studio-accounts-status');
            try {
                const response = await fetch('/api/kiro-studio/accounts', {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id: accountId })
                });
                const data = await response.json().catch(() => ({}));
                if (!response.ok) {
                    if (status) status.textContent = data.error || 'Could not remove account.';
                    return;
                }
                const accounts = Array.isArray(data.accounts) ? data.accounts : [];
                renderKiroStudioAccountsRows(accounts);
                const badge = document.getElementById('codex-extra-accounts-count');
                if (badge) {
                    badge.textContent = String(accounts.length);
                    badge.style.display = accounts.length > 0 ? 'inline-block' : 'none';
                }
                if (status) status.textContent = `Removed account (${accounts.length} remaining).`;
            } catch (error) {
                if (status) status.textContent = error.message || 'Could not remove account.';
            }
        }

        async function openKiroStudioAccountsModal() {
            const modal = document.getElementById('kiro-studio-accounts-modal');
            if (!modal) return;
            modal.classList.add('show');
            await loadKiroStudioAccounts();
            setTimeout(() => document.getElementById('kiro-studio-add-email')?.focus(), 40);
        }

        let codexUsageComparisonGeneration = 0;
        function closeCodexUsageComparison() {
            codexUsageComparisonGeneration++;
            document.getElementById('codex-usage-comparison-modal')?.classList.remove('show');
        }

        async function openCodexUsageComparison(event) {
            event.preventDefault();
            event.stopPropagation();
            const modal = document.getElementById('codex-usage-comparison-modal');
            const status = document.getElementById('codex-usage-comparison-status');
            const rows = document.getElementById('codex-usage-comparison-rows');
            if (!modal || !status || !rows) return;
            if (modal.classList.contains('show')) return;
            const generation = ++codexUsageComparisonGeneration;
            modal.classList.add('show');
            refreshCodexExtraAccountsCount();
            status.textContent = 'Loading usage for all Codex profiles…';
            rows.replaceChildren();

            const renderQuotaCell = (cell, windows, unavailableText, account) => {
                if (!windows.length) {
                    const line = document.createElement('div');
                    line.textContent = unavailableText || '—';
                    line.style.color = 'var(--text-muted)';
                    line.style.display = 'flex';
                    line.style.alignItems = 'center';
                    line.style.gap = '5px';
                    line.appendChild(createWarmupIconButton('codex', account.id || '', '', `${account.name || 'Codex'} account`));
                    const remaining = document.createElement('span');
                    remaining.textContent = '—';
                    remaining.style.cssText = 'flex:0 0 78px;width:78px;color:var(--text-muted);';
                    line.appendChild(remaining);
                    cell.appendChild(line);
                    return;
                }
                windows.forEach(windowInfo => {
                    const line = document.createElement('div');
                    line.style.marginBottom = '3px';
                    line.style.display = 'block';
                    const remainingPercent = Number(windowInfo.leftPercent);
                    const badgeTone = remainingPercent <= 0
                        ? { fg: '#6b7280', bg: 'rgba(107,114,128,.10)', border: 'rgba(107,114,128,.28)' }
                        : remainingPercent >= 70
                            ? { fg: '#6ee7b7', bg: 'rgba(16,185,129,.13)', border: 'rgba(52,211,153,.38)' }
                            : remainingPercent >= 30
                                ? { fg: '#fcd34d', bg: 'rgba(245,158,11,.13)', border: 'rgba(251,191,36,.4)' }
                                : { fg: '#fda4af', bg: 'rgba(244,63,94,.13)', border: 'rgba(251,113,133,.4)' };
                    const quota = document.createElement('span');
                    quota.textContent = `${remainingPercent.toFixed(1)}%`;
                    quota.style.cssText = `display:inline-flex;box-sizing:border-box;flex:0 0 54px;width:54px;justify-content:center;align-items:center;padding:1px 4px;border:1px solid ${badgeTone.border};border-radius:5px;background:${badgeTone.bg};color:${badgeTone.fg};font-weight:500;line-height:1.35;`;
                    line.appendChild(quota);
                    line.style.display = 'flex';
                    line.style.alignItems = 'center';
                    line.style.gap = '5px';
                    line.appendChild(createWarmupIconButton('codex', account.id || '', '', `${account.name || 'Codex'} account`));
                    const remaining = document.createElement('span');
                    remaining.style.cssText = 'flex:0 0 78px;width:78px;color:#cbd5e1;font-size:.72rem;white-space:nowrap;';
                    if (windowInfo.resetsAt) {
                        const resetTs = windowInfo.resetsAt > 1e10 ? windowInfo.resetsAt : windowInfo.resetsAt * 1000;
                        const resetAt = new Date(resetTs).getTime();
                        const resetDelta = resetAt - Date.now();
                        const remainingMinutes = Number.isFinite(resetAt) ? Math.max(0, Math.ceil(resetDelta / 60000)) : 0;
                        const days = Math.floor(remainingMinutes / 1440);
                        const hours = Math.floor((remainingMinutes % 1440) / 60);
                        const minutes = remainingMinutes % 60;
                        remaining.textContent = Number.isFinite(resetAt) && resetDelta > 0
                            ? [days ? `${days}d` : '', hours ? `${hours}h` : '', `${minutes}m`].filter(Boolean).join(' ')
                            : '—';
                    } else {
                        remaining.textContent = '—';
                    }
                    line.appendChild(remaining);
                    cell.appendChild(line);
                });
            };

            try {
                let accountsData;
                try {
                    const accountsResponse = await fetch('/api/codex/accounts');
                    accountsData = await accountsResponse.json();
                    if (!accountsResponse.ok) throw new Error(accountsData.error || 'Could not load Codex profiles.');
                } catch (_) {
                    accountsData = { accounts: [] };
                }
                const accounts = [
                    { id: '', name: 'Default', codexHome: accountsData.defaultCodexHome || '' },
                    ...(Array.isArray(accountsData.accounts) ? accountsData.accounts.map(account => ({
                        ...account,
                        codexHome: account.codexHome || account.home || '',
                    })) : []),
                ];
                const selectedId = getSelectedCodexUsageAccount();
                if (generation !== codexUsageComparisonGeneration || !modal.classList.contains('show')) return;

                if (!accounts.length) {
                    const row = document.createElement('tr');
                    const cell = document.createElement('td');
                    cell.colSpan = 3;
                    cell.style.cssText = 'padding:12px 4px;color:var(--text-muted);';
                    cell.textContent = 'No Codex profiles found.';
                    row.appendChild(cell);
                    rows.appendChild(row);
                    status.textContent = '0 profiles.';
                    return;
                }

                const buildRowShell = (account) => {
                    const accountLabel = account.id === '' ? 'Default' : account.name;
                    const isActive = account.id === selectedId;
                    const row = document.createElement('tr');
                    row.id = `codex-comparison-row-${account.id || 'default'}`;
                    row.style.borderBottom = '1px solid var(--border-color)';

                    const accountCell = document.createElement('td');
                    const quotaCell = document.createElement('td');
                    const useCell = document.createElement('td');
                    [accountCell, quotaCell, useCell].forEach(cell => {
                        cell.style.padding = '5px 8px';
                        cell.style.verticalAlign = 'top';
                    });
                    accountCell.style.paddingLeft = '4px';
                    useCell.style.paddingRight = '4px';
                    useCell.style.textAlign = 'center';
                    useCell.style.verticalAlign = 'middle';

                    const accountInfo = document.createElement('div');
                    accountInfo.style.cssText = 'display:flex;align-items:center;gap:6px;';
                    const nameEl = document.createElement('div');
                    nameEl.style.cssText = 'font-weight:600;color:var(--text-primary);';
                    nameEl.textContent = accountLabel;
                    accountInfo.appendChild(nameEl);
                    const copyBtn = document.createElement('button');
                    copyBtn.type = 'button';
                    copyBtn.title = `Copy ${accountLabel} profile path`;
                    copyBtn.setAttribute('aria-label', `Copy ${accountLabel} profile path`);
                    copyBtn.style.cssText = 'display:inline-grid;place-items:center;width:22px;height:22px;padding:0;border:1px solid var(--border-color);border-radius:5px;background:transparent;color:var(--text-secondary);cursor:pointer;flex:none;';
                    copyBtn.innerHTML = '<svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="13" height="13" rx="2"></rect><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"></path></svg>';
                    copyBtn.onclick = async () => {
                        const path = String(account.codexHome || '');
                        if (!path) return;
                        try {
                            await navigator.clipboard.writeText(path);
                            copyBtn.style.color = '#34d399';
                            copyBtn.title = 'Profile path copied';
                            setTimeout(() => {
                                copyBtn.style.color = 'var(--text-secondary)';
                                copyBtn.title = `Copy ${accountLabel} profile path`;
                            }, 1200);
                        } catch (_) {
                            window.prompt('Copy Codex profile path:', path);
                        }
                    };
                    accountInfo.appendChild(copyBtn);
                    accountCell.appendChild(accountInfo);

                    const loadingNote = document.createElement('span');
                    loadingNote.textContent = 'Loading…';
                    loadingNote.style.cssText = 'color:var(--text-muted);font-size:.72rem;';
                    quotaCell.appendChild(loadingNote);

                    let currentEmail = '';

                    // Use button / active indicator
                    const useBtn = document.createElement('button');
                    useBtn.type = 'button';
                    useBtn.id = `codex-comparison-use-${account.id || 'default'}`;
                    useBtn.dataset.testid = 'codex-comparison-use';
                    useBtn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
                    useBtn.setAttribute('aria-label', isActive ? `Using ${accountLabel}` : `Switch to ${accountLabel}`);
                    if (isActive) {
                        useBtn.textContent = 'Used';
                        useBtn.style.cssText = 'padding:3px 8px;border:1px solid rgba(52,211,153,.5);border-radius:6px;background:rgba(16,185,129,.15);color:#34d399;font-size:.7rem;font-weight:600;cursor:default;';
                    } else {
                        useBtn.textContent = 'Use';
                        useBtn.style.cssText = 'padding:3px 8px;border:1px solid var(--border-color);border-radius:6px;background:transparent;color:var(--text-secondary);font-size:.7rem;cursor:pointer;';
                        useBtn.onmouseenter = () => { useBtn.style.borderColor = '#34d399'; useBtn.style.color = '#34d399'; };
                        useBtn.onmouseleave = () => { useBtn.style.borderColor = 'var(--border-color)'; useBtn.style.color = 'var(--text-secondary)'; };
                        useBtn.onclick = () => {
                            selectCodexUsageAccount(account.id);
                            closeCodexUsageComparison();
                        };
                    }

                    // AI Studio button (opens Google AI Studio in incognito with email if available)
                    const studioBtn = document.createElement('button');
                    studioBtn.type = 'button';
                    studioBtn.id = `codex-comparison-studio-${account.id || 'default'}`;
                    studioBtn.dataset.testid = 'codex-comparison-studio';
                    studioBtn.title = 'Open AI Studio';
                    studioBtn.setAttribute('aria-label', 'Open Google AI Studio');
                    studioBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 938 757"><defs><linearGradient id="upper" x1="0" y1="0" x2="1" y2="0" gradientUnits="objectBoundingBox"><stop offset="0%" stop-color="#08b96b"/><stop offset="34%" stop-color="#08b96b"/><stop offset="57%" stop-color="#168ed9"/><stop offset="100%" stop-color="#3182f6"/></linearGradient><radialGradient id="upperGlow" cx="59%" cy="95%" r="48%"><stop offset="0%" stop-color="#b8d938" stop-opacity=".72"/><stop offset="55%" stop-color="#15b994" stop-opacity=".25"/><stop offset="100%" stop-color="#15b994" stop-opacity="0"/></radialGradient><linearGradient id="lower" x1="0" y1="0" x2="1" y2="0" gradientUnits="objectBoundingBox"><stop offset="0%" stop-color="#3282f6"/><stop offset="43%" stop-color="#3282f6"/><stop offset="68%" stop-color="#f4bc12"/><stop offset="100%" stop-color="#f0444b"/></linearGradient><radialGradient id="lowerGlow" cx="61%" cy="60%" r="47%"><stop offset="0%" stop-color="#ffc20c" stop-opacity=".75"/><stop offset="56%" stop-color="#a3a94d" stop-opacity=".26"/><stop offset="100%" stop-color="#3282f6" stop-opacity="0"/></radialGradient><clipPath id="upperClip"><path d="M315 58H727C772 58 807 93 807 138c0 31-18 57-44 71L379 401c-20 12-42 19-64 19-99 0-179-80-179-179S216 58 315 58Z"/></clipPath><clipPath id="lowerClip"><path d="M217 723c-45 0-80-35-80-80 0-32 18-58 46-73l367-193c24-12 49-16 73-16 101 0 184 82 184 183S724 723 623 723H217Z"/></clipPath></defs><g clip-path="url(#upperClip)"><rect x="130" y="50" width="700" height="390" fill="url(#upper)"/><rect x="130" y="50" width="700" height="390" fill="url(#upperGlow)"/></g><g clip-path="url(#lowerClip)"><rect x="125" y="350" width="700" height="390" fill="url(#lower)"/><rect x="125" y="350" width="700" height="390" fill="url(#lowerGlow)"/></g></svg>';
                    const studioKey = account.id || 'default';
                    studioBtn.dataset.studioKey = studioKey;
                    studioBtn.dataset.email = '';
                    studioBtn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;margin-left:4px;border:1px solid var(--border-color);border-radius:6px;background:transparent;color:var(--text-secondary);font-size:.7rem;cursor:pointer;transition:border-color .14s,background .14s,color .14s,box-shadow .14s;';
                    applyCodexStudioBtnState(studioBtn, getLastCodexStudioAccount() === studioKey, false);
                    updateCodexStudioBtnTooltip(studioBtn, '');
                    studioBtn.onmouseenter = () => applyCodexStudioBtnState(studioBtn, studioBtn.dataset.lastClicked === 'true', true);
                    studioBtn.onmouseleave = () => applyCodexStudioBtnState(studioBtn, studioBtn.dataset.lastClicked === 'true', false);
                    studioBtn.onclick = async () => {
                        try { localStorage.setItem(CODEX_LAST_STUDIO_KEY, studioKey); } catch (_) {}
                        rows.querySelectorAll('[data-testid="codex-comparison-studio"]').forEach(btn => {
                            applyCodexStudioBtnState(btn, btn.dataset.studioKey === studioKey, btn === studioBtn);
                            updateCodexStudioBtnTooltip(btn, btn.dataset.email || '');
                        });
                        const continueUrl = encodeURIComponent('https://aistudio.google.com/');
                        const loginUrl = currentEmail
                            ? `https://accounts.google.com/AccountChooser?Email=${encodeURIComponent(currentEmail)}&continue=${continueUrl}`
                            : `https://accounts.google.com/AccountChooser?continue=${continueUrl}`;
                        const incognitoCmd = `start chrome --incognito "${loginUrl}"`;

                        try {
                            const response = await fetch('/api/open-external-command', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ command: incognitoCmd })
                            });
                            const result = await response.json();
                            if (!response.ok) {
                                console.warn('Could not open AI Studio:', result.error);
                            }
                        } catch (error) {
                            console.error('Error opening AI Studio:', error);
                        }
                    };

                    // Codex login button (starts Codex OAuth login and opens Chrome incognito)
                    const codexBtn = document.createElement('button');
                    codexBtn.type = 'button';
                    codexBtn.id = `codex-comparison-login-${account.id || 'default'}`;
                    codexBtn.dataset.testid = 'codex-comparison-login';
                    codexBtn.title = `Login Codex CLI in incognito for ${accountLabel}`;
                    codexBtn.setAttribute('aria-label', `Login Codex CLI in incognito for ${accountLabel}`);
                    codexBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M13.8 12H3"/></svg>';
                    codexBtn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;margin-left:4px;border:1px solid var(--border-color);border-radius:6px;background:transparent;color:var(--text-secondary);font-size:.7rem;cursor:pointer;';
                    codexBtn.onmouseenter = () => { codexBtn.style.borderColor = '#10b981'; codexBtn.style.color = '#10b981'; };
                    codexBtn.onmouseleave = () => { codexBtn.style.borderColor = 'var(--border-color)'; codexBtn.style.color = 'var(--text-secondary)'; };
                    codexBtn.onclick = async () => {
                        status.textContent = `Starting Codex login in Chrome incognito (${accountLabel})...`;
                        try {
                            const response = await fetch('/api/codex/login', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ accountId: account.id || '', email: currentEmail || '' })
                            });
                            const result = await response.json().catch(() => ({}));
                            if (!response.ok) {
                                status.textContent = `Could not start codex login: ${result.error || response.statusText}`;
                            } else {
                                status.textContent = `Opened Codex login in Chrome incognito for ${accountLabel}. Complete sign-in there, then refresh.`;
                            }
                        } catch (error) {
                            status.textContent = `Error starting codex login: ${error.message || error}`;
                        }
                    };

                    // Kiro login button (logs out current Kiro CLI account and opens Google login in Chrome incognito)
                    const kiroBtn = document.createElement('button');
                    kiroBtn.type = 'button';
                    kiroBtn.id = `codex-comparison-kiro-${account.id || 'default'}`;
                    kiroBtn.dataset.testid = 'codex-comparison-kiro';
                    kiroBtn.title = `Logout Kiro CLI & login with Google in incognito for ${accountLabel}`;
                    kiroBtn.setAttribute('aria-label', kiroBtn.title);
                    kiroBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" width="14" height="14" aria-hidden="true" focusable="false" style="display:block;"><path d="M18.8 0H5.2A5.2 5.2 0 000 5.2v13.6A5.2 5.2 0 005.2 24h13.6a5.2 5.2 0 005.2-5.2V5.2A5.2 5.2 0 0018.8 0z" fill="#9046FF"/><path d="M7.97 16.376c-1.644 3.642 1.86 4.556 4.443 2.424.76 2.39 3.608.607 4.631-1.247 2.251-4.084 1.342-8.249 1.108-9.108-1.6-5.859-9.6-5.869-10.976.03-.323 1.033-.328 2.206-.507 3.423-.09.617-.16 1.009-.393 1.655-.139.373-.323.7-.62 1.257-.458.865-.264 2.53 2.101 1.665l.224-.1h-.01l-.001.001z" fill="#fff"/><path d="M12.722 10.985c-.656 0-.755-.785-.755-1.252 0-.423.074-.756.218-.97a.61.61 0 01.537-.283c.229 0 .428.095.567.289.159.218.243.55.243.964 0 .785-.303 1.252-.805 1.252h-.005zm2.703 0c-.656 0-.755-.785-.755-1.252 0-.423.074-.756.219-.97a.61.61 0 01.536-.283c.229 0 .428.095.567.289.159.218.243.55.243.964 0 .785-.303 1.252-.805 1.252h-.005z" fill="#000"/></svg>';
                    kiroBtn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;margin-left:4px;border:1px solid var(--border-color);border-radius:6px;background:transparent;color:var(--text-secondary);font-size:.7rem;cursor:pointer;';
                    kiroBtn.onmouseenter = () => { kiroBtn.style.borderColor = '#9046FF'; };
                    kiroBtn.onmouseleave = () => { kiroBtn.style.borderColor = 'var(--border-color)'; };
                    kiroBtn.onclick = async () => {
                        if (kiroBtn.disabled) return;
                        kiroBtn.disabled = true;
                        kiroBtn.style.opacity = '0.55';
                        status.textContent = `Logging out Kiro CLI and starting Google login (${currentEmail || accountLabel})...`;
                        try {
                            const response = await fetch('/api/kiro/login', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ email: currentEmail || '' })
                            });
                            const result = await response.json().catch(() => ({}));
                            if (!response.ok) {
                                status.textContent = `Could not start Kiro login: ${result.error || response.statusText}`;
                            } else if (result.incognito) {
                                status.textContent = `Opened Kiro Google login in Chrome incognito for ${currentEmail || accountLabel}${result.loggedOut ? ' (logged out previous session)' : ''}. Sign in there, then refresh.`;
                            } else {
                                status.textContent = result.note || `Started Kiro login for ${currentEmail || accountLabel}. Complete sign-in in the browser.`;
                            }
                        } catch (error) {
                            status.textContent = `Error starting Kiro login: ${error.message || error}`;
                        } finally {
                            kiroBtn.disabled = false;
                            kiroBtn.style.opacity = '';
                        }
                    };

                    const buttonContainer = document.createElement('div');
                    buttonContainer.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:0;';
                    buttonContainer.appendChild(useBtn);
                    buttonContainer.appendChild(studioBtn);
                    buttonContainer.appendChild(kiroBtn);
                    buttonContainer.appendChild(codexBtn);
                    useCell.appendChild(buttonContainer);

                    row.append(accountCell, quotaCell, useCell);
                    rows.appendChild(row);

                    return {
                        applyResult(data, error) {
                            const email = data?.accountEmail || '';
                            currentEmail = email;
                            studioBtn.dataset.email = email;
                            kiroBtn.dataset.email = email;
                            kiroBtn.title = email
                                ? `Logout Kiro CLI & login with Google in incognito (${email})`
                                : `Logout Kiro CLI & login with Google in incognito for ${accountLabel}`;
                            kiroBtn.setAttribute('aria-label', kiroBtn.title);
                            nameEl.textContent = email ? `${accountLabel} · ${email}` : accountLabel;
                            updateCodexStudioBtnTooltip(studioBtn, email);
                            quotaCell.replaceChildren();
                            if (error) {
                                accountCell.title = error;
                                renderQuotaCell(quotaCell, [], 'Unavailable', account);
                            } else if (!data?.available) {
                                accountCell.title = data?.error || 'Quota unavailable';
                                renderQuotaCell(quotaCell, [], data?.error ? 'Not signed in' : '—', account);
                            } else {
                                accountCell.title = '';
                                const windows = Array.isArray(data.windows) ? data.windows : [];
                                const displayedWindow = windows.slice(0, 1);
                                renderQuotaCell(quotaCell, displayedWindow, '—', account);
                            }
                        },
                    };
                };

                const rowControllers = accounts.map(account => buildRowShell(account));
                let loadedCount = 0;
                status.textContent = `Loading 0/${accounts.length} profiles…`;

                await Promise.all(accounts.map(async (account, index) => {
                    try {
                        const query = new URLSearchParams({ cacheSeconds: String(getUsageServerCacheSeconds()) });
                        if (account.id) query.set('accountId', account.id);
                        const response = await fetch(`/api/codex/limits?${query}`);
                        const data = await response.json();
                        if (!response.ok) throw new Error(data.error || 'Could not load usage.');
                        if (generation !== codexUsageComparisonGeneration || !modal.classList.contains('show')) return;
                        rowControllers[index].applyResult(data, null);
                    } catch (error) {
                        if (generation !== codexUsageComparisonGeneration || !modal.classList.contains('show')) return;
                        rowControllers[index].applyResult(null, String(error.message || error));
                    }
                    loadedCount += 1;
                    if (loadedCount < accounts.length) {
                        status.textContent = `Loading ${loadedCount}/${accounts.length} profiles…`;
                    } else {
                        status.textContent = `${accounts.length} profile${accounts.length === 1 ? '' : 's'}. Click Use to switch the active account.`;
                    }
                }));
            } catch (error) {
                if (generation !== codexUsageComparisonGeneration || !modal.classList.contains('show')) return;
                status.textContent = String(error.message || error);
                rows.replaceChildren();
            }
        }

        async function openCodexUsageAccountMenu(event) {
            event.preventDefault();
            event.stopPropagation();
            const menu = document.getElementById('codex-usage-account-menu');
            if (!menu) return;
            try { await loadCodexUsageAccounts(); } catch (_) { /* Existing accounts remain usable from the cached list. */ }
            const selectedId = getSelectedCodexUsageAccount();
            menu.replaceChildren();

            const heading = document.createElement('div');
            heading.className = 'codex-usage-menu-heading';
            heading.textContent = 'Show Codex quota for';
            menu.appendChild(heading);

            const options = [{ id: '', name: 'Default (current CLI login)' }, ...codexUsageAccounts];
            options.forEach((account, index) => {
                const option = document.createElement('button');
                option.type = 'button';
                option.id = `codex-usage-account-option-${account.id || 'default'}`;
                option.className = 'codex-usage-menu-option';
                option.dataset.testid = 'codex-usage-account-option';
                option.setAttribute('role', 'menuitemradio');
                option.setAttribute('aria-checked', account.id === selectedId ? 'true' : 'false');
                const check = document.createElement('span');
                check.className = 'codex-usage-menu-check';
                check.setAttribute('aria-hidden', 'true');
                check.textContent = account.id === selectedId ? '✓' : '';
                const label = document.createElement('span');
                label.textContent = account.name;
                option.append(check, label);
                option.addEventListener('click', () => selectCodexUsageAccount(account.id));
                menu.appendChild(option);
                if (index === 0 && codexUsageAccounts.length === 0) {
                    const empty = document.createElement('div');
                    empty.textContent = 'Add other profiles in AI Usage & Accounts settings.';
                    empty.style.cssText = 'padding:2px 9px 7px 31px;color:var(--text-muted);font-size:11px;';
                    menu.appendChild(empty);
                }
            });

            const separator = document.createElement('div');
            separator.className = 'codex-usage-menu-separator';
            menu.appendChild(separator);
            const manage = document.createElement('button');
            manage.type = 'button';
            manage.id = 'codex-usage-account-manage';
            manage.className = 'codex-usage-menu-manage';
            manage.dataset.testid = 'codex-usage-account-manage';
            manage.textContent = 'Manage accounts…';
            manage.addEventListener('click', () => {
                closeCodexUsageAccountMenu();
                openSettingsModal();
                switchSettingsTab('ai-usage');
            });
            menu.appendChild(manage);

            menu.setAttribute('aria-hidden', 'false');
            const bounds = menu.getBoundingClientRect();
            const left = Math.max(8, Math.min(event.clientX, window.innerWidth - bounds.width - 8));
            let top = event.clientY + 6;
            if (top + bounds.height > window.innerHeight - 8) top = event.clientY - bounds.height - 6;
            top = Math.max(8, Math.min(top, window.innerHeight - bounds.height - 8));
            menu.style.left = `${left}px`;
            menu.style.top = `${top}px`;
        }

        function closeCodexUsageAccountMenu() {
            const menu = document.getElementById('codex-usage-account-menu');
            if (menu) menu.setAttribute('aria-hidden', 'true');
        }

        document.addEventListener('pointerdown', event => {
            const menu = document.getElementById('codex-usage-account-menu');
            if (menu && menu.getAttribute('aria-hidden') === 'false' && !menu.contains(event.target)) closeCodexUsageAccountMenu();
        });

        async function addCodexUsageAccount() {
            const nameInput = document.getElementById('settings-codex-account-name');
            const homeInput = document.getElementById('settings-codex-account-home');
            const name = nameInput?.value.trim();
            const codexHome = homeInput?.value.trim();
            try {
                const response = await fetch('/api/codex/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, codexHome }) });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not add Codex account.');
                if (nameInput) nameInput.value = '';
                if (homeInput) homeInput.value = '';
                localStorage.setItem('codex-usage-account', data.account.id);
                await loadCodexUsageAccounts();
                loadCodexLimits(true);
            } catch (error) {
                alert(String(error.message || error));
            }
        }

        async function removeCodexUsageAccount(accountId) {
            const account = codexUsageAccounts.find(item => item.id === accountId);
            if (!account) return;
            try {
                const response = await fetch('/api/codex/accounts', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: accountId }) });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not remove Codex profile.');
                if (getSelectedCodexUsageAccount() === accountId) localStorage.removeItem('codex-usage-account');
                await loadCodexUsageAccounts();
                loadCodexLimits(true);
            } catch (error) {
                alert(String(error.message || error));
            }
        }

        function openCodexAccountEditRow(accountId) {
            const account = codexUsageAccounts.find(a => a.id === accountId);
            if (!account) return;
            const nameInput = document.getElementById('codex-account-edit-name');
            const homeInput = document.getElementById('codex-account-edit-home');
            const errorEl = document.getElementById('codex-account-edit-error');
            const modal = document.getElementById('codex-account-edit-modal');
            if (!nameInput || !homeInput || !modal) return;
            nameInput.value = account.name;
            homeInput.value = account.codexHome || '';
            if (errorEl) { errorEl.style.display = 'none'; errorEl.textContent = ''; }
            modal.dataset.editAccountId = accountId;
            modal.classList.add('show');
            setTimeout(() => nameInput.focus(), 60);
        }

        function closeCodexAccountEditModal() {
            const modal = document.getElementById('codex-account-edit-modal');
            if (modal) { modal.classList.remove('show'); delete modal.dataset.editAccountId; }
        }

        async function saveCodexAccountEdit() {
            const modal = document.getElementById('codex-account-edit-modal');
            const nameInput = document.getElementById('codex-account-edit-name');
            const homeInput = document.getElementById('codex-account-edit-home');
            const errorEl = document.getElementById('codex-account-edit-error');
            const saveBtn = document.getElementById('codex-account-edit-save');
            const accountId = modal?.dataset.editAccountId;
            if (!accountId || !nameInput || !homeInput) return;
            const name = nameInput.value.trim();
            const codexHome = homeInput.value.trim();
            if (!name) { if (errorEl) { errorEl.textContent = 'Enter a label.'; errorEl.style.display = ''; } nameInput.focus(); return; }
            if (!codexHome) { if (errorEl) { errorEl.textContent = 'Enter the profile folder path.'; errorEl.style.display = ''; } homeInput.focus(); return; }
            if (saveBtn) saveBtn.disabled = true;
            if (errorEl) { errorEl.style.display = 'none'; errorEl.textContent = ''; }
            try {
                const response = await fetch('/api/codex/accounts', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: accountId, name, codexHome }) });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not save changes.');
                closeCodexAccountEditModal();
                await loadCodexUsageAccounts();
                loadCodexLimits(true);
            } catch (error) {
                if (errorEl) { errorEl.textContent = String(error.message || error); errorEl.style.display = ''; }
            } finally {
                if (saveBtn) saveBtn.disabled = false;
            }
        }

        async function saveCodexAccountRename(accountId, newName) {
            const name = (newName || '').trim();
            if (!name) return;
            try {
                const response = await fetch('/api/codex/accounts', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: accountId, name }) });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not rename Codex profile.');
                await loadCodexUsageAccounts();
                loadCodexLimits(true);
            } catch (error) {
                alert(String(error.message || error));
                await loadCodexUsageAccounts();
            }
        }
        async function loadKiroUsageAccounts() {
            const response = await fetch('/api/kiro/accounts');
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not load Kiro accounts.');
            kiroUsageAccounts = Array.isArray(data.accounts) ? data.accounts : [];
            kiroDefaultHome = String(data.defaultKiroHome || '');
            const selected = getSelectedKiroUsageAccount();
            const select = document.getElementById('settings-kiro-usage-account');
            if (select) {
                select.innerHTML = '<option value="">Default (current CLI login)</option>' + kiroUsageAccounts.map(account =>
                    `<option value="${escapeHtml(account.id)}">${escapeHtml(account.name)}</option>`
                ).join('');
                select.value = kiroUsageAccounts.some(account => account.id === selected) ? selected : '';
                if (selected && !select.value) localStorage.removeItem('kiro-usage-account');
            }
            const list = document.getElementById('settings-kiro-account-list');
            if (list) list.innerHTML = kiroUsageAccounts.length ? kiroUsageAccounts.map(account =>
                `<div data-testid="kiro-usage-account" style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;background:var(--bg-main);border:1px solid var(--border-color);border-radius:5px;font-size:.72rem;min-width:0;">
                    <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(account.kiroHome)}"><strong>${escapeHtml(account.name)}</strong><span style="color:var(--text-muted);"> · ${escapeHtml(account.kiroHome)}</span></span>
                    <button type="button" aria-label="Remove ${escapeHtml(account.name)}" onclick="removeKiroUsageAccount('${escapeHtml(account.id)}')" style="flex:none;padding:2px 7px;background:transparent;border:1px solid var(--border-color);border-radius:4px;color:var(--text-secondary);cursor:pointer;">Remove</button>
                </div>`
            ).join('') : '<div style="font-size:.68rem;color:var(--text-muted);">No additional Kiro profiles added.</div>';
        }

        function selectKiroUsageAccount(accountId) {
            if (accountId) localStorage.setItem('kiro-usage-account', accountId);
            else localStorage.removeItem('kiro-usage-account');
            const select = document.getElementById('settings-kiro-usage-account');
            if (select) select.value = accountId || '';
            loadKiroUsage(true);
            if (document.getElementById('agent-session-picker-modal')?.classList.contains('show')) openAgentSessionPicker();
        }

        async function addKiroUsageAccount() {
            const nameInput = document.getElementById('settings-kiro-account-name');
            const homeInput = document.getElementById('settings-kiro-account-home');
            const name = nameInput?.value.trim();
            const kiroHome = homeInput?.value.trim();
            try {
                const response = await fetch('/api/kiro/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, kiroHome }) });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not add Kiro account.');
                if (nameInput) nameInput.value = '';
                if (homeInput) homeInput.value = '';
                localStorage.setItem('kiro-usage-account', data.account.id);
                await loadKiroUsageAccounts();
                loadKiroUsage(true);
            } catch (error) {
                alert(String(error.message || error));
            }
        }

        async function removeKiroUsageAccount(accountId) {
            const account = kiroUsageAccounts.find(item => item.id === accountId);
            if (!account) return;
            try {
                const response = await fetch('/api/kiro/accounts', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: accountId }) });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not remove Kiro profile.');
                if (getSelectedKiroUsageAccount() === accountId) localStorage.removeItem('kiro-usage-account');
                await loadKiroUsageAccounts();
                loadKiroUsage(true);
            } catch (error) {
                alert(String(error.message || error));
            }
        }

        async function openAgentSessionPicker() {
            if (!activeProject) {
                alert('Open a workspace first to continue a Codex chat.');
                return;
            }
            const modal = document.getElementById('agent-session-picker-modal');
            const input = document.getElementById('agent-session-search');
            const list = document.getElementById('agent-session-list');
            const count = document.getElementById('agent-session-picker-count');
            const title = document.getElementById('agent-session-picker-title');
            renderAgentSessionNewButtons();
            modal.classList.add('show');
            document.getElementById('agent-session-picker-btn')?.setAttribute('aria-expanded', 'true');
            input.value = '';
            selectedAgentSessionKeys.clear();
            agentSessionSelectionMode = false;
            syncAgentSessionShowAllButton();
            title.textContent = agentSessionShowAll ? 'All saved AI agent sessions' : `Continue a chat in ${activeProject}`;
            count.textContent = 'Loading saved sessions…';
            list.innerHTML = '<div style="padding:24px 12px;text-align:center;color:#888;font-size:.8rem;">Loading agent sessions…</div>';
            loadCodexLimits(false);
            try {
                const response = await fetch(agentSessionsApiUrl(activeProject));
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not load agent sessions.');
                agentSavedSessions = data.sessions || [];
                count.textContent = agentSessionCountLabel(agentSavedSessions.length);
                filterAgentSessions();
                input.focus();
            } catch (error) {
                count.textContent = 'Could not load saved sessions';
                list.innerHTML = `<div style="padding:24px 12px;text-align:center;color:#fca5a5;font-size:.8rem;">${escapeHtml(String(error.message || error))}</div>`;
            }
        }

        function closeAgentSessionPicker() {
            document.getElementById('agent-session-picker-modal')?.classList.remove('show');
            document.getElementById('agent-session-picker-btn')?.setAttribute('aria-expanded', 'false');
        }

        function toggleAgentSessionSelectionMode() {
            agentSessionSelectionMode = !agentSessionSelectionMode;
            if (!agentSessionSelectionMode) selectedAgentSessionKeys.clear();
            const toggle = document.getElementById('agent-session-selection-mode-toggle');
            const selectAllLabel = document.getElementById('agent-session-select-all-label');
            const selectionCount = document.getElementById('agent-session-selection-count');
            const deleteButton = document.getElementById('agent-session-delete-selected');
            const cleanupButton = document.getElementById('agent-session-storage-cleanup-btn');
            if (toggle) toggle.textContent = agentSessionSelectionMode ? 'Done' : 'Select';
            if (selectAllLabel) selectAllLabel.style.display = agentSessionSelectionMode ? 'flex' : 'none';
            if (selectionCount) selectionCount.style.display = agentSessionSelectionMode ? 'inline' : 'none';
            if (deleteButton) deleteButton.style.display = agentSessionSelectionMode ? 'inline-block' : 'none';
            if (cleanupButton) cleanupButton.style.display = agentSessionSelectionMode ? 'none' : 'inline-flex';
            filterAgentSessions();
        }

        function _formatStorageBytes(bytes) {
            const n = Number(bytes) || 0;
            if (n < 1024) return `${n} B`;
            if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
            if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
            return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
        }

        async function cleanAgentSessionStorage() {
            const btn = document.getElementById('agent-session-storage-cleanup-btn');
            const origText = btn ? btn.textContent : 'Clean storage';
            if (btn) { btn.disabled = true; btn.textContent = 'Scanning…'; }
            try {
                const scanRes = await fetch('/api/agent/storage-cleanup', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ dry_run: true }),
                });
                const scan = await scanRes.json();
                if (!scanRes.ok) throw new Error(scan.error || 'Could not scan storage.');
                const items = scan.items || [];
                if (!items.length) {
                    if (typeof showAgentSessionErrorModal === 'function') {
                        showAgentSessionErrorModal({
                            title: 'Storage is already clean',
                            summary: 'No empty Kiro folders, stale cache entries, inactive Compare sandboxes, unused Pi transcripts, or uncompacted Antigravity DB space found.',
                            note: (scan.warnings && scan.warnings.length) ? scan.warnings.join(' · ') : '',
                            failures: [],
                        });
                    } else {
                        alert('Storage is already clean.');
                    }
                    return;
                }
                const summaryLines = items.map(it =>
                    `• ${it.label}: ${it.count} item${it.count === 1 ? '' : 's'}${it.bytes ? ` (${_formatStorageBytes(it.bytes)})` : ''}`
                );
                const msg = `Clean up ${scan.total_count} unused item${scan.total_count === 1 ? '' : 's'} (~${_formatStorageBytes(scan.bytes_freed)})?\n\n${summaryLines.join('\n')}\n\nActive & saved conversations are not touched.`;
                const confirmed = (typeof showConfirmDialog === 'function')
                    ? await showConfirmDialog('Clean Agent & Chat Storage', msg, 'Clean now', 'Cancel')
                    : confirm(msg);
                if (!confirmed) return;

                if (btn) btn.textContent = 'Cleaning…';
                const cleanRes = await fetch('/api/agent/storage-cleanup', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ dry_run: false }),
                });
                const cleaned = await cleanRes.json();
                if (!cleanRes.ok) throw new Error(cleaned.error || 'Storage cleanup failed.');
                const cleanedItems = (cleaned.items || []).map(it => ({
                    agent: it.category,
                    title: `${it.label} (${it.count})`,
                    message: it.bytes ? `Reclaimed ${_formatStorageBytes(it.bytes)}` : 'Removed empty folders',
                }));
                if (typeof showAgentSessionErrorModal === 'function') {
                    showAgentSessionErrorModal({
                        title: `Storage cleaned (${_formatStorageBytes(cleaned.bytes_freed)} freed)`,
                        summary: `Cleaned ${cleaned.total_count} item${cleaned.total_count === 1 ? '' : 's'}.`,
                        note: (cleaned.warnings && cleaned.warnings.length) ? cleaned.warnings.join(' · ') : '',
                        failures: cleanedItems,
                        agentNames: { kiro: 'Kiro', cache: 'Cache', antigravity: 'Antigravity', compare: 'Compare', pi: 'Pi' },
                    });
                } else {
                    alert(`Storage cleaned: ${cleaned.total_count} items (${_formatStorageBytes(cleaned.bytes_freed)} freed).`);
                }
            } catch (error) {
                const msg = String(error.message || error);
                if (typeof showAgentSessionErrorModal === 'function') {
                    showAgentSessionErrorModal({
                        title: 'Storage cleanup failed',
                        failures: [{ agent: 'cache', title: 'Storage Cleanup', message: msg }],
                        agentNames: { cache: 'System' },
                    });
                } else {
                    alert(msg);
                }
            } finally {
                if (btn) { btn.disabled = false; btn.textContent = origText; }
            }
        }

        function agentSessionSelectionKey(session) {
            return JSON.stringify([session.agent, session.sessionId, session.sessionPath || '']);
        }

        function updateAgentSessionSelectionControls(visibleSessions = null) {
            const selectedCount = selectedAgentSessionKeys.size;
            const count = document.getElementById('agent-session-selection-count');
            const deleteButton = document.getElementById('agent-session-delete-selected');
            const selectAll = document.getElementById('agent-session-select-all');
            if (count) count.textContent = `${selectedCount} selected`;
            if (deleteButton) {
                deleteButton.disabled = selectedCount === 0;
                deleteButton.style.opacity = selectedCount ? '1' : '.5';
                deleteButton.textContent = selectedCount ? `Delete selected (${selectedCount})` : 'Delete selected';
            }
            if (selectAll) {
                const eligible = (visibleSessions || []).filter(session => !session.isReadOnlySession || session.agent === 'antigravity');
                const selectedVisible = eligible.filter(session => selectedAgentSessionKeys.has(agentSessionSelectionKey(session))).length;
                selectAll.checked = eligible.length > 0 && selectedVisible === eligible.length;
                selectAll.indeterminate = selectedVisible > 0 && selectedVisible < eligible.length;
                selectAll.disabled = eligible.length === 0;
            }
        }

        function toggleAgentSessionSelection(session, selected) {
            const key = agentSessionSelectionKey(session);
            if (selected) selectedAgentSessionKeys.add(key);
            else selectedAgentSessionKeys.delete(key);
            filterAgentSessions();
        }

        function toggleAllVisibleAgentSessions(selected) {
            const query = (document.getElementById('agent-session-search')?.value || '').trim().toLowerCase();
            const visible = agentSavedSessions.filter(session =>
                `${session.agent} ${session.originAgent || ''} ${session.activeAgent || ''} ${session.codexAccountName || ''} ${session.kiroAccountName || ''} ${session.workspaceName || ''} ${session.title} ${session.cwd} ${session.sessionId}`.toLowerCase().includes(query)
            ).filter(session => !session.isReadOnlySession || session.agent === 'antigravity');
            visible.forEach(session => {
                const key = agentSessionSelectionKey(session);
                if (selected) selectedAgentSessionKeys.add(key);
                else selectedAgentSessionKeys.delete(key);
            });
            filterAgentSessions();
        }

        async function deleteSelectedAgentSessions() {
            const sessions = agentSavedSessions.filter(session => selectedAgentSessionKeys.has(agentSessionSelectionKey(session)) && (!session.isReadOnlySession || session.agent === 'antigravity'));
            if (!sessions.length) return;
            const project = activeProject;
            if (!project) return;
            const agentNames = { codex: 'Codex', pi: 'Pi', kiro: 'Kiro CLI', antigravity: 'Antigravity CLI', freebuff: 'Freebuff' };
            if (!confirm(`Permanently delete ${sessions.length} selected saved ${sessions.length === 1 ? 'session' : 'sessions'}? This removes only the selected agent sessions; other agent sessions in linked conversations remain. Close them in their agents first if they are still running. This cannot be undone.`)) return;

            const deleteButton = document.getElementById('agent-session-delete-selected');
            if (deleteButton) { deleteButton.disabled = true; deleteButton.textContent = 'Deleting…'; }
            const failures = [];
            for (const session of sessions) {
                try {
                    const response = await fetch('/api/agent/session', {
                        method: 'DELETE',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ project, agent: session.agent, sessionId: session.sessionId, sessionPath: session.sessionPath, allowAll: agentSessionShowAll }),
                    });
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error || 'Delete failed');
                    selectedAgentSessionKeys.delete(agentSessionSelectionKey(session));
                    agentSavedSessions = agentSavedSessions.filter(item => agentSessionSelectionKey(item) !== agentSessionSelectionKey(session));
                } catch (error) {
                    failures.push({
                        agent: session.agent,
                        sessionId: session.sessionId || '',
                        sessionPath: session.sessionPath || '',
                        title: session.title || session.sessionId,
                        message: String(error.message || error),
                    });
                }
            }
            try {
                const response = await fetch(agentSessionsApiUrl(project));
                if (response.ok) {
                    const data = await response.json();
                    agentSavedSessions = data.sessions || agentSavedSessions;
                }
            } catch (_) {}
            const count = document.getElementById('agent-session-picker-count');
            if (count) count.textContent = agentSessionCountLabel(agentSavedSessions.length);
            filterAgentSessions();
            if (failures.length) {
                const deletedCount = sessions.length - failures.length;
                const hasLockedAntigravity = failures.some(failure =>
                    failure.agent === 'antigravity' && /WinError 32|WinError 33|still open by another process|being used by another process|close this antigravity conversation/i.test(failure.message)
                );
                const followUp = hasLockedAntigravity
                    ? 'Windows reports that a conversation file is still open by another process. This does not necessarily mean AGY is active; wait for the file handle to be released, then retry the still-selected rows.'
                    : 'The failed rows remain selected so you can retry them.';
                showAgentSessionErrorModal({
                    title: `Could not delete ${failures.length} of ${sessions.length} selected ${sessions.length === 1 ? 'session' : 'sessions'}`,
                    summary: `Deleted ${deletedCount} of ${sessions.length} selected sessions.`,
                    note: followUp,
                    failures,
                    agentNames,
                });
            }
        }

        let _agentSessionErrorReportText = '';

        function _escapeAgentSessionErrorHtml(value) {
            return String(value ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function showAgentSessionErrorModal({ title, summary = '', note = '', failures = [], agentNames = {} }) {
            const modal = document.getElementById('agent-session-error-modal');
            const titleEl = document.getElementById('agent-session-error-title');
            const summaryEl = document.getElementById('agent-session-error-summary');
            const noteEl = document.getElementById('agent-session-error-note');
            const listEl = document.getElementById('agent-session-error-list');
            const copyLabel = document.getElementById('agent-session-error-copy-label');

            const names = { codex: 'Codex', pi: 'Pi', kiro: 'Kiro CLI', antigravity: 'Antigravity CLI', freebuff: 'Freebuff', ...agentNames };
            const reportLines = [title];
            if (summary) reportLines.push(summary);
            if (note) reportLines.push('', note);
            if (failures.length) {
                reportLines.push('', `Failed (${failures.length}):`);
                failures.forEach((item, idx) => {
                    const label = names[item.agent] || item.agent || 'Session';
                    const cleanTitle = String(item.title || item.sessionId || 'Untitled').replace(/\s+/g, ' ').trim();
                    reportLines.push(`${idx + 1}. [${label}] ${cleanTitle}`);
                    if (item.sessionId) reportLines.push(`   ID: ${item.sessionId}`);
                    if (item.sessionPath) reportLines.push(`   Path: ${item.sessionPath}`);
                    reportLines.push(`   Error: ${item.message || 'Delete failed'}`);
                });
            }
            _agentSessionErrorReportText = reportLines.join('\n');

            if (!modal || !listEl) {
                alert(_agentSessionErrorReportText);
                return;
            }
            if (titleEl) titleEl.textContent = title || 'Could not delete session';
            if (summaryEl) {
                summaryEl.textContent = summary;
                summaryEl.style.display = summary ? '' : 'none';
            }
            if (noteEl) {
                noteEl.textContent = note;
                noteEl.style.display = note ? '' : 'none';
            }
            if (copyLabel) copyLabel.textContent = 'Copy errors';

            listEl.innerHTML = failures.map(item => {
                const label = _escapeAgentSessionErrorHtml(names[item.agent] || item.agent || 'Session');
                const cleanTitle = String(item.title || item.sessionId || 'Untitled').replace(/\s+/g, ' ').trim();
                const shortTitle = cleanTitle.length > 140 ? cleanTitle.slice(0, 137) + '...' : cleanTitle;
                const sidHtml = item.sessionId
                    ? `<div style="font-size:.66rem;color:#64748b;font-family:'Fira Code',monospace;margin-top:2px;user-select:text;">${_escapeAgentSessionErrorHtml(item.sessionId)}</div>`
                    : '';
                return `<div style="padding:9px 11px;border-radius:8px;background:#111318;border:1px solid rgba(255,255,255,.08);user-select:text;">
                    <div style="display:flex;align-items:baseline;gap:7px;min-width:0;">
                        <span style="flex:none;font-size:.64rem;font-weight:700;padding:1px 6px;border-radius:4px;background:rgba(148,163,184,.14);color:#cbd5e1;">${label}</span>
                        <span title="${_escapeAgentSessionErrorHtml(cleanTitle)}" style="font-size:.76rem;color:#e5e7eb;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${_escapeAgentSessionErrorHtml(shortTitle)}</span>
                    </div>
                    ${sidHtml}
                    <div style="font-size:.71rem;color:#fca5a5;margin-top:5px;line-height:1.4;word-break:break-word;">${_escapeAgentSessionErrorHtml(item.message || 'Delete failed')}</div>
                </div>`;
            }).join('');

            modal.classList.add('show');
            document.getElementById('agent-session-error-ok')?.focus();
        }

        function closeAgentSessionErrorModal() {
            document.getElementById('agent-session-error-modal')?.classList.remove('show');
        }

        async function copyAgentSessionErrors() {
            const text = _agentSessionErrorReportText || '';
            if (!text) return;
            const copyLabel = document.getElementById('agent-session-error-copy-label');
            let copied = false;
            try {
                if (navigator.clipboard && window.isSecureContext) {
                    await navigator.clipboard.writeText(text);
                    copied = true;
                }
            } catch (_) {}
            if (!copied) {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                try {
                    copied = document.execCommand('copy');
                } catch (_) {}
                ta.remove();
            }
            if (copyLabel) {
                copyLabel.textContent = copied ? '✓ Copied' : 'Copy failed';
                setTimeout(() => {
                    if (copyLabel) copyLabel.textContent = 'Copy errors';
                }, 1800);
            }
        }

        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                const errorModal = document.getElementById('agent-session-error-modal');
                if (errorModal && errorModal.classList.contains('show')) {
                    event.stopPropagation();
                    closeAgentSessionErrorModal();
                }
            }
        }, true);

        function syncCodexLimitAutoRefreshSettings() {
            const enabled = document.getElementById('settings-codex-limit-auto-refresh')?.checked === true;
            const intervalSelect = document.getElementById('settings-codex-limit-refresh-interval');
            if (intervalSelect) intervalSelect.disabled = !enabled;
        }

        function startCodexLimitsAutoRefresh() {
            if (codexLimitsAutoRefreshIntervalId !== null) {
                clearInterval(codexLimitsAutoRefreshIntervalId);
                codexLimitsAutoRefreshIntervalId = null;
            }
            if (localStorage.getItem('codex-limit-auto-refresh') === 'false') return;
            const intervalMinutes = Number(localStorage.getItem('codex-limit-refresh-interval')) || 5;
            codexLimitsAutoRefreshIntervalId = setInterval(() => {
                if (document.visibilityState === 'visible') {
                    loadCodexLimits(true, false);
                    loadKiroUsage(true, false);
                    loadAntigravityUsage(true, false);
                }
            }, intervalMinutes * 60 * 1000);
        }

        function getUsageBrowserCacheTtlMs() {
            const configuredMinutes = localStorage.getItem('ai-usage-browser-cache-minutes');
            if (configuredMinutes !== null) return Math.max(0, Number(configuredMinutes) || 0) * 60 * 1000;
            if (localStorage.getItem('codex-limit-auto-refresh') === 'false') return 2 * 60 * 1000;
            return (Number(localStorage.getItem('codex-limit-refresh-interval')) || 5) * 60 * 1000;
        }

        function getUsageServerCacheSeconds() {
            const configuredSeconds = localStorage.getItem('ai-usage-server-cache-seconds');
            return configuredSeconds === null ? 120 : Math.max(0, Math.min(3600, Number(configuredSeconds) || 0));
        }

        function readUsageBrowserCache(cacheKey, forceRefresh) {
            if (forceRefresh) return null;
            try {
                const saved = JSON.parse(localStorage.getItem(cacheKey) || 'null');
                if (saved?.data?.available && Date.now() - Number(saved.savedAt) < getUsageBrowserCacheTtlMs()) return saved.data;
            } catch (_) { /* Ignore stale or malformed browser cache entries. */ }
            return null;
        }

        function writeUsageBrowserCache(cacheKey, data) {
            if (!data?.available) return;
            try { localStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), data })); }
            catch (_) { /* Usage caching is optional if browser storage is unavailable. */ }
        }

        function setQuotaTooltip(button, provider, details, ariaLabel = '', richContent = null) {
            if (!button) return;
            button.dataset.quotaProvider = provider;
            button.dataset.quotaDetails = String(details || '');
            button._quotaTooltipRichContent = richContent;
            button.removeAttribute('title');
            if (ariaLabel) button.setAttribute('aria-label', ariaLabel);
        }

        function showQuotaDetailsTooltip(button) {
            let tooltip = document.getElementById('quota-details-tooltip');
            if (!tooltip) {
                tooltip = document.createElement('div');
                tooltip.id = 'quota-details-tooltip';
                tooltip.setAttribute('role', 'tooltip');
                const heading = document.createElement('div');
                heading.className = 'quota-tooltip-heading';
                const dot = document.createElement('span');
                dot.className = 'quota-tooltip-dot';
                const provider = document.createElement('span');
                provider.className = 'quota-tooltip-provider';
                heading.append(dot, provider);
                const content = document.createElement('div');
                content.className = 'quota-tooltip-content';
                tooltip.append(heading, content);
                document.body.appendChild(tooltip);
            }
            tooltip.querySelector('.quota-tooltip-provider').textContent = button.dataset.quotaProvider || 'Usage';
            tooltip.dataset.quotaProvider = button.dataset.quotaProvider || '';
            const content = tooltip.querySelector('.quota-tooltip-content');
            const richContent = button._quotaTooltipRichContent;
            if (richContent && Array.isArray(richContent.lines)) {
                content.classList.add('quota-tooltip-rich');
                content.replaceChildren();
                if (richContent.intro) {
                    const intro = document.createElement('div');
                    intro.className = 'quota-tooltip-intro';
                    intro.textContent = richContent.intro;
                    content.appendChild(intro);
                }
                if (richContent.subheading) {
                    const subheading = document.createElement('div');
                    subheading.textContent = richContent.subheading;
                    content.appendChild(subheading);
                }
                richContent.lines.forEach(item => {
                    const row = document.createElement('div');
                    row.className = 'quota-tooltip-line';
                    const label = document.createElement('span');
                    label.textContent = `${item.label}:`;
                    const percent = document.createElement('span');
                    percent.className = 'quota-tooltip-percent';
                    percent.textContent = item.percent;
                    const suffix = document.createElement('span');
                    suffix.textContent = item.suffix || '';
                    row.append(label, percent, suffix);
                    content.appendChild(row);
                });
                if (richContent.footer) {
                    const footer = document.createElement('div');
                    footer.className = 'quota-tooltip-footer';
                    footer.textContent = richContent.footer;
                    content.appendChild(footer);
                }
            } else {
                content.classList.remove('quota-tooltip-rich');
                content.textContent = button.dataset.quotaDetails || '';
            }
            const accents = { Codex: '#34d399', Kiro: '#a78bfa', Antigravity: '#22d3ee' };
            tooltip.style.setProperty('--quota-tooltip-accent', accents[button.dataset.quotaProvider] || '#38bdf8');
            tooltip.classList.add('visible');
            button.setAttribute('aria-describedby', tooltip.id);
            const bounds = button.getBoundingClientRect();
            const tooltipBounds = tooltip.getBoundingClientRect();
            const left = Math.max(10, Math.min(bounds.left, window.innerWidth - tooltipBounds.width - 10));
            const above = bounds.top - tooltipBounds.height - 9;
            const top = above >= 8 ? above : Math.min(window.innerHeight - tooltipBounds.height - 8, bounds.bottom + 9);
            tooltip.style.left = `${left}px`;
            tooltip.style.top = `${Math.max(8, top)}px`;
        }

        function hideQuotaDetailsTooltip(button) {
            document.getElementById('quota-details-tooltip')?.classList.remove('visible');
            button?.removeAttribute('aria-describedby');
        }

        document.addEventListener('pointerover', event => {
            const button = event.target.closest?.('[data-quota-tooltip]');
            if (!button || event.relatedTarget?.closest?.('[data-quota-tooltip]') === button) return;
            showQuotaDetailsTooltip(button);
        });
        document.addEventListener('pointerout', event => {
            const button = event.target.closest?.('[data-quota-tooltip]');
            if (!button || event.relatedTarget?.closest?.('[data-quota-tooltip]') === button) return;
            hideQuotaDetailsTooltip(button);
        });
        document.addEventListener('focusin', event => {
            const button = event.target.closest?.('[data-quota-tooltip]');
            if (button) showQuotaDetailsTooltip(button);
        });
        document.addEventListener('focusout', event => {
            const button = event.target.closest?.('[data-quota-tooltip]');
            if (button) hideQuotaDetailsTooltip(button);
        });
        window.addEventListener('scroll', () => hideQuotaDetailsTooltip(), true);
        window.addEventListener('resize', () => hideQuotaDetailsTooltip());

        function prepareQuotaValueForAccount(value, accountId) {
            const key = String(accountId || 'default');
            if (value.dataset.accountId !== key) {
                value.dataset.accountId = key;
                value.textContent = '--';
            }
        }

        function showQuotaUnavailableValue(value) {
            if (!/%\s*$/.test(value.textContent.trim())) value.textContent = '--';
        }

        async function loadCodexLimits(forceRefresh = false, queueIfBusy = true) {
            if (codexLimitsLoadInFlight) {
                if (forceRefresh && queueIfBusy) codexLimitsRefreshQueued = true;
                return;
            }
            codexLimitsLoadInFlight = true;
            const button = document.getElementById('monitor-codex-quota');
            const value = document.getElementById('monitor-codex-quota-value');
            const icon = document.getElementById('monitor-codex-icon');
            if (!button || !value) { codexLimitsLoadInFlight = false; return; }
            button.style.display = 'inline-flex';
            button.disabled = true;
            if (icon && !icon.childElementCount) icon.innerHTML = agentSessionIconMarkup('codex', 13, 'monitor-codex-quota');
            let accountId = getSelectedCodexUsageAccount();
            try {
                prepareQuotaValueForAccount(value, accountId);
                const selectedAccount = codexUsageAccounts.find(account => account.id === accountId);
                const shownAccountName = selectedAccount?.name || 'Default';
                const cacheKey = `ai-usage-cache:codex:identity-v3:${accountId || 'default'}`;
                let data = readUsageBrowserCache(cacheKey, forceRefresh);
                if (!data) {
                    const query = new URLSearchParams();
                    if (forceRefresh) query.set('refresh', 'true');
                    query.set('cacheSeconds', String(getUsageServerCacheSeconds()));
                    if (accountId) query.set('accountId', accountId);
                    const response = await fetch(`/api/codex/limits${query.size ? `?${query}` : ''}`);
                    data = await response.json();
                    if (!response.ok) throw new Error(data.error || 'Could not read Codex limits.');
                    writeUsageBrowserCache(cacheKey, data);
                }
                if (!data.available || !Array.isArray(data.windows) || !data.windows.length) {
                    showQuotaUnavailableValue(value);
                    const errorText = data.error || 'Codex CLI did not report a quota window.';
                    setQuotaTooltip(button, 'Codex', errorText, errorText);
                    return;
                }
                const primary = data.windows[0];
                value.textContent = `${primary.leftPercent}%`;
                const accountName = data.accountEmail || data.accountName || shownAccountName;
                const details = data.windows.map(windowInfo => {
                    const resetTime = windowInfo.resetsAt ? new Date(windowInfo.resetsAt * 1000).toLocaleString().replace(/\s/g, '\u00a0') : '';
                    const reset = resetTime ? ` · resets ${resetTime}` : '';
                    return `${windowInfo.label}: ${windowInfo.leftPercent}% remaining${reset}`;
                }).join('\n');
                const richLines = data.windows.map(windowInfo => {
                    const resetTime = windowInfo.resetsAt ? new Date(windowInfo.resetsAt * 1000).toLocaleString().replace(/\s/g, '\u00a0') : '';
                    return { label: windowInfo.label, percent: `${windowInfo.leftPercent}%`, suffix: `remaining${resetTime ? ` · resets ${resetTime}` : ''}` };
                });
                const accountDescription = accountName && accountName !== 'Default' ? `${accountName} · ` : '';
                setQuotaTooltip(button, 'Codex', `${accountName || 'Default account'}\n${details}\nClick to refresh · right-click to switch account`, `Codex ${accountDescription}quota: ${primary.leftPercent}% remaining. Click to refresh.`, {
                    intro: accountName || 'Default account', lines: richLines,
                    footer: 'Click to refresh · right-click to switch account',
                });
            } catch (error) {
                showQuotaUnavailableValue(value);
                const errorText = `Could not read Codex quota: ${String(error.message || error)}`;
                setQuotaTooltip(button, 'Codex', errorText, errorText);
            } finally {
                button.disabled = false;
                codexLimitsLoadInFlight = false;
                if (codexLimitsRefreshQueued) {
                    codexLimitsRefreshQueued = false;
                    loadCodexLimits(true);
                }
            }
        }

        async function loadKiroUsage(forceRefresh = false, queueIfBusy = true) {
            if (kiroUsageLoadInFlight) {
                if (forceRefresh && queueIfBusy) kiroUsageRefreshQueued = true;
                return;
            }
            kiroUsageLoadInFlight = true;
            const button = document.getElementById('monitor-kiro-quota');
            const value = document.getElementById('monitor-kiro-quota-value');
            const icon = document.getElementById('monitor-kiro-icon');
            if (!button || !value) { kiroUsageLoadInFlight = false; return; }
            const accountId = getSelectedKiroUsageAccount();
            const selectedAccount = kiroUsageAccounts.find(account => account.id === accountId);
            const shownAccountName = selectedAccount?.name || 'Default';
            button.style.display = 'inline-flex';
            button.disabled = true;
            if (icon && !icon.childElementCount) icon.innerHTML = agentSessionIconMarkup('kiro', 13, 'monitor-kiro-quota');
            prepareQuotaValueForAccount(value, accountId);
            try {
                const cacheKey = `ai-usage-cache:kiro:identity-v2:${accountId || 'default'}`;
                let data = readUsageBrowserCache(cacheKey, forceRefresh);
                if (!data) {
                    const query = new URLSearchParams();
                    if (accountId) query.set('accountId', accountId);
                    if (forceRefresh) query.set('refresh', 'true');
                    query.set('cacheSeconds', String(getUsageServerCacheSeconds()));
                    const response = await fetch(`/api/kiro/usage?${query}`);
                    data = await response.json();
                    if (!response.ok) throw new Error(data.error || 'Could not read Kiro usage.');
                    writeUsageBrowserCache(cacheKey, data);
                }
                if (!data.available) {
                    showQuotaUnavailableValue(value);
                    const errorText = data.error || 'Kiro CLI did not report subscription usage.';
                    setQuotaTooltip(button, 'Kiro', errorText, errorText);
                    return;
                }
                const leftPercent = Number(data.leftPercent);
                value.textContent = `${Number.isInteger(leftPercent) ? leftPercent : leftPercent.toFixed(1)}%`;
                const accountName = data.accountEmail || data.accountName || shownAccountName;
                const credits = `${Number(data.remainingCredits).toFixed(2)} of ${Number(data.includedCredits).toFixed(2)} credits remaining`;
                const reset = data.resetsOn ? ` · resets ${data.resetsOn}` : '';
                const accountDescription = accountName && accountName !== 'Default' ? `${accountName} · ` : '';
                setQuotaTooltip(button, 'Kiro', `${accountName || 'Default account'}\n${credits}${reset}\nClick to refresh`, `Kiro ${accountDescription}quota: ${value.textContent} remaining. Click to refresh.`, {
                    intro: accountName || 'Default account',
                    lines: [{ label: 'Included credits', percent: `${Number.isInteger(leftPercent) ? leftPercent : leftPercent.toFixed(1)}%`, suffix: `${credits}${reset}` }],
                    footer: 'Click to refresh',
                });
            } catch (error) {
                showQuotaUnavailableValue(value);
                const errorText = `Could not read Kiro usage: ${String(error.message || error)}`;
                setQuotaTooltip(button, 'Kiro', errorText, errorText);
            } finally {
                button.disabled = false;
                kiroUsageLoadInFlight = false;
                if (kiroUsageRefreshQueued) {
                    kiroUsageRefreshQueued = false;
                    loadKiroUsage(true);
                }
            }
        }

        let antigravityUsageLoadInFlight = false;
        let antigravityUsageRefreshQueued = false;
        let antigravityAcpAccounts = [{ id: 'default', name: 'Default' }];
        function getSelectedAntigravityAcpAccount() {
            const savedId = localStorage.getItem('antigravity-acp-selected-account') || 'default';
            return antigravityAcpAccounts.some(account => account.id === savedId) ? savedId : 'default';
        }
        async function loadAntigravityUsage(forceRefresh = false, queueIfBusy = true) {
            if (antigravityUsageLoadInFlight) {
                if (forceRefresh && queueIfBusy) antigravityUsageRefreshQueued = true;
                return;
            }
            antigravityUsageLoadInFlight = true;
            const button = document.getElementById('monitor-antigravity-quota');
            const value = document.getElementById('monitor-antigravity-quota-value');
            const icon = document.getElementById('monitor-antigravity-icon');
            if (!button || !value) { antigravityUsageLoadInFlight = false; return; }
            button.style.display = 'inline-flex';
            button.disabled = true;
            if (icon && !icon.childElementCount) icon.innerHTML = agentSessionIconMarkup('antigravity', 13, 'monitor-antigravity-quota');
            let accountId = getSelectedAntigravityAcpAccount();
            try {
                prepareQuotaValueForAccount(value, accountId);
                const cacheKey = `ai-usage-cache:antigravity:${accountId}:identity-v3`;
                let data = readUsageBrowserCache(cacheKey, forceRefresh);
                if (!data) {
                    const query = new URLSearchParams();
                    query.set('accountId', accountId);
                    if (forceRefresh) query.set('refresh', 'true');
                    query.set('cacheSeconds', String(getUsageServerCacheSeconds()));
                    const response = await fetch(`/api/antigravity/usage?${query}`);
                    data = await response.json();
                    if (!response.ok) throw new Error(data.error || 'Could not read Antigravity quota.');
                    writeUsageBrowserCache(cacheKey, data);
                }
                if (!data.available || !Array.isArray(data.windows) || !data.windows.length) {
                    showQuotaUnavailableValue(value);
                    const errorText = data.error || 'Sign in with Google through ACP to read Antigravity quota.';
                    setQuotaTooltip(button, 'Antigravity', errorText, errorText);
                    return;
                }
                const primary = data.windows.find(item => item.id === 'gemini-5h') || data.windows[0];
                value.textContent = `${Number(primary.leftPercent).toFixed(1)}%`;
                const accountName = data.accountEmail || data.accountName || 'Google account';
                const selectedAccount = antigravityAcpAccounts.find(account => account.id === getSelectedAntigravityAcpAccount());
                if (selectedAccount && data.accountEmail) {
                    selectedAccount.accountEmail = data.accountEmail;
                    renderAntigravityAcpAccounts();
                }
                const details = data.windows.map(item => {
                    const resetTime = item.resetsAt ? new Date(item.resetsAt).toLocaleString().replace(/\s/g, '\u00a0') : '';
                    const reset = resetTime ? ` · resets ${resetTime}` : '';
                    return `${item.label}: ${Number(item.leftPercent).toFixed(1)}% remaining${reset}`;
                }).join('\n');
                const richLines = data.windows.map(item => {
                    const resetTime = item.resetsAt ? new Date(item.resetsAt).toLocaleString().replace(/\s/g, '\u00a0') : '';
                    return { label: item.label, percent: `${Number(item.leftPercent).toFixed(1)}%`, suffix: `remaining${resetTime ? ` · resets ${resetTime}` : ''}` };
                });
                setQuotaTooltip(button, 'Antigravity', `Using: ${accountName}\n${details}\nClick to refresh`, `Antigravity account ${accountName}. Gemini 5-hour quota: ${value.textContent} remaining. Click to refresh.`, {
                    intro: `Using: ${accountName}`, lines: richLines, footer: 'Click to refresh',
                });
            } catch (error) {
                showQuotaUnavailableValue(value);
                const errorText = `Could not read Antigravity quota: ${String(error.message || error)}`;
                setQuotaTooltip(button, 'Antigravity', errorText, errorText);
            } finally {
                button.disabled = false;
                antigravityUsageLoadInFlight = false;
                if (antigravityUsageRefreshQueued) {
                    antigravityUsageRefreshQueued = false;
                    loadAntigravityUsage(true);
                }
            }
        }

        let antigravityUsageComparisonGeneration = 0;
        function closeAntigravityUsageComparison() {
            antigravityUsageComparisonGeneration++;
            document.getElementById('antigravity-usage-comparison-modal')?.classList.remove('show');
        }

        function formatAntigravityCountdown(totalMinutes) {
            const minutes = Math.max(0, Number(totalMinutes) || 0);
            const totalHours = Math.floor(minutes / 60);
            const remainderMinutes = minutes % 60;
            if (localStorage.getItem('antigravity-countdown-format') !== 'days') {
                return `${totalHours}h ${remainderMinutes}m`;
            }
            const days = Math.floor(totalHours / 24);
            const hours = totalHours % 24;
            return [days ? `${days}d` : '', hours ? `${hours}h` : '', `${remainderMinutes}m`].filter(Boolean).join(' ');
        }

        function toggleAntigravityCountdownFormat() {
            const nextFormat = localStorage.getItem('antigravity-countdown-format') === 'days' ? 'hours' : 'days';
            localStorage.setItem('antigravity-countdown-format', nextFormat);
            const toggle = document.getElementById('antigravity-countdown-format-toggle');
            if (toggle) {
                toggle.setAttribute('aria-pressed', nextFormat === 'hours' ? 'true' : 'false');
                toggle.title = nextFormat === 'days'
                    ? 'Show countdowns as days, hours, and minutes'
                    : 'Show countdowns as total hours and minutes';
            }
            document.querySelectorAll('#antigravity-usage-comparison-modal [data-agy-reset-minutes]').forEach(element => {
                element.textContent = formatAntigravityCountdown(element.dataset.agyResetMinutes);
            });
        }

        async function openAntigravityUsageComparison(event) {
            event.preventDefault();
            event.stopPropagation();
            const modal = document.getElementById('antigravity-usage-comparison-modal');
            const status = document.getElementById('antigravity-usage-comparison-status');
            const rows = document.getElementById('antigravity-usage-comparison-rows');
            if (!modal || !status || !rows) return;
            if (modal.classList.contains('show')) return;
            const generation = ++antigravityUsageComparisonGeneration;
            modal.classList.add('show');
            status.textContent = 'Loading usage for all Google profiles…';
            rows.replaceChildren();
            try {
                const accountsResponse = await fetch('/api/antigravity/acp/accounts');
                const accountsData = await accountsResponse.json();
                if (!accountsResponse.ok) throw new Error(accountsData.error || 'Could not load Google profiles.');
                // Include all profiles including Default (which now reads from the agy CLI)
                const accounts = Array.isArray(accountsData.accounts) ? accountsData.accounts : [];
                const results = await Promise.all(accounts.map(async account => {
                    if (!account.usageReady) return { account, data: null };
                    try {
                        const query = new URLSearchParams({ accountId: account.id, cacheSeconds: String(getUsageServerCacheSeconds()) });
                        const response = await fetch(`/api/antigravity/usage?${query}`);
                        const data = await response.json();
                        if (!response.ok) throw new Error(data.error || 'Could not load usage.');
                        return { account, data };
                    } catch (error) {
                        return { account, error: String(error.message || error) };
                    }
                }));
                if (generation !== antigravityUsageComparisonGeneration || !modal.classList.contains('show')) return;

                const addCellText = (cell, text, color = '') => {
                    const line = document.createElement('div');
                    line.textContent = text;
                    if (color) line.style.color = color;
                    cell.appendChild(line);
                };
                const renderQuotaCell = (cell, windows, unavailableText, account, family) => {
                    if (!windows.length) {
                        const line = document.createElement('div');
                        line.style.cssText = 'display:flex;align-items:center;gap:5px;color:var(--text-muted);';
                        line.append(document.createTextNode(unavailableText || '—'));
                        line.appendChild(createWarmupIconButton('antigravity', account.id, family, `${family} for ${account.name || account.id}`));
                        cell.appendChild(line);
                        return;
                    }
                    windows.forEach(windowInfo => {
                        const line = document.createElement('div');
                        line.style.marginBottom = '3px';
                        const quota = document.createElement('span');
                        const remainingPercent = Number(windowInfo.leftPercent);
                        const badgeTone = remainingPercent <= 0
                            ? { fg: '#6b7280', bg: 'rgba(107,114,128,.10)', border: 'rgba(107,114,128,.28)' }
                            : remainingPercent >= 70
                                ? { fg: '#6ee7b7', bg: 'rgba(16,185,129,.13)', border: 'rgba(52,211,153,.38)' }
                                : remainingPercent >= 30
                                    ? { fg: '#fcd34d', bg: 'rgba(245,158,11,.13)', border: 'rgba(251,191,36,.4)' }
                                    : { fg: '#fda4af', bg: 'rgba(244,63,94,.13)', border: 'rgba(251,113,133,.4)' };
                        quota.textContent = `${remainingPercent.toFixed(1)}%`;
                        quota.style.cssText = `display:inline-flex;box-sizing:border-box;flex:0 0 54px;width:54px;justify-content:center;align-items:center;padding:1px 4px;border:1px solid ${badgeTone.border};border-radius:5px;background:${badgeTone.bg};color:${badgeTone.fg};font-weight:500;line-height:1.35;`;
                        line.appendChild(quota);
                        line.style.display = 'flex';
                        line.style.alignItems = 'center';
                        line.style.gap = '5px';
                        line.appendChild(createWarmupIconButton('antigravity', account.id, family, `${family} for ${account.name || account.id}`));
                        if (windowInfo.resetsAt) {
                            const reset = document.createElement('div');
                            const resetAt = new Date(windowInfo.resetsAt).getTime();
                            const resetDelta = resetAt - Date.now();
                            const remainingMinutes = Number.isFinite(resetAt) ? Math.max(0, Math.ceil(resetDelta / 60000)) : 0;
                            reset.textContent = Number.isFinite(resetAt) && resetDelta > 0
                                ? formatAntigravityCountdown(remainingMinutes) : '—';
                            reset.dataset.agyResetMinutes = String(remainingMinutes);
                            reset.style.cssText = 'flex:0 0 78px;min-width:78px;margin-top:0;font-size:.72rem;font-weight:400;color:#cbd5e1;white-space:nowrap;';
                            line.appendChild(reset);
                        }
                        cell.appendChild(line);
                    });
                };
                const activeId = getSelectedAntigravityAcpAccount();
                results.forEach(({ account, data, error }) => {
                    const row = document.createElement('tr');
                    row.style.borderBottom = '1px solid var(--border-color)';
                    const accountCell = document.createElement('td');
                    const geminiCell = document.createElement('td');
                    const useCell = document.createElement('td');
                    [accountCell, geminiCell, useCell].forEach(cell => {
                        cell.style.padding = '10px 10px';
                        cell.style.verticalAlign = 'top';
                    });
                    accountCell.style.paddingLeft = '4px';
                    useCell.style.cssText = 'padding:10px 4px 10px 10px;text-align:center;vertical-align:middle;';
                    const email = data?.accountEmail;
                    const accountLabel = account.id === 'default' ? 'Default (agy CLI)' : account.name;
                    addCellText(accountCell, email && email.toLowerCase() !== accountLabel.toLowerCase()
                        ? `${accountLabel} · ${email}` : accountLabel, 'var(--text-primary)');
                    if (error) {
                        renderQuotaCell(geminiCell, [], 'Unavailable', account, 'gemini');
                        accountCell.title = error;
                    } else if (!data) {
                        renderQuotaCell(geminiCell, [], 'Not signed in', account, 'gemini');
                    } else if (!data.available) {
                        renderQuotaCell(geminiCell, [], 'Unavailable', account, 'gemini');
                        accountCell.title = data.error || 'Quota unavailable';
                    } else {
                        const windows = Array.isArray(data.windows) ? data.windows : [];
                        const geminiWindows = windows.filter(item => String(item.id || '').toLowerCase().startsWith('gemini-')
                            || String(item.label || '').toLowerCase().includes('gemini'));
                        renderQuotaCell(geminiCell, geminiWindows, '—', account, 'gemini');
                    }
                    // Use / Used button (like Codex comparison)
                    const isActive = account.id === activeId;
                    const useBtn = document.createElement('button');
                    useBtn.type = 'button';
                    useBtn.id = `antigravity-comparison-use-${account.id}`;
                    useBtn.dataset.testid = 'antigravity-comparison-use';
                    useBtn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
                    useBtn.setAttribute('aria-label', isActive ? `Using ${accountLabel}` : `Switch to ${accountLabel}`);
                    if (isActive) {
                        useBtn.textContent = 'Used';
                        useBtn.style.cssText = 'padding:3px 8px;border:1px solid rgba(34,211,238,.5);border-radius:6px;background:rgba(8,145,178,.18);color:#67e8f9;font-size:.7rem;font-weight:600;cursor:default;';
                    } else {
                        useBtn.textContent = 'Use';
                        useBtn.style.cssText = 'padding:3px 8px;border:1px solid var(--border-color);border-radius:6px;background:transparent;color:var(--text-secondary);font-size:.7rem;cursor:pointer;';
                        useBtn.onmouseenter = () => { useBtn.style.borderColor = '#22d3ee'; useBtn.style.color = '#22d3ee'; };
                        useBtn.onmouseleave = () => { useBtn.style.borderColor = 'var(--border-color)'; useBtn.style.color = 'var(--text-secondary)'; };
                        useBtn.onclick = () => {
                            selectAntigravityAcpAccount(account.id);
                            closeAntigravityUsageComparison();
                        };
                    }
                    useCell.appendChild(useBtn);
                    row.append(accountCell, geminiCell, useCell);
                    rows.appendChild(row);
                });
                if (!results.length) {
                    const row = document.createElement('tr');
                    const cell = document.createElement('td');
                    cell.colSpan = 3;
                    cell.style.cssText = 'padding:12px 4px;color:var(--text-muted);';
                    cell.textContent = 'No named Google profiles found. Add a profile in Settings → AI Usage & Accounts.';
                    row.appendChild(cell);
                    rows.appendChild(row);
                }
                status.textContent = `Usage for ${results.length} profile${results.length === 1 ? '' : 's'}. Remaining quota is shown for each available window.`;
            } catch (error) {
                if (generation !== antigravityUsageComparisonGeneration || !modal.classList.contains('show')) return;
                status.textContent = String(error.message || error);
                rows.replaceChildren();
            }
        }

        loadCodexUsageAccounts().then(() => loadCodexLimits(false)).catch(() => loadCodexLimits(false));
        loadKiroUsageAccounts().then(() => loadKiroUsage(false)).catch(() => loadKiroUsage(false));
        loadAntigravityAcpAccounts().then(() => {
            refreshAntigravityAcpStatus();
            loadAntigravityUsage(false);
        }).catch(() => {
            refreshAntigravityAcpStatus();
            loadAntigravityUsage(false);
        });
        startCodexLimitsAutoRefresh();
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && localStorage.getItem('codex-limit-auto-refresh') !== 'false') {
                loadCodexLimits(false);
                loadKiroUsage(false);
                loadAntigravityUsage(false);
            }
        });

        function renderAgentSessionNewButtons() {
            const container = document.getElementById('agent-session-new-buttons');
            if (!container || container.childElementCount) return;
            const agentNames = { codex: 'Codex', kiro: 'Kiro CLI', pi: 'Pi', antigravity: 'Google Antigravity CLI', freebuff: 'Freebuff' };
            ['codex', 'kiro', 'pi', 'antigravity', 'freebuff'].forEach(agent => {
                const button = document.createElement('button');
                button.type = 'button';
                button.id = `agent-session-new-${agent}`;
                button.dataset.testid = 'agent-session-new';
                button.title = `Start a new ${agentNames[agent]} session`;
                button.setAttribute('aria-label', button.title);
                button.style.cssText = 'width:28px;height:28px;display:grid;place-items:center;padding:0;border:1px solid #303030;border-radius:6px;background:#111;color:#ddd;cursor:pointer;';
                button.innerHTML = agentSessionIconMarkup(agent, 15, `picker-new-${agent}`);
                button.onmouseenter = () => { button.style.borderColor = '#7c3aed'; button.style.background = '#191323'; };
                button.onmouseleave = () => { button.style.borderColor = '#303030'; button.style.background = '#111'; };
                button.onclick = () => {
                    closeAgentSessionPicker();
                    startNewAgentSession(agent);
                };
                container.appendChild(button);
            });

            const appOptions = [
                { id: 't3code', label: 'T3 Code' },
                { id: 'antigravity', label: 'Antigravity' },
                { id: 'kiro', label: 'Kiro' },
                { id: 'codex', label: 'Codex' },
            ];
            const validAppIds = new Set(appOptions.map(opt => opt.id));
            const getSavedOpenApp = () => {
                const raw = localStorage.getItem('agent-session-open-default-app') || 't3code';
                const normalized = raw === 'chatgpt' ? 'codex' : raw;
                return validAppIds.has(normalized) ? normalized : 't3code';
            };
            const appLabelFor = (id) => appOptions.find(opt => opt.id === id)?.label || 'T3 Code';

            const openAppGroup = document.createElement('div');
            openAppGroup.id = 'agent-session-open-app-group';
            openAppGroup.style.cssText = 'position:relative;display:inline-flex;align-items:stretch;';

            const openT3Button = document.createElement('button');
            openT3Button.type = 'button';
            openT3Button.id = 'agent-session-open-t3code';
            openT3Button.className = 'agent-session-open-t3code';
            openT3Button.dataset.testid = 'open-project-in-t3code';
            openT3Button.style.cssText = 'width:26px;height:28px;display:grid;place-items:center;padding:0;border:1px solid #303030;border-right:1px solid rgba(255,255,255,.12);border-radius:6px 0 0 6px;background:#111;color:#ddd;cursor:pointer;font-size:9px;font-weight:800;letter-spacing:-.4px;';
            openT3Button.onmouseenter = () => { openT3Button.style.borderColor = '#7c3aed'; openT3Button.style.background = '#191323'; openT3Button.style.color = '#fff'; };
            openT3Button.onmouseleave = () => { openT3Button.style.borderColor = '#303030'; openT3Button.style.borderRightColor = 'rgba(255,255,255,.12)'; openT3Button.style.background = '#111'; openT3Button.style.color = '#ddd'; };
            openT3Button.onclick = () => openProjectInApp(activeProject, getSavedOpenApp());

            const renderSelectedOpenApp = () => {
                const selectedId = getSavedOpenApp();
                const label = appLabelFor(selectedId);
                openT3Button.title = `Open this workspace in ${label}`;
                openT3Button.setAttribute('aria-label', openT3Button.title);
                if (selectedId === 't3code') {
                    openT3Button.textContent = 'T3';
                } else {
                    openT3Button.innerHTML = agentSessionIconMarkup(selectedId, 14, `open-app-main-${selectedId}`);
                }
                openAppMenu.querySelectorAll('[data-open-app-id]').forEach(el => {
                    const isCurrent = el.dataset.openAppId === selectedId;
                    el.setAttribute('aria-checked', isCurrent ? 'true' : 'false');
                    const check = el.querySelector('.open-app-check');
                    if (check) check.textContent = isCurrent ? '✓' : '';
                    el.style.color = isCurrent ? '#fff' : '#e5e7eb';
                });
            };

            const openAppToggle = document.createElement('button');
            openAppToggle.type = 'button';
            openAppToggle.id = 'agent-session-open-app-toggle';
            openAppToggle.dataset.testid = 'open-project-in-app-toggle';
            openAppToggle.title = 'Choose app to open this workspace';
            openAppToggle.setAttribute('aria-label', openAppToggle.title);
            openAppToggle.setAttribute('aria-haspopup', 'menu');
            openAppToggle.setAttribute('aria-expanded', 'false');
            openAppToggle.setAttribute('aria-controls', 'agent-session-open-app-menu');
            openAppToggle.style.cssText = 'width:16px;height:28px;display:grid;place-items:center;padding:0;border:1px solid #303030;border-left:none;border-radius:0 6px 6px 0;background:#111;color:#aaa;cursor:pointer;font-size:9px;line-height:1;';
            openAppToggle.textContent = '▾';
            openAppToggle.onmouseenter = () => { openAppToggle.style.borderColor = '#7c3aed'; openAppToggle.style.background = '#191323'; openAppToggle.style.color = '#fff'; };
            openAppToggle.onmouseleave = () => { openAppToggle.style.borderColor = '#303030'; openAppToggle.style.background = '#111'; openAppToggle.style.color = '#aaa'; };

            const openAppMenu = document.createElement('div');
            openAppMenu.id = 'agent-session-open-app-menu';
            openAppMenu.setAttribute('role', 'menu');
            openAppMenu.style.cssText = 'display:none;position:absolute;top:calc(100% + 5px);left:0;min-width:155px;padding:4px;border:1px solid #303030;border-radius:8px;background:#111;box-shadow:0 10px 28px rgba(0,0,0,.55);z-index:2000;flex-direction:column;gap:2px;';

            const closeOpenAppMenu = () => {
                openAppMenu.style.display = 'none';
                openAppToggle.setAttribute('aria-expanded', 'false');
            };
            appOptions.forEach(opt => {
                const item = document.createElement('button');
                item.type = 'button';
                item.id = `agent-session-open-app-${opt.id}`;
                item.dataset.testid = 'open-in-app-option';
                item.dataset.openAppId = opt.id;
                item.setAttribute('role', 'menuitemradio');
                item.style.cssText = 'width:100%;display:flex;align-items:center;gap:8px;text-align:left;padding:6px 10px;border:0;border-radius:5px;background:transparent;color:#e5e7eb;font-size:.76rem;cursor:pointer;white-space:nowrap;';
                const iconSpan = document.createElement('span');
                iconSpan.style.cssText = 'width:14px;display:inline-flex;align-items:center;justify-content:center;flex:none;font-size:9px;font-weight:800;';
                if (opt.id === 't3code') {
                    iconSpan.textContent = 'T3';
                } else {
                    iconSpan.innerHTML = agentSessionIconMarkup(opt.id, 13, `open-app-menu-${opt.id}`);
                }
                const labelSpan = document.createElement('span');
                labelSpan.textContent = opt.label;
                labelSpan.style.flex = '1';
                const checkSpan = document.createElement('span');
                checkSpan.className = 'open-app-check';
                checkSpan.style.cssText = 'color:#67e8f9;font-size:.75rem;flex:none;';
                item.append(iconSpan, labelSpan, checkSpan);
                item.onmouseenter = () => { item.style.background = '#1f2937'; };
                item.onmouseleave = () => { item.style.background = 'transparent'; };
                item.onclick = (event) => {
                    event.stopPropagation();
                    localStorage.setItem('agent-session-open-default-app', opt.id);
                    renderSelectedOpenApp();
                    closeOpenAppMenu();
                };
                openAppMenu.appendChild(item);
            });
            renderSelectedOpenApp();

            openAppToggle.onclick = (event) => {
                event.stopPropagation();
                const isOpen = openAppMenu.style.display === 'flex';
                if (isOpen) {
                    closeOpenAppMenu();
                } else {
                    openAppMenu.style.display = 'flex';
                    openAppToggle.setAttribute('aria-expanded', 'true');
                }
            };
            if (!window._openInAppMenuListenersBound) {
                window._openInAppMenuListenersBound = true;
                document.addEventListener('click', (event) => {
                    const group = document.getElementById('agent-session-open-app-group');
                    const menu = document.getElementById('agent-session-open-app-menu');
                    const toggle = document.getElementById('agent-session-open-app-toggle');
                    if (menu && menu.style.display === 'flex' && group && !group.contains(event.target)) {
                        menu.style.display = 'none';
                        if (toggle) toggle.setAttribute('aria-expanded', 'false');
                    }
                });
                document.addEventListener('keydown', (event) => {
                    if (event.key !== 'Escape') return;
                    const menu = document.getElementById('agent-session-open-app-menu');
                    const toggle = document.getElementById('agent-session-open-app-toggle');
                    if (menu && menu.style.display === 'flex') {
                        event.stopPropagation();
                        menu.style.display = 'none';
                        if (toggle) toggle.setAttribute('aria-expanded', 'false');
                    }
                }, true);
            }

            openAppGroup.append(openT3Button, openAppToggle, openAppMenu);
            container.prepend(openAppGroup);
        }

        function agentSessionIconMarkup(agent, size, iconId) {
            const dimension = Number(size) || 12;
            if (agent === 'pi') {
                return `<svg aria-hidden="true" fill="currentColor" fill-rule="evenodd" height="${dimension}" style="flex:none;line-height:1;color:#c4b5fd;vertical-align:middle;" viewBox="0 0 24 24" width="${dimension}" xmlns="http://www.w3.org/2000/svg"><path clip-rule="evenodd" d="M1 1h16.5v11H12v5.5H6.5V23H1V1zm5.5 5.5V12H12V6.5H6.5z"></path><path d="M17.5 12H23v11h-5.5V12z"></path></svg>`;
            }
            if (agent === 'kiro') {
                return `<svg aria-hidden="true" height="${dimension}" style="flex:none;line-height:1;vertical-align:middle;" viewBox="0 0 24 24" width="${dimension}" xmlns="http://www.w3.org/2000/svg"><path d="M18.8 0H5.2A5.2 5.2 0 000 5.2v13.6A5.2 5.2 0 005.2 24h13.6a5.2 5.2 0 005.2-5.2V5.2A5.2 5.2 0 0018.8 0z" fill="#9046FF"></path><path d="M7.97 16.376c-1.644 3.642 1.86 4.556 4.443 2.424.76 2.39 3.608.607 4.631-1.247 2.251-4.084 1.342-8.249 1.108-9.108-1.6-5.859-9.6-5.869-10.976.03-.323 1.033-.328 2.206-.507 3.423-.09.617-.16 1.009-.393 1.655-.139.373-.323.7-.62 1.257-.458.865-.264 2.53 2.101 1.665l.224-.1h-.01l-.001.001z" fill="#fff"></path><path d="M12.722 10.985c-.656 0-.755-.785-.755-1.252 0-.423.074-.756.218-.97a.61.61 0 01.537-.283c.229 0 .428.095.567.289.159.218.243.55.243.964 0 .785-.303 1.252-.805 1.252h-.005zm2.703 0c-.656 0-.755-.785-.755-1.252 0-.423.074-.756.219-.97a.61.61 0 01.536-.283c.229 0 .428.095.567.289.159.218.243.55.243.964 0 .785-.303 1.252-.805 1.252h-.005z" fill="#000"></path></svg>`;
            }
            if (agent === 'antigravity') {
                return `<svg aria-hidden="true" height="${dimension}" style="flex:none;line-height:1;vertical-align:middle;" viewBox="0 0 24 24" width="${dimension}" xmlns="http://www.w3.org/2000/svg"><path d="M12 1.5 14.8 9.2 22.5 12l-7.7 2.8L12 22.5l-2.8-7.7L1.5 12l7.7-2.8L12 1.5Z" fill="#8ab4f8"/><circle cx="12" cy="12" r="2" fill="#111827"/></svg>`;
            }
            if (agent === 'freebuff') {
                return `<svg aria-hidden="true" height="${dimension}" style="flex:none;line-height:1;vertical-align:middle;" viewBox="0 0 24 24" width="${dimension}" xmlns="http://www.w3.org/2000/svg"><rect x="1" y="1" width="22" height="22" rx="5" fill="#0f172a" stroke="#f59e0b" stroke-width="1.6"/><path d="M7.5 8.5h9v2.3h-6v2.3h4.8v2.3h-4.8V18H7.5V8.5Z" fill="#fbbf24"/></svg>`;
            }
            const gradientId = `codex-${String(iconId).replace(/[^A-Za-z0-9_-]/g, '-')}`;
            return `<svg aria-hidden="true" height="${dimension}" style="flex:none;line-height:1;vertical-align:middle;" viewBox="0 0 24 24" width="${dimension}" xmlns="http://www.w3.org/2000/svg"><path d="M19.503 0H4.496A4.496 4.496 0 000 4.496v15.007A4.496 4.496 0 004.496 24h15.007A4.496 4.496 0 0024 19.503V4.496A4.496 4.496 0 0019.503 0z" fill="#fff"></path><path d="M9.064 3.344a4.578 4.578 0 012.285-.312c1 .115 1.891.54 2.673 1.275.01.01.024.017.037.021a.09.09 0 00.043 0 4.55 4.55 0 013.046.275l.047.022.116.057a4.581 4.581 0 012.188 2.399c.209.51.313 1.041.315 1.595a4.24 4.24 0 01-.134 1.223.123.123 0 00.03.115c.594.607.988 1.33 1.183 2.17.289 1.425-.007 2.71-.887 3.854l-.136.166a4.548 4.548 0 01-2.201 1.388.123.123 0 00-.081.076c-.191.551-.383 1.023-.74 1.494-.9 1.187-2.222 1.846-3.711 1.838-1.187-.006-2.239-.44-3.157-1.302a.107.107 0 00-.105-.024c-.388.125-.78.143-.424.138a4.441 4.441 0 01-1.945-.466 4.544 4.544 0 01-1.61-1.335c-.152-.202-.303-.392-.414-.617a5.81 5.81 0 01-.37-.961 4.582 4.582 0 01-.014-2.298.124.124 0 00.006-.056.085.085 0 00-.027-.048 4.467 4.467 0 01-1.034-1.651 3.896 3.896 0 01-.251-1.192 5.189 5.189 0 01.141-1.6c.337-1.112.982-1.985 1.933-2.618.212-.141.413-.251.601-.33.215-.089.43-.164.646-.227a.098.098 0 00.065-.066 4.51 4.51 0 01.829-1.615 4.535 4.535 0 011.837-1.388zm3.482 10.565a.637.637 0 000 1.272h3.636a.637.637 0 100-1.272h-3.636zM8.462 9.23a.637.637 0 00-1.106.631l1.272 2.224-1.266 2.136a.636.636 0 101.095.649l1.454-2.455a.636.636 0 00.005-.64L8.462 9.23z" fill="url(#${gradientId})"></path><defs><linearGradient gradientUnits="userSpaceOnUse" id="${gradientId}" x1="12" x2="12" y1="3" y2="21"><stop stop-color="#B1A7FF"></stop><stop offset=".5" stop-color="#7A9DFF"></stop><stop offset="1" stop-color="#3941FF"></stop></linearGradient></defs></svg>`;
        }

        function formatAgentTokenEstimate(value) {
            const count = Math.max(0, Number(value) || 0);
            if (count >= 1000000) return `~${(count / 1000000).toFixed(1)}m`;
            if (count >= 10000) return `~${Math.round(count / 1000)}k`;
            if (count >= 1000) return `~${(count / 1000).toFixed(1)}k`;
            return `~${count}`;
        }

        function getAgentTokenBadgeRange(value) {
            const count = Math.max(0, Number(value) || 0);
            if (count >= 50000) return 'very-large';
            if (count >= 10000) return 'large';
            if (count >= 1000) return 'medium';
            if (count >= 500) return 'small';
            return 'tiny';
        }

        function filterAgentSessions() {
            const list = document.getElementById('agent-session-list');
            const query = (document.getElementById('agent-session-search')?.value || '').trim().toLowerCase();
            const matches = agentSavedSessions.filter(session =>
                `${session.agent} ${session.originAgent || ''} ${session.activeAgent || ''} ${session.codexAccountName || ''} ${session.kiroAccountName || ''} ${session.workspaceName || ''} ${session.title} ${session.cwd} ${session.sessionId}`.toLowerCase().includes(query)
            );
            if (!matches.length) {
                list.innerHTML = `<div style="padding:26px 12px;text-align:center;color:#888;font-size:.8rem;">${agentSavedSessions.length ? 'No matching sessions.' : (agentSessionShowAll ? 'No saved agent sessions were found.' : 'No saved agent sessions were found in this workspace.')}</div>`;
                updateAgentSessionSelectionControls(matches);
                return;
            }
            list.innerHTML = matches.map(session => {
                const sessionDate = session.lastModified ? new Date(session.lastModified * 1000) : null;
                const date = sessionDate ? sessionDate.toLocaleString() : '';
                const dateLabel = sessionDate
                    ? `${sessionDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} · ${sessionDate.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
                    : 'Time unavailable';
                const activeAgent = session.activeAgent || session.agent;
                const isPi = session.agent === 'pi';
                const isKiro = session.agent === 'kiro';
                const agentName = session.agent === 'antigravity' ? 'Antigravity CLI' : session.agent === 'freebuff' ? 'Freebuff' : isPi ? 'Pi' : isKiro ? 'Kiro' : 'Codex';
                const activeAgentName = activeAgent === 'antigravity' ? 'Antigravity CLI' : activeAgent === 'freebuff' ? 'Freebuff' : activeAgent === 'pi' ? 'Pi' : activeAgent === 'kiro' ? 'Kiro' : 'Codex';
                const sessionTitle = String(session.title || 'Untitled chat');
                const sessionPath = String(session.cwd || (session.agent === 'antigravity' ? 'Workspace not recorded' : 'Folder unavailable'));
                const tokenEstimate = formatAgentTokenEstimate(session.tokenEstimate);
                const tokenEstimateDisplay = tokenEstimate.replace(/^~/, '');
                const tokenBadgeRange = getAgentTokenBadgeRange(session.tokenEstimate);
                const agentIcon = agentSessionIconMarkup(session.agent, 24, `session-${session.sessionId}`);
                const canRenameSession = !session.isReadOnlySession || session.agent === 'antigravity';
                const canHandoffSession = !session.isReadOnlySession || session.agent === 'antigravity';
                const canDeleteSession = !session.isReadOnlySession || session.agent === 'antigravity';
                const sessionProfileId = session.agent === 'codex' ? session.codexAccountId : session.agent === 'kiro' ? session.kiroAccountId : '';
                const sessionDomKey = `${session.agent}-${sessionProfileId || 'default'}-${session.sessionId}`.replace(/[^A-Za-z0-9_-]/g, '-');
                const isSelected = selectedAgentSessionKeys.has(agentSessionSelectionKey(session));
                const profileName = session.agent === 'codex' ? (session.codexAccountName || 'Default') : session.agent === 'kiro' ? (session.kiroAccountName || 'Default') : '';
                const workspaceBadge = agentSessionShowAll && session.workspaceName
                    ? `<span class="agent-session-workspace" data-testid="agent-session-workspace" title="Workspace: ${escapeHtml(session.workspaceName)}" style="flex:none;display:inline-flex;align-items:center;padding:3px 7px;border:1px solid rgba(167,139,250,.28);border-radius:6px;background:rgba(124,58,237,.1);color:#ddd6fe;font-size:.65rem;font-weight:600;white-space:nowrap;max-width:140px;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(session.workspaceName)}</span>`
                    : '';
                const accountBadge = ['codex', 'kiro'].includes(session.agent)
                    ? `<span class="agent-session-account" data-testid="agent-session-account" title="${escapeHtml(agentName)} profile: ${escapeHtml(profileName)}" style="flex:none;display:inline-flex;align-items:center;padding:3px 7px;border:1px solid rgba(52,211,153,.24);border-radius:6px;background:rgba(16,185,129,.08);color:#6ee7b7;font-size:.65rem;font-weight:600;white-space:nowrap;">${escapeHtml(profileName)}</span>`
                    : '';
                const agentTrail = Array.isArray(session.agentTrail) ? session.agentTrail : [];
                const trailMarkup = session.conversationId && session.isCurrentActiveSession && agentTrail.length > 1
                    ? `<span id="agent-session-trail-${escapeHtml(session.sessionId)}" class="agent-session-lineage" data-testid="agent-session-lineage" title="${escapeHtml(agentTrail.map(name => name === 'pi' ? 'Pi' : name === 'kiro' ? 'Kiro' : name === 'freebuff' ? 'Freebuff' : name === 'antigravity' ? 'Antigravity CLI' : 'Codex').join(' → '))}" aria-label="Conversation agent history: ${escapeHtml(agentTrail.join(' to '))}" style="display:flex;align-items:center;justify-content:center;gap:4px;flex:1;min-width:0;overflow-x:auto;scrollbar-width:none;">${agentTrail.map((name, index) => `${index ? '<span aria-hidden="true" style="font-size:16px;line-height:1;color:#ddd;font-weight:700;flex:none;">›</span>' : ''}${agentSessionIconMarkup(name, 13, `trail-${session.sessionId}-${index}`)}`).join('')}</span>`
                    : '<span aria-hidden="true" class="agent-session-trail-spacer" style="flex:1;min-width:0;"></span>';
                return `<div id="agent-session-${escapeHtml(sessionDomKey)}" class="agent-session-row" data-testid="agent-session-row" data-agent="${escapeHtml(session.agent)}" data-session-id="${escapeHtml(session.sessionId)}" data-session-path="${escapeHtml(session.sessionPath || '')}" role="group" style="width:100%;padding:5px 7px;display:flex;flex-direction:row;align-items:center;gap:8px;text-align:left;border:1px solid transparent;border-radius:8px;background:transparent;color:#eee;">
                    <input type="checkbox" class="agent-session-select" data-testid="agent-session-select" aria-label="Select ${escapeHtml(agentName)} session: ${escapeHtml(sessionTitle)}" ${isSelected ? 'checked' : ''} ${canDeleteSession ? '' : 'disabled'} style="display:${agentSessionSelectionMode ? 'block' : 'none'};flex:none;accent-color:#a78bfa;cursor:${canDeleteSession ? 'pointer' : 'not-allowed'};">
                    <button type="button" id="agent-session-open-${escapeHtml(sessionDomKey)}" class="agent-session-open" data-testid="agent-session-open" aria-label="${escapeHtml(`Open ${agentName} session: ${sessionTitle}; active agent ${activeAgentName}; ${profileName ? `profile ${profileName}; ` : ''}${sessionPath}; ${date}`)}" style="flex:1;min-width:0;padding:6px 5px;border:0;background:transparent;color:inherit;cursor:pointer;display:flex;flex-direction:row;align-items:center;gap:12px;text-align:left;">
                        ${agentIcon}
                        <span style="min-width:0;flex:1;display:flex;flex-direction:column;align-items:stretch;gap:5px;">
                            <span style="font-size:.8rem;font-weight:600;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">${escapeHtml(sessionTitle)}</span>
                            <span style="font-size:.67rem;color:#999;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(sessionPath)}</span>
                            <span class="agent-session-meta" data-testid="agent-session-meta" style="font-size:.67rem;color:#a1a1aa;display:flex;align-items:center;gap:8px;min-width:0;">${workspaceBadge}${accountBadge}<span class="agent-session-timestamp" data-testid="agent-session-timestamp" title="${escapeHtml(date)}" aria-label="Last activity ${escapeHtml(date)}" style="flex:none;display:inline-flex;align-items:center;gap:5px;padding:3px 7px;border:1px solid rgba(148,163,184,.22);border-radius:6px;background:rgba(148,163,184,.09);color:#d1d5db;font-size:.69rem;font-weight:600;line-height:1.1;white-space:nowrap;"><svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="color:#a78bfa;flex:none;"><circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path></svg>${escapeHtml(dateLabel)}</span>${trailMarkup}</span>
                        </span>
                    </button>
                    <span class="agent-session-row-actions" data-testid="agent-session-row-actions" style="flex:none;display:flex;flex-direction:column;align-items:flex-end;gap:6px;max-width:46%;">
                        <span style="display:flex;align-items:center;gap:6px;">
                    ${session.agent === 'antigravity' ? `<button type="button" id="agent-session-location-${escapeHtml(sessionDomKey)}" class="agent-session-location" data-testid="agent-session-location" title="Show conversation database in File Explorer" aria-label="Show ${agentName} conversation database in File Explorer" style="flex:none;width:30px;height:30px;display:grid;place-items:center;padding:0;border:1px solid rgba(96,165,250,.25);border-radius:6px;background:rgba(37,99,235,.08);color:#93c5fd;cursor:pointer;"><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v1"></path><path d="M3 7v11a2 2 0 0 0 2 2h11"></path><path d="M15 15h6"></path><path d="m18 12 3 3-3 3"></path></svg></button>` : ''}
                    <button type="button" id="agent-session-rename-${escapeHtml(sessionDomKey)}" class="agent-session-rename" data-testid="agent-session-rename" title="${session.agent === 'antigravity' ? 'Rename in the Terminal TUI session list' : 'Rename this conversation'}" aria-label="Rename ${agentName} conversation: ${escapeHtml(sessionTitle)}" style="flex:none;width:30px;height:30px;display:${canRenameSession ? 'grid' : 'none'};place-items:center;padding:0;border:1px solid rgba(148,163,184,.25);border-radius:6px;background:rgba(51,65,85,.18);color:#cbd5e1;cursor:pointer;"><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z"></path></svg></button>
                    <button type="button" id="agent-session-handoff-${escapeHtml(sessionDomKey)}" class="agent-session-handoff" data-testid="agent-session-handoff" title="Continue with another agent" aria-label="Continue ${agentName} session with another agent" style="flex:none;width:30px;height:30px;display:${canHandoffSession ? 'grid' : 'none'};place-items:center;padding:0;border:1px solid rgba(167,139,250,.25);border-radius:6px;background:rgba(124,58,237,.08);color:#c4b5fd;cursor:pointer;"><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3l4 4-4 4"></path><path d="M20 7H4"></path><path d="M8 21l-4-4 4-4"></path><path d="M4 17h16"></path></svg></button>
                    ${['codex', 'kiro'].includes(session.agent) ? `<button type="button" id="agent-session-continue-account-${escapeHtml(sessionDomKey)}" class="agent-session-continue-account" data-testid="agent-session-continue-account" title="Continue this conversation with another ${agentName} account" aria-label="Continue ${agentName} session on another account" style="flex:none;width:30px;height:30px;display:grid;place-items:center;padding:0;border:1px solid rgba(52,211,153,.28);border-radius:6px;background:rgba(16,185,129,.08);color:#6ee7b7;cursor:pointer;"><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10a4 4 0 0 1 0 8h-1"></path><path d="m13 11 3 4-3 4"></path><path d="M17 17H7a4 4 0 0 1 0-8h1"></path><path d="m11 13-3-4 3-4"></path></svg></button>` : ''}
                    <button type="button" id="agent-session-delete-${escapeHtml(sessionDomKey)}" class="agent-session-delete" data-testid="agent-session-delete" title="Delete this saved session" aria-label="Delete ${agentName} session ${escapeHtml(session.sessionId)}" style="flex:none;width:30px;height:30px;display:${canDeleteSession ? 'grid' : 'none'};place-items:center;padding:0;border:1px solid rgba(248,113,113,.24);border-radius:6px;background:rgba(127,29,29,.08);color:#f87171;cursor:pointer;"><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"></path><path d="M8 6V4h8v2"></path><path d="M19 6l-1 14H6L5 6"></path><path d="M10 11v5"></path><path d="M14 11v5"></path></svg></button>
                        </span>
                        <span style="display:flex;align-items:center;justify-content:flex-end;gap:7px;max-width:100%;">
                            ${session.isReadOnlySession ? '' : `<span class="agent-session-token-estimate" data-testid="agent-session-token-estimate" data-token-range="${tokenBadgeRange}" title="Approximate tokens from readable user and assistant text; excludes tool metadata." aria-label="Approximately ${escapeHtml(tokenEstimateDisplay)} tokens" style="flex:none;display:inline-flex;align-items:center;gap:5px;padding:4px 7px;border:1px solid rgba(96,165,250,.3);border-radius:6px;font-size:.63rem;font-weight:650;line-height:1.1;white-space:nowrap;"><svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="flex:none;"><path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z"></path><path d="m3 12 9 4.5 9-4.5"></path><path d="m3 16.5 9 4.5 9-4.5"></path></svg>${escapeHtml(tokenEstimateDisplay)}</span>`}
                            <span class="agent-session-id" data-testid="agent-session-id" title="${escapeHtml(session.sessionId)}" aria-label="Session ID ${escapeHtml(session.sessionId)}" style="display:block;min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;color:#a1a1aa;font: .58rem/1.2 'Fira Code',Consolas,monospace;">${escapeHtml(session.sessionId)}</span>
                        </span>
                    </span>
                </div>`;
            }).join('');
            list.querySelectorAll('.agent-session-row').forEach(row => {
                row.addEventListener('mouseenter', () => { row.style.background = 'rgba(255,255,255,.07)'; row.style.borderColor = '#333'; });
                row.addEventListener('mouseleave', () => { row.style.background = 'transparent'; row.style.borderColor = 'transparent'; });
                row.querySelector('.agent-session-open').addEventListener('click', () => resumeAgentSession(row.dataset.agent, row.dataset.sessionId, row.dataset.sessionPath));
                row.querySelector('.agent-session-select')?.addEventListener('change', event => {
                    const session = findAgentSavedSession(row.dataset.agent, row.dataset.sessionId, row.dataset.sessionPath);
                    if (session) toggleAgentSessionSelection(session, event.target.checked);
                });
                row.querySelector('.agent-session-location')?.addEventListener('click', () => openAgentSessionLocation(row.dataset.agent, row.dataset.sessionId, row.dataset.sessionPath));
                row.querySelector('.agent-session-rename')?.addEventListener('click', () => renameAgentConversation(row.dataset.agent, row.dataset.sessionId, row.dataset.sessionPath));
                row.querySelector('.agent-session-handoff')?.addEventListener('click', () => openAgentHandoffModal(row.dataset.agent, row.dataset.sessionId, row.dataset.sessionPath));
                row.querySelector('.agent-session-continue-account')?.addEventListener('click', () => {
                    if (row.dataset.agent === 'kiro') openKiroAccountContinueModal(row.dataset.sessionPath);
                    else openCodexAccountContinueModal(row.dataset.sessionPath);
                });
                row.querySelector('.agent-session-delete')?.addEventListener('click', () => deleteAgentSession(row.dataset.agent, row.dataset.sessionId, row.dataset.sessionPath));
            });
            list.querySelectorAll('.agent-session-lineage').forEach(trail => { trail.scrollLeft = trail.scrollWidth; });
            updateAgentSessionSelectionControls(matches);
        }

        function findAgentSavedSession(agent, sessionId, sessionPath = '') {
            return agentSavedSessions.find(item => item.agent === agent && item.sessionId === sessionId && (!sessionPath || item.sessionPath === sessionPath));
        }

        async function openAgentSessionLocation(agent, sessionId, sessionPath = '') {
            try {
                const response = await fetch('/api/agent/session/open-location', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ project: activeProject, agent, sessionId, sessionPath }),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not open this conversation in File Explorer.');
            } catch (error) {
                alert(String(error.message || error));
            }
        }

        function resumeAgentSession(agent, sessionId, sessionPath = '') {
            const selectedSession = findAgentSavedSession(agent, sessionId, sessionPath);
            const session = selectedSession?.activeSessionId
                ? agentSavedSessions.find(item => item.agent === selectedSession.activeAgent && item.sessionId === selectedSession.activeSessionId) || selectedSession
                : selectedSession;
            if (!session || !activeProject) return;
            closeAgentSessionPicker();
            let command;
            if (session.agent === 'pi') {
                const safeSessionPath = String(session.sessionPath || '').replace(/'/g, "''");
                command = `pi --approve --session '${safeSessionPath}'`;
            } else if (session.agent === 'antigravity') {
                command = `$env:PATH = (Join-Path (Join-Path $env:LOCALAPPDATA 'agy') 'bin') + ';' + $env:PATH; agy --dangerously-skip-permissions --conversation ${session.sessionId}`;
            } else if (session.agent === 'freebuff') {
                const safePath = String(session.cwd || '').replace(/'/g, "''");
                command = `${safePath ? `Set-Location -LiteralPath '${safePath}' -ErrorAction SilentlyContinue; ` : ''}freebuff${safePath ? ` --cwd '${safePath}'` : ''} --continue ${session.sessionId}`;
            } else if (session.agent === 'kiro') {
                const safePath = String(session.cwd || '').replace(/'/g, "''");
                const safeKiroHome = String(session.kiroHome || '').replace(/'/g, "''");
                command = `${safeKiroHome ? `$env:KIRO_HOME = '${safeKiroHome}'; ` : ''}${safePath ? `Set-Location -LiteralPath '${safePath}' -ErrorAction SilentlyContinue; ` : ''}kiro-cli chat --trust-all-tools --resume-id ${session.sessionId}`;
            } else {
                const safePath = String(session.cwd || '').replace(/'/g, "''");
                const safeCodexHome = String(session.codexHome || '').replace(/'/g, "''");
                command = `${safeCodexHome ? `$env:CODEX_HOME = '${safeCodexHome}'; ` : ''}${safePath ? `Set-Location -LiteralPath '${safePath}' -ErrorAction SilentlyContinue; ` : ''}codex --dangerously-bypass-approvals-and-sandbox resume ${session.sessionId}`;
            }
            splitTerminal('tabs', command,
                session.agent === 'codex' ? (session.codexAccountId || '') : undefined,
                session.agent === 'kiro' ? (session.kiroAccountId || '') : undefined);
        }

        function startNewAgentSession(agent) {
            if (!activeProject) return;
            const project = projects.find(item => item.name === activeProject);
            const safePath = String(project?.path || '').replace(/'/g, "''");
            const locationCommand = safePath
                ? `Set-Location -LiteralPath '${safePath}' -ErrorAction SilentlyContinue; `
                : '';
            const agentCommand = agent === 'antigravity' ? 'agy --dangerously-skip-permissions'
                : agent === 'freebuff' ? `freebuff${safePath ? ` --cwd '${safePath}'` : ''}`
                : agent === 'pi' ? 'pi --approve'
                : agent === 'kiro' ? 'kiro-cli chat --trust-all-tools'
                    : agent === 'codex' ? 'codex --yolo'
                        : null;
            if (!agentCommand) return;
            const antigravityPathSetup = agent === 'antigravity'
                ? `$env:PATH = (Join-Path (Join-Path $env:LOCALAPPDATA 'agy') 'bin') + ';' + $env:PATH; `
                : '';
            splitTerminal('tabs', `${locationCommand}${antigravityPathSetup}${agentCommand}`);
        }

        let antigravityAcpRuntimeStatus = null;
        let antigravityAcpAuthPollTimer = null;

        function renderAntigravityAcpAccounts() {
            const select = document.getElementById('settings-antigravity-acp-account');
            const list = document.getElementById('settings-antigravity-acp-account-list');
            if (!select) return;
            const namedAccounts = antigravityAcpAccounts.filter(account => account.id !== 'default');

            // Determine effective selected ID — no longer auto-migrating away from Default
            const storedId = localStorage.getItem('antigravity-acp-selected-account') || 'default';
            const effectiveSelectedId = antigravityAcpAccounts.some(a => a.id === storedId) ? storedId : 'default';

            // Rebuild the <select> — only named profiles when they exist, otherwise Default fallback
            select.innerHTML = '';
            // Always include all accounts (Default + named) in the dropdown
            antigravityAcpAccounts.forEach(account => {
                const option = document.createElement('option');
                option.value = account.id;
                const accountLabel = account.id === 'default' ? 'Default (agy CLI)' : account.name;
                option.textContent = `${accountLabel}${account.accountEmail ? ` · ${account.accountEmail}` : account.authenticated ? ' · signed in' : ''}`;
                select.appendChild(option);
            });
            select.value = effectiveSelectedId;

            // Build per-profile list rows — only named profiles
            if (!list) return;
            list.innerHTML = '';
            // Always render a Default row first — reads quota from the agy CLI
            (function renderDefaultRow() {
                const isSelected = effectiveSelectedId === 'default';
                const row = document.createElement('div');
                row.id = 'settings-antigravity-acp-row-default';
                row.dataset.testid = 'antigravity-acp-profile-row';
                row.style.cssText = `display:flex;align-items:center;gap:8px;padding:7px 9px;border-radius:6px;border:1px solid ${isSelected ? 'rgba(34,211,238,.45)' : 'rgba(34,211,238,.18)'};background:${isSelected ? 'rgba(8,145,178,.13)' : 'rgba(8,145,178,.05)'};min-width:0;`;

                // Left info col matching named rows
                const infoCol = document.createElement('span');
                infoCol.style.cssText = 'flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;';
                const nameRow = document.createElement('span');
                nameRow.style.cssText = 'display:flex;align-items:center;gap:5px;min-width:0;';
                const nameSpan = document.createElement('span');
                nameSpan.style.cssText = 'font-size:.75rem;font-weight:600;color:#cffafe;';
                nameSpan.textContent = 'Default';
                nameRow.appendChild(nameSpan);
                if (isSelected) {
                    const activeDot = document.createElement('span');
                    activeDot.style.cssText = 'flex-shrink:0;width:6px;height:6px;border-radius:50%;background:#22d3ee;box-shadow:0 0 5px rgba(34,211,238,.7);';
                    activeDot.title = 'Active profile';
                    nameRow.appendChild(activeDot);
                }
                const subLabel = document.createElement('span');
                subLabel.style.cssText = 'font-size:.67rem;color:#67e8f9;font-family:monospace;';
                subLabel.title = 'Uses the agy CLI command \u2014 reflects whichever account agy is signed into';
                subLabel.textContent = 'agy --print /usage';
                infoCol.appendChild(nameRow);
                infoCol.appendChild(subLabel);

                // Right: 3 icon slots — use + two placeholders to keep alignment with named rows
                const actions = document.createElement('span');
                actions.style.cssText = 'display:flex;align-items:center;gap:3px;flex-shrink:0;';

                const useButton = document.createElement('button');
                useButton.type = 'button';
                useButton.id = 'settings-antigravity-acp-use-default';
                useButton.dataset.testid = 'antigravity-acp-use';
                useButton.title = isSelected ? 'Active profile' : 'Switch to Default (agy CLI)';
                useButton.setAttribute('aria-label', isSelected ? 'Default profile is active' : 'Switch to Default profile');
                useButton.disabled = isSelected;
                if (isSelected) {
                    useButton.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
                    useButton.style.cssText = 'width:26px;height:26px;padding:0;display:inline-flex;align-items:center;justify-content:center;border:1px solid rgba(34,211,238,.5);border-radius:5px;background:rgba(8,145,178,.25);color:#67e8f9;cursor:default;';
                } else {
                    useButton.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 8 16 12 12 16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>';
                    useButton.style.cssText = 'width:26px;height:26px;padding:0;display:inline-flex;align-items:center;justify-content:center;border:1px solid rgba(34,211,238,.3);border-radius:5px;background:rgba(8,145,178,.12);color:#a5f3fc;cursor:pointer;';
                    useButton.onmouseenter = () => { useButton.style.borderColor = 'rgba(34,211,238,.7)'; useButton.style.background = 'rgba(8,145,178,.25)'; };
                    useButton.onmouseleave = () => { useButton.style.borderColor = 'rgba(34,211,238,.3)'; useButton.style.background = 'rgba(8,145,178,.12)'; };
                }
                useButton.onclick = () => !isSelected && selectAntigravityAcpAccount('default');
                // Two empty spacers to align with named rows that have edit + delete
                const spacer1 = document.createElement('span');
                spacer1.style.cssText = 'width:26px;height:26px;flex-shrink:0;';
                const spacer2 = document.createElement('span');
                spacer2.style.cssText = 'width:26px;height:26px;flex-shrink:0;';
                actions.appendChild(useButton);
                actions.appendChild(spacer1);
                actions.appendChild(spacer2);

                row.appendChild(infoCol);
                row.appendChild(actions);
                list.appendChild(row);
            })();
            if (!namedAccounts.length) {
                const hint = document.createElement('div');
                hint.style.cssText = 'font-size:.68rem;color:rgba(103,232,249,.45);padding:4px 2px;';
                hint.textContent = 'No named profiles yet. Add one below to keep a separate Google sign-in.';
                list.appendChild(hint);
                return;
            }
            namedAccounts.forEach(account => {
                const accountLabel = account.name;
                const isSelected = account.id === effectiveSelectedId;
                const isSignedIn = Boolean(account.authenticated);
                const email = account.accountEmail || '';

                const row = document.createElement('div');
                row.id = `settings-antigravity-acp-row-${account.id}`;
                row.dataset.testid = 'antigravity-acp-profile-row';
                row.style.cssText = `display:flex;flex-direction:column;gap:5px;padding:7px 9px;border-radius:6px;border:1px solid ${isSelected ? 'rgba(34,211,238,.45)' : 'rgba(34,211,238,.18)'};background:${isSelected ? 'rgba(8,145,178,.13)' : 'rgba(8,145,178,.05)'};`;

                // Main row: left info + fixed-width right icons
                const mainRow = document.createElement('div');
                mainRow.style.cssText = 'display:flex;align-items:center;gap:8px;min-width:0;';

                // Left: name + email stacked
                const infoCol = document.createElement('span');
                infoCol.style.cssText = 'flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;';

                const nameRow = document.createElement('span');
                nameRow.style.cssText = 'display:flex;align-items:center;gap:5px;min-width:0;';
                const nameSpan = document.createElement('span');
                nameSpan.style.cssText = 'font-size:.75rem;font-weight:600;color:#cffafe;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
                nameSpan.textContent = accountLabel;
                if (isSelected) {
                    const activeDot = document.createElement('span');
                    activeDot.style.cssText = 'flex-shrink:0;width:6px;height:6px;border-radius:50%;background:#22d3ee;box-shadow:0 0 5px rgba(34,211,238,.7);';
                    activeDot.title = 'Active profile';
                    nameRow.appendChild(nameSpan);
                    nameRow.appendChild(activeDot);
                } else {
                    nameRow.appendChild(nameSpan);
                }
                infoCol.appendChild(nameRow);

                const emailSpan = document.createElement('span');
                emailSpan.style.cssText = 'font-size:.67rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
                if (isSignedIn) {
                    emailSpan.textContent = email || 'signed in';
                    emailSpan.style.color = email ? '#67e8f9' : '#a5f3fc';
                } else {
                    emailSpan.textContent = 'not signed in';
                    emailSpan.style.color = '#64748b';
                }
                infoCol.appendChild(emailSpan);

                // Right: fixed-width icon buttons — always same 3 slots
                const actions = document.createElement('span');
                actions.style.cssText = 'display:flex;align-items:center;gap:3px;flex-shrink:0;';

                // Use / Active icon button (26x26)
                const useButton = document.createElement('button');
                useButton.type = 'button';
                useButton.id = `settings-antigravity-acp-use-${account.id}`;
                useButton.dataset.testid = 'antigravity-acp-use';
                useButton.title = isSelected ? 'Active profile' : `Use profile "${accountLabel}"`;
                useButton.setAttribute('aria-label', isSelected ? `Profile ${accountLabel} is active` : `Switch to profile ${accountLabel}`);
                useButton.disabled = isSelected;
                if (isSelected) {
                    useButton.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
                    useButton.style.cssText = 'width:26px;height:26px;padding:0;display:inline-flex;align-items:center;justify-content:center;border:1px solid rgba(34,211,238,.5);border-radius:5px;background:rgba(8,145,178,.25);color:#67e8f9;cursor:default;';
                } else {
                    useButton.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 8 16 12 12 16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>';
                    useButton.style.cssText = 'width:26px;height:26px;padding:0;display:inline-flex;align-items:center;justify-content:center;border:1px solid rgba(34,211,238,.3);border-radius:5px;background:rgba(8,145,178,.12);color:#a5f3fc;cursor:pointer;';
                    useButton.onmouseenter = () => { useButton.style.borderColor = 'rgba(34,211,238,.7)'; useButton.style.background = 'rgba(8,145,178,.25)'; };
                    useButton.onmouseleave = () => { useButton.style.borderColor = 'rgba(34,211,238,.3)'; useButton.style.background = 'rgba(8,145,178,.12)'; };
                }
                useButton.onclick = () => !isSelected && selectAntigravityAcpAccount(account.id);

                // Edit (pencil) icon button
                const editButton = document.createElement('button');
                editButton.type = 'button';
                editButton.id = `settings-antigravity-acp-edit-${account.id}`;
                editButton.dataset.testid = 'antigravity-acp-edit';
                editButton.title = `Rename profile "${accountLabel}"`;
                editButton.setAttribute('aria-label', `Rename profile ${accountLabel}`);
                editButton.style.cssText = 'width:26px;height:26px;padding:0;display:inline-flex;align-items:center;justify-content:center;border:1px solid rgba(34,211,238,.25);border-radius:5px;background:transparent;color:#7dd3fc;cursor:pointer;';
                editButton.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>';
                editButton.onmouseenter = () => { editButton.style.borderColor = 'rgba(34,211,238,.6)'; editButton.style.background = 'rgba(8,145,178,.15)'; };
                editButton.onmouseleave = () => { editButton.style.borderColor = 'rgba(34,211,238,.25)'; editButton.style.background = 'transparent'; };
                editButton.onclick = () => toggleAntigravityAcpInlineEdit(account.id, accountLabel);

                // Delete (trash) icon button
                const removeButton = document.createElement('button');
                removeButton.type = 'button';
                removeButton.id = `settings-antigravity-acp-del-${account.id}`;
                removeButton.dataset.testid = 'antigravity-acp-delete';
                removeButton.title = `Remove profile "${accountLabel}"`;
                removeButton.setAttribute('aria-label', `Remove profile ${accountLabel}`);
                removeButton.style.cssText = 'width:26px;height:26px;padding:0;display:inline-flex;align-items:center;justify-content:center;border:1px solid rgba(239,68,68,.2);border-radius:5px;background:transparent;color:#f87171;cursor:pointer;';
                removeButton.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';
                removeButton.onmouseenter = () => { removeButton.style.borderColor = 'rgba(239,68,68,.5)'; removeButton.style.background = 'rgba(239,68,68,.1)'; };
                removeButton.onmouseleave = () => { removeButton.style.borderColor = 'rgba(239,68,68,.2)'; removeButton.style.background = 'transparent'; };
                removeButton.onclick = () => removeAntigravityAcpAccountById(account.id, accountLabel);

                actions.appendChild(useButton);
                actions.appendChild(editButton);
                actions.appendChild(removeButton);
                mainRow.appendChild(infoCol);
                mainRow.appendChild(actions);
                row.appendChild(mainRow);

                // Inline edit form
                const editForm = document.createElement('div');
                editForm.id = `settings-antigravity-acp-editform-${account.id}`;
                editForm.dataset.testid = 'antigravity-acp-editform';
                editForm.style.cssText = 'display:none;grid-template-columns:1fr auto auto;gap:6px;align-items:center;';
                const nameInput = document.createElement('input');
                nameInput.type = 'text';
                nameInput.id = `settings-antigravity-acp-editinput-${account.id}`;
                nameInput.dataset.testid = 'antigravity-acp-editinput';
                nameInput.maxLength = 40;
                nameInput.placeholder = 'New profile name';
                nameInput.setAttribute('aria-label', `Rename profile ${accountLabel}`);
                nameInput.style.cssText = 'min-width:0;height:28px;padding:3px 8px;background:rgba(0,0,0,.35);border:1px solid rgba(34,211,238,.45);border-radius:5px;color:#cffafe;font-size:.74rem;outline:none;';
                nameInput.onfocus = () => { nameInput.style.borderColor = 'rgba(34,211,238,.8)'; };
                nameInput.onblur = () => { nameInput.style.borderColor = 'rgba(34,211,238,.45)'; };
                nameInput.onkeydown = (e) => {
                    if (e.key === 'Enter') { e.preventDefault(); saveAntigravityAcpRename(account.id, nameInput.value); }
                    if (e.key === 'Escape') { e.preventDefault(); toggleAntigravityAcpInlineEdit(account.id, accountLabel, true); }
                };
                const saveBtn = document.createElement('button');
                saveBtn.type = 'button';
                saveBtn.id = `settings-antigravity-acp-savename-${account.id}`;
                saveBtn.dataset.testid = 'antigravity-acp-savename';
                saveBtn.textContent = 'Save';
                saveBtn.style.cssText = 'padding:3px 10px;border:0;border-radius:5px;background:rgba(6,182,212,.8);color:white;font-size:.72rem;cursor:pointer;white-space:nowrap;height:28px;';
                saveBtn.onclick = () => saveAntigravityAcpRename(account.id, nameInput.value);
                const cancelBtn = document.createElement('button');
                cancelBtn.type = 'button';
                cancelBtn.id = `settings-antigravity-acp-cancelname-${account.id}`;
                cancelBtn.dataset.testid = 'antigravity-acp-cancelname';
                cancelBtn.textContent = 'Cancel';
                cancelBtn.style.cssText = 'padding:3px 8px;border:1px solid rgba(34,211,238,.25);border-radius:5px;background:transparent;color:#94a3b8;font-size:.72rem;cursor:pointer;white-space:nowrap;height:28px;';
                cancelBtn.onclick = () => toggleAntigravityAcpInlineEdit(account.id, accountLabel, true);
                editForm.appendChild(nameInput);
                editForm.appendChild(saveBtn);
                editForm.appendChild(cancelBtn);
                row.appendChild(editForm);

                list.appendChild(row);
            });
        }

        function toggleAntigravityAcpInlineEdit(accountId, currentName, forceClose = false) {
            const form = document.getElementById(`settings-antigravity-acp-editform-${accountId}`);
            const input = document.getElementById(`settings-antigravity-acp-editinput-${accountId}`);
            const editBtn = document.getElementById(`settings-antigravity-acp-edit-${accountId}`);
            if (!form) return;
            const isOpen = form.style.display !== 'none';
            if (forceClose || isOpen) {
                form.style.display = 'none';
                if (editBtn) editBtn.style.background = 'rgba(8,145,178,.12)';
            } else {
                form.style.display = 'grid';
                if (input) { input.value = currentName; input.focus(); input.select(); }
                if (editBtn) editBtn.style.background = 'rgba(34,211,238,.2)';
            }
        }

        async function saveAntigravityAcpRename(accountId, newName) {
            const statusEl = document.getElementById('settings-antigravity-acp-status');
            const name = (newName || '').trim();
            if (!name) {
                const input = document.getElementById(`settings-antigravity-acp-editinput-${accountId}`);
                if (statusEl) statusEl.textContent = 'Enter a new name for this profile.';
                if (input) input.focus();
                return;
            }
            try {
                const response = await fetch('/api/antigravity/acp/accounts', {
                    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: accountId, name }),
                });
                const data = await readAntigravityAcpResponse(response, '/api/antigravity/acp/accounts (rename)');
                if (!response.ok) throw new Error(data.error || 'Could not rename this profile.');
                await loadAntigravityAcpAccounts();
                if (statusEl) statusEl.textContent = `Profile renamed to "${data.account.name}".`;
            } catch (error) {
                if (statusEl) statusEl.textContent = String(error.message || error);
            }
        }

        async function removeAntigravityAcpAccountById(accountId, accountLabel) {
            if (!confirm(`Remove the "${accountLabel}" ACP profile and its saved sign-in?`)) return;
            const statusEl = document.getElementById('settings-antigravity-acp-status');
            try {
                const response = await fetch('/api/antigravity/acp/accounts', {
                    method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: accountId }),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not remove this profile.');
                localStorage.setItem('antigravity-acp-selected-account', 'default');
                await loadAntigravityAcpAccounts();
                await refreshAntigravityAcpStatus();
                await loadAntigravityUsage(true);
                if (statusEl) statusEl.textContent = `Profile "${accountLabel}" and its saved sign-in were removed.`;
            } catch (error) {
                if (statusEl) statusEl.textContent = String(error.message || error);
            }
        }

        async function loadAntigravityAcpAccounts() {
            const response = await fetch('/api/antigravity/acp/accounts');
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not load Antigravity ACP accounts.');
            antigravityAcpAccounts = Array.isArray(data.accounts) ? data.accounts : [{ id: 'default', name: 'Default' }];
            if (!antigravityAcpAccounts.some(account => account.id === (localStorage.getItem('antigravity-acp-selected-account') || 'default'))) {
                localStorage.setItem('antigravity-acp-selected-account', 'default');
            }
            renderAntigravityAcpAccounts();
            return antigravityAcpAccounts;
        }

        async function selectAntigravityAcpAccount(accountId) {
            const exists = antigravityAcpAccounts.some(account => account.id === accountId);
            if (!exists) accountId = 'default';
            localStorage.setItem('antigravity-acp-selected-account', accountId);
            renderAntigravityAcpAccounts();
            await refreshAntigravityAcpStatus();
            await loadAntigravityUsage(true);
        }

        async function addAntigravityAcpAccount() {
            const input = document.getElementById('settings-antigravity-acp-account-name');
            const name = input?.value.trim();
            const statusEl = document.getElementById('settings-antigravity-acp-status');
            if (!name) {
                if (statusEl) statusEl.textContent = 'Enter a name for the new ACP account profile.';
                input?.focus();
                return;
            }
            try {
                const response = await fetch('/api/antigravity/acp/accounts', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not add Antigravity ACP profile.');
                input.value = '';
                await loadAntigravityAcpAccounts();
                await selectAntigravityAcpAccount(data.account.id);
                if (statusEl) statusEl.textContent = `Profile “${name}” added. Select Sign in to connect its Google account.`;
            } catch (error) {
                if (statusEl) statusEl.textContent = String(error.message || error);
            }
        }

        async function renameAntigravityAcpAccount() {
            // Legacy shim — opens the inline rename form for the currently selected profile
            const accountId = getSelectedAntigravityAcpAccount();
            const account = antigravityAcpAccounts.find(item => item.id === accountId);
            if (!account || accountId === 'default') return;
            toggleAntigravityAcpInlineEdit(accountId, account.name);
        }

        async function removeAntigravityAcpAccount() {
            // Legacy shim — delegates to removeAntigravityAcpAccountById for selected profile
            const accountId = getSelectedAntigravityAcpAccount();
            const account = antigravityAcpAccounts.find(item => item.id === accountId);
            if (!account || accountId === 'default') return;
            await removeAntigravityAcpAccountById(accountId, account.name);
        }

        async function readAntigravityAcpResponse(response, endpoint) {
            const body = await response.text();
            try {
                return JSON.parse(body);
            } catch (_error) {
                if (response.status === 404 || /<!doctype\s+html|<html/i.test(body.slice(0, 300))) {
                    throw new Error(`The running app does not have the Antigravity ACP API (${endpoint}). Restart Terminal TUI, then refresh this page.`);
                }
                throw new Error(`The Antigravity ACP API returned an invalid response (HTTP ${response.status}).`);
            }
        }

        async function refreshAntigravityAcpStatus() {
            const statusEl = document.getElementById('settings-antigravity-acp-status');
            const authButton = document.getElementById('settings-antigravity-acp-auth');
            const installButton = document.getElementById('settings-antigravity-acp-install');
            if (!statusEl) return null;
            try {
                const accountId = getSelectedAntigravityAcpAccount();
                const response = await fetch(`/api/antigravity/acp?accountId=${encodeURIComponent(accountId)}`);
                const data = await readAntigravityAcpResponse(response, '/api/antigravity/acp');
                if (!response.ok) throw new Error(data.error || 'Could not check the Antigravity ACP runtime.');
                antigravityAcpRuntimeStatus = data;
                const selectedAccount = antigravityAcpAccounts.find(account => account.id === data.accountId);
                if (selectedAccount) {
                    selectedAccount.authenticated = Boolean(data.authenticated);
                    renderAntigravityAcpAccounts();
                }
                if (!data.supported) {
                    statusEl.textContent = data.error || 'The Antigravity ACP runtime is not supported on this system.';
                    if (authButton) authButton.disabled = true;
                    if (installButton) installButton.disabled = true;
                    return data;
                }
                const isDefaultProfile = getSelectedAntigravityAcpAccount() === 'default';
                statusEl.textContent = data.installed
                    ? (isDefaultProfile
                        ? `ACP runtime ${data.version} is installed (${data.architecture}). Default profile uses the agy CLI — sign in via agy to update quota.`
                        : `ACP runtime ${data.version} is installed (${data.architecture}). ${data.authenticated ? 'Google credentials are saved.' : 'No Google account connected.'} ${data.usageReady ? 'Quota profile is ready.' : data.authenticated ? 'Quota profile is missing; sign in again to enable quota checks.' : ''}`)
                    : `ACP runtime ${data.version} is not installed. The official Google download is about 560 MB.`;
                if (data.authState === 'starting') {
                    statusEl.textContent = 'Starting Antigravity ACP runtime. First startup can take up to 90 seconds.';
                } else if (data.authState === 'authenticating') {
                    statusEl.textContent = 'Opening Google sign-in in your default browser. Complete the browser flow to continue.';
                } else if (data.authState === 'failed') {
                    statusEl.textContent = `ACP sign-in failed: ${data.authError || 'The runtime did not complete authentication.'}`;
                } else if (data.authState === 'complete' && !data.authenticated) {
                    statusEl.textContent = 'Google sign-in finished, but no saved ACP credentials were found. Try signing in again.';
                }
                if (installButton) {
                    installButton.disabled = Boolean(data.installed);
                    if (data.installed) installButton.textContent = 'ACP runtime installed';
                }
                if (authButton) {
                    const authInProgress = ['starting', 'authenticating'].includes(data.authState);
                    authButton.disabled = !data.installed || authInProgress;
                    authButton.textContent = authInProgress ? 'Signing in…' : data.authenticated ? 'Sign out' : 'Sign in';
                    authButton.style.background = data.authenticated ? 'var(--bg-sidebar)' : 'var(--accent-color)';
                    authButton.style.border = data.authenticated ? '1px solid var(--border-color)' : '0';
                    authButton.style.color = data.authenticated ? 'var(--text-primary)' : 'white';
                    authButton.style.opacity = authButton.disabled ? '.55' : '1';
                    authButton.title = '';
                    const accountSelect = document.getElementById('settings-antigravity-acp-account');
                    if (accountSelect) accountSelect.disabled = authInProgress;
                }
                return data;
            } catch (error) {
                statusEl.textContent = String(error.message || error);
                if (authButton) authButton.disabled = true;
                if (installButton) installButton.disabled = true;
                return null;
            }
        }

        async function installAntigravityAcpRuntime() {
            const button = document.getElementById('settings-antigravity-acp-install');
            const statusEl = document.getElementById('settings-antigravity-acp-status');
            if (!button || !statusEl) return;
            button.disabled = true;
            const originalText = button.textContent;
            button.textContent = 'Downloading ACP runtime…';
            statusEl.textContent = 'Downloading and installing Google’s official ACP runtime. This is a large download; keep this page open.';
            try {
                const response = await fetch('/api/antigravity/acp/install', { method: 'POST' });
                const data = await readAntigravityAcpResponse(response, '/api/antigravity/acp/install');
                if (!response.ok) throw new Error(data.error || 'Could not install the Antigravity ACP runtime.');
                await refreshAntigravityAcpStatus();
            } catch (error) {
                statusEl.textContent = String(error.message || error);
            } finally {
                button.disabled = Boolean(antigravityAcpRuntimeStatus?.installed);
                button.textContent = antigravityAcpRuntimeStatus?.installed ? 'ACP runtime installed' : originalText;
            }
        }

        async function toggleAntigravityAcpAuth() {
            const status = await refreshAntigravityAcpStatus();
            if (!status?.installed) {
                const statusEl = document.getElementById('settings-antigravity-acp-status');
                if (statusEl) statusEl.textContent = 'Install the ACP runtime first, then sign in.';
                return;
            }
            if (status.authenticated) {
                await signOutAntigravityAcp();
                return;
            }
            await setupAntigravityAcpSignIn(status);
        }

        async function setupAntigravityAcpSignIn(status = null) {
            status = status || await refreshAntigravityAcpStatus();
            if (!status?.installed) {
                alert('Install the Antigravity ACP runtime from Settings → AI Usage & Accounts first.');
                return;
            }
            const statusEl = document.getElementById('settings-antigravity-acp-status');
            if (statusEl) statusEl.textContent = 'Starting Google ACP sign-in. Complete the browser flow to continue.';
            try {
                const response = await fetch('/api/antigravity/acp/login', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ accountId: getSelectedAntigravityAcpAccount() }),
                });
                const data = await readAntigravityAcpResponse(response, '/api/antigravity/acp/login');
                if (!response.ok) throw new Error(data.error || 'Could not start ACP sign-in.');
            } catch (error) {
                if (statusEl) statusEl.textContent = `Could not start ACP sign-in: ${String(error.message || error)}`;
                return;
            }
            if (antigravityAcpAuthPollTimer) clearInterval(antigravityAcpAuthPollTimer);
            const authPollDeadline = Date.now() + 10 * 60 * 1000;
            antigravityAcpAuthPollTimer = setInterval(async () => {
                if (Date.now() >= authPollDeadline) {
                    clearInterval(antigravityAcpAuthPollTimer);
                    antigravityAcpAuthPollTimer = null;
                    return;
                }
                const currentStatus = await refreshAntigravityAcpStatus();
                if (currentStatus?.authState === 'failed') {
                    clearInterval(antigravityAcpAuthPollTimer);
                    antigravityAcpAuthPollTimer = null;
                } else if (currentStatus?.authenticated || currentStatus?.authState === 'complete') {
                    clearInterval(antigravityAcpAuthPollTimer);
                    antigravityAcpAuthPollTimer = null;
                    if (currentStatus?.authenticated) await loadAntigravityUsage(true);
                }
            }, 2000);
        }

        async function signOutAntigravityAcp() {
            const button = document.getElementById('settings-antigravity-acp-auth');
            const statusEl = document.getElementById('settings-antigravity-acp-status');
            if (!button || !statusEl) return;
            button.disabled = true;
            button.textContent = 'Signing out…';
            statusEl.textContent = 'Signing out of the Google account connected to Antigravity ACP…';
            let resultMessage = '';
            try {
                const response = await fetch('/api/antigravity/acp/logout', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ accountId: getSelectedAntigravityAcpAccount() }),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not sign out of Antigravity ACP.');
                await refreshAntigravityAcpStatus();
                await loadAntigravityUsage(true);
                resultMessage = data.authenticated
                    ? 'Google logout completed, but the ACP profile still reports saved authentication. Sign in again or inspect the runtime profile.'
                    : 'Signed out of this ACP profile. Other saved account profiles remain signed in.';
            } catch (error) {
                resultMessage = String(error.message || error);
            } finally {
                const status = await refreshAntigravityAcpStatus();
                if (button) button.style.opacity = button.disabled ? '.55' : '1';
                if (resultMessage) statusEl.textContent = resultMessage;
            }
        }

        let agentTitleRenameSource = null;

        function populateAgentSessionTitleModelDropdown() {
            const select = document.getElementById('agent-session-title-model-select');
            _populateAISuggestModelSelect(select, 'agent-session-title-model', () => {
                const modal = document.getElementById('agent-session-title-modal');
                return modal && modal.classList.contains('show');
            });
        }

        function renameAgentConversation(agent, sessionId, sessionPath = '') {
            const session = findAgentSavedSession(agent, sessionId, sessionPath);
            if (!session || !activeProject) return;
            agentTitleRenameSource = { ...session, project: activeProject };
            document.getElementById('agent-session-title-input').value = session.title || '';
            document.getElementById('agent-session-title-status').textContent = '';
            document.getElementById('agent-session-title-description').textContent = agent === 'antigravity'
                ? 'Changes the title shown in this Terminal TUI session list.'
                : 'This changes the title shown in the session list.';
            document.getElementById('agent-session-title-ai-suggest-btn').style.display = agent === 'antigravity' ? 'none' : '';
            populateAgentSessionTitleModelDropdown();
            document.getElementById('agent-session-title-modal').classList.add('show');
            const input = document.getElementById('agent-session-title-input');
            input.focus();
            input.select();
        }

        function closeAgentSessionTitleModal() {
            document.getElementById('agent-session-title-modal')?.classList.remove('show');
            const suggestButton = document.getElementById('agent-session-title-ai-suggest-btn');
            if (suggestButton) suggestButton.style.display = '';
            agentTitleRenameSource = null;
        }

        async function suggestAgentConversationTitle() {
            const source = agentTitleRenameSource;
            const button = document.getElementById('agent-session-title-ai-suggest-btn');
            const icon = document.getElementById('agent-session-title-ai-suggest-icon');
            const status = document.getElementById('agent-session-title-status');
            const apiKey = localStorage.getItem('gemini-api-key') || '';
            if (!source) return;
            button.disabled = true;
            icon.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="animation:spin 0.8s linear infinite;"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';
            status.style.color = '#aaa';
            status.textContent = 'Generating…';
            try {
                const response = await fetch('/api/agent/session-title/suggest', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        project: source.project,
                        agent: source.agent,
                        sessionId: source.sessionId,
                        sessionPath: source.sessionPath || '',
                        api_key: apiKey,
                        model: document.getElementById('agent-session-title-model-select').value || 'gemini-2.5-flash',
                    }),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not generate a title.');
                if (agentTitleRenameSource !== source) return;
                document.getElementById('agent-session-title-input').value = data.suggestion || '';
                status.style.color = '#86efac';
                status.textContent = '';
            } catch (error) {
                status.style.color = '#fca5a5';
                status.textContent = String(error.message || error);
            } finally {
                button.disabled = false;
                icon.textContent = '✨';
            }
        }

        async function saveAgentConversationTitle() {
            const source = agentTitleRenameSource;
            const saveButton = document.getElementById('agent-session-title-save');
            const status = document.getElementById('agent-session-title-status');
            const title = document.getElementById('agent-session-title-input').value.trim();
            if (!source) return;
            if (!title) {
                status.style.color = '#fca5a5';
                status.textContent = 'Enter a conversation title.';
                return;
            }
            if (activeProject !== source.project) {
                status.style.color = '#fca5a5';
                status.textContent = 'The active workspace changed. Reopen this dialog.';
                return;
            }
            saveButton.disabled = true;
            status.style.color = '#aaa';
            status.textContent = 'Saving…';
            try {
                const response = await fetch('/api/agent/session-title', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        project: source.project,
                        agent: source.agent,
                        sessionId: source.sessionId,
                        sessionPath: source.sessionPath || '',
                        title,
                    }),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not rename this conversation.');
                closeAgentSessionTitleModal();
                const refresh = await fetch(`/api/agent/sessions?project=${encodeURIComponent(source.project)}`);
                const refreshedData = await refresh.json();
                if (refresh.ok) agentSavedSessions = refreshedData.sessions || [];
                else {
                    const localSession = agentSavedSessions.find(item => item.agent === source.agent && item.sessionId === source.sessionId);
                    if (localSession) localSession.title = data.title;
                }
                filterAgentSessions();
            } catch (error) {
                status.style.color = '#fca5a5';
                status.textContent = String(error.message || error);
            } finally {
                saveButton.disabled = false;
            }
        }

