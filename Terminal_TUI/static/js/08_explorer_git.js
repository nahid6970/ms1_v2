        // ─────────────────────────────────────────────────────────────────────────────
        // In-Terminal search controls & File Explorer Toggle Drawer
        // ─────────────────────────────────────────────────────────────────────────────

        function toggleActivePaneSearch() {
            if (!activeProject) return;
            const activePane = terminalPanes.find(p => p.term === term);
            if (activePane && activePane.element) {
                const searchBar = activePane.element.querySelector('.terminal-search-bar');
                const searchInput = activePane.element.querySelector('.terminal-search-input');
                if (searchBar && searchInput) {
                    if (searchBar.style.display === 'none') {
                        searchBar.style.display = 'flex';
                        searchInput.focus();
                        searchInput.select();
                    } else {
                        searchBar.style.display = 'none';
                        activePane.term.focus();
                    }
                }
            }
        }

        function goHome() {
            // Deselect active workspace and return to the landing/placeholder screen
            activeProject = null;
            localStorage.removeItem('active-project');
            stopStatsMonitoring();
            clearTerminalPanes();
            closeAllStatusPopovers();
            document.getElementById('terminal-wrapper').style.display = 'none';
            document.getElementById('no-workspace-placeholder').style.display = 'flex';
            // Hide workspace-specific toolbar buttons
            const wsDropdown = document.getElementById('workspace-selector-dropdown-container');
            if (wsDropdown) wsDropdown.style.display = 'none';
            const explorerBtn = document.getElementById('explorer-toggle-btn');
            if (explorerBtn) explorerBtn.dataset.path = '';
            const projNameDd = document.getElementById('project-name-dropdown-container');
            if (projNameDd) projNameDd.style.display = 'none';
            // Update placeholder content (shows active sessions if any)
            updateEmptyStatePlaceholder();
            updateWorkspaceBar();
            applySidebarWorkspacesVisibility();
            handleSearch();
        }

        function toggleExplorer(event) {
            if (event) event.stopPropagation();
            const panel = document.getElementById('explorer-panel');
            const btn = document.getElementById('explorer-toggle-btn');
            if (!panel) return;
            
            const isOpen = panel.classList.contains('open');
            if (isOpen) {
                closeExplorer();
            } else {
                panel.classList.add('open');
                panel.style.left = '0';
                if (btn) btn.classList.add('active');
                if (activeProject) {
                    loadExplorerRoot();
                }
            }
        }
        
        function closeExplorer() {
            const panel = document.getElementById('explorer-panel');
            const btn = document.getElementById('explorer-toggle-btn');
            if (!panel) return;
            panel.classList.remove('open');
            panel.style.left = '-340px';
            if (btn) btn.classList.remove('active');
        }

        async function openFileViewer(relPath, filename) {
            if (!activeProject) return;
            const modal = document.getElementById('file-viewer-modal');
            const tbody = document.getElementById('file-viewer-tbody');
            const filenameEl = document.getElementById('file-viewer-filename');
            const sizeEl = document.getElementById('file-viewer-size');
            const linesInfoEl = document.getElementById('file-viewer-lines-info');

            filenameEl.innerText = filename || relPath;
            sizeEl.innerText = '';
            linesInfoEl.innerText = '';
            tbody.innerHTML = '<tr><td colspan="2" style="padding:12px 16px; color:var(--text-secondary); font-family:\'Fira Code\',monospace; font-size:0.78rem;">Loading...</td></tr>';
            modal.style.display = 'flex';

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/file-content?path=${encodeURIComponent(relPath)}`);
                const data = await res.json();
                if (!res.ok) {
                    tbody.innerHTML = `<tr><td colspan="2" style="padding:12px 16px; color:#ef4444; font-family:'Fira Code',monospace; font-size:0.78rem;">${data.error || 'Failed to load file.'}</td></tr>`;
                    return;
                }
                const lines = data.content.split('\n');
                // Remove trailing empty line if file ends with newline
                if (lines[lines.length - 1] === '') lines.pop();

                const wrapViewer = localStorage.getItem('diff-wrap-text') === 'true';
                const tableEl = document.getElementById('file-viewer-table');
                tableEl.style.whiteSpace = wrapViewer ? 'pre-wrap' : 'pre';

                const fragment = document.createDocumentFragment();
                lines.forEach((line, i) => {
                    const tr = document.createElement('tr');
                    tr.style.cssText = 'transition: background 0.1s;';
                    tr.onmouseenter = () => tr.style.backgroundColor = 'rgba(255,255,255,0.03)';
                    tr.onmouseleave = () => tr.style.backgroundColor = '';

                    const tdNum = document.createElement('td');
                    tdNum.style.cssText = 'width:1%; white-space:nowrap; padding:0 12px 0 10px; text-align:right; color:#475569; user-select:none; vertical-align:top; border-right:1px solid var(--border-color); font-size:0.72rem;';
                    tdNum.innerText = i + 1;

                    const tdCode = document.createElement('td');
                    tdCode.style.cssText = `padding:0 16px; white-space:${wrapViewer ? 'pre-wrap' : 'pre'}; color:var(--text-primary); vertical-align:top; tab-size:4;`;
                    tdCode.textContent = line;

                    tr.appendChild(tdNum);
                    tr.appendChild(tdCode);
                    fragment.appendChild(tr);
                });
                tbody.innerHTML = '';
                tbody.appendChild(fragment);

                const kb = (data.size / 1024).toFixed(1);
                sizeEl.innerText = `${kb} KB`;
                linesInfoEl.innerText = `${lines.length} lines`;
            } catch (e) {
                tbody.innerHTML = '<tr><td colspan="2" style="padding:12px 16px; color:#ef4444; font-family:\'Fira Code\',monospace; font-size:0.78rem;">Error loading file.</td></tr>';
            }
        }

        function closeFileViewer() {
            const modal = document.getElementById('file-viewer-modal');
            if (modal) modal.style.display = 'none';
        }

        function copyFileViewerContent() {
            const tbody = document.getElementById('file-viewer-tbody');
            if (!tbody) return;
            const lines = Array.from(tbody.querySelectorAll('tr')).map(tr => {
                const tds = tr.querySelectorAll('td');
                return tds[1] ? tds[1].textContent : '';
            });
            const text = lines.join('\n');
            const btn = document.querySelector('#file-viewer-modal button[onclick="copyFileViewerContent()"]');
            const doConfirm = () => {
                if (btn) {
                    const orig = btn.innerHTML;
                    btn.innerHTML = '✓ Copied';
                    btn.style.color = 'var(--green-active)';
                    setTimeout(() => { btn.innerHTML = orig; btn.style.color = ''; }, 1500);
                }
            };
            if (navigator.clipboard) {
                navigator.clipboard.writeText(text).then(doConfirm).catch(() => {});
            } else {
                try {
                    const ta = document.createElement('textarea');
                    ta.value = text;
                    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
                    document.body.appendChild(ta);
                    ta.select();
                    document.execCommand('copy');
                    ta.remove();
                    doConfirm();
                } catch(e) {}
            }
        }

        async function loadExplorerRoot() {
            const container = document.getElementById('explorer-tree-container');
            const pathLabel = document.getElementById('explorer-path');
            if (!container || !activeProject) return;
            
            container.innerHTML = '<div style="color: var(--text-secondary); text-align: center; padding: 12px 10px;">Loading workspace files...</div>';
            
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/files`);
                if (res.ok) {
                    const data = await res.json();
                    const dirText = data.current_dir;
                    if (dirText && dirText !== '' && dirText !== '/') {
                        pathLabel.innerText = dirText;
                        pathLabel.style.display = 'block';
                    } else {
                        pathLabel.style.display = 'none';
                    }
                    renderFileTreeItems(container, data.items, "");
                } else {
                    container.innerHTML = '<div style="color: #ef4444; text-align: center; padding: 12px 10px;">Failed to load files.</div>';
                }
            } catch (err) {
                console.error("Error loading explorer root:", err);
                container.innerHTML = '<div style="color: #ef4444; text-align: center; padding: 12px 10px;">Connection error.</div>';
            }
        }

        async function pasteClipboardFiles() {
            if (!activeProject) { alert("No project selected."); return; }
            
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/paste-clipboard`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' }
                });
                const data = await res.json();
                if (res.ok) {
                    loadExplorerRoot();
                } else {
                    alert(data.error || "Failed to paste files.");
                }
            } catch (err) {
                console.error("Paste clipboard error:", err);
                alert("Error pasting files from clipboard.");
            }
        }

        function renderFileTreeItems(parentContainer, items, parentPath) {
            parentContainer.innerHTML = '';
            
            if (items.length === 0) {
                const empty = document.createElement('div');
                empty.style = 'color: var(--text-secondary); font-style: italic; padding-left: 12px; font-size: 0.75rem;';
                empty.innerText = '(empty folder)';
                parentContainer.appendChild(empty);
                return;
            }

            items.forEach(item => {
                const itemRow = document.createElement('div');
                itemRow.style = 'display: flex; align-items: center; justify-content: space-between; padding: 4px 6px; cursor: pointer; border-radius: 4px; transition: background-color 0.15s; font-size: 0.8rem;';
                itemRow.onmouseenter = () => itemRow.style.backgroundColor = 'var(--bg-card-hover)';
                itemRow.onmouseleave = () => itemRow.style.backgroundColor = 'transparent';

                const leftArea = document.createElement('div');
                leftArea.style = 'display: flex; align-items: center; gap: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1;';
                
                const icon = document.createElement('span');
                icon.style = 'font-size: 0.85rem; flex-shrink: 0; display: flex; align-items: center; justify-content: center; width: 16px; height: 16px;';
                
                let customSvg = null;
                if (!item.is_dir) {
                    const extMatch = item.name.match(/\.[^.]+$/);
                    const ext = extMatch ? extMatch[0].toLowerCase() : "";
                    if (ext) {
                        if (extensionIconsMap && extensionIconsMap[ext]) {
                            customSvg = extensionIconsMap[ext];
                        }
                    }
                }
                
                if (customSvg) {
                    icon.innerHTML = customSvg;
                    const svgEl = icon.querySelector('svg');
                    if (svgEl) {
                        svgEl.setAttribute('width', '14');
                        svgEl.setAttribute('height', '14');
                        svgEl.style.flexShrink = '0';
                    }
                } else {
                    icon.innerText = item.is_dir ? '📁' : '📄';
                }
                leftArea.appendChild(icon);

                const nameText = document.createElement('span');
                nameText.innerText = item.name;
                nameText.style.color = item.is_dir ? '#38bdf8' : 'var(--text-primary)';
                nameText.style.overflow = 'hidden';
                nameText.style.textOverflow = 'ellipsis';
                leftArea.appendChild(nameText);

                leftArea.title = item.rel_path;
                itemRow.appendChild(leftArea);

                // Action buttons container (for all items)
                const actionsContainer = document.createElement('div');
                actionsContainer.style = 'display:flex; align-items:center; opacity:0; transition:opacity 0.15s; flex-shrink:0;';

                if (!item.is_dir) {
                    // Run button (files only)
                    const runBtn = document.createElement('button');
                    runBtn.title = 'Run script';
                    runBtn.style.cssText = 'background:none; border:none; color:var(--text-secondary); cursor:pointer; padding:2px 4px; border-radius:3px; display:flex; align-items:center; transition:color 0.15s;';
                    runBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>';
                    runBtn.onclick = (e) => { e.stopPropagation(); openExplorerRunModal(item.rel_path, item.name); };
                    runBtn.onmouseenter = () => runBtn.style.color = '#10b981';
                    runBtn.onmouseleave = () => runBtn.style.color = 'var(--text-secondary)';
                    actionsContainer.appendChild(runBtn);

                    // View button (files only)
                    const viewBtn = document.createElement('button');
                    viewBtn.title = 'View file';
                    viewBtn.style.cssText = 'background:none; border:none; color:var(--text-secondary); cursor:pointer; padding:2px 4px; border-radius:3px; display:flex; align-items:center; transition:color 0.15s;';
                    viewBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
                    viewBtn.onclick = (e) => { e.stopPropagation(); openFileViewer(item.rel_path, item.name); };
                    viewBtn.onmouseenter = () => viewBtn.style.color = 'var(--accent-color)';
                    viewBtn.onmouseleave = () => viewBtn.style.color = 'var(--text-secondary)';
                    actionsContainer.appendChild(viewBtn);
                }

                // Delete button (files AND folders)
                const delBtn = document.createElement('button');
                delBtn.title = item.is_dir ? 'Delete folder' : 'Delete file';
                delBtn.style.cssText = 'background:none; border:none; color:var(--text-secondary); cursor:pointer; padding:2px 4px; border-radius:3px; display:flex; align-items:center; transition:color 0.15s; margin-left:2px;';
                delBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';
                delBtn.onclick = (e) => { e.stopPropagation(); deleteExplorerFile(item.rel_path, item.name); };
                delBtn.onmouseenter = () => delBtn.style.color = '#ef4444';
                delBtn.onmouseleave = () => delBtn.style.color = 'var(--text-secondary)';
                actionsContainer.appendChild(delBtn);

                itemRow.onmouseenter = () => { itemRow.style.backgroundColor = 'var(--bg-card-hover)'; actionsContainer.style.opacity = '1'; };
                itemRow.onmouseleave = () => { itemRow.style.backgroundColor = 'transparent'; actionsContainer.style.opacity = '0'; };
                itemRow.appendChild(actionsContainer);

                let subContainer = null;
                if (item.is_dir) {
                    subContainer = document.createElement('div');
                    subContainer.className = 'explorer-sub-tree';
                    subContainer.style = 'display: none; padding-left: 12px; border-left: 1px dashed var(--border-color); margin-left: 10px; flex-direction: column; gap: 4px;';
                }

                itemRow.onclick = async (e) => {
                    e.stopPropagation();
                    if (item.is_dir) {
                        if (subContainer.style.display === 'none') {
                            subContainer.style.display = 'flex';
                            icon.innerText = '📂';
                            
                            subContainer.innerHTML = '<div style="color: var(--text-secondary); padding-left: 12px; font-size: 0.72rem;">Loading...</div>';
                            try {
                                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/files?subdir=${encodeURIComponent(item.rel_path)}`);
                                if (res.ok) {
                                    const subData = await res.json();
                                    renderFileTreeItems(subContainer, subData.items, item.rel_path);
                                } else {
                                    subContainer.innerHTML = '<div style="color: #ef4444; padding-left: 12px; font-size: 0.72rem;">Error.</div>';
                                }
                            } catch (err) {
                                console.error("Error loading sub-directory:", err);
                                subContainer.innerHTML = '<div style="color: #ef4444; padding-left: 12px; font-size: 0.72rem;">Error.</div>';
                            }
                        } else {
                            subContainer.style.display = 'none';
                            icon.innerText = '📁';
                        }
                    } else {
                        const relativePath = item.rel_path;
                        if (activeProject && term) {
                            try { navigator.clipboard.writeText(relativePath); } catch (_) {}
                            const origColor = nameText.style.color;
                            nameText.style.color = 'var(--green-active)';
                            setTimeout(() => { nameText.style.color = origColor; }, 500);
                            term.paste(relativePath);
                        }
                    }
                };

                const wrapper = document.createElement('div');
                wrapper.style = 'display: flex; flex-direction: column; width: 100%;';
                wrapper.appendChild(itemRow);
                if (subContainer) {
                    wrapper.appendChild(subContainer);
                }
                parentContainer.appendChild(wrapper);
            });
        }


        function shadeColor(hex, percent) {
            // Lighten a hex color by percent (0-100)
            try {
                let r = parseInt(hex.slice(1,3),16);
                let g = parseInt(hex.slice(3,5),16);
                let b = parseInt(hex.slice(5,7),16);
                r = Math.min(255, r + Math.round(255 * percent / 100));
                g = Math.min(255, g + Math.round(255 * percent / 100));
                b = Math.min(255, b + Math.round(255 * percent / 100));
                return `rgb(${r},${g},${b})`;
            } catch(e) { return hex; }
        }

        let managerPaletteView = 'projects';
        let managerPaletteIndex = -1;

        function setManagerPaletteView(view) {
            managerPaletteView = view;
            managerPaletteIndex = -1;
            const projectsBtn = document.getElementById('manager-view-projects');
            const commandsBtn = document.getElementById('manager-view-commands');
            const activeStyle = 'border-color:var(--accent-color); background:rgba(59,130,246,0.14); color:var(--text-primary);';
            const inactiveStyle = 'border-color:var(--border-color); background:transparent; color:var(--text-secondary);';
            if (projectsBtn) projectsBtn.style.cssText += view === 'projects' ? activeStyle : inactiveStyle;
            if (commandsBtn) commandsBtn.style.cssText += view === 'commands' ? activeStyle : inactiveStyle;
            const search = document.getElementById('manager-search-input');
            if (search) search.placeholder = view === 'commands' ? 'Search saved commands...' : 'Search workspaces...';
            const sectionLabel = document.getElementById('manager-palette-section-label');
            if (sectionLabel) sectionLabel.textContent = view === 'commands' ? 'Commands' : 'Projects';
            renderManagerModalList();
        }

        function getManagerCommandItems() {
            if (!activeProject) return [];
            const items = [];
            (projects || []).forEach(project => {
                const isCurrent = project.name === activeProject;
                (project.bookmarks || []).forEach(bookmark => {
                    const command = typeof bookmark === 'string' ? bookmark : (bookmark.command || '');
                    const isGlobal = typeof bookmark === 'object' && bookmark.global === true;
                    if (command && (isCurrent || isGlobal)) {
                        items.push({
                            command,
                            label: typeof bookmark === 'object' ? (bookmark.name || '') : '',
                            project: project.name,
                            windowTitle: typeof bookmark === 'object' ? (bookmark.windowTitle || '') : ''
                        });
                    }
                });
            });
            return items.filter((item, index, list) => list.findIndex(other => other.command.toLowerCase() === item.command.toLowerCase()) === index);
        }

        function renderManagerCommandList(container, filterText) {
            const commands = getManagerCommandItems().filter(item =>
                item.command.toLowerCase().includes(filterText) ||
                item.label.toLowerCase().includes(filterText) ||
                item.project.toLowerCase().includes(filterText)
            );
            if (!commands.length) {
                container.innerHTML = '<div style="text-align:center; color:var(--text-secondary); padding:30px 10px; font-size:0.82rem;">No saved commands found for this workspace.</div>';
                return;
            }
            commands.forEach(item => {
                const row = document.createElement('div');
                row.className = 'manager-palette-row';
                row.style.cssText = 'display:flex; align-items:center; gap:9px; padding:9px 10px; border:1px solid transparent; border-radius:7px; cursor:pointer; transition:background 0.12s, border-color 0.12s;';
                row.innerHTML = '<span style="font-size:0.95rem; color:#fbbf24;">⌘</span>';
                const info = document.createElement('div');
                info.style.cssText = 'min-width:0; flex:1;';
                const command = document.createElement('div');
                command.textContent = item.label || item.command;
                command.style.cssText = 'font-size:0.8rem; color:var(--text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;';
                const detail = document.createElement('div');
                detail.textContent = item.label ? `${item.command} · ${item.project}` : item.project;
                detail.style.cssText = 'font-family:"Fira Code",monospace; font-size:0.66rem; color:var(--text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; margin-top:2px;';
                info.append(command, detail);
                row.appendChild(info);
                row.onmouseenter = () => { row.style.background = 'var(--bg-card-hover)'; row.style.borderColor = 'var(--border-color)'; };
                row.onmouseleave = () => { if (!row.classList.contains('keyboard-active')) { row.style.background = 'transparent'; row.style.borderColor = 'transparent'; } };
                row.onclick = () => { runBookmarkedCommand(item.command, item.windowTitle, item.label); closeManagerModal(); };
                container.appendChild(row);
            });
        }

        function renderManagerModalList() {
            const container = document.getElementById('manager-project-list-container');
            if (!container) return;
            container.innerHTML = '';
            
            const filterText = document.getElementById('manager-search-input').value.toLowerCase().trim();

            if (managerPaletteView === 'commands') {
                renderManagerCommandList(container, filterText);
                return;
            }
            
            // Bind drag events once
            if (!container.dataset.dragBound) {
                container.dataset.dragBound = 'true';
                container.ondragover = (e) => {
                    e.preventDefault();
                    const draggingCard = document.querySelector('.dragging');
                    if (!draggingCard) return;
                    
                    const afterElement = getDragAfterElement(container, e.clientY);
                    container.insertBefore(draggingCard, afterElement);
                };
            }
            
            const filtered = projects.filter(p => 
                p.name.toLowerCase().includes(filterText) || 
                p.path.toLowerCase().includes(filterText) ||
                (p.category && p.category.toLowerCase().includes(filterText))
            );

            // Sort: currently selected first, then other active (running) ones, then the rest
            filtered.sort((a, b) => {
                const aScore = a.name === activeProject ? 0 : a.is_active ? 1 : 2;
                const bScore = b.name === activeProject ? 0 : b.is_active ? 1 : 2;
                return aScore - bScore;
            });
            
            if (filtered.length === 0) {
                container.innerHTML = `
                    <div style="text-align: center; color: var(--text-secondary); padding: 30px 10px; font-size: 0.9rem;">
                        No workspaces found.
                    </div>
                `;
                return;
            }
            
            filtered.forEach((proj, idx) => {
                const card = document.createElement('div');
                card.className = `project-card manager-palette-row ${activeProject === proj.name ? 'active' : ''} ${proj.is_active ? 'running' : ''}`;
                card.style.cursor = 'grab';
                
                // Drag and drop reordering
                card.setAttribute('draggable', 'true');
                card.setAttribute('data-name', proj.name);
                
                card.ondragstart = (e) => {
                    setTimeout(() => card.classList.add('dragging'), 0);
                    e.dataTransfer.effectAllowed = 'move';
                };
                
                card.ondragend = () => {
                    card.classList.remove('dragging');
                    saveProjectsOrder('manager-project-list-container');
                    renderSidebar();
                    if (typeof handleSearch === 'function') handleSearch();
                };
                
                const isCardActive = activeProject === proj.name;
                if (proj.cardTheme) {
                    card.style.backgroundColor = proj.cardTheme.bgColor;
                    card.style.borderColor = isCardActive ? proj.cardTheme.accentColor : 'var(--border-color)';
                    card.style.setProperty('--card-accent-color', proj.cardTheme.accentColor);
                    
                    card.onmouseenter = () => {
                        card.style.borderColor = proj.cardTheme.accentColor;
                        card.style.backgroundColor = proj.cardTheme.bgColor === '#161c26'
                            ? '#1e2736'
                            : shadeColor(proj.cardTheme.bgColor, 15);
                        card.style.transform = 'translateY(-1px)';
                        card.style.boxShadow = `0 4px 12px rgba(0,0,0,0.3)`;
                        card.style.cursor = 'pointer';
                    };
                    card.onmouseleave = () => {
                        card.style.borderColor = isCardActive ? proj.cardTheme.accentColor : 'var(--border-color)';
                        card.style.backgroundColor = proj.cardTheme.bgColor;
                        card.style.transform = 'none';
                        card.style.boxShadow = 'none';
                    };
                } else {
                    card.onmouseenter = () => {
                        card.style.backgroundColor = 'var(--bg-card-hover)';
                        card.style.transform = 'translateY(-1px)';
                        card.style.cursor = 'pointer';
                    };
                    card.onmouseleave = () => {
                        card.style.backgroundColor = '';
                        card.style.transform = 'none';
                    };
                }
                
                // Clicking a card loads the project and closes manager modal
                card.onclick = () => {
                    selectProject(proj.name);
                    closeManagerModal();
                };
                
                // Title bar container inside card
                const titleContainer = document.createElement('div');
                titleContainer.className = 'project-title-container';
                titleContainer.style.display = 'flex';
                titleContainer.style.alignItems = 'center';
                titleContainer.style.justifyContent = 'flex-start';
                titleContainer.style.width = '100%';
                
                const leftSide = document.createElement('div');
                leftSide.style.display = 'flex';
                leftSide.style.alignItems = 'center';
                leftSide.style.gap = '6px';
                leftSide.style.minWidth = '0';
                leftSide.style.flex = '0 1 auto';
                
                // Use the same saved workspace icon and picker affordance as the sidebar.
                const managerTheme = applyCompactProjectThemeVars(card, proj.cardTheme);
                leftSide.appendChild(createWorkspaceIconTrigger(proj, managerTheme, 'manager'));
                
                const titleTextSpan = document.createElement('span');
                titleTextSpan.className = 'project-title-text';
                titleTextSpan.innerText = proj.name;
                titleTextSpan.style.fontWeight = '600';
                titleTextSpan.style.whiteSpace = 'nowrap';
                titleTextSpan.style.overflow = 'hidden';
                titleTextSpan.style.textOverflow = 'ellipsis';
                if (proj.cardTheme) {
                    titleTextSpan.style.color = proj.cardTheme.textColor;
                }
                leftSide.appendChild(titleTextSpan);
                
                if (proj.orderLocked) {
                    const lock = document.createElement('span');
                    lock.className = 'workspace-order-lock-icon';
                    lock.dataset.testid = 'workspace-order-lock-icon';
                    lock.title = 'Position locked';
                    lock.setAttribute('aria-label', 'Position locked');
                    lock.style.cssText = 'display:inline-flex;align-items:center;flex:none;color:var(--card-accent-color, var(--accent-color));opacity:.82;';
                    lock.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/></svg>';
                    leftSide.appendChild(lock);
                }
                
                titleContainer.appendChild(leftSide);
                
                // Category badge if present
                if (proj.category) {
                    const badge = document.createElement('span');
                    badge.className = 'category-badge';
                    badge.innerText = proj.category;
                    badge.style.marginLeft = '8px';
                    badge.style.flexShrink = '0';
                    titleContainer.appendChild(badge);
                }

                if (idx < 9) {
                    const shortcut = document.createElement('span');
                    shortcut.textContent = `⌘ ${idx + 1}`;
                    shortcut.style.cssText = 'margin-left:auto; padding-left:8px; color:#666; font-size:0.68rem; flex-shrink:0;';
                    titleContainer.appendChild(shortcut);
                }
                
                card.appendChild(titleContainer);
                
                // Path element
                const path = document.createElement('div');
                path.className = 'project-path';
                path.innerText = proj.path;
                path.style.fontSize = '0.72rem';
                path.style.marginTop = '4px';
                path.style.whiteSpace = 'nowrap';
                path.style.overflow = 'hidden';
                path.style.textOverflow = 'ellipsis';
                if (proj.cardTheme) {
                    path.style.color = proj.cardTheme.pathColor;
                }
                card.appendChild(path);
                
                // Repositioning and actions controls container (more compact)
                const controlsRow = document.createElement('div');
                controlsRow.className = 'manager-card-controls';
                controlsRow.style = 'display: flex; align-items: center; justify-content: flex-end; margin-top: 4px; border-top: 1px dashed var(--border-color); padding-top: 4px;';
                
                // Card Action Dots container
                const cardActions = document.createElement('div');
                cardActions.className = 'card-actions';
                cardActions.style = 'display: flex; gap: 6px;';

                // Pin Dot
                const pinDot = document.createElement('button');
                pinDot.className = `action-dot ${proj.pinned ? 'yellow' : 'grey'}`;
                pinDot.title = proj.pinned ? 'Unpin Workspace' : 'Pin Workspace';
                pinDot.onclick = (e) => {
                    e.stopPropagation();
                    togglePinProject(proj);
                    setTimeout(renderManagerModalList, 50);
                };
                cardActions.appendChild(pinDot);
                
                // Customize Dot
                const customizeDot = document.createElement('button');
                customizeDot.className = 'action-dot blue';
                customizeDot.title = 'Customize Style & Theme';
                customizeDot.onclick = (e) => {
                    e.stopPropagation();
                    contextProject = proj;
                    openThemeModal();
                };
                cardActions.appendChild(customizeDot);
                
                // Stop Dot
                if (proj.is_active) {
                    const stopDot = document.createElement('button');
                    stopDot.className = 'action-dot orange';
                    stopDot.title = 'Stop/Kill Terminal Session';
                    stopDot.onclick = (e) => {
                        e.stopPropagation();
                        stopProjectSession(proj.name);
                        setTimeout(renderManagerModalList, 50);
                    };
                    cardActions.appendChild(stopDot);
                }
                
                // Delete Dot
                const deleteDot = document.createElement('button');
                deleteDot.className = 'action-dot red';
                deleteDot.title = 'Remove Workspace';
                deleteDot.onclick = (e) => {
                    e.stopPropagation();
                    deleteProject(proj.name);
                    setTimeout(renderManagerModalList, 50);
                };
                cardActions.appendChild(deleteDot);
                
                controlsRow.appendChild(cardActions);
                card.appendChild(controlsRow);
                container.appendChild(card);
            });
        }
        
        function openManagerModal() {
            managerPaletteView = 'projects';
            managerPaletteIndex = -1;
            document.getElementById('manager-search-input').value = '';
            setManagerPaletteView('projects');
            renderManagerModalList();
            document.getElementById('manager-modal').classList.add('show');
            setTimeout(() => {
                document.getElementById('manager-search-input')?.focus();
            }, 150);
        }
        
        function closeManagerModal() {
            document.getElementById('manager-modal').classList.remove('show');
        }

        function updateManagerPaletteSelection() {
            const rows = Array.from(document.querySelectorAll('#manager-project-list-container .manager-palette-row'));
            rows.forEach((row, index) => {
                const selected = index === managerPaletteIndex;
                row.classList.toggle('keyboard-active', selected);
                row.style.background = selected ? 'var(--bg-card-hover)' : 'transparent';
                row.style.borderColor = selected ? 'var(--accent-color)' : 'transparent';
                if (selected) row.scrollIntoView({ block: 'nearest' });
            });
        }
        
        function moveProjectPosition(projName, direction) {
            const index = projects.findIndex(p => p.name === projName);
            if (index === -1) return;
            const targetIndex = index + direction;
            if (targetIndex < 0 || targetIndex >= projects.length) return;
            
            // Swap in projects array
            const temp = projects[index];
            projects[index] = projects[targetIndex];
            projects[targetIndex] = temp;
            
            // Sync local storage custom order index array
            const newNames = projects.map(p => p.name);
            localStorage.setItem('workspaces-order', JSON.stringify(newNames));
            
            // Call backend API to persist reordered list
            fetch('/api/projects/reorder', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ names: newNames })
            }).catch(err => console.error("Failed to save reordered list:", err));
            
            // Re-render
            renderManagerModalList();
            renderSidebar();
            if (typeof handleSearch === 'function') handleSearch();
        }

        // ─── Git Commit & Push Modal ───────────────────────────────────────────────

        function toggleGitRescue() {
            const modal = document.getElementById('git-rescue-window-modal');
            if (modal && modal.classList.contains('show')) {
                closeGitSubModal('rescue');
            } else {
                openGitSubModal('rescue');
            }
        }

        function _gitSubModalId(name) {
            return {
                commit: 'git-commit-window-modal',
                branches: 'git-branches-window-modal',
                graph: 'git-graph-window-modal',
                stash: 'git-stash-window-modal',
                rescue: 'git-rescue-window-modal'
            }[name] || '';
        }

        function openGitSubModal(name) {
            const id = _gitSubModalId(name);
            const modal = id ? document.getElementById(id) : null;
            if (!modal) return;
            // Close any other open git sub-modal so windows stay focused and clean
            closeAllGitSubModals();
            modal.classList.add('show');
            if (name === 'commit') {
                populateGitAIModelDropdown();
                const msgEl = document.getElementById('git-commit-msg');
                if (msgEl) setTimeout(() => msgEl.focus(), 40);
            } else if (name === 'branches') {
                branchPanelOpen = true;
                loadBranches();
            } else if (name === 'graph') {
                graphPanelOpen = true;
                loadGitGraph();
            } else if (name === 'stash') {
                stashPanelOpen = true;
                loadStashes();
            }
        }

        function closeGitSubModal(name) {
            const id = _gitSubModalId(name);
            const modal = id ? document.getElementById(id) : null;
            if (modal) modal.classList.remove('show');
            if (name === 'branches') branchPanelOpen = false;
            else if (name === 'graph') graphPanelOpen = false;
            else if (name === 'stash') stashPanelOpen = false;
        }

        function closeAllGitSubModals() {
            ['commit', 'branches', 'graph', 'stash', 'rescue'].forEach(closeGitSubModal);
        }

        function getOpenGitSubModalName() {
            for (const name of ['commit', 'branches', 'graph', 'stash', 'rescue']) {
                const modal = document.getElementById(_gitSubModalId(name));
                if (modal && modal.classList.contains('show')) return name;
            }
            return null;
        }

        function _setGitHubStatus(text, color = 'var(--text-secondary)') {
            const hubEl = document.getElementById('git-hub-status-msg');
            if (hubEl) {
                hubEl.style.color = color;
                hubEl.innerText = text || '';
            }
        }

        async function copyGitRescueOutput() {
            const output = document.getElementById('git-rescue-output');
            const button = document.getElementById('git-rescue-copy');
            const text = output?.textContent || '';
            if (!text || !button) return;
            const originalTitle = button.title;
            const legacyCopy = () => {
                const temporary = document.createElement('textarea');
                temporary.value = text;
                temporary.style.position = 'fixed';
                temporary.style.opacity = '0';
                document.body.appendChild(temporary);
                temporary.select();
                const copied = document.execCommand('copy');
                temporary.remove();
                return copied;
            };
            try {
                if (navigator.clipboard?.writeText) {
                    try {
                        await navigator.clipboard.writeText(text);
                    } catch (clipboardError) {
                        if (!legacyCopy()) throw clipboardError;
                    }
                } else {
                    if (!legacyCopy()) throw new Error('Clipboard access is unavailable.');
                }
                button.title = 'Copied health report';
                button.setAttribute('aria-label', 'Copied health report');
                button.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4 4L19 6"/></svg>';
                setTimeout(() => {
                    button.title = originalTitle;
                    button.setAttribute('aria-label', originalTitle);
                    button.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>';
                }, 1500);
            } catch (error) {
                console.error('Failed to copy Git health report:', error);
            }
        }

        async function runGitRescue(action) {
            if (!activeProject) return;
            const output = document.getElementById('git-rescue-output');
            let confirmAction = false;
            if (action === 'rebuild-index') {
                confirmAction = confirm('Rebuild the corrupt Git index from HEAD? The damaged index will be backed up and working files will stay untouched. Staged changes recorded only in that index may be lost.');
                if (!confirmAction) return;
            } else if (action === 'restore-config') {
                confirmAction = confirm('Back up the invalid .git/config and replace it with safe defaults? A NUL-corrupt FETCH_HEAD will also be backed up and removed. Commits and working files are preserved, but you may need to re-add the repository remote URL.');
                if (!confirmAction) return;
            } else if (action === 'move-locks') {
                confirmAction = confirm('Move Git .lock files into a recoverable backup folder? This only proceeds when no git.exe process is running.');
                if (!confirmAction) return;
            } else if (action === 'repair-origin-refs') {
                confirmAction = confirm('Back up and remove only invalid refs under refs/remotes/origin, then fetch origin and refresh origin/HEAD? This does not delete dangling commits or change working files. It requires a configured, reachable origin remote.');
                if (!confirmAction) return;
            }
            const result = document.getElementById('git-rescue-result');
            if (result) result.style.display = 'block';
            if (output) output.textContent = action === 'inspect' ? 'Checking repository health…' : 'Preparing rescue action…';
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/rescue`, {
                    method: action === 'inspect' ? 'GET' : 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: action === 'inspect' ? undefined : JSON.stringify({ action, confirm: confirmAction })
                });
                const data = await response.json();
                if (!response.ok || data.error) throw new Error(data.error || 'Git rescue failed.');
                if (action === 'inspect') {
                    const suggestions = document.getElementById('git-rescue-suggestions');
                    if (suggestions) {
                        const details = data.fsck || '';
                        const hasInvalidOriginRefs = /(?:refs\/remotes\/origin\/|badRefContent|invalid sha1 pointer)/i.test(details);
                        const actions = [];
                        if (data.config !== 'valid') actions.push(['restore-config', 'Restore corrupt config']);
                        if (data.index !== 'valid') actions.push(['rebuild-index', 'Rebuild corrupt index']);
                        if (data.locks?.length) actions.push(['move-locks', 'Move stale locks']);
                        if (hasInvalidOriginRefs) actions.push(['repair-origin-refs', 'Repair origin refs']);
                        suggestions.innerHTML = actions.length
                            ? `<span style="width:100%;color:var(--text-secondary);font-size:0.7rem;">Suggested actions for these findings:</span>${actions.map(([repair, label]) => `<button type="button" data-rescue-action="${repair}" onclick="runGitRescue('${repair}')" style="padding:5px 9px;border:1px solid rgba(251,191,36,0.35);border-radius:5px;background:rgba(251,191,36,0.08);color:#fbbf24;cursor:pointer;font:inherit;font-size:0.72rem;">${label}</button>`).join('')}`
                            : '<span style="color:var(--text-secondary);font-size:0.7rem;">No matching automatic repair was found. Review the report for details.</span>';
                        suggestions.style.display = 'flex';
                    }
                    const lines = [
                        `Repository: ${data.repo}`, `Branch: ${data.branch}`, `HEAD: ${data.head}`, `Config: ${data.config || 'unknown'}`, `Index: ${data.index}`,
                        `Lock files: ${data.locks.length ? data.locks.join(', ') : 'none'}`,
                        `Interrupted operations: ${data.interrupted.length ? data.interrupted.join(', ') : 'none'}`,
                        `Working tree: ${data.status || 'clean'}`,
                        `Object database: ${data.fsck_ok ? 'healthy' : 'issues found'}`,
                        data.fsck ? `fsck details:\n${data.fsck}` : ''
                    ].filter(Boolean);
                    output.textContent = lines.join('\n');
                } else {
                    output.textContent = `${data.message}${data.backup ? `\nBackup: ${data.backup}` : ''}${data.locks?.length ? `\nMoved: ${data.locks.join(', ')}` : ''}`;
                    await openGitCommitModal();
                }
            } catch (error) {
                if (output) output.textContent = `Rescue failed: ${error.message}`;
            }
        }

        async function openGitCommitModal(directToCommit = false) {
            if (!activeProject) return;
            await gitExcludeLoadPatterns();
            const modal = document.getElementById('git-modal');
            const branchEl = document.getElementById('git-modal-branch');
            const subtitleEl = document.getElementById('git-modal-subtitle');
            const commitSubEl = document.getElementById('git-commit-window-subtitle');
            const commitBadge = document.getElementById('git-commit-tile-badge');
            const filesEl = document.getElementById('git-changed-files');
            const msgEl = document.getElementById('git-commit-msg');
            const statusEl = document.getElementById('git-status-msg');
            const filterEl = document.getElementById('git-commit-filter-input');
            const btn = document.getElementById('git-commit-btn');

            // Ensure sub-windows start closed when opening the hub
            closeAllGitSubModals();

            // Restore saved graph limit
            const limitSel = document.getElementById('graph-limit-select');
            if (limitSel) {
                const savedLimit = localStorage.getItem('graph-limit') || '50';
                const allowedLimits = Array.from(limitSel.options, option => option.value);
                limitSel.value = allowedLimits.includes(savedLimit) ? savedLimit : '50';
                localStorage.setItem('graph-limit', limitSel.value);
            }

            // Reset commit window state
            if (msgEl) msgEl.value = '';
            if (statusEl) { statusEl.innerText = ''; statusEl.style.color = 'var(--text-secondary)'; }
            _setGitHubStatus('');
            if (filterEl) filterEl.value = '';
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="4"/><line x1="1.05" y1="12" x2="7" y2="12"/><line x1="17.01" y1="12" x2="22.96" y2="12"/></svg> Commit`;
            }
            populateGitAIModelDropdown();
            if (filesEl) filesEl.innerHTML = '<div style="padding: 10px 14px; color: var(--text-secondary); font-size: 0.8rem;">Loading changed files...</div>';
            if (subtitleEl) subtitleEl.innerText = 'Checking changes...';
            if (commitSubEl) commitSubEl.innerText = '';
            if (commitBadge) { commitBadge.style.display = 'none'; commitBadge.innerText = '0'; }

            const branchStatusMsg = document.getElementById('branch-status-msg');
            if (branchStatusMsg) branchStatusMsg.innerText = '';
            const stashStatusMsg = document.getElementById('stash-status-msg');
            if (stashStatusMsg) stashStatusMsg.innerText = '';

            // Set branch from status bar
            const gitBranchEl = document.getElementById('monitor-git-branch');
            if (branchEl && gitBranchEl) branchEl.innerText = gitBranchEl.innerText || 'main';

            // Show hub modal or go straight to commit sub-window
            if (directToCommit) {
                if (modal) modal.classList.remove('show');
                openGitSubModal('commit');
            } else {
                modal.classList.add('show');
                pastCommitsOpen = true;
                refreshPastCommits();
            }

            // Hide init banner initially
            const initBanner = document.getElementById('git-init-banner');
            if (initBanner) initBanner.style.display = 'none';

            // Hide case-rename banner initially, then check async
            const caseBanner = document.getElementById('git-case-rename-banner');
            if (caseBanner) caseBanner.style.display = 'none';
            checkGitCaseRenames();

            // Fetch changed files in the background to populate badge & Commit window
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/files`);
                if (res.ok) {
                    const data = await res.json();
                    const files = data.files || [];
                    if (files.length === 0) {
                        if (filesEl) filesEl.innerHTML = '<div style="padding: 10px 14px; color: var(--text-secondary); font-size: 0.8rem; font-style: italic;">No changed files in this workspace folder.</div>';
                        if (subtitleEl) subtitleEl.innerText = 'Clean';
                        if (commitSubEl) commitSubEl.innerText = 'No changes to commit';
                        if (commitBadge) commitBadge.style.display = 'none';
                    } else {
                        const summaryText = `${files.length} file${files.length !== 1 ? 's' : ''} changed`;
                        if (subtitleEl) subtitleEl.innerText = summaryText;
                        if (commitSubEl) commitSubEl.innerText = summaryText;
                        if (commitBadge) {
                            commitBadge.innerText = String(files.length);
                            commitBadge.style.display = 'inline-flex';
                        }
                        // Track checked state — all checked by default, excluded patterns start unchecked
                        const _excludePatterns = gitExcludeGetPatterns();
                        window._gitCheckedFiles = new Set(
                            files.filter(f => !gitExcludeMatches(f.path, _excludePatterns)).map(f => f.path)
                        );
                        const _checkedCount = window._gitCheckedFiles.size;

                        const allCheckId = 'git-files-check-all';
                        if (filesEl) {
                            filesEl.innerHTML = `
                                <div id="git-file-selection-header" data-testid="git-file-selection-header" style="position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:10px;padding:5px 14px;border-bottom:1px solid var(--border-color);background:var(--bg-sidebar);">
                                    <input type="checkbox" id="${allCheckId}" ${_checkedCount === files.length ? 'checked' : ''} title="Select / deselect all"
                                        style="width:13px;height:13px;accent-color:var(--accent-color);cursor:pointer;flex-shrink:0;"
                                        onchange="gitToggleAllFiles(this.checked)">
                                    <span id="git-files-selection-summary" style="font-size:0.72rem;color:var(--text-muted);user-select:none;display:flex;align-items:center;gap:8px;">
                                        <span id="git-files-checked-count" style="color:var(--text-primary);font-weight:700;">${_checkedCount} / ${files.length}</span><span>selected</span>
                                        <span id="git-files-selected-size" style="padding:2px 7px;border-radius:10px;background:rgba(34,197,94,.12);color:#4ade80;font-weight:600;">${gitFormatBytes(files.filter(f => window._gitCheckedFiles.has(f.path)).reduce((sum, f) => sum + (f.size || 0), 0))}</span>
                                        ${files.some(f => f.binary) ? '<span id="git-binary-warning" role="img" aria-label="Binary file detected" title="At least one changed file appears to be binary" style="width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;color:#fb7185;cursor:help;"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m10.3 3.9-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.1l-8-14a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/></svg></span>' : ''}
                                    </span>
                                </div>
                                ${files.map(f => `
                                <div class="git-file-row" data-testid="git-file-row" data-size="${f.size || 0}" data-binary="${f.binary ? 'true' : 'false'}" style="display:flex; align-items:center; gap:10px; padding: 6px 14px; border-bottom: 1px solid var(--border-color); font-family: 'Fira Code', monospace; font-size: 0.78rem;">
                                    <input type="checkbox" class="git-file-check" data-path="${f.path.replace(/"/g,'&quot;')}" ${window._gitCheckedFiles.has(f.path) ? 'checked' : ''}
                                        style="width:13px;height:13px;accent-color:var(--accent-color);cursor:pointer;flex-shrink:0;"
                                        onchange="gitFileCheckChanged()">
                                    <span style="color:${f.color}; font-weight:600; min-width:90px; font-size:0.7rem; text-transform:uppercase;">${f.label}</span>
                                    <span style="color: var(--text-primary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1;">${escapeHtml(f.path)}</span>
                                    <span class="git-file-size" title="${f.binary ? 'Binary file detected; size is based on current working copy' : 'Approximate current file size; Git compression and deltas can change actual transfer size'}" style="flex-shrink:0;padding:2px 6px;border-radius:9px;font-size:.66rem;font-family:inherit;${gitSizeBadgeStyle(f.size || 0, !!f.binary)}">${f.binary ? 'BINARY · ' : ''}${gitFormatBytes(f.size || 0)}</span>
                                </div>
                                `).join('')}
                            `;
                        }
                        // Set indeterminate state on select-all if partial
                        const allCbEl = document.getElementById(allCheckId);
                        if (allCbEl && _checkedCount > 0 && _checkedCount < files.length) allCbEl.indeterminate = true;
                    }
                } else {
                    const errData = await res.json().catch(() => ({}));
                    if (res.status === 400 && errData.error === 'Not a git repository') {
                        _showGitInitBanner();
                    } else if (errData.repositoryDetected) {
                        if (subtitleEl) subtitleEl.innerText = 'Metadata error';
                        if (filesEl) filesEl.innerHTML = `<div style="padding:10px 14px;color:#f87171;font-size:.8rem;">Git found repository metadata but cannot read it. Use Rescue to inspect and repair it.<div style="margin-top:5px;color:var(--text-muted);font-size:.7rem;">${escapeHtml(errData.error || '')}</div></div>`;
                        const rescueResult = document.getElementById('git-rescue-result');
                        if (rescueResult) rescueResult.style.display = 'block';
                        const rescueOutput = document.getElementById('git-rescue-output');
                        if (rescueOutput) {
                            rescueOutput.textContent = `Repository metadata detected, but Git cannot read it.\n${errData.error || ''}\n\nRun Check health, then Restore corrupt config if the config is invalid.`;
                        }
                        openGitSubModal('rescue');
                    } else {
                        if (subtitleEl) subtitleEl.innerText = 'Status unavailable';
                        if (filesEl) filesEl.innerHTML = '<div style="padding: 10px 14px; color: #ef4444; font-size: 0.8rem;">Failed to load changed files.</div>';
                    }
                }
            } catch (e) {
                if (subtitleEl) subtitleEl.innerText = 'Error';
                if (filesEl) filesEl.innerHTML = '<div style="padding: 10px 14px; color: #ef4444; font-size: 0.8rem;">Error loading files.</div>';
            }
        }

        function _showGitInitBanner() {
            // Close the git modal and open the standalone init modal instead
            const gitModal = document.getElementById('git-modal');
            if (gitModal) gitModal.classList.remove('show');
            const initModal = document.getElementById('git-init-modal');
            if (initModal) initModal.classList.add('show');
            // Pre-fill repo name from project name (slugified)
            const repoInput = document.getElementById('git-init-reponame');
            if (repoInput && !repoInput.value) {
                repoInput.value = activeProject.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
            }
            // Reset status
            const statusEl = document.getElementById('git-init-status');
            if (statusEl) statusEl.innerHTML = '';
            const btn = document.getElementById('git-init-btn');
            if (btn) { btn.disabled = false; btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><line x1="1.05" y1="12" x2="7" y2="12"/><line x1="17.01" y1="12" x2="22.96" y2="12"/></svg> Initialize`; }
            // Reset gitignore pre-init section
            const gitignoreStatus = document.getElementById('git-init-gitignore-status');
            if (gitignoreStatus) { gitignoreStatus.style.color = 'var(--text-muted)'; gitignoreStatus.textContent = ''; gitignoreStatus.style.display = 'none'; }
            const gitignoreBtn = document.getElementById('git-init-gitignore-btn');
            if (gitignoreBtn) { gitignoreBtn.disabled = false; const ico = document.getElementById('git-init-gitignore-icon'); if (ico) ico.textContent = '✨'; }
        }

        function closeGitInitModal() {
            const initModal = document.getElementById('git-init-modal');
            if (initModal) initModal.classList.remove('show');
        }

        async function initGitRepo() {
            if (!activeProject) return;
            const btn      = document.getElementById('git-init-btn');
            const statusEl = document.getElementById('git-init-status');
            const username = document.getElementById('git-init-username').value.trim();
            const repoName = document.getElementById('git-init-reponame').value.trim();
            const branch   = document.getElementById('git-init-branch').value.trim() || 'main';

            btn.disabled = true;
            btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="animation:spin 1s linear infinite"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg> Initializing…`;
            statusEl.innerText = '';
            statusEl.style.color = 'var(--text-secondary)';

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/init`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ github_username: username, repo_name: repoName, branch, make_initial_commit: true })
                });
                const data = await res.json();
                if (!res.ok) {
                    statusEl.style.color = '#ef4444';
                    statusEl.innerText = data.error || 'Initialization failed.';
                    btn.disabled = false;
                    btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><line x1="1.05" y1="12" x2="7" y2="12"/><line x1="17.01" y1="12" x2="22.96" y2="12"/></svg> Initialize`;
                    return;
                }

                if (data.remote_url) {
                    const initializedProject = projects.find(project => project.name === activeProject);
                    if (initializedProject) {
                        initializedProject.gitRemote = data.remote_url;
                        if (contextProject && contextProject.name === activeProject) contextProject.gitRemote = data.remote_url;
                        const remoteField = document.getElementById('theme-proj-git-remote');
                        if (remoteField) remoteField.value = data.remote_url;
                        const gitSyncButton = document.getElementById('workspace-git-sync-btn');
                        if (gitSyncButton) {
                            gitSyncButton.disabled = false;
                            gitSyncButton.title = 'Fetch remote changes, or clone if the workspace folder is missing';
                        }
                        handleSearch();
                    }
                }

                // Show step results
                const steps = data.steps || [];
                const pushFailed = data.push_failed;

                statusEl.innerHTML = steps.map(s =>
                    `<div style="color:${s.startsWith('⚠') ? '#fbbf24' : '#34d399'};margin-bottom:1px;">${s}</div>`
                ).join('');

                if (pushFailed && username && repoName) {
                    // Show create-on-github + push retry UI
                    const githubUrl = `https://github.com/new?name=${encodeURIComponent(repoName)}&description=&visibility=public`;
                    statusEl.innerHTML += `
                        <div style="margin-top:10px;display:flex;flex-direction:column;gap:6px;">
                            <div style="font-size:0.72rem;color:var(--text-muted);">Create the repo on GitHub first, then push:</div>
                            <div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap;">
                                <a href="${githubUrl}" target="_blank"
                                    style="padding:5px 12px;background:rgba(99,102,241,0.15);border:1px solid rgba(99,102,241,0.45);border-radius:6px;color:#a5b4fc;font-size:0.78rem;font-weight:600;text-decoration:none;display:inline-flex;align-items:center;gap:5px;"
                                    onmouseenter="this.style.background='rgba(99,102,241,0.28)'"
                                    onmouseleave="this.style.background='rgba(99,102,241,0.15)'">
                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.3 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.509 11.509 0 0 1 12 5.803c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.929.43.372.823 1.102.823 2.222v3.293c0 .322.218.694.825.576C20.565 21.795 24 17.295 24 12c0-6.63-5.37-12-12-12z"/></svg>
                                    Create on GitHub
                                </a>
                                <button id="git-push-retry-btn" onclick="retryGitPush('${branch}')"
                                    style="padding:5px 12px;background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.4);border-radius:6px;color:#34d399;font-size:0.78rem;font-weight:600;cursor:pointer;transition:all 0.2s;"
                                    onmouseenter="this.style.background='rgba(16,185,129,0.22)'"
                                    onmouseleave="this.style.background='rgba(16,185,129,0.12)'">
                                    Push now
                                </button>
                            </div>
                        </div>`;
                    btn.disabled = false;
                    btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><line x1="1.05" y1="12" x2="7" y2="12"/><line x1="17.01" y1="12" x2="22.96" y2="12"/></svg> Initialize`;
                } else {
                    // All good — close init modal and open git modal
                    setTimeout(() => {
                        closeGitInitModal();
                        openGitCommitModal();
                    }, 1800);
                }

            } catch (err) {
                statusEl.style.color = '#ef4444';
                statusEl.innerText = err.message;
                btn.disabled = false;
                btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><line x1="1.05" y1="12" x2="7" y2="12"/><line x1="17.01" y1="12" x2="22.96" y2="12"/></svg> Initialize`;
            }
        }

        async function retryGitPush(branch) {
            if (!activeProject) return;
            const btn = document.getElementById('git-push-retry-btn');
            if (btn) { btn.disabled = true; btn.textContent = 'Pushing…'; }
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/push-init`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ branch })
                });
                const data = await res.json();
                if (data.ok) {
                    if (btn) { btn.textContent = '✓ Pushed!'; btn.style.color = '#34d399'; btn.style.borderColor = 'rgba(52,211,153,0.5)'; }
                    setTimeout(() => {
                        closeGitInitModal();
                        openGitCommitModal();
                    }, 1000);
                } else {
                    if (btn) { btn.disabled = false; btn.textContent = 'Push now'; }
                    const statusEl = document.getElementById('git-init-status');
                    if (statusEl) {
                        const errDiv = document.createElement('div');
                        errDiv.style.cssText = 'color:#ef4444;font-size:0.72rem;margin-top:5px;';
                        errDiv.textContent = data.error || data.output || 'Push failed.';
                        statusEl.appendChild(errDiv);
                    }
                }
            } catch (e) {
                if (btn) { btn.disabled = false; btn.textContent = 'Push now'; }
            }
        }

        // ── Git Case-Rename Detection ─────────────────────────────────────────
        async function checkGitCaseRenames() {
            if (!activeProject) return;
            const banner = document.getElementById('git-case-rename-banner');
            const details = document.getElementById('git-case-rename-details');
            const btn = document.getElementById('git-case-rename-fix-btn');
            if (!banner || !details || !btn) return;

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/ignorecase-check`);
                if (res.ok) {
                    const data = await res.json();
                    if (data.ignorecase && data.renames && data.renames.length > 0) {
                        // Show warning with detected renames
                        const renameList = data.renames.map(r => `<b>${r.old}</b> → <b>${r.new}</b>`).join(', ');
                        details.innerHTML = `Git is ignoring case-only renames: ${renameList}. Click Fix Now to resolve.`;
                        banner.style.display = 'block';
                    } else if (data.ignorecase) {
                        // ignoreCase=true but no renames detected yet
                        details.innerHTML = 'Git is configured to ignore case. If you renamed folders/files by case only, changes won\'t appear. Click Fix Now to enable case-sensitive tracking.';
                        banner.style.display = 'block';
                    } else {
                        // ignoreCase=false, all good
                        banner.style.display = 'none';
                    }
                } else {
                    banner.style.display = 'none';
                }
            } catch (e) {
                banner.style.display = 'none';
            }
        }

        async function fixGitCaseRenames() {
            if (!activeProject) return;
            const btn = document.getElementById('git-case-rename-fix-btn');
            const banner = document.getElementById('git-case-rename-banner');
            const details = document.getElementById('git-case-rename-details');
            if (!btn || !banner || !details) return;

            const originalHTML = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10" opacity="0.25"/><path d="M12 2 a10 10 0 0 1 10 10" stroke-linecap="round"><animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="1s" repeatCount="indefinite"/></path></svg> Fixing...';

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/fix-case-renames`, { method: 'POST' });
                if (res.ok) {
                    const data = await res.json();
                    if (data.success) {
                        details.innerHTML = `<span style="color:#10b981;">✓ Fixed!</span> ${data.message}`;
                        setTimeout(() => {
                            banner.style.display = 'none';
                            // Refresh git files list
                            openGitCommitModal();
                        }, 1500);
                    } else {
                        details.innerHTML = `<span style="color:#ef4444;">Error:</span> ${data.error || 'Unknown error'}`;
                        btn.disabled = false;
                        btn.innerHTML = originalHTML;
                    }
                } else {
                    const err = await res.json().catch(() => ({}));
                    details.innerHTML = `<span style="color:#ef4444;">Error:</span> ${err.error || 'Failed to fix'}`;
                    btn.disabled = false;
                    btn.innerHTML = originalHTML;
                }
            } catch (e) {
                details.innerHTML = `<span style="color:#ef4444;">Error:</span> ${e.message}`;
                btn.disabled = false;
                btn.innerHTML = originalHTML;
            }
        }

        // ── Git Auto-Exclude Patterns ─────────────────────────────────────────
        let _gitExcludePatterns = [];

        async function gitExcludeLoadPatterns() {
            try {
                const res = await fetch('/api/git-exclude-patterns');
                if (res.ok) _gitExcludePatterns = await res.json();
            } catch {}
        }

        async function gitExcludeSavePatterns(list) {
            _gitExcludePatterns = list;
            try {
                await fetch('/api/git-exclude-patterns', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(list)
                });
            } catch {}
        }

        function gitExcludeGetPatterns() {
            return _gitExcludePatterns;
        }

        function gitExcludeMatches(filePath, patterns) {
            const name = filePath.replace(/\\/g, '/').split('/').pop();
            return patterns.some(pat => {
                pat = pat.trim();
                if (!pat) return false;
                if (pat.startsWith('*.')) {
                    return name.endsWith(pat.slice(1));  // *.json → .json
                }
                return name === pat || filePath.endsWith(pat);
            });
        }

        function renderGitExcludeList() {
            const list = gitExcludeGetPatterns();
            const el = document.getElementById('git-exclude-list');
            if (!el) return;
            if (list.length === 0) {
                el.innerHTML = '<div style="font-size:0.72rem;color:var(--text-muted);padding:2px 0;">No patterns yet.</div>';
                return;
            }
            el.innerHTML = list.map((p, i) => `
                <div style="display:flex;align-items:center;gap:6px;padding:3px 6px;background:var(--bg-main);border-radius:5px;border:1px solid var(--border-color);">
                    <span style="flex:1;font-size:0.75rem;font-family:'JetBrainsMono NFP','JetBrains Mono','Fira Code',monospace;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${p}</span>
                    <button onclick="removeGitExcludePattern(${i})" style="background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:0.75rem;padding:1px 3px;border-radius:3px;line-height:1;flex-shrink:0;" onmouseenter="this.style.color='#f87171'" onmouseleave="this.style.color='var(--text-muted)'">✕</button>
                </div>
            `).join('');
        }

        async function addGitExcludePattern() {
            const input = document.getElementById('git-exclude-input');
            const val = (input.value || '').trim();
            if (!val) return;
            const list = [...gitExcludeGetPatterns()];
            if (!list.includes(val)) {
                list.push(val);
                await gitExcludeSavePatterns(list);
            }
            input.value = '';
            renderGitExcludeList();
        }

        async function removeGitExcludePattern(idx) {
            const list = [...gitExcludeGetPatterns()];
            list.splice(idx, 1);
            await gitExcludeSavePatterns(list);
            renderGitExcludeList();
        }

        function toggleGitExcludePopover(e) {
            e && e.stopPropagation();
            const pop = document.getElementById('git-exclude-popover');
            if (!pop) return;
            const isOpen = pop.style.display === 'flex';
            pop.style.display = isOpen ? 'none' : 'flex';
            if (!isOpen) {
                renderGitExcludeList();
                setTimeout(() => document.getElementById('git-exclude-input')?.focus(), 50);
            }
        }

        // Close exclude popover on outside click
        document.addEventListener('click', (e) => {
            const pop = document.getElementById('git-exclude-popover');
            const btn = document.getElementById('git-exclude-btn');
            if (pop && pop.style.display === 'flex' && !pop.contains(e.target) && e.target !== btn && !btn?.contains(e.target)) {
                pop.style.display = 'none';
            }
        });

        function gitFormatBytes(bytes) {
            if (!bytes) return '0 B';
            const units = ['B', 'KB', 'MB', 'GB'];
            const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
            const amount = bytes / (1024 ** index);
            return `${amount >= 10 || index === 0 ? Math.round(amount) : amount.toFixed(1)} ${units[index]}`;
        }

        function gitSizeBadgeStyle(bytes, binary) {
            const color = binary || bytes >= 10 * 1024 * 1024 ? ['#f87171', 'rgba(239,68,68,.14)']
                : bytes >= 1024 * 1024 ? ['#fb923c', 'rgba(249,115,22,.14)']
                : bytes >= 100 * 1024 ? ['#fbbf24', 'rgba(245,158,11,.13)']
                : ['#4ade80', 'rgba(34,197,94,.12)'];
            return `color:${color[0]};background:${color[1]};`;
        }

        function gitToggleAllFiles(checked) {
            document.querySelectorAll('.git-file-check').forEach(cb => {
                cb.checked = checked;
            });
            gitFileCheckChanged();
        }

        function gitFileCheckChanged() {
            const all = [...document.querySelectorAll('.git-file-check')];
            const checked = all.filter(cb => cb.checked);
            window._gitCheckedFiles = new Set(checked.map(cb => cb.dataset.path));
            // Update counter
            const counter = document.getElementById('git-files-checked-count');
            if (counter) counter.textContent = `${checked.length} / ${all.length}`;
            const selectedBytes = checked.reduce((sum, cb) => sum + (Number(cb.closest('.git-file-row')?.dataset.size) || 0), 0);
            const sizeEl = document.getElementById('git-files-selected-size');
            if (sizeEl) sizeEl.textContent = gitFormatBytes(selectedBytes);
            // Update select-all checkbox state
            const allCb = document.getElementById('git-files-check-all');
            if (allCb) {
                allCb.checked = checked.length === all.length;
                allCb.indeterminate = checked.length > 0 && checked.length < all.length;
            }
        }

        function getGitSelectedFiles() {
            return window._gitCheckedFiles ? [...window._gitCheckedFiles] : [];
        }

        function closeGitModal() {
            closeAllGitSubModals();
            const gitModal = document.getElementById('git-modal');
            if (gitModal) gitModal.classList.remove('show');
        }

