        let projects = [];
        let activeProject = null;
        let wsfocusHistory = []; // tracks workspace focus order for fallback on close
        let workspaceBarClick = { projectName: null, clickedAt: 0, timer: null };
        const workspaceSelectionPromises = new Map();
        const PROJECT_FILTERS = ['all', 'github', 'rclone', 'running'];
        let projectFilterMode = localStorage.getItem('project-filter-mode') || 'all';
        if (!PROJECT_FILTERS.includes(projectFilterMode)) projectFilterMode = 'all';

        function projectMatchesFilter(project) {
            if (projectFilterMode === 'github') return /github\.com/i.test(project.gitRemote || '');
            if (projectFilterMode === 'rclone') return !!project.hasRcloneDestination;
            if (projectFilterMode === 'running') return !!project.is_active || project.name === activeProject;
            return true;
        }

        function updateProjectFilterButtons() {
            document.querySelectorAll('.project-filter-option').forEach(btn => {
                btn.setAttribute('aria-pressed', String(btn.dataset.filter === projectFilterMode));
            });
        }

        function setProjectFilter(mode) {
            if (!PROJECT_FILTERS.includes(mode)) return;
            projectFilterMode = mode;
            localStorage.setItem('project-filter-mode', projectFilterMode);
            updateProjectFilterButtons();
            handleSearch();
            const dropdownSearch = document.getElementById('workspace-dropdown-search');
            if (dropdownSearch) updateWorkspaceSelectorDropdown(dropdownSearch.value.toLowerCase().trim());
        }
        let autoScrollEnabled = localStorage.getItem('auto-scroll-enabled') !== 'false'; // default ON
        let allCustomBtns = [];

        async function loadCustomBtnsFromServer() {
            try {
                const res = await fetch('/api/custom_buttons');
                const loaded = await res.json() || [];
                if (!Array.isArray(loaded)) {
                    // Migrate from project-specific object to global array
                    let merged = [];
                    for (const k in loaded) {
                        if (Array.isArray(loaded[k])) {
                            merged.push(...loaded[k]);
                        }
                    }
                    allCustomBtns = merged;
                } else {
                    allCustomBtns = loaded;
                }
            } catch (e) { console.error('Error loading custom btns', e); }
        }

        async function saveCustomBtnsToServer() {
            try {
                await fetch('/api/custom_buttons', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(allCustomBtns)
                });
            } catch (e) { console.error('Error saving custom btns', e); }
        }
        let contextProject = null; // Holds the project currently right-clicked
        let editingBookmarkProj = null;
        let editingBookmarkIndex = null;
        let extensionIconsMap = {};
        let bookmarkSubcmdsMap = {};
        let orphanedBookmarks = [];

        async function loadExtensionIconsMap() {
            try {
                const res = await fetch('/api/extension-icons');
                if (res.ok) {
                    extensionIconsMap = await res.json();
                }
            } catch (err) {
                console.error("Error loading extension icons map:", err);
            }
        }

        async function loadSubcmdsMap() {
            try {
                const res = await fetch('/api/subcommands');
                if (res.ok) {
                    bookmarkSubcmdsMap = await res.json();
                }
            } catch (err) {
                console.error("Error loading subcommands map:", err);
            }
        }

        async function loadOrphanedBookmarks() {
            try {
                const res = await fetch('/api/bookmarks/orphaned');
                if (res.ok) orphanedBookmarks = await res.json();
            } catch (err) {
                console.error('Error loading unassigned bookmarks:', err);
            }
        }

        let term = null;
        let fitAddon = null;
        let socket = null;
        // App-level connection receives project-check tray requests even when
        // no workspace terminal (and therefore no /pty socket) is active.
        const projectCheckOpenSocket = io();
        projectCheckOpenSocket.on('project-check-open', payload => {
            const manager = payload?.manager;
            if (manager !== 'rclone' && manager !== 'github') return;
            if (!document.hasFocus()) return;
            window._handledProjectCheckTrayEvents ||= new Set();
            if (payload.eventId && window._handledProjectCheckTrayEvents.has(payload.eventId)) return;
            if (payload.eventId) window._handledProjectCheckTrayEvents.add(payload.eventId);
            requestAnimationFrame(() => openProjectCheckManager(manager));
        });
        projectCheckOpenSocket.on('todo-updated', payload => {
            if (!payload || !activeProject) return;
            if (String(payload.project || '').toLowerCase() === String(activeProject).toLowerCase()) {
                loadScratchpadNotes();
            }
        });
        const terminalCommandNotificationSocket = io('/pty');
        terminalCommandNotificationSocket.on('terminal-command-complete', payload => {
            if (!payload || !payload.project) return;
            const pane = activeProject === payload.project
                ? terminalPanes.find(item => item.paneId === payload.paneId)
                : null;
            notifyTerminalCommandFinished(pane, payload.durationMs || 0, !!payload.hadOutput, payload.project, payload.paneId);
        });
        let terminalPanes = [];
        let splitPaneCounter = 1;
        let terminalTabRestoreDepth = 0;
        let workspaceRestoreGeneration = 0;
        const terminalTabsStoragePrefix = 'terminal-tabs:';
        const terminalActiveTabStoragePrefix = 'terminal-active-tab:';
        let terminalNotificationAudioContext = null;

        function unlockTerminalNotificationAudio() {
            const AudioContextClass = window.AudioContext || window.webkitAudioContext;
            if (!AudioContextClass) return;
            try {
                if (!terminalNotificationAudioContext) {
                    terminalNotificationAudioContext = new AudioContextClass();
                }
                if (terminalNotificationAudioContext.state === 'suspended') {
                    terminalNotificationAudioContext.resume().catch(() => {});
                }
            } catch (err) {
                // Audio is an optional enhancement; keep terminal behavior unaffected.
            }
        }

        function playTerminalNotificationSound() {
            const audioContext = terminalNotificationAudioContext;
            if (!audioContext || audioContext.state !== 'running') return;
            try {
                const oscillator = audioContext.createOscillator();
                const gain = audioContext.createGain();
                const startAt = audioContext.currentTime;
                oscillator.type = 'sine';
                oscillator.frequency.setValueAtTime(740, startAt);
                oscillator.frequency.setValueAtTime(988, startAt + 0.08);
                gain.gain.setValueAtTime(0.0001, startAt);
                gain.gain.exponentialRampToValueAtTime(0.045, startAt + 0.015);
                gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.22);
                oscillator.connect(gain);
                gain.connect(audioContext.destination);
                oscillator.start(startAt);
                oscillator.stop(startAt + 0.23);
            } catch (err) {
                // Ignore unsupported or unavailable audio devices.
            }
        }

        document.addEventListener('pointerdown', unlockTerminalNotificationAudio, { passive: true });
        document.addEventListener('keydown', unlockTerminalNotificationAudio);

        function getSavedTerminalPaneIds(projectName) {
            const saved = localStorage.getItem(terminalTabsStoragePrefix + projectName);
            const paneIds = saved ? saved.split(',').filter(paneId => paneId === 'main' || /^pane-\d+(?:-\d+)?$/.test(paneId)) : [];
            return paneIds.length ? [...new Set(paneIds)] : ['main'];
        }

        function clearSavedTerminalTabs() {
            const keysToRemove = [];
            for (let index = 0; index < localStorage.length; index++) {
                const key = localStorage.key(index);
                if (key && (key.startsWith(terminalTabsStoragePrefix) || key.startsWith(terminalActiveTabStoragePrefix))) {
                    keysToRemove.push(key);
                }
            }
            keysToRemove.forEach(key => localStorage.removeItem(key));
        }

        // Close context menu on any outside click
        document.addEventListener('click', (e) => {
            const menu = document.getElementById('card-context-menu');
            if (menu) {
                menu.style.display = 'none';
            }
            
            // Close modal overlays when clicking outside modal content backdrop
            if (e.target.classList.contains('modal-overlay')) {
                const id = e.target.id;
                if (id === 'add-modal') closeAddModal();
                else if (id === 'local-dir-picker-modal') closeLocalDirectoryPicker();
                else if (id === 'rclone-dst-picker-modal') closeRcloneDestinationPicker();
                else if (id === 'split-select-modal') closeSplitSelectModal();
                else if (id === 'framework-select-modal') closeFrameworkSelectModal();

                else if (id === 'theme-modal') closeThemeModal();
                else if (id === 'bookmark-modal') closeBookmarkModal();
                else if (id === 'bookmark-parameters-modal') closeBookmarkParametersModal();
                else if (id === 'subcmd-add-modal') closeSubcmdAddModal();
                else if (id === 'ports-modal') closePortsMonitorModal();
                else if (id === 'settings-modal') closeSettingsModal();
                else if (id === 'codex-account-help-modal') closeCodexAccountHelp();
                else if (id === 'kiro-account-help-modal') closeKiroAccountHelp();
                else if (id === 'antigravity-account-help-modal') closeAntigravityAccountHelp();
                else if (id === 'ai-usage-timing-help-modal') closeAIUsageTimingHelp();
                else if (id === 'ai-model-filter-modal') closeAIModelFilterModal();
                else if (id === 'ai-system-prompt-modal') closeAISystemPromptModal();
                else if (id === 'ai-model-tester-modal') closeAIModelTesterModal();
                else if (id === 'manager-modal') closeManagerModal();
                else if (id === 'git-modal') closeGitModal();
                else if (id === 'gitignore-ai-preview-modal') closeGitIgnorePreview();
                else if (id === 'rclone-popover') closeRclonePopover();
                else if (id === 'custom-btn-modal') closeCustomButtonModal();
                else if (id === 'file-viewer-modal') closeFileViewer();
                else if (id === 'git-diff-modal') closeGitDiffModal();
                else if (id === 'commit-browser-modal') closeCommitBrowser();
            }
        });

        // Fetch project workspaces from Flask server
        async function fetchProjects(refresh = false) {
            await loadCustomBtnsFromServer();
            try {
                const url = refresh ? '/api/projects?refresh=true' : '/api/projects';
                const response = await fetch(url);
                const savedProjects = await response.json();
                const quickResponse = await fetch('/api/quick-workspaces');
                const quickProjects = quickResponse.ok ? await quickResponse.json() : [];
                projects = [...savedProjects, ...quickProjects];
                
                // Track original server-side index order
                projects.forEach((proj, index) => {
                    proj.serverIndex = index;
                });
                
                // Sync local storage custom order list with the server order sequence
                localStorage.setItem('workspaces-order', JSON.stringify(projects.map(p => p.name)));
                
                sortProjectsByCustomOrder();
                
                // Keep active project details updated with latest theme
                if (activeProject) {
                    const activeDetails = projects.find(p => p.name === activeProject);
                    if (activeDetails && term) {
                        term.options.theme = activeDetails.theme;
                    }
                }
                
                handleSearch(); // Triggers render with current search filter
                applySidebarWorkspacesVisibility();
            } catch (err) {
                console.error("Error fetching projects:", err);
            }
        }

        // Update empty state placeholder based on active running workspaces
        function updateEmptyStatePlaceholder() {
            const placeholder = document.getElementById('no-workspace-placeholder');
            if (!placeholder) return;
            
            // Only update if there is no active project
            if (activeProject) return;
            
            const activeProjects = projects.filter(p => p.is_active);
            
            if (activeProjects.length > 0) {
                let html = `
                    <div class="placeholder-icon" style="font-size: 3rem; margin-bottom: 16px; color: var(--green-active); filter: drop-shadow(0 0 10px rgba(16,185,129,0.3));">⚡</div>
                    <h3 style="font-size: 1.5rem; font-weight: 600; margin-bottom: 8px; background: linear-gradient(135deg, var(--text-primary), #94a3b8); -webkit-background-clip: text; -webkit-text-fill-color: transparent;">Active Workspaces Running</h3>
                    <p style="color: var(--text-secondary); max-width: 460px; margin: 0 auto 24px auto; font-size: 0.95rem; line-height: 1.5;">The following terminal sessions are currently active in the background. Click one to connect immediately:</p>
                    <div style="display: flex; flex-direction: column; gap: 10px; width: 100%; max-width: 400px; margin: 0 auto 24px auto;">
                `;
                
                activeProjects.forEach(proj => {
                    const escapedName = proj.name.replace(/'/g, "\\'");
                    html += `
                        <div style="display: flex; align-items: center; gap: 6px;">
                            <button type="button" onclick="selectProject('${escapedName}')" style="flex:1; display: flex; align-items: center; justify-content: space-between; padding: 12px 18px; background-color: var(--bg-card); border: 1px solid var(--border-color); border-radius: 8px; color: var(--text-primary); cursor: pointer; transition: all 0.2s ease; font-family: inherit; font-size: 0.95rem; font-weight: 500;" onmouseenter="this.style.backgroundColor='var(--bg-card-hover)'; this.style.borderColor='var(--accent-color)'; this.style.transform='translateY(-1px)'; this.style.boxShadow='0 4px 12px rgba(37,99,235,0.15)'" onmouseleave="this.style.backgroundColor='var(--bg-card)'; this.style.borderColor='var(--border-color)'; this.style.transform='none'; this.style.boxShadow='none'">
                                <div style="display: flex; align-items: center; gap: 10px;">
                                    <span style="display: inline-block; width: 8px; height: 8px; background-color: var(--green-active); border-radius: 50%; box-shadow: 0 0 8px var(--green-active); animation: pulse 2s infinite ease-in-out;"></span>
                                    <span>${proj.name}</span>
                                </div>
                                <span style="font-size: 0.8rem; color: var(--accent-color); font-weight: 600; letter-spacing: 0.5px;">CONNECT →</span>
                            </button>
                            <button type="button" title="Kill session" onclick="stopProjectSession('${escapedName}'); setTimeout(updateEmptyStatePlaceholder, 400);" style="flex-shrink:0; width:38px; height:38px; display:flex; align-items:center; justify-content:center; background:none; border:1px solid var(--border-color); border-radius:8px; color:var(--text-muted); cursor:pointer; transition:all 0.2s;" onmouseenter="this.style.borderColor='#ef4444'; this.style.color='#ef4444'; this.style.backgroundColor='rgba(239,68,68,0.08)'" onmouseleave="this.style.borderColor='var(--border-color)'; this.style.color='var(--text-muted)'; this.style.backgroundColor='transparent'">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                            </button>
                        </div>
                    `;
                });
                
                html += `
                    </div>
                    <div style="font-size: 0.85rem; color: var(--text-muted); border-top: 1px solid var(--border-color); padding-top: 16px; width: 100%; max-width: 400px; margin: 0 auto;">
                        Or click the <b style="color: var(--text-primary); font-weight: 600;">+</b> button on the sidebar to add a new workspace.
                    </div>
                `;
                
                placeholder.innerHTML = html;
            } else {
                // Restore default empty state
                placeholder.innerHTML = `
                    <div class="placeholder-icon">💻</div>
                    <h3>No Workspace Active</h3>
                    <p>Click the <b>+</b> button on the sidebar to add a workspace folder and spawn an interactive PowerShell terminal session.</p>
                `;
            }
        }

        // Search trigger
        function handleSearch() {
            updateProjectFilterButtons();
            const query = document.getElementById('search-input').value.toLowerCase().trim();
            renderSidebar(query);
            updateEmptyStatePlaceholder();
        }

        function createInactiveWorkspacesSeparator(id) {
            const separator = document.createElement('div');
            separator.id = id;
            separator.className = 'workspace-project-group-separator';
            separator.setAttribute('role', 'separator');
            separator.setAttribute('aria-label', 'Inactive workspaces');
            separator.title = 'Projects without a running session';
            const label = document.createElement('span');
            label.className = 'workspace-project-group-separator-label';
            if (id === 'workspace-dropdown-inactive-workspaces-separator' || id === 'workspace-sidebar-inactive-workspaces-separator') {
                label.setAttribute('aria-hidden', 'true');
                label.style.cssText = 'width:22px;height:22px;justify-content:center;padding:0;letter-spacing:0;';
                label.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg>';
                separator.appendChild(label);
                return separator;
            }
            const dot = document.createElement('span');
            dot.id = id + '-dot';
            dot.className = 'workspace-project-group-separator-dot';
            dot.setAttribute('aria-hidden', 'true');
            label.append(dot, document.createTextNode('Not running'));
            separator.appendChild(label);
            return separator;
        }

        // Render sidebar list
        function _hexLuminance(hex) {
            if (!hex || typeof hex !== 'string') return null;
            const clean = hex.trim().replace('#', '');
            const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
            if (full.length !== 6) return null;
            const r = parseInt(full.slice(0, 2), 16);
            const g = parseInt(full.slice(2, 4), 16);
            const b = parseInt(full.slice(4, 6), 16);
            if ([r, g, b].some(Number.isNaN)) return null;
            return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        }

        function applyCompactProjectThemeVars(el, ct) {
            if (!ct) return { tintColor: null, dotColor: null };
            const bgLum = _hexLuminance(ct.bgColor);
            const textLum = _hexLuminance(ct.textColor);
            const defaultBg = (ct.bgColor || '').trim().toLowerCase();
            // Skip tinting for the standard dark slate card color so default rows stay clean
            const isCustomBg = bgLum !== null && defaultBg !== '#161c26' && defaultBg !== '#000610';
            const tintColor = isCustomBg ? ct.bgColor : null;
            if (tintColor) {
                el.classList.add('has-row-tint');
                el.style.setProperty('--row-tint', tintColor);
            }
            // Only apply custom text color if it remains readable on dark rows
            if (ct.textColor && textLum !== null && textLum >= 0.45 && ct.textColor.trim().toLowerCase() !== '#f1f5f9') {
                el.classList.add('has-row-text');
                el.style.setProperty('--row-text', ct.textColor);
            }
            return {
                tintColor,
                dotColor: tintColor || ct.accentColor || null
            };
        }

        let workspaceIconPickerProject = '';
        let workspaceIconPickerFiles = [];

        function workspaceIconUrl(projectName, iconPath) {
            return `/api/project/${encodeURIComponent(projectName)}/icon?path=${encodeURIComponent(iconPath || '')}`;
        }

        function createWorkspaceIconTrigger(project, compactTheme, location = 'sidebar') {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `workspace-icon-trigger workspace-icon-trigger-${location}`;
            button.dataset.projectIconTrigger = project.name;
            button.title = `Choose icon for ${project.name}`;
            button.setAttribute('aria-label', `Choose icon for ${project.name}`);
            button.draggable = false;
            button.style.cssText = 'width:20px;height:20px;flex:0 0 20px;display:inline-flex;align-items:center;justify-content:center;padding:1px;border:0;background:transparent;border-radius:5px;cursor:pointer;';
            button.onclick = event => {
                event.preventDefault();
                event.stopPropagation();
                openWorkspaceIconPicker(project.name);
            };
            const dot = document.createElement('span');
            dot.className = 'workspace-icon-fallback-dot';
            const swatchColor = compactTheme?.dotColor;
            const dotColor = project.is_active ? '#10b981' : (swatchColor || 'rgba(148,163,184,0.38)');
            dot.style.cssText = `width:7px;height:7px;border-radius:50%;background:${dotColor};opacity:${swatchColor && !project.is_active && !compactTheme?.tintColor ? '.55' : '1'};${project.is_active ? 'box-shadow:0 0 5px #10b981;' : ''}`;
            button.appendChild(dot);
            if (project.iconPath) {
                const image = document.createElement('img');
                image.className = 'workspace-icon-image';
                image.dataset.testid = 'workspace-icon-image';
                image.alt = '';
                image.draggable = false;
                image.src = workspaceIconUrl(project.name, project.iconPath);
                image.style.cssText = 'display:block;width:16px;height:16px;object-fit:contain;border-radius:3px;';
                image.onerror = () => { image.remove(); dot.style.display = ''; };
                button.appendChild(image);
                if (project.is_active) {
                    dot.style.cssText = 'position:absolute;width:6px;height:6px;right:0;bottom:0;border:1px solid var(--bg-sidebar);border-radius:50%;background:#10b981;box-shadow:0 0 5px #10b981;';
                    button.style.position = 'relative';
                } else {
                    dot.style.display = 'none';
                }
            }
            return button;
        }

        async function openWorkspaceIconPicker(projectName) {
            workspaceIconPickerProject = projectName;
            workspaceIconPickerFiles = [];
            const modal = document.getElementById('workspace-icon-picker-modal');
            const title = document.getElementById('workspace-icon-picker-title');
            const search = document.getElementById('workspace-icon-picker-search');
            title.textContent = `Choose Icon · ${projectName}`;
            search.value = '';
            document.getElementById('workspace-icon-picker-list').innerHTML = '';
            document.getElementById('workspace-icon-picker-status').textContent = 'Loading project image files…';
            modal.classList.add('show');
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(projectName)}/icon-files`);
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not load project image files.');
                workspaceIconPickerFiles = data.files || [];
                filterWorkspaceIconPicker();
                setTimeout(() => search.focus(), 30);
            } catch (error) {
                document.getElementById('workspace-icon-picker-status').textContent = error.message || 'Could not load project image files.';
            }
        }

        function filterWorkspaceIconPicker() {
            const query = document.getElementById('workspace-icon-picker-search').value.trim().toLowerCase();
            const list = document.getElementById('workspace-icon-picker-list');
            const current = projects.find(project => project.name === workspaceIconPickerProject);
            const filtered = workspaceIconPickerFiles.filter(file => !query || file.path.toLowerCase().includes(query));
            list.innerHTML = '';
            document.getElementById('workspace-icon-picker-status').textContent = workspaceIconPickerFiles.length
                ? `${filtered.length} of ${workspaceIconPickerFiles.length} icon file${workspaceIconPickerFiles.length === 1 ? '' : 's'}`
                : 'No SVG, PNG, or ICO files found in this project.';
            filtered.forEach(file => {
                const option = document.createElement('button');
                option.type = 'button';
                option.className = 'workspace-icon-file-option';
                option.dataset.iconPath = file.path;
                option.setAttribute('role', 'option');
                option.setAttribute('aria-selected', current?.iconPath === file.path ? 'true' : 'false');
                option.title = file.path;
                option.style.cssText = `min-width:0;display:flex;align-items:center;gap:8px;padding:8px;border:1px solid ${current?.iconPath === file.path ? 'var(--accent-color)' : 'var(--border-color)'};border-radius:7px;background:${current?.iconPath === file.path ? 'rgba(59,130,246,.1)' : 'var(--bg-main)'};color:var(--text-primary);text-align:left;cursor:pointer;`;
                const preview = document.createElement('img');
                preview.dataset.testid = 'workspace-icon-file-preview';
                preview.src = workspaceIconUrl(workspaceIconPickerProject, file.path);
                preview.alt = '';
                preview.draggable = false;
                preview.style.cssText = 'width:24px;height:24px;flex:0 0 24px;object-fit:contain;';
                preview.onerror = () => { preview.style.visibility = 'hidden'; };
                const label = document.createElement('span');
                label.textContent = file.path;
                label.style.cssText = 'min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.7rem;';
                option.append(preview, label);
                option.onclick = () => saveWorkspaceIcon(file.path);
                list.appendChild(option);
            });
        }

        async function saveWorkspaceIcon(iconPath) {
            if (!workspaceIconPickerProject) return;
            const projectName = workspaceIconPickerProject;
            const status = document.getElementById('workspace-icon-picker-status');
            status.textContent = iconPath ? 'Saving workspace icon…' : 'Removing workspace icon…';
            try {
                const response = await fetch(`/api/projects/${encodeURIComponent(projectName)}/icon`, {
                    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({path: iconPath})
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not save workspace icon.');
                projects = data;
                renderSidebar(document.getElementById('search-input')?.value.toLowerCase().trim() || '');
                updateWorkspaceSelectorDropdown(document.getElementById('workspace-dropdown-search')?.value.toLowerCase().trim() || '');
                status.textContent = 'Workspace icon saved.';
                if (iconPath) closeWorkspaceIconPicker();
                else filterWorkspaceIconPicker();
            } catch (error) {
                status.textContent = error.message || 'Could not save workspace icon.';
            }
        }

        function closeWorkspaceIconPicker() {
            document.getElementById('workspace-icon-picker-modal').classList.remove('show');
            workspaceIconPickerProject = '';
        }

        function renderSidebar(searchQuery = '') {
            const container = document.getElementById('project-list-container');
            container.innerHTML = '';

            // Bind container drag events once
            if (!container.dataset.dragBound) {
                container.dataset.dragBound = 'true';
                container.ondragover = (e) => {
                    e.preventDefault();
                    const draggingCard = document.querySelector('.dragging');
                    if (!draggingCard) return;
                    
                    const afterElement = getDragAfterElement(container, e.clientY);
                    if (afterElement) container.insertBefore(draggingCard, afterElement);
                    else container.appendChild(draggingCard);
                };
            }

            const filtered = projects.filter(p => projectMatchesFilter(p) && (
                p.name.toLowerCase().includes(searchQuery) || 
                p.path.toLowerCase().includes(searchQuery) ||
                (p.category && p.category.toLowerCase().includes(searchQuery))
            ));

            // Preserve saved manual order; session state and favorite pin never change placement.
            filtered.sort((a, b) => {
                return projects.indexOf(a) - projects.indexOf(b);
            });

            if (filtered.length === 0) {
                container.innerHTML = `
                    <div style="text-align: center; color: var(--text-secondary); padding: 30px 10px; font-size: 0.9rem;">
                        No workspaces found.
                    </div>
                `;
                return;
            }

            filtered.forEach((proj) => {
                const card = document.createElement('div');
                card.className = `project-card ${activeProject === proj.name ? 'active' : ''} ${proj.is_active ? 'running' : ''}`;
                
                // Enable drag and drop reordering
                card.setAttribute('draggable', 'true');
                card.setAttribute('data-name', proj.name);
                card.dataset.pinned = proj.pinned ? 'true' : 'false';
                
                card.ondragstart = (e) => {
                    setTimeout(() => card.classList.add('dragging'), 0);
                    e.dataTransfer.effectAllowed = 'move';
                };
                
                card.ondragend = async () => {
                    card.classList.remove('dragging');
                    await saveProjectsOrder();
                    renderSidebar(document.getElementById('search-input')?.value.toLowerCase().trim() || '');
                };
                
                // Apply subtle flat accent & readable group color tint
                if (proj.cardTheme && proj.cardTheme.accentColor) {
                    card.style.setProperty('--card-accent-color', proj.cardTheme.accentColor);
                }
                const compactTheme = applyCompactProjectThemeVars(card, proj.cardTheme);
                card.style.backgroundColor = '';
                card.style.borderColor = '';
                card.style.boxShadow = '';
                card.onmouseenter = null;
                card.onmouseleave = null;
                
                card.onclick = () => selectProject(proj.name);
                
                card.oncontextmenu = (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    showCardContextMenu(e, proj);
                };

                // Title bar container inside card
                const titleContainer = document.createElement('div');
                titleContainer.className = 'project-title-container';

                const title = document.createElement('span');
                title.className = 'project-title';

                title.appendChild(createWorkspaceIconTrigger(proj, compactTheme, 'manager'));

                const titleTextSpan = document.createElement('span');
                titleTextSpan.className = 'project-title-text';
                titleTextSpan.innerText = proj.name;
                title.appendChild(titleTextSpan);

                if (proj.orderLocked) {
                    const lock = document.createElement('span');
                    lock.className = 'workspace-order-lock-icon';
                    lock.dataset.testid = 'workspace-order-lock-icon';
                    lock.title = 'Position locked';
                    lock.setAttribute('aria-label', 'Position locked');
                    lock.style.cssText = 'display:inline-flex;align-items:center;flex:none;margin-left:1px;color:var(--card-accent-color, var(--accent-color));opacity:.82;';
                    lock.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/></svg>';
                    title.appendChild(lock);
                }

                titleContainer.appendChild(title);

                const showCategoriesSetting = localStorage.getItem('show-workspace-categories') !== 'false';
                if (proj.category && showCategoriesSetting) {
                    const badge = document.createElement('span');
                    badge.className = 'category-badge';
                    badge.innerText = proj.category;
                    titleContainer.appendChild(badge);
                }

                card.appendChild(titleContainer);

                const path = document.createElement('div');
                path.className = 'project-path';
                path.innerText = proj.path;
                path.style.paddingLeft = '13px';
                if (proj.cardTheme?.pathColor) path.style.color = proj.cardTheme.pathColor;
                
                const showPathsSetting = localStorage.getItem('show-workspace-paths') !== 'false';
                if (showPathsSetting) {
                    path.style.display = 'block';
                    card.removeAttribute('title');
                } else {
                    path.style.display = 'none';
                    card.title = proj.path;
                }
                card.appendChild(path);

                // Card actions container (Action Dots Pattern)
                const cardActions = document.createElement('div');
                cardActions.className = 'card-actions';

                // Yellow (pinned) / Grey (unpinned) Action Dot
                const pinDot = document.createElement('button');
                pinDot.className = `action-dot ${proj.pinned ? 'yellow' : 'grey'}`;
                pinDot.title = proj.pinned ? 'Unpin Workspace' : 'Pin Workspace';
                pinDot.onclick = (e) => {
                    e.stopPropagation();
                    togglePinProject(proj);
                };
                cardActions.appendChild(pinDot);

                // Blue (Customize) Action Dot
                const customizeDot = document.createElement('button');
                customizeDot.className = 'action-dot blue';
                customizeDot.title = 'Customize Style & Theme';
                customizeDot.onclick = (e) => {
                    e.stopPropagation();
                    contextProject = proj;
                    openThemeModal();
                };
                cardActions.appendChild(customizeDot);

                // Orange (Stop Session) Action Dot (Only shown if running)
                if (proj.is_active) {
                    const stopDot = document.createElement('button');
                    stopDot.className = 'action-dot orange';
                    stopDot.title = 'Stop/Kill Terminal Session';
                    stopDot.onclick = (e) => {
                        e.stopPropagation();
                        stopProjectSession(proj.name);
                    };
                    cardActions.appendChild(stopDot);
                }

                // Red (Delete) Action Dot
                const deleteDot = document.createElement('button');
                deleteDot.className = 'action-dot red';
                deleteDot.title = 'Remove Workspace';
                deleteDot.onclick = (e) => {
                    e.stopPropagation();
                    deleteProject(proj.name);
                };
                cardActions.appendChild(deleteDot);

                card.appendChild(cardActions);

                container.appendChild(card);
            });

            // Adjust category badge widths dynamically to shrink-wrap wrapped text
            adjustBadgeWidths();
        }

        function adjustBadgeWidths() {
            const badges = document.querySelectorAll('.category-badge');
            badges.forEach(badge => {
                badge.style.width = 'max-content';
            });
            
            requestAnimationFrame(() => {
                badges.forEach(badge => {
                    if (badge.offsetHeight > 18) {
                        const words = badge.innerText.split(/\s+/);
                        const tempSpan = document.createElement('span');
                        tempSpan.style.font = window.getComputedStyle(badge).font;
                        tempSpan.style.fontWeight = window.getComputedStyle(badge).fontWeight;
                        tempSpan.style.fontSize = window.getComputedStyle(badge).fontSize;
                        tempSpan.style.textTransform = 'uppercase';
                        tempSpan.style.visibility = 'hidden';
                        tempSpan.style.position = 'absolute';
                        tempSpan.style.whiteSpace = 'nowrap';
                        
                        let maxWidth = 0;
                        document.body.appendChild(tempSpan);
                        words.forEach(word => {
                            tempSpan.innerText = word;
                            const w = tempSpan.offsetWidth;
                            if (w > maxWidth) {
                                maxWidth = w;
                            }
                        });
                        document.body.removeChild(tempSpan);
                        
                        badge.style.width = (maxWidth + 12) + 'px';
                    }
                });
            });
        }

        window.addEventListener('resize', adjustBadgeWidths);

        const sidebarEl = document.querySelector('.sidebar');
        if (sidebarEl) {
            const sidebarResizeObserver = new ResizeObserver(() => {
                adjustBadgeWidths();
            });
            sidebarResizeObserver.observe(sidebarEl);
        }

        async function togglePinProject(project) {
            try {
                const response = await fetch(`/api/projects/${encodeURIComponent(project.name)}/pin`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ pinned: !project.pinned })
                });

                if (response.ok) {
                    projects = await response.json();
                    handleSearch();
                } else {
                    const error = await response.json().catch(() => ({}));
                    console.error('Error pinning project:', error.error || response.statusText);
                }
            } catch (err) {
                console.error("Error pinning project:", err);
            }
        }

        // Switch workspace project
        async function selectProject(projectName) {
            if (activeProject === projectName) return true;
            const restoreGeneration = ++workspaceRestoreGeneration;
            const terminalWrapper = document.getElementById('terminal-wrapper');
            terminalWrapper?.classList.add('workspace-switching');

            try {
                try {
                    const chk = await fetch(`/api/project/${encodeURIComponent(projectName)}/path-check`);
                    if (chk.ok) {
                        const chkData = await chk.json();
                        if (!chkData.exists) {
                            const result = await showMissingPathDialog(projectName, chkData.path);
                            if (result !== 'recreated' || restoreGeneration !== workspaceRestoreGeneration) return false;
                        }
                    }
                } catch (_) { /* non-fatal — proceed and let the session start fail naturally */ }
                if (restoreGeneration !== workspaceRestoreGeneration) return false;
                try {
                    await restoreTerminalLayout(projectName, restoreGeneration);
                    if (restoreGeneration !== workspaceRestoreGeneration) return false;
                    updateBookmarksDropdown();
                    // Immediately refresh projects to show the green running dot on the card
                    fetchProjects();
                    return true;
                } catch (err) {
                    if (restoreGeneration === workspaceRestoreGeneration) {
                        activeProject = null;
                        stopStatsMonitoring();
                        clearTerminalPanes();
                        document.getElementById('terminal-wrapper').style.display = 'none';
                        document.getElementById('no-workspace-placeholder').style.display = 'flex';
                        handleSearch();
                    }
                    console.error("Error setting up session:", err);
                    alert(err.message || `Could not activate workspace ${projectName}.`);
                    return false;
                }
            } finally {
                if (restoreGeneration === workspaceRestoreGeneration) {
                    terminalWrapper?.classList.remove('workspace-switching');
                }
            }
        }

        function getTerminalTheme(projectTheme = null) {
            const defaultTheme = {
                background: '#000000',
                foreground: '#d1d5db',
                cursor: '#3b82f6',
                black: '#1e293b',
                red: '#ef4444',
                green: '#10b981',
                yellow: '#f59e0b',
                blue: '#3b82f6',
                magenta: '#d946ef',
                cyan: '#06b6d4',
                white: '#f1f5f9',
                brightBlack: '#475569',
                brightRed: '#f87171',
                brightGreen: '#34d399',
                brightYellow: '#fbbf24',
                brightBlue: '#60a5fa',
                brightMagenta: '#f472b6',
                brightCyan: '#22d3ee',
                brightWhite: '#ffffff'
            };
            return projectTheme ? { ...defaultTheme, ...projectTheme } : defaultTheme;
        }

        function clearTerminalPanes() {
            terminalPanes.forEach(pane => {
                try { pane.socket.disconnect(); } catch (e) {}
                try { pane.resizeObserver.disconnect(); } catch (e) {}
                try { pane.term.dispose(); } catch (e) {}
            });
            terminalPanes = [];
            socket = null;
            term = null;
            fitAddon = null;
        }

        function updateTerminalTabs() {
            const parent = document.getElementById('terminal-parent');
            let tabsContainer = parent.querySelector('.terminal-tabs-container');
            
            if (!parent.classList.contains('split-tabs')) {
                if (tabsContainer) {
                    tabsContainer.remove();
                }
                document.querySelectorAll('.terminal-pane').forEach(pane => {
                    pane.style.display = '';
                });
                return;
            }
            
            if (!tabsContainer) {
                tabsContainer = document.createElement('div');
                tabsContainer.className = 'terminal-tabs-container';
                parent.prepend(tabsContainer);
            }
            
            const currentProj = projects.find(p => p.name === activeProject);
            const projectTheme = (currentProj && currentProj.theme) ? currentProj.theme : null;
            const borderCol = (projectTheme && projectTheme.borderColor) ? projectTheme.borderColor : 'var(--border-color)';
            const accentCol = (projectTheme && (projectTheme.cursor || projectTheme.borderColor)) ? (projectTheme.cursor || projectTheme.borderColor) : 'var(--accent-color)';

            const activateTerminalPane = (pane) => {
                term = pane.term;
                fitAddon = pane.fitAddon;
                socket = pane.socket;
                document.querySelectorAll('.terminal-pane').forEach(p => p.classList.remove('active-pane'));
                pane.element.classList.add('active-pane');
                terminalPanes.forEach(item => {
                    item.element.style.display = item === pane ? '' : 'none';
                    const tab = tabsContainer.querySelector(`.terminal-tab[data-pane-id="${item.paneId}"]`);
                    if (!tab) return;
                    const isActive = item === pane;
                    tab.classList.toggle('active', isActive);
                    tab.style.backgroundColor = isActive ? 'var(--bg-main)' : '#121824';
                    tab.style.color = isActive ? accentCol : 'var(--text-secondary)';
                    tab.style.borderLeftColor = isActive ? borderCol : 'var(--border-color)';
                    tab.style.borderRightColor = isActive ? borderCol : 'var(--border-color)';
                    tab.style.borderTopColor = isActive ? borderCol : 'var(--border-color)';
                    tab.style.borderBottomColor = isActive ? 'var(--bg-main)' : borderCol;
                    tab.style.marginBottom = isActive ? '-1px' : '0';
                    tab.style.fontWeight = isActive ? '500' : 'normal';
                    if (isActive) tab.querySelector('.terminal-tab-notification')?.remove();
                });
                pane.needsAttention = false;
                saveTerminalLayoutState();
                setTimeout(() => {
                    try { pane.fitAddon.fit(); } catch (e) {}
                    pane.term.focus();
                }, 50);
            };
            
            tabsContainer.style.borderBottom = `1px solid ${borderCol}`;
            tabsContainer.innerHTML = '';
            
            terminalPanes.forEach((pane, index) => {
                const tab = document.createElement('div');
                const isActive = pane.element.classList.contains('active-pane');
                tab.className = `terminal-tab ${isActive ? 'active' : ''}`;
                tab.dataset.testid = 'terminal-tab';
                tab.dataset.paneId = pane.paneId;
                tab.title = 'Click to activate; double-click or use × to close';
                
                // Base static styles
                tab.style.display = 'flex';
                tab.style.alignItems = 'center';
                tab.style.gap = '8px';
                tab.style.padding = '6px 12px';
                tab.style.fontSize = '0.82rem';
                tab.style.cursor = 'pointer';
                tab.style.transition = 'all 0.2s ease';
                tab.style.userSelect = 'none';
                tab.style.borderStyle = 'solid';
                tab.style.borderWidth = '1px';
                
                if (isActive) {
                    tab.style.backgroundColor = 'var(--bg-main)';
                    tab.style.color = accentCol;
                    tab.style.borderLeftColor = borderCol;
                    tab.style.borderRightColor = borderCol;
                    tab.style.borderTopColor = borderCol;
                    tab.style.borderBottomColor = 'var(--bg-main)';
                    tab.style.marginBottom = '-1px';
                    tab.style.fontWeight = '500';
                } else {
                    tab.style.backgroundColor = '#121824';
                    tab.style.color = 'var(--text-secondary)';
                    tab.style.borderLeftColor = 'var(--border-color)';
                    tab.style.borderRightColor = 'var(--border-color)';
                    tab.style.borderTopColor = 'var(--border-color)';
                    tab.style.borderBottomColor = borderCol;
                    tab.style.marginBottom = '0';
                    tab.style.fontWeight = 'normal';
                }
                
                // hover effect
                tab.onmouseenter = () => {
                    if (!tab.classList.contains('active')) {
                        tab.style.backgroundColor = '#1a2233';
                        tab.style.color = 'var(--text-primary)';
                    }
                };
                tab.onmouseleave = () => {
                    if (!tab.classList.contains('active')) {
                        tab.style.backgroundColor = '#121824';
                        tab.style.color = 'var(--text-secondary)';
                    }
                };
                
                const titleSpan = document.createElement('span');
                titleSpan.className = 'terminal-tab-title';
                titleSpan.innerText = `Terminal ${index + 1}`;
                tab.appendChild(titleSpan);

                if (pane.needsAttention) {
                    const notification = document.createElement('span');
                    notification.className = 'terminal-tab-notification';
                    notification.title = 'A command finished in this tab';
                    notification.setAttribute('aria-label', 'A command finished in this tab');
                    tab.appendChild(notification);
                }
                
                const closeBtn = document.createElement('span');
                closeBtn.className = 'terminal-tab-close';
                closeBtn.innerHTML = '&times;';
                closeBtn.onclick = (e) => {
                    e.stopPropagation();
                    closeTerminalPane(pane.paneId);
                };
                tab.appendChild(closeBtn);
                
                tab.onclick = (e) => {
                    e.stopPropagation();
                    if (e.detail > 1) {
                        closeTerminalPane(pane.paneId);
                        return;
                    }
                    const targetPane = terminalPanes.find(item => item.paneId === pane.paneId);
                    if (targetPane) activateTerminalPane(targetPane);
                };
                
                tabsContainer.appendChild(tab);
                
                if (isActive) {
                    pane.element.style.display = '';
                } else {
                    pane.element.style.display = 'none';
                }
            });

            const addTab = document.createElement('button');
            addTab.type = 'button';
            addTab.className = 'terminal-tab terminal-tab-add';
            addTab.title = 'New terminal tab';
            addTab.innerText = '+';
            addTab.style.borderBottomColor = borderCol;
            addTab.onclick = () => splitTerminal('tabs');
            tabsContainer.appendChild(addTab);
        }

        function closeTerminalPane(paneId) {
            if (terminalPanes.length <= 1) {
                if (activeProject) {
                    stopProjectSession(activeProject, { returnHome: true });
                }
                return;
            }

            const paneIndex = terminalPanes.findIndex(p => p.paneId === paneId);
            if (paneIndex < 0) return;

            const pane = terminalPanes[paneIndex];
            const projectName = activeProject;
            if (projectName) {
                fetch(`/api/session/${encodeURIComponent(projectName)}/pane/${encodeURIComponent(paneId)}`, {
                    method: 'DELETE',
                    keepalive: true
                }).catch(err => console.warn('Could not stop the closed terminal pane:', err));
            }
            try { pane.socket.disconnect(); } catch (e) {}
            try { pane.resizeObserver.disconnect(); } catch (e) {}
            try { pane.term.dispose(); } catch (e) {}
            if (pane.element && pane.element.parentNode) {
                pane.element.parentNode.removeChild(pane.element);
            }

            terminalPanes.splice(paneIndex, 1);

            const parent = document.getElementById('terminal-parent');
            if (terminalPanes.length === 1) {
                parent.className = 'split-tabs';
            }

            if (term === pane.term) {
                const nextPane = terminalPanes[terminalPanes.length - 1];
                term = nextPane.term;
                fitAddon = nextPane.fitAddon;
                socket = nextPane.socket;
                nextPane.needsAttention = false;
                if (nextPane.element) {
                    nextPane.element.classList.add('active-pane');
                }
                try {
                    nextPane.term.focus();
                } catch (e) {}
            }

            updateTerminalTabs();
            saveTerminalLayoutState();

            setTimeout(() => {
                terminalPanes.forEach(p => {
                    try { p.fitAddon.fit(); } catch (e) {}
                });
            }, 100);
        }

        // Initialize xterm.js terminal instance
        function initTerminal(projectName, projectTheme = null) {
            clearTerminalPanes();
            splitPaneCounter = 1;
            const parent = document.getElementById('terminal-parent');
            parent.innerHTML = '';
            parent.className = 'split-tabs';
            createTerminalPane(projectName, 'main', projectTheme);
            updateTerminalTabs();
        }

        function createTerminalPane(projectName, paneId, projectTheme = null, initialCommand = null, codexAccountId = undefined, kiroAccountId = undefined) {
            const paneCodexAccountId = codexAccountId === undefined ? getSelectedCodexUsageAccount() : codexAccountId;
            const paneKiroAccountId = kiroAccountId === undefined ? getSelectedKiroUsageAccount() : kiroAccountId;
            const parent = document.getElementById('terminal-parent');
            const paneDiv = document.createElement('div');
            document.querySelectorAll('.terminal-pane').forEach(p => p.classList.remove('active-pane'));
            paneDiv.className = 'terminal-pane active-pane';
            paneDiv.dataset.paneId = paneId;
            paneDiv.dataset.project = projectName;

            // Capture mousedown to close workspace card context menus immediately when terminal is clicked
            paneDiv.addEventListener('mousedown', () => {
                const menu = document.getElementById('card-context-menu');
                if (menu) {
                    menu.style.display = 'none';
                }
            }, true);

            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'terminal-pane-close';
            closeBtn.id = `terminal-pane-close-${paneId}`;
            closeBtn.dataset.testid = 'terminal-pane-close';
            closeBtn.title = 'Close this terminal pane';
            closeBtn.setAttribute('aria-label', closeBtn.title);
            closeBtn.innerText = '×';
            closeBtn.onclick = (e) => {
                e.stopPropagation();
                closeTerminalPane(paneId);
            };
            paneDiv.appendChild(closeBtn);

            const buttonVisibilityBtn = document.createElement('button');
            buttonVisibilityBtn.type = 'button';
            buttonVisibilityBtn.className = 'terminal-pane-button-visibility';
            buttonVisibilityBtn.dataset.testid = 'terminal-button-visibility';
            buttonVisibilityBtn.title = 'Show or hide terminal shortcut buttons';
            buttonVisibilityBtn.setAttribute('aria-label', buttonVisibilityBtn.title);
            buttonVisibilityBtn.innerText = '☷';
            buttonVisibilityBtn.style.cssText = 'position:absolute;top:6px;right:36px;width:24px;height:24px;display:flex;align-items:center;justify-content:center;padding:0;border:1px solid rgba(255,255,255,.12);border-radius:6px;background:rgba(15,23,42,.9);color:var(--text-secondary);cursor:pointer;z-index:5;font-size:.82rem;line-height:1;';
            buttonVisibilityBtn.onclick = (e) => { e.stopPropagation(); openTerminalButtonVisibilityModal(); };
            paneDiv.appendChild(buttonVisibilityBtn);

            parent.appendChild(paneDiv);



            const savedFont = localStorage.getItem('terminal-font-family') || '"Fira Code", Courier, monospace';
            paneDiv.style.fontFamily = savedFont;
            
            if (projectTheme) {
                if (projectTheme.borderColor) {
                    paneDiv.style.borderColor = projectTheme.borderColor;
                }
                if (projectTheme.scrollbarColor) {
                    paneDiv.style.setProperty('--terminal-scrollbar-color', projectTheme.scrollbarColor);
                    paneDiv.style.setProperty('--terminal-scrollbar-color-hover', projectTheme.scrollbarColor);
                }
                if (projectTheme.scrollbarIdleColor) {
                    paneDiv.style.setProperty('--terminal-scrollbar-idle-color', projectTheme.scrollbarIdleColor);
                }
            }

            const savedFontSize = parseInt(localStorage.getItem('terminal-font-size')) || 14;
            const paneTerm = new Terminal({
                cursorBlink: true,
                cursorStyle: 'bar',
                // Preserve long AI/tool output when the page reconnects to a session.
                scrollback: 20000,
                fontSize: savedFontSize,
                fontFamily: savedFont,
                theme: getTerminalTheme(projectTheme)
            });

            const paneFitAddon = new FitAddon.FitAddon();
            paneTerm.loadAddon(paneFitAddon);
            paneTerm.open(paneDiv);


            // ── Add custom button (+ button for adding custom shortcuts)
            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = 'terminal-pane-add-btn';
            addBtn.title = 'Add custom button';
            addBtn.innerText = '+';
            addBtn.addEventListener('click', (e) => { e.stopPropagation(); openCustomButtonModal(paneId); });
            addBtn.addEventListener('touchend', (e) => { e.preventDefault(); e.stopPropagation(); openCustomButtonModal(paneId); });
            paneDiv.appendChild(addBtn);

            // Set pane ID attribute for custom button targeting
            paneDiv.dataset.paneId = paneId;

            // Restore any saved custom buttons for this project
            setTimeout(() => restoreCustomButtonsForPane(paneId), 200);


            


            // Handle scrollbar idle fade-out after 2 seconds
            const viewport = paneDiv.querySelector('.xterm-viewport');
            if (viewport) {
                let scrollTimeout = null;
                const activateScrollbar = () => {
                    viewport.classList.remove('scrollbar-idle');
                    if (scrollTimeout) clearTimeout(scrollTimeout);
                    scrollTimeout = setTimeout(() => {
                        viewport.classList.add('scrollbar-idle');
                    }, 2000); // 2 seconds idle timeout
                };
                
                // Initialize in idle state
                viewport.classList.add('scrollbar-idle');
                
                // Light up on scrolling or moving mouse over the pane
                viewport.addEventListener('scroll', activateScrollbar);
                // Re-render Bangla row overlays when the user scrolls
                viewport.addEventListener('scroll', () => renderBanglaRows(paneTerm, paneDiv));
                paneDiv.addEventListener('mousemove', activateScrollbar);
            }

            const paneSocket = io('/pty');
            const pane = { paneId, codexAccountId: paneCodexAccountId, kiroAccountId: paneKiroAccountId, term: paneTerm, fitAddon: paneFitAddon, socket: paneSocket, element: paneDiv, resizeObserver: null, promptMarkerCarry: '', needsAttention: false };
            terminalPanes.push(pane);
            term = paneTerm;
            fitAddon = paneFitAddon;
            socket = paneSocket;

            paneDiv.addEventListener('mousedown', () => {
                term = paneTerm;
                fitAddon = paneFitAddon;
                socket = paneSocket;
                if (!paneDiv.classList.contains('active-pane')) {
                    document.querySelectorAll('.terminal-pane').forEach(p => p.classList.remove('active-pane'));
                    paneDiv.classList.add('active-pane');
                    pane.needsAttention = false;
                    updateTerminalTabs();
                    saveTerminalLayoutState();
                    setTimeout(() => {
                        try { paneFitAddon.fit(); } catch (e) {}
                        if (paneSocket && paneSocket.connected) {
                            paneSocket.emit('resize', { project: projectName, paneId, cols: paneTerm.cols, rows: paneTerm.rows });
                        }
                    }, 100);
                }
            });

            let resizeRaf;
            const resizeObserver = new ResizeObserver(() => {
                cancelAnimationFrame(resizeRaf);
                resizeRaf = requestAnimationFrame(() => {
                    try {
                        paneFitAddon.fit();
                    } catch (e) {
                        // Ignore transient layout fits
                    }
                });
            });
            pane.resizeObserver = resizeObserver;
            resizeObserver.observe(paneDiv);

            let ptyResizeTimeout;
            paneTerm.onResize(size => {
                clearTimeout(ptyResizeTimeout);
                ptyResizeTimeout = setTimeout(() => {
                    if (paneSocket && paneSocket.connected) {
                        paneSocket.emit('resize', { project: projectName, paneId, cols: size.cols, rows: size.rows });
                    }
                    renderBanglaRows(paneTerm, paneDiv);
                }, 50);
            });

            paneSocket.on('connect', () => {
                const useRealDir = localStorage.getItem('use-real-dir-prompt') === 'true';
                paneSocket.emit('join-session', { project: projectName, paneId, useRealDirName: useRealDir, codexAccountId: paneCodexAccountId, kiroAccountId: paneKiroAccountId });
                // Instantly fit and synchronize backend PTY size upon successful connection
                setTimeout(() => {
                    try {
                        paneFitAddon.fit();
                        paneSocket.emit('resize', { project: projectName, paneId, cols: paneTerm.cols, rows: paneTerm.rows });
                    } catch (e) {}
                }, 50);

                if (initialCommand) {
                    setTimeout(() => {
                        executeCommandMacro(projectName, paneId, initialCommand, paneSocket);
                    }, 400);
                }
            });

            paneSocket.on('pty-output', (msg) => {
                if (msg.data) {
                    const displayData = stripTerminalPromptMarkers(pane, msg.data);
                    const buffer = paneTerm.buffer.active;
                    const isAtBottom = (buffer.viewportY >= buffer.baseY - 1);
                    if (displayData) {
                        paneTerm.write(displayData, () => {
                            if (isAtBottom || autoScrollEnabled) {
                                paneTerm.scrollToBottom();
                            }
                            // Re-render Bangla inline row overlays after xterm writes
                            renderBanglaRows(paneTerm, paneDiv);
                        });
                    }
                } else if (msg.eof) {
                    paneTerm.write("\r\n\x1b[31m[Shell Session Ended. Refresh or re-select to restart]\x1b[0m\r\n");
                    paneSocket.disconnect();
                }
            });

            paneSocket.on('error', (err) => {
                console.error("WebSocket error:", err);
            });

            let lastTerminalPasteText = '';
            let lastTerminalPasteAt = 0;
            const sendTerminalPasteText = (text) => {
                if (!text) return;
                const now = Date.now();
                if (text === lastTerminalPasteText && now - lastTerminalPasteAt < 250) return;
                lastTerminalPasteText = text;
                lastTerminalPasteAt = now;
                // Let xterm apply paste handling (including bracketed-paste
                // markers when enabled) before its onData handler forwards it.
                paneTerm.paste(text);
            };

            // Handle paste before xterm.js processes the same browser paste event.
            // This keeps Ctrl+V text out of AI CLI image-paste shortcuts, AND ensures
            // image paste works even though xterm.js calls stopPropagation() internally
            // (which would prevent the document-level image-paste handler from firing).
            paneDiv.addEventListener('paste', (e) => {
                const items = e.clipboardData?.items;

                // Check if clipboard contains an image
                if (items) {
                    for (let i = 0; i < items.length; i++) {
                        if (items[i].type.indexOf('image') === 0) {
                            e.preventDefault();
                            e.stopPropagation();
                            if (!activeProject) return;
                            const blob = items[i].getAsFile();
                            if (!blob) return;
                            const formData = new FormData();
                            formData.append('image', blob, 'pasted_image.png');
                            fetch(`/api/session/${activeProject}/paste-image`, {
                                method: 'POST',
                                body: formData
                            }).then(async (response) => {
                                if (response.ok) {
                                    const result = await response.json();
                                    const pathToSend = result.path;
                                    sendTerminalPasteText(pathToSend);
                                } else {
                                    const errData = await response.json();
                                    alert(errData.error || "Failed to upload pasted image");
                                }
                            }).catch(err => console.error("Error pasting image:", err));
                            return;
                        }
                    }
                }

                // Text paste: handle once before xterm.js to avoid duplicate PTY input.
                const text = e.clipboardData?.getData('text/plain');
                if (!text) return;
                e.preventDefault();
                e.stopPropagation();
                sendTerminalPasteText(text);
            }, true);

            setTimeout(() => {
                try {
                    paneFitAddon.fit();
                    if (paneSocket && paneSocket.connected) {
                        paneSocket.emit('resize', { project: projectName, paneId, cols: paneTerm.cols, rows: paneTerm.rows });
                    }
                } catch (e) {
                    console.error("Initial terminal fit error:", e);
                }
            }, 100);

            // Create search overlay UI inside pane
            const paneSearchAddon = new SearchAddon.SearchAddon();
            paneTerm.loadAddon(paneSearchAddon);

            const searchBar = document.createElement('div');
            searchBar.className = 'terminal-search-bar';
            searchBar.style = 'position: absolute; top: 6px; left: 40px; display: none; align-items: center; gap: 6px; padding: 4px 8px; background: rgba(15, 23, 42, 0.95); border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 6px; z-index: 15; box-shadow: 0 4px 12px rgba(0,0,0,0.5);';
            searchBar.innerHTML = `
                <input type="text" class="terminal-search-input" placeholder="Find..." style="background: var(--bg-main); border: 1px solid var(--border-color); border-radius: 4px; color: var(--text-primary); font-size: 0.75rem; padding: 2px 6px; outline: none; width: 110px; font-family: sans-serif;">
                <button type="button" class="search-prev" style="background: none; border: none; color: var(--text-secondary); cursor: pointer; font-size: 0.65rem; padding: 2px;" title="Previous (Shift+Enter)">▲</button>
                <button type="button" class="search-next" style="background: none; border: none; color: var(--text-secondary); cursor: pointer; font-size: 0.65rem; padding: 2px;" title="Next (Enter)">▼</button>
                <button type="button" class="search-close" style="background: none; border: none; color: #f87171; cursor: pointer; font-size: 0.85rem; padding: 2px 4px; line-height: 1;">&times;</button>
            `;
            paneDiv.appendChild(searchBar);

            const searchInput = searchBar.querySelector('.terminal-search-input');
            const doNext = () => {
                const query = searchInput.value;
                if (query) paneSearchAddon.findNext(query);
            };
            const doPrev = () => {
                const query = searchInput.value;
                if (query) paneSearchAddon.findPrevious(query);
            };

            searchInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    if (e.shiftKey) {
                        doPrev();
                    } else {
                        doNext();
                    }
                } else if (e.key === 'Escape') {
                    searchBar.style.display = 'none';
                    paneTerm.focus();
                }
            });

            searchBar.querySelector('.search-next').onclick = doNext;
            searchBar.querySelector('.search-prev').onclick = doPrev;
            searchBar.querySelector('.search-close').onclick = () => {
                searchBar.style.display = 'none';
                paneTerm.focus();
            };

            paneTerm.attachCustomKeyEventHandler(e => {
                if (e.ctrlKey && (e.key === 'f' || e.code === 'KeyF')) {
                    e.preventDefault();
                    if (searchBar.style.display === 'none') {
                        searchBar.style.display = 'flex';
                        searchInput.focus();
                        searchInput.select();
                    } else {
                        searchBar.style.display = 'none';
                        paneTerm.focus();
                    }
                    return false;
                }
                if (e.ctrlKey && (e.key === 'c' || e.code === 'KeyC')) {
                    if (paneTerm.hasSelection()) {
                        const selectedText = paneTerm.getSelection();
                        if (navigator.clipboard && navigator.clipboard.writeText) {
                            navigator.clipboard.writeText(selectedText).catch(err => console.warn('Terminal copy failed:', err));
                        }
                        return false;
                    }
                }
                if (e.ctrlKey && (e.key === 'v' || e.code === 'KeyV')) {
                    // Do not pass Ctrl+V through to the PTY. The browser paste
                    // event above normally sends the clipboard text exactly once.
                    const pasteKeyPressedAt = Date.now();
                    setTimeout(() => {
                        if (lastTerminalPasteAt >= pasteKeyPressedAt) return;
                        if (!navigator.clipboard || !navigator.clipboard.readText) return;
                        navigator.clipboard.readText().then(text => {
                            sendTerminalPasteText(text);
                        }).catch(err => console.warn('Terminal paste fallback failed:', err));
                    }, 75);
                    return false;
                }
                if (e.shiftKey && e.key === 'Insert') {
                    if (navigator.clipboard && navigator.clipboard.readText) {
                        navigator.clipboard.readText().then(text => {
                            sendTerminalPasteText(text);
                        }).catch(err => console.warn('Terminal paste failed:', err));
                    }
                    return false;
                }
                return true;
            });

            // ── Explain selection button ──────────────────────────────────────
            // Show a floating "Explain" button whenever this pane has a selection
            paneTerm.onSelectionChange(() => {
                if (paneTerm.hasSelection()) {
                    const sel = paneTerm.getSelection();
                    if (sel && sel.trim().length > 0) {
                        showExplainButton(paneDiv, sel.trim());
                        return;
                    }
                }
                // No selection — only hide if this pane was the one showing it
                if (_explainBtnTargetPane === paneDiv) {
                    hideExplainButton();
                }
            });

            paneTerm.onData(data => {
                if (data.startsWith('\x1b[?') && data.endsWith('c')) return;
                if (data.startsWith('\x1b]')) return;
                if (paneSocket && paneSocket.connected) {
                    paneSocket.emit('pty-input', { project: projectName, paneId, data: data });
                }
            });

            paneTerm.focus();
            saveTerminalLayoutState();
            return pane;
        }

        // ── Terminal Explain Selection ────────────────────────────────────────
        let _explainBtn = null;
        let _explainBtnTargetPane = null;
        let _explainBtnHideTimeout = null;

        function _ensureExplainBtn() {
            if (_explainBtn) return _explainBtn;
            _explainBtn = document.createElement('button');
            _explainBtn.id = 'terminal-explain-btn';
            _explainBtn.title = 'Explain this with AI Copilot';
            _explainBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg> Explain`;
            Object.assign(_explainBtn.style, {
                position: 'fixed',
                display: 'none',
                zIndex: '9999',
                padding: '4px 10px',
                background: 'rgba(168,85,247,0.18)',
                border: '1px solid rgba(168,85,247,0.5)',
                borderRadius: '6px',
                color: '#c084fc',
                fontSize: '0.73rem',
                fontWeight: '600',
                cursor: 'pointer',
                alignItems: 'center',
                gap: '5px',
                boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
                transition: 'opacity 0.15s',
                fontFamily: 'sans-serif',
                lineHeight: '1',
                userSelect: 'none',
                whiteSpace: 'nowrap',
            });
            _explainBtn.addEventListener('mouseenter', () => {
                _explainBtn.style.background = 'rgba(168,85,247,0.32)';
                _explainBtn.style.borderColor = 'rgba(168,85,247,0.75)';
                if (_explainBtnHideTimeout) { clearTimeout(_explainBtnHideTimeout); _explainBtnHideTimeout = null; }
            });
            _explainBtn.addEventListener('mouseleave', () => {
                _explainBtn.style.background = 'rgba(168,85,247,0.18)';
                _explainBtn.style.borderColor = 'rgba(168,85,247,0.5)';
            });
            document.body.appendChild(_explainBtn);
            return _explainBtn;
        }

        function showExplainButton(paneDiv, selectedText) {
            const btn = _ensureExplainBtn();
            _explainBtnTargetPane = paneDiv;
            if (_explainBtnHideTimeout) { clearTimeout(_explainBtnHideTimeout); _explainBtnHideTimeout = null; }

            // Position: top-right corner of the pane
            const rect = paneDiv.getBoundingClientRect();
            btn.style.top  = (rect.top + 8) + 'px';
            btn.style.right = (window.innerWidth - rect.right + 10) + 'px';
            btn.style.left  = 'auto';
            btn.style.display = 'flex';
            btn.style.opacity = '1';

            // Replace onclick to capture current selection
            btn.onclick = () => explainTerminalSelection(selectedText);
        }

        function hideExplainButton() {
            if (!_explainBtn) return;
            _explainBtn.style.display = 'none';
            _explainBtnTargetPane = null;
        }

        function explainTerminalSelection(text) {
            hideExplainButton();
            // Build prompt
            const prompt = `Explain the following terminal output:\n\n\`\`\`\n${text}\n\`\`\``;
            // Open AI Copilot popover
            const pop = document.getElementById('ai-copilot-popover');
            if (!pop) return;
            if (!pop.classList.contains('show')) {
                closeAllStatusPopovers();
                pop.classList.add('show');
                const aiBtn = document.getElementById('ai-copilot-btn');
                if (aiBtn) aiBtn.classList.add('active');
                const savedProvider = localStorage.getItem('ai-provider') || 'gemini';
                const providerSelect = document.getElementById('ai-provider-select');
                if (providerSelect) providerSelect.value = savedProvider;
                if (typeof handleAIProviderChange === 'function') handleAIProviderChange();
                if (typeof refreshAIProviderLabels === 'function') refreshAIProviderLabels();
                if (typeof renderAIChatHistory === 'function') renderAIChatHistory();
                if (typeof _popoverOutside === 'function') _popoverOutside('ai-copilot-popover', 'ai-copilot-btn', closeAICopilotPopover);
            }
            // Fill prompt and focus
            const promptIn = document.getElementById('ai-prompt-input');
            if (promptIn) {
                promptIn.value = prompt;
                setTimeout(() => {
                    promptIn.focus();
                    promptIn.setSelectionRange(promptIn.value.length, promptIn.value.length);
                }, 120);
            }
        }

        function stripTerminalPromptMarkers(pane, data) {
            const markerPrefix = '\x1b]9;ttui;prompt';
            const input = (pane.promptMarkerCarry || '') + data;
            pane.promptMarkerCarry = '';
            let output = '';
            let offset = 0;

            while (offset < input.length) {
                const markerIndex = input.indexOf(markerPrefix, offset);
                if (markerIndex === -1) {
                    const remaining = input.slice(offset);
                    let carryLength = Math.min(markerPrefix.length - 1, remaining.length);
                    while (carryLength > 0 && !markerPrefix.startsWith(remaining.slice(-carryLength))) {
                        carryLength--;
                    }
                    if (carryLength > 0) {
                        output += remaining.slice(0, -carryLength);
                        pane.promptMarkerCarry = remaining.slice(-carryLength);
                    } else {
                        output += remaining;
                    }
                    break;
                }

                output += input.slice(offset, markerIndex);
                const nextCharIndex = markerIndex + markerPrefix.length;
                if (nextCharIndex >= input.length) {
                    pane.promptMarkerCarry = input.slice(markerIndex);
                    break;
                }

                const nextChar = input[nextCharIndex];
                if (nextChar === '\x07') {
                    offset = nextCharIndex + 1;
                    continue;
                }
                if (nextChar === ';') {
                    const markerEndIndex = input.indexOf('\x07', nextCharIndex + 1);
                    if (markerEndIndex === -1) {
                        pane.promptMarkerCarry = input.slice(markerIndex);
                        break;
                    }
                    offset = markerEndIndex + 1;
                    continue;
                }

                // Not a ttui prompt marker; emit the prefix and keep scanning.
                output += markerPrefix;
                offset = nextCharIndex;
            }
            return output;
        }

        function notifyTerminalCommandFinished(pane, durationMs, hadOutput, projectName = activeProject, paneId = pane?.paneId) {
            if (localStorage.getItem('terminal-command-notifications-enabled') !== 'true') return;
            const notifyInApp = localStorage.getItem('terminal-inapp-notifications') !== 'false';
            const notifyDesktop = localStorage.getItem('terminal-browser-notifications') === 'true';
            if (!notifyInApp && !notifyDesktop) return;
            const notifyOutput = localStorage.getItem('terminal-notify-on-output') !== 'false';
            const notifyDuration = localStorage.getItem('terminal-notify-on-duration') !== 'false';
            const thresholdSeconds = Math.max(1, Number.parseInt(localStorage.getItem('terminal-notify-duration-seconds') || '10', 10) || 10);
            const matched = (notifyOutput && hadOutput) || (notifyDuration && durationMs >= thresholdSeconds * 1000);
            if (!matched) return;

            const isBackground = pane?.element && !pane.element.classList.contains('active-pane');
            if (notifyInApp) {
                if (pane) {
                    pane.needsAttention = !!isBackground;
                    updateTerminalTabs();
                }
                playTerminalNotificationSound();
            }
            const seconds = (durationMs / 1000).toFixed(1);
            const title = projectName || 'Terminal';
            const message = `Took ${seconds}s`;
            const focusCommand = () => focusTerminalCommand(projectName, paneId);
            if (notifyInApp) showTerminalCommandToast(title, message, pane, focusCommand);
            if (notifyDesktop && 'Notification' in window && Notification.permission === 'granted') {
                try {
                    const notification = new Notification(title, {
                        body: message,
                        tag: `terminal-command-${projectName}-${paneId}`,
                        renotify: true
                    });
                    notification.onclick = () => { window.focus(); focusCommand(); notification.close(); };
                } catch (e) {
                    console.warn('Could not show terminal desktop notification:', e);
                }
            }
        }

        function showTerminalCommandToast(title, message, pane, onClick = null) {
            let toast = document.getElementById('terminal-command-toast');
            if (!toast) {
                toast = document.createElement('button');
                toast.id = 'terminal-command-toast';
                toast.type = 'button';
                toast.style.cssText = 'position:fixed;right:18px;bottom:22px;z-index:12000;display:none;max-width:min(360px,calc(100vw - 36px));padding:11px 14px;text-align:left;background:var(--bg-sidebar);border:1px solid var(--accent-color);border-radius:9px;color:var(--text-primary);box-shadow:0 8px 28px rgba(0,0,0,.45);cursor:pointer;';
                document.body.appendChild(toast);
            }
            toast.innerHTML = `<strong style="display:block;font-size:.78rem;margin-bottom:3px"></strong><span style="display:block;white-space:pre-line;overflow-wrap:anywhere;font-size:.72rem;color:var(--text-secondary)"></span>`;
            toast.querySelector('strong').textContent = title;
            toast.querySelector('span').textContent = message;
            toast.title = title;
            toast.onclick = () => {
                if (onClick) onClick();
                else if (pane && !pane.element.classList.contains('active-pane')) pane.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
                toast.style.display = 'none';
            };
            toast.style.display = 'block';
            clearTimeout(window._terminalCommandToastTimer);
            window._terminalCommandToastTimer = setTimeout(() => { toast.style.display = 'none'; }, 6000);
        }

        async function focusTerminalCommand(projectName, paneId) {
            if (!projectName) return;
            window.focus();
            if (activeProject !== projectName) {
                const switched = await selectProject(projectName);
                if (!switched) return;
            }
            const targetPane = terminalPanes.find(item => item.paneId === paneId);
            if (targetPane && !targetPane.element.classList.contains('active-pane')) {
                targetPane.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            }
        }

        function testTerminalCommandNotification() {
            const enabled = document.getElementById('settings-terminal-notifications-enabled').checked;
            if (enabled && document.getElementById('settings-terminal-inapp-notifications').checked) {
                showTerminalCommandToast('Terminal notification test', 'In-app notifications are ready.', terminalPanes.find(p => p.element.classList.contains('active-pane')));
            }
            if (enabled && document.getElementById('settings-terminal-browser-notifications').checked && 'Notification' in window && Notification.permission === 'granted') {
                try { new Notification('Terminal notification test', { body: 'Notifications are ready for this tab.' }); } catch (e) {}
            }
        }

        // ── Bangla inline row overlay ─────────────────────────────────────────
        //
        // xterm.js cell model prevents Bangla from shaping correctly — each char
        // is isolated in its own cell so matras and hasants never combine.
        //
        // This approach reads the xterm buffer for ONLY the currently visible
        // rows, detects which rows contain Bangla (U+0980–U+09FF), and places
        // absolutely-positioned <div> overlays directly over those rows inside
        // the xterm container. The divs use a Bangla-capable font so the browser
        // shapes the text correctly. Non-Bangla rows are left completely alone.
        //
        // The overlays are pointer-events:none so all keyboard input and mouse
        // interaction passes through to xterm normally.

        const BANGLA_RE = /[\u0980-\u09FF]/;

        const BANGLA_ANSI_FG = [
            '#4a4a4a','#f87171','#4ade80','#fbbf24',
            '#60a5fa','#c084fc','#22d3ee','#d1d5db',
            '#6b7280','#fca5a5','#86efac','#fde68a',
            '#93c5fd','#d8b4fe','#67e8f9','#f9fafb'
        ];

        function _banglaRowHtml(term, bufferRow) {
            const buf  = term.buffer.active;
            const line = buf.getLine(bufferRow);
            if (!line) return null;

            // Read all cells, concatenate chars, track style runs
            const cols = term.cols;
            let html = '';
            let curStyle = '';
            let curText  = '';
            let hasBangla = false;

            const flush = () => {
                if (!curText) return;
                const safe = curText
                    .replace(/&/g,'&amp;')
                    .replace(/</g,'&lt;')
                    .replace(/>/g,'&gt;');
                html += curStyle ? `<span style="${curStyle}">${safe}</span>` : safe;
                curText = '';
            };

            for (let c = 0; c < cols; c++) {
                const cell = line.getCell(c);
                if (!cell) continue;
                const ch = cell.getChars() || ' ';
                if (BANGLA_RE.test(ch)) hasBangla = true;

                // Build inline style from cell SGR attributes
                let s = '';
                const fgi = cell.getFgColor();
                const bgi = cell.getBgColor();
                if (cell.isFgRGB()) {
                    s += `color:rgb(${(fgi>>16)&0xff},${(fgi>>8)&0xff},${fgi&0xff});`;
                } else if (cell.isFgPalette() && fgi < 16) {
                    s += `color:${BANGLA_ANSI_FG[fgi]};`;
                }
                if (cell.isBgRGB()) {
                    s += `background:rgb(${(bgi>>16)&0xff},${(bgi>>8)&0xff},${bgi&0xff});`;
                } else if (cell.isBgPalette() && bgi < 16 && bgi !== 0) {
                    s += `background:${BANGLA_ANSI_FG[bgi]};`;
                }
                if (cell.isBold())      s += 'font-weight:700;';
                if (cell.isItalic())    s += 'font-style:italic;';
                if (cell.isUnderline()) s += 'text-decoration:underline;';

                if (s !== curStyle) { flush(); curStyle = s; }
                curText += ch;
            }
            flush();

            if (!hasBangla) return null;   // skip rows with no Bangla
            return html.trimEnd();
        }

