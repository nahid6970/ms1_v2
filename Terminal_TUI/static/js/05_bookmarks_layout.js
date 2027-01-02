        function refreshPage() {
            window.location.reload();
        }

        function closeRestartMenu() {
            const menu = document.getElementById('restart-action-menu');
            const toggle = document.getElementById('restart-action-toggle');
            if (menu) menu.style.display = 'none';
            if (toggle) toggle.setAttribute('aria-expanded', 'false');
        }

        function toggleRestartMenu(event) {
            if (event) event.stopPropagation();
            const menu = document.getElementById('restart-action-menu');
            const toggle = document.getElementById('restart-action-toggle');
            if (!menu) return;
            const willOpen = menu.style.display === 'none' || !menu.style.display;
            menu.style.display = willOpen ? 'block' : 'none';
            if (toggle) toggle.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        }

        document.addEventListener('click', (event) => {
            const wrap = document.getElementById('restart-action-wrap');
            if (wrap && !wrap.contains(event.target)) {
                closeRestartMenu();
            }
        });

        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                closeRestartMenu();
            }
        });

        async function restartLiveBridge() {
            const toggle = document.getElementById('restart-action-toggle');
            const prevTitle = toggle ? toggle.title : '';
            if (toggle) {
                toggle.disabled = true;
                toggle.title = 'Restarting Live bridge…';
            }
            try {
                const response = await fetch('/api/live-bridge/restart', { method: 'POST' });
                const result = await response.json().catch(() => ({}));
                if (!response.ok || !result.ok) {
                    throw new Error(result.error || 'Could not restart Gemini Live bridge.');
                }
                const stopped = Array.isArray(result.stopped_pids) && result.stopped_pids.length
                    ? `Stopped PID ${result.stopped_pids.join(', ')} and started fresh.`
                    : 'Started fresh on port 18766.';
                if (typeof showTerminalCommandToast === 'function') {
                    showTerminalCommandToast('Gemini Live Bridge Restarted', stopped, null, null);
                } else {
                    alert(`Gemini Live bridge restarted. ${stopped}`);
                }
            } catch (err) {
                console.error('Error restarting Live bridge:', err);
                const msg = err?.message || 'Could not restart Gemini Live bridge.';
                if (typeof showTerminalCommandToast === 'function') {
                    showTerminalCommandToast('Live Bridge Restart Failed', msg, null, null);
                } else {
                    alert(msg);
                }
            } finally {
                if (toggle) {
                    toggle.disabled = false;
                    toggle.title = prevTitle || 'Restart options';
                }
            }
        }

        // Reset terminal sessions, then restart the Flask app so backend code changes load.
        async function resetAllSessions() {
            if (appRestartInProgress) return;
            appRestartInProgress = true;
            document.getElementById('restart-progress-error').style.display = 'none';
            document.getElementById('restart-progress-retry').style.display = 'none';
            document.getElementById('restart-progress-dot').style.background = '#60a5fa';
            document.getElementById('restart-progress-fill').style.background = 'linear-gradient(90deg,#2563eb,#38bdf8)';
            const mark = document.getElementById('restart-progress-mark');
            mark.style.color = '#60a5fa';
            mark.style.borderColor = 'rgba(96,165,250,.35)';
            mark.style.background = 'rgba(37,99,235,.11)';
            mark.dataset.locked = '';
            mark.textContent = '8%';
            setRestartProgress(8, 'Restarting Terminal TUI', 'Stopping workspace sessions and restarting the app…', 'Stopping workspace sessions');
            try {
                const response = await fetch('/api/sessions/reset', { method: 'POST' });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error || 'The app did not accept the restart request.');
                projects = result.projects || result;
                clearSavedTerminalTabs();
                activeProject = null;
                clearTerminalPanes();
                saveTerminalLayoutState();
                document.title = 'Workspaces';
                document.getElementById('terminal-wrapper').style.display = 'none';
                document.getElementById('no-workspace-placeholder').style.display = 'flex';
                handleSearch();
                applySidebarWorkspacesVisibility();
                if (!result.restarting) throw new Error('The server did not confirm that it was restarting.');
                setRestartProgress(28, 'Restarting Terminal TUI', 'Workspace sessions are stopped. Restarting the server process…', 'Restart requested');
                await waitForServerAndReload();
            } catch (err) {
                console.error("Error resetting all sessions:", err);
                showRestartFailure(err.message || 'Could not send the restart request.');
            }
        }

        // Listen to global paste event to intercept image paste and upload it to active workspace
        document.addEventListener('paste', async (e) => {
            // Chat owns clipboard file/image pastes inside its panel. Let its
            // composer attach those files instead of forwarding them to the PTY.
            if (e.target?.closest?.('#tui-chat-panel')) return;
            if (!activeProject) return;

            const items = (e.clipboardData || e.originalEvent.clipboardData).items;
            for (let i = 0; i < items.length; i++) {
                if (items[i].type.indexOf('image') === 0) {
                    e.preventDefault();
                    const blob = items[i].getAsFile();
                    
                    const formData = new FormData();
                    formData.append('image', blob, 'pasted_image.png');

                    try {
                        const response = await fetch(`/api/session/${activeProject}/paste-image`, {
                            method: 'POST',
                            body: formData
                        });
                        
                        if (response.ok) {
                            const result = await response.json();
                            const pathToSend = result.path;
                            fetch(`/input/${activeProject}`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ data: pathToSend })
                            });
                        } else {
                            const errData = await response.json();
                            alert(errData.error || "Failed to upload image");
                        }
                    } catch (err) {
                        console.error("Error pasting image:", err);
                    }
                    break;
                }
            }
        });

        function dataTransferHasType(dataTransfer, type) {
            if (!dataTransfer || !dataTransfer.types) return false;
            return Array.from(dataTransfer.types).includes(type);
        }

        async function uploadDroppedImage(file) {
            if (!activeProject) {
                alert("Select a workspace before dropping an image.");
                return;
            }

            const formData = new FormData();
            formData.append('image', file, file.name || 'dropped_image.png');

            try {
                const response = await fetch('/api/images/temp', {
                    method: 'POST',
                    body: formData
                });

                if (response.ok) {
                    const result = await response.json();
                    const pathToSend = result.path;

                    fetch(`/input/${activeProject}`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ data: pathToSend })
                    });
                } else {
                    const errData = await response.json();
                    alert(errData.error || "Failed to upload dropped image");
                }
            } catch (err) {
                console.error("Error uploading dropped image:", err);
                alert("Failed to upload dropped image. Check the browser console for details.");
            }
        }

        async function handleScreenshotFileSelect(event) {
            const files = event.target.files;
            if (!files || files.length === 0) return;
            
            if (!activeProject) {
                alert("Please select a workspace project first.");
                return;
            }

            const uploadPromises = Array.from(files).map(async (file) => {
                const formData = new FormData();
                formData.append('image', file, file.name || 'mobile_screenshot.png');
                
                const response = await fetch(`/api/session/${activeProject}/paste-image`, {
                    method: 'POST',
                    body: formData
                });
                
                if (!response.ok) {
                    const errData = await response.json();
                    throw new Error(errData.error || `Failed to upload ${file.name}`);
                }
                
                const result = await response.json();
                return result.path;
            });

            try {
                const paths = await Promise.all(uploadPromises);
                const pathToSend = paths.join(' ');

                fetch(`/input/${activeProject}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ data: pathToSend })
                });
            } catch (err) {
                console.error("Error uploading screenshot:", err);
                alert(err.message || "Failed to upload screenshot image.");
            } finally {
                // Clear the input so selecting the same file again triggers onchange
                event.target.value = '';
            }
        }

        function isImageFile(file) {
            if (!file) return false;
            if (file.type && file.type.startsWith('image/')) return true;
            return /\.(png|jpe?g|gif|bmp|webp|tiff?)$/i.test(file.name || '');
        }

        // Intercept file drag and drop before xterm or the browser opens the file.
        window.addEventListener('dragover', (e) => {
            if (dataTransferHasType(e.dataTransfer, 'Files')) {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'copy';
            }
        }, true);

        window.addEventListener('drop', async (e) => {
            if (!dataTransferHasType(e.dataTransfer, 'Files')) return;

            e.preventDefault();
            e.stopPropagation();

            const files = Array.from(e.dataTransfer.files || []);
            const imageFile = files.find(isImageFile);
            if (!imageFile) {
                console.warn("Dropped files did not include an image.");
                return;
            }

            await uploadDroppedImage(imageFile);
        }, true);

        // Bookmarks Custom Dropdown Functions
        function toggleBookmarkDropdown(event) {
            event.stopPropagation();
            const content = document.getElementById('bookmark-dropdown-content');
            const isOpening = (content.style.display === 'none' || !content.style.display);
            if (isOpening) {
                content.style.display = 'flex';
                // Prefill add bookmark input with current command
                const inputEl = document.getElementById('bookmark-add-input');
                if (inputEl) {
                    let detected = "";
                    if (term) {
                        const buffer = term.buffer.active;
                        const lineIndex = buffer.viewportY + buffer.cursorY;
                        const line = buffer.getLine(lineIndex);
                        if (line) {
                            detected = line.translateToString(true).trim();
                            if (detected.endsWith('>')) {
                                detected = "";
                            } else {
                                detected = detected.replace(/^[^>]*>\s*/, "");
                            }
                        }
                    }
                    inputEl.value = detected;
                }
            } else {
                content.style.display = 'none';
            }
        }

        // Close dropdown when clicking outside
        let activeCustomHeaderName = 'Default';

        function getCustomTitlesRegistry() {
            let registry = [];
            try {
                registry = JSON.parse(localStorage.getItem('workspace-custom-titles')) || [];
            } catch (e) {
                registry = [];
            }
            const migratedKey = 'workspace-custom-titles-migrated';
            if (!localStorage.getItem(migratedKey)) {
                projects.forEach(p => {
                    const oldKey = `custom-names-${p.name}`;
                    const oldList = JSON.parse(localStorage.getItem(oldKey));
                    if (Array.isArray(oldList)) {
                        oldList.forEach(name => {
                            if (typeof name === 'string') {
                                registry.push({ project: p.name, name: name, global: false });
                            }
                        });
                        localStorage.removeItem(oldKey);
                    }
                });
                localStorage.setItem(migratedKey, 'true');
                localStorage.setItem('workspace-custom-titles', JSON.stringify(registry));
            }
            return registry;
        }

        function saveCustomTitlesRegistry(registry) {
            localStorage.setItem('workspace-custom-titles', JSON.stringify(registry));
        }

        function toggleProjectNameDropdown(event) {
            if (event) event.stopPropagation();
            const content = document.getElementById('project-name-dropdown-content');
            if (!content) return;
            const isShown = content.style.display === 'block';
            
            // Hide other dropdowns
            const bookmarkContent = document.getElementById('bookmark-dropdown-content');
            if (bookmarkContent) bookmarkContent.style.display = 'none';
            
            if (isShown) {
                content.style.display = 'none';
            } else {
                updateProjectNameDropdown();
                content.style.display = 'block';
            }
        }

        function updateProjectNameDropdown() {
            const content = document.getElementById('project-name-dropdown-content');
            if (!content || !activeProject) return;
            content.innerHTML = '';
            
            const currentProjDetails = projects.find(p => p.name === activeProject) || {};
            const projNameDefault = currentProjDetails.name || activeProject;
            
            const registry = getCustomTitlesRegistry();
            const visibleTitles = registry.filter(item => 
                item.project === activeProject || item.global === true
            );
            
            // Add "Default" option
            const defaultOption = document.createElement('div');
            defaultOption.style = 'padding: 8px 14px; font-size: 0.85rem; color: var(--text-primary); cursor: pointer; transition: background-color 0.15s; display: flex; align-items: center; justify-content: space-between;';
            defaultOption.onmouseenter = () => defaultOption.style.backgroundColor = 'var(--bg-card-hover)';
            defaultOption.onmouseleave = () => defaultOption.style.backgroundColor = 'transparent';
            defaultOption.onclick = () => selectCustomHeaderName('Default');
            defaultOption.innerHTML = `
                <span style="font-weight: 500;">Default</span>
                <span style="font-size: 0.72rem; color: var(--text-secondary); max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">(${projNameDefault})</span>
            `;
            content.appendChild(defaultOption);
            
            // Add Custom Name options
            visibleTitles.forEach((item) => {
                const opt = document.createElement('div');
                opt.style = 'padding: 8px 14px; font-size: 0.85rem; color: var(--text-primary); cursor: pointer; transition: background-color 0.15s; display: flex; align-items: center; justify-content: space-between; gap: 8px;';
                opt.onmouseenter = () => opt.style.backgroundColor = 'var(--bg-card-hover)';
                opt.onmouseleave = () => opt.style.backgroundColor = 'transparent';
                opt.onclick = () => selectCustomHeaderName(item.name);
                
                opt.innerHTML = `
                    <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1;" title="${item.name}">${item.name}</span>
                    <div style="display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
                        <label class="switch-toggle" onclick="event.stopPropagation();" style="position: relative; display: inline-block; width: 28px; height: 16px; margin: 0; cursor: pointer; flex-shrink: 0;" title="${item.global ? 'Make local (visible only in this workspace)' : 'Make global (visible in all workspaces)'}">
                            <input type="checkbox" ${item.global ? 'checked' : ''} onchange="toggleCustomHeaderNameGlobal('${item.project}', '${item.name.replace(/'/g, "\\'")}', this.checked)" style="opacity: 0; width: 0; height: 0; position: absolute;">
                            <span class="slider-round" style="position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: ${item.global ? 'var(--accent-color)' : '#475569'}; transition: 0.2s; border-radius: 16px;">
                                <span style="position: absolute; content: ''; height: 12px; width: 12px; left: ${item.global ? '14px' : '2px'}; bottom: 2px; background-color: white; transition: 0.2s; border-radius: 50%;"></span>
                            </span>
                        </label>
                        <button type="button" style="background: none; border: none; color: #f87171; cursor: pointer; padding: 2px 6px; font-size: 0.75rem; border-radius: 4px; transition: background-color 0.2s;" onmouseenter="this.style.backgroundColor='rgba(255,255,255,0.08)'" onmouseleave="this.style.backgroundColor='transparent'" onclick="event.stopPropagation(); deleteCustomHeaderName('${item.project}', '${item.name.replace(/'/g, "\\'")}')">✕</button>
                    </div>
                `;
                content.appendChild(opt);
            });
            
            // Add separator line
            const hr = document.createElement('div');
            hr.style = 'height: 1px; background-color: var(--border-color); margin: 4px 0;';
            content.appendChild(hr);
            
            // Add "+ Add Title" option
            const addOption = document.createElement('div');
            addOption.style = 'padding: 8px 14px; font-size: 0.85rem; color: var(--accent-color); cursor: pointer; transition: background-color 0.15s; display: flex; align-items: center; gap: 6px; font-weight: 500;';
            addOption.onmouseenter = () => addOption.style.backgroundColor = 'var(--bg-card-hover)';
            addOption.onmouseleave = () => addOption.style.backgroundColor = 'transparent';
            addOption.onclick = () => addNewCustomHeaderName();
            addOption.innerHTML = `
                <span>➕</span>
                <span>Add Custom Title...</span>
            `;
            content.appendChild(addOption);
        }

        function selectCustomHeaderName(name) {
            activeCustomHeaderName = name;
            
            const headerNameEl = document.getElementById('active-project-name-text');
            if (headerNameEl) {
                if (name === 'Default') {
                    const currentProjDetails = projects.find(p => p.name === activeProject) || {};
                    headerNameEl.innerText = currentProjDetails.name || activeProject;
                    document.title = "Workspaces";
                } else {
                    headerNameEl.innerText = name;
                    document.title = "Workspaces";
                }
            }
            
            const content = document.getElementById('project-name-dropdown-content');
            if (content) content.style.display = 'none';
        }

        function addNewCustomHeaderName() {
            const newName = prompt("Enter custom title for this session window:");
            if (!newName || !newName.trim()) return;
            
            const trimmed = newName.trim();
            if (trimmed === 'Default') {
                alert("Name 'Default' is reserved.");
                return;
            }
            
            const registry = getCustomTitlesRegistry();
            const exists = registry.some(item => 
                item.name.toLowerCase() === trimmed.toLowerCase() &&
                (item.project === activeProject || item.global)
            );
            
            if (exists) {
                alert("This title already exists as a local or global title.");
                return;
            }
            
            registry.push({ project: activeProject, name: trimmed, global: false });
            saveCustomTitlesRegistry(registry);
            
            selectCustomHeaderName(trimmed);
            updateProjectNameDropdown();
        }

        function deleteCustomHeaderName(project, name) {
            const registry = getCustomTitlesRegistry();
            const idx = registry.findIndex(item => 
                item.project === project && item.name === name
            );
            
            if (idx >= 0) {
                registry.splice(idx, 1);
                saveCustomTitlesRegistry(registry);
                
                if (activeCustomHeaderName === name) {
                    selectCustomHeaderName('Default');
                }
                
                updateProjectNameDropdown();
            }
        }

        function toggleCustomHeaderNameGlobal(project, name, isGlobal) {
            const registry = getCustomTitlesRegistry();
            const item = registry.find(item => 
                item.project === project && item.name === name
            );
            
            if (item) {
                item.global = isGlobal;
                saveCustomTitlesRegistry(registry);
                updateProjectNameDropdown();
            }
        }

        function openActiveProjectTheme(event) {
            if (event) event.stopPropagation();
            if (!activeProject) return;
            
            const currentProj = projects.find(p => p.name === activeProject);
            if (currentProj) {
                contextProject = currentProj;
                openThemeModal();
            }
        }

        function updateWorkspaceSelectorBtn(proj) {
            const btn = document.getElementById('workspace-selector-btn');
            const label = document.getElementById('workspace-selector-label');
            if (!btn || !label) return;
            label.innerText = proj.name || '';
            const useTheme = localStorage.getItem('selector-btn-theme') !== 'false';
            const ct = proj.cardTheme;
            if (useTheme && ct) {
                btn.style.backgroundColor = ct.bgColor;
                btn.style.color = ct.textColor;
                btn.style.borderColor = ct.accentColor;
            } else {
                btn.style.backgroundColor = '';
                btn.style.color = '';
                btn.style.borderColor = '';
            }
        }

        function toggleWorkspaceSelectorDropdown(event) {
            if (event) event.stopPropagation();
            const content = document.getElementById('workspace-selector-dropdown-content');
            if (!content) return;
            const isShown = content.style.display === 'flex';
            
            // Hide other dropdowns
            const bookmarkContent = document.getElementById('bookmark-dropdown-content');
            if (bookmarkContent) bookmarkContent.style.display = 'none';
            const nameContent = document.getElementById('project-name-dropdown-content');
            if (nameContent) nameContent.style.display = 'none';
            
            if (isShown) {
                content.style.display = 'none';
            } else {
                const searchInput = document.getElementById('workspace-dropdown-search');
                if (searchInput) {
                    searchInput.value = '';
                }
                updateWorkspaceSelectorDropdown("");
                content.style.display = 'flex';
                if (searchInput) {
                    setTimeout(() => searchInput.focus(), 50);
                }
            }
        }

        function filterWorkspaceDropdownOptions(event) {
            const query = event.target.value.toLowerCase();
            updateWorkspaceSelectorDropdown(query);
        }

        let workspaceSelectorReorderSuppressClickUntil = 0;

        function updateWorkspaceSelectorDropdown(filterText = "") {
            const listEl = document.getElementById('workspace-selector-options-list');
            if (!listEl) return;
            listEl.innerHTML = '';

            if (!listEl.dataset.dragBound) {
                listEl.dataset.dragBound = 'true';
                listEl.addEventListener('dragover', event => {
                    const draggingRow = listEl.querySelector('.workspace-selector-project-option.dragging');
                    if (!draggingRow) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    const afterElement = getDragAfterElement(listEl, event.clientY);
                    if (afterElement) listEl.insertBefore(draggingRow, afterElement);
                    else listEl.appendChild(draggingRow);
                });
                listEl.addEventListener('drop', event => {
                    if (listEl.querySelector('.workspace-selector-project-option.dragging')) event.preventDefault();
                });
            }
            
            const savedDropdownHeight = parseInt(localStorage.getItem('workspace-dropdown-height')) || 320;
            listEl.style.maxHeight = `${savedDropdownHeight}px`;
            
            const dropdownContent = document.getElementById('workspace-selector-dropdown-content');
            const showCategories = localStorage.getItem('show-workspace-categories') !== 'false';
            
            const filtered = projects.filter(proj => projectMatchesFilter(proj) && (
                proj.name.toLowerCase().includes(filterText) ||
                (proj.category && proj.category.toLowerCase().includes(filterText))
            ));

            filtered.sort((a, b) => projects.indexOf(a) - projects.indexOf(b));
            
            if (filtered.length === 0) {
                const emptyMsg = document.createElement('div');
                emptyMsg.style = 'padding: 12px 14px; font-size: 0.8rem; color: var(--text-secondary); font-style: italic; text-align: center;';
                emptyMsg.innerText = projects.length === 0 ? 'No workspaces added' : 'No matches found';
                listEl.appendChild(emptyMsg);
                return;
            }
            
            filtered.forEach((proj) => {
                const isCurrent = proj.name === activeProject;
                const ct = proj.cardTheme;
                const accent = ct && ct.accentColor ? ct.accentColor : null;

                const opt = document.createElement('div');
                opt.className = 'workspace-selector-project-option' + (isCurrent ? ' is-current' : '');
                if (accent) opt.style.setProperty('--ws-accent', accent);
                const compactTheme = applyCompactProjectThemeVars(opt, ct);
                opt.dataset.testid = 'workspace-selector-project';
                opt.dataset.projectName = proj.name;
                opt.dataset.name = proj.name;
                opt.dataset.pinned = proj.pinned ? 'true' : 'false';
                opt.dataset.projectDragRow = 'true';
                opt.draggable = true;
                opt.title = 'Drag to reorder · click to switch workspace';
                opt.ondragstart = event => {
                    event.stopPropagation();
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', proj.name);
                    setTimeout(() => opt.classList.add('dragging'), 0);
                };
                opt.ondragend = async () => {
                    opt.classList.remove('dragging');
                    workspaceSelectorReorderSuppressClickUntil = Date.now() + 500;
                    await saveProjectsOrder('workspace-selector-options-list');
                    const sidebarSearch = document.getElementById('search-input')?.value.toLowerCase().trim() || '';
                    renderSidebar(sidebarSearch);
                    updateWorkspaceSelectorDropdown(document.getElementById('workspace-dropdown-search')?.value.toLowerCase().trim() || '');
                };

                opt.onclick = event => {
                    if (Date.now() < workspaceSelectorReorderSuppressClickUntil) {
                        event.preventDefault();
                        return;
                    }
                    selectProject(proj.name);
                    if (dropdownContent) dropdownContent.style.display = 'none';
                };
                opt.oncontextmenu = (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    contextProject = proj;
                    showCardContextMenu(e, proj);
                };

                opt.appendChild(createWorkspaceIconTrigger(proj, compactTheme, 'dropdown'));

                // Name
                const nameSpan = document.createElement('span');
                nameSpan.className = 'ws-opt-name';
                nameSpan.innerText = proj.name;
                opt.appendChild(nameSpan);

                // Category label — respects show-workspace-categories setting
                if (showCategories && proj.category) {
                    const badge = document.createElement('span');
                    badge.className = 'ws-opt-category';
                    badge.innerText = proj.category;
                    opt.appendChild(badge);
                }

                // Current workspace check icon
                if (isCurrent) {
                    const check = document.createElement('span');
                    check.className = 'ws-opt-check';
                    check.title = 'Current workspace';
                    check.setAttribute('aria-label', 'Current workspace');
                    check.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';
                    opt.appendChild(check);
                }

                if (proj.orderLocked) {
                    const lock = document.createElement('span');
                    lock.className = 'workspace-order-lock-icon';
                    lock.dataset.testid = 'workspace-order-lock-icon';
                    lock.title = 'Position locked';
                    lock.setAttribute('aria-label', 'Position locked');
                    lock.style.cssText = 'display:inline-flex;align-items:center;flex:none;margin-left:auto;color:var(--ws-accent, var(--accent-color));opacity:.82;';
                    lock.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/></svg>';
                    opt.appendChild(lock);
                }

                listEl.appendChild(opt);
            });
        }

        function sortProjectsByCustomOrder() {
            const orderStr = localStorage.getItem('workspaces-order');
            let order = [];
            if (orderStr) {
                try {
                    order = JSON.parse(orderStr);
                } catch (e) {
                    console.error("Error parsing custom workspaces order:", e);
                }
            }
            
            projects.sort((a, b) => {
                if (Array.isArray(order) && order.length > 0) {
                    const idxA = order.indexOf(a.name);
                    const idxB = order.indexOf(b.name);
                    if (idxA !== -1 && idxB !== -1) {
                        return idxA - idxB;
                    }
                    if (idxA !== -1) return -1;
                    if (idxB !== -1) return 1;
                }
                return a.name.localeCompare(b.name);
            });
        }

        function applySidebarWorkspacesVisibility() {
            const showSidebarList = localStorage.getItem('show-sidebar-workspaces') !== 'false';
            
            // 1. Update sidebar visibility
            const sidebar = document.querySelector('.sidebar');
            const toggleBtn = document.getElementById('sidebar-toggle-btn');
            
            if (showSidebarList) {
                if (sidebar) {
                    sidebar.style.display = 'flex';
                }
                if (toggleBtn) {
                    toggleBtn.style.display = 'flex';
                }
                const savedSidebarWidth = parseInt(localStorage.getItem('sidebar-width')) || 250;
                document.documentElement.style.setProperty('--sidebar-width', `${savedSidebarWidth}px`);
                
                const projList = document.getElementById('project-list-container');
                const searchInput = document.getElementById('search-input');
                if (projList) {
                    projList.style.display = 'block';
                }
                if (searchInput) {
                    searchInput.style.display = 'block';
                }
            } else {
                if (sidebar) {
                    sidebar.style.display = 'none';
                }
                if (toggleBtn) {
                    toggleBtn.style.display = 'none';
                }
                document.documentElement.style.setProperty('--sidebar-width', '0px');
            }
            
            // 2. Update header dropdown visibility
            const headerDropdown = document.getElementById('workspace-selector-dropdown-container');
            if (headerDropdown) {
                const isSidebarCollapsed = localStorage.getItem('sidebar-collapsed') === 'true';
                headerDropdown.style.display = (!showSidebarList || isSidebarCollapsed) ? 'inline-block' : 'none';
            }
            const addProjectBtn = document.getElementById('workspace-add-btn');
            if (addProjectBtn) {
                addProjectBtn.style.display = 'flex';
            }
            const duplicateProjectBtn = document.getElementById('workspace-duplicate-btn');
            if (duplicateProjectBtn) {
                duplicateProjectBtn.style.display = activeProject ? 'flex' : 'none';
            }
            
            // 3. The workspace-header is ALWAYS visible now since it has global buttons
            const header = document.getElementById('workspace-header');
            if (header) {
                header.style.display = 'flex';
            }
            
            // 4. Update visibility of project-specific widgets based on activeProject
            const nameContainer = document.getElementById('project-name-dropdown-container');
            const branch = document.getElementById('active-project-branch');
            const projActions = document.getElementById('project-specific-actions');
            const divider = document.getElementById('header-toolbar-divider');
            const quickThemeBtn = document.getElementById('workspace-quick-theme-btn');
            const deleteWorkspaceBtn = document.getElementById('workspace-delete-btn');
            
            if (!activeProject) {
                if (nameContainer) nameContainer.style.display = 'none';
                if (branch) branch.style.display = 'none';
                if (projActions) projActions.style.display = 'none';
                if (divider) divider.style.display = 'none';
                if (quickThemeBtn) quickThemeBtn.style.display = 'none';
                if (deleteWorkspaceBtn) deleteWorkspaceBtn.style.display = 'none';
                
                const label = document.getElementById('selected-workspace-selector-label');
                if (label) label.innerText = 'Select Workspace...';
            } else {
                if (nameContainer) nameContainer.style.display = 'inline-block';
                // Branch badge visibility is controlled by updateStatsMonitor (git polling)
                if (projActions) projActions.style.display = 'flex';
                if (divider) divider.style.display = 'block';
                if (quickThemeBtn) quickThemeBtn.style.display = 'flex';
                if (deleteWorkspaceBtn) deleteWorkspaceBtn.style.display = 'flex';
                
                const label = document.getElementById('selected-workspace-selector-label');
                if (label) label.innerText = activeProject;
            }
            loadScratchpadNotes();
        }

        function updateWorkspaceBar() {
            const bar = document.getElementById('workspace-bar');
            if (!bar) return;
            const show = localStorage.getItem('show-workspace-bar') !== 'false';
            if (!show) { bar.classList.add('hidden'); return; }

            // Show only running projects as chips, active one highlighted
            const runningProjects = projects.filter(p => p.is_active || p.name === activeProject);

            // No point showing the bar for a single workspace — hide it
            if (runningProjects.length <= 1) { bar.classList.add('hidden'); bar.innerHTML = ''; return; }

            bar.classList.remove('hidden');
            bar.innerHTML = '';
            runningProjects.forEach(proj => {
                const isActive = proj.name === activeProject;
                const chip = document.createElement('div');
                chip.className = 'ws-bar-chip' + (isActive ? ' active' : '');
                chip.dataset.testid = 'workspace-tab';
                chip.dataset.projectName = proj.name;

                // Dot colored with project accent
                const dotColor = (proj.cardTheme && proj.cardTheme.accentColor)
                    ? proj.cardTheme.accentColor
                    : (isActive ? 'var(--accent-color)' : '#475569');
                chip.innerHTML = `<span class="ws-bar-dot" style="background:${dotColor};"></span>${proj.name}`;

                // Switch on the first click; use shared click state to detect
                // a second click even if switching rebuilds the bar.
                chip.onclick = (e) => {
                    e.stopPropagation();
                    const now = Date.now();
                    if (workspaceBarClick.projectName === proj.name && now - workspaceBarClick.clickedAt <= 500) {
                        clearTimeout(workspaceBarClick.timer);
                        workspaceBarClick = { projectName: null, clickedAt: 0, timer: null };
                        const pendingSelection = workspaceSelectionPromises.get(proj.name);
                        if (pendingSelection) {
                            pendingSelection.then(selected => {
                                if (selected) stopProjectSession(proj.name, { silent: true });
                            });
                        } else {
                            stopProjectSession(proj.name, { silent: true });
                        }
                        return;
                    }

                    if (workspaceBarClick.timer) {
                        clearTimeout(workspaceBarClick.timer);
                    }

                    const clickState = { projectName: proj.name, clickedAt: now, timer: null };
                    clickState.timer = setTimeout(() => {
                        if (workspaceBarClick !== clickState) return;
                        workspaceBarClick = { projectName: null, clickedAt: 0, timer: null };
                    }, 550);
                    workspaceBarClick = clickState;
                    if (activeProject !== proj.name) {
                        const selection = selectProject(proj.name);
                        if (selection && typeof selection.then === 'function') {
                            workspaceSelectionPromises.set(proj.name, selection);
                            selection.then(() => {
                                if (workspaceSelectionPromises.get(proj.name) === selection) workspaceSelectionPromises.delete(proj.name);
                            }, () => {
                                if (workspaceSelectionPromises.get(proj.name) === selection) workspaceSelectionPromises.delete(proj.name);
                            });
                        }
                    }
                };
                bar.appendChild(chip);
            });
        }

        // Close dropdown when clicking outside (using capturing phase on mousedown for absolute reliability)
        window.addEventListener('pointerdown', (e) => {
            // 1. Close workspace selector dropdown
            const wsContent = document.getElementById('workspace-selector-dropdown-content');
            const wsTrigger = document.getElementById('workspace-selector-btn');
            if (wsContent && wsContent.style.display === 'flex') {
                if (!wsTrigger.contains(e.target) && !wsContent.contains(e.target)) {
                    wsContent.style.display = 'none';
                }
            }
            
            // 2. Close project name dropdown
            const nameContent = document.getElementById('project-name-dropdown-content');
            const nameTrigger = document.getElementById('active-project-name');
            if (nameContent && nameContent.style.display === 'block') {
                if (!nameTrigger.contains(e.target) && !nameContent.contains(e.target)) {
                    nameContent.style.display = 'none';
                }
            }
            
            // 3. Close bookmarks dropdown
            const bookmarkContent = document.getElementById('bookmark-dropdown-content');
            const bookmarkTrigger = document.getElementById('bookmark-dropdown-btn');
            if (bookmarkContent && (bookmarkContent.style.display === 'block' || bookmarkContent.style.display === 'flex')) {
                if (!bookmarkTrigger.contains(e.target) && !bookmarkContent.contains(e.target)) {
                    bookmarkContent.style.display = 'none';
                }
            }

            // 4. Close workspace card context menu
            const menu = document.getElementById('card-context-menu');
            if (menu && menu.style.display !== 'none') {
                if (!menu.contains(e.target)) {
                    menu.style.display = 'none';
                }
            }

            // 5. Close scratchpad panel
            const scratchPanel = document.getElementById('scratchpad-panel');
            const scratchBtn = document.getElementById('scratchpad-toggle-btn');
            if (scratchPanel && scratchPanel.classList.contains('open')) {
                if (!scratchPanel.contains(e.target) && !scratchBtn.contains(e.target)) {
                    closeScratchpad();
                }
            }

            // 6. Close file explorer panel
            const explorerPanel = document.getElementById('explorer-panel');
            const explorerBtn = document.getElementById('explorer-toggle-btn');
            if (explorerPanel && explorerPanel.classList.contains('open')) {
                if (!explorerPanel.contains(e.target) && !explorerBtn.contains(e.target)) {
                    closeExplorer();
                }
            }
        }, true);

        function getTerminalBufferText(paneTerm) {
            if (!paneTerm) return "";
            const buffer = paneTerm.buffer.active;
            let text = "";
            for (let i = 0; i < buffer.length; i++) {
                const line = buffer.getLine(i);
                if (line) {
                    text += line.translateToString(true) + "\n";
                }
            }
            return text;
        }

        function exportActiveTerminalLog() {
            if (!activeProject || !term) {
                alert("No active project or terminal session to export logs from.");
                return;
            }
            const text = getTerminalBufferText(term);
            const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            const activePane = terminalPanes.find(p => p.term === term);
            const paneName = activePane ? activePane.paneId : 'main';
            a.href = url;
            a.download = `${activeProject.replace(/[\/\\?%*:|"<>\s]/g, '_')}-${paneName}.log`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }

        let statsIntervalId = null;
        let statsRequestInFlight = false;
        let statsMonitorGeneration = 0;

        function startStatsMonitoring() {
            stopStatsMonitoring();
            const generation = statsMonitorGeneration;
            updateStatsMonitor(generation);
            statsIntervalId = setInterval(() => updateStatsMonitor(generation), 2000);
        }

        function stopStatsMonitoring() {
            statsMonitorGeneration++;
            if (statsIntervalId) {
                clearInterval(statsIntervalId);
                statsIntervalId = null;
            }
            // Reset UI values when stopped
            const dot = document.getElementById('monitor-status-dot');
            if (dot) dot.style.backgroundColor = '#64748b';
            const cpuVal = document.getElementById('monitor-cpu-value');
            if (cpuVal) cpuVal.innerText = '0.0%';
            const ramVal = document.getElementById('monitor-ram-value');
            if (ramVal) ramVal.innerText = '0';
            const branchEl = document.getElementById('active-project-branch');
            if (branchEl) { branchEl.style.display = 'none'; branchEl.setAttribute('data-has-git', 'false'); }
            const gitInfoEl = document.getElementById('monitor-git-info');
            if (gitInfoEl) gitInfoEl.style.display = 'none';
            const gitAiCommitBtn = document.getElementById('monitor-git-ai-commit-btn');
            if (gitAiCommitBtn) gitAiCommitBtn.style.display = 'none';
            const gitDotMobile = document.getElementById('monitor-git-dot-mobile');
            if (gitDotMobile) gitDotMobile.style.display = 'none';
            const gitInitBtn = document.getElementById('monitor-git-init-btn');
            if (gitInitBtn) gitInitBtn.style.display = 'none';
        }

        async function updateStatsMonitor(generation = statsMonitorGeneration) {
            if (!activeProject) {
                stopStatsMonitoring();
                return;
            }
            if (statsRequestInFlight) return;
            const projectName = activeProject;
            statsRequestInFlight = true;
            try {
                const response = await fetch(`/api/session/${encodeURIComponent(projectName)}/stats`);
                if (response.ok) {
                    const data = await response.json();
                    if (generation !== statsMonitorGeneration || activeProject !== projectName) return;
                    const dot = document.getElementById('monitor-status-dot');
                    if (dot) dot.style.backgroundColor = data.panes_count > 0 ? '#10b981' : '#64748b';
                    const cpuVal = document.getElementById('monitor-cpu-value');
                    if (cpuVal) cpuVal.innerText = `${data.cpu}%`;
                    const ramVal = document.getElementById('monitor-ram-value');
                    if (ramVal) {
                        const numericMem = parseFloat(data.memory) || 0;
                        ramVal.innerText = Math.round(numericMem);
                    }

                    // Update Git status indicator branch name (hidden in header — already shown in status bar)
                    const branchEl = document.getElementById('active-project-branch');
                    const branchTextEl = document.getElementById('active-project-branch-text');
                    if (branchEl && branchTextEl) {
                        if (data.git) {
                            branchTextEl.innerText = data.git.modifications > 0 
                                ? `${data.git.branch} (*${data.git.modifications})`
                                : data.git.branch;
                            branchEl.setAttribute('data-has-git', 'true');
                        } else {
                            branchEl.setAttribute('data-has-git', 'false');
                        }
                        // Always keep hidden — git branch is visible in the status bar
                        branchEl.style.display = 'none';
                    }

                    // Update git info in bottom status bar
                    const gitInfoEl = document.getElementById('monitor-git-info');
                    const gitBranchEl = document.getElementById('monitor-git-branch');
                    const gitTextEl = document.getElementById('monitor-git-text');
                    const gitDotMobile = document.getElementById('monitor-git-dot-mobile');
                    if (gitInfoEl && gitTextEl) {
                        const gitInitBtn = document.getElementById('monitor-git-init-btn');
                        if (data.git) {
                            const g = data.git;
                            if (gitBranchEl) gitBranchEl.innerText = g.needsRescue ? 'Git needs rescue' : g.branch;
                            gitInfoEl.title = g.needsRescue ? `Git repository detected, but metadata is unreadable: ${g.error || 'open for rescue'}` : 'Click to commit and push';
                            const isDirty = (g.modifications > 0 || g.staged > 0 || g.untracked > 0);
                            // Mobile dot: green = clean, red = dirty
                            if (gitDotMobile) gitDotMobile.style.backgroundColor = isDirty ? '#ef4444' : '#10b981';
                            let parts = [];
                            if (g.modifications > 0)
                                parts.push(`<span style="color:#94a3b8;">${g.modifications} file${g.modifications !== 1 ? 's' : ''} changed</span>`);
                            if (g.insertions > 0)
                                parts.push(`<span style="color:#22c55e;">+${g.insertions}</span>`);
                            if (g.deletions > 0)
                                parts.push(`<span style="color:#ef4444;">-${g.deletions}</span>`);
                            if (g.staged > 0)
                                parts.push(`<span style="color:#f59e0b;">${g.staged} staged</span>`);
                            if (g.untracked > 0)
                                parts.push(`<span style="color:#64748b;">${g.untracked} untracked</span>`);
                            const separator = `<span style="color:#334155;"> · </span>`;
                            gitTextEl.innerHTML = g.needsRescue
                                ? `${separator}<span style="color:#f87171;">metadata error · open Rescue</span>`
                                : (parts.length ? separator + parts.join(separator) : '');
                            gitInfoEl.style.display = 'flex';
                            const gitAiCommitBtn = document.getElementById('monitor-git-ai-commit-btn');
                            if (gitAiCommitBtn) {
                                gitAiCommitBtn.style.display = (isDirty && !g.needsRescue) ? 'inline-flex' : 'none';
                            }
                            if (gitInitBtn) gitInitBtn.style.display = 'none';
                        } else {
                            gitInfoEl.style.display = 'none';
                            const gitAiCommitBtn = document.getElementById('monitor-git-ai-commit-btn');
                            if (gitAiCommitBtn) gitAiCommitBtn.style.display = 'none';
                            if (gitDotMobile) gitDotMobile.style.display = 'none';
                            const activeProj = projects.find(p => p.name === activeProject);
                            if (gitInitBtn) gitInitBtn.style.display = (activeProj && activeProj.hideGitInit) ? 'none' : 'flex';
                        }
                    }
                }
            } catch (err) {
                console.error("Error fetching session stats:", err);
            } finally {
                statsRequestInFlight = false;
            }
        }

        function updateBookmarksDropdown() {
            const listEl = document.getElementById('bookmark-items-list');
            if (!listEl) return;
            listEl.innerHTML = '';
            
            if (!activeProject) return;
            
            const displayList = [];
            projects.forEach(p => {
                const isCurrent = (p.name === activeProject);
                const bookmarks = p.bookmarks || [];
                bookmarks.forEach((bm, idx) => {
                    // Extract dictionary command/global properties
                    const cmdText = (typeof bm === 'string') ? bm : (bm.command || '');
                    const isGlobal = (typeof bm === 'object') ? (bm.global === true) : false;
                    const bmName = (typeof bm === 'object') ? (bm.name || '') : '';
                    const windowTitle = (typeof bm === 'object') ? (bm.windowTitle || '') : '';
                    const bmColor = (typeof bm === 'object' && /^#[0-9a-fA-F]{6}$/.test(bm.color || '')) ? bm.color : '';
                    
                    if (isCurrent || isGlobal) {
                        displayList.push({
                            command: cmdText,
                            global: isGlobal,
                            name: bmName,
                            windowTitle: windowTitle,
                            color: bmColor,
                            iconSvg: (typeof bm === 'object') ? (bm.iconSvg || '') : '',
                            iconHoverMap: (typeof bm === 'object' && bm.iconHoverMap && typeof bm.iconHoverMap === 'object') ? bm.iconHoverMap : {},
                            displayOrder: (typeof bm === 'object' && Number.isFinite(Number(bm.displayOrder))) ? Number(bm.displayOrder) : null,
                            project: p.name,
                            index: idx,
                            isOwned: isCurrent
                        });
                    }
                });
            });
            
            // De-duplicate command display list
            const seen = new Set();
            const uniqueList = [];
            displayList.forEach(item => {
                const key = item.command.toLowerCase();
                if (!seen.has(key)) {
                    seen.add(key);
                    uniqueList.push(item);
                }
            });

            // Use the persisted merged-list order when available. Items without
            // an order retain their existing workspace/configuration order.
            uniqueList.sort((a, b) => {
                const aHasOrder = Number.isFinite(a.displayOrder);
                const bHasOrder = Number.isFinite(b.displayOrder);
                if (aHasOrder && bHasOrder) return a.displayOrder - b.displayOrder;
                if (aHasOrder) return -1;
                if (bHasOrder) return 1;
                return 0;
            });
            
            if (uniqueList.length === 0 && orphanedBookmarks.length === 0) {
                listEl.innerHTML = '<div style="color: var(--text-secondary); font-size: 0.85rem; text-align: center; padding: 12px 10px;">No bookmarked commands.</div>';
            } else {
                uniqueList.forEach((bm, idx) => {
                    const row = document.createElement('div');
                    row.className = 'bookmark-item';
                    
                    const isLast = (idx === uniqueList.length - 1);
                    const borderStyle = isLast ? 'none' : '1px solid var(--border-color)';
                    
                    row.style = `display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; cursor: pointer; transition: background-color 0.15s; border-bottom: ${borderStyle};`;
                    
                    // Match container's border radius for rounded edges on hover
                    if (idx === 0) {
                        row.style.borderTopLeftRadius = '7px';
                        row.style.borderTopRightRadius = '7px';
                    }
                    if (isLast) {
                        row.style.borderBottomLeftRadius = '7px';
                        row.style.borderBottomRightRadius = '7px';
                    }
                    row.onmouseenter = () => {
                        row.style.backgroundColor = 'var(--bg-card-hover)';
                    };
                    row.onmouseleave = () => {
                        row.style.backgroundColor = 'transparent';
                    };
                    row.onclick = () => runBookmarkedCommand(bm.command, bm.windowTitle, bm.name);
                    row.oncontextmenu = (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        openBookmarkModal(bm.project, bm.index, bm.command, bm.name, bm.windowTitle, bm.color, bm.iconSvg, bm.iconHoverMap);
                    };

                    // Drag-to-reorder is available for local and global bookmarks.
                    // A bookmark is still reordered only within its source workspace.
                    {
                        row.draggable = true;
                        row.dataset.bmIdx = idx;
                        row.dataset.bmProject = bm.project;
                        row.dataset.bmOrigIndex = bm.index;

                        row.addEventListener('dragstart', (e) => {
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', idx);
                            row.style.opacity = '0.45';
                            _bmDragSrcIdx = idx;
                        });
                        row.addEventListener('dragend', () => {
                            row.style.opacity = '1';
                            // Remove all drop indicators
                            document.querySelectorAll('.bookmark-item').forEach(r => r.style.borderTop = '');
                        });
                        row.addEventListener('dragover', (e) => {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            // Visual indicator
                            document.querySelectorAll('.bookmark-item').forEach(r => r.style.borderTop = '');
                            if (_bmDragSrcIdx !== idx) row.style.borderTop = '2px solid var(--accent-color)';
                        });
                        row.addEventListener('dragleave', () => {
                            row.style.borderTop = '';
                        });
                        row.addEventListener('drop', (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            row.style.borderTop = '';
                            const fromIdx = _bmDragSrcIdx;
                            const toIdx = idx;
                            if (fromIdx === toIdx || fromIdx === null) return;
                            reorderBookmark(uniqueList, fromIdx, toIdx);
                        });
                    }

                    const displayName = bm.name ? bm.name : bm.command;
                    row.title = `Right click to edit\nCommand: ${bm.command}${bm.windowTitle ? `\nWindow Title: ${bm.windowTitle}` : ''}`;

                    const dragHandle = `<span class="bm-drag-handle" title="Drag to reorder within ${bm.project}" style="color:var(--text-muted); cursor:grab; font-size:0.9rem; padding:0 4px 0 0; flex-shrink:0; user-select:none; opacity:0.5;" onmouseenter="this.style.opacity='1'" onmouseleave="this.style.opacity='0.5'">⠿</span>`;

                    const bmCmdEsc = bm.command.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

                    // Build inline subcmd buttons HTML
                    const subcmds = loadSubcmds(bm.command);
                    let subcmdButtonsHtml = '';
                    subcmds.forEach((sc, i) => {
                        const label = sc.label || sc.cmd;
                        const labelEsc = label.replace(/"/g, '&quot;').replace(/</g, '&lt;');
                        const scCmdEsc = sc.cmd.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
                        let btnStyle = `display:inline-flex;align-items:center;padding:2px 8px;border-radius:5px;font-size:0.72rem;cursor:pointer;border:1px solid;white-space:nowrap;transition:filter 0.15s;font-family:'JetBrainsMono NFP','JetBrains Mono NF','JetBrains Mono','Fira Code',monospace;`;
                        btnStyle += `background:${sc.bg || 'var(--bg-sidebar)'};`;
                        btnStyle += `color:${sc.fg || 'var(--text-primary)'};`;
                        btnStyle += `border-color:${sc.borderColor || 'var(--border-color)'};`;
                        if (sc.borderWidth != null) btnStyle += `border-width:${sc.borderWidth}px;`;
                        if (sc.borderRadius != null) btnStyle += `border-radius:${sc.borderRadius}px;`;
                        subcmdButtonsHtml += `<div class="bm-subcmd-wrap" style="position:relative;display:inline-flex;">
                            <button type="button" class="bm-subcmd-btn" title="${scCmdEsc}" style="${btnStyle}" onclick="event.stopPropagation();runSubcmd('${scCmdEsc}')" oncontextmenu="event.stopPropagation();event.preventDefault();openSubcmdEditModal('${bmCmdEsc}',${i})" onmouseenter="this.style.filter='brightness(1.3)'" onmouseleave="this.style.filter=''"><span class="bm-subcmd-icon-slot"></span><span>${labelEsc}</span></button>
                        </div>`;
                    });
                    subcmdButtonsHtml += `<button type="button" class="bm-subcmd-add-btn" onclick="event.stopPropagation();openSubcmdEditModal('${bmCmdEsc}',null)" title="Add sub-command">+</button>`;

                    row.innerHTML = `
                        ${dragHandle}
                        <span class="bm-command-name" style="display:inline-flex;align-items:center;gap:5px;font-size:0.85rem;color:${bm.color || 'var(--text-primary)'};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex-shrink:0;max-width:200px;" title="${bm.command}">${displayName}</span>
                        <div class="bm-subcmds-inline" style="display:flex;flex-wrap:nowrap;align-items:center;gap:4px;flex:1;overflow:hidden;padding:0 6px;" onclick="event.stopPropagation()">
                            ${subcmdButtonsHtml}
                        </div>
                        <div style="display: flex; align-items: center; gap: 8px; flex-shrink: 0; padding-left: 6px; border-left: 1px solid var(--border-color);">
                            <button type="button" style="background: none; border: none; color: var(--accent-color); cursor: pointer; padding: 4px; border-radius: 4px; display: flex; align-items: center; justify-content: center; font-size: 0.8rem; transition: background-color 0.2s;" onmouseenter="this.style.backgroundColor='rgba(255,255,255,0.08)'" onmouseleave="this.style.backgroundColor='transparent'" onclick="event.stopPropagation(); runBookmarkInSplit('${bmCmdEsc}')" title="Run in new split terminal">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="color: var(--accent-color);">
                                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                                    <line x1="12" y1="3" x2="12" y2="21"></line>
                                </svg>
                            </button>
                            <label class="switch-toggle" onclick="event.stopPropagation();" style="position: relative; display: inline-block; width: 28px; height: 16px; margin: 0; cursor: pointer; flex-shrink: 0;" title="${bm.global ? 'Make local (visible only in this workspace)' : 'Make global (visible in all workspaces)'}">
                                <input type="checkbox" ${bm.global ? 'checked' : ''} onchange="toggleBookmarkGlobal('${bm.project}', ${bm.index}, this.checked)" style="opacity: 0; width: 0; height: 0; position: absolute;">
                                <span class="slider-round" style="position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: ${bm.global ? 'var(--accent-color)' : '#475569'}; transition: 0.2s; border-radius: 16px;">
                                    <span style="position: absolute; content: ''; height: 12px; width: 12px; left: ${bm.global ? '14px' : '2px'}; bottom: 2px; background-color: white; transition: 0.2s; border-radius: 50%;"></span>
                                </span>
                            </label>
                            <button type="button" style="background: none; border: none; color: #f87171; cursor: pointer; padding: 4px; border-radius: 4px; display: flex; align-items: center; justify-content: center; font-size: 0.8rem; transition: background-color 0.2s;" onmouseenter="this.style.backgroundColor='rgba(255,255,255,0.08)'" onmouseleave="this.style.backgroundColor='transparent'" onclick="event.stopPropagation(); deleteBookmark('${bm.project}', ${bm.index})">❌</button>
                        </div>
                    `;

                    listEl.appendChild(row);
                    const bookmarkNameEl = row.querySelector('.bm-command-name');
                    const renderBookmarkRowSvg = (showHover = false) => {
                        if (!bookmarkNameEl) return;
                        const existingIcon = bookmarkNameEl.querySelector('.bookmark-svg-icon');
                        if (existingIcon) existingIcon.remove();
                        const bookmarkSvg = createBookmarkSvgIcon(bm.iconSvg, 15, showHover ? bm.iconHoverMap : {});
                        if (bookmarkSvg) bookmarkNameEl.insertBefore(bookmarkSvg, bookmarkNameEl.firstChild);
                    };
                    renderBookmarkRowSvg();
                    row.addEventListener('mouseenter', () => renderBookmarkRowSvg(true));
                    row.addEventListener('mouseleave', () => renderBookmarkRowSvg(false));
                    row.querySelectorAll('.bm-subcmd-btn').forEach((button, subcmdIndex) => {
                        const iconSlot = button.querySelector('.bm-subcmd-icon-slot');
                        const subcmd = subcmds[subcmdIndex] || {};
                        const renderSubcommandSvg = (showHover = false) => {
                            if (!iconSlot) return;
                            iconSlot.replaceChildren();
                            const subcmdSvg = createBookmarkSvgIcon(subcmd.iconSvg, 12, showHover ? subcmd.iconHoverMap : {});
                            if (subcmdSvg) iconSlot.appendChild(subcmdSvg);
                            else iconSlot.remove();
                        };
                        renderSubcommandSvg();
                        button.addEventListener('mouseenter', () => renderSubcommandSvg(true));
                        button.addEventListener('mouseleave', () => renderSubcommandSvg(false));
                    });
                });
            }

            orphanedBookmarks.forEach((bookmark, index) => {
                const row = document.createElement('div');
                row.className = 'bookmark-item';
                row.title = 'This global bookmark has no workspace. Click to assign it.';
                row.style.cssText = 'display:flex; align-items:center; gap:10px; padding:9px 12px; border-top:1px solid var(--border-color); cursor:pointer; color:var(--text-muted); opacity:0.72;';
                row.onmouseenter = () => { row.style.opacity = '1'; row.style.backgroundColor = 'var(--bg-card-hover)'; };
                row.onmouseleave = () => { row.style.opacity = '0.72'; row.style.backgroundColor = 'transparent'; };
                row.onclick = () => openAssignOrphanedBookmark(index);

                const label = document.createElement('span');
                label.style.cssText = 'flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:0.85rem;';
                label.textContent = bookmark.name || bookmark.command || '(empty command)';
                const command = document.createElement('span');
                command.style.cssText = 'font-family:monospace; font-size:0.72rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:180px;';
                command.textContent = bookmark.command || '';
                const assign = document.createElement('button');
                assign.type = 'button';
                assign.textContent = 'Assign';
                assign.title = 'Assign this bookmark to a workspace';
                assign.style.cssText = 'padding:4px 9px; border:1px solid var(--border-color); border-radius:5px; color:var(--text-secondary); background:transparent; cursor:pointer;';
                assign.onclick = (event) => { event.stopPropagation(); openAssignOrphanedBookmark(index); };
                row.append(label, command, assign);
                listEl.appendChild(row);
            });
        }

