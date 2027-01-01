        async function checkRcloneProject(name, button) {
            const original = button?.textContent || 'Check';
            if (button) { button.disabled = true; button.textContent = 'Checking…'; }
            rcloneModalSyncStatusByName.delete(name);
            rcloneProjectStatusByName.set(name, {summary:'Checking…'}); renderRcloneProjectsModal();
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(name)}/rclone/check`, {method:'POST'});
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Rclone check failed.');
                rcloneProjectStatusByName.set(name, {...data, checkedAt: Date.now()});
            } catch (error) { rcloneProjectStatusByName.set(name, {error:error.message || 'Rclone check failed.', checkedAt: Date.now()}); }
            saveProjectCheckResults('rclone-project-check-results-v1', rcloneProjectStatusByName);
            renderRcloneProjectsModal(); updateProjectChangeBadges();
        }
        let rcloneProjectCheckRunning = false;
        async function checkAllRcloneProjects(options = {}) {
            const linked = (projects || []).filter(project => project.hasRcloneDestination && project.pathExists);
            const button = document.getElementById('rclone-projects-check-all');
            const message = document.getElementById('rclone-projects-message');
            if (!linked.length || rcloneProjectCheckRunning) return;
            rcloneProjectCheckRunning = true;
            refreshProjectAutoCheckCountdowns();
            button.disabled = true; button.textContent = 'Checking…';
            message.style.display='block'; message.style.color='var(--text-secondary)'; message.textContent=`Checking ${linked.length} Rclone project${linked.length === 1 ? '' : 's'}…`;
            const failed = [];
            linked.forEach(project => {
                rcloneModalSyncStatusByName.delete(project.name);
                rcloneProjectStatusByName.set(project.name, {summary:'Queued…'});
            }); renderRcloneProjectsModal();
            let nextIndex = 0, completed = 0;
            const worker = async () => {
                while (nextIndex < linked.length) {
                    const index = nextIndex++, project = linked[index];
                    rcloneProjectStatusByName.set(project.name, {summary:'Checking…'});
                    message.textContent = `Checking ${project.name} (${completed + 1}/${linked.length})…`;
                    renderRcloneProjectsModal(); message.style.display='block'; message.style.color='var(--text-secondary)';
                    try {
                        const response = await fetch(`/api/project/${encodeURIComponent(project.name)}/rclone/check`, {method:'POST'});
                        const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Rclone check failed.');
                        rcloneProjectStatusByName.set(project.name, {...data, checkedAt: Date.now()});
                    } catch (error) {
                        failed.push(project.name); rcloneProjectStatusByName.set(project.name,{error:error?.message || 'Rclone check failed.', checkedAt: Date.now()});
                    }
                    saveProjectCheckResults('rclone-project-check-results-v1', rcloneProjectStatusByName);
                    completed++; renderRcloneProjectsModal(); message.style.display='block'; message.style.color='var(--text-secondary)'; updateProjectChangeBadges();
                    message.textContent = `Checked ${completed} of ${linked.length} Rclone projects…`;
                }
            };
            try { await Promise.all(Array.from({length:getProjectCheckConcurrency('rclone', linked.length)}, worker)); }
            finally { rcloneProjectCheckRunning = false; refreshProjectAutoCheckCountdowns(); }
            button.disabled=false; button.textContent='Check difference'; updateProjectChangeBadges();
            const rcloneFinalWithChanges = [...rcloneProjectStatusByName.values()].filter(s => !s.error && (Number(s.differences) > 0 || Number(s.errors) > 0 || Number(s.missing) > 0)).length;
            const rcloneChangeSuffix = rcloneFinalWithChanges
                ? ` · <span style="color:#fbbf24;font-weight:600;">${rcloneFinalWithChanges} project${rcloneFinalWithChanges === 1 ? '' : 's'} with changes</span>`
                : ` · <span style="color:#34d399;">all in sync</span>`;
            message.style.color=failed.length ? '#fbbf24' : '#34d399';
            message.innerHTML=failed.length ? `Checked ${linked.length-failed.length} of ${linked.length}; failed: ${failed.join(', ')}.${rcloneChangeSuffix}` : `Checked all ${linked.length} Rclone project${linked.length===1?'':'s'}${rcloneChangeSuffix}.`;
        }

        const githubProjectStatusByName = loadSavedProjectCheckResults('github-project-check-results-v1');
        let githubBatchCommitItems = [];
        let githubBatchCommitRunning = false;
        let githubDiscardPasswordResolver = null;
        let githubProjectCommitContext = null;
        let githubProjectCommitCloseTimer = null;
        let githubProjectCheckRunning = false;
        let projectAutoCheckCountdownTimer = null;
        let projectAutoCheckStatusPollTimer = null;
        let projectAutoCheckResultsPollTimer = null;
        let projectAutoCheckServerState = {github:{}, rclone:{}};

        function getProjectCheckConcurrency(type, projectCount) {
            const key = type === 'rclone' ? 'rclone-check-concurrency' : 'github-check-concurrency';
            const configured = Number.parseInt(localStorage.getItem(key), 10);
            if (!Number.isFinite(configured) || configured < 0) return 1;
            return configured === 0 ? projectCount : Math.min(configured, projectCount);
        }

        function updateProjectChangeBadges() {
            const gitCount = [...githubProjectStatusByName.values()].filter(status => status.error || status.hasChanges).length;
            const rcloneCount = [...rcloneProjectStatusByName.values()].filter(status => status.error || Number(status.differences) > 0 || Number(status.errors) > 0 || Number(status.missing) > 0).length;
            const setBadge = (id, count) => {
                const badge = document.getElementById(id);
                if (!badge) return;
                badge.textContent = count > 99 ? '99+' : String(count);
                badge.style.display = count ? 'block' : 'none';
                badge.parentElement.title = count ? `${count} project${count === 1 ? '' : 's'} with detected changes` : badge.parentElement.getAttribute('aria-label');
            };
            setBadge('github-projects-notification', gitCount);
            setBadge('rclone-projects-notification', rcloneCount);
        }

        async function refreshProjectAutoCheckResults(force = false) {
            if (!force && document.hidden) return;
            try {
                const response = await fetch('/api/project-check-results', {cache:'no-store'});
                if (!response.ok) return;
                const payload = await response.json();
                const allResults = payload.results || {};
                let resultsChanged = false;
                [githubProjectStatusByName, rcloneProjectStatusByName].forEach(statusMap => {
                    for (const [name, status] of statusMap) {
                        if (isTransientProjectCheckError(status)) {
                            statusMap.delete(name);
                            resultsChanged = true;
                        }
                    }
                });
                const applyManager = (type, statusMap, isEligible) => {
                    const eligible = new Set((projects || []).filter(isEligible).map(project => project.name));
                    for (const name of statusMap.keys()) {
                        if (!eligible.has(name)) { statusMap.delete(name); resultsChanged = true; }
                    }
                    Object.entries(allResults[type] || {}).forEach(([name, result]) => {
                        if (!eligible.has(name)) return;
                        const previous = statusMap.get(name);
                        const syncStatus = type === 'rclone' ? rcloneModalSyncStatusByName.get(name) : null;
                        if (type === 'rclone' && rcloneModalSyncQueue?.some(project => project.name === name)) return;
                        if (Number(syncStatus?.completedAt) >= Number(result.checkedAt)) return;
                        // A result request may have started before a manual check and
                        // returned after it began. Keep the active progress state in
                        // the modal instead of restoring the previous scan's details.
                        if (previous?.summary === 'Checking…' || previous?.summary === 'Queued…') return;
                        if (Number(previous?.checkedAt) >= Number(result.checkedAt)) return;
                        if (result.error) {
                            statusMap.set(name, type === 'github'
                                ? {text:result.error, filesText:result.error, error:true, hasChanges:true, checkedAt:result.checkedAt}
                                : {...result, checkedAt:result.checkedAt});
                            resultsChanged = true;
                            return;
                        }
                        if (type === 'rclone') {
                            statusMap.set(name, {...result, checkedAt:result.checkedAt});
                            resultsChanged = true;
                            return;
                        }
                        const filesText = result.dirtyCount
                            ? `${result.dirtyCount} file${result.dirtyCount === 1 ? '' : 's'} changed`
                            : 'Working tree clean';
                        let remoteText = '';
                        if (!result.remoteBranchExists) remoteText = `${result.ahead || 0} commit${Number(result.ahead) === 1 ? '' : 's'} to push · remote branch missing`;
                        else {
                            const remoteParts = [];
                            if (result.ahead) remoteParts.push(`${result.ahead} to push`);
                            if (result.behind) remoteParts.push(`${result.behind} to pull`);
                            remoteText = remoteParts.join(' · ');
                        }
                        statusMap.set(name, {
                            ...result, filesText, remoteText,
                            hasChanges:!!(result.dirtyCount || result.ahead || result.behind || result.remoteBranchExists === false),
                            text:`${filesText}${remoteText ? ` · ${remoteText}` : ''}`
                        });
                        resultsChanged = true;
                    });
                };
                applyManager('github', githubProjectStatusByName, project => /github\.com/i.test(project.gitRemote || '') && project.pathExists);
                applyManager('rclone', rcloneProjectStatusByName, project => project.hasRcloneDestination && project.pathExists);
                if (resultsChanged) {
                    saveProjectCheckResults('github-project-check-results-v1', githubProjectStatusByName);
                    saveProjectCheckResults('rclone-project-check-results-v1', rcloneProjectStatusByName);
                }
                updateProjectChangeBadges();
                if (resultsChanged && document.getElementById('github-projects-modal')?.classList.contains('show')) renderGitHubProjectsModal();
                if (resultsChanged && document.getElementById('rclone-projects-modal')?.classList.contains('show')) renderRcloneProjectsModal();
            } catch (error) {
                console.warn('Could not refresh background project check results:', error);
            }
        }

        function setProjectNotificationTestStatus(message, color = 'var(--text-muted)') {
            const status = document.getElementById('project-notification-test-status');
            if (status) { status.textContent = message; status.style.color = color; }
        }

        function formatProjectNotificationTime(timestamp = Date.now()) {
            return new Intl.DateTimeFormat(undefined, {dateStyle:'medium', timeStyle:'short'}).format(timestamp);
        }

        async function smokeTestProjectNotification(type) {
            const title = type === 'rclone' ? 'Rclone' : 'GitHub';
            if (!('Notification' in window)) {
                setProjectNotificationTestStatus('Desktop notifications are not supported by this browser.', '#f87171');
                return;
            }
            try {
                let permission = Notification.permission;
                if (permission === 'default') permission = await Notification.requestPermission();
                if (permission !== 'granted') {
                    setProjectNotificationTestStatus(permission === 'denied'
                        ? 'Notifications are blocked for this site. Allow them in browser site settings, then test again.'
                        : 'Notification permission was not granted.', '#fbbf24');
                    return;
                }
                const notification = new Notification(title, {
                    body: `${formatProjectNotificationTime()} (Checked)\n\n${type === 'rclone'
                        ? 'Example project: 3 differences, 1 missing\nAnother project: check errors'
                        : 'Example project: 2 files changed, 1 commit to pull\nAnother project: 1 commit to push'}`,
                    tag: `terminal-tui-${type}-notification-test-${Date.now()}`,
                    timestamp: Date.now(),
                    requireInteraction: true,
                    renotify: true
                });
                notification.onclick = () => { window.focus(); type === 'rclone' ? openRcloneProjectsModal() : openGitHubProjectsModal(); notification.close(); };
                setProjectNotificationTestStatus(`${title} test sent. Enable Desktop notifications above to receive change alerts.`, '#34d399');
            } catch (error) {
                setProjectNotificationTestStatus(`Could not show notification: ${error?.message || error}`, '#f87171');
            }
        }

        function dispatchProjectChangeNotification(type, projectList) {
            const isRclone = type === 'rclone';
            const enabledKey = isRclone ? 'rclone-notifications-enabled' : 'github-notifications-enabled';
            const trayKey = isRclone ? 'rclone-tray-notifications-enabled' : 'github-tray-notifications-enabled';
            const statusMap = isRclone ? rcloneProjectStatusByName : githubProjectStatusByName;
            const toastEnabled = localStorage.getItem(enabledKey) === 'true';
            const trayEnabled  = localStorage.getItem(trayKey) === 'true';
            if (!toastEnabled && !trayEnabled) return;
            const changed = projectList.filter(project => {
                const status = statusMap.get(project.name);
                return isRclone
                    ? !!(status?.error || Number(status?.differences) > 0 || Number(status?.errors) > 0 || Number(status?.missing) > 0)
                    : !!(status?.error || status?.hasChanges);
            });
            if (!changed.length) return;

            // Build results payload for server-side persistent toast
            const results = changed.map(project => {
                const status = statusMap.get(project.name) || {};
                return [project.name, {
                    error: status.error || null,
                    differences: status.differences ?? 0,
                    missing: status.missing ?? 0,
                    errors: status.errors ?? 0,
                    ok: !status.error,
                    dirtyCount: status.dirtyCount ?? 0,
                    insertions: status.insertions ?? 0,
                    deletions: status.deletions ?? 0,
                    ahead: status.ahead ?? 0,
                    behind: status.behind ?? 0,
                    remoteBranchExists: status.remoteBranchExists,
                }];
            });

            // Try server-side persistent toast first (stays until dismissed)
            fetch('/api/project-check-notify', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({manager: type, results, toastNotification: toastEnabled, trayNotification: trayEnabled})
            }).catch(() => {});

            // Also send browser notification as fallback (useful when server isn't Windows / winotify missing)
            if (!toastEnabled || !('Notification' in window) || Notification.permission !== 'granted') return;
            const projectLines = changed.slice(0, 5).map(project => {
                const status = statusMap.get(project.name);
                if (status?.error) return `${project.name}: check failed: ${status.error}`;
                if (isRclone) {
                    const parts = [];
                    if (Number(status?.differences) > 0) parts.push(`${status.differences} differences`);
                    if (Number(status?.missing) > 0) parts.push(`${status.missing} missing`);
                    if (Number(status?.errors) > 0) parts.push(`${status.errors} errors`);
                    return `${project.name}: ${parts.join(', ') || status?.summary || 'changes detected'}`;
                }
                const parts = [];
                if (status?.dirtyCount) parts.push(`${status.dirtyCount} file${status.dirtyCount === 1 ? '' : 's'} changed`);
                if (status?.insertions) parts.push(`+${status.insertions}`);
                if (status?.deletions) parts.push(`-${status.deletions}`);
                if (status?.ahead) parts.push(`${status.ahead} to push`);
                if (status?.behind) parts.push(`${status.behind} to pull`);
                if (status?.remoteBranchExists === false) parts.push('remote branch missing');
                return `${project.name}: ${parts.join(', ') || status?.filesText || 'changes detected'}`;
            });
            if (changed.length > projectLines.length) projectLines.push(`+ ${changed.length - projectLines.length} more project${changed.length - projectLines.length === 1 ? '' : 's'}`);
            const lastCheckCompletedAt = Math.max(...changed.map(project => Number(statusMap.get(project.name)?.checkedAt) || 0));
            const notificationShownAt = Date.now();
            try {
                const notification = new Notification(isRclone ? 'Rclone' : 'GitHub', {
                    body: `${formatProjectNotificationTime(lastCheckCompletedAt || notificationShownAt)} (Checked)\n\n${projectLines.join('\n')}`,
                    tag: `terminal-tui-${type}-project-changes-${Date.now()}`,
                    timestamp: notificationShownAt,
                    requireInteraction: true,
                    renotify: true
                });
                notification.onclick = () => { window.focus(); isRclone ? openRcloneProjectsModal() : openGitHubProjectsModal(); notification.close(); };
            } catch (error) { console.warn('Could not show project change notification:', error); }
        }

        function isSettingsModalOpen() {
            return Boolean(document.getElementById('settings-modal')?.classList.contains('show'));
        }

        function refreshProjectAutoCheckCountdowns(force = false) {
            if (!force && (document.hidden || !isSettingsModalOpen())) return;
            [
                {type:'github', elementId:'settings-github-check-countdown'},
                {type:'rclone', elementId:'settings-rclone-check-countdown'}
            ].forEach(({type, elementId}) => {
                const element = document.getElementById(elementId);
                if (!element) return;
                const state = projectAutoCheckServerState[type] || {};
                const enabled = document.getElementById(`settings-${type}-autocheck-enabled`)?.checked ?? localStorage.getItem(`${type}-autocheck-enabled`) === 'true';
                if (!enabled) {
                    element.textContent = '(disabled)';
                    return;
                }
                if (state.running || (type === 'github' ? githubProjectCheckRunning : rcloneProjectCheckRunning)) {
                    element.textContent = '(checking now…)';
                    return;
                }
                const target = state.nextRunAt;
                if (!target) {
                    element.textContent = '(scheduling…)';
                    return;
                }
                const totalSeconds = Math.max(0, Math.ceil((target - Date.now()) / 1000));
                element.textContent = `(${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s)`;
            });
        }

        async function refreshProjectAutoCheckServerState(force = false) {
            if (!force && document.hidden) return;
            try {
                const response = await fetch('/api/project-check-settings', {cache:'no-store'});
                if (response.ok) {
                    const data = await response.json();
                    projectAutoCheckServerState = data.state || projectAutoCheckServerState;
                }
            } catch (error) {
                console.warn('Could not refresh project check countdowns:', error);
            }
            refreshProjectAutoCheckCountdowns();
        }

        function configureProjectAutoChecks() {
            if (!projectAutoCheckCountdownTimer) projectAutoCheckCountdownTimer = setInterval(refreshProjectAutoCheckCountdowns, 1000);
            if (!projectAutoCheckStatusPollTimer) projectAutoCheckStatusPollTimer = setInterval(refreshProjectAutoCheckServerState, 5000);
            if (!projectAutoCheckResultsPollTimer) projectAutoCheckResultsPollTimer = setInterval(refreshProjectAutoCheckResults, 5000);
            if (!document.body.dataset.projectAutoCheckVisBound) {
                document.body.dataset.projectAutoCheckVisBound = '1';
                document.addEventListener('visibilitychange', () => {
                    if (document.hidden) return;
                    refreshProjectAutoCheckServerState(true);
                    refreshProjectAutoCheckResults(true);
                    if (isSettingsModalOpen()) refreshProjectAutoCheckCountdowns(true);
                });
            }
            refreshProjectAutoCheckServerState(true);
            refreshProjectAutoCheckResults(true);
            refreshProjectAutoCheckCountdowns(true);
        }

        async function loadProjectCheckSettings() {
            const response = await fetch('/api/project-check-settings', {cache:'no-store'});
            if (!response.ok) throw new Error('Could not load project check settings.');
            let data = await response.json();
            let settings = data.settings || {};
            if (!data.initialized) {
                const storedConcurrency = key => {
                    const value = Number.parseInt(localStorage.getItem(key), 10);
                    return Number.isFinite(value) && value >= 0 ? value : 1;
                };
                settings = {
                    github: {
                        enabled: localStorage.getItem('github-autocheck-enabled') === 'true',
                        intervalMinutes: Number.parseInt(localStorage.getItem('github-autocheck-interval'), 10) || 15,
                        concurrency: storedConcurrency('github-check-concurrency'),
                        manualCheckAll: localStorage.getItem('github-manual-check-all') === 'true',
                        notificationsEnabled: localStorage.getItem('github-notifications-enabled') === 'true',
                        trayNotificationsEnabled: localStorage.getItem('github-tray-notifications-enabled') === 'true'
                    },
                    rclone: {
                        enabled: localStorage.getItem('rclone-autocheck-enabled') === 'true',
                        intervalMinutes: Number.parseInt(localStorage.getItem('rclone-autocheck-interval'), 10) || 30,
                        concurrency: storedConcurrency('rclone-check-concurrency'),
                        notificationsEnabled: localStorage.getItem('rclone-notifications-enabled') === 'true',
                        trayNotificationsEnabled: localStorage.getItem('rclone-tray-notifications-enabled') === 'true'
                    }
                };
                const saved = await fetch('/api/project-check-settings', {
                    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(settings)
                });
                if (!saved.ok) throw new Error('Could not migrate project check settings to tui_config.json.');
                data = await saved.json();
                settings = data.settings || settings;
            }
            const apply = (type, values) => {
                document.getElementById(`settings-${type}-autocheck-enabled`).checked = !!values.enabled;
                document.getElementById(`settings-${type}-autocheck-interval`).value = String(values.intervalMinutes);
                document.getElementById(`settings-${type}-check-concurrency`).value = String(values.concurrency);
                document.getElementById(`settings-${type}-notifications-enabled`).checked = !!values.notificationsEnabled;
                document.getElementById(`settings-${type}-tray-notifications-enabled`).checked = !!values.trayNotificationsEnabled;
                localStorage.setItem(`${type}-autocheck-enabled`, String(!!values.enabled));
                localStorage.setItem(`${type}-autocheck-interval`, String(values.intervalMinutes));
                localStorage.setItem(`${type}-check-concurrency`, String(values.concurrency));
                localStorage.setItem(`${type}-notifications-enabled`, String(!!values.notificationsEnabled));
                localStorage.setItem(`${type}-tray-notifications-enabled`, String(!!values.trayNotificationsEnabled));
            };
            apply('github', settings.github || {});
            apply('rclone', settings.rclone || {});
            document.getElementById('settings-github-manual-check-all').checked = !!settings.github?.manualCheckAll;
            localStorage.setItem('github-manual-check-all', String(!!settings.github?.manualCheckAll));
            projectAutoCheckServerState = data.state || projectAutoCheckServerState;
        }

        function populateGitHubProjectsAIModelDropdown() {
            const sel = document.getElementById('github-projects-ai-model-select');
            _populateAISuggestModelSelect(sel, 'git-ai-commit-model', () => {
                const modal = document.getElementById('github-projects-modal');
                return modal && modal.classList.contains('show');
            });
        }

        function openGitHubProjectsModal() {
            renderGitHubProjectsModal();
            populateGitHubProjectsAIModelDropdown();
            document.getElementById('github-projects-modal').classList.add('show');
        }

        function openProjectCheckManager(manager) {
            if (manager === 'rclone') openRcloneProjectsModal();
            else if (manager === 'github') openGitHubProjectsModal();
        }

        function closeGitHubProjectsModal() {
            document.getElementById('github-projects-modal').classList.remove('show');
        }

        function renderGitHubProjectsModal() {
            const list = document.getElementById('github-projects-list');
            const message = document.getElementById('github-projects-message');
            const search = document.getElementById('github-projects-search');
            if (!search.dataset.bound) {
                search.dataset.bound = 'true';
                search.addEventListener('input', renderGitHubProjectsModal);
            }
            const allLinked = (projects || []).filter(project => /github\.com/i.test(project.gitRemote || ''));
            const query = search.value.trim().toLocaleLowerCase();
            const linked = allLinked.filter(project => !query || [project.name, project.path, project.gitRemote].some(value => String(value || '').toLocaleLowerCase().includes(query)));
            if (!allLinked.length) {
                list.innerHTML = '<div style="padding:30px 12px;text-align:center;color:var(--text-muted);font-size:.82rem;">No workspaces have a GitHub remote saved. Add one in Customize Workspace.</div>';
                return;
            }
            linked.sort((a, b) => {
                const statusA = githubProjectStatusByName.get(a.name);
                const statusB = githubProjectStatusByName.get(b.name);
                const hasChangesA = !!(statusA?.error || statusA?.hasChanges || Number(statusA?.ahead) > 0);
                const hasChangesB = !!(statusB?.error || statusB?.hasChanges || Number(statusB?.ahead) > 0);
                if (hasChangesA !== hasChangesB) return hasChangesA ? -1 : 1;
                return 0;
            });
            if (!linked.length) {
                list.innerHTML = `<div style="padding:30px 12px;text-align:center;color:var(--text-muted);font-size:.82rem;">No GitHub projects match “${escapeHtml(search.value.trim())}”.</div>`;
            } else {
            list.innerHTML = linked.map(project => {
                const exists = !!project.pathExists;
                const empty = !!project.pathIsEmpty;
                const remote = String(project.gitRemote || '');
                const safeRemote = /^https:\/\//i.test(remote) ? `<a href="${escapeHtml(remote)}" target="_blank" rel="noopener noreferrer" style="color:#60a5fa;text-decoration:none;">${escapeHtml(remote)}</a>` : escapeHtml(remote);
                const status = githubProjectStatusByName.get(project.name);
                const cardColors = status?.error
                    ? 'border:1px solid rgba(248,113,113,.58);background:linear-gradient(135deg,rgba(127,29,29,.18),var(--bg-card));box-shadow:0 0 14px rgba(248,113,113,.07);'
                    : status?.hasChanges
                        ? 'border:1px solid rgba(251,191,36,.55);background:linear-gradient(135deg,rgba(120,83,12,.2),var(--bg-card));box-shadow:0 0 14px rgba(251,191,36,.06);'
                        : 'border:1px solid var(--border-color);background:var(--bg-card);';
                return `<div style="display:flex;align-items:center;gap:12px;padding:11px 12px;${cardColors}border-radius:9px;">
                    <div style="min-width:0;flex:1;"><div style="font-size:.83rem;font-weight:600;color:var(--text-primary);">${escapeHtml(project.name)}</div><div style="font-size:.66rem;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:3px;">${safeRemote}</div><div style="font-size:.64rem;color:${exists ? '#94a3b8' : '#fbbf24'};margin-top:3px;">${exists ? `Folder: ${escapeHtml(project.path || '')}` : 'Workspace folder missing'}${exists && empty ? ' · empty folder' : ''}</div>${status ? `<div style="font-size:.7rem;font-weight:500;color:${status.error ? '#f87171' : status.hasChanges ? '#94a3b8' : '#34d399'};margin-top:5px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;"><span>${escapeHtml(status.filesText || status.text)}</span>${status.insertions ? `<span style="color:#22c55e;">+${status.insertions}</span>` : ''}${status.deletions ? `<span style="color:#ef4444;">-${status.deletions}</span>` : ''}${status.remoteText ? `<span style="color:${status.ahead ? '#fbbf24' : '#94a3b8'};">${escapeHtml(status.remoteText)}</span>` : ''}</div>` : ''}</div>
                    <div style="display:flex;gap:5px;flex-shrink:0;">
                        <button type="button" class="github-project-select" data-project="${escapeHtml(project.name)}" aria-label="Switch terminal to this project" title="Switch terminal to this project" style="${githubProjectActionStyle('#c4b5fd')}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3v17l4-4 3 5 3-1-3-5h6L5 3z"/></svg></button>
                        ${exists ? `<button type="button" class="github-project-diff" data-project="${escapeHtml(project.name)}" aria-label="View current changes for ${escapeHtml(project.name)}" title="View current changes vs last commit" style="${githubProjectActionStyle('#38bdf8')}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/><path d="M14 3h7v7"/><path d="m10 14 11-11"/><path d="M7 10h3M7 14h3M7 18h6"/></svg></button>` : ''}
                        ${exists ? `<button type="button" class="github-project-suggest" data-project="${escapeHtml(project.name)}" aria-label="AI suggest commit message" title="AI suggest a commit message for this project" style="${githubProjectActionStyle('#c084fc')}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z"/><path d="m19 14 1.2 2.8L23 18l-2.8 1.2L19 22l-1.2-2.8L15 18l2.8-1.2L19 14z"/></svg></button>` : ''}
                        ${exists && Number(status?.ahead) > 0 && !status?.error ? `<button type="button" class="github-project-action" data-project="${escapeHtml(project.name)}" data-action="push" aria-label="Push ${Number(status.ahead)} local commit${Number(status.ahead) === 1 ? '' : 's'} to GitHub" title="Push ${Number(status.ahead)} local commit${Number(status.ahead) === 1 ? '' : 's'} to GitHub" style="${githubProjectActionStyle('#22c55e')}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4m-5 5 5-5 5 5"/><path d="M5 14v5h14v-5"/></svg></button>` : ''}
                        <button type="button" class="github-project-action" data-project="${escapeHtml(project.name)}" data-action="pull" ${exists ? '' : 'disabled'} aria-label="Pull using fast-forward only" title="Pull using fast-forward only" style="${githubProjectActionStyle('#34d399')}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12m-5-5 5 5 5-5"/><path d="M5 16v4h14v-4"/></svg></button>
                        <button type="button" class="github-project-action" data-project="${escapeHtml(project.name)}" data-action="fetch" ${exists ? '' : 'disabled'} aria-label="Fetch remote refs without changing files" title="Fetch remote refs without changing files" style="${githubProjectActionStyle('#60a5fa')}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 16.2A4.8 4.8 0 0 0 18 7h-1.2A6 6 0 1 0 5 16.3"/><path d="M12 12v9m-3-3 3 3 3-3"/></svg></button>
                        <button type="button" class="github-project-action" data-project="${escapeHtml(project.name)}" data-action="clone" ${exists && !empty ? 'disabled' : ''} aria-label="Clone into the configured workspace path" title="Clone into the configured workspace path or its existing empty folder" style="${githubProjectActionStyle('#fbbf24')}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg></button>
                    </div>
                </div>`;
            }).join('');
            }
            const checkedProjects = allLinked.filter(p => githubProjectStatusByName.has(p.name) && githubProjectStatusByName.get(p.name).checkedAt);
            if (checkedProjects.length) {
                const withChanges = [...githubProjectStatusByName.values()].filter(s => s.hasChanges && !s.error).length;
                const withErrors = [...githubProjectStatusByName.values()].filter(s => s.error).length;
                const parts = [];
                if (withChanges) parts.push(`<span style="color:#fbbf24;font-weight:600;">${withChanges} project${withChanges === 1 ? '' : 's'} with changes</span>`);
                if (withErrors) parts.push(`<span style="color:#f87171;font-weight:600;">${withErrors} error${withErrors === 1 ? '' : 's'}</span>`);
                if (!parts.length) parts.push(`<span style="color:#34d399;font-weight:600;">all clean</span>`);
                message.style.display = 'block';
                message.style.color = 'var(--text-secondary)';
                message.innerHTML = `${checkedProjects.length} of ${allLinked.length} checked · ${parts.join(' · ')}`;
            } else {
                message.style.display = 'none';
            }
            list.querySelectorAll('.github-project-action').forEach(button => button.addEventListener('click', () => runGitHubProjectAction(button)));
            list.querySelectorAll('.github-project-select').forEach(button => button.addEventListener('click', () => selectGitHubProjectInTerminal(button.dataset.project)));
            list.querySelectorAll('.github-project-diff').forEach(button => button.addEventListener('click', () => openGitDiffModal('HEAD', '', button.dataset.project, [])));
            list.querySelectorAll('.github-project-suggest').forEach(button => button.addEventListener('click', () => openGitHubProjectCommitPanel(button.dataset.project, true, button)));
        }

        function selectGitHubProjectInTerminal(projectName) {
            closeGitHubProjectsModal();
            selectProject(projectName);
        }

        function closeGitHubProjectCommitPanel() {
            clearTimeout(githubProjectCommitCloseTimer);
            githubProjectCommitCloseTimer = null;
            githubProjectCommitContext = null;
            document.getElementById('github-project-commit-panel').style.display = 'none';
        }

        async function openGitHubProjectCommitPanel(projectName, generateSuggestion = false, sourceButton = null) {
            const panel = document.getElementById('github-project-commit-panel');
            const textarea = document.getElementById('github-project-commit-message');
            const status = document.getElementById('github-projects-message');
            const commitButton = document.getElementById('github-project-commit-btn');
            const message = document.getElementById('github-projects-message');
            const apiKey = localStorage.getItem('gemini-api-key') || '';
            const project = (projects || []).find(item => item.name === projectName);
            if (!project || !project.pathExists) return;
            clearTimeout(githubProjectCommitCloseTimer);
            githubProjectCommitCloseTimer = null;
            githubProjectCommitContext = {projectName, files:[]};
            panel.style.display = 'block';
            textarea.value = '';
            textarea.disabled = false;
            textarea.placeholder = generateSuggestion ? 'Generating commit message…' : 'Commit message…';
            commitButton.disabled = true;
            commitButton.style.opacity = '.55';
            message.style.display = 'none';
            panel.scrollIntoView({block:'nearest'});
            if (sourceButton) sourceButton.disabled = true;
            try {
                const filesResponse = await fetch(`/api/project/${encodeURIComponent(projectName)}/git/files`);
                const filesData = await filesResponse.json();
                if (!filesResponse.ok) throw new Error(filesData.error || 'Could not load changed files.');
                const files = (filesData.files || []).map(file => file.path).filter(Boolean);
                githubProjectCommitContext = {projectName, files};
                textarea.oninput = () => {
                    commitButton.disabled = !textarea.value.trim() || !githubProjectCommitContext?.files?.length;
                    commitButton.style.opacity = commitButton.disabled ? '.55' : '1';
                };
                if (!files.length) throw new Error('No changed files to commit.');
                if (generateSuggestion) {
                    const model = document.getElementById('github-projects-ai-model-select')?.value || localStorage.getItem('git-ai-commit-model') || localStorage.getItem('ai-model-gemini') || 'gemini-2.5-flash';
                    const suggestionResponse = await fetch(`/api/project/${encodeURIComponent(projectName)}/git/suggest-commit`, {
                        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({api_key:apiKey, model, files})
                    });
                    const suggestionData = await suggestionResponse.json();
                    if (!suggestionResponse.ok || suggestionData.error) throw new Error(suggestionData.error || 'AI suggestion failed.');
                    textarea.value = suggestionData.suggestion || '';
                }
                textarea.placeholder = 'Commit message…';
                commitButton.disabled = !textarea.value.trim();
                commitButton.style.opacity = commitButton.disabled ? '.55' : '1';
                textarea.focus();
            } catch (error) {
                textarea.placeholder = 'Commit message…';
                message.style.display = 'block';
                message.style.color = '#f87171';
                message.textContent = error?.message || 'Could not prepare commit.';
            } finally {
                if (sourceButton?.isConnected) sourceButton.disabled = false;
            }
        }

        async function suggestGitHubProjectCommit() {
            if (!githubProjectCommitContext?.projectName) return;
            const button = document.getElementById('git-ai-suggest-btn');
            const icon = document.getElementById('github-project-ai-suggest-icon');
            if (button) button.disabled = true;
            if (icon) icon.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="animation:spin .8s linear infinite"><path d="M21 12a9 9 0 1 1-6.2-8.6"/></svg>';
            try { await openGitHubProjectCommitPanel(githubProjectCommitContext.projectName, true); }
            finally {
                if (button) button.disabled = false;
                if (icon) icon.textContent = '✨';
            }
        }

        async function commitGitHubProjectDraft() {
            const context = githubProjectCommitContext;
            const textarea = document.getElementById('github-project-commit-message');
            const status = document.getElementById('github-projects-message');
            const button = document.getElementById('github-project-commit-btn');
            const message = textarea.value.trim();
            if (!context?.projectName || !context.files?.length || !message) return;
            button.disabled = true;
            button.style.opacity = '.55';
            button.textContent = 'Committing…';
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(context.projectName)}/git/commit`, {
                    method:'POST', headers:{'Content-Type':'application/json'},
                    body:JSON.stringify({message, add_all:true, push:document.getElementById('github-project-commit-push').checked, files:context.files})
                });
                const data = await response.json();
                if (!response.ok || data.error) throw new Error(data.error || 'Commit failed.');
                let resultText = data.push_error
                    ? `Committed; push failed: ${data.push_error}`
                    : data.pushed ? 'Committed and pushed ✓' : 'Committed ✓';
                status.style.display = 'block';
                status.style.color = data.push_error ? '#fbbf24' : '#34d399';
                status.textContent = resultText;
                const projectName = context.projectName;
                try {
                    const statusResponse = await fetch(`/api/project/${encodeURIComponent(projectName)}/git/sync-remote`, {
                        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({action:'status'})
                    });
                    const statusData = await statusResponse.json();
                    if (statusResponse.ok) {
                        const filesText = statusData.dirtyCount ? `${statusData.dirtyCount} file${statusData.dirtyCount === 1 ? '' : 's'} changed` : 'Working tree clean';
                        const remoteParts = [];
                        if (statusData.ahead) remoteParts.push(`${statusData.ahead} to push`);
                        if (statusData.behind) remoteParts.push(`${statusData.behind} to pull`);
                        const remoteText = !statusData.remoteBranchExists ? `${statusData.ahead} commit${statusData.ahead === 1 ? '' : 's'} to push · remote branch missing` : remoteParts.join(' · ');
                        githubProjectStatusByName.set(projectName, {...statusData, filesText, remoteText, checkedAt:Date.now(), hasChanges:!!(statusData.dirtyCount || statusData.ahead || statusData.behind || !statusData.remoteBranchExists), text:`${filesText}${remoteText ? ` · ${remoteText}` : ''}`});
                    } else githubProjectStatusByName.delete(projectName);
                } catch (_) { githubProjectStatusByName.delete(projectName); }
                saveProjectCheckResults('github-project-check-results-v1', githubProjectStatusByName);
                try {
                    projects = await (await fetch('/api/projects')).json();
                    handleSearch();
                } catch (_) { /* The commit succeeded; keep the current project list visible. */ }
                renderGitHubProjectsModal();
                updateProjectChangeBadges();
                githubProjectCommitCloseTimer = setTimeout(() => {
                    if (githubProjectCommitContext?.projectName === projectName) closeGitHubProjectCommitPanel();
                }, 3500);
            } catch (error) {
                status.style.display = 'block';
                status.style.color = '#f87171';
                status.textContent = error?.message || 'Commit failed.';
                button.disabled = !textarea.value.trim();
                button.style.opacity = button.disabled ? '.55' : '1';
            } finally {
                button.textContent = 'Commit';
            }
        }

        function closeGitHubBatchCommitModal() {
            document.getElementById('github-batch-commit-modal').classList.remove('show');
        }

        function requestGitHubDiscardPassword(item) {
            return new Promise(resolve => {
                githubDiscardPasswordResolver = resolve;
                document.getElementById('github-discard-password-description').textContent =
                    `Discard ${item.files.length} changed file${item.files.length === 1 ? '' : 's'} in “${item.projectName}”? This permanently removes only the files assigned to this workspace.`;
                const input = document.getElementById('github-discard-password-input');
                input.value = '';
                document.getElementById('github-discard-password-modal').classList.add('show');
                requestAnimationFrame(() => input.focus());
            });
        }

        function closeGitHubDiscardPasswordDialog(password = null) {
            document.getElementById('github-discard-password-modal').classList.remove('show');
            const resolve = githubDiscardPasswordResolver;
            githubDiscardPasswordResolver = null;
            if (resolve) resolve(password);
        }

        function submitGitHubDiscardPassword(event) {
            event.preventDefault();
            const password = document.getElementById('github-discard-password-input').value;
            if (!password) return;
            closeGitHubDiscardPasswordDialog(password);
        }

        function setGitHubBatchCommitMessage(text, color = 'var(--text-secondary)') {
            const message = document.getElementById('github-batch-commit-message');
            message.style.display = text ? 'block' : 'none';
            message.style.color = color;
            message.textContent = text;
        }

        function updateGitHubBatchCommitAllButton() {
            const button = document.getElementById('github-batch-commit-all-button');
            const pending = githubBatchCommitItems.filter(item => ['ready', 'push-failed'].includes(item.state) && item.files?.length && (item.state === 'push-failed' || item.message?.trim())).length;
            button.disabled = githubBatchCommitRunning || !pending;
            button.style.opacity = button.disabled ? '.55' : '1';
            button.textContent = pending > 0 ? `Commit & Push All (${pending})` : 'Commit & Push All';
        }

        function renderGitHubBatchCommitItems() {
            const list = document.getElementById('github-batch-commit-list');
            document.querySelectorAll('body > .github-batch-files-tooltip').forEach(tooltip => tooltip.remove());
            const groupingEnabled = localStorage.getItem('github-group-workspaces') === 'true';
            const renderItem = (item, index) => {
                const locked = githubBatchCommitRunning || ['committing', 'done', 'push-failed'].includes(item.state);
                const actionLabel = item.state === 'committing' ? 'Working…'
                    : item.state === 'done' ? 'Pushed ✓'
                    : item.state === 'push-failed' ? 'Retry Push'
                    : 'Commit & Push';
                const actionIcon = item.state === 'committing'
                    ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" style="animation:spin .8s linear infinite"><path d="M21 12a9 9 0 1 1-6.2-8.6"/></svg>'
                    : item.state === 'done'
                        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'
                        : item.state === 'push-failed'
                            ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 2.6-6.4L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>'
                            : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M5 14v5h14v-5"/></svg>';
                const actionDisabled = githubBatchCommitRunning || item.state === 'committing' || item.state === 'done' || !item.files?.length || (item.state !== 'push-failed' && !item.message?.trim());
                const discardDisabled = githubBatchCommitRunning || ['committing', 'done', 'push-failed'].includes(item.state) || !item.files?.length;
                const workspaceLabel = !item.workspaceRelativePath ? 'Repository root' : `Workspace · ${item.workspaceRelativePath}`;
                const insertions = Number(item.insertions) || 0;
                const deletions = Number(item.deletions) || 0;
                const changedBytes = (item.files || []).reduce((total, file) => total + (Number(item.fileStats?.[file]?.size) || 0), 0);
                const hasBinaryFiles = (item.files || []).some(file => item.fileStats?.[file]?.binary);
                const binaryWarningIcon = '<span role="img" aria-label="Binary file detected" title="At least one changed file appears to be binary" style="width:20px;height:20px;flex:none;display:inline-flex;align-items:center;justify-content:center;color:#fb7185;cursor:help;"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m10.3 3.9-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.1l-8-14a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/></svg></span>';
                const fileSummary = `${item.files?.length || 0} file${item.files?.length === 1 ? '' : 's'} changed`;
                const tooltipFiles = (item.files || []).map(file => `<li style="padding:3px 0;color:var(--text-primary);overflow-wrap:anywhere;">${escapeHtml(file)}</li>`).join('');
                return `<div style="padding:10px 11px;border:1px solid var(--border-color);border-radius:8px;background:var(--bg-card);">
                    <div class="github-batch-workspace-heading" style="position:relative;display:flex;align-items:center;gap:8px;margin-bottom:7px;">
                        <strong style="min-width:0;max-width:42%;font-size:.79rem;font-weight:700;letter-spacing:.01em;color:#93c5fd;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-shadow:0 0 10px rgba(96,165,250,.12);">${escapeHtml(item.projectName)}</strong>
                        <span class="github-batch-files-trigger" tabindex="0" aria-describedby="github-batch-files-tooltip-${index}" aria-label="${escapeHtml(`${fileSummary}${insertions ? `, ${insertions} additions` : ''}${deletions ? `, ${deletions} deletions` : ''}. Focus or hover to list changed files.`)}" style="display:inline-flex;align-items:center;gap:6px;flex:none;white-space:nowrap;padding:3px 7px;border:1px solid rgba(148,163,184,.32);border-radius:5px;background:rgba(15,23,42,.72);font-size:.68rem;font-weight:700;color:#f1f5f9;cursor:pointer;transition:background .15s,border-color .15s,box-shadow .15s;"><span>${escapeHtml(fileSummary)}</span>${insertions ? `<span style="color:#4ade80;">+${insertions}</span>` : ''}${deletions ? `<span style="color:#fb7185;">-${deletions}</span>` : ''}</span>
                        <span class="github-batch-size-summary" title="Total size of changed files" aria-label="Changed files total size: ${escapeHtml(gitFormatBytes(changedBytes))}" style="flex:none;padding:3px 7px;border:1px solid rgba(34,197,94,.24);border-radius:5px;background:rgba(34,197,94,.08);font-size:.66rem;font-weight:600;color:#86efac;white-space:nowrap;">${escapeHtml(gitFormatBytes(changedBytes))}</span>
                        ${hasBinaryFiles ? binaryWarningIcon : ''}
                        <button class="github-batch-diff-action" data-index="${index}" type="button" title="View diff for ${escapeHtml(item.projectName)}" aria-label="View diff for ${escapeHtml(item.projectName)}" style="width:24px;height:24px;flex:none;display:inline-flex;align-items:center;justify-content:center;padding:0;border:1px solid rgba(56,189,248,.38);border-radius:5px;background:rgba(56,189,248,.08);color:#7dd3fc;cursor:pointer;transition:background .15s,border-color .15s;" onmouseenter="this.style.background='rgba(56,189,248,.18)';this.style.borderColor='rgba(56,189,248,.7)'" onmouseleave="this.style.background='rgba(56,189,248,.08)';this.style.borderColor='rgba(56,189,248,.38)'"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/><path d="M14 3h7v7"/><path d="m10 14 11-11"/><path d="M7 10h3M7 14h3M7 18h6"/></svg></button>
                        <span style="flex:1;"></span>
                        ${groupingEnabled ? `<span title="${escapeHtml(workspaceLabel)}" style="max-width:36%;overflow:hidden;text-overflow:ellipsis;font-size:.65rem;color:var(--text-muted);white-space:nowrap;">${escapeHtml(workspaceLabel)}</span>` : ''}
                        <div id="github-batch-files-tooltip-${index}" class="github-batch-files-tooltip" role="tooltip" style="display:none;position:absolute;left:0;top:calc(100% + 5px);z-index:20;width:max-content;max-width:min(480px,80vw);max-height:210px;overflow:auto;box-sizing:border-box;padding:7px 11px;border:1px solid rgba(148,163,184,.35);border-radius:7px;background:#0b1019;box-shadow:0 10px 28px rgba(0,0,0,.42);font-size:.68rem;line-height:1.45;">
                            <ul style="list-style:none;padding:0;margin:0;">${tooltipFiles}</ul>
                        </div>
                    </div>
                    <div style="display:flex;align-items:center;gap:7px;"><input class="github-batch-commit-input" data-index="${index}" type="text" value="${escapeHtml(item.message || '')}" placeholder="Commit message…" aria-label="${escapeHtml(item.projectName)} commit message" ${locked || item.state === 'error' ? 'disabled' : ''} style="height:30px;flex:1;min-width:0;box-sizing:border-box;background:var(--bg-main);border:1px solid var(--border-color);border-radius:6px;padding:5px 9px;color:var(--text-primary);font:.72rem 'Fira Code',monospace;outline:none;">
                    <button class="github-batch-commit-action" data-index="${index}" type="button" title="${escapeHtml(actionLabel)} · ${escapeHtml(item.projectName)}" aria-label="${escapeHtml(actionLabel)} · ${escapeHtml(item.projectName)}" ${actionDisabled ? 'disabled' : ''} style="width:34px;height:30px;box-sizing:border-box;flex:0 0 34px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:1px solid ${item.state === 'push-failed' ? 'rgba(251,191,36,.55)' : 'rgba(34,197,94,.5)'};border-radius:6px;background:${item.state === 'push-failed' ? 'rgba(251,191,36,.1)' : 'rgba(34,197,94,.1)'};color:${item.state === 'push-failed' ? '#fbbf24' : '#4ade80'};cursor:pointer;${actionDisabled ? 'opacity:.55;' : ''}">${actionIcon}</button>
                    <button class="github-batch-discard-action" data-index="${index}" type="button" title="Discard ${escapeHtml(item.projectName)} changes" aria-label="Discard changes in ${escapeHtml(item.projectName)}" ${discardDisabled ? 'disabled' : ''} style="width:34px;height:30px;box-sizing:border-box;flex:0 0 34px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:1px solid rgba(248,113,113,.48);border-radius:6px;background:rgba(248,113,113,.08);color:#f87171;cursor:pointer;${discardDisabled ? 'opacity:.5;' : ''}"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m19 6-1 14H6L5 6"/><path d="M10 11v5M14 11v5"/></svg></button></div>
                </div>`;
            };
            if (groupingEnabled) {
                const groups = [];
                const groupByRoot = new Map();
                githubBatchCommitItems.forEach((item, index) => {
                    const root = item.gitRoot || item.projectName;
                    let group = groupByRoot.get(root);
                    if (!group) {
                        group = {root, items:[]};
                        groupByRoot.set(root, group);
                        groups.push(group);
                    }
                    group.items.push({item, index});
                });
                list.innerHTML = groups.map(group => {
                    const soleWorkspaceIsRepoRoot = group.items.length === 1 && !group.items[0].item.workspaceRelativePath;
                    if (soleWorkspaceIsRepoRoot) return renderItem(group.items[0].item, group.items[0].index);
                    const repositoryName = group.root.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || group.root;
                    return `<section style="padding:0 0 0 10px;border-left:2px solid rgba(168,85,247,.72);display:flex;flex-direction:column;gap:8px;">
                    <div title="${escapeHtml(group.root)}" style="display:flex;align-items:baseline;gap:7px;min-width:0;padding:2px 2px 1px;white-space:nowrap;overflow:hidden;font-size:.7rem;"><strong style="flex:none;color:#c4b5fd;">${escapeHtml(repositoryName)}</strong><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--text-muted);">(${escapeHtml(group.root)})</span></div>
                    ${group.items.map(({item, index}) => renderItem(item, index)).join('')}
                </section>`;
                }).join('');
            } else {
                list.innerHTML = githubBatchCommitItems.map(renderItem).join('');
            }
            list.querySelectorAll('.github-batch-workspace-heading').forEach(heading => {
                const tooltip = heading.querySelector('.github-batch-files-tooltip');
                const trigger = heading.querySelector('.github-batch-files-trigger');
                if (!tooltip || !trigger) return;
                const show = () => {
                    if (tooltip.parentElement !== document.body) document.body.appendChild(tooltip);
                    const triggerRect = trigger.getBoundingClientRect();
                    const belowSpace = Math.max(0, window.innerHeight - triggerRect.bottom - 12);
                    const aboveSpace = Math.max(0, triggerRect.top - 12);
                    const openAbove = aboveSpace > belowSpace;
                    const availableSpace = openAbove ? aboveSpace : belowSpace;
                    tooltip.style.position = 'fixed';
                    tooltip.style.left = `${Math.max(8, Math.min(triggerRect.left, window.innerWidth - 280))}px`;
                    tooltip.style.top = openAbove ? 'auto' : `${triggerRect.bottom + 5}px`;
                    tooltip.style.bottom = openAbove ? `${Math.max(8, window.innerHeight - triggerRect.top + 5)}px` : 'auto';
                    tooltip.style.maxWidth = 'min(480px, calc(100vw - 16px))';
                    tooltip.style.maxHeight = `${Math.max(48, Math.min(420, availableSpace))}px`;
                    tooltip.style.zIndex = '2000';
                    tooltip.style.display = 'block';
                    const tooltipRect = tooltip.getBoundingClientRect();
                    if (tooltipRect.right > window.innerWidth - 8) {
                        tooltip.style.left = `${Math.max(8, window.innerWidth - tooltipRect.width - 8)}px`;
                    }
                };
                const hide = () => {
                    tooltip.style.display = 'none';
                    if (tooltip.parentElement === document.body) heading.appendChild(tooltip);
                };
                trigger.addEventListener('mouseenter', () => {
                    trigger.style.background = 'rgba(30,41,59,.95)';
                    trigger.style.borderColor = 'rgba(96,165,250,.65)';
                    trigger.style.boxShadow = '0 0 0 2px rgba(96,165,250,.12)';
                    show();
                });
                trigger.addEventListener('mouseleave', event => {
                    trigger.style.background = 'rgba(15,23,42,.72)';
                    trigger.style.borderColor = 'rgba(148,163,184,.32)';
                    trigger.style.boxShadow = 'none';
                    if (!tooltip.contains(event.relatedTarget)) hide();
                });
                trigger.addEventListener('focus', show);
                trigger.addEventListener('blur', hide);
                tooltip.addEventListener('mouseenter', show);
                tooltip.addEventListener('mouseleave', hide);
            });
            list.querySelectorAll('.github-batch-commit-input').forEach(input => input.addEventListener('input', () => {
                githubBatchCommitItems[Number(input.dataset.index)].message = input.value;
                updateGitHubBatchCommitAllButton();
                const action = list.querySelector(`.github-batch-commit-action[data-index="${input.dataset.index}"]`);
                if (action && !githubBatchCommitRunning) {
                    action.disabled = !input.value.trim() || !githubBatchCommitItems[Number(input.dataset.index)].files?.length;
                    action.style.opacity = action.disabled ? '.55' : '1';
                }
            }));
            list.querySelectorAll('.github-batch-commit-action').forEach(button => button.addEventListener('click', () => runGitHubBatchCommitAction(Number(button.dataset.index))));
            list.querySelectorAll('.github-batch-discard-action').forEach(button => button.addEventListener('click', () => discardGitHubBatchWorkspace(Number(button.dataset.index))));
            list.querySelectorAll('.github-batch-diff-action').forEach(button => button.addEventListener('click', event => {
                event.stopPropagation();
                const item = githubBatchCommitItems[Number(button.dataset.index)];
                if (item) openGitDiffModal('HEAD', '', item.projectName, item.files);
            }));
            updateGitHubBatchCommitAllButton();
        }

        async function discardGitHubBatchWorkspace(index) {
            if (githubBatchCommitRunning || !githubBatchCommitItems[index]) return;
            const item = githubBatchCommitItems[index];
            const password = await requestGitHubDiscardPassword(item);
            if (password === null) return;

            githubBatchCommitRunning = true;
            renderGitHubBatchCommitItems();
            setGitHubBatchCommitMessage(`Discarding changes in ${item.projectName}…`);
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(item.projectName)}/git/discard-files`, {
                    method:'POST', headers:{'Content-Type':'application/json'},
                    body:JSON.stringify({password, files:item.files})
                });
                const data = await response.json();
                if (!response.ok || data.error) throw new Error(data.error || 'Could not discard selected changes.');
                await refreshGitHubBatchProjectStatus(item.projectName);
                githubBatchCommitItems.splice(index, 1);
                renderGitHubBatchCommitItems();
                setGitHubBatchCommitMessage(githubBatchCommitItems.length
                    ? `Discarded changes in ${item.projectName}. ${githubBatchCommitItems.length} workspace${githubBatchCommitItems.length === 1 ? '' : 's'} remain.`
                    : `Discarded changes in ${item.projectName}. No workspace changes remain to review.`, '#34d399');
            } catch (error) {
                setGitHubBatchCommitMessage(error?.message || 'Could not discard selected changes.', '#f87171');
            } finally {
                githubBatchCommitRunning = false;
                renderGitHubBatchCommitItems();
            }
        }

        async function startGitHubBatchCommit() {
            if (githubBatchCommitRunning || githubProjectCheckRunning) {
                const status = document.getElementById('github-projects-message');
                status.style.display = 'block';
                status.style.color = '#fbbf24';
                status.textContent = 'Wait for the current GitHub project check to finish.';
                return;
            }
            const apiKey = localStorage.getItem('gemini-api-key') || '';
            const button = document.getElementById('github-projects-ai-commit-all');
            const setMainProgress = text => {
                const status = document.getElementById('github-projects-message');
                status.style.display = 'block';
                status.style.color = 'var(--text-secondary)';
                status.textContent = text;
            };
            githubBatchCommitRunning = true;
            button.disabled = true;
            button.style.cursor = 'wait';
            button.title = 'Checking all projects and preparing commit messages…';
            button.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="animation:spin .8s linear infinite" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.2-8.6"/></svg>';
            try {
                setMainProgress('Checking all GitHub projects for uncommitted changes…');
                const checked = await checkAllGitHubProjects();
                if (!checked) throw new Error('Could not complete the GitHub project check.');
                const projectsToInspect = (projects || []).filter(project => {
                    const status = githubProjectStatusByName.get(project.name);
                    return project.pathExists && /github\.com/i.test(project.gitRemote || '') && (Number(status?.dirtyCount) > 0 || status?.error);
                });
                if (!projectsToInspect.length) {
                    const message = document.getElementById('github-projects-message');
                    message.style.display = 'block';
                    message.style.color = '#34d399';
                    message.textContent = 'All checked GitHub projects have a clean working tree.';
                    return;
                }
                const apiModel = document.getElementById('github-projects-ai-model-select')?.value || localStorage.getItem('git-ai-commit-model') || localStorage.getItem('ai-model-gemini') || 'gemini-2.5-flash';
                button.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="animation:spin .8s linear infinite" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.2-8.6"/></svg>';
                button.title = 'Generating commit messages for changed projects…';
                githubBatchCommitItems = [];
                const inspectionErrors = [];
                for (let index = 0; index < projectsToInspect.length; index++) {
                    const project = projectsToInspect[index];
                    setMainProgress(`Checking changed files: ${project.name} (${index + 1}/${projectsToInspect.length})…`);
                    let files = [];
                    let fileStats = {};
                    let gitRoot = '';
                    let workspaceRelativePath = '';
                    try {
                        const filesResponse = await fetch(`/api/project/${encodeURIComponent(project.name)}/git/files`);
                        const filesData = await filesResponse.json();
                        if (!filesResponse.ok) throw new Error(filesData.error || 'Could not load changed files.');
                        const fileRecords = filesData.files || [];
                        files = fileRecords.map(file => file.path).filter(Boolean);
                        fileStats = Object.fromEntries(fileRecords.filter(file => file.path).map(file => [file.path, {
                            size:Number(file.size) || 0,
                            binary:!!file.binary,
                            insertions:Number(file.insertions) || 0,
                            deletions:Number(file.deletions) || 0
                        }]));
                        gitRoot = filesData.gitRoot || '';
                        workspaceRelativePath = filesData.workspaceRelativePath || '';
                    } catch (error) {
                        inspectionErrors.push(`${project.name}: ${error?.message || 'Could not load changed files.'}`);
                        continue;
                    }
                    if (!files.length) continue;
                    const item = {projectName:project.name, files, fileStats, gitRoot, workspaceRelativePath, insertions:0, deletions:0, message:'', state:'ready', detail:`${files.length} changed file${files.length === 1 ? '' : 's'}`};
                    githubBatchCommitItems.push(item);
                }
                const groupedWorkspaces = localStorage.getItem('github-group-workspaces') === 'true';
                if (groupedWorkspaces) {
                    // A nested workspace may not have its own GitHub remote saved. Discover
                    // every registered workspace that shares one of the checked repo roots.
                    const knownProjectNames = new Set(githubBatchCommitItems.map(item => item.projectName.toLowerCase()));
                    const seedRepoRoots = new Set(githubBatchCommitItems.map(item => (item.gitRoot || '').toLowerCase()).filter(Boolean));
                    for (const project of (projects || [])) {
                        if (knownProjectNames.has(String(project.name || '').toLowerCase())) continue;
                        try {
                            const response = await fetch(`/api/project/${encodeURIComponent(project.name)}/git/files`);
                            const data = await response.json();
                            if (!response.ok || !data.gitRoot || !seedRepoRoots.has(data.gitRoot.toLowerCase())) continue;
                            const fileRecords = data.files || [];
                            const files = fileRecords.map(file => file.path).filter(Boolean);
                            if (!files.length) continue;
                            githubBatchCommitItems.push({
                                projectName:project.name,
                                files,
                                fileStats:Object.fromEntries(fileRecords.filter(file => file.path).map(file => [file.path, {
                                    size:Number(file.size) || 0,
                                    binary:!!file.binary,
                                    insertions:Number(file.insertions) || 0,
                                    deletions:Number(file.deletions) || 0
                                }])),
                                gitRoot:data.gitRoot,
                                workspaceRelativePath:data.workspaceRelativePath || '',
                                insertions:0,
                                deletions:0,
                                message:'',
                                state:'ready',
                                detail:`${files.length} changed file${files.length === 1 ? '' : 's'}`
                            });
                            knownProjectNames.add(project.name.toLowerCase());
                        } catch (_) { /* Ignore workspaces that cannot be inspected. */ }
                    }
                }
                for (const item of githubBatchCommitItems) {
                    item.insertions = item.files.reduce((total, file) => total + (Number(item.fileStats?.[file]?.insertions) || 0), 0);
                    item.deletions = item.files.reduce((total, file) => total + (Number(item.fileStats?.[file]?.deletions) || 0), 0);
                }
                if (groupedWorkspaces) {
                    for (const item of githubBatchCommitItems) {
                        const ownPath = (item.workspaceRelativePath || '').replace(/\\/g, '/').replace(/^\.\/$|^\.$/, '').replace(/\/$/, '');
                        const nestedPaths = githubBatchCommitItems
                            .filter(other => other !== item && other.gitRoot === item.gitRoot)
                            .map(other => (other.workspaceRelativePath || '').replace(/\\/g, '/').replace(/^\.\/$|^\.$/, '').replace(/\/$/, ''))
                            .filter(path => path && path.length > ownPath.length && (!ownPath || path.startsWith(`${ownPath}/`)));
                        if (nestedPaths.length) {
                            item.files = item.files.filter(file => !nestedPaths.some(path => file.replace(/\\/g, '/').startsWith(`${path}/`)));
                            item.detail = `${item.files.length} changed file${item.files.length === 1 ? '' : 's'} in this workspace`;
                        }
                        item.insertions = item.files.reduce((total, file) => total + (Number(item.fileStats?.[file]?.insertions) || 0), 0);
                        item.deletions = item.files.reduce((total, file) => total + (Number(item.fileStats?.[file]?.deletions) || 0), 0);
                    }
                    githubBatchCommitItems = githubBatchCommitItems.filter(item => item.files.length);
                }
                if (!githubBatchCommitItems.length) {
                    const message = document.getElementById('github-projects-message');
                    message.style.display = 'block';
                    message.style.color = '#34d399';
                    message.textContent = 'All changed files belong to a more specific registered workspace; no parent-folder commits are needed.';
                    return;
                }
                for (let index = 0; index < githubBatchCommitItems.length; index++) {
                    const item = githubBatchCommitItems[index];
                    setMainProgress(`Generating commit message: ${item.projectName} (${index + 1}/${githubBatchCommitItems.length})…`);
                    try {
                        const suggestionResponse = await fetch(`/api/project/${encodeURIComponent(item.projectName)}/git/suggest-commit`, {
                            method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({api_key:apiKey, model:apiModel, files:item.files})
                        });
                        const suggestionData = await suggestionResponse.json();
                        if (!suggestionResponse.ok || suggestionData.error) throw new Error(suggestionData.error || 'AI suggestion failed.');
                        item.message = suggestionData.suggestion || '';
                    } catch (error) {
                        item.detail = `${item.detail} · Suggestion failed: ${error?.message || 'AI error'}`;
                    }
                }
                if (!githubBatchCommitItems.length) {
                    const message = document.getElementById('github-projects-message');
                    message.style.display = 'block';
                    message.style.color = inspectionErrors.length ? '#fbbf24' : '#34d399';
                    message.textContent = inspectionErrors.length ? `Could not inspect changes: ${inspectionErrors.join('; ')}` : 'All checked GitHub projects have a clean working tree.';
                    return;
                }
                if (groupedWorkspaces) {
                    const normalizedWorkspacePath = item => (item.workspaceRelativePath || '').replace(/\\/g, '/').replace(/^\.\/$|^\.$/, '').replace(/\/$/, '');
                    githubBatchCommitItems.sort((a, b) => {
                        const repoOrder = (a.gitRoot || a.projectName).localeCompare(b.gitRoot || b.projectName);
                        if (repoOrder) return repoOrder;
                        const pathA = normalizedWorkspacePath(a);
                        const pathB = normalizedWorkspacePath(b);
                        const depthA = pathA ? pathA.split('/').length : 0;
                        const depthB = pathB ? pathB.split('/').length : 0;
                        return depthB - depthA || pathA.localeCompare(pathB);
                    });
                }
                renderGitHubBatchCommitItems();
                document.getElementById('github-batch-commit-modal').classList.add('show');
                setGitHubBatchCommitMessage('Review each message before committing and pushing.', 'var(--text-secondary)');
                setMainProgress(`Prepared ${githubBatchCommitItems.length} changed project${githubBatchCommitItems.length === 1 ? '' : 's'} for review.`);
            } catch (error) {
                setMainProgress(error?.message || 'Could not prepare batch commits.');
                document.getElementById('github-projects-message').style.color = '#f87171';
            } finally {
                githubBatchCommitRunning = false;
                button.disabled = false;
                button.style.cursor = 'pointer';
                button.title = 'Check projects, generate commit messages, then commit and push selected projects';
                button.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z"/><path d="m19 14 1.2 2.8L23 18l-2.8 1.2L19 22l-1.2-2.8L15 18l2.8-1.2L19 14z"/></svg>';
                if (document.getElementById('github-batch-commit-modal').classList.contains('show')) renderGitHubBatchCommitItems();
            }
        }

        async function refreshGitHubBatchProjectStatus(projectName) {
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(projectName)}/git/sync-remote`, {
                    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({action:'status'})
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not refresh project status.');
                const filesText = data.dirtyCount ? `${data.dirtyCount} file${data.dirtyCount === 1 ? '' : 's'} changed` : 'Working tree clean';
                const remoteParts = [];
                if (data.ahead) remoteParts.push(`${data.ahead} to push`);
                if (data.behind) remoteParts.push(`${data.behind} to pull`);
                const remoteText = !data.remoteBranchExists ? `${data.ahead || 0} commit${Number(data.ahead) === 1 ? '' : 's'} to push · remote branch missing` : remoteParts.join(' · ');
                githubProjectStatusByName.set(projectName, {...data, filesText, remoteText, checkedAt:Date.now(), hasChanges:!!(data.dirtyCount || data.ahead || data.behind || !data.remoteBranchExists), text:`${filesText}${remoteText ? ` · ${remoteText}` : ''}`});
                saveProjectCheckResults('github-project-check-results-v1', githubProjectStatusByName);
                updateProjectChangeBadges();
                renderGitHubProjectsModal();
            } catch (_) { /* The commit result remains visible in the batch popup. */ }
        }

        async function performGitHubBatchCommitAction(index) {
            const item = githubBatchCommitItems[index];
            if (!item) return;
            const retryingPush = item.state === 'push-failed';
            try {
                if (retryingPush) {
                    item.state = 'committing';
                    item.detail = 'Retrying push…';
                    renderGitHubBatchCommitItems();
                    const response = await fetch(`/api/project/${encodeURIComponent(item.projectName)}/git/push`, {method:'POST', headers:{'Content-Type':'application/json'}});
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error || 'Push failed.');
                    item.state = 'done';
                    item.detail = 'Committed and pushed ✓';
                    await refreshGitHubBatchProjectStatus(item.projectName);
                    return;
                }
                const message = item.message.trim();
                if (!item.files.length || !message) return;
                item.state = 'committing';
                item.detail = 'Committing and pushing…';
                renderGitHubBatchCommitItems();
                const response = await fetch(`/api/project/${encodeURIComponent(item.projectName)}/git/commit`, {
                    method:'POST', headers:{'Content-Type':'application/json'},
                    body:JSON.stringify({message, add_all:true, push:true, files:item.files, only_files:localStorage.getItem('github-group-workspaces') === 'true'})
                });
                const data = await response.json();
                if (!response.ok || data.error) throw new Error(data.error || 'Commit failed.');
                item.state = data.push_error ? 'push-failed' : 'done';
                item.detail = data.push_error ? `Committed; push failed: ${data.push_error}` : 'Committed and pushed ✓';
                await refreshGitHubBatchProjectStatus(item.projectName);
            } catch (error) {
                item.state = retryingPush ? 'push-failed' : 'error';
                item.detail = error?.message || 'Commit or push failed.';
            }
            renderGitHubBatchCommitItems();
        }

        async function runGitHubBatchCommitAction(index) {
            if (githubBatchCommitRunning || !githubBatchCommitItems[index]) return;
            githubBatchCommitRunning = true;
            try {
                await performGitHubBatchCommitAction(index);
            } finally {
                githubBatchCommitRunning = false;
                renderGitHubBatchCommitItems();
                const pending = githubBatchCommitItems.filter(project => ['ready', 'push-failed'].includes(project.state) && project.files?.length && (project.state === 'push-failed' || project.message?.trim())).length;
                setGitHubBatchCommitMessage(pending ? `${pending} project${pending === 1 ? '' : 's'} still ready to commit or push.` : 'Batch actions finished.', pending ? 'var(--text-secondary)' : '#34d399');
            }
        }

        async function commitAllGitHubBatchProjects() {
            if (githubBatchCommitRunning) return;
            githubBatchCommitRunning = true;
            renderGitHubBatchCommitItems();
            try {
                for (let index = 0; index < githubBatchCommitItems.length; index++) {
                    const item = githubBatchCommitItems[index];
                    if (!item.files?.length || (item.state !== 'push-failed' && (!['ready'].includes(item.state) || !item.message?.trim()))) continue;
                    setGitHubBatchCommitMessage(`Committing and pushing ${item.projectName} (${index + 1}/${githubBatchCommitItems.length})…`);
                    await performGitHubBatchCommitAction(index);
                }
                const pending = githubBatchCommitItems.filter(item => ['ready', 'push-failed'].includes(item.state) && item.files?.length && (item.state === 'push-failed' || item.message?.trim())).length;
                setGitHubBatchCommitMessage(pending ? `${pending} project${pending === 1 ? '' : 's'} still ready to commit or push.` : 'Batch actions finished.', pending ? 'var(--text-secondary)' : '#34d399');
            } finally {
                githubBatchCommitRunning = false;
                renderGitHubBatchCommitItems();
            }
        }

        function githubProjectActionStyle(color) {
            return `width:34px;height:29px;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;padding:0;border:1px solid ${color}66;border-radius:6px;background:${color}12;color:${color};cursor:pointer;`;
        }

        async function checkAllGitHubProjects(options = {}) {
            const linked = (projects || []).filter(project => /github\.com/i.test(project.gitRemote || ''));
            const checkButton = document.getElementById('github-projects-check-all');
            const message = document.getElementById('github-projects-message');
            if (!linked.length || githubProjectCheckRunning) return false;
            githubProjectCheckRunning = true;
            refreshProjectAutoCheckCountdowns();
            checkButton.disabled = true;
            checkButton.style.cursor = 'wait';
            checkButton.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="animation:spin .8s linear infinite" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.2-8.6"/></svg>';
            message.style.display = 'block';
            message.style.color = 'var(--text-secondary)';
            message.textContent = `Checking ${linked.length} GitHub project${linked.length === 1 ? '' : 's'}…`;
            linked.forEach(project => githubProjectStatusByName.set(project.name, { text: 'Queued', filesText: 'Queued', hasChanges: false }));
            renderGitHubProjectsModal();
            const failed = [];
            let completed = 0, nextIndex = 0;
            const worker = async () => {
                while (nextIndex < linked.length) {
                    const index = nextIndex++, project = linked[index];
                    githubProjectStatusByName.set(project.name, { text: 'Checking…', filesText: 'Checking…', hasChanges: false });
                    message.textContent = `Checking ${project.name} (${completed + 1}/${linked.length})…`;
                    renderGitHubProjectsModal(); message.style.display = 'block'; message.style.color = 'var(--text-secondary)';
                    try {
                        const response = await fetch(`/api/project/${encodeURIComponent(project.name)}/git/sync-remote`, {
                            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'status' })
                        });
                        const data = await response.json();
                        if (!response.ok) throw new Error(data.error || 'Git status check failed.');
                        const checkedAt = Date.now();
                        const filesText = data.dirtyCount
                            ? `${data.dirtyCount} file${data.dirtyCount === 1 ? '' : 's'} changed`
                            : 'Working tree clean';
                        let remoteText = '';
                        if (!data.remoteBranchExists) remoteText = `${data.ahead} commit${data.ahead === 1 ? '' : 's'} to push · remote branch missing`;
                        else {
                            const remoteParts = [];
                            if (data.ahead) remoteParts.push(`${data.ahead} to push`);
                            if (data.behind) remoteParts.push(`${data.behind} to pull`);
                            remoteText = remoteParts.join(' · ');
                        }
                        githubProjectStatusByName.set(project.name, {
                            filesText, dirtyCount: data.dirtyCount, insertions: data.insertions, deletions: data.deletions,
                            remoteText, remoteBranchExists: data.remoteBranchExists, ahead: data.ahead, behind: data.behind, checkedAt,
                            hasChanges: !!(data.dirtyCount || data.ahead || data.behind || data.remoteBranchExists === false),
                            text: `${filesText}${remoteText ? ` · ${remoteText}` : ''}`
                        });
                    } catch (error) {
                        const errorText = error?.message || 'Git status check failed.';
                        githubProjectStatusByName.set(project.name, { text: errorText, filesText: errorText, error: true, hasChanges: true, checkedAt: Date.now() });
                        failed.push(project.name);
                    }
                    saveProjectCheckResults('github-project-check-results-v1', githubProjectStatusByName);
                    completed++; renderGitHubProjectsModal(); message.style.display = 'block'; message.style.color = 'var(--text-secondary)'; updateProjectChangeBadges();
                    message.textContent = `Checked ${completed} of ${linked.length} GitHub projects…`;
                }
            };
            const concurrency = !options.automatic && localStorage.getItem('github-manual-check-all') === 'true'
                ? linked.length
                : getProjectCheckConcurrency('github', linked.length);
            try { await Promise.all(Array.from({length:concurrency}, worker)); }
            finally { githubProjectCheckRunning = false; refreshProjectAutoCheckCountdowns(); }
            checkButton.disabled = false;
            checkButton.style.cursor = 'pointer';
            checkButton.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7.2"/><path d="m7.7 10.5 1.9 1.9 3.8-4"/><path d="m16 16 4.5 4.5"/></svg>';
            updateProjectChangeBadges();
            const withChanges = [...githubProjectStatusByName.values()].filter(s => s.hasChanges && !s.error).length;
            const changesSuffix = withChanges
                ? ` · <span style="color:#fbbf24;font-weight:600;">${withChanges} project${withChanges === 1 ? '' : 's'} with changes</span>`
                : ` · <span style="color:#34d399;">all clean</span>`;
            message.style.display = 'block';
            message.style.color = failed.length ? '#fbbf24' : '#34d399';
            message.innerHTML = failed.length
                ? `Checked ${linked.length - failed.length} of ${linked.length}; failed: ${failed.join(', ')}.${changesSuffix}`
                : `Checked all ${linked.length} GitHub project${linked.length === 1 ? '' : 's'}${changesSuffix}.`;
            return true;
        }

        async function runGitHubProjectAction(button) {
            const name = button.dataset.project;
            const action = button.dataset.action;
            const message = document.getElementById('github-projects-message');
            const row = button.closest('div[style*="border:1px solid"]');
            const buttons = row ? row.querySelectorAll('button') : [button];
            buttons.forEach(item => { item.disabled = true; });
            const actionLabel = action === 'clone' ? 'Clone' : action === 'fetch' ? 'Fetch' : action === 'push' ? 'Push' : 'Pull';
            button.title = `${actionLabel}ing…`;
            button.setAttribute('aria-label', `${actionLabel}ing…`);
            message.style.display = 'block';
            message.style.color = 'var(--text-secondary)';
            message.textContent = `${action[0].toUpperCase()}${action.slice(1)} ${name}…`;
            try {
                const response = action === 'push'
                    ? await fetch(`/api/project/${encodeURIComponent(name)}/git/push`, {method:'POST', headers:{'Content-Type':'application/json'}})
                    : await fetch(`/api/project/${encodeURIComponent(name)}/git/sync-remote`, {
                        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action })
                    });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Git operation failed.');
                projects = await (await fetch('/api/projects')).json();
                handleSearch();
                let pushStatusRefreshFailed = false;
                if (action === 'push') {
                    const statusResponse = await fetch(`/api/project/${encodeURIComponent(name)}/git/sync-remote`, {
                        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({action:'status'})
                    });
                    const statusData = await statusResponse.json();
                    if (!statusResponse.ok) {
                        githubProjectStatusByName.delete(name);
                        pushStatusRefreshFailed = true;
                    } else {
                        const filesText = statusData.dirtyCount
                            ? `${statusData.dirtyCount} file${statusData.dirtyCount === 1 ? '' : 's'} changed`
                            : 'Working tree clean';
                        const remoteParts = [];
                        if (statusData.ahead) remoteParts.push(`${statusData.ahead} to push`);
                        if (statusData.behind) remoteParts.push(`${statusData.behind} to pull`);
                        const remoteText = !statusData.remoteBranchExists
                            ? `${statusData.ahead} commit${statusData.ahead === 1 ? '' : 's'} to push · remote branch missing`
                            : remoteParts.join(' · ');
                        githubProjectStatusByName.set(name, {
                            ...statusData, filesText, remoteText, checkedAt:Date.now(),
                            hasChanges:!!(statusData.dirtyCount || statusData.ahead || statusData.behind || !statusData.remoteBranchExists),
                            text:`${filesText}${remoteText ? ` · ${remoteText}` : ''}`
                        });
                    }
                } else githubProjectStatusByName.delete(name);
                renderGitHubProjectsModal();
                updateProjectChangeBadges();
                message.style.display = 'block';
                message.style.color = pushStatusRefreshFailed ? '#fbbf24' : '#34d399';
                message.textContent = pushStatusRefreshFailed
                    ? `Push completed for ${name}, but its status could not be refreshed. Run Check all to update it.`
                    : `${action[0].toUpperCase()}${action.slice(1)} completed for ${name}.`;
            } catch (err) {
                message.style.display = 'block';
                message.style.color = '#f87171';
                message.textContent = err.message || `Could not ${action} ${name}.`;
                buttons.forEach(item => { item.disabled = false; });
                button.title = actionLabel;
                button.setAttribute('aria-label', actionLabel);
            }
        }

        async function syncWorkspaceGitRemote(projectName, button, options = {}) {
            if (!projectName) return false;
            const originalMarkup = button?.innerHTML || '';
            if (button) {
                button.disabled = true;
                button.innerHTML = options.iconOnly
                    ? '<span class="git-remote-spinner" aria-hidden="true"></span>'
                    : '<span class="git-remote-spinner"></span><span>Working…</span>';
            }
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(projectName)}/git/sync-remote`, { method: 'POST' });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Git operation failed.');
                projects = await (await fetch('/api/projects')).json();
                handleSearch();
                if (!options.quiet) alert(data.status === 'cloned' ? `Workspace restored at ${data.path}` : `Fetched remote changes for ${projectName}.`);
                return true;
            } catch (err) {
                if (typeof options.onError === 'function') options.onError(err.message || 'Could not fetch or restore this workspace.');
                else if (!options.quiet) alert(err.message || 'Could not fetch or restore this workspace.');
                return false;
            } finally {
                if (button && button.isConnected) { button.disabled = false; button.innerHTML = originalMarkup; }
            }
        }

        async function handleSaveTheme(event) {
            event.preventDefault();
            if (!contextProject) return;

            const newName = document.getElementById('theme-proj-name').value.trim();
            const newPath = document.getElementById('theme-proj-path').value.trim();
            const newAndroidPath = document.getElementById('theme-proj-android-path').value.trim();
            
            if (!newName || (!newPath && !newAndroidPath)) {
                alert("Workspace name and at least one folder path are required");
                return;
            }

            const bg = document.getElementById('theme-bg').value;
            const fg = document.getElementById('theme-fg').value;
            const cursor = document.getElementById('theme-cursor').value;
            const borderColor = document.getElementById('theme-border').value;
            
            const scrollbarColor = document.getElementById('theme-scrollbar').value;
            const scrollbarIdleColor = document.getElementById('theme-scrollbar-idle').value;
            
            const cardBg = document.getElementById('card-bg').value;
            const cardFg = document.getElementById('card-fg').value;
            const cardPath = document.getElementById('card-path').value;
            const cardAccent = document.getElementById('card-accent').value;

            const theme = {
                background: bg,
                foreground: fg,
                cursor: cursor,
                borderColor: borderColor,
                scrollbarColor: scrollbarColor,
                scrollbarIdleColor: scrollbarIdleColor
            };
            const cardTheme = {
                bgColor: cardBg,
                textColor: cardFg,
                pathColor: cardPath,
                accentColor: cardAccent
            };

            const newCategory = document.getElementById('theme-proj-category').value.trim();

            try {
                const response = await fetch('/api/projects/customize', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        originalName: contextProject.name,
                        name: newName,
                        path: newPath,
                        androidPath: newAndroidPath,
                        category: newCategory,
                        gitRemote: document.getElementById('theme-proj-git-remote').value.trim(),
                        hideGitInit: document.getElementById('theme-proj-hide-git-init').checked,
                        theme: theme,
                        cardTheme: cardTheme
                    })
                });

                if (response.ok) {
                    const originalName = contextProject.name;
                    const originalPath = contextProject.path;
                    projects = await response.json();
                    
                    let order = projects.map(p => p.name);
                    if (originalName !== newName) {
                        const orderStr = localStorage.getItem('workspaces-order');
                        if (orderStr) {
                            try {
                                let localOrder = JSON.parse(orderStr);
                                const idx = localOrder.indexOf(originalName);
                                if (idx !== -1) {
                                    localOrder[idx] = newName;
                                    localStorage.setItem('workspaces-order', JSON.stringify(localOrder));
                                }
                            } catch(e) {}
                        }
                    }
                    sortProjectsByCustomOrder();
                    
                    closeThemeModal();
                    
                    if (activeProject === originalName) {
                        const nameChanged = originalName.toLowerCase().trim() !== newName.toLowerCase().trim();
                        
                        const normalizeP = (p) => {
                            if (!p) return "";
                            let normalized = p.replace(/\\/g, '/').trim();
                            if (normalized.endsWith('/')) {
                                normalized = normalized.slice(0, -1);
                            }
                            return normalized.toLowerCase();
                        };
                        const pathChanged = normalizeP(originalPath) !== normalizeP(newPath);
                        
                        if (nameChanged || pathChanged) {
                            activeProject = newName;
                            localStorage.setItem('active-project', newName);
                            initTerminal(newName, theme);
                        } else {
                            terminalPanes.forEach(pane => {
                                pane.term.options.theme = getTerminalTheme(theme);
                                pane.element.style.borderColor = theme.borderColor;
                                if (theme.scrollbarColor) {
                                    pane.element.style.setProperty('--terminal-scrollbar-color', theme.scrollbarColor);
                                    pane.element.style.setProperty('--terminal-scrollbar-color-hover', theme.scrollbarColor);
                                }
                                if (theme.scrollbarIdleColor) {
                                    pane.element.style.setProperty('--terminal-scrollbar-idle-color', theme.scrollbarIdleColor);
                                }
                            });
                        }
                    }
                    handleSearch();
                } else {
                    const errData = await response.json();
                    alert(errData.error || "Failed to update project settings");
                }
            } catch (err) {
                console.error("Error saving theme:", err);
            }
        }

        async function resetThemeToDefault() {
            if (!contextProject) return;
            
            const defaultTheme = {
                background: '#000000',
                foreground: '#d1d5db',
                cursor: '#3b82f6',
                borderColor: '#232c3d'
            };
            const defaultCardTheme = {
                bgColor: '#161c26',
                textColor: '#f1f5f9',
                pathColor: '#94a3b8',
                accentColor: '#2563eb'
            };

            try {
                const response = await fetch('/api/projects/customize', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        originalName: contextProject.name,
                        name: contextProject.name,
                        path: contextProject.path,
                        theme: defaultTheme,
                        cardTheme: defaultCardTheme
                    })
                });

                if (response.ok) {
                    projects = await response.json();
                    closeThemeModal();

                    if (activeProject === contextProject.name) {
                        terminalPanes.forEach(pane => {
                            pane.term.options.theme = defaultTheme;
                            pane.element.style.borderColor = defaultTheme.borderColor;
                        });
                    }
                    handleSearch();
                }
            } catch (err) {
                console.error("Error resetting theme:", err);
            }
        }
        
        // Randomize card button styling colors
        function randomizeCardColors() {
            const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
            const hslToHex = (h, s, l) => {
                l /= 100;
                const a = s * Math.min(l, 1 - l) / 100;
                const f = n => {
                    const k = (n + h / 30) % 12;
                    const color = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
                    return Math.round(255 * color).toString(16).padStart(2, '0');
                };
                return `#${f(0)}${f(8)}${f(4)}`;
            };
            
            const h = rand(0, 360);
            const bg = hslToHex(h, rand(20, 35), rand(8, 14)); // Harmonized dark background
            const fg = hslToHex((h + 180) % 360, rand(10, 15), rand(85, 95)); // Light contrasting text
            const pathColor = hslToHex(h, rand(10, 15), rand(50, 65)); // Muted path color
            const accent = hslToHex(h, rand(75, 100), rand(45, 60)); // Vibrant accent
            
            document.getElementById('card-bg').value = bg;
            document.getElementById('card-fg').value = fg;
            document.getElementById('card-path').value = pathColor;
            document.getElementById('card-accent').value = accent;
        }

        // Randomize console theme colors
        function randomizeTerminalColors() {
            const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
            const hslToHex = (h, s, l) => {
                l /= 100;
                const a = s * Math.min(l, 1 - l) / 100;
                const f = n => {
                    const k = (n + h / 30) % 12;
                    const color = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
                    return Math.round(255 * color).toString(16).padStart(2, '0');
                };
                return `#${f(0)}${f(8)}${f(4)}`;
            };
            
            const h = rand(0, 360);
            const bg = hslToHex(h, rand(20, 40), rand(3, 7)); // Rich dark background
            const fg = hslToHex(h, rand(10, 20), rand(75, 88)); // Soft clear text
            const cursor = hslToHex((h + rand(120, 240)) % 360, rand(80, 100), rand(50, 65)); // Vibrant accent cursor
            const border = hslToHex(h, rand(30, 50), rand(15, 25)); // Harmonized border color
            
            document.getElementById('theme-bg').value = bg;
            document.getElementById('theme-fg').value = fg;
            document.getElementById('theme-cursor').value = cursor;
            document.getElementById('theme-border').value = border;
        }

        // Copy style from another workspace
        function handleCopyStyle(sourceProjectName) {
            if (!sourceProjectName) return;
            const source = projects.find(p => p.name === sourceProjectName);
            if (source) {
                // Copy card button style
                const cardTheme = source.cardTheme || {
                    bgColor: '#161c26',
                    textColor: '#f1f5f9',
                    pathColor: '#94a3b8',
                    accentColor: '#2563eb'
                };
                document.getElementById('card-bg').value = cardTheme.bgColor;
                document.getElementById('card-fg').value = cardTheme.textColor;
                document.getElementById('card-path').value = cardTheme.pathColor || '#94a3b8';
                document.getElementById('card-accent').value = cardTheme.accentColor;

                const consoleTheme = source.theme || {
                    background: '#000000',
                    foreground: '#d1d5db',
                    cursor: '#3b82f6',
                    borderColor: '#232c3d'
                };
                document.getElementById('theme-bg').value = consoleTheme.background;
                document.getElementById('theme-fg').value = consoleTheme.foreground;
                document.getElementById('theme-cursor').value = consoleTheme.cursor;
                document.getElementById('theme-border').value = consoleTheme.borderColor || '#232c3d';
            }
            // Reset dropdown select index
            document.getElementById('copy-style-select').value = '';
        }

        // Determine drop insertion position relative to sibling elements
        function getDragAfterElement(container, y) {
            const draggableElements = [...container.querySelectorAll('.project-card:not(.dragging), [data-project-drag-row="true"]:not(.dragging)')];
            
            return draggableElements.reduce((closest, child) => {
                const box = child.getBoundingClientRect();
                const offset = y - box.top - box.height / 2;
                if (offset < 0 && offset > closest.offset) {
                    return { offset: offset, element: child };
                } else {
                    return closest;
                }
            }, { offset: Number.NEGATIVE_INFINITY }).element;
        }

        // Save reordered projects array order to projects.json config
        async function saveProjectsOrder(sourceContainerId = 'project-list-container') {
            const container = document.getElementById(sourceContainerId);
            if (!container) return;
            const rows = sourceContainerId === 'workspace-selector-options-list'
                ? [...container.querySelectorAll('[data-project-drag-row="true"]')]
                : [...container.querySelectorAll('.project-card')];
            const visibleNames = rows.map(row => row.dataset.name || row.dataset.projectName).filter(Boolean);
            if (visibleNames.length === 0) return;

            const visibleNameSet = new Set(visibleNames);
            const visibleOrder = [...visibleNames];
            let newNames = projects.map(project =>
                visibleNameSet.has(project.name) ? visibleOrder.shift() : project.name
            );
            // Manual reordering applies to every workspace, including locked ones.
            
            // Sync local projects array sorting
            const reordered = [];
            newNames.forEach(name => {
                const p = projects.find(proj => proj.name === name);
                if (p) reordered.push(p);
            });
            projects = reordered;
            
            // Also store workspace order in local storage for custom sorting
            localStorage.setItem('workspaces-order', JSON.stringify(newNames));

            try {
                await fetch('/api/projects/reorder', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ names: newNames })
                });
            } catch (err) {
                console.error("Failed to save reordered list:", err);
            }
        }

        function keepLockedWorkspaceSlots(proposedNames, currentNames = projects.map(project => project.name)) {
            const result = [...proposedNames];
            projects.filter(project => project.orderLocked).forEach(project => {
                const fixedIndex = currentNames.indexOf(project.name);
                const movedIndex = result.indexOf(project.name);
                if (fixedIndex < 0 || movedIndex < 0 || fixedIndex === movedIndex) return;
                result.splice(movedIndex, 1);
                result.splice(Math.min(fixedIndex, result.length), 0, project.name);
            });
            return result;
        }

        async function moveWorkspaceToIndex(projectName, index) {
            const currentNames = projects.map(project => project.name);
            const from = currentNames.indexOf(projectName);
            if (from < 0) return;
            const target = Math.max(0, Math.min(currentNames.length - 1, index));
            const next = [...currentNames];
            next.splice(from, 1);
            next.splice(target, 0, projectName);
            await persistWorkspaceOrder(next);
        }

        async function persistWorkspaceOrder(names) {
            try {
                const response = await fetch('/api/projects/reorder', {
                    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({names})
                });
                if (!response.ok) throw new Error('Could not save workspace order.');
                projects = await response.json();
                localStorage.setItem('workspaces-order', JSON.stringify(projects.map(project => project.name)));
                renderSidebar(document.getElementById('search-input')?.value.toLowerCase().trim() || '');
                updateWorkspaceSelectorDropdown(document.getElementById('workspace-dropdown-search')?.value.toLowerCase().trim() || '');
            } catch (error) { console.error('Failed to save workspace order:', error); }
        }

        async function setWorkspaceOrderLocked(project) {
            const response = await fetch(`/api/projects/${encodeURIComponent(project.name)}/order-lock`, {
                method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({locked: !project.orderLocked})
            });
            if (!response.ok) return;
            projects = await response.json();
            renderSidebar(document.getElementById('search-input')?.value.toLowerCase().trim() || '');
            updateWorkspaceSelectorDropdown(document.getElementById('workspace-dropdown-search')?.value.toLowerCase().trim() || '');
        }

        let appRestartInProgress = false;

        function setRestartProgress(percent, title, detail, state) {
            document.documentElement.classList.add('show-restart-progress');
            const titleEl = document.getElementById('restart-progress-title');
            const detailEl = document.getElementById('restart-progress-detail');
            const stateEl = document.getElementById('restart-progress-state-text');
            const fillEl = document.getElementById('restart-progress-fill');
            const trackEl = document.getElementById('restart-progress-track');
            const markEl = document.getElementById('restart-progress-mark');
            if (titleEl) titleEl.textContent = title;
            if (detailEl) detailEl.textContent = detail;
            if (stateEl) stateEl.textContent = state;
            const clampedPct = Math.max(0, Math.min(100, percent));
            if (fillEl) fillEl.style.width = `${clampedPct}%`;
            if (trackEl) trackEl.setAttribute('aria-valuenow', String(clampedPct));
            if (markEl && !markEl.dataset.locked) {
                markEl.textContent = `${clampedPct}%`;
                markEl.style.left = `${clampedPct}%`;
            }
        }

        function showRestartFailure(message) {
            appRestartInProgress = false;
            document.getElementById('restart-progress-title').textContent = 'Restart is taking longer than expected';
            document.getElementById('restart-progress-detail').textContent = 'The dashboard could not confirm that the app finished starting.';
            document.getElementById('restart-progress-state-text').textContent = 'Waiting stopped';
            document.getElementById('restart-progress-dot').style.background = '#f87171';
            document.getElementById('restart-progress-fill').style.background = '#ef4444';
            const mark = document.getElementById('restart-progress-mark');
            mark.style.color = '#f87171';
            mark.style.borderColor = 'rgba(248,113,113,.45)';
            mark.style.background = 'rgba(239,68,68,.14)';
            mark.dataset.locked = 'true';
            mark.textContent = '!';
            const error = document.getElementById('restart-progress-error');
            error.textContent = message;
            error.style.display = 'block';
            document.getElementById('restart-progress-retry').style.display = 'inline-block';
        }

        async function waitForServerAndReload() {
            const startedAt = Date.now();
            let serverWentOffline = false;
            setRestartProgress(42, 'Restarting Terminal TUI', 'Waiting for the current server process to stop…', 'Restart requested');
            while (Date.now() - startedAt < 60000) {
                await new Promise(resolve => setTimeout(resolve, 500));
                const controller = new AbortController();
                const timeout = setTimeout(() => controller.abort(), 3000);
                try {
                    const response = await fetch('/api/projects?refresh=true', { cache: 'no-store', signal: controller.signal });
                    if (!response.ok) {
                        serverWentOffline = true;
                    } else {
                        const data = await response.json();
                        if (Array.isArray(data) && (serverWentOffline || Date.now() - startedAt >= 2500)) {
                            setRestartProgress(88, 'App is back online', 'The server is responding. Loading the workspace dashboard…', 'Server ready');
                            try { sessionStorage.setItem('terminal-tui-restart-progress', '1'); } catch (_) {}
                            await new Promise(resolve => setTimeout(resolve, 700));
                            window.location.reload();
                            return;
                        }
                    }
                } catch (err) {
                    serverWentOffline = true;
                } finally {
                    clearTimeout(timeout);
                }
                if (serverWentOffline) {
                    setRestartProgress(64, 'Starting the app', 'The server stopped. Waiting for the workspace API to become ready…', 'Server starting');
                } else {
                    setRestartProgress(42, 'Restarting Terminal TUI', 'Waiting for the current server process to stop…', 'Restart requested');
                }
            }
            showRestartFailure('The server has not responded within 60 seconds. Check the app process, then choose Retry restart.');
        }

        function completeRestartProgress() {
            let isRestartReload = false;
            try { isRestartReload = sessionStorage.getItem('terminal-tui-restart-progress') === '1'; } catch (_) {}
            if (!isRestartReload) return;
            setRestartProgress(100, 'Terminal TUI is ready', 'The server and workspace dashboard have finished loading.', 'Startup complete');
            document.getElementById('restart-progress-dot').style.background = '#34d399';
            document.getElementById('restart-progress-fill').style.background = 'linear-gradient(90deg,#10b981,#34d399)';
            const mark = document.getElementById('restart-progress-mark');
            mark.style.color = '#34d399';
            mark.style.borderColor = 'rgba(52,211,153,.45)';
            mark.style.background = 'rgba(16,185,129,.14)';
            mark.dataset.locked = 'true';
            mark.textContent = '✓';
            setTimeout(() => {
                document.documentElement.classList.remove('show-restart-progress');
                try { sessionStorage.removeItem('terminal-tui-restart-progress'); } catch (_) {}
            }, 1200);
        }

