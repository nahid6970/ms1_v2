        // ══════════════════════════════════════════════════════════════════════
        // ── SCHEDULED COMMANDS ────────────────────────────────────────────────
        // ══════════════════════════════════════════════════════════════════════

        let _schedRefreshTimer = null;

        function toggleSchedPopover(e) {
            if (e) e.stopPropagation();
            const pop = document.getElementById('sched-popover');
            if (pop.classList.contains('show')) {
                closeSchedPopover();
            } else {
                closeAllStatusPopovers();
                pop.classList.add('show');
                document.getElementById('sched-btn').classList.add('active');
                refreshSchedList();
                _schedRefreshTimer = setInterval(refreshSchedList, 1500);
                _popoverOutside('sched-popover', 'sched-btn', closeSchedPopover);
            }
        }

        function closeSchedPopover() {
            document.getElementById('sched-popover').classList.remove('show');
            document.getElementById('sched-btn').classList.remove('active');
            clearInterval(_schedRefreshTimer);
        }

        function setSchedDelay(s) {
            document.getElementById('sched-delay-input').value = s;
        }

        async function handleSchedSubmit(e) {
            e.preventDefault();
            const cmd   = document.getElementById('sched-cmd-input').value.trim();
            const delay = parseFloat(document.getElementById('sched-delay-input').value) || 10;
            if (!cmd || !activeProject) return;

            const activePane = terminalPanes && terminalPanes.find(p => p.socket === socket);
            const paneId = activePane ? activePane.paneId : 'main';

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/schedule`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ command: cmd, delay_seconds: delay, pane_id: paneId })
                });
                if (res.ok) {
                    document.getElementById('sched-cmd-input').value = '';
                    refreshSchedList();
                } else {
                    const d = await res.json();
                    alert(d.error || 'Failed to schedule');
                }
            } catch(err) { alert('Error: ' + err.message); }
        }

        async function refreshSchedList() {
            if (!activeProject) return;
            try {
                const res  = await fetch(`/api/project/${encodeURIComponent(activeProject)}/schedule`);
                if (!res.ok) return;
                const data = await res.json();
                renderSchedList(data.scheduled || []);
                // Update badge on button if pending items exist
                const badge = document.getElementById('sched-btn');
                const hasPending = (data.scheduled || []).some(i => i.status === 'pending');
                badge.style.color = hasPending ? '#f59e0b' : '';
            } catch(e) { /* silent */ }
        }

        function renderSchedList(items) {
            const el = document.getElementById('sched-list');
            if (!items.length) {
                el.innerHTML = '<div style="color:var(--text-muted); font-size:0.75rem;">No scheduled commands.</div>';
                return;
            }
            el.innerHTML = '';
            items.forEach(item => {
                const row = document.createElement('div');
                row.className = 'sched-item';
                let timeHtml = '';
                if      (item.status === 'pending')   timeHtml = `<span class="sched-time">${item.remaining}s</span>`;
                else if (item.status === 'done')       timeHtml = `<span class="sched-done" style="font-size:0.7rem; min-width:38px; text-align:right;">✓ done</span>`;
                else if (item.status === 'failed')     timeHtml = `<span class="sched-fail" style="font-size:0.7rem; min-width:38px; text-align:right;">✗ fail</span>`;
                else                                   timeHtml = `<span style="color:var(--text-muted); font-size:0.7rem; min-width:38px; text-align:right;">${item.status}</span>`;
                const cancelBtn = item.status === 'pending'
                    ? `<button class="sched-cancel-btn" onclick="cancelSched('${item.id}')" title="Cancel">✕</button>`
                    : '';
                row.innerHTML = `<span class="sched-cmd" title="${item.command.replace(/"/g,'&quot;')}">${item.command}</span>${timeHtml}${cancelBtn}`;
                el.appendChild(row);
            });
        }

        async function cancelSched(id) {
            if (!activeProject) return;
            try {
                await fetch(`/api/project/${encodeURIComponent(activeProject)}/schedule/${id}`, { method: 'DELETE' });
                refreshSchedList();
            } catch(e) { /* silent */ }
        }

        function clearDoneScheds() { refreshSchedList(); }

        // ══════════════════════════════════════════════════════════════════════
        // ── QUICK TOOLS ───────────────────────────────────────────────────────
        // ══════════════════════════════════════════════════════════════════════

        function toggleQToolsPopover(e) {
            if (e) e.stopPropagation();
            const pop = document.getElementById('qtools-popover');
            if (pop.classList.contains('show')) {
                closeQToolsPopover();
            } else {
                closeAllStatusPopovers();
                pop.classList.add('show');
                document.getElementById('qtools-btn').classList.add('active');
                _popoverOutside('qtools-popover', 'qtools-btn', closeQToolsPopover);
            }
        }

        function closeQToolsPopover() {
            document.getElementById('qtools-popover').classList.remove('show');
            document.getElementById('qtools-btn').classList.remove('active');
        }

        function switchQTab(tab) {
            document.querySelectorAll('.qtools-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
            document.querySelectorAll('.qtools-panel').forEach(p => p.classList.toggle('active', p.id === `qpanel-${tab}`));
        }

        async function runQGrep() {
            if (!activeProject) { alert('Select a workspace first.'); return; }
            const query   = document.getElementById('qt-grep-q').value.trim();
            const include = document.getElementById('qt-grep-inc').value.trim() || '*';
            const caseSens = document.getElementById('qt-grep-case').checked;
            const resEl   = document.getElementById('qt-grep-results');
            const statEl  = document.getElementById('qt-grep-status');
            if (!query) return;
            resEl.innerHTML = '<span style="color:var(--text-muted);">Searching…</span>';
            statEl.textContent = '';
            try {
                const res  = await fetch(`/api/project/${encodeURIComponent(activeProject)}/tools/grep`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ query, include, case_sensitive: caseSens })
                });
                const data = await res.json();
                if (data.error) { resEl.textContent = data.error; return; }
                const results = data.results || [];
                if (!results.length) { resEl.textContent = 'No matches found.'; return; }
                statEl.textContent = `${results.length} match${results.length !== 1 ? 'es' : ''}${data.total > results.length ? ` (top ${results.length}/${data.total})` : ''}`;
                resEl.innerHTML = results.map(r => {
                    const f = r.file.replace(/</g,'&lt;');
                    const t = r.text.replace(/</g,'&lt;');
                    return `<div><span style="color:#38bdf8">${f}</span><span style="color:var(--text-muted)">:</span><span style="color:#f59e0b">${r.line}</span><span style="color:var(--text-muted)">:</span><span style="color:var(--text-primary)"> ${t}</span></div>`;
                }).join('');
            } catch(err) { resEl.textContent = 'Error: ' + err.message; }
        }

        async function runQStats() {
            if (!activeProject) { alert('Select a workspace first.'); return; }
            const path   = document.getElementById('qt-stats-path').value.trim();
            const resEl  = document.getElementById('qt-stats-result');
            resEl.innerHTML = '<span style="color:var(--text-muted); font-size:0.75rem;">Analysing…</span>';
            try {
                const res  = await fetch(`/api/project/${encodeURIComponent(activeProject)}/tools/stats`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path })
                });
                const data = await res.json();
                if (data.error) { resEl.innerHTML = `<div style="color:#ef4444;font-size:0.78rem;">${data.error}</div>`; return; }
                const rows = [['Type', data.type], ['Path', data.path || '.'], ['Size', data.size_human]];
                if (data.type === 'file') {
                    rows.push(['Lines', data.lines.toLocaleString()], ['Words', data.words.toLocaleString()], ['Chars', data.chars.toLocaleString()]);
                } else {
                    rows.push(['Files', data.files.toLocaleString()], ['Total Lines', data.lines.toLocaleString()]);
                }
                resEl.innerHTML = rows.map(([k,v]) =>
                    `<div class="qtools-stat-row"><span class="qtools-stat-k">${k}</span><span class="qtools-stat-v">${v}</span></div>`
                ).join('');
            } catch(err) { resEl.innerHTML = `<div style="color:#ef4444;font-size:0.78rem;">${err.message}</div>`; }
        }

        async function runQKill() {
            const target = (document.getElementById('qt-kill-target').value || '').trim();
            const resEl  = document.getElementById('qt-kill-result');
            if (!target) { resEl.innerHTML = '<span style="color:#f59e0b;">Enter a PID or process name.</span>'; return; }
            resEl.innerHTML = '<span style="color:var(--text-muted);">Killing…</span>';
            try {
                const res  = await fetch('/api/tools/kill', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ target })
                });
                const data = await res.json();
                if (data.success) {
                    resEl.innerHTML = `<span style="color:#22c55e;">✓ Killed: ${data.killed.join(', ')}</span>`
                        + (data.errors.length ? `<br><span style="color:#f59e0b; font-size:0.72rem;">${data.errors.join('; ')}</span>` : '');
                    document.getElementById('qt-kill-target').value = '';
                } else {
                    resEl.innerHTML = `<span style="color:#ef4444;">✗ ${data.errors.join('; ')}</span>`;
                }
            } catch(err) { resEl.innerHTML = `<span style="color:#ef4444;">${err.message}</span>`; }
        }

        async function runQPort() {
            const port  = (document.getElementById('qt-port-target').value || '').trim();
            const resEl = document.getElementById('qt-port-result');
            resEl.innerHTML = '<span style="color:var(--text-muted);">Checking…</span>';
            try {
                const res  = await fetch('/api/tools/port', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ port })
                });
                const data = await res.json();
                if (data.error) { resEl.innerHTML = `<span style="color:#ef4444;">${data.error}</span>`; return; }
                const rows = data.ports || [];
                if (!rows.length) {
                    resEl.innerHTML = port
                        ? `<span style="color:#22c55e;">✓ Port ${port} is free — nothing listening.</span>`
                        : `<span style="color:var(--text-muted);">No listening ports found.</span>`;
                    return;
                }
                resEl.innerHTML = rows.map(r => {
                    const stateColor = r.state === 'LISTENING' ? '#22c55e' : '#94a3b8';
                    const pidKill = r.pid && r.pid !== '-'
                        ? `<span onclick="document.getElementById('qt-kill-target').value='${r.pid}'; switchQTab('kill');" style="color:#ef4444; cursor:pointer; margin-left:8px; font-size:0.68rem;" title="Kill this process">✕ kill</span>`
                        : '';
                    return `<div style="padding:4px 0; border-bottom:1px solid var(--border-color); display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                        <span style="color:#38bdf8; min-width:50px;">:${r.port}</span>
                        <span style="color:${stateColor}; font-size:0.7rem; min-width:72px;">${r.state}</span>
                        <span style="color:var(--text-primary); flex:1;">${r.process}</span>
                        <span style="color:var(--text-muted); font-size:0.7rem;">PID ${r.pid}</span>
                        ${pidKill}
                    </div>`;
                }).join('');
            } catch(err) { resEl.innerHTML = `<span style="color:#ef4444;">${err.message}</span>`; }
        }

        // ══════════════════════════════════════════════════════════════════════
        // ── RCLONE ────────────────────────────────────────────────────────────
        // ══════════════════════════════════════════════════════════════════════

        async function toggleRclonePopover(e) {
            if (e) e.stopPropagation();
            const pop = document.getElementById('rclone-popover');
            if (pop.classList.contains('show')) {
                closeRclonePopover();
            } else {
                closeAllStatusPopovers();
                pop.classList.add('show');
                const anchor = document.getElementById('rclone-btn');
                anchor.classList.add('active');
                rcloneUpdateButtonState();
                await rcloneLoadSettings();
                if (typeof fetchDynamicModels === 'function') await fetchDynamicModels('gemini');
                populateRcloneAIModelDropdown();
            }
        }

        let rcloneDestinationPickerCurrentPath = '';
        let rcloneDestinationPickerParent = null;

        async function openRcloneDestinationPicker() {
            document.getElementById('rclone-dst-picker-modal').classList.add('show');
            let startPath = document.getElementById('rclone-dst').value.trim();
            if (/^[a-zA-Z]:$/.test(startPath)) startPath += '/';
            else if (startPath.includes(':') && !/^[a-zA-Z]:[\\/]/.test(startPath) && !startPath.endsWith('/')) startPath += '/';
            await loadRcloneDestinationDirectories(startPath);
        }

        function closeRcloneDestinationPicker() {
            document.getElementById('rclone-dst-picker-modal').classList.remove('show');
        }

        async function navigateRcloneDestinationInput() {
            let path = document.getElementById('rclone-dst-picker-path').value.trim();
            if (/^[a-zA-Z]:$/.test(path)) path += '/';
            else if (path.includes(':') && !/^[a-zA-Z]:[\\/]/.test(path) && !path.endsWith('/')) path += '/';
            await loadRcloneDestinationDirectories(path);
        }

        async function loadRcloneDestinationDirectories(path = '') {
            const list = document.getElementById('rclone-dst-picker-list');
            const error = document.getElementById('rclone-dst-picker-error');
            list.innerHTML = '<div style="padding:10px; color:var(--text-secondary); font-size:0.78rem;">Loading folders…</div>';
            error.style.display = 'none';
            try {
                const query = new URLSearchParams();
                if (path) query.set('path', path);
                const response = await fetch(`/api/rclone/destination-directories?${query.toString()}`);
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not list this folder.');

                rcloneDestinationPickerCurrentPath = data.path || '';
                rcloneDestinationPickerParent = data.parent;
                document.getElementById('rclone-dst-picker-path').value = rcloneDestinationPickerCurrentPath;
                document.getElementById('rclone-dst-picker-up').disabled = !rcloneDestinationPickerCurrentPath || rcloneDestinationPickerParent === null;
                document.getElementById('rclone-dst-picker-select').disabled = !rcloneDestinationPickerCurrentPath;
                list.innerHTML = '';

                if (data.warning) {
                    error.textContent = data.warning;
                    error.style.display = 'block';
                    error.style.color = 'var(--text-secondary)';
                }
                if (!data.directories?.length) {
                    list.innerHTML = `<div style="padding:10px; color:var(--text-muted); font-size:0.78rem;">${rcloneDestinationPickerCurrentPath ? 'No subfolders here. Select this folder to use it.' : 'No local drives or configured remotes were found.'}</div>`;
                    return;
                }
                data.directories.forEach(item => {
                    const row = document.createElement('button');
                    row.type = 'button';
                    row.style.cssText = 'width:100%; display:flex; align-items:center; gap:9px; padding:8px 10px; border:0; border-radius:6px; background:transparent; color:var(--text-primary); text-align:left; cursor:pointer; font:inherit; font-size:0.8rem;';
                    row.innerHTML = `<span style="color:${item.kind === 'remote' ? '#a78bfa' : '#60a5fa'};">${item.kind === 'remote' ? '☁' : '📁'}</span><span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(item.name)}</span><span style="margin-left:auto; color:var(--text-muted); font-size:0.68rem;">${item.kind === 'remote' ? 'Remote' : 'Open'}</span>`;
                    row.onmouseenter = () => { row.style.background = 'var(--bg-card-hover)'; };
                    row.onmouseleave = () => { row.style.background = 'transparent'; };
                    row.onclick = () => loadRcloneDestinationDirectories(item.path);
                    list.appendChild(row);
                });
            } catch (err) {
                list.innerHTML = '<div style="padding:10px; color:var(--text-muted); font-size:0.78rem;">Could not load folders.</div>';
                error.textContent = err.message;
                error.style.display = 'block';
                error.style.color = '#f87171';
            }
        }

        function navigateRcloneDestinationUp() {
            if (rcloneDestinationPickerParent !== null) {
                loadRcloneDestinationDirectories(rcloneDestinationPickerParent || '');
            }
        }

        function selectRcloneDestinationFolder() {
            let selectedPath = rcloneDestinationPickerCurrentPath;
            if (!selectedPath) return;
            if (selectedPath.includes(':') && !/^[a-zA-Z]:[\\/]/.test(selectedPath) && !selectedPath.endsWith('/')) selectedPath += '/';
            const destination = document.getElementById('rclone-dst');
            destination.value = selectedPath;
            destination.dispatchEvent(new Event('input', { bubbles: true }));
            destination.dispatchEvent(new Event('change', { bubbles: true }));
            closeRcloneDestinationPicker();
        }

        function closeRclonePopover() {
            document.getElementById('rclone-popover').classList.remove('show');
            const btn = document.getElementById('rclone-btn');
            btn.classList.remove('active');
            rcloneUpdateButtonState();
        }

        function rcloneUpdateButtonState() {
            const btn = document.getElementById('rclone-btn');
            const dst = document.getElementById('rclone-dst');
            if (!btn || !dst) return;
            const configured = !!dst.value.trim();
            const active = btn.classList.contains('active');
            const fg = localStorage.getItem('rclone-button-fg') || '#60a5fa';
            const bg = localStorage.getItem('rclone-button-bg') || '#1e3a5f';
            const color = configured ? fg : '#94a3b8';
            btn.style.color = color;
            btn.style.borderColor = configured ? `color-mix(in srgb, ${fg} 55%, transparent)` : 'rgba(148,163,184,0.35)';
            btn.style.backgroundColor = configured
                ? bg
                : (active ? 'rgba(148,163,184,0.1)' : 'var(--bg-sidebar)');
            btn.title = configured
                ? 'Rclone — sync workspace to/from destination'
                : 'Rclone — add a destination to enable sync';
        }

        function rcloneIsPullOnlyEnabled() {
            return document.getElementById('rclone-android-pull-only')?.getAttribute('aria-checked') === 'true';
        }

        function rcloneSetPullOnlyEnabled(enabled) {
            const toggle = document.getElementById('rclone-android-pull-only');
            const knob = document.getElementById('rclone-android-pull-only-knob');
            if (!toggle || !knob) return;
            toggle.setAttribute('aria-checked', enabled ? 'true' : 'false');
            toggle.style.background = enabled ? '#f97316' : '#334155';
            toggle.style.borderColor = enabled ? '#fb923c' : '#64748b';
            knob.style.transform = enabled ? 'translateX(18px)' : 'translateX(0)';
        }

        function rcloneTogglePullOnly() {
            rcloneSetPullOnlyEnabled(!rcloneIsPullOnlyEnabled());
            rcloneApplyDirectionMode();
            rcloneSaveSettings();
        }

        function rcloneApplyDirectionMode() {
            const projectInfo = (projects || []).find(item => item.name === activeProject);
            const enabled = rcloneIsPullOnlyEnabled();
            const termuxRuntime = !!projectInfo && projectInfo.runtimePlatform !== 'windows';
            const blockUpload = enabled && termuxRuntime;
            const uploadButton = document.getElementById('rclone-s2d-btn');
            if (!uploadButton) return;
            uploadButton.disabled = blockUpload;
            uploadButton.style.opacity = blockUpload ? '0.4' : '';
            uploadButton.style.cursor = blockUpload ? 'not-allowed' : '';
            uploadButton.title = blockUpload
                ? 'Disabled by Termux pull-only mode; use destination → source sync.'
                : 'Sync source → destination';
        }

        const rcloneButtonColorPresets = {
            blue:   { fg: '#60a5fa', bg: '#1e3a5f' },
            purple: { fg: '#c084fc', bg: '#3b1d5a' },
            green:  { fg: '#4ade80', bg: '#16452d' },
            amber:  { fg: '#fbbf24', bg: '#594117' },
            rose:   { fg: '#fb7185', bg: '#5b2432' }
        };

        function getRcloneButtonColorPreset(fg, bg) {
            return Object.entries(rcloneButtonColorPresets).find(([, colors]) => colors.fg === fg && colors.bg === bg)?.[0] || 'custom';
        }

        function saveRcloneButtonColors(fromPicker = false) {
            const fgEl = document.getElementById('settings-rclone-color-fg');
            const bgEl = document.getElementById('settings-rclone-color-bg');
            if (!fgEl || !bgEl) return;
            localStorage.setItem('rclone-button-fg', fgEl.value);
            localStorage.setItem('rclone-button-bg', bgEl.value);
            if (fromPicker) document.getElementById('settings-rclone-color-preset').value = 'custom';
            rcloneUpdateButtonState();
        }

        function setRcloneButtonColorPreset(preset) {
            const colors = rcloneButtonColorPresets[preset];
            if (!colors) return;
            document.getElementById('settings-rclone-color-fg').value = colors.fg;
            document.getElementById('settings-rclone-color-bg').value = colors.bg;
            saveRcloneButtonColors();
        }

        const rcloneButtonEl = document.getElementById('rclone-btn');
        if (rcloneButtonEl) {
            rcloneButtonEl.addEventListener('mouseenter', () => {
                const configured = !!document.getElementById('rclone-dst').value.trim();
                const bg = localStorage.getItem('rclone-button-bg') || '#1e3a5f';
                rcloneButtonEl.style.backgroundColor = configured ? bg : 'rgba(148,163,184,0.1)';
            });
            rcloneButtonEl.addEventListener('mouseleave', rcloneUpdateButtonState);
        }
        document.getElementById('rclone-dst').addEventListener('input', rcloneUpdateButtonState);
        rcloneUpdateButtonState();

        // ── Load settings from backend ────────────────────────────────────────
        async function rcloneLoadSettings() {
            const project = activeProject;
            const statusEl = document.getElementById('rclone-settings-status');
            const projectLabel = document.getElementById('rclone-project-label');
            const srcEl = document.getElementById('rclone-src');
            const androidSrcEl = document.getElementById('rclone-android-src');
            const dstEl = document.getElementById('rclone-dst');
            const clearSettings = () => {
                srcEl.value = '';
                androidSrcEl.value = '';
                dstEl.value = '';
                document.getElementById('rclone-ignorelist').value = '';
                document.getElementById('rcflag-fast-list').checked = false;
                document.getElementById('rcflag-progress').checked = false;
                document.getElementById('rcflag-size-only').checked = false;
                document.getElementById('rcflag-track-renames').checked = false;
                document.getElementById('rcflag-dry-run').checked = false;
                document.getElementById('rcflag-drive-acknowledge-abuse').checked = false;
                document.getElementById('rcflag-transfers').value = '10';
                rcloneSetPullOnlyEnabled(false);
                rcloneApplyDirectionMode();
                rcloneUpdateButtonState();
            };

            if (!project) {
                clearSettings();
                projectLabel.textContent = 'No active workspace';
                statusEl.textContent = 'Select a workspace to load its Rclone settings.';
                statusEl.style.display = 'block';
                return;
            }

            // Fill source from current workspace path
            const proj = projects ? projects.find(p => p.name === project) : null;
            if (proj && proj.path) srcEl.value = proj.path;
            else srcEl.value = '';

            projectLabel.textContent = project;
            statusEl.style.display = 'none';

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(project)}/rclone/settings`);
                if (!res.ok) throw new Error(`Could not load settings for ${project}.`);
                const s = await res.json();
                if (activeProject !== project) return;

                androidSrcEl.value = s.androidSource || proj?.androidPath || (proj?.runtimePlatform !== 'windows' ? proj?.path : '') || '';
                rcloneSetPullOnlyEnabled(!!s.androidPullOnly);
                rcloneApplyDirectionMode();
                dstEl.value = s.dest || '';
                rcloneUpdateButtonState();
                document.getElementById('rclone-ignorelist').value = s.ignorelist || '';

                const flags = s.flags || {};
                document.getElementById('rcflag-fast-list').checked    = !!flags['--fast-list'];
                document.getElementById('rcflag-progress').checked      = !!flags['-P'];
                document.getElementById('rcflag-size-only').checked     = !!flags['--size-only'];
                document.getElementById('rcflag-track-renames').checked = !!flags['--track-renames'];
                document.getElementById('rcflag-dry-run').checked       = !!flags['--dry-run'];
                document.getElementById('rcflag-drive-acknowledge-abuse').checked = !!flags['--drive-acknowledge-abuse'];
                document.getElementById('rcflag-transfers').value       = s.transfers || '10';
            } catch (error) {
                if (activeProject !== project) return;
                clearSettings();
                statusEl.textContent = error.message || `Could not load settings for ${project}.`;
                statusEl.style.display = 'block';
            }
        }

        async function rcloneRefreshDestinationState(project = activeProject) {
            const dstEl = document.getElementById('rclone-dst');
            if (!dstEl) return;
            if (!project) {
                dstEl.value = '';
                rcloneUpdateButtonState();
                return;
            }

            // Clear the previous workspace's cached destination while the new
            // workspace settings load, then apply the result only if it is
            // still the active workspace.
            dstEl.value = '';
            rcloneUpdateButtonState();
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(project)}/rclone/settings`);
                if (!res.ok || activeProject !== project) return;
                const settings = await res.json();
                if (activeProject !== project) return;
                dstEl.value = settings.dest || '';
                rcloneUpdateButtonState();
            } catch (_) {
                if (activeProject === project) rcloneUpdateButtonState();
            }
        }

        // ── Save settings to backend (debounced) ──────────────────────────────
        let _rcloneSaveTimer = null;
        function rcloneAdjustTransfers(delta) {
            const input = document.getElementById('rcflag-transfers');
            const current = parseInt(input.value, 10);
            input.value = Math.min(64, Math.max(1, (Number.isFinite(current) ? current : 10) + delta));
            rcloneSaveSettings();
        }

        function rcloneSaveSettings() {
            clearTimeout(_rcloneSaveTimer);
            _rcloneSaveTimer = setTimeout(async () => {
                const project = activeProject;
                if (!project) return;
                const payload = {
                    dest:       document.getElementById('rclone-dst').value.trim(),
                    androidSource: document.getElementById('rclone-android-src').value.trim(),
                    androidPullOnly: rcloneIsPullOnlyEnabled(),
                    ignorelist: document.getElementById('rclone-ignorelist').value.trim(),
                    transfers:  document.getElementById('rcflag-transfers').value.trim(),
                    flags: {
                        '--fast-list':     document.getElementById('rcflag-fast-list').checked,
                        '-P':              document.getElementById('rcflag-progress').checked,
                        '--size-only':     document.getElementById('rcflag-size-only').checked,
                        '--track-renames': document.getElementById('rcflag-track-renames').checked,
                        '--dry-run':       document.getElementById('rcflag-dry-run').checked,
                        '--drive-acknowledge-abuse': document.getElementById('rcflag-drive-acknowledge-abuse').checked,
                    }
                };
                try {
                    const response = await fetch(`/api/project/${encodeURIComponent(project)}/rclone/settings`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload)
                    });
                    if (response.ok) {
                        const projectInfo = projects.find(item => item.name === project);
                        if (projectInfo) projectInfo.androidPullOnly = payload.androidPullOnly;
                        const hasDestination = !!payload.dest;
                        if (projectInfo && projectInfo.hasRcloneDestination !== hasDestination) {
                            projectInfo.hasRcloneDestination = hasDestination;
                            handleSearch();
                            const dropdownSearch = document.getElementById('workspace-dropdown-search');
                            if (dropdownSearch && document.getElementById('workspace-selector-dropdown-content')?.style.display === 'flex') {
                                updateWorkspaceSelectorDropdown(dropdownSearch.value.toLowerCase().trim());
                            }
                        }
                    }
                } catch (_) {}
            }, 600);
        }

        // Auto-save when dst or ignorelist changes
        document.getElementById('rclone-dst').addEventListener('change', rcloneSaveSettings);
        document.getElementById('rclone-android-src').addEventListener('input', rcloneSaveSettings);
        document.getElementById('rclone-ignorelist').addEventListener('change', rcloneSaveSettings);

        // ── Ignorelist view toggle ────────────────────────────────────────────
        async function rcloneToggleIgnorelist() {
            const panel = document.getElementById('rclone-ignorelist-panel');
            const isOpen = panel.style.display === 'flex';
            if (isOpen) {
                panel.style.display = 'none';
                return;
            }
            panel.style.display = 'flex';
            const path = document.getElementById('rclone-ignorelist').value.trim();
            const contentEl = document.getElementById('rclone-ignorelist-content');
            if (!path) {
                contentEl.textContent = '(no ignorelist path set)';
                return;
            }
            contentEl.textContent = 'Loading…';
            try {
                const res = await fetch(`/api/rclone/read-filter-file?path=${encodeURIComponent(path)}`);
                if (!res.ok) throw new Error((await res.json()).error || res.statusText);
                const data = await res.json();
                contentEl.textContent = data.content || '(empty file)';
            } catch (err) {
                contentEl.textContent = `Could not read file:\n${err.message}`;
            }
        }

        // ── AI suggest ignorelist patterns ────────────────────────────────────
        async function rcloneSuggestIgnore() {
            const project = activeProject;
            if (!project) { alert('No active workspace selected.'); return; }

            const apiKey = localStorage.getItem('gemini-api-key') || '';

            const btn    = document.getElementById('rclone-ai-suggest-btn');
            const iconEl = document.getElementById('rclone-ai-suggest-icon');
            const modelSelect = document.getElementById('rclone-ai-model-select');
            const readResponse = async response => {
                const raw = await response.text();
                let data;
                try { data = raw ? JSON.parse(raw) : {}; }
                catch (_) { throw new Error(`Server returned ${response.status} ${response.statusText} instead of JSON. Restart the app if the new rclone API routes are not loaded.`); }
                if (!response.ok) throw new Error(data.error || `${response.status} ${response.statusText}`);
                return data;
            };
            btn.disabled = true;
            iconEl.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="animation:spin 0.8s linear infinite;"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';

            try {
                // Step 1: scan workspace
                const scanRes = await fetch(`/api/project/${encodeURIComponent(project)}/rclone/scan`);
                const scan = await readResponse(scanRes);

                // Step 2: ask Gemini
                const model = modelSelect?.value || localStorage.getItem('rclone-ai-model') || 'gemini-2.5-flash';
                const suggestRes = await fetch(`/api/project/${encodeURIComponent(project)}/rclone/suggest-ignore`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        api_key:    apiKey,
                        model:      model,
                        top_dirs:   scan.top_dirs,
                        top_files:  scan.top_files,
                        directories: scan.directories,
                        directory_count: scan.directory_count,
                        directory_inventory_truncated: scan.directory_inventory_truncated,
                        skipped_dirs: scan.skipped_dirs,
                        files_scanned: scan.files_scanned,
                        extensions: scan.extensions,
                        gitignore:  scan.gitignore,
                    })
                });
                const result = await readResponse(suggestRes);

                // Step 3: determine output path — workspace root/ignorelist.txt
                const proj = projects ? projects.find(p => p.name === project) : null;
                const workspacePath = proj ? proj.path.replace(/\\/g, '/') : '';
                const suggestedPath = workspacePath ? workspacePath.replace(/\/$/, '') + '/ignorelist.txt' : '';

                // Fill ignorelist path if empty
                const ignorelistEl = document.getElementById('rclone-ignorelist');
                if (!ignorelistEl.value.trim() && suggestedPath) {
                    ignorelistEl.value = suggestedPath;
                    rcloneSaveSettings();
                }

                // Show patterns in the view panel
                const panel = document.getElementById('rclone-ignorelist-panel');
                const contentEl = document.getElementById('rclone-ignorelist-content');
                panel.style.display = 'flex';
                contentEl.textContent = result.patterns;

                // Add a Save button if not already there
                if (!document.getElementById('rclone-save-patterns-btn')) {
                    const saveBtn = document.createElement('button');
                    saveBtn.id = 'rclone-save-patterns-btn';
                    saveBtn.textContent = '💾 Save to ignorelist.txt';
                    saveBtn.style.cssText = 'margin-top:6px; padding:5px 12px; background:rgba(251,146,60,0.12); border:1px solid rgba(251,146,60,0.4); border-radius:6px; color:#fb923c; font-size:0.75rem; cursor:pointer; font-weight:600; transition:all 0.15s; align-self:flex-start;';
                    saveBtn.onmouseenter = () => saveBtn.style.background = 'rgba(251,146,60,0.22)';
                    saveBtn.onmouseleave = () => saveBtn.style.background = 'rgba(251,146,60,0.12)';
                    saveBtn.onclick = () => rcloneSavePatterns(result.patterns);
                    panel.appendChild(saveBtn);
                } else {
                    // Update onclick with fresh patterns
                    document.getElementById('rclone-save-patterns-btn').onclick = () => rcloneSavePatterns(result.patterns);
                }

            } catch (err) {
                alert('AI suggest failed: ' + err.message);
            } finally {
                btn.disabled = false;
                iconEl.textContent = '✨';
            }
        }

        function _closeAllCustomSuggestDropdowns(exceptMenu = null) {
            document.querySelectorAll('.ai-suggest-dd-menu').forEach(menu => {
                if (menu !== exceptMenu) menu.style.display = 'none';
            });
            document.querySelectorAll('.ai-suggest-dd-trigger.open').forEach(trig => {
                if (!exceptMenu || trig.dataset.menuId !== exceptMenu.id) trig.classList.remove('open');
            });
        }

        function _syncCustomSuggestDropdown(sel) {
            if (!sel) return;
            let wrap = sel.parentElement;
            if (!wrap || !wrap.classList.contains('ai-suggest-dd-wrap')) {
                wrap = document.createElement('div');
                wrap.className = 'ai-suggest-dd-wrap';
                if (sel.style.maxWidth) wrap.style.maxWidth = sel.style.maxWidth;
                if (sel.style.flexShrink) wrap.style.flexShrink = sel.style.flexShrink;
                sel.parentNode.insertBefore(wrap, sel);
                wrap.appendChild(sel);
                sel.style.display = 'none';

                const trigger = document.createElement('button');
                trigger.type = 'button';
                trigger.className = 'ai-suggest-dd-trigger';
                trigger.title = sel.title || '';
                if (sel.style.height) trigger.style.height = sel.style.height;
                if (sel.style.fontSize) trigger.style.fontSize = sel.style.fontSize;
                if (sel.style.maxWidth) trigger.style.maxWidth = sel.style.maxWidth;

                const labelSpan = document.createElement('span');
                labelSpan.className = 'ai-suggest-dd-label';
                const caret = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                caret.setAttribute('width', '11');
                caret.setAttribute('height', '11');
                caret.setAttribute('viewBox', '0 0 24 24');
                caret.setAttribute('fill', 'none');
                caret.setAttribute('stroke', '#c084fc');
                caret.setAttribute('stroke-width', '2.4');
                caret.setAttribute('stroke-linecap', 'round');
                caret.setAttribute('stroke-linejoin', 'round');
                caret.style.flexShrink = '0';
                const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
                poly.setAttribute('points', '6 9 12 15 18 9');
                caret.appendChild(poly);
                trigger.appendChild(labelSpan);
                trigger.appendChild(caret);
                wrap.appendChild(trigger);

                const menu = document.createElement('div');
                menu.className = 'ai-suggest-dd-menu';
                menu.id = `${sel.id || 'ai-suggest'}-dd-menu`;
                trigger.dataset.menuId = menu.id;
                document.body.appendChild(menu);

                trigger.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const isOpen = menu.style.display === 'block';
                    _closeAllCustomSuggestDropdowns();
                    if (isOpen) return;
                    const searchEl = menu.querySelector('.ai-suggest-dd-search');
                    if (searchEl) {
                        searchEl.value = '';
                        searchEl.dispatchEvent(new Event('input'));
                    }
                    const rect = trigger.getBoundingClientRect();
                    menu.style.display = 'block';
                    trigger.classList.add('open');
                    const menuW = Math.max(rect.width, searchEl ? 260 : 220);
                    menu.style.width = `${menuW}px`;
                    const left = Math.min(rect.left, window.innerWidth - menuW - 8);
                    menu.style.left = `${Math.max(8, left)}px`;
                    const menuH = Math.min(menu.scrollHeight || 360, Math.min(460, window.innerHeight - 24));
                    const spaceBelow = window.innerHeight - rect.bottom - 8;
                    if (spaceBelow >= menuH || spaceBelow >= rect.top) {
                        menu.style.top = `${Math.min(rect.bottom + 4, window.innerHeight - menuH - 8)}px`;
                    } else {
                        menu.style.top = `${Math.max(8, rect.top - menuH - 4)}px`;
                    }
                    if (searchEl) setTimeout(() => searchEl.focus(), 0);
                });

                if (!window._aiSuggestDdGlobalBound) {
                    window._aiSuggestDdGlobalBound = true;
                    document.addEventListener('click', () => _closeAllCustomSuggestDropdowns());
                    window.addEventListener('resize', () => _closeAllCustomSuggestDropdowns());
                }
            }

            const trigger = wrap.querySelector('.ai-suggest-dd-trigger');
            const labelSpan = wrap.querySelector('.ai-suggest-dd-label');
            const menu = document.getElementById(`${sel.id || 'ai-suggest'}-dd-menu`);
            if (!trigger || !labelSpan || !menu) return;

            const selectedOpt = sel.options[sel.selectedIndex];
            labelSpan.textContent = selectedOpt ? selectedOpt.textContent : 'Select model…';
            menu.innerHTML = '';

            const optGroups = Array.from(sel.children).filter(c => c.tagName === 'OPTGROUP');
            const totalOpts = Array.from(sel.options).filter(o => o.value).length;
            const showSearch = optGroups.length > 1 || totalOpts > 10;

            const listEl = document.createElement('div');
            listEl.className = 'ai-suggest-dd-list';

            let emptyEl = null;
            if (showSearch) {
                const sWrap = document.createElement('div');
                sWrap.className = 'ai-suggest-dd-search-wrap';
                sWrap.addEventListener('click', (e) => e.stopPropagation());
                const sInput = document.createElement('input');
                sInput.type = 'text';
                sInput.className = 'ai-suggest-dd-search';
                sInput.placeholder = 'Search models or providers…';
                sInput.autocomplete = 'off';
                sInput.addEventListener('click', (e) => e.stopPropagation());
                sInput.addEventListener('keydown', (e) => {
                    if (e.key === 'Escape') {
                        e.stopPropagation();
                        _closeAllCustomSuggestDropdowns();
                    }
                });
                sInput.addEventListener('input', () => {
                    const q = sInput.value.trim().toLowerCase();
                    let anyVisible = false;
                    listEl.querySelectorAll('.ai-suggest-dd-opt').forEach(row => {
                        const match = !q || (row.dataset.searchText || '').includes(q);
                        row.style.display = match ? '' : 'none';
                        if (match) anyVisible = true;
                    });
                    listEl.querySelectorAll('.ai-suggest-dd-group').forEach(grp => {
                        let next = grp.nextElementSibling;
                        let hasVis = false;
                        while (next && !next.classList.contains('ai-suggest-dd-group')) {
                            if (next.classList.contains('ai-suggest-dd-opt') && next.style.display !== 'none') {
                                hasVis = true;
                                break;
                            }
                            next = next.nextElementSibling;
                        }
                        grp.style.display = hasVis ? '' : 'none';
                    });
                    if (emptyEl) emptyEl.style.display = anyVisible ? 'none' : 'block';
                });
                sWrap.appendChild(sInput);
                menu.appendChild(sWrap);
                emptyEl = document.createElement('div');
                emptyEl.className = 'ai-suggest-dd-empty';
                emptyEl.textContent = 'No matching models';
                emptyEl.style.display = 'none';
            }

            const addOptionRow = (opt, groupLabel = '') => {
                const row = document.createElement('div');
                row.className = 'ai-suggest-dd-opt' + (opt.value === sel.value ? ' selected' : '');
                row.textContent = opt.textContent;
                row.title = opt.value ? `${opt.textContent} (${opt.value})` : opt.textContent;
                row.dataset.searchText = `${opt.textContent} ${opt.value} ${groupLabel}`.toLowerCase();
                row.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (!opt.value) return;
                    sel.value = opt.value;
                    if (typeof sel.onchange === 'function') sel.onchange();
                    else sel.dispatchEvent(new Event('change'));
                    _closeAllCustomSuggestDropdowns();
                });
                listEl.appendChild(row);
            };

            Array.from(sel.children).forEach(child => {
                if (child.tagName === 'OPTGROUP') {
                    const grpLabel = child.label || '';
                    const grp = document.createElement('div');
                    let grpCls = '';
                    if (/starred|favorite/i.test(grpLabel)) grpCls = ' fav';
                    else if (/codex/i.test(grpLabel)) grpCls = ' codex';
                    else if (/^pi\b/i.test(grpLabel)) grpCls = ' pi';
                    else if (/kiro/i.test(grpLabel)) grpCls = ' kiro';
                    else if (/ollama/i.test(grpLabel)) grpCls = ' ollama';
                    else if (/live/i.test(grpLabel)) grpCls = ' live';
                    grp.className = 'ai-suggest-dd-group' + grpCls;
                    grp.textContent = grpLabel;
                    listEl.appendChild(grp);
                    Array.from(child.children).forEach(opt => addOptionRow(opt, grpLabel));
                } else if (child.tagName === 'OPTION') {
                    addOptionRow(child);
                }
            });
            if (emptyEl) listEl.appendChild(emptyEl);
            menu.appendChild(listEl);
        }

        function _populateAISuggestModelSelect(sel, storageKey, shouldRefreshFn, opts = {}) {
            if (!sel) return;
            const includeAllProviders = Boolean(opts && opts.includeAllProviders);
            const fallback = [
                { val: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', provider: 'gemini' },
                { val: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', provider: 'gemini' },
                { val: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', provider: 'gemini' }
            ];
            function _fillSelect(models, groupedOverride = null) {
                const prev = sel.value;
                const hidden = (typeof getHiddenModels === 'function') ? (getHiddenModels().gemini || []) : [];
                const isGeminiHidden = (m) => {
                    const p = String(m?.provider || '').toLowerCase();
                    const v = String(m?.val || '');
                    return (!p || p === 'gemini') && !v.includes(':') && hidden.includes(v);
                };
                const visible = (models || []).filter(m => m && m.val && !isGeminiHidden(m));
                const list = visible.length ? visible : fallback;
                const saved = localStorage.getItem(storageKey);
                const preferred = saved || localStorage.getItem('ai-model-gemini') || 'gemini-2.5-flash';

                sel.innerHTML = '';
                const appendOptions = (parent, items) => {
                    items.forEach(model => {
                        const opt = document.createElement('option');
                        opt.value = model.val;
                        opt.textContent = model.label || model.val;
                        parent.appendChild(opt);
                    });
                };

                if (groupedOverride && Array.isArray(groupedOverride) && groupedOverride.length) {
                    groupedOverride.forEach(g => {
                        if (!g || !Array.isArray(g.items) || !g.items.length) return;
                        const og = document.createElement('optgroup');
                        og.label = g.label;
                        appendOptions(og, g.items);
                        sel.appendChild(og);
                    });
                } else {
                    const codexModels = list.filter(m => String(m.provider || '').toLowerCase() === 'codex' || String(m.val).toLowerCase().startsWith('codex:'));
                    const geminiModels = list.filter(m => !(String(m.provider || '').toLowerCase() === 'codex' || String(m.val).toLowerCase().startsWith('codex:')));
                    if (codexModels.length && geminiModels.length) {
                        const gGroup = document.createElement('optgroup');
                        gGroup.label = 'Gemini (Failover)';
                        appendOptions(gGroup, geminiModels);
                        sel.appendChild(gGroup);

                        const cGroup = document.createElement('optgroup');
                        cGroup.label = 'Codex CLI';
                        appendOptions(cGroup, codexModels);
                        sel.appendChild(cGroup);
                    } else {
                        appendOptions(sel, list);
                    }
                }

                if (list.some(m => m.val === preferred)) sel.value = preferred;
                else if (prev && list.some(m => m.val === prev)) sel.value = prev;
                else if (list.length > 0) sel.value = list[0].val;

                sel.onchange = () => {
                    localStorage.setItem(storageKey, sel.value);
                    _syncCustomSuggestDropdown(sel);
                };
                _syncCustomSuggestDropdown(sel);
            }

            // Show a brief loading placeholder instead of stale localStorage models from another origin/direct API
            sel.innerHTML = '<option value="">Loading models…</option>';
            _syncCustomSuggestDropdown(sel);

            const _loadProxyModels = () => fetch('/api/ai/models', { cache: 'no-store' })
                .then(r => r.ok ? r.json() : null)
                .then(data => {
                    const fetched = Array.isArray(data?.models) ? data.models : [];
                    if (fetched.length > 0) {
                        if (typeof DYNAMIC_AI_MODELS !== 'undefined') {
                            DYNAMIC_AI_MODELS['gemini'] = fetched;
                            try { localStorage.setItem('ai-dynamic-models', JSON.stringify(DYNAMIC_AI_MODELS)); } catch(e) {}
                        }
                        _fillSelect(fetched);
                    } else {
                        const cached = (typeof DYNAMIC_AI_MODELS !== 'undefined' && DYNAMIC_AI_MODELS.gemini?.length)
                            ? DYNAMIC_AI_MODELS.gemini : fallback;
                        _fillSelect(cached);
                    }
                })
                .catch(() => {
                    const cached = (typeof DYNAMIC_AI_MODELS !== 'undefined' && DYNAMIC_AI_MODELS.gemini?.length)
                        ? DYNAMIC_AI_MODELS.gemini : fallback;
                    _fillSelect(cached);
                });

            if (includeAllProviders) {
                fetch('/api/chat/models', { cache: 'no-store' })
                    .then(r => r.ok ? r.json() : null)
                    .then(data => {
                        if (!data || !Array.isArray(data.models) || !data.models.length) {
                            return _loadProxyModels();
                        }
                        const hidden = (typeof getHiddenModels === 'function') ? (getHiddenModels().gemini || []) : [];
                        const enabled = data.enabled_providers || {};
                        const gem = (Array.isArray(data.gemini) ? data.gemini : []).filter(m => m && m.val && !hidden.includes(m.val));
                        const codex = Array.isArray(data.codex) ? data.codex : [];
                        const pi = Array.isArray(data.pi) ? data.pi : [];
                        const kiro = Array.isArray(data.kiro) ? data.kiro : [];
                        const ollama = Array.isArray(data.ollama) ? data.ollama : [];
                        const live = Array.isArray(data.live) ? data.live : [];
                        const all = [...gem, ...codex, ...pi, ...kiro, ...ollama, ...live];
                        const byId = new Map(all.map(m => [m.val, m]));

                        let favIds = [];
                        try {
                            const raw = JSON.parse(localStorage.getItem('tui-chat-fav-models') || '[]');
                            if (Array.isArray(raw)) favIds = raw.filter(id => typeof id === 'string' && byId.has(id));
                        } catch (_) {}
                        const favItems = favIds.map(id => byId.get(id)).filter(Boolean);

                        const groups = [];
                        if (favItems.length) groups.push({ label: '★ Starred', items: favItems });
                        if (enabled.gemini !== false && gem.length) groups.push({ label: 'Gemini (Failover)', items: gem });
                        if (enabled.codex !== false && codex.length) groups.push({ label: 'Codex CLI', items: codex });
                        if (enabled.pi !== false && pi.length) groups.push({ label: 'Pi AI Agent', items: pi });
                        if (enabled.kiro !== false && kiro.length) groups.push({ label: 'Kiro CLI', items: kiro });
                        if (enabled.ollama !== false && ollama.length) groups.push({ label: 'Ollama (Local)', items: ollama });
                        if (enabled.live !== false && live.length) groups.push({ label: 'Gemini Live', items: live });

                        if (!all.length) return _loadProxyModels();
                        _fillSelect(all, groups);
                    })
                    .catch(() => _loadProxyModels());
                return;
            }

            _loadProxyModels();
        }

        function populateRcloneAIModelDropdown() {
            const sel = document.getElementById('rclone-ai-model-select');
            _populateAISuggestModelSelect(sel, 'rclone-ai-model');
        }

        function populateCodeMergerAIModelDropdown() {
            const sel = document.getElementById('cm-ai-model-select');
            _populateAISuggestModelSelect(sel, 'cm-ai-model', () => {
                const pop = document.getElementById('code-merger-popover');
                return pop && pop.classList.contains('show');
            });
        }
        async function rcloneSavePatterns(patterns) {
            const project = activeProject;
            if (!project) return;
            const ignorelistEl = document.getElementById('rclone-ignorelist');
            const proj = projects ? projects.find(p => p.name === project) : null;
            if (!proj) return;
            const base = proj.path.replace(/\\/g, '/').replace(/\/$/, '');
            let targetPath = ignorelistEl.value.trim().replace(/\\/g, '/');
            const isAbsolute = /^[a-z]:\//i.test(targetPath) || targetPath.startsWith('/');
            let rel;
            if (!targetPath) {
                targetPath = `${base}/ignorelist.txt`;
                rel = 'ignorelist.txt';
            } else if (isAbsolute && targetPath.toLowerCase().startsWith((base + '/').toLowerCase())) {
                rel = targetPath.slice(base.length + 1);
            } else if (!isAbsolute) {
                rel = targetPath;
                targetPath = `${base}/${rel}`;
            } else {
                // The configured default may point outside the workspace. The project file API
                // correctly blocks writes there, so save a workspace-local copy and use it.
                targetPath = `${base}/ignorelist.txt`;
                rel = 'ignorelist.txt';
            }

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(project)}/file-overwrite`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path: rel, content: patterns })
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Save failed');
                ignorelistEl.value = targetPath;
                rcloneSaveSettings();
                const btn = document.getElementById('rclone-save-patterns-btn');
                if (btn) { btn.textContent = '✅ Saved!'; setTimeout(() => { btn.textContent = '💾 Save to ignorelist.txt'; }, 2000); }
            } catch (err) {
                alert('Save failed: ' + err.message);
            }
        }

        // ── Run rclone command — sends to active terminal ─────────────────────
        async function rcloneRun(operation) {
            const project = activeProject;
            if (!project) { alert('No active workspace selected.'); return; }
            const projectInfo = projects ? projects.find(item => item.name === project) : null;
            if (operation === 'src_to_dst' && projectInfo
                && projectInfo?.runtimePlatform !== 'windows'
                && rcloneIsPullOnlyEnabled()) {
                alert('Termux pull-only mode is enabled. Use destination → source sync.');
                return;
            }

            const workspaceSrc = document.getElementById('rclone-src').value.trim();
            const androidSrc = document.getElementById('rclone-android-src').value.trim();
            const src = projectInfo?.runtimePlatform !== 'windows' ? (androidSrc || workspaceSrc) : workspaceSrc;
            const dst = document.getElementById('rclone-dst').value.trim();
            if (!src) { alert('Source path is empty. Open a workspace first.'); return; }
            if (!dst) { alert('Destination is empty. Enter a destination path or remote.'); document.getElementById('rclone-dst').focus(); return; }

            const isDryRun   = document.getElementById('rcflag-dry-run').checked;
            const fastList   = document.getElementById('rcflag-fast-list').checked;
            const progress   = document.getElementById('rcflag-progress').checked;
            const sizeOnly   = document.getElementById('rcflag-size-only').checked;
            const trackRen   = document.getElementById('rcflag-track-renames').checked;
            const driveAcknowledgeAbuse = document.getElementById('rcflag-drive-acknowledge-abuse').checked;
            const transfers  = document.getElementById('rcflag-transfers').value.trim();
            const ignorelist = document.getElementById('rclone-ignorelist').value.trim();

            // Fetch ignorelist and convert bare glob lines → --exclude flags
            // (rclone --filter-from requires "+ / -" prefixed lines; --exclude accepts bare globs)
            let excludeFlags = '';
            if (ignorelist) {
                try {
                    const res = await fetch(`/api/rclone/read-filter-file?path=${encodeURIComponent(ignorelist)}`);
                    if (res.ok) {
                        const data = await res.json();
                        const lines = (data.content || '').split('\n')
                            .map(l => l.trim())
                            .filter(l => l && !l.startsWith('#'));
                        excludeFlags = lines.map(l => ` --exclude "${l}"`).join('');
                    }
                } catch (_) {}
            }

            let cmd;
            if (operation === 'check') {
                cmd = `rclone check "${src}" "${dst}"`;
                if (fastList) cmd += ' --fast-list';
                if (sizeOnly) cmd += ' --size-only';
                if (isDryRun) cmd += ' --dry-run';
                cmd += ' -v';
            } else {
                const [from, to] = operation === 'src_to_dst' ? [src, dst] : [dst, src];
                cmd = `rclone sync "${from}" "${to}"`;
                const androidSharedPath = path => /^(\/storage\/emulated\/|\/storage\/self\/primary\/|\/sdcard(?:\/|$)|\/mnt\/media_rw\/|\/data\/data\/com\.termux\/files\/home\/storage\/shared(?:\/|$))/.test(path);
                if (projectInfo?.runtimePlatform !== 'windows' && (androidSharedPath(from) || androidSharedPath(to))) cmd += ' --local-encoding "Slash,LtGt,DoubleQuote,Colon,Question,Asterisk,Pipe,BackSlash,Ctl,RightSpace,RightPeriod,InvalidUtf8,Dot"';
                if (fastList) cmd += ' --fast-list';
                if (progress) cmd += ' -P';
                if (sizeOnly) cmd += ' --size-only';
                if (trackRen) cmd += ' --track-renames';
                if (driveAcknowledgeAbuse) cmd += ' --drive-acknowledge-abuse';
                if (isDryRun) cmd += ' --dry-run';
                const t = parseInt(transfers);
                if (t > 0)    cmd += ` --transfers ${t}`;
            }
            cmd += excludeFlags;

            // Save settings then open in a new terminal tab
            rcloneSaveSettings();
            closeRclonePopover();
            splitTerminal('tabs', cmd);
        }

