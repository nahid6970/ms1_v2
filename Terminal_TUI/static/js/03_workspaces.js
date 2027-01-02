        async function deleteAgentSession(agent, sessionId, sessionPath = '') {
            const session = findAgentSavedSession(agent, sessionId, sessionPath);
            if (!session) return;
            const agentNames = { codex: 'Codex', pi: 'Pi', kiro: 'Kiro CLI', antigravity: 'Antigravity CLI', freebuff: 'Freebuff' };
            const linkedNote = session.conversationId
                ? '\n\nThis removes only this agent session. Other sessions in the linked conversation will remain.'
                : '';
            if (!confirm(`Permanently delete this saved ${agentNames[agent] || agent} session?${linkedNote}\n\nClose it in its agent first if it is still running. This cannot be undone.`)) return;
            try {
                const response = await fetch('/api/agent/session', {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        project: activeProject,
                        agent,
                        sessionId,
                        sessionPath: session.sessionPath,
                        allowAll: typeof agentSessionShowAll !== 'undefined' && agentSessionShowAll,
                    }),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not delete the saved session.');
                selectedAgentSessionKeys.delete(agentSessionSelectionKey(session));
                agentSavedSessions = agentSavedSessions.filter(item => !(item.agent === agent && item.sessionId === sessionId && item.sessionPath === session.sessionPath));
                try {
                    const refreshUrl = typeof agentSessionsApiUrl === 'function'
                        ? agentSessionsApiUrl(activeProject)
                        : `/api/agent/sessions?project=${encodeURIComponent(activeProject)}`;
                    const refreshResponse = await fetch(refreshUrl);
                    if (refreshResponse.ok) {
                        const refreshed = await refreshResponse.json();
                        agentSavedSessions = refreshed.sessions || agentSavedSessions;
                    }
                } catch (refreshError) {}
                const count = document.getElementById('agent-session-picker-count');
                if (count) {
                    count.textContent = typeof agentSessionCountLabel === 'function'
                        ? agentSessionCountLabel(agentSavedSessions.length)
                        : `${agentSavedSessions.length} saved ${agentSavedSessions.length === 1 ? 'session' : 'sessions'} in this workspace`;
                }
                filterAgentSessions();
            } catch (error) {
                const msg = String(error.message || error);
                if (typeof showAgentSessionErrorModal === 'function') {
                    showAgentSessionErrorModal({
                        title: 'Could not delete saved session',
                        note: /WinError 32|WinError 33|still open by another process/i.test(msg)
                            ? 'Windows reports that a conversation file is still open by another process. Wait for the handle to be released, then try again.'
                            : '',
                        failures: [{
                            agent,
                            sessionId,
                            sessionPath: session.sessionPath || sessionPath || '',
                            title: session.title || sessionId,
                            message: msg,
                        }],
                        agentNames,
                    });
                } else {
                    alert(msg);
                }
            }
        }

        let agentHandoffSource = null;

        let codexAccountContinueSource = null;

        function openCodexAccountContinueModal(sessionPath) {
            const source = agentSavedSessions.find(item => item.agent === 'codex' && item.sessionPath === sessionPath);
            if (!source || !activeProject) return;
            codexAccountContinueSource = source;
            const select = document.getElementById('codex-account-continue-target');
            const error = document.getElementById('codex-account-continue-error');
            const start = document.getElementById('codex-account-continue-start');
            const normalizeHome = home => String(home || '').replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase();
            const sourceHome = normalizeHome(source.codexHome);
            const profiles = [
                { id: '', name: 'Default account', home: codexDefaultHome },
                ...codexUsageAccounts.map(account => ({ id: account.id, name: account.name, home: account.codexHome })),
            ].filter(profile => profile.id !== (source.codexAccountId || '') && normalizeHome(profile.home) !== sourceHome);
            select.innerHTML = profiles.map(profile => `<option value="${escapeHtml(profile.id)}">${escapeHtml(profile.name)}</option>`).join('');
            document.getElementById('codex-account-continue-source').textContent = `${source.title || 'Untitled chat'} · currently using ${source.codexAccountName || 'Default'}`;
            document.getElementById('codex-account-continue-note').value = '';
            error.textContent = profiles.length ? '' : 'Add another Codex profile in Settings → AI Usage & Accounts first.';
            error.style.display = profiles.length ? 'none' : 'block';
            start.disabled = profiles.length === 0;
            start.style.opacity = profiles.length ? '1' : '.55';
            document.getElementById('codex-account-continue-modal').classList.add('show');
        }

        function closeCodexAccountContinueModal() {
            document.getElementById('codex-account-continue-modal')?.classList.remove('show');
            codexAccountContinueSource = null;
        }

        async function startCodexAccountContinuation() {
            const source = codexAccountContinueSource;
            if (!source || !activeProject) return;
            const start = document.getElementById('codex-account-continue-start');
            const error = document.getElementById('codex-account-continue-error');
            const targetAccountId = document.getElementById('codex-account-continue-target').value;
            start.disabled = true;
            start.textContent = 'Starting…';
            error.style.display = 'none';
            try {
                const response = await fetch('/api/agent/codex/continue-account', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        project: activeProject,
                        sourceSessionId: source.sessionId,
                        sourceSessionPath: source.sessionPath,
                        sourceCodexAccountId: source.codexAccountId || '',
                        targetCodexAccountId: targetAccountId,
                        handoffNote: document.getElementById('codex-account-continue-note').value.trim(),
                    }),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not continue with that Codex account.');
                const encodedPrompt = encodeAgentPrompt(data.prompt);
                const safePath = String(data.cwd || '').replace(/'/g, "''");
                const command = `$__codexContinuePrompt = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedPrompt}')); ` +
                    `${safePath ? `Set-Location -LiteralPath '${safePath}' -ErrorAction SilentlyContinue; ` : ''}codex --yolo $__codexContinuePrompt`;
                closeCodexAccountContinueModal();
                closeAgentSessionPicker();
                splitTerminal('tabs', command, data.targetCodexAccountId || '');
            } catch (continueError) {
                error.textContent = String(continueError.message || continueError);
                error.style.display = 'block';
            } finally {
                start.textContent = 'Continue in new session';
                start.disabled = false;
            }
        }

        let kiroAccountContinueSource = null;

        function openKiroAccountContinueModal(sessionPath) {
            const source = agentSavedSessions.find(item => item.agent === 'kiro' && item.sessionPath === sessionPath);
            if (!source || !activeProject) return;
            kiroAccountContinueSource = source;
            const select = document.getElementById('kiro-account-continue-target');
            const error = document.getElementById('kiro-account-continue-error');
            const start = document.getElementById('kiro-account-continue-start');
            const normalizeHome = home => String(home || '').replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase();
            const sourceHome = normalizeHome(source.kiroHome);
            const profiles = [
                { id: '', name: 'Default account', home: kiroDefaultHome },
                ...kiroUsageAccounts.map(account => ({ id: account.id, name: account.name, home: account.kiroHome })),
            ].filter(profile => profile.id !== (source.kiroAccountId || '') && normalizeHome(profile.home) !== sourceHome);
            select.innerHTML = profiles.map(profile => `<option value="${escapeHtml(profile.id)}">${escapeHtml(profile.name)}</option>`).join('');
            document.getElementById('kiro-account-continue-source').textContent = `${source.title || 'Untitled chat'} · currently using ${source.kiroAccountName || 'Default'}`;
            document.getElementById('kiro-account-continue-note').value = '';
            error.textContent = profiles.length ? '' : 'Add another Kiro profile in Settings → AI Usage & Accounts first.';
            error.style.display = profiles.length ? 'none' : 'block';
            start.disabled = profiles.length === 0;
            start.style.opacity = profiles.length ? '1' : '.55';
            document.getElementById('kiro-account-continue-modal').classList.add('show');
        }

        function closeKiroAccountContinueModal() {
            document.getElementById('kiro-account-continue-modal')?.classList.remove('show');
            kiroAccountContinueSource = null;
        }

        async function startKiroAccountContinuation() {
            const source = kiroAccountContinueSource;
            if (!source || !activeProject) return;
            const start = document.getElementById('kiro-account-continue-start');
            const error = document.getElementById('kiro-account-continue-error');
            const targetAccountId = document.getElementById('kiro-account-continue-target').value;
            start.disabled = true;
            start.textContent = 'Starting…';
            error.style.display = 'none';
            try {
                const response = await fetch('/api/agent/kiro/continue-account', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        project: activeProject,
                        sourceSessionId: source.sessionId,
                        sourceSessionPath: source.sessionPath,
                        sourceKiroAccountId: source.kiroAccountId || '',
                        targetKiroAccountId: targetAccountId,
                        handoffNote: document.getElementById('kiro-account-continue-note').value.trim(),
                    }),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not continue with that Kiro account.');
                const encodedPrompt = encodeAgentPrompt(data.prompt);
                const safePath = String(data.cwd || '').replace(/'/g, "''");
                const command = `$__kiroContinuePrompt = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedPrompt}')); ` +
                    `${safePath ? `Set-Location -LiteralPath '${safePath}' -ErrorAction SilentlyContinue; ` : ''}kiro-cli chat --trust-all-tools $__kiroContinuePrompt`;
                closeKiroAccountContinueModal();
                closeAgentSessionPicker();
                splitTerminal('tabs', command, undefined, data.targetKiroAccountId || '');
            } catch (continueError) {
                error.textContent = String(continueError.message || continueError);
                error.style.display = 'block';
            } finally {
                start.textContent = 'Continue in new session';
                start.disabled = false;
            }
        }

        function closeAgentHandoffModal() {
            document.getElementById('agent-handoff-modal')?.classList.remove('show');
            agentHandoffSource = null;
        }

        async function openAgentHandoffModal(agent, sessionId, sessionPath = '') {
            const selectedSession = findAgentSavedSession(agent, sessionId, sessionPath);
            if (!selectedSession || !activeProject) return;
            const sourceSession = selectedSession.activeSessionId
                ? agentSavedSessions.find(item => item.agent === selectedSession.activeAgent && item.sessionId === selectedSession.activeSessionId) || selectedSession
                : selectedSession;
            agentHandoffSource = sourceSession;
            const modal = document.getElementById('agent-handoff-modal');
            const target = document.getElementById('agent-handoff-target');
            const context = document.getElementById('agent-handoff-context');
            const error = document.getElementById('agent-handoff-error');
            const start = document.getElementById('agent-handoff-start');
            const agentNames = { codex: 'Codex', pi: 'Pi', kiro: 'Kiro', antigravity: 'Antigravity CLI', freebuff: 'Freebuff' };
            document.getElementById('agent-handoff-source-label').textContent = `${agentNames[sourceSession.agent]} · ${sourceSession.title}`;
            [...target.options].forEach(option => { option.disabled = option.value === sourceSession.agent; });
            target.value = ['codex', 'pi', 'kiro'].find(name => name !== sourceSession.agent) || 'codex';
            context.value = '';
            context.placeholder = 'Add a brief instruction if needed…';
            document.getElementById('agent-handoff-import-note').textContent = sourceSession.agent === 'antigravity'
                ? 'The handoff copies AGY’s saved user requests and any readable summary or preview into a new agent session; the original stays saved.'
                : 'The new agent receives this session ID and its original transcript path, reads that file directly, and starts a fresh native session.';
            document.getElementById('agent-handoff-context-label').textContent = sourceSession.agent === 'antigravity'
                ? 'Copied AGY requests and summary (editable)' : 'Optional note for the new agent';
            error.style.display = 'none';
            start.disabled = true;
            start.style.opacity = '.55';
            modal.classList.add('show');
            try {
                const params = new URLSearchParams({
                    project: activeProject,
                    agent: sourceSession.agent,
                    sessionId: sourceSession.sessionId,
                    sessionPath: sourceSession.sessionPath || '',
                });
                const response = await fetch(`/api/agent/session-context?${params}`);
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not read session context.');
                if (agentHandoffSource !== sourceSession) return;
                context.value = data.handoffText || '';
                context.dataset.cwd = data.cwd || sourceSession.cwd || '';
                if (sourceSession.agent === 'antigravity' && !data.contextAvailable) {
                    document.getElementById('agent-handoff-import-note').textContent = 'The local AGY files have no readable user requests, summary, or preview for this conversation. Add context below before continuing.';
                    document.getElementById('agent-handoff-context-label').textContent = 'Context to copy to the new agent';
                    context.placeholder = 'Add the important decisions, latest request, or other context from the AGY conversation…';
                }
                start.disabled = false;
                start.style.opacity = '1';
            } catch (handoffError) {
                error.textContent = String(handoffError.message || handoffError);
                error.style.display = 'block';
            }
        }

        function encodeAgentPrompt(value) {
            const bytes = new TextEncoder().encode(value);
            let binary = '';
            bytes.forEach(byte => { binary += String.fromCharCode(byte); });
            return btoa(binary);
        }

        async function startAgentHandoff() {
            const source = agentHandoffSource;
            const targetAgent = document.getElementById('agent-handoff-target').value;
            const handoffText = document.getElementById('agent-handoff-context').value.trim();
            const error = document.getElementById('agent-handoff-error');
            const start = document.getElementById('agent-handoff-start');
            if (!source || !activeProject) return;
            start.disabled = true;
            start.textContent = 'Starting…';
            error.style.display = 'none';
            try {
                const response = await fetch('/api/agent/handoffs', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        project: activeProject,
                        sourceAgent: source.agent,
                        sourceSessionId: source.sessionId,
                        sourceSessionPath: source.sessionPath,
                        targetAgent,
                        handoffText,
                    }),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not start the agent handoff.');
                let copied = false;
                try {
                    if (navigator.clipboard?.writeText) {
                        await navigator.clipboard.writeText(data.prompt);
                        copied = true;
                    }
                } catch (_) {}
                if (!copied) {
                    const clipboardField = document.createElement('textarea');
                    clipboardField.value = data.prompt;
                    clipboardField.setAttribute('readonly', '');
                    clipboardField.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
                    document.body.appendChild(clipboardField);
                    clipboardField.select();
                    try { copied = document.execCommand('copy'); } catch (_) {}
                    clipboardField.remove();
                }
                if (!copied) throw new Error('Could not copy the handoff to the clipboard. Check browser clipboard permissions and try again.');

                const command = targetAgent === 'pi' ? 'pi --approve' :
                    targetAgent === 'kiro' ? 'kiro-cli chat --trust-all-tools' : 'codex --yolo';
                closeAgentHandoffModal();
                closeAgentSessionPicker();
                splitTerminal('tabs', command);
                const toast = document.createElement('div');
                toast.setAttribute('role', 'status');
                toast.style.cssText = 'position:fixed;bottom:54px;left:50%;transform:translateX(-50%);background:var(--bg-card);border:1px solid var(--border-color);border-radius:8px;padding:8px 18px;font-size:.78rem;color:var(--text-primary);z-index:9999;pointer-events:none;';
                toast.textContent = 'Handoff copied. Paste it into the new agent session.';
                document.body.appendChild(toast);
                setTimeout(() => toast.remove(), 3500);
            } catch (handoffError) {
                error.textContent = String(handoffError.message || handoffError);
                error.style.display = 'block';
                start.disabled = false;
            } finally {
                start.textContent = 'Start handoff';
            }
        }

        function splitTerminal(direction, initialCommand = null, codexAccountId = undefined, kiroAccountId = undefined) {
            if (!activeProject) return;
            const parent = document.getElementById('terminal-parent');
            if (direction === 'stacked') {
                parent.className = 'split-stacked';
            } else if (direction === 'tabs') {
                parent.className = 'split-tabs';
            } else {
                parent.className = direction === 'bottom' ? 'split-bottom' : 'split-right';
            }
            const currentProjDetails = projects.find(p => p.name === activeProject) || {};
            const paneId = `pane-${Date.now()}-${splitPaneCounter++}`;
            createTerminalPane(activeProject, paneId, currentProjDetails.theme, initialCommand, codexAccountId, kiroAccountId);
            
            updateTerminalTabs();
            
            setTimeout(() => {
                terminalPanes.forEach(pane => {
                    try { pane.fitAddon.fit(); } catch (e) {}
                });
            }, 100);
        }

        function openSplitSelectModal() {
            if (!activeProject) return;
            document.getElementById('split-select-modal').classList.add('show');
        }

        function closeSplitSelectModal() {
            document.getElementById('split-select-modal').classList.remove('show');
        }

        function openFrameworkSelectModal() {
            if (!activeProject) {
                alert("Please select a workspace project first.");
                return;
            }
            document.getElementById('framework-select-modal').classList.add('show');
        }

        function closeFrameworkSelectModal() {
            document.getElementById('framework-select-modal').classList.remove('show');
        }
        function addFrameworkCardGuides() {
            const cardGuides = {
                'framework-astro-card':'astro','framework-nuxt-card':'nuxt','framework-react-router-card':'react-router','framework-react-card':'react',
                'framework-vue-card':'vue','framework-svelte-card':'svelte','framework-nextjs-card':'nextjs',
                'framework-angular-card':'angular','framework-solidjs-card':'solidjs','framework-preact-card':'preact'
            };
            Object.entries(cardGuides).forEach(([id, framework]) => {
                const card = document.getElementById(id);
                if (!card || card.querySelector('.framework-card-guide')) return;
                card.style.position = 'relative';
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'framework-card-guide';
                button.textContent = 'ⓘ';
                button.setAttribute('aria-label', `${frameworkNamesForStatus(framework)} commands guide`);
                button.title = 'Commands guide';
                button.style.cssText = 'position:absolute;top:7px;right:7px;width:25px;height:25px;padding:0;border:1px solid var(--border-color);border-radius:50%;background:var(--bg-main);color:var(--text-secondary);font-size:15px;line-height:1;cursor:pointer;';
                button.onclick = event => { event.stopPropagation(); openProjectCommandsGuide(framework); };
                card.appendChild(button);
            });
        }
        addFrameworkCardGuides();
        function addCardInfoIcon(cardId, label, openGuide) {
            const card = document.getElementById(cardId);
            if (!card || card.querySelector('.framework-card-guide')) return;
            card.style.position = 'relative';
            const button = document.createElement('button');
            button.type = 'button'; button.className = 'framework-card-guide'; button.textContent = 'ⓘ';
            button.setAttribute('aria-label', label); button.title = label;
            button.style.cssText = 'position:absolute;top:7px;right:7px;width:25px;height:25px;padding:0;border:1px solid var(--border-color);border-radius:50%;background:var(--bg-main);color:var(--text-secondary);font-size:15px;line-height:1;cursor:pointer;';
            button.onclick = event => { event.stopPropagation(); openGuide(); };
            card.appendChild(button);
        }
        addCardInfoIcon('framework-electron-card', 'Electron packaging guide', openElectronGuide);
        addCardInfoIcon('framework-android-card', 'Android commands guide', () => openProjectCommandsGuide('android'));
        function openElectronGuide() { document.getElementById('electron-guide-modal').classList.add('show'); }
        function closeElectronGuide() { document.getElementById('electron-guide-modal').classList.remove('show'); }
        function openProjectCommandsGuide(framework) {
            const android = framework === 'android';
            const electron = framework === 'electron';
            const angular = framework === 'angular';
            const commands = android
                ? [['Build debug APK with Gradle', '.\\gradlew.bat :app:assembleDebug'], ['Build APK with Android CLI', 'android build .'], ['Build and run on a connected device', 'android run .']]
                : electron
                    ? [['Install dependencies', 'npm install'], ['Run desktop app', 'npm run desktop'], ['Build Windows app', 'npm run build:app']]
                    : [['Install dependencies', 'npm install'], ['Start development server', angular ? 'npm start' : 'npm run dev'], ['Build production app', 'npm run build']];
            document.getElementById('project-commands-guide-title').textContent = `${frameworkNamesForStatus(framework)} commands`;
            document.getElementById('project-commands-guide-description').textContent = android
                ? 'Run these from the generated Android project folder. The Android CLI can build the project and deploy it to a connected device or emulator.'
                : 'Run these from the generated project folder, in order. Use the copy button beside any command.';
            const list = document.getElementById('project-commands-guide-list');
            list.innerHTML = commands.map(([label, command], index) => `<div data-testid="project-command-guide-row" style="display:flex;align-items:center;gap:9px;padding:9px 10px;border-radius:7px;background:var(--bg-main);"><span style="font-size:.7rem;color:var(--text-secondary);">${index + 1} · ${label}</span><code id="project-guide-command-${index}" style="margin-left:auto;color:var(--text-primary);font-size:.73rem;">${command}</code><button id="project-guide-copy-${index}" type="button" class="scaffold-command-copy" aria-label="Copy ${command}" title="Copy command" onclick="copyScaffoldCommand('project-guide-command-${index}', this)" style="border:0;background:transparent;color:var(--text-secondary);cursor:pointer;padding:3px;display:grid;place-items:center;"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg></button></div>`).join('');
            document.getElementById('project-commands-guide-modal').classList.add('show');
        }
        function closeProjectCommandsGuide() { document.getElementById('project-commands-guide-modal').classList.remove('show'); }

        function showAndroidProjectForm() {
            const form = document.getElementById('framework-android-form');
            form.classList.add('show');
            const status = document.getElementById('android-project-status');
            status.style.display = 'none'; status.textContent = '';
            ['android-project-name','android-project-app-id','android-project-namespace','android-project-min-sdk','android-project-output'].forEach(id => document.getElementById(id).oninput = updateAndroidProjectCommand);
            updateAndroidProjectCommand();
            refreshProjectToolStatus();
        }
        function hideAndroidProjectForm() { document.getElementById('framework-android-form').classList.remove('show'); }
        let officialFrameworkChoice = '';
        function showOfficialFrameworkForm(framework) {
            officialFrameworkChoice = framework;
            const frameworkNames = {astro:'Astro',nuxt:'Nuxt','react-router':'React Router Framework',react:'React + Vite',vue:'Vue 3 + Vite',svelte:'Svelte + Vite',nextjs:'Next.js',angular:'Angular',solidjs:'SolidJS + Vite',preact:'Preact + Vite',electron:'Vite + React + Electron'};
            document.getElementById('official-framework-title').textContent = `Create ${frameworkNames[framework] || framework} project`;
            document.getElementById('official-framework-output-label').firstChild.textContent = 'Output folder relative to current terminal directory (optional)';
            document.getElementById('official-framework-output').placeholder = 'Leave empty for current terminal directory';
            document.getElementById('official-framework-output').value = '';
            document.getElementById('official-framework-status').style.display = 'none';
            updateOfficialFrameworkCommand();
            document.getElementById('official-framework-modal').classList.add('show');
            refreshProjectToolStatus();
        }
        async function refreshProjectToolStatus() {
            try {
                const response = await fetch('/api/project-tools/status'); const data = await response.json();
                const nodePanel = document.getElementById('framework-cli-install-panel'); if (nodePanel) nodePanel.style.display = data.node ? 'none' : 'block';
                const androidPanel = document.getElementById('android-cli-install-panel'); if (androidPanel) androidPanel.style.display = data.android ? 'none' : 'block';
            } catch (_) {}
        }
        async function installProjectTool(tool) {
            const status = document.getElementById(tool === 'android' ? 'android-project-status' : 'official-framework-status');
            status.style.display = 'block'; status.style.color = '#93c5fd'; status.textContent = '⏳ Starting winget install…';
            try {
                const response = await fetch('/api/project-tools/install', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tool})});
                const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Installation failed.');
                status.style.color = '#34d399'; status.textContent = `✓ ${data.message}`;
                await refreshProjectToolStatus();
            } catch(error) {
                status.style.color = '#f87171'; status.textContent = `⚠ ${error.message}`;
                if (/WinError 2|cannot find the file|not recognized/i.test(error.message)) document.getElementById('framework-cli-install-panel').style.display = 'block';
            }
        }
        function updateOfficialFrameworkCommand() {
            const output = document.getElementById('official-framework-output')?.value.trim() || '.';
            const viteTemplates = {react:'react',vue:'vue',svelte:'svelte',solidjs:'solid',preact:'preact'};
            const angularName = (activeProject || 'angular-app').toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,'') || 'angular-app';
            const commands = {
                astro:`npm create astro@latest ${output} -- --yes --no-install`,
                nuxt:`npm create nuxt@latest ${output} -- --template=minimal --no-gitInit --no-install --packageManager=npm${output === '.' ? ' --force' : ''}`,
                'react-router':`npx --yes create-react-router@latest ${output} --yes`,
                react:`npm create vite@latest ${output} -- --template ${viteTemplates.react} --no-interactive`,
                electron:`npm create vite@latest ${output} -- --template react --no-interactive`,
                vue:`npm create vite@latest ${output} -- --template ${viteTemplates.vue} --no-interactive`,
                svelte:`npm create vite@latest ${output} -- --template ${viteTemplates.svelte} --no-interactive`,
                solidjs:`npm create vite@latest ${output} -- --template ${viteTemplates.solidjs} --no-interactive`,
                preact:`npm create vite@latest ${output} -- --template ${viteTemplates.preact} --no-interactive`,
                nextjs:`npx --yes create-next-app@latest ${output} --js --skip-install --disable-git --yes`,
                angular:`npx --yes @angular/cli@latest new ${angularName} --directory ${output} --defaults --skip-install --skip-git --interactive=false`
            };
            const preview = document.getElementById('official-framework-command');
            if (preview && commands[officialFrameworkChoice]) preview.textContent = commands[officialFrameworkChoice];
        }
        async function createOfficialFrameworkProject() {
            const status = document.getElementById('official-framework-status'), button = document.getElementById('official-framework-create');
            button.disabled = true; status.style.display = 'block'; status.style.color = '#93c5fd'; status.textContent = '⏳ Running official scaffolder…';
            try {
                const terminalPane = terminalPanes?.find(pane => pane.element?.classList.contains('active-pane')) || terminalPanes?.[0];
                const response = await fetch(`/api/project/${encodeURIComponent(activeProject)}/init-official-framework`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({framework:officialFrameworkChoice,output:document.getElementById('official-framework-output').value.trim(),paneId:terminalPane?.paneId || 'main'})});
                const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Scaffolder failed.');
                status.style.color = '#34d399';
                const scaffoldPath = data.outputPath || data.output;
                renderScaffoldSuccess(status, officialFrameworkChoice, scaffoldPath);
                if (typeof loadExplorerRoot === 'function') loadExplorerRoot();
            } catch(error) { status.style.color = '#f87171'; status.textContent = `⚠ ${error.message}`; }
            finally { button.disabled = false; }
        }
        function renderScaffoldSuccess(status, framework, scaffoldPath) {
            const safePath = String(scaffoldPath).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
            const commands = framework === 'electron'
                ? [['Install dependencies', 'npm install'], ['Run desktop app', 'npm run desktop'], ['Build Windows app', 'npm run build:app']]
                : framework === 'angular'
                    ? [['Install dependencies', 'npm install'], ['Start development server', 'npm start'], ['Build production app', 'npm run build']]
                    : [['Install dependencies', 'npm install'], ['Start development server', 'npm run dev'], ['Build production app', 'npm run build']];
            const copyIcon = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>';
            const rows = commands.map(([label, command], index) => `<div class="scaffold-command-row" data-testid="scaffold-command-row" style="display:flex;align-items:center;gap:9px;padding:8px 10px;border-radius:6px;background:var(--bg-main);"><span style="color:#93c5fd;font-size:.68rem;">${index + 1} · ${label}</span><code id="scaffold-command-${index}" style="margin-left:auto;color:#f8fafc;font-size:.74rem;">${command}</code><button id="scaffold-command-copy-${index}" class="scaffold-command-copy" type="button" aria-label="Copy ${command} command" title="Copy command" onclick="copyScaffoldCommand('scaffold-command-${index}', this)" style="border:0;background:transparent;color:#94a3b8;cursor:pointer;padding:3px;display:grid;place-items:center;">${copyIcon}</button></div>`).join('');
            status.style.cssText += ';border:1px solid rgba(52,211,153,.3);background:rgba(16,185,129,.08);color:#d1fae5;padding:12px;border-radius:8px;';
            status.innerHTML = `<div style="font-weight:700;font-size:.82rem;margin-bottom:5px;">✓ ${frameworkNamesForStatus(framework)} project created</div><div style="font-size:.72rem;color:#a7b6cb;margin-bottom:11px;">Project folder: <code style="color:#e2e8f0;overflow-wrap:anywhere;">${safePath}</code></div><div style="font-size:.72rem;font-weight:600;margin-bottom:6px;">Run these commands in that folder, in order:</div><div style="display:grid;gap:7px;">${rows}</div>`;
        }
        async function copyScaffoldCommand(commandId, button) {
            const command = document.getElementById(commandId)?.textContent || '';
            if (!command) return;
            try {
                await navigator.clipboard.writeText(command);
                button.title = 'Copied'; button.setAttribute('aria-label', 'Command copied');
                setTimeout(() => { button.title = 'Copy command'; button.setAttribute('aria-label', `Copy ${command} command`); }, 1400);
            } catch (_) {
                button.title = 'Clipboard unavailable';
            }
        }
        function frameworkNamesForStatus(framework) {
            return ({android:'Android',astro:'Astro',nuxt:'Nuxt','react-router':'React Router',react:'React + Vite',vue:'Vue + Vite',svelte:'Svelte + Vite',nextjs:'Next.js',angular:'Angular',solidjs:'SolidJS + Vite',preact:'Preact + Vite',electron:'Vite + React + Electron'})[framework] || 'Project';
        }
        function updateAndroidProjectCommand() {
            const value = id => document.getElementById(id).value.trim();
            const output = value('android-project-output');
            document.getElementById('android-project-command').textContent = `android create empty-activity --name="${value('android-project-name')}" --application-id=${value('android-project-app-id')} --namespace=${value('android-project-namespace')} --min-sdk=${value('android-project-min-sdk')}${output ? ` --output=${output}` : ''}`;
        }
        async function createAndroidProject() {
            const status = document.getElementById('android-project-status');
            const button = document.getElementById('android-project-create');
            const payload = {name:document.getElementById('android-project-name').value.trim(), applicationId:document.getElementById('android-project-app-id').value.trim(), namespace:document.getElementById('android-project-namespace').value.trim(), minSdk:document.getElementById('android-project-min-sdk').value.trim(), output:document.getElementById('android-project-output').value.trim()};
            button.disabled = true; status.style.display = 'block'; status.style.color = '#93c5fd'; status.style.borderColor = 'rgba(96,165,250,.35)'; status.style.background = 'rgba(96,165,250,.1)'; status.textContent = '⏳ Generating Android project…';
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(activeProject)}/init-android`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not create Android project.');
                status.style.color = '#34d399'; status.style.borderColor = 'rgba(52,211,153,.35)'; status.style.background = 'rgba(16,185,129,.1)';
                const androidPath = data.output === '.' ? '.' : data.output;
                status.innerHTML = `<div style="margin-bottom:8px;">✓ Android project created successfully in ${androidPath}. Run these commands from that project folder:</div><div style="display:grid;gap:6px;"><div style="display:flex;align-items:center;gap:8px;padding:7px;background:var(--bg-main);border-radius:5px;"><span style="font-size:.68rem;">Build debug APK</span><code id="android-guide-command-0" style="margin-left:auto;font-size:.68rem;color:var(--text-primary);">.\\gradlew.bat :app:assembleDebug</code><button type="button" title="Copy command" aria-label="Copy Gradle build command" onclick="copyScaffoldCommand('android-guide-command-0',this)" style="border:0;background:transparent;color:var(--text-secondary);cursor:pointer;">▢</button></div><div style="display:flex;align-items:center;gap:8px;padding:7px;background:var(--bg-main);border-radius:5px;"><span style="font-size:.68rem;">Build with Android CLI</span><code id="android-guide-command-1" style="margin-left:auto;font-size:.68rem;color:var(--text-primary);">android build .</code><button type="button" title="Copy command" aria-label="Copy Android CLI build command" onclick="copyScaffoldCommand('android-guide-command-1',this)" style="border:0;background:transparent;color:var(--text-secondary);cursor:pointer;">▢</button></div><div style="display:flex;align-items:center;gap:8px;padding:7px;background:var(--bg-main);border-radius:5px;"><span style="font-size:.68rem;">Run on connected device</span><code id="android-guide-command-2" style="margin-left:auto;font-size:.68rem;color:var(--text-primary);">android run .</code><button type="button" title="Copy command" aria-label="Copy Android run command" onclick="copyScaffoldCommand('android-guide-command-2',this)" style="border:0;background:transparent;color:var(--text-secondary);cursor:pointer;">▢</button></div></div>`;
                if (typeof loadExplorerRoot === 'function') loadExplorerRoot();
            } catch (error) { status.style.display = 'block'; status.style.color = '#f87171'; status.style.borderColor = 'rgba(248,113,113,.4)'; status.style.background = 'rgba(239,68,68,.1)'; status.textContent = `⚠ ${error.message}`; }
            finally { button.disabled = false; }
        }

        async function confirmFrameworkInit(framework) {
            closeFrameworkSelectModal();
            if (!activeProject) return;
            
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(activeProject)}/init-framework`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ framework: framework })
                });
                
                const data = await response.json();
                if (response.ok) {
                    alert(`Initialized ${framework} successfully! Generated files:\n` + data.files.join("\n"));
                    if (typeof loadExplorerRoot === 'function') {
                        loadExplorerRoot();
                    }
                } else {
                    alert(data.error || `Failed to initialize ${framework}`);
                }
            } catch (err) {
                console.error(`Error initializing ${framework}:`, err);
                alert(`Error initializing ${framework}`);
            }
        }

        function confirmSplitLayout(direction) {
            closeSplitSelectModal();
            splitTerminal(direction);
        }

        // Delete project workspace directory
        async function showMissingPathDialog(projectName, missingPath) {
            return new Promise((resolve) => {
                // Remove any stale instance
                const old = document.getElementById('missing-path-dialog');
                if (old) old.remove();

                const overlay = document.createElement('div');
                overlay.id = 'missing-path-dialog';
                overlay.setAttribute('role', 'presentation');
                overlay.style.cssText = `
                    position: fixed; inset: 0; z-index: 10000;
                    display: flex; align-items: center; justify-content: center;
                    background: rgba(0,0,0,0.65); backdrop-filter: blur(4px);
                `;

                overlay.innerHTML = `
                    <div id="missing-path-dialog-content" role="dialog" aria-modal="true" aria-labelledby="missing-path-dialog-title" style="background: var(--bg-card); border: 1px solid rgba(239,68,68,0.4); border-radius: 14px;
                                padding: 28px 30px; max-width: 420px; width: 90%; box-shadow: 0 20px 60px rgba(0,0,0,0.7);
                                display: flex; flex-direction: column; gap: 14px;">
                        <div style="display: flex; align-items: center; gap: 10px;">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
                            </svg>
                            <span id="missing-path-dialog-title" style="font-size: 1rem; font-weight: 600; color: var(--text-primary);">Folder Not Found</span>
                        </div>
                        <div style="font-size: 0.82rem; color: var(--text-secondary); line-height: 1.6;">
                            The workspace folder for <strong style="color: var(--text-primary);">${projectName}</strong> no longer exists on disk:
                            <div style="margin-top: 8px; padding: 7px 10px; background: var(--bg-main); border-radius: 6px;
                                        font-family: 'Fira Code', monospace; font-size: 0.75rem; color: #f87171;
                                        word-break: break-all; border: 1px solid var(--border-color);">${missingPath}</div>
                        </div>
                        <div id="missing-path-dialog-error" role="alert" style="display:none;padding:8px 10px;border:1px solid rgba(248,113,113,.35);border-radius:7px;background:rgba(248,113,113,.08);color:#fca5a5;font-size:.75rem;line-height:1.45;word-break:break-word;"></div>
                        <div id="missing-path-dialog-actions" style="display: flex; gap: 10px; margin-top: 4px; justify-content:flex-end;">
                            <button id="mpd-restore" type="button" class="git-remote-btn" aria-label="Restore workspace folder from Git" title="Restore the workspace folder from its Git remote" style="flex: 0 0 42px; width:42px; height:42px; padding:0;">
                                <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0 4-4m-4 4-4-4m-3 6v3h14v-3"/></svg>
                            </button>
                            <button id="mpd-recreate" type="button" aria-label="Recreate workspace folder" title="Create an empty folder at the saved workspace path" style="flex:0 0 42px;width:42px;height:42px;padding:0;display:flex;align-items:center;justify-content:center;background:rgba(16,185,129,0.12);
                                border: 1px solid rgba(16,185,129,0.4); border-radius: 8px; color: #34d399;
                                cursor: pointer; transition: all 0.2s;"
                                onmouseenter="this.style.background='rgba(16,185,129,0.22)'"
                                onmouseleave="this.style.background='rgba(16,185,129,0.12)'">
                                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v6m-3-3h6"/></svg>
                            </button>
                            <button id="mpd-remove" type="button" aria-label="Remove workspace from list" title="Remove this workspace from the list without deleting its folder" style="flex:0 0 42px;width:42px;height:42px;padding:0;display:flex;align-items:center;justify-content:center;background:rgba(239,68,68,0.1);
                                border: 1px solid rgba(239,68,68,0.35); border-radius: 8px; color: #f87171;
                                cursor: pointer; transition: all 0.2s;"
                                onmouseenter="this.style.background='rgba(239,68,68,0.2)'"
                                onmouseleave="this.style.background='rgba(239,68,68,0.1)'">
                                <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v5m4-5v5"/></svg>
                            </button>
                            <button id="mpd-cancel" type="button" aria-label="Cancel and keep workspace entry" title="Close this dialog without changing the workspace" style="flex:0 0 42px;width:42px;height:42px;padding:0;display:flex;align-items:center;justify-content:center;background:none;
                                border: 1px solid var(--border-color); border-radius: 8px; color: var(--text-secondary);
                                cursor: pointer; transition: all 0.2s;"
                                onmouseenter="this.style.borderColor='var(--accent-color)'; this.style.color='var(--text-primary)'"
                                onmouseleave="this.style.borderColor='var(--border-color)'; this.style.color='var(--text-secondary)'">
                                <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 6-12 12M6 6l12 12"/></svg>
                            </button>
                        </div>
                    </div>
                `;

                document.body.appendChild(overlay);

                const close = (result) => { overlay.remove(); resolve(result); };

                document.getElementById('mpd-restore').onclick = async () => {
                    const btn = document.getElementById('mpd-restore');
                    const originalMarkup = btn.innerHTML;
                    const originalTitle = btn.title;
                    const originalAriaLabel = btn.getAttribute('aria-label');
                    btn.innerHTML = '<span class="git-remote-spinner" aria-hidden="true"></span>';
                    btn.title = 'Restoring workspace from Git…';
                    btn.setAttribute('aria-label', 'Restoring workspace from Git');
                    btn.disabled = true;
                    const restored = await syncWorkspaceGitRemote(projectName, btn, {
                        quiet: true,
                        iconOnly: true,
                        onError: (message) => {
                            const error = document.getElementById('missing-path-dialog-error');
                            error.textContent = message;
                            error.style.display = 'block';
                        }
                    });
                    if (restored) close('recreated');
                    else {
                        btn.innerHTML = originalMarkup;
                        btn.title = originalTitle;
                        btn.setAttribute('aria-label', originalAriaLabel);
                        btn.disabled = false;
                    }
                };

                document.getElementById('mpd-recreate').onclick = async () => {
                    const btn = document.getElementById('mpd-recreate');
                    btn.innerHTML = '<span class="git-remote-spinner" aria-hidden="true"></span>';
                    btn.title = 'Creating workspace folder…';
                    btn.setAttribute('aria-label', 'Creating workspace folder');
                    btn.disabled = true;
                    try {
                        const res = await fetch(`/api/project/${encodeURIComponent(projectName)}/recreate-path`, { method: 'POST' });
                        const data = await res.json();
                        if (res.ok) { close('recreated'); }
                        else { alert(data.error || 'Could not create folder.'); close('cancel'); }
                    } catch (e) { alert('Network error.'); close('cancel'); }
                };

                document.getElementById('mpd-remove').onclick = async () => {
                    if (!confirm(`Remove workspace '${projectName}' from the list? The folder won't be deleted.`)) return;
                    try {
                        const res = await fetch(`/api/projects/${encodeURIComponent(projectName)}`, { method: 'DELETE' });
                        if (res.ok) { projects = await res.json(); handleSearch(); applySidebarWorkspacesVisibility(); }
                    } catch (e) { console.error(e); }
                    close('removed');
                };

                document.getElementById('mpd-cancel').onclick = () => close('cancel');
                overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close('cancel'); });
            });
        }

        async function deleteActiveWorkspace() {
            if (!activeProject) return;

            const projPath = (projects.find(p => p.name === activeProject) || {}).path || '';

            const choice = await new Promise(resolve => {
                const old = document.getElementById('delete-workspace-dialog');
                if (old) old.remove();

                const overlay = document.createElement('div');
                overlay.id = 'delete-workspace-dialog';
                overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.65);backdrop-filter:blur(4px);';

                overlay.innerHTML = `
                    <div style="background:var(--bg-card);border:1px solid rgba(239,68,68,0.35);border-radius:14px;padding:26px 28px 22px;max-width:420px;width:90%;box-shadow:0 20px 60px rgba(0,0,0,0.7);display:flex;flex-direction:column;gap:14px;">
                        <!-- Header -->
                        <div style="display:flex;align-items:center;gap:10px;">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                            <span style="font-size:1rem;font-weight:600;color:var(--text-primary);">Delete Workspace</span>
                        </div>

                        <!-- Project name -->
                        <div style="font-size:0.82rem;color:var(--text-secondary);line-height:1.6;">
                            Choose what to delete for <strong style="color:var(--text-primary);">${activeProject}</strong>:
                        </div>

                        <!-- Checkboxes -->
                        <div style="display:flex;flex-direction:column;gap:8px;padding:12px 14px;background:var(--bg-main);border:1px solid var(--border-color);border-radius:8px;">
                            <label style="display:flex;align-items:flex-start;gap:10px;cursor:pointer;user-select:none;">
                                <input type="checkbox" id="dw-check-entry" checked style="margin-top:2px;width:14px;height:14px;accent-color:#f87171;flex-shrink:0;cursor:pointer;">
                                <div>
                                    <div style="font-size:0.8rem;font-weight:600;color:var(--text-primary);">Workspace entry</div>
                                    <div style="font-size:0.72rem;color:var(--text-muted);margin-top:1px;">Remove from workspace list</div>
                                </div>
                            </label>
                            <label style="display:flex;align-items:flex-start;gap:10px;cursor:pointer;user-select:none;">
                                <input type="checkbox" id="dw-check-data" checked style="margin-top:2px;width:14px;height:14px;accent-color:#f87171;flex-shrink:0;cursor:pointer;">
                                <div>
                                    <div style="font-size:0.8rem;font-weight:600;color:var(--text-primary);">Terminal data (Project_data)</div>
                                    <div style="font-size:0.72rem;color:var(--text-muted);margin-top:1px;">Command history &amp; PowerShell profile</div>
                                </div>
                            </label>
                            <label style="display:flex;align-items:flex-start;gap:10px;cursor:pointer;user-select:none;">
                                <input type="checkbox" id="dw-check-folder" style="margin-top:2px;width:14px;height:14px;accent-color:#f87171;flex-shrink:0;cursor:pointer;">
                                <div>
                                    <div style="font-size:0.8rem;font-weight:600;color:#fca5a5;">Project folder <span style="font-size:0.65rem;font-weight:400;color:#ef4444;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);border-radius:3px;padding:1px 5px;margin-left:4px;">PERMANENT</span></div>
                                    <div style="font-size:0.72rem;color:var(--text-muted);margin-top:1px;word-break:break-all;">${projPath}</div>
                                </div>
                            </label>
                        </div>

                        <!-- Buttons -->
                        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:2px;">
                            <button id="dw-cancel" style="padding:8px 16px;background:none;border:1px solid var(--border-color);border-radius:8px;color:var(--text-secondary);font-size:0.82rem;cursor:pointer;transition:all 0.2s;"
                                onmouseenter="this.style.borderColor='var(--accent-color)';this.style.color='var(--text-primary)'"
                                onmouseleave="this.style.borderColor='var(--border-color)';this.style.color='var(--text-secondary)'">Cancel</button>
                            <button id="dw-confirm" style="padding:8px 18px;background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.45);border-radius:8px;color:#f87171;font-size:0.82rem;font-weight:600;cursor:pointer;transition:all 0.2s;"
                                onmouseenter="this.style.background='rgba(239,68,68,0.28)';this.style.borderColor='rgba(239,68,68,0.7)'"
                                onmouseleave="this.style.background='rgba(239,68,68,0.15)';this.style.borderColor='rgba(239,68,68,0.45)'">🗑 Delete</button>
                        </div>
                    </div>
                `;

                document.body.appendChild(overlay);
                const close = (r) => { overlay.remove(); resolve(r); };
                document.getElementById('dw-cancel').onclick = () => close(null);
                document.getElementById('dw-confirm').onclick = () => close({
                    entry: document.getElementById('dw-check-entry').checked,
                    data:  document.getElementById('dw-check-data').checked,
                    folder: document.getElementById('dw-check-folder').checked,
                });
                overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(null); });
            });

            if (!choice || (!choice.entry && !choice.data && !choice.folder)) return;

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/full`, {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ delete_entry: choice.entry, delete_data: choice.data, delete_folder: choice.folder })
                });
                const data = await res.json();
                if (!res.ok) { alert(data.error || 'Failed to delete workspace.'); return; }
                projects = data.projects || [];
                if (choice.entry || choice.folder) {
                    activeProject = null;
                    clearTerminalPanes();
                    stopStatsMonitoring();
                    document.getElementById('terminal-wrapper').style.display = 'none';
                    document.getElementById('no-workspace-placeholder').style.display = 'flex';
                }
                handleSearch();
                applySidebarWorkspacesVisibility();
                updateHeaderUI();
                if (data.warnings?.length) {
                    alert(`Workspace deletion was incomplete:\n\n${data.warnings.join('\n')}`);
                }
            } catch (err) {
                console.error('Error deleting workspace:', err);
            }
        }

        async function deleteProject(projectName) {
            if (!confirm(`Are you sure you want to remove the workspace '${projectName}'? (All background terminal sessions for this workspace will be closed).`)) {
                return;
            }

            try {
                const response = await fetch(`/api/projects/${projectName}`, {
                    method: 'DELETE'
                });
                
                if (!response.ok) {
                    const data = await response.json();
                    alert(data.error || "Failed to remove workspace");
                    return;
                }

                projects = await response.json();
                
                if (activeProject === projectName) {
                    activeProject = null;
                    clearTerminalPanes();
                    document.getElementById('terminal-wrapper').style.display = 'none';
                    document.getElementById('no-workspace-placeholder').style.display = 'flex';
                }

                handleSearch();
                applySidebarWorkspacesVisibility();
            } catch (err) {
                console.error("Error removing workspace:", err);
            }
        }

        // Stop individual project session
        async function stopProjectSession(projectName, options = {}) {
            if (!options?.silent && !confirm(`Are you sure you want to stop the terminal session for '${projectName}'?`)) {
                return;
            }

            try {
                const response = await fetch(`/api/session/${projectName}/stop`, {
                    method: 'POST'
                });
                
                if (!response.ok) {
                    const data = await response.json();
                    alert(data.error || "Failed to stop terminal session");
                    return;
                }

                projects = await response.json();
                
                // Remove killed project from focus history
                wsfocusHistory = wsfocusHistory.filter(n => n !== projectName);

                if (activeProject === projectName) {
                    if (options.returnHome) {
                        localStorage.removeItem(terminalTabsStoragePrefix + projectName);
                        localStorage.removeItem(terminalActiveTabStoragePrefix + projectName);
                        goHome();
                    } else {
                        activeProject = null;
                        clearTerminalPanes();
                        document.getElementById('terminal-wrapper').style.display = 'none';
                        document.getElementById('no-workspace-placeholder').style.display = 'flex';
                    }

                    // Try to focus the last previously focused running workspace
                    const fallback = [...wsfocusHistory].reverse().find(n => projects.find(p => p.name === n && p.is_active));
                    if (fallback && !options.returnHome) {
                        selectProject(fallback);
                        return;
                    }
                }

                handleSearch();
                applySidebarWorkspacesVisibility();
                updateWorkspaceBar();
            } catch (err) {
                console.error("Error stopping session:", err);
            }
        }

        // Add Workspace Modal Dialog Controls
        let createFolderPathField = 'proj-path';
        function openAddModal() {
            document.getElementById('proj-name').value = '';
            document.getElementById('proj-path').value = '';
            document.getElementById('proj-android-path').value = '';
            document.getElementById('proj-category').value = '';
            document.getElementById('modal-error-msg').style.display = 'none';
            document.getElementById('create-folder-hint').style.display = 'none';
            createFolderPathField = 'proj-path';
            document.getElementById('add-modal').classList.add('show');
            document.getElementById('proj-name').focus();
        }

        function closeAddModal() {
            document.getElementById('add-modal').classList.remove('show');
        }

        let localDirectoryPickerCurrent = '';
        let localDirectoryPickerIsRoots = true;
        const LOCAL_DIRECTORY_BOOKMARKS_KEY = 'terminalTuiLocalDirectoryBookmarks';

        function getLocalDirectoryBookmarks() {
            try {
                const bookmarks = JSON.parse(localStorage.getItem(LOCAL_DIRECTORY_BOOKMARKS_KEY) || '[]');
                return Array.isArray(bookmarks) ? bookmarks.filter(item => item && typeof item.path === 'string') : [];
            } catch (_) { return []; }
        }

        function renderLocalDirectoryBookmarks() {
            const toggle = document.getElementById('local-dir-picker-bookmark');
            if (!toggle) return;
            const bookmarks = getLocalDirectoryBookmarks();
            const key = localDirectoryPickerCurrent.replace(/[\\/]+$/, '').toLowerCase();
            const isBookmarked = !!key && bookmarks.some(item => item.path.replace(/[\\/]+$/, '').toLowerCase() === key);
            toggle.textContent = isBookmarked ? '★ Bookmarked' : '☆ Bookmark current';
            toggle.disabled = localDirectoryPickerIsRoots || !localDirectoryPickerCurrent;
        }

        function appendLocalDirectoryBookmarks(container) {
            // Bookmarks belong on the drive-selection page, alongside the drive list.
            if (!localDirectoryPickerIsRoots) return;
            const bookmarks = getLocalDirectoryBookmarks();
            if (!bookmarks.length) return;
            const heading = document.createElement('div');
            heading.textContent = 'Bookmarked Directories';
            heading.style.cssText = 'margin:8px 4px 4px; padding-top:8px; border-top:1px solid var(--border-color); color:var(--text-secondary); font-size:0.72rem; font-weight:600;';
            container.appendChild(heading);
            bookmarks.forEach(item => {
                const row = document.createElement('div');
                row.style.cssText = 'width:100%; display:flex; align-items:center; gap:9px; padding:8px 10px; border:0; border-radius:6px; color:var(--text-primary); font:inherit; font-size:0.8rem;';
                const open = document.createElement('button');
                open.type = 'button';
                open.title = item.path;
                open.style.cssText = 'flex:1; min-width:0; display:flex; align-items:center; gap:9px; overflow:hidden; border:0; background:transparent; color:inherit; text-align:left; cursor:pointer; font:inherit; font-size:0.8rem; padding:0;';
                const icon = document.createElement('span');
                icon.textContent = '📁';
                icon.style.color = '#60a5fa';
                const path = document.createElement('span');
                path.textContent = item.path;
                path.style.cssText = 'overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
                const action = document.createElement('span');
                action.textContent = 'Open';
                action.style.cssText = 'margin-left:auto; color:var(--text-muted); font-size:0.68rem;';
                open.append(icon, path, action);
                open.onclick = () => loadLocalDirectories(item.path).catch(showLocalDirectoryPickerError);
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.textContent = '×';
                remove.title = 'Remove bookmark';
                remove.setAttribute('aria-label', `Remove bookmark ${item.path}`);
                remove.style.cssText = 'border:0; background:transparent; color:var(--text-muted); cursor:pointer; font-size:1rem; padding:2px 3px;';
                remove.onclick = () => {
                    const target = item.path.replace(/[\\/]+$/, '').toLowerCase();
                    localStorage.setItem(LOCAL_DIRECTORY_BOOKMARKS_KEY, JSON.stringify(getLocalDirectoryBookmarks().filter(saved => saved.path.replace(/[\\/]+$/, '').toLowerCase() !== target)));
                    loadLocalDirectories(localDirectoryPickerCurrent).catch(showLocalDirectoryPickerError);
                };
                row.append(open, remove);
                row.onmouseenter = () => { row.style.background = 'var(--bg-card-hover)'; };
                row.onmouseleave = () => { row.style.background = 'transparent'; };
                container.appendChild(row);
            });
        }

        function toggleLocalDirectoryBookmark() {
            if (localDirectoryPickerIsRoots || !localDirectoryPickerCurrent) return;
            const bookmarks = getLocalDirectoryBookmarks();
            const target = localDirectoryPickerCurrent.replace(/[\\/]+$/, '').toLowerCase();
            const existing = bookmarks.find(item => item.path.replace(/[\\/]+$/, '').toLowerCase() === target);
            const updated = existing
                ? bookmarks.filter(item => item.path.replace(/[\\/]+$/, '').toLowerCase() !== target)
                : [{ path: localDirectoryPickerCurrent }, ...bookmarks];
            localStorage.setItem(LOCAL_DIRECTORY_BOOKMARKS_KEY, JSON.stringify(updated));
            renderLocalDirectoryBookmarks();
            const list = document.getElementById('local-dir-picker-list');
            if (list) loadLocalDirectories(localDirectoryPickerCurrent).catch(showLocalDirectoryPickerError);
        }

        async function openLocalDirectoryPicker() {
            document.getElementById('local-dir-picker-modal').classList.add('show');
            document.getElementById('local-dir-picker-error').style.display = 'none';
            renderLocalDirectoryBookmarks();
            const startingPath = document.getElementById('proj-path').value.trim();
            try {
                await loadLocalDirectories(startingPath);
            } catch (err) {
                if (!startingPath) {
                    showLocalDirectoryPickerError(err);
                    return;
                }
                document.getElementById('local-dir-picker-error').textContent = `${err.message} Showing available drives instead.`;
                document.getElementById('local-dir-picker-error').style.display = 'block';
                await loadLocalDirectories('');
            }
        }

        function closeLocalDirectoryPicker() {
            document.getElementById('local-dir-picker-modal').classList.remove('show');
        }

        async function loadLocalDirectories(path) {
            const list = document.getElementById('local-dir-picker-list');
            const error = document.getElementById('local-dir-picker-error');
            list.innerHTML = '<div style="padding:10px; color:var(--text-secondary); font-size:0.78rem;">Loading folders…</div>';
            error.style.display = 'none';
            const query = new URLSearchParams();
            if (path) query.set('path', path);
            const response = await fetch(`/api/local/directories?${query.toString()}`);
            const raw = await response.text();
            let data;
            try { data = raw ? JSON.parse(raw) : {}; }
            catch (_) { throw new Error(`Folder browser returned ${response.status} ${response.statusText}.`); }
            if (!response.ok) throw new Error(data.error || 'Could not list this folder.');

            localDirectoryPickerCurrent = data.path || '';
            localDirectoryPickerIsRoots = !!data.is_roots;
            document.getElementById('local-dir-picker-path').value = localDirectoryPickerCurrent;
            const currentWithoutTrailingSeparator = localDirectoryPickerCurrent.replace(/[\\/]+$/, '');
            const isDriveRoot = /^[a-z]:$/i.test(currentWithoutTrailingSeparator);
            document.getElementById('local-dir-picker-up').disabled = localDirectoryPickerIsRoots || (!data.parent && !isDriveRoot);
            document.getElementById('local-dir-picker-new-folder').disabled = localDirectoryPickerIsRoots;
            renderLocalDirectoryBookmarks();
            list.innerHTML = '';

            if (!data.directories.length) {
                list.innerHTML = '<div style="padding:10px; color:var(--text-muted); font-size:0.78rem;">No subfolders here. You can select this folder.</div>';
            } else data.directories.forEach(item => {
                const entry = typeof item === 'string' ? { name: item, path: item } : item;
                const row = document.createElement('button');
                row.type = 'button';
                row.style.cssText = 'width:100%; display:flex; align-items:center; gap:9px; padding:8px 10px; border:0; border-radius:6px; background:transparent; color:var(--text-primary); text-align:left; cursor:pointer; font:inherit; font-size:0.8rem;';
                row.innerHTML = '<span style="color:#60a5fa;">📁</span><span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;"></span><span style="margin-left:auto; color:var(--text-muted); font-size:0.68rem;">Open</span>';
                row.children[1].textContent = entry.name;
                row.onmouseenter = () => { row.style.background = 'var(--bg-card-hover)'; };
                row.onmouseleave = () => { row.style.background = 'transparent'; };
                row.onclick = () => loadLocalDirectories(entry.path).catch(showLocalDirectoryPickerError);
                list.appendChild(row);
            });
            appendLocalDirectoryBookmarks(list);
        }

        function showLocalDirectoryPickerError(err) {
            const error = document.getElementById('local-dir-picker-error');
            error.textContent = err.message;
            error.style.display = 'block';
        }

        function navigateLocalDirectoryInput() {
            const path = document.getElementById('local-dir-picker-path').value.trim();
            loadLocalDirectories(path).catch(showLocalDirectoryPickerError);
        }

        function navigateLocalDirectoryUp() {
            if (!localDirectoryPickerCurrent) return;
            const path = localDirectoryPickerCurrent.replace(/[\\/]+$/, '');
            // A drive root (for example C:\\) has no browsable parent; return to drive selection.
            if (/^[a-z]:$/i.test(path)) return loadLocalDirectories('').catch(showLocalDirectoryPickerError);
            const separatorIndex = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
            if (separatorIndex < 0) return loadLocalDirectories('');
            const parent = path.slice(0, separatorIndex) || path.slice(0, separatorIndex + 1);
            if (/^[a-z]:$/i.test(parent)) return loadLocalDirectories(parent + '\\');
            loadLocalDirectories(parent).catch(showLocalDirectoryPickerError);
        }

        async function createLocalDirectory() {
            if (localDirectoryPickerIsRoots || !localDirectoryPickerCurrent) return;
            const name = prompt('New folder name:');
            if (name === null) return;
            try {
                const response = await fetch('/api/local/directories/create', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path: localDirectoryPickerCurrent, name })
                });
                const raw = await response.text();
                let data;
                try { data = raw ? JSON.parse(raw) : {}; }
                catch (_) { throw new Error(`Folder creation returned ${response.status} ${response.statusText}.`); }
                if (!response.ok) throw new Error(data.error || 'Could not create folder.');
                await loadLocalDirectories(data.path);
            } catch (err) {
                showLocalDirectoryPickerError(err);
            }
        }

        function selectLocalDirectory() {
            if (localDirectoryPickerIsRoots || !localDirectoryPickerCurrent) return;
            const pathInput = document.getElementById('proj-path');
            pathInput.value = localDirectoryPickerCurrent;
            const nameInput = document.getElementById('proj-name');
            if (!nameInput.value.trim()) {
                const normalized = localDirectoryPickerCurrent.replace(/[\\/]+$/, '');
                const leaf = normalized.split(/[\\/]/).pop();
                if (leaf && !/^[a-z]:$/i.test(leaf)) nameInput.value = leaf;
            }
            closeLocalDirectoryPicker();
            pathInput.focus();
        }

        async function duplicateActiveProject() {
            if (!activeProject) return;
            const source = projects.find(project => project.name === activeProject);
            if (!source) return;

            const confirmed = await new Promise(resolve => {
                const old = document.getElementById('duplicate-ws-dialog');
                if (old) old.remove();
                const overlay = document.createElement('div');
                overlay.id = 'duplicate-ws-dialog';
                overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.65);backdrop-filter:blur(4px);';
                overlay.innerHTML = `
                    <div style="background:var(--bg-card);border:1px solid var(--border-color);border-radius:14px;padding:26px 28px 22px;max-width:400px;width:90%;box-shadow:0 20px 60px rgba(0,0,0,0.7);display:flex;flex-direction:column;gap:14px;">
                        <div style="display:flex;align-items:center;gap:10px;">
                            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="var(--accent-color)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>
                            <span style="font-size:1rem;font-weight:600;color:var(--text-primary);">Duplicate Workspace</span>
                        </div>
                        <div style="font-size:0.82rem;color:var(--text-secondary);line-height:1.6;">
                            Copy <strong style="color:var(--text-primary);">${source.name}</strong> into the next available numbered folder.
                        </div>
                        <div style="display:flex;flex-direction:column;gap:6px;">
                            <label style="display:flex;align-items:center;gap:10px;padding:9px 12px;background:var(--bg-main);border:1px solid var(--border-color);border-radius:8px;cursor:pointer;transition:all 0.15s;" id="dup-opt-copy-label">
                                <input type="radio" name="dup-mode" id="dup-mode-copy" value="copy" checked style="accent-color:var(--accent-color);cursor:pointer;">
                                <div>
                                    <div style="font-size:0.8rem;font-weight:600;color:var(--text-primary);">Copy files</div>
                                    <div style="font-size:0.7rem;color:var(--text-muted);margin-top:1px;">Excludes .git · venv · node_modules · __pycache__ · dist · build</div>
                                </div>
                            </label>
                            <label style="display:flex;align-items:center;gap:10px;padding:9px 12px;background:var(--bg-main);border:1px solid var(--border-color);border-radius:8px;cursor:pointer;transition:all 0.15s;" id="dup-opt-empty-label">
                                <input type="radio" name="dup-mode" id="dup-mode-empty" value="empty" style="accent-color:var(--accent-color);cursor:pointer;">
                                <div>
                                    <div style="font-size:0.8rem;font-weight:600;color:var(--text-primary);">Empty folder</div>
                                    <div style="font-size:0.7rem;color:var(--text-muted);margin-top:1px;">Create a blank workspace with the same settings &amp; theme</div>
                                </div>
                            </label>
                        </div>
                        <div style="display:flex;gap:8px;justify-content:flex-end;">
                            <button id="dup-cancel" style="padding:8px 16px;background:none;border:1px solid var(--border-color);border-radius:8px;color:var(--text-secondary);font-size:0.82rem;cursor:pointer;transition:all 0.2s;"
                                onmouseenter="this.style.borderColor='var(--accent-color)';this.style.color='var(--text-primary)'"
                                onmouseleave="this.style.borderColor='var(--border-color)';this.style.color='var(--text-secondary)'">Cancel</button>
                            <button id="dup-confirm" style="padding:8px 18px;background:rgba(37,99,235,0.15);border:1px solid rgba(37,99,235,0.45);border-radius:8px;color:#60a5fa;font-size:0.82rem;font-weight:600;cursor:pointer;transition:all 0.2s;"
                                onmouseenter="this.style.background='rgba(37,99,235,0.28)';this.style.borderColor='rgba(37,99,235,0.7)'"
                                onmouseleave="this.style.background='rgba(37,99,235,0.15)';this.style.borderColor='rgba(37,99,235,0.45)'">⎘ Duplicate</button>
                        </div>
                    </div>`;
                document.body.appendChild(overlay);
                const close = r => { overlay.remove(); resolve(r); };
                document.getElementById('dup-cancel').onclick = () => close(null);
                document.getElementById('dup-confirm').onclick = () => close(document.getElementById('dup-mode-empty').checked ? 'empty' : 'copy');
                overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(null); });
            });
            if (!confirmed) return;

            const button = document.getElementById('workspace-duplicate-btn');
            if (button) {
                button.disabled = true;
                button.title = 'Copying workspace…';
                button.style.opacity = '0.55';
            }

            try {
                const response = await fetch(`/api/projects/${encodeURIComponent(activeProject)}/duplicate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ empty_only: confirmed === 'empty' })
                });
                const data = await response.json();
                if (!response.ok) {
                    alert(data.error || 'Failed to duplicate workspace.');
                    return;
                }

                projects = data.projects || projects;
                handleSearch();

                // Show a brief status so the transition doesn't feel frozen
                const statusToast = document.createElement('div');
                statusToast.style.cssText = 'position:fixed;bottom:54px;left:50%;transform:translateX(-50%);background:var(--bg-card);border:1px solid var(--border-color);border-radius:8px;padding:8px 18px;font-size:0.78rem;color:var(--text-secondary);z-index:9999;pointer-events:none;';
                statusToast.textContent = `Switching to ${data.name}…`;
                document.body.appendChild(statusToast);

                await selectProject(data.name);
                statusToast.remove();
            } catch (err) {
                console.error('Error duplicating workspace:', err);
                alert('Could not duplicate the workspace. Check the server log for details.');
            } finally {
                if (button) {
                    button.disabled = false;
                    button.title = 'Duplicate active workspace';
                    button.style.opacity = '';
                }
            }
        }

        async function handleAddProject(event) {
            event.preventDefault();
            const errorMsg = document.getElementById('modal-error-msg');
            errorMsg.style.display = 'none';
            document.getElementById('create-folder-hint').style.display = 'none';

            const name = document.getElementById('proj-name').value;
            const path = document.getElementById('proj-path').value;
            const androidPath = document.getElementById('proj-android-path').value;
            const category = document.getElementById('proj-category').value;

            try {
                const response = await fetch('/api/projects', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: name, path: path, androidPath: androidPath, category: category })
                });

                const data = await response.json();

                if (!response.ok) {
                    errorMsg.innerText = data.error || "Failed to add workspace folder";
                    errorMsg.style.display = 'block';
                    // Show "Create Folder" button only when the path doesn't exist
                    if (data.error && data.error.includes('does not exist')) {
                        document.getElementById('create-folder-hint').style.display = 'block';
                        createFolderPathField = data.pathField === 'androidPath' ? 'proj-android-path' : 'proj-path';
                    }
                    return;
                }

                projects = data;
                handleSearch();
                closeAddModal();
                selectProject(name);
            } catch (err) {
                errorMsg.innerText = "Connection error. Please ensure background server is running.";
                errorMsg.style.display = 'block';
                console.error("Error adding workspace:", err);
            }
        }

        async function createFolderAndSubmit() {
            const path = document.getElementById(createFolderPathField).value.trim();
            const btn = document.getElementById('create-folder-btn');
            const errorMsg = document.getElementById('modal-error-msg');
            if (!path) return;

            btn.disabled = true;
            btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" style="animation:spin 0.8s linear infinite"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"/><path d="M12 2a10 10 0 0 1 10 10"/></svg> Creating...`;

            try {
                const res = await fetch('/api/mkdir', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path: path })
                });
                const data = await res.json();
                if (!res.ok) {
                    errorMsg.innerText = data.error || "Failed to create folder";
                    errorMsg.style.display = 'block';
                    btn.disabled = false;
                    btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg> Create Folder &amp; Add Workspace`;
                    return;
                }
                // Folder created — now submit the form
                document.getElementById('create-folder-hint').style.display = 'none';
                document.getElementById('add-project-form').requestSubmit();
            } catch (err) {
                errorMsg.innerText = "Connection error while creating folder.";
                errorMsg.style.display = 'block';
                btn.disabled = false;
                btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg> Create Folder &amp; Add Workspace`;
            }
        }

        const themePresets = {
            dracula: {
                theme: { background: '#282a36', foreground: '#f8f8f2', cursor: '#f1fa8c', borderColor: '#44475a', scrollbarColor: '#6272a4', scrollbarIdleColor: '#1e1f29' },
                cardTheme: { bgColor: '#1e1f29', textColor: '#f8f8f2', pathColor: '#6272a4', accentColor: '#bd93f9' }
            },
            nord: {
                theme: { background: '#2e3440', foreground: '#d8dee9', cursor: '#88c0d0', borderColor: '#3b4252', scrollbarColor: '#4c566a', scrollbarIdleColor: '#242933' },
                cardTheme: { bgColor: '#242933', textColor: '#eceff4', pathColor: '#4c566a', accentColor: '#81a1c1' }
            },
            monokai: {
                theme: { background: '#272822', foreground: '#f8f8f2', cursor: '#f92672', borderColor: '#3e3d32', scrollbarColor: '#75715e', scrollbarIdleColor: '#1e1f1c' },
                cardTheme: { bgColor: '#1e1f1c', textColor: '#f8f8f2', pathColor: '#75715e', accentColor: '#a6e22e' }
            },
            solarized: {
                theme: { background: '#002b36', foreground: '#839496', cursor: '#b58900', borderColor: '#073642', scrollbarColor: '#586e75', scrollbarIdleColor: '#001f27' },
                cardTheme: { bgColor: '#001f27', textColor: '#93a1a1', pathColor: '#586e75', accentColor: '#268bd2' }
            },
            onedark: {
                theme: { background: '#282c34', foreground: '#abb2bf', cursor: '#528bff', borderColor: '#3e4452', scrollbarColor: '#5c6370', scrollbarIdleColor: '#1e222b' },
                cardTheme: { bgColor: '#1e222b', textColor: '#abb2bf', pathColor: '#5c6370', accentColor: '#61afef' }
            },
            cyberpunk: {
                theme: { background: '#000b19', foreground: '#00ffcc', cursor: '#ff007f', borderColor: '#ff007f', scrollbarColor: '#ff0055', scrollbarIdleColor: '#000610' },
                cardTheme: { bgColor: '#000610', textColor: '#00ffcc', pathColor: '#ff0055', accentColor: '#ffe600' }
            }
        };

        function applyPresetTheme(presetName) {
            if (presetName === 'custom') return;
            const preset = themePresets[presetName];
            if (!preset) return;
            
            document.getElementById('theme-bg').value = preset.theme.background;
            document.getElementById('theme-fg').value = preset.theme.foreground;
            document.getElementById('theme-cursor').value = preset.theme.cursor;
            document.getElementById('theme-border').value = preset.theme.borderColor;
            document.getElementById('theme-scrollbar').value = preset.theme.scrollbarColor;
            document.getElementById('theme-scrollbar-idle').value = preset.theme.scrollbarIdleColor;
            
            document.getElementById('card-bg').value = preset.cardTheme.bgColor;
            document.getElementById('card-fg').value = preset.cardTheme.textColor;
            document.getElementById('card-path').value = preset.cardTheme.pathColor;
            document.getElementById('card-accent').value = preset.cardTheme.accentColor;
        }

        function detectPresetFromColors(theme, cardTheme) {
            for (const [key, preset] of Object.entries(themePresets)) {
                const matchTheme = 
                    preset.theme.background.toLowerCase() === theme.background.toLowerCase() &&
                    preset.theme.foreground.toLowerCase() === theme.foreground.toLowerCase() &&
                    preset.theme.cursor.toLowerCase() === theme.cursor.toLowerCase() &&
                    preset.theme.borderColor.toLowerCase() === (theme.borderColor || '#232c3d').toLowerCase() &&
                    preset.theme.scrollbarColor.toLowerCase() === (theme.scrollbarColor || '#475569').toLowerCase() &&
                    preset.theme.scrollbarIdleColor.toLowerCase() === (theme.scrollbarIdleColor || '#2d3748').toLowerCase();
                    
                const matchCard = 
                    preset.cardTheme.bgColor.toLowerCase() === cardTheme.bgColor.toLowerCase() &&
                    preset.cardTheme.textColor.toLowerCase() === cardTheme.textColor.toLowerCase() &&
                    preset.cardTheme.pathColor.toLowerCase() === (cardTheme.pathColor || '#94a3b8').toLowerCase() &&
                    preset.cardTheme.accentColor.toLowerCase() === cardTheme.accentColor.toLowerCase();
                    
                if (matchTheme && matchCard) {
                    return key;
                }
            }
            return 'custom';
        }

        // Customize Theme Modal Dialog Controls
        function openThemeModal() {
            if (!contextProject) return;

            document.getElementById('theme-modal-subtitle').innerText = `Workspace: ${contextProject.name}`;
            
            // Populate workspace name and path inputs
            document.getElementById('theme-proj-name').value = contextProject.name;
            document.getElementById('theme-proj-path').value = contextProject.windowsPath || (contextProject.runtimePlatform === 'windows' ? contextProject.path : '') || '';
            document.getElementById('theme-proj-android-path').value = contextProject.androidPath || '';
            document.getElementById('theme-proj-category').value = contextProject.category || '';
            document.getElementById('theme-proj-git-remote').value = contextProject.gitRemote || '';
            document.getElementById('theme-proj-hide-git-init').checked = !!contextProject.hideGitInit;
            const gitSyncButton = document.getElementById('workspace-git-sync-btn');
            gitSyncButton.disabled = !contextProject.gitRemote;
            gitSyncButton.title = contextProject.gitRemote ? 'Fetch remote changes, or clone if the workspace folder is missing' : 'Add and save a Git remote URL first';
            
            // Populate category datalist with unique categories
            const dataList = document.getElementById('theme-proj-category-list');
            if (dataList && projects) {
                const uniqueCategories = [...new Set(projects.map(p => p.category).filter(c => c && c.trim() !== ''))].sort();
                dataList.innerHTML = uniqueCategories.map(cat => `<option value="${cat}"></option>`).join('');
            }
            
            const theme = contextProject.theme || {
                background: '#000000',
                foreground: '#d1d5db',
                cursor: '#3b82f6',
                borderColor: '#232c3d',
                scrollbarColor: '#475569',
                scrollbarIdleColor: '#2d3748'
            };
            const cardTheme = contextProject.cardTheme || {
                bgColor: '#161c26',
                textColor: '#f1f5f9',
                pathColor: '#94a3b8',
                accentColor: '#2563eb'
            };
            
            document.getElementById('theme-bg').value = theme.background;
            document.getElementById('theme-fg').value = theme.foreground;
            document.getElementById('theme-cursor').value = theme.cursor;
            document.getElementById('theme-border').value = theme.borderColor || '#232c3d';
            document.getElementById('theme-scrollbar').value = theme.scrollbarColor || '#475569';
            document.getElementById('theme-scrollbar-idle').value = theme.scrollbarIdleColor || '#2d3748';
            
            document.getElementById('card-bg').value = cardTheme.bgColor;
            document.getElementById('card-fg').value = cardTheme.textColor;
            document.getElementById('card-path').value = cardTheme.pathColor || '#94a3b8';
            document.getElementById('card-accent').value = cardTheme.accentColor;

            // Detect matching preset
            const currentPreset = detectPresetFromColors(theme, cardTheme);
            document.getElementById('theme-preset-select').value = currentPreset;

            // Bind manual picker changes to revert preset selection to 'custom'
            const pickers = [
                'theme-bg', 'theme-fg', 'theme-cursor', 'theme-border', 'theme-scrollbar', 'theme-scrollbar-idle',
                'card-bg', 'card-fg', 'card-path', 'card-accent'
            ];
            pickers.forEach(id => {
                const el = document.getElementById(id);
                if (el && !el.dataset.boundPresetWatcher) {
                    el.dataset.boundPresetWatcher = 'true';
                    el.addEventListener('input', () => {
                        document.getElementById('theme-preset-select').value = 'custom';
                    });
                }
            });

            // Populate Copy Style dropdown
            const copySelect = document.getElementById('copy-style-select');
            copySelect.innerHTML = '<option value="">📋 Copy Style From...</option>';
            projects.forEach(p => {
                if (p.name !== contextProject.name) {
                    const opt = document.createElement('option');
                    opt.value = p.name;
                    opt.innerText = p.name;
                    copySelect.appendChild(opt);
                }
            });



            document.getElementById('theme-modal').classList.add('show');
        }

        function closeThemeModal() {
            document.getElementById('theme-modal').classList.remove('show');
        }

        function isTransientProjectCheckError(status) {
            return typeof status?.error === 'string' && /^(failed to fetch|networkerror|load failed)$/i.test(status.error.trim());
        }
        function loadSavedProjectCheckResults(key) {
            try {
                const saved = JSON.parse(localStorage.getItem(key) || '{}');
                const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
                return new Map(Object.entries(saved).filter(([, status]) => status?.checkedAt >= cutoff && !isTransientProjectCheckError(status)));
            } catch (_) { return new Map(); }
        }
        function saveProjectCheckResults(key, map) {
            try { localStorage.setItem(key, JSON.stringify(Object.fromEntries([...map].filter(([, status]) => status?.checkedAt && !isTransientProjectCheckError(status))))); }
            catch (error) { console.warn('Could not save project check results:', error); }
        }
        const rcloneProjectStatusByName = loadSavedProjectCheckResults('rclone-project-check-results-v1');
        const rcloneModalSyncStatusByName = new Map();
        let rcloneFileListProject = '';
        function openRcloneFilesPopup(projectName) {
            rcloneFileListProject = projectName;
            const modal = document.getElementById('rclone-files-modal');
            const search = document.getElementById('rclone-files-search');
            if (search) search.value = '';
            if (modal) modal.classList.add('show');
            renderRcloneFilesPopup();
            requestAnimationFrame(() => search?.focus());
        }
        function closeRcloneFilesModal() {
            document.getElementById('rclone-files-modal')?.classList.remove('show');
        }
        function renderRcloneFilesPopup() {
            const list = document.getElementById('rclone-files-list');
            const status = rcloneProjectStatusByName.get(rcloneFileListProject);
            if (!list) return;
            if (!status) { list.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted);">No check result is available.</div>'; return; }
            const groups = [
                ['Changed', status.changedFiles || [], '#fbbf24'],
                ['Missing', status.missingFiles || [], '#fb923c'],
                ['Symlinks', status.symlinkFiles || [], '#a78bfa'],
                ['Other check messages', status.otherLines || [], '#f87171']
            ];
            const query = (document.getElementById('rclone-files-search')?.value || '').trim().toLocaleLowerCase();
            const sortKey = document.getElementById('rclone-files-sort')?.value || 'name-asc';
            const [sortField, sortDirection] = sortKey.split('-');
            const fileInfo = status.fileInfo || {};
            const filtered = groups.map(([label, items, color]) => [label, items.filter(item => String(item).toLocaleLowerCase().includes(query)), color]).filter(([, items]) => items.length);
            for (const group of filtered) group[1].sort((a, b) => {
                const aInfo = fileInfo[a] || {}, bInfo = fileInfo[b] || {};
                let comparison = sortField === 'size' ? (aInfo.size ?? -1) - (bInfo.size ?? -1)
                    : sortField === 'modified' ? (aInfo.modified ?? -1) - (bInfo.modified ?? -1)
                    : String(a).localeCompare(String(b), undefined, {sensitivity:'base', numeric:true});
                if (sortDirection === 'desc') comparison *= -1;
                return comparison || String(a).localeCompare(String(b), undefined, {sensitivity:'base', numeric:true});
            });
            const total = groups.reduce((sum, [, items]) => sum + items.length, 0);
            const shown = filtered.reduce((sum, [, items]) => sum + items.length, 0);
            document.getElementById('rclone-files-title').textContent = `${rcloneFileListProject} · check files`;
            document.getElementById('rclone-files-subtitle').textContent = `${shown.toLocaleString()} of ${total.toLocaleString()} entries${query ? ' match your search' : ''}`;
            list.innerHTML = filtered.length ? filtered.map(([label, items, color]) => `
                <section data-testid="rclone-file-group" style="margin-bottom:14px;">
                    <h3 style="margin:0 0 6px;font-size:.72rem;color:${color};font-weight:700;">${escapeHtml(label)} · ${items.length.toLocaleString()}${items.some(item => fileInfo[item]?.size != null) ? (() => { const totalBytes = items.reduce((sum, item) => sum + (Number(fileInfo[item]?.size) || 0), 0); const totalColor = totalBytes >= 100 * 1024 * 1024 ? '#f87171' : totalBytes >= 10 * 1024 * 1024 ? '#fb923c' : totalBytes >= 1024 * 1024 ? '#fbbf24' : totalBytes >= 100 * 1024 ? '#a3e635' : '#4ade80'; return ` <span title="Sum of available local file sizes; unavailable files are excluded" style="margin-left:5px;color:${totalColor};font-weight:600;">· ${syncStatusSummaryBytes(totalBytes)} total</span>`; })() : ''}</h3>
                    <div style="border:1px solid var(--border-color);border-radius:7px;overflow:hidden;">${items.map((item, index) => { const info = fileInfo[item] || {}; const size = info.size == null ? '—' : syncStatusSummaryBytes(info.size); const bytes = Number(info.size); const sizeColor = !Number.isFinite(bytes) ? '#64748b' : bytes >= 100 * 1024 * 1024 ? '#f87171' : bytes >= 10 * 1024 * 1024 ? '#fb923c' : bytes >= 1024 * 1024 ? '#fbbf24' : bytes >= 100 * 1024 ? '#a3e635' : '#4ade80'; const modified = info.modified == null ? '—' : new Date(info.modified * 1000).toLocaleString(); return `<div data-testid="rclone-file-entry" style="display:flex;align-items:center;gap:12px;padding:6px 9px;border-bottom:1px solid var(--border-color);font-size:.68rem;${index === items.length - 1 ? 'border-bottom:0;' : ''}"><code style="flex:1;min-width:0;font:inherit;font-family:'Fira Code',monospace;color:var(--text-primary);white-space:pre-wrap;overflow-wrap:anywhere;">${escapeHtml(String(item))}</code><span title="File size" style="flex-shrink:0;padding:2px 6px;border-radius:8px;background:${sizeColor}1c;color:${sizeColor};white-space:nowrap;font-variant-numeric:tabular-nums;">${size}</span><span title="Last modified" style="flex-shrink:0;width:138px;text-align:right;color:var(--text-muted);white-space:nowrap;">${escapeHtml(modified)}</span></div>`; }).join('')}</div>
                </section>`).join('') : `<div style="padding:24px;text-align:center;color:var(--text-muted);font-size:.78rem;">${query ? 'No files match this search.' : 'No file details were returned for this check.'}</div>`;
        }
        function syncStatusSummaryBytes(bytes) {
            const value = Number(bytes) || 0;
            if (value < 1024) return `${Math.round(value)} B`;
            const units = ['KiB','MiB','GiB','TiB'];
            const unitIndex = Math.min(Math.floor(Math.log(value) / Math.log(1024)) - 1, units.length - 1);
            return `${(value / Math.pow(1024, unitIndex + 1)).toFixed(2)} ${units[unitIndex]}`;
        }
        function openRcloneProjectsModal() {
            renderRcloneProjectsModal();
            document.getElementById('rclone-projects-modal').classList.add('show');
        }
        function closeRcloneProjectsModal() {
            document.getElementById('rclone-projects-modal').classList.remove('show');
        }
        function renderRcloneProjectsModal() {
            const list = document.getElementById('rclone-projects-list');
            const linked = (projects || []).filter(project => project.hasRcloneDestination);
            if (!linked.length) {
                list.innerHTML = '<div style="padding:30px 12px;text-align:center;color:var(--text-muted);font-size:.82rem;">No workspaces have an Rclone destination saved. Configure one in the Rclone settings.</div>';
                return;
            }
            linked.sort((a, b) => {
                const priority = project => {
                    const syncState = rcloneModalSyncStatusByName.get(project.name)?.state;
                    const status = rcloneProjectStatusByName.get(project.name);
                    if (status?.error || Number(status?.differences) > 0 || Number(status?.errors) > 0 || Number(status?.missing) > 0) return 0;
                    if (syncState === 'syncing') return 1;
                    if (syncState === 'queued') return 2;
                    return 3;
                };
                return priority(a) - priority(b);
            });
            list.innerHTML = linked.map(project => {
                const status = rcloneProjectStatusByName.get(project.name);
                const syncStatus = rcloneModalSyncStatusByName.get(project.name);
                const isInSyncBatch = !!(rcloneModalSyncRunning && rcloneModalSyncQueue?.some(item => item.name === project.name));
                const hasError = !syncStatus && !!status?.error;
                const hasDiff = !syncStatus && !hasError && (Number(status?.differences) > 0 || Number(status?.errors) > 0 || Number(status?.missing) > 0);
                const isChecking = !syncStatus && !hasError && !hasDiff && status?.summary === 'Checking…';
                const isQueued  = !syncStatus && !hasError && !hasDiff && status?.summary === 'Queued…';
                const cardStyle = syncStatus?.state === 'failed'
                    ? 'border:1px solid rgba(248,113,113,.5);background:linear-gradient(135deg,rgba(127,29,29,.12),var(--bg-card));'
                    : syncStatus?.state === 'syncing'
                        ? 'border:1px solid rgba(96,165,250,.48);background:linear-gradient(135deg,rgba(30,64,175,.1),var(--bg-card));'
                        : syncStatus?.state === 'queued'
                            ? 'border:1px solid rgba(251,191,36,.4);background:linear-gradient(135deg,rgba(120,83,12,.12),var(--bg-card));'
                            : syncStatus?.state === 'synced'
                                ? 'border:1px solid rgba(52,211,153,.38);background:linear-gradient(135deg,rgba(6,95,70,.1),var(--bg-card));'
                                : hasError
                                    ? 'border:1px solid rgba(248,113,113,.55);background:linear-gradient(135deg,rgba(127,29,29,.18),var(--bg-card));box-shadow:0 0 14px rgba(248,113,113,.07);'
                                    : hasDiff
                                        ? 'border:1px solid rgba(251,191,36,.5);background:linear-gradient(135deg,rgba(120,83,12,.2),var(--bg-card));box-shadow:0 0 14px rgba(251,191,36,.06);'
                                        : 'border:1px solid var(--border-color);background:var(--bg-card);';

                // Use pre-parsed categories from server; fall back to JS parsing if unavailable
                let changedFiles = status?.changedFiles || [];
                let missingFiles = status?.missingFiles || [];
                let symlinkFiles = status?.symlinkFiles || [];
                let otherLines   = status?.otherLines   || [];
                if (!changedFiles.length && !missingFiles.length && !symlinkFiles.length && status?.details?.length) {
                    for (const line of status.details) {
                        const m = line.match(/(?:ERROR|NOTICE)[: ]+(.+?): (.+)$/i);
                        if (m) {
                            const [, filePath, reason] = m;
                            const rl = reason.toLowerCase();
                            if (rl.includes('sizes differ')) changedFiles.push(filePath.trim());
                            else if (rl.includes('not in')) missingFiles.push(filePath.trim());
                            else if (rl.includes('symlink')) symlinkFiles.push(filePath.trim());
                            else if (!line.toLowerCase().includes('union root')) otherLines.push(line);
                        } else if (!line.toLowerCase().includes('union root')) {
                            otherLines.push(line);
                        }
                    }
                }

                const pill = (label, count, color, bg) => count > 0
                    ? `<span style="display:inline-flex;align-items:center;gap:3px;padding:2px 7px;border-radius:10px;background:${bg};border:1px solid ${color}66;color:${color};font-size:.62rem;font-weight:700;">${label} <span>${count}</span></span>`
                    : '';

                const fileList = (files, color, category) => files.length
                    ? `<div style="margin-top:5px;display:flex;flex-direction:column;gap:1px;">${files.slice(0,8).map(f =>
                        `<div style="display:flex;align-items:center;gap:5px;padding:2px 0;">
                            <span style="color:${color};font-size:.6rem;flex-shrink:0;">●</span>
                            <code style="font-size:.64rem;color:#cbd5e1;font-family:'Fira Code',monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">${escapeHtml(f)}</code>
                        </div>`).join('')}${files.length > 8 ? `<button type="button" class="rclone-file-more" data-project="${escapeHtml(project.name)}" data-category="${category}" style="margin:2px 0 0 14px;padding:0;border:0;background:none;color:#60a5fa;font:.62rem 'Fira Code',monospace;text-align:left;cursor:pointer;">+${files.length - 8} more · view all</button>` : ''}</div>`
                    : '';

                let statusHtml = '';
                if (status) {
                    if (isChecking || isQueued) {
                        statusHtml = `<div style="font-size:.7rem;color:var(--text-muted);margin-top:5px;display:flex;align-items:center;gap:5px;">
                            <span style="width:8px;height:8px;border-radius:50%;background:#60a5fa;animation:pulse 1.2s infinite;display:inline-block;"></span>
                            ${escapeHtml(status.summary)}
                        </div>`;
                    } else if (hasError) {
                        statusHtml = `<div style="font-size:.7rem;color:#f87171;margin-top:5px;">${escapeHtml(status.error)}</div>`;
                    } else if (status.ok === false || hasDiff) {
                        statusHtml = `<div style="display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin-top:6px;">
                            ${pill('changed', changedFiles.length || Number(status.differences) - (missingFiles.length || Number(status.missing)), '#fbbf24', 'rgba(251,191,36,.1)')}
                            ${pill('missing', missingFiles.length || Number(status.missing), '#fb923c', 'rgba(251,146,60,.1)')}
                            ${pill('errors', Number(status.errors), '#f87171', 'rgba(248,113,113,.1)')}
                            ${pill('symlinks', symlinkFiles.length, '#a78bfa', 'rgba(167,139,250,.1)')}
                            ${status.matching != null ? `<span style="font-size:.62rem;color:#34d399;padding:2px 0;">✓ ${Number(status.matching).toLocaleString()} matching</span>` : ''}
                        </div>
                        ${fileList(changedFiles, '#fbbf24', 'changed')}
                        ${fileList(missingFiles, '#fb923c', 'missing')}
                        ${fileList(symlinkFiles, '#a78bfa', 'symlinks')}
                        ${otherLines.length && !changedFiles.length && !missingFiles.length ? `<details style="margin-top:5px;"><summary style="cursor:pointer;color:var(--text-muted);font-size:.65rem;">Show raw output</summary><pre style="white-space:pre-wrap;word-break:break-word;max-height:120px;overflow:auto;margin:4px 0 0;color:#94a3b8;font-size:.62rem;">${escapeHtml(otherLines.join('\n'))}</pre></details>` : ''}`;
                    } else if (status.matching != null) {
                        statusHtml = `<div style="font-size:.7rem;color:#34d399;margin-top:5px;display:flex;align-items:center;gap:4px;">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                            In sync · ${Number(status.matching).toLocaleString()} matching files
                        </div>`;
                    }
                }

                const checkedLabel = !syncStatus && status?.checkedAt
                    ? `<span style="font-size:.6rem;color:var(--text-muted);margin-left:4px;">· ${new Intl.DateTimeFormat(undefined,{timeStyle:'short'}).format(status.checkedAt)}</span>`
                    : '';
                const checkStatusHtml = syncStatus ? '' : statusHtml;
                let syncStatusHtml = '';
                let syncPercentHtml = '';
                if (syncStatus?.state === 'queued') {
                    syncStatusHtml = '<div style="margin-top:5px;font-size:.66rem;color:#fbbf24;">◷ Queued for sync</div>';
                } else if (syncStatus?.state === 'syncing') {
                    const progressPercent = Math.max(0, Math.min(100, Number(syncStatus.progress) || 0));
                    const progressTag = (label, tone = '#93c5fd') => `<span style="display:inline-flex;align-items:center;padding:3px 7px;border:1px solid ${tone}44;border-radius:999px;background:${tone}12;color:${tone};font-size:.61rem;font-weight:600;white-space:nowrap;">${escapeHtml(label)}</span>`;
                    syncPercentHtml = '';
                    syncStatusHtml = `<div style="margin-top:6px;display:flex;align-items:center;gap:7px;font-size:.66rem;"><span style="display:flex;align-items:center;gap:6px;color:#60a5fa;white-space:nowrap;"><span style="width:7px;height:7px;border-radius:50%;background:#60a5fa;animation:pulse 1.2s infinite;flex-shrink:0;"></span>Syncing <strong style="margin-left:2px;font-size:.9rem;line-height:1;font-weight:800;letter-spacing:-.03em;color:#93c5fd;font-variant-numeric:tabular-nums;">${Math.floor(progressPercent)}%</strong></span><span style="margin-left:auto;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:4px;">${syncStatus.totalBytes ? progressTag(`${syncStatusSummaryBytes(syncStatus.bytes || 0)} / ${syncStatusSummaryBytes(syncStatus.totalBytes)}`, '#c4b5fd') : ''}${syncStatus.speed ? progressTag(`${syncStatus.speed} /s`, '#34d399') : ''}${syncStatus.eta && syncStatus.eta !== '-' ? progressTag(`ETA ${syncStatus.eta}`, '#fbbf24') : ''}</span></div><div style="height:5px;margin-top:6px;overflow:hidden;border-radius:5px;background:rgba(148,163,184,.16);"><div style="height:100%;width:${progressPercent}%;background:linear-gradient(90deg,#3b82f6,#22d3ee);transition:width .3s;"></div></div>`;
                } else if (syncStatus?.state === 'synced') {
                    const syncSummary = [`${Number(syncStatus.copied || 0)} copied`, `${Number(syncStatus.removed || 0)} removed`, `${Number(syncStatus.notices || 0)} notices`].join(' · ');
                    syncStatusHtml = `<div style="margin-top:6px;display:flex;align-items:center;flex-wrap:wrap;gap:5px;font-size:.66rem;color:#34d399;"><strong style="font-weight:700;">✓ Synced</strong><span style="padding:3px 7px;border:1px solid rgba(52,211,153,.25);border-radius:999px;background:rgba(52,211,153,.08);">${escapeHtml(syncStatusSummaryBytes(syncStatus.bytes))} transferred</span>${syncStatus.speed ? `<span style="padding:3px 7px;border:1px solid rgba(52,211,153,.25);border-radius:999px;background:rgba(52,211,153,.08);">${escapeHtml(syncStatus.speed)} /s</span>` : ''}${syncStatus.transferCount ? `<span style="padding:3px 7px;border:1px solid rgba(96,165,250,.25);border-radius:999px;background:rgba(96,165,250,.08);color:#93c5fd;">${Number(syncStatus.transferCount)} transfers</span>` : ''}<span style="color:var(--text-muted);">${escapeHtml(syncSummary)}</span></div>`;
                } else if (syncStatus?.state === 'failed') {
                    syncStatusHtml = `<div style="margin-top:5px;font-size:.66rem;color:#f87171;">Sync failed · ${escapeHtml(syncStatus.error || 'Rclone sync failed.')}</div>`;
                }
                const syncFileEventsHtml = syncStatus?.fileEvents?.length
                    ? `<div aria-label="Sync file activity · ${syncStatus.fileEvents.length} files" style="display:flex;flex-direction:column;gap:2px;margin-top:5px;max-height:104px;overflow:auto;overscroll-behavior:contain;">${[...syncStatus.fileEvents].reverse().map(item => `<div data-testid="rclone-sync-file-event" style="display:flex;align-items:flex-start;gap:6px;padding:3px 6px;border-radius:4px;background:rgba(148,163,184,.05);font-size:.63rem;line-height:1.4;"><span style="flex-shrink:0;color:${item.color};font-weight:700;">${escapeHtml(item.kind)}</span><code title="${escapeHtml(item.text)}" style="min-width:0;overflow-wrap:anywhere;color:#cbd5e1;font:inherit;">${escapeHtml(item.text)}</code></div>`).join('')}</div>`
                    : '';
                const syncButtonLabel = isInSyncBatch
                    ? (rcloneModalSyncCurrentProject === project.name ? 'Syncing…' : rcloneModalSyncCompletedProjects.has(project.name) ? 'Done' : 'Queued')
                    : '';
                const pullOnly = project.runtimePlatform !== 'windows' && !!project.androidPullOnly;
                const syncDirection = pullOnly ? 'dst_to_src' : 'src_to_dst';
                const syncDirectionLabel = pullOnly ? 'Sync destination to source' : 'Sync source to destination';
                const syncButtonColor = pullOnly
                    ? 'border:1px solid rgba(251,146,60,.55);background:rgba(251,146,60,.1);color:#fb923c;'
                    : 'border:1px solid rgba(34,197,94,.45);background:rgba(34,197,94,.08);color:#4ade80;';

                return `<div style="display:flex;align-items:flex-start;gap:12px;padding:11px 12px;${cardStyle}border-radius:9px;">
                    <div style="min-width:0;flex:1;">
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                            <span style="font-size:.83rem;font-weight:600;color:var(--text-primary);">${escapeHtml(project.name)}</span>${checkedLabel}
                        </div>
                        <div style="font-size:.66rem;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:3px;">${escapeHtml(project.rcloneDestination || 'Configured Rclone remote')}</div>
                        <div style="font-size:.64rem;color:${project.pathExists ? '#94a3b8' : '#f87171'};margin-top:2px;">${project.pathExists ? escapeHtml(project.path || '') : 'Workspace folder missing'}</div>
                        ${checkStatusHtml}
                        ${syncStatusHtml}
                        ${syncFileEventsHtml}
                    </div>
                    <div style="display:flex;align-items:center;justify-content:flex-end;gap:5px;flex-shrink:0;">
                        ${syncPercentHtml}
                        <button type="button" class="rclone-project-select" data-project="${escapeHtml(project.name)}" aria-label="Select workspace" title="Select workspace" style="width:34px;height:29px;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;padding:0;border:1px solid rgba(196,181,253,.45);border-radius:6px;background:rgba(196,181,253,.08);color:#c4b5fd;cursor:pointer;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3v17l4-4 3 5 3-1-3-5h6L5 3z"/></svg></button>
                        <button type="button" class="rclone-project-check" data-project="${escapeHtml(project.name)}" ${project.pathExists && !isInSyncBatch ? '' : 'disabled'} aria-label="Check differences" title="Check differences" style="width:34px;height:29px;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;padding:0;border:1px solid rgba(96,165,250,.45);border-radius:6px;background:rgba(96,165,250,.08);color:#60a5fa;cursor:pointer;${isInSyncBatch ? 'opacity:.55;' : ''}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.8" cy="10.8" r="7.2"/><path d="m16.2 16.2 4.3 4.3"/></svg></button>
                        <button type="button" class="rclone-project-sync" data-project="${escapeHtml(project.name)}" data-direction="${syncDirection}" ${project.pathExists && !syncButtonLabel ? '' : 'disabled'} aria-label="${syncButtonLabel || syncDirectionLabel}" title="${syncButtonLabel || syncDirectionLabel}" style="width:34px;height:29px;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;padding:0;${syncButtonColor}border-radius:6px;cursor:pointer;${syncButtonLabel ? 'opacity:.72;' : ''}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="1 4 1 10 7 10"/><polyline points="23 20 23 14 17 14"/><path d="M20.49 9A9 9 0 0 0 5.64 5.64L1 10m22 4-4.64 4.36A9 9 0 0 1 3.51 15"/></svg></button>
                    </div>
                </div>`;
            }).join('');
            list.querySelectorAll('.rclone-project-check').forEach(button => button.addEventListener('click', () => checkRcloneProject(button.dataset.project, button)));
            list.querySelectorAll('.rclone-file-more').forEach(button => button.addEventListener('click', () => openRcloneFilesPopup(button.dataset.project)));
            list.querySelectorAll('.rclone-project-select').forEach(button => button.addEventListener('click', () => selectRcloneProjectInTerminal(button.dataset.project)));
            list.querySelectorAll('.rclone-project-sync').forEach(button => {
                const projectName = button.dataset.project;
                const direction = button.dataset.direction || 'src_to_dst';
                button.addEventListener('click', () => syncRcloneProjectToDestination(projectName, button, direction));
            });
            list.querySelectorAll('.rclone-project-sync-raw').forEach(details => details.addEventListener('toggle', () => {
                const syncStatus = rcloneModalSyncStatusByName.get(details.dataset.project);
                if (syncStatus) syncStatus.rawOpen = details.open;
            }));
            const rcloneMessage = document.getElementById('rclone-projects-message');
            if (rcloneMessage && !rcloneProjectCheckRunning) {
                const checkedRclone = linked.filter(p => rcloneProjectStatusByName.has(p.name) && rcloneProjectStatusByName.get(p.name).checkedAt);
                if (checkedRclone.length) {
                    const rcloneWithChanges = [...rcloneProjectStatusByName.values()].filter(s => !s.error && (Number(s.differences) > 0 || Number(s.errors) > 0 || Number(s.missing) > 0)).length;
                    const rcloneWithErrors = [...rcloneProjectStatusByName.values()].filter(s => s.error).length;
                    const rparts = [];
                    if (rcloneWithChanges) rparts.push(`<span style="color:#fbbf24;font-weight:600;">${rcloneWithChanges} project${rcloneWithChanges === 1 ? '' : 's'} with changes</span>`);
                    if (rcloneWithErrors) rparts.push(`<span style="color:#f87171;font-weight:600;">${rcloneWithErrors} error${rcloneWithErrors === 1 ? '' : 's'}</span>`);
                    if (!rparts.length) rparts.push(`<span style="color:#34d399;font-weight:600;">all in sync</span>`);
                    rcloneMessage.style.display = 'block';
                    rcloneMessage.style.color = 'var(--text-secondary)';
                    rcloneMessage.innerHTML = `${checkedRclone.length} of ${linked.length} checked · ${rparts.join(' · ')}`;
                } else if (!rcloneMessage.textContent.trim()) {
                    rcloneMessage.style.display = 'none';
                }
            }
        }
        async function selectRcloneProjectInTerminal(projectName) {
            closeRcloneProjectsModal();
            await selectProject(projectName);
        }
        let rcloneModalSyncRunning = false;
        let rcloneModalSyncQueue = null;
        let rcloneModalSyncCurrentProject = '';
        let rcloneModalSyncCompletedProjects = new Set();
        let rcloneSyncCardRenderPending = false;
        function scheduleRcloneSyncCardRender() {
            if (rcloneSyncCardRenderPending) return;
            rcloneSyncCardRenderPending = true;
            requestAnimationFrame(() => {
                rcloneSyncCardRenderPending = false;
                if (rcloneModalSyncRunning && document.getElementById('rclone-projects-modal')?.classList.contains('show')) renderRcloneProjectsModal();
            });
        }
        async function syncRcloneProjectToDestination(projectName, button, direction = 'src_to_dst') {
            const project = (projects || []).find(item => item.name === projectName && item.pathExists && item.hasRcloneDestination);
            if (!project) return;
            if (direction === 'src_to_dst' && project.runtimePlatform !== 'windows' && project.androidPullOnly) {
                alert('Termux pull-only mode is enabled for this workspace. Use destination → source sync.');
                return;
            }
            if (rcloneModalSyncRunning) {
                if (!rcloneModalSyncQueue || rcloneModalSyncQueue.some(item => item.name === project.name)) return;
                rcloneModalSyncQueue.push(project);
                rcloneModalSyncStatusByName.set(project.name, {state:'queued', fileEvents:[], rawOutput:[]});
                rcloneProjectStatusByName.delete(project.name);
                saveProjectCheckResults('rclone-project-check-results-v1', rcloneProjectStatusByName);
                updateProjectChangeBadges();
                renderRcloneProjectsModal();
                return;
            }
            await syncRcloneProjectsBatch([project], button, direction);
        }
        async function syncAllRcloneProjects(button) {
            const linked = (projects || []).filter(project => project.hasRcloneDestination && project.pathExists);
            if (linked.length) await syncRcloneProjectsBatch(linked, button, 'src_to_dst');
        }
        async function refreshRcloneProjectStatus(name) {
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(name)}/rclone/check`, {method:'POST'});
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Rclone check failed.');
                rcloneProjectStatusByName.set(name, {...data, checkedAt:Date.now()});
            } catch (error) {
                rcloneProjectStatusByName.set(name, {error:error?.message || 'Rclone check failed.', checkedAt:Date.now()});
            }
            saveProjectCheckResults('rclone-project-check-results-v1', rcloneProjectStatusByName);
            updateProjectChangeBadges();
        }
        async function syncRcloneProjectsBatch(syncProjects, button, direction = 'src_to_dst') {
            if (rcloneModalSyncRunning || !syncProjects.length) return;
            if (direction === 'src_to_dst') {
                const blocked = syncProjects.filter(project => project.runtimePlatform !== 'windows' && project.androidPullOnly);
                if (blocked.length) {
                    alert(`Skipped ${blocked.length} Termux workspace${blocked.length === 1 ? '' : 's'} with pull-only mode enabled.`);
                    syncProjects = syncProjects.filter(project => !blocked.includes(project));
                    if (!syncProjects.length) return;
                }
            }
            rcloneModalSyncRunning = true;
            rcloneModalSyncQueue = syncProjects;
            rcloneModalSyncCurrentProject = '';
            rcloneModalSyncCompletedProjects = new Set();
            syncProjects.forEach(project => {
                rcloneModalSyncStatusByName.set(project.name, {state:'queued', fileEvents:[], rawOutput:[]});
                rcloneProjectStatusByName.delete(project.name);
            });
            saveProjectCheckResults('rclone-project-check-results-v1', rcloneProjectStatusByName);
            updateProjectChangeBadges();
            const syncAllButton = document.getElementById('rclone-projects-sync-all');
            const checkAllButton = document.getElementById('rclone-projects-check-all');
            if (syncAllButton) syncAllButton.disabled = true;
            if (checkAllButton) checkAllButton.disabled = true;
            const directionLabel = direction === 'src_to_dst' ? 'SRC → DST' : 'DST → SRC';
            const actionCounts = {copied:0, removed:0, warning:0, errors:0};
            let syncStartedAt = performance.now(), completedBytes = 0, currentProjectBytes = 0, activeProjectName = '', activeProjectIndex = 0;
            let completedProjects = 0, failedProjects = 0, dryRunProjects = 0;
            let currentProjectCounts = {copied:0, removed:0, notices:0};
            const parseBytes = value => {
                const match = String(value).trim().match(/^([\d.]+)\s*(B|KiB|MiB|GiB|TiB|PiB|KB|MB|GB|TB)$/i);
                if (!match) return 0;
                const units = {b:0,kib:1,mib:2,gib:3,tib:4,pib:5,kb:1,mb:2,gb:3,tb:4};
                const base = /iB$/i.test(match[2]) ? 1024 : 1000;
                return Number(match[1]) * Math.pow(base, units[match[2].toLowerCase()]);
            };
            const formatBytes = value => {
                if (!Number.isFinite(value) || value <= 0) return '0 B';
                const units = ['B','KiB','MiB','GiB','TiB','PiB'];
                const unitIndex = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
                return `${(value / Math.pow(1024, unitIndex)).toFixed(unitIndex ? 2 : 0)} ${units[unitIndex]}`;
            };
            const updateTransferTotals = () => {
                const elapsedSeconds = Math.max((performance.now() - syncStartedAt) / 1000, 0.001);
                const transferredBytes = completedBytes + currentProjectBytes;
                return {transferred:formatBytes(transferredBytes), average:formatBytes(transferredBytes / elapsedSeconds)};
            };
            const addProjectFileEvent = (kind, text, color) => {
                const previous = rcloneModalSyncStatusByName.get(activeProjectName) || {};
                const fileEvents = [...(previous.fileEvents || []), {kind, text, color}];
                rcloneModalSyncStatusByName.set(activeProjectName, {
                    ...previous, state:'syncing', bytes:currentProjectBytes,
                    ...currentProjectCounts, fileEvents
                });
                scheduleRcloneSyncCardRender();
            };
            const appendProjectRawOutput = line => {
                const previous = rcloneModalSyncStatusByName.get(activeProjectName) || {};
                const rawOutput = [...(previous.rawOutput || []), line].slice(-500);
                rcloneModalSyncStatusByName.set(activeProjectName, {...previous, rawOutput});
                scheduleRcloneSyncCardRender();
            };
            const consumeRcloneOutput = line => {
                const levelMatch = line.match(/\b(INFO|NOTICE|WARNING|ERROR)\s*:\s*/i);
                const level = levelMatch?.[1]?.toUpperCase() || '';
                const message = levelMatch ? line.slice(levelMatch.index + levelMatch[0].length).trim() : line.trim();
                const previousSyncStatus = rcloneModalSyncStatusByName.get(activeProjectName) || {};
                if (/^There was nothing to transfer\.?$/i.test(message)) {
                    rcloneModalSyncStatusByName.set(activeProjectName, {...previousSyncStatus, nothingToTransfer:true});
                    scheduleRcloneSyncCardRender();
                    return;
                }
                const isRemovalMessage = /\b(?:Removing|Removed|Deleting|Deleted)\b/i.test(message);
                const stat = line.match(/([\d.]+\s*[KMGTPE]?i?B)\s*\/\s*([\d.]+\s*[KMGTPE]?i?B),\s*([\d-]+)%?,\s*([^,]+),\s*ETA\s*([^\s(]+)(?:\s+\(xfr#(\d+)\/(\d+)\))?/i);
                if (stat) {
                    const percent = Number.parseInt(stat[3], 10);
                    currentProjectBytes = parseBytes(stat[1]);
                    const totals = updateTransferTotals();
                    const isScanning = stat[1].trim() === '0 B' && stat[2].trim() === '0 B';
                    const projectProgress = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
                    const overallProgress = ((activeProjectIndex + projectProgress / 100) / syncProjects.length) * 100;
                    const previousSyncStatus = rcloneModalSyncStatusByName.get(activeProjectName) || {};
                    rcloneModalSyncStatusByName.set(activeProjectName, { ...previousSyncStatus, state:'syncing', progress:projectProgress, bytes:currentProjectBytes, totalBytes:parseBytes(stat[2]), speed:stat[4].trim().replace(/\s*\/s$/i, ''), transferCount:Number(stat[7]) || 0, eta:stat[5].trim(), ...currentProjectCounts });
                    renderRcloneProjectsModal();
                    const transferProgress = isScanning ? 'Scanning files…' : stat[7] ? `${stat[6]}/${stat[7]} transfers` : `${stat[1]} of ${stat[2]}`;
                    return;
                }
                // Show notices in recent activity; keep them out of the raw log.
                const isNotice = level === 'WARNING' || level === 'NOTICE';
                if (!isNotice || isRemovalMessage) appendProjectRawOutput(line);
                if (/^Set directory modification time/i.test(message)) return;
                if (/\bCopied\b/i.test(message)) { actionCounts.copied++; currentProjectCounts.copied++; addProjectFileEvent('COPIED', message, '#4ade80'); }
                else if (isRemovalMessage) { actionCounts.removed++; currentProjectCounts.removed++; addProjectFileEvent('REMOVED', message, '#fb923c'); }
                else if (level === 'ERROR') { actionCounts.errors++; addProjectFileEvent('ERROR', message, '#f87171'); }
                else if (isNotice) { actionCounts.warning++; currentProjectCounts.notices++; addProjectFileEvent('NOTICE', message, '#fbbf24'); }
            };
            try {
                for (let projectIndex = 0; projectIndex < syncProjects.length; projectIndex++) {
                    activeProjectIndex = projectIndex;
                    activeProjectName = syncProjects[projectIndex].name;
                    rcloneModalSyncCurrentProject = activeProjectName;
                    currentProjectBytes = 0;
                    currentProjectCounts = {copied:0, removed:0, notices:0};
                    rcloneModalSyncStatusByName.set(activeProjectName, {state:'syncing', progress:0, bytes:0, ...currentProjectCounts, fileEvents:[], rawOutput:[]});
                    rcloneProjectStatusByName.delete(activeProjectName);
                    renderRcloneProjectsModal();
                    try {
                        const response = await fetch(`/api/project/${encodeURIComponent(activeProjectName)}/rclone/sync-stream`, {
                            method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({direction})
                        });
                        if (!response.ok) {
                            const errorData = await response.json().catch(() => ({}));
                            throw new Error(errorData.error || `Sync request failed (${response.status}).`);
                        }
                        if (!response.body) throw new Error('This browser does not support live sync output.');
                        const reader = response.body.getReader();
                        const decoder = new TextDecoder();
                        let pending = '', returnCode = null, dryRun = false;
                        while (true) {
                            const {value, done} = await reader.read();
                            pending += decoder.decode(value || new Uint8Array(), {stream:!done});
                            const lines = pending.split('\n'); pending = lines.pop() || '';
                            for (const raw of lines) {
                                if (!raw.trim()) continue;
                                const event = JSON.parse(raw);
                                if (event.type === 'start') { dryRun = !!event.dryRun; if (dryRun) dryRunProjects++; syncStartedAt = projectIndex === 0 && completedProjects === 0 ? performance.now() : syncStartedAt; }
                                else if (event.type === 'output') consumeRcloneOutput(event.line);
                                else if (event.type === 'done') returnCode = Number(event.returnCode);
                                else if (event.type === 'error') throw new Error(event.error || 'Rclone sync failed.');
                            }
                            if (done) break;
                        }
                        if (pending.trim()) consumeRcloneOutput(pending);
                        if (returnCode !== 0) throw new Error(`Rclone exited with code ${returnCode ?? 'unknown'}.`);
                        completedBytes += currentProjectBytes;
                        const previousSyncStatus = rcloneModalSyncStatusByName.get(activeProjectName) || {};
                        rcloneModalSyncStatusByName.set(activeProjectName, { ...previousSyncStatus, state:'synced', progress:100, bytes:currentProjectBytes, completedAt:Date.now(), ...currentProjectCounts });
                        currentProjectBytes = 0;
                        completedProjects++;
                    } catch (error) {
                        actionCounts.errors++;
                        addProjectFileEvent('ERROR', error?.message || 'Rclone sync failed.', '#f87171');
                        appendProjectRawOutput(`ERROR: ${error?.message || 'Rclone sync failed.'}`);
                        failedProjects++;
                        const previousSyncStatus = rcloneModalSyncStatusByName.get(activeProjectName) || {};
                        rcloneModalSyncStatusByName.set(activeProjectName, { ...previousSyncStatus, state:'failed', error:error?.message || 'Rclone sync failed.', bytes:currentProjectBytes, completedAt:Date.now(), ...currentProjectCounts });
                        completedBytes += currentProjectBytes;
                        currentProjectBytes = 0;
                    }
                    const overallProgress = ((projectIndex + 1) / syncProjects.length) * 100;
                    rcloneModalSyncCompletedProjects.add(activeProjectName);
                    rcloneModalSyncCurrentProject = '';
                    renderRcloneProjectsModal();
                    const totals = updateTransferTotals();
                }
                const totals = updateTransferTotals();
                if (failedProjects) {
                } else {
                }
            } finally {
                rcloneModalSyncRunning = false;
                rcloneModalSyncQueue = null;
                rcloneModalSyncCurrentProject = '';
                rcloneModalSyncCompletedProjects = new Set();
                if (syncAllButton) syncAllButton.disabled = false;
                if (checkAllButton) checkAllButton.disabled = false;
                if (button?.isConnected) button.disabled = false;
                const successfullySynced = syncProjects
                    .filter(project => rcloneModalSyncStatusByName.get(project.name)?.state === 'synced')
                    .map(project => project.name);
                await Promise.all(successfullySynced.map(refreshRcloneProjectStatus));
                renderRcloneProjectsModal();
            }
        }
