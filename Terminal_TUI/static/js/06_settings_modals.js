        function openAssignOrphanedBookmark(index) {
            const bookmark = orphanedBookmarks[index];
            if (!bookmark) return;
            const overlay = document.createElement('div');
            overlay.style.cssText = 'position:fixed; inset:0; z-index:10000; display:flex; align-items:center; justify-content:center; background:rgba(0,0,0,0.62); padding:16px;';
            const panel = document.createElement('div');
            panel.style.cssText = 'width:min(420px,100%); padding:18px; border:1px solid var(--border-color); border-radius:10px; background:var(--bg-sidebar); color:var(--text-primary); box-shadow:0 16px 40px rgba(0,0,0,0.45);';
            const title = document.createElement('div');
            title.textContent = `Assign “${bookmark.name || bookmark.command}”`;
            title.style.cssText = 'font-size:1rem; font-weight:600; margin-bottom:6px;';
            const detail = document.createElement('div');
            detail.textContent = bookmark.command || '';
            detail.style.cssText = 'font:0.75rem monospace; color:var(--text-secondary); overflow-wrap:anywhere; margin-bottom:14px;';
            const select = document.createElement('select');
            select.style.cssText = 'width:100%; padding:9px; margin-bottom:16px; border-radius:6px; border:1px solid #475569; background-color:#111827; color:#f1f5f9; color-scheme:dark;';
            projects.forEach(project => {
                const option = document.createElement('option');
                option.value = project.name;
                option.textContent = project.name;
                option.style.cssText = 'background-color:#111827; color:#f1f5f9;';
                select.appendChild(option);
            });
            const actions = document.createElement('div');
            actions.style.cssText = 'display:flex; justify-content:flex-end; gap:8px;';
            const cancel = document.createElement('button');
            cancel.type = 'button';
            cancel.textContent = 'Cancel';
            cancel.style.cssText = 'padding:7px 12px; border:1px solid var(--border-color); border-radius:6px; background:transparent; color:var(--text-primary); cursor:pointer;';
            cancel.onclick = () => overlay.remove();
            const confirm = document.createElement('button');
            confirm.type = 'button';
            confirm.textContent = 'Assign';
            confirm.disabled = projects.length === 0;
            confirm.style.cssText = 'padding:7px 12px; border:0; border-radius:6px; background:var(--accent-color); color:white; cursor:pointer;';
            confirm.onclick = async () => {
                if (select.value) await assignOrphanedBookmark(index, select.value, overlay);
            };
            actions.append(cancel, confirm);
            panel.append(title, detail, select, actions);
            overlay.appendChild(panel);
            overlay.addEventListener('click', event => { if (event.target === overlay) overlay.remove(); });
            document.body.appendChild(overlay);
        }

        async function assignOrphanedBookmark(index, projectName, overlay) {
            try {
                const response = await fetch(`/api/bookmarks/orphaned/${index}/assign`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ project: projectName })
                });
                const data = await response.json();
                if (!response.ok) { alert(data.error || 'Could not assign bookmark.'); return; }
                projects = data.projects || projects;
                orphanedBookmarks = data.orphanedBookmarks || [];
                overlay.remove();
                updateBookmarksDropdown();
            } catch (err) {
                console.error('Error assigning unassigned bookmark:', err);
            }
        }

        let _bookmarkModalIsNew = false;
        let _bookmarkModalCommandKey = null;

        const BOOKMARK_SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

        function createBookmarkSvgIcon(svgCode, size = 16, colorOverrides = {}) {
            let source = String(svgCode || '').trim();
            if (!source) return null;

            try {
                for (const [baseColor, hoverColor] of Object.entries(colorOverrides || {})) {
                    if (/^#[0-9a-f]{3,6}$/i.test(baseColor) && /^#[0-9a-f]{6}$/i.test(hoverColor)) {
                        const escapedColor = baseColor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                        source = source.replace(new RegExp(escapedColor + '(?![0-9a-f])', 'gi'), hoverColor);
                    }
                }

                const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
                const sourceRoot = parsed.documentElement;
                if (!sourceRoot || sourceRoot.localName.toLowerCase() !== 'svg' || parsed.querySelector('parsererror')) return null;
                if (!sourceRoot.querySelector('path,circle,rect,line,polyline,polygon,ellipse,use,text')) return null;

                if (!sourceRoot.getAttribute('xmlns')) sourceRoot.setAttribute('xmlns', BOOKMARK_SVG_NAMESPACE);
                const rootStyle = sourceRoot.getAttribute('style') || '';
                const styleColor = (rootStyle.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i) || [])[1]?.trim() || '';
                const rootColor = styleColor || sourceRoot.getAttribute('color') || '';
                if (!rootColor || rootColor.toLowerCase() === 'currentcolor') {
                    let themeColor = getComputedStyle(document.documentElement).getPropertyValue('--text-primary').trim();
                    if (!/^(?:#[0-9a-f]{3,8}|rgba?\([0-9.,%\s]+\)|[a-z]{1,20})$/i.test(themeColor)) themeColor = '#d1d5db';
                    if (styleColor) sourceRoot.setAttribute('style', rootStyle.replace(/((?:^|;)\s*color\s*:\s*)currentcolor/i, `$1${themeColor}`));
                    else sourceRoot.setAttribute('color', themeColor);
                }

                const image = document.createElement('img');
                image.className = 'bookmark-svg-icon';
                image.alt = '';
                image.draggable = false;
                image.decoding = 'async';
                image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(sourceRoot))}`;
                image.style.cssText = `display:block;width:${size}px;height:${size}px;flex:0 0 ${size}px;object-fit:contain;`;
                return image;
            } catch (error) {
                console.warn('Could not render bookmark SVG icon:', error);
                return null;
            }
        }

        let _bookmarkSvgEditorTargetId = null;
        let _bookmarkSvgEditorHoverMap = {};

        function getBookmarkSvgHoverMap(fieldId) {
            const field = document.getElementById(fieldId);
            if (!field) return {};
            try {
                const parsed = JSON.parse(field.dataset.iconHoverMap || '{}');
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
                return Object.fromEntries(Object.entries(parsed).filter(([base, hover]) => /^#[0-9a-f]{3,6}$/i.test(base) && /^#[0-9a-f]{6}$/i.test(hover)));
            } catch (_) { return {}; }
        }

        function bookmarkSvgColors(svgCode) {
            return [...new Set(String(svgCode || '').match(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi) || [])];
        }

        function expandBookmarkHex(color) {
            const value = String(color || '').toLowerCase();
            return /^#[0-9a-f]{3}$/.test(value) ? '#' + [...value.slice(1)].map(char => char + char).join('') : value;
        }

        function replaceBookmarkSvgColor(oldColor, newColor) {
            const input = document.getElementById('bookmark-svg-editor-input');
            const escaped = oldColor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            input.value = input.value.replace(new RegExp(escaped + '(?![0-9a-f])', 'gi'), newColor);
            const oldHoverKey = Object.keys(_bookmarkSvgEditorHoverMap).find(key => key.toLowerCase() === oldColor.toLowerCase());
            if (oldHoverKey) {
                _bookmarkSvgEditorHoverMap[newColor.toUpperCase()] = _bookmarkSvgEditorHoverMap[oldHoverKey];
                delete _bookmarkSvgEditorHoverMap[oldHoverKey];
            }
            refreshBookmarkSvgEditor();
        }

        function createBookmarkSvgColorPicker(container, baseColor, currentColor, title, onChange) {
            const picker = document.createElement('input');
            picker.type = 'color';
            picker.value = expandBookmarkHex(currentColor);
            picker.title = title;
            picker.setAttribute('aria-label', title);
            picker.style.cssText = 'width:30px;height:30px;padding:2px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-sidebar);cursor:pointer;';
            picker.addEventListener('change', () => onChange(picker.value.toUpperCase()));
            container.appendChild(picker);
        }

        function refreshBookmarkSvgEditor() {
            const code = document.getElementById('bookmark-svg-editor-input').value;
            const baseColors = document.getElementById('bookmark-svg-base-colors');
            const hoverColors = document.getElementById('bookmark-svg-hover-colors');
            baseColors.replaceChildren();
            hoverColors.replaceChildren();
            const colors = bookmarkSvgColors(code);
            if (!colors.length) {
                for (const container of [baseColors, hoverColors]) {
                    const empty = document.createElement('span');
                    empty.textContent = code.trim() ? 'No hex colors found' : 'Paste SVG code to find colors';
                    empty.style.cssText = 'font-size:.68rem;color:var(--text-muted);';
                    container.appendChild(empty);
                }
            } else {
                colors.forEach(color => {
                    createBookmarkSvgColorPicker(baseColors, color, expandBookmarkHex(color), `Replace ${color} in SVG`, replacement => replaceBookmarkSvgColor(color, replacement));
                    const hoverKey = Object.keys(_bookmarkSvgEditorHoverMap).find(key => key.toLowerCase() === color.toLowerCase());
                    createBookmarkSvgColorPicker(hoverColors, color, hoverKey ? _bookmarkSvgEditorHoverMap[hoverKey] : expandBookmarkHex(color), `Set hover color for ${color}`, replacement => {
                        _bookmarkSvgEditorHoverMap[color.toUpperCase()] = replacement;
                        renderBookmarkSvgEditorPreview(document.getElementById('bookmark-svg-live-preview').matches(':hover'));
                    });
                });
            }
            renderBookmarkSvgEditorPreview(document.getElementById('bookmark-svg-live-preview').matches(':hover'));
        }

        function renderBookmarkSvgEditorPreview(showHover = false) {
            const preview = document.getElementById('bookmark-svg-live-preview');
            if (!preview) return;
            preview.replaceChildren();
            const code = document.getElementById('bookmark-svg-editor-input').value.trim();
            if (!code) {
                preview.textContent = 'SVG preview';
                preview.style.fontSize = '.68rem';
                preview.style.color = 'var(--text-muted)';
                return;
            }
            const icon = createBookmarkSvgIcon(code, 44, showHover ? _bookmarkSvgEditorHoverMap : {});
            if (icon) {
                preview.style.fontSize = '';
                preview.style.color = 'var(--text-primary)';
                preview.appendChild(icon);
            } else {
                preview.textContent = 'Preview unavailable for this SVG';
                preview.style.fontSize = '.65rem';
                preview.style.color = 'var(--text-muted)';
            }
        }

        function syncBookmarkSvgTrigger(fieldId) {
            const source = document.getElementById(fieldId);
            const trigger = document.getElementById(`${fieldId}-trigger`);
            if (!source || !trigger) return;
            const preview = trigger.querySelector('.bookmark-svg-preview');
            const label = trigger.querySelector('.bookmark-svg-trigger-label');
            const icon = createBookmarkSvgIcon(source.value, 16);
            preview.replaceChildren();
            if (icon) {
                preview.appendChild(icon);
                label.textContent = 'SVG icon added · click to edit';
            } else {
                preview.textContent = '＋';
                label.textContent = 'Click to add SVG code';
            }
        }

        function openBookmarkSvgEditor(fieldId) {
            const source = document.getElementById(fieldId);
            if (!source) return;
            _bookmarkSvgEditorTargetId = fieldId;
            document.getElementById('bookmark-svg-editor-input').value = source.value || '';
            _bookmarkSvgEditorHoverMap = getBookmarkSvgHoverMap(fieldId);
            refreshBookmarkSvgEditor();
            document.getElementById('bookmark-svg-editor-modal').classList.add('show');
            requestAnimationFrame(() => document.getElementById('bookmark-svg-editor-input').focus());
        }

        function closeBookmarkSvgEditor() {
            document.getElementById('bookmark-svg-editor-modal').classList.remove('show');
            _bookmarkSvgEditorTargetId = null;
        }

        function applyBookmarkSvgEditor() {
            if (!_bookmarkSvgEditorTargetId) return;
            const source = document.getElementById(_bookmarkSvgEditorTargetId);
            if (!source) return closeBookmarkSvgEditor();
            source.value = document.getElementById('bookmark-svg-editor-input').value;
            source.dataset.iconHoverMap = JSON.stringify(_bookmarkSvgEditorHoverMap);
            syncBookmarkSvgTrigger(_bookmarkSvgEditorTargetId);
            closeBookmarkSvgEditor();
        }

        function parseBookmarkColor(value) {
            const input = (value || '').trim();
            if (/^#[0-9a-fA-F]{6}$/.test(input)) return input.toLowerCase();
            const rgb = input.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
            if (!rgb) return '';
            const channels = rgb.slice(1).map(Number);
            if (channels.some(channel => channel < 0 || channel > 255)) return '';
            return '#' + channels.map(channel => channel.toString(16).padStart(2, '0')).join('');
        }

        function syncBookmarkColorOutput(hex) {
            const rgbEl = document.getElementById('edit-bookmark-rgb');
            if (!rgbEl) return;
            const value = hex.replace('#', '');
            const channels = [0, 2, 4].map(offset => parseInt(value.slice(offset, offset + 2), 16));
            rgbEl.textContent = `RGB ${channels.join(', ')}`;
        }

        function syncBookmarkColorFromText() {
            const textEl = document.getElementById('edit-bookmark-color-text');
            const pickerEl = document.getElementById('edit-bookmark-color');
            if (!textEl || !pickerEl) return;
            const hex = parseBookmarkColor(textEl.value);
            textEl.style.borderColor = hex ? 'var(--border-color)' : '#ef4444';
            if (hex) {
                pickerEl.value = hex;
                syncBookmarkColorOutput(hex);
            }
        }

        function syncBookmarkColorFromPicker() {
            const pickerEl = document.getElementById('edit-bookmark-color');
            const textEl = document.getElementById('edit-bookmark-color-text');
            if (!pickerEl || !textEl) return;
            const hex = pickerEl.value.toLowerCase();
            textEl.value = hex.toUpperCase();
            textEl.style.borderColor = 'var(--border-color)';
            syncBookmarkColorOutput(hex);
        }

        function syncBookmarkColorControls() {
            const enabledEl = document.getElementById('edit-bookmark-color-enabled');
            const colorPicker = document.getElementById('edit-bookmark-color');
            const colorText = document.getElementById('edit-bookmark-color-text');
            if (!enabledEl || !colorPicker || !colorText) return;
            const enabled = enabledEl.checked;
            colorPicker.disabled = false;
            colorText.disabled = false;
            if (enabled) syncBookmarkColorFromText();
        }

        function renderBookmarkSubcommandManager() {
            const listEl = document.getElementById('bookmark-subcmd-list');
            const countEl = document.getElementById('bookmark-subcmd-count');
            const addBtn = document.getElementById('bookmark-subcmd-add');
            if (!listEl || !countEl || !addBtn) return;

            const canManage = !_bookmarkModalIsNew && !!_bookmarkModalCommandKey;
            const subcommands = canManage ? loadSubcmds(_bookmarkModalCommandKey) : [];
            countEl.textContent = String(subcommands.length);
            listEl.replaceChildren();
            addBtn.disabled = !canManage;
            addBtn.style.opacity = canManage ? '1' : '.55';
            addBtn.style.cursor = canManage ? 'pointer' : 'not-allowed';
            addBtn.title = canManage ? 'Add a quick action' : 'Save this command first to add quick actions';

            if (!canManage || !subcommands.length) {
                const empty = document.createElement('div');
                empty.style.cssText = 'display:grid;place-items:center;flex:1;min-height:90px;padding:12px;text-align:center;color:var(--text-muted);font-size:.76rem;line-height:1.5;';
                const icon = document.createElement('span');
                icon.style.cssText = 'font-size:1.4rem;margin-bottom:5px;opacity:.65;';
                icon.textContent = '⌘';
                const message = document.createElement('span');
                message.textContent = canManage ? 'No quick actions yet' : 'Save this command to add quick actions';
                empty.append(icon, message);
                listEl.appendChild(empty);
                return;
            }

            subcommands.forEach((subcommand, index) => {
                const row = document.createElement('button');
                row.type = 'button';
                row.className = 'bookmark-subcmd-row';
                row.setAttribute('aria-label', `Edit quick action ${subcommand.label || subcommand.cmd || index + 1}`);
                row.onclick = () => openSubcmdEditModal(_bookmarkModalCommandKey, index);
                const icon = document.createElement('span');
                icon.setAttribute('aria-hidden', 'true');
                icon.style.cssText = 'width:28px;height:28px;display:grid;place-items:center;flex-shrink:0;border-radius:8px;background:rgba(16,185,129,.12);color:#34d399;font-size:.8rem;';
                const customIcon = createBookmarkSvgIcon(subcommand.iconSvg, 14);
                if (customIcon) icon.appendChild(customIcon);
                else icon.textContent = '⌘';
                const copy = document.createElement('span');
                copy.style.cssText = 'display:flex;flex-direction:column;gap:3px;min-width:0;flex:1;';
                const label = document.createElement('span');
                label.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.76rem;font-weight:600;';
                label.textContent = subcommand.label || subcommand.cmd || 'Unnamed action';
                const command = document.createElement('span');
                command.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:monospace;font-size:.66rem;color:var(--text-muted);';
                command.textContent = subcommand.cmd || '';
                const arrow = document.createElement('span');
                arrow.setAttribute('aria-hidden', 'true');
                arrow.style.cssText = 'flex-shrink:0;color:var(--text-muted);font-size:.95rem;';
                arrow.textContent = '›';
                copy.append(label, command);
                row.append(icon, copy, arrow);
                listEl.appendChild(row);
            });
        }
        function showBookmarkEditorMainView() {
            const mainView = document.getElementById('bookmark-editor-main-view');
            if (mainView) mainView.style.display = 'block';
        }
        function openNewBookmarkModal() {
            if (!activeProject) return;
            _bookmarkModalIsNew = true;
            editingBookmarkProj = activeProject;
            editingBookmarkIndex = null;
            _bookmarkModalCommandKey = null;

            document.getElementById('bookmark-modal-title').innerText = 'Add Command';
            document.getElementById('bookmark-modal-subtitle').innerText = `Workspace: ${activeProject}`;
            document.getElementById('edit-bookmark-cmd').value = '';
            document.getElementById('edit-bookmark-name').value = '';
            document.getElementById('edit-bookmark-icon-svg').value = '';
            document.getElementById('edit-bookmark-icon-svg').dataset.iconHoverMap = '{}';
            syncBookmarkSvgTrigger('edit-bookmark-icon-svg');
            document.getElementById('edit-bookmark-color-enabled').checked = false;
            document.getElementById('edit-bookmark-color').value = '#d1d5db';
            document.getElementById('edit-bookmark-color-text').value = '#D1D5DB';
            syncBookmarkColorControls();
            document.getElementById('bookmark-modal-save-btn').innerText = 'Add';
            renderBookmarkSubcommandManager();
            showBookmarkEditorMainView();
            document.getElementById('bookmark-modal').classList.add('show');
            document.getElementById('edit-bookmark-name').focus();
        }

        function openBookmarkModal(projName, index, currentCmd, currentName, currentWindowTitle, currentColor, currentIconSvg, currentIconHoverMap = {}) {
            _bookmarkModalIsNew = false;
            editingBookmarkProj = projName;
            editingBookmarkIndex = index;
            _bookmarkModalCommandKey = currentCmd;

            document.getElementById('bookmark-modal-title').innerText = 'Edit Command';
            document.getElementById('bookmark-modal-save-btn').innerText = 'Save Changes';
            document.getElementById('bookmark-modal-subtitle').innerText = `Workspace: ${projName}`;
            document.getElementById('edit-bookmark-cmd').value = currentCmd;
            document.getElementById('edit-bookmark-name').value = currentName || "";
            document.getElementById('edit-bookmark-icon-svg').value = currentIconSvg || '';
            document.getElementById('edit-bookmark-icon-svg').dataset.iconHoverMap = JSON.stringify(currentIconHoverMap || {});
            syncBookmarkSvgTrigger('edit-bookmark-icon-svg');
            document.getElementById('edit-bookmark-color-enabled').checked = !!currentColor;
            document.getElementById('edit-bookmark-color').value = currentColor || '#d1d5db';
            document.getElementById('edit-bookmark-color-text').value = (currentColor || '#d1d5db').toUpperCase();
            syncBookmarkColorControls();
            renderBookmarkSubcommandManager();
            showBookmarkEditorMainView();
            document.getElementById('bookmark-modal').classList.add('show');
            document.getElementById('edit-bookmark-name').focus();
        }
        // ─── Explorer Run Script Modal ────────────────────────────────────────────
        let currentRunScriptPath = '';
        
        function openExplorerRunModal(relPath, filename) {
            currentRunScriptPath = relPath;
            document.getElementById('explorer-run-filename').innerText = `Run ${filename}`;
            document.getElementById('explorer-run-modal').classList.add('show');
        }

        function closeExplorerRunModal() {
            document.getElementById('explorer-run-modal').classList.remove('show');
            currentRunScriptPath = '';
        }
        
        document.addEventListener('click', (e) => {
            const modal = document.getElementById('explorer-run-modal');
            if (modal && modal.classList.contains('show') && e.target === modal) {
                closeExplorerRunModal();
            }
        });

        function executeExplorerRun(mode) {
            if (!activeProject || !currentRunScriptPath) {
                alert("No project or script selected.");
                return;
            }
            
            let ext = currentRunScriptPath.split('.').pop().toLowerCase();
            let cmdInput = '';
            
            // Format command based on extension
            if (ext === 'py') {
                cmdInput = `python "${currentRunScriptPath}"`;
            } else if (ext === 'ps1' || ext === 'bat' || ext === 'cmd') {
                cmdInput = `.\\"${currentRunScriptPath}"`;
            } else if (ext === 'js') {
                cmdInput = `node "${currentRunScriptPath}"`;
            } else if (ext === 'sh') {
                cmdInput = `bash "${currentRunScriptPath}"`;
            } else {
                cmdInput = `.\\"${currentRunScriptPath}"`;
            }
            
            let finalCmd = cmdInput;
            
            if (mode === 'powershell') {
                const psCode = `& { ${cmdInput} } ; if (-not $?) { Write-Host 'Script failed. Press enter to continue...'; Read-Host }`;
                
                const charCodes = [];
                for (let i = 0; i < psCode.length; i++) {
                    const code = psCode.charCodeAt(i);
                    charCodes.push(code & 0xFF, (code >> 8) & 0xFF);
                }
                const bytes = new Uint8Array(charCodes);
                let binary = '';
                for (let i = 0; i < bytes.byteLength; i++) {
                    binary += String.fromCharCode(bytes[i]);
                }
                const b64 = btoa(binary);
                
                finalCmd = `powershell -NoProfile -EncodedCommand ${b64}`;
            } else if (mode === 'cmd') {
                finalCmd = `cmd /c "${cmdInput} || pause"`;
            }
            
            const parent = document.getElementById('terminal-parent');
            if (parent) {
                parent.className = 'split-tabs';
            }
            splitTerminal('tabs', finalCmd + '\r');
            
            closeExplorerRunModal();
        }

        async function deleteExplorerFile(relPath, filename) {
            if (!activeProject) return;
            if (!confirm(`Are you sure you want to delete "${filename}"?\n\nPath: ${relPath}`)) return;
            
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(activeProject)}/file-delete`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path: relPath })
                });
                
                if (response.ok) {
                    loadExplorerRoot();
                } else {
                    const data = await response.json();
                    alert(data.error || "Failed to delete file.");
                }
            } catch (err) {
                console.error("Error deleting file:", err);
                alert("Error deleting file.");
            }
        }

        function closeBookmarkModal() {
            document.getElementById('bookmark-modal').classList.remove('show');
            showBookmarkEditorMainView();
            _bookmarkModalCommandKey = null;
            editingBookmarkProj = null;
            editingBookmarkIndex = null;
        }

        async function handleSaveBookmark(event) {
            event.preventDefault();
            if (!editingBookmarkProj) return;

            const cmd = document.getElementById('edit-bookmark-cmd').value.trim();
            const alias = document.getElementById('edit-bookmark-name').value.trim();
            const colorEnabled = document.getElementById('edit-bookmark-color-enabled').checked;
            const colorInput = document.getElementById('edit-bookmark-color-text').value.trim();
            const color = colorEnabled ? parseBookmarkColor(colorInput) : '';

            if (colorEnabled && !color) {
                alert('Enter a color as #RRGGBB or rgb(255, 85, 255).');
                document.getElementById('edit-bookmark-color-text').focus();
                return;
            }

            const iconSvgRaw = document.getElementById('edit-bookmark-icon-svg').value.trim();
            if (iconSvgRaw.length > 20000) {
                alert('SVG icon code must be 20,000 characters or less.');
                document.getElementById('edit-bookmark-icon-svg').focus();
                return;
            }
            const iconSvgNode = iconSvgRaw ? createBookmarkSvgIcon(iconSvgRaw, 16) : null;
            if (iconSvgRaw && !iconSvgNode) {
                alert('Enter valid inline SVG markup with at least one supported shape.');
                document.getElementById('edit-bookmark-icon-svg').focus();
                return;
            }
            const iconSvg = iconSvgRaw;
            if (!cmd) {
                alert("Command is required");
                return;
            }

            if (_bookmarkModalIsNew) {
                // Add new bookmark
                try {
                    const response = await fetch(`/api/projects/${editingBookmarkProj}/bookmarks`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ command: cmd, name: alias, color, iconSvg, iconHoverMap: getBookmarkSvgHoverMap('edit-bookmark-icon-svg') })
                    });
                    if (response.ok) {
                        projects = await response.json();
                        closeBookmarkModal();
                        updateBookmarksDropdown();
                    } else {
                        const data = await response.json();
                        alert(data.error || "Failed to add bookmark");
                    }
                } catch (err) {
                    console.error("Error adding bookmark:", err);
                }
                return;
            }

            if (editingBookmarkIndex === null) return;
            try {
                const response = await fetch(`/api/projects/${editingBookmarkProj}/bookmarks/${editingBookmarkIndex}/edit`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        command: cmd,
                        name: alias,
                        windowTitle: "",
                        color,
                        iconSvg,
                        iconHoverMap: getBookmarkSvgHoverMap('edit-bookmark-icon-svg')
                    })
                });

                if (response.ok) {
                    projects = await response.json();
                    if (_bookmarkModalCommandKey && _bookmarkModalCommandKey !== cmd) {
                        const existingSubcommands = loadSubcmds(_bookmarkModalCommandKey);
                        if (existingSubcommands.length && !loadSubcmds(cmd).length) {
                            bookmarkSubcmdsMap[cmd] = existingSubcommands.slice();
                            await saveSubcmds(cmd, bookmarkSubcmdsMap[cmd]);
                        }
                    }
                    closeBookmarkModal();
                    updateBookmarksDropdown();
                } else {
                    const data = await response.json();
                    alert(data.error || "Failed to save bookmark changes");
                }
            } catch (err) {
                console.error("Error saving bookmark:", err);
            }
        }

        async function executeCommandMacro(projectName, paneId, cmd, targetSocket = null) {
            if (!cmd) return;
            const lines = cmd.split('\n').map(l => l.trim()).filter(l => l.length > 0);
            
            const sendInput = async (dataStr) => {
                const s = targetSocket || (socket && socket.connected ? socket : null);
                if (s && s.connected) {
                    s.emit('pty-input', {
                        project: projectName,
                        paneId: paneId,
                        data: dataStr + "\r"
                    });
                } else {
                    try {
                        await fetch(`/input/${projectName}`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ data: dataStr + "\r" })
                        });
                    } catch (err) {
                        console.error("Error running macro command:", err);
                    }
                }
            };

            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                const waitMatch = line.match(/^\[wait\s+(\d+(?:\.\d+)?)\]/i) || line.match(/^#wait\s+(\d+(?:\.\d+)?)/i);
                if (waitMatch) {
                    const secs = parseFloat(waitMatch[1]);
                    await new Promise(resolve => setTimeout(resolve, secs * 1000));
                } else {
                    await sendInput(line);
                    if (i < lines.length - 1) {
                        await new Promise(resolve => setTimeout(resolve, 300));
                    }
                }
            }
        }

        let pendingParameterizedBookmark = null;
        // Use Unicode escapes for brace placeholders so Jinja does not parse them.
        const BOOKMARK_FIELD_RE = /\[\[\s*([^\[\]]+?)\s*\]\]|\u007b\u007b\s*field:\s*([^{}]+?)\s*\u007d\u007d/gi;

        function getBookmarkParameterNames(command) {
            const names = [];
            const seen = new Set();
            for (const match of String(command || '').matchAll(BOOKMARK_FIELD_RE)) {
                const name = (match[1] || match[2] || '').trim();
                const key = name.toLowerCase();
                if (name && !seen.has(key)) {
                    seen.add(key);
                    names.push(name);
                }
            }
            return names;
        }

        function openBookmarkParametersModal(command, commandName, fieldNames) {
            pendingParameterizedBookmark = { command, commandName, fieldNames };
            const title = document.getElementById('bookmark-parameters-title');
            title.textContent = commandName ? `Fill values · ${commandName}` : 'Fill Command Values';
            const fields = document.getElementById('bookmark-parameters-fields');
            fields.innerHTML = '';
            fieldNames.forEach((name, index) => {
                const label = document.createElement('label');
                label.style.cssText = 'display:grid;gap:6px;font-size:.76rem;font-weight:600;color:var(--text-secondary);';
                label.textContent = name;
                const input = document.createElement('input');
                input.type = 'text';
                input.dataset.parameterName = name;
                input.autocomplete = 'off';
                input.spellcheck = false;
                input.placeholder = `Enter ${name}`;
                input.style.cssText = 'width:100%;box-sizing:border-box;padding:9px 10px;background:var(--bg-main);border:1px solid var(--border-color);border-radius:7px;color:var(--text-primary);font:inherit;';
                label.appendChild(input);
                fields.appendChild(label);
                if (index === 0) setTimeout(() => input.focus(), 30);
            });
            document.getElementById('bookmark-parameters-modal').classList.add('show');
        }

        function closeBookmarkParametersModal() {
            document.getElementById('bookmark-parameters-modal').classList.remove('show');
            pendingParameterizedBookmark = null;
        }

        async function runParameterizedBookmark() {
            if (!pendingParameterizedBookmark) return;
            const values = new Map();
            const inputs = [...document.querySelectorAll('#bookmark-parameters-fields input[data-parameter-name]')];
            for (const input of inputs) {
                const value = input.value.trim();
                if (!value) {
                    input.focus();
                    input.style.borderColor = '#ef4444';
                    return;
                }
                values.set(input.dataset.parameterName.toLowerCase(), value);
            }
            const { command } = pendingParameterizedBookmark;
            const expandedCommand = String(command).replace(BOOKMARK_FIELD_RE, (_match, bracketName, fieldName) => {
                const name = (bracketName || fieldName || '').trim();
                return values.get(name.toLowerCase()) ?? _match;
            });
            closeBookmarkParametersModal();
            if (activeProject) {
                const activePane = terminalPanes.find(p => p.socket === socket);
                await executeCommandMacro(activeProject, activePane ? activePane.paneId : 'main', expandedCommand, socket);
            }
        }

        async function runBookmarkedCommand(cmd, windowTitle = "", commandName = "") {
            if (!cmd || !activeProject) return;
            
            // Hide dropdown
            document.getElementById('bookmark-dropdown-content').style.display = 'none';

            const parameterNames = getBookmarkParameterNames(cmd);
            if (parameterNames.length) {
                openBookmarkParametersModal(cmd, commandName, parameterNames);
                return;
            }
            
            const activePane = terminalPanes.find(p => p.socket === socket);
            const paneId = activePane ? activePane.paneId : 'main';
            
            await executeCommandMacro(activeProject, paneId, cmd, socket);
        }

        function runBookmarkInSplit(cmd) {
            const parent = document.getElementById('terminal-parent');
            if (parent) {
                parent.className = 'split-tabs';
            }
            splitTerminal('tabs', cmd);
        }

        // ── Quick Path Bar ────────────────────────────────────────────────────
        const QUICK_PATH_STORAGE_KEY = 'quick-path-history';
        const QUICK_PATH_MAX = 15;

        function quickPathGetHistory() {
            try { return JSON.parse(localStorage.getItem(QUICK_PATH_STORAGE_KEY) || '[]'); }
            catch { return []; }
        }

        function quickPathSaveHistory(list) {
            localStorage.setItem(QUICK_PATH_STORAGE_KEY, JSON.stringify(list));
        }

        function quickPathAddEntry(path) {
            path = path.trim();
            if (!path) return;
            let list = quickPathGetHistory().filter(p => p.toLowerCase() !== path.toLowerCase());
            list.unshift(path);
            if (list.length > QUICK_PATH_MAX) list = list.slice(0, QUICK_PATH_MAX);
            quickPathSaveHistory(list);
        }

        function quickPathRemoveEntry(path) {
            const list = quickPathGetHistory().filter(p => p !== path);
            quickPathSaveHistory(list);
            renderQuickPathDropdown();
        }

        function renderQuickPathDropdown(filter = '') {
            const listEl = document.getElementById('quick-path-history-list');
            const emptyEl = document.getElementById('quick-path-empty');
            if (!listEl) return;
            listEl.innerHTML = '';
            const history = quickPathGetHistory();
            const filtered = filter ? history.filter(p => p.toLowerCase().includes(filter.toLowerCase())) : history;
            if (filtered.length === 0) {
                emptyEl.style.display = 'block';
            } else {
                emptyEl.style.display = 'none';
                filtered.forEach(p => {
                    const item = document.createElement('div');
                    item.className = 'quick-path-history-item';
                    const pathEsc = p.replace(/"/g, '&quot;');
                    item.innerHTML = `
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink:0;opacity:0.5;"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>
                        <span title="${pathEsc}">${pathEsc}</span>
                        <button class="quick-path-remove-btn" title="Remove" onclick="event.stopPropagation();quickPathRemoveEntry('${p.replace(/\\/g,'\\\\').replace(/'/g,"\\'")}')">✕</button>
                    `;
                    item.addEventListener('click', () => quickPathNavigateTo(p));
                    listEl.appendChild(item);
                });
            }
        }

        function openQuickPathDropdown() {
            const dd = document.getElementById('quick-path-dropdown');
            if (!dd) return;
            renderQuickPathDropdown(document.getElementById('quick-path-input').value);
            dd.style.display = 'flex';
            dd.style.flexDirection = 'column';
        }

        function closeQuickPathDropdown() {
            const dd = document.getElementById('quick-path-dropdown');
            if (dd) dd.style.display = 'none';
        }

        function toggleQuickPathDropdown(e) {
            e && e.stopPropagation();
            const dd = document.getElementById('quick-path-dropdown');
            if (!dd) return;
            if (dd.style.display === 'none' || !dd.style.display) {
                openQuickPathDropdown();
            } else {
                closeQuickPathDropdown();
            }
        }

        function quickPathOnFocus() {
            openQuickPathDropdown();
        }

        function quickPathOnBlur() {
            setTimeout(() => {
                const bar = document.getElementById('quick-path-bar');
                const active = document.activeElement;
                if (!bar || !bar.contains(active)) {
                    closeQuickPathDropdown();
                }
            }, 180);
        }

        function quickPathOnInput(e) {
            renderQuickPathDropdown(e.target.value);
            if (document.getElementById('quick-path-dropdown').style.display === 'none') {
                openQuickPathDropdown();
            }
        }

        function quickPathOnKeydown(e) {
            if (e.key === 'Enter') {
                e.preventDefault();
                const path = e.target.value.trim();
                if (path) {
                    quickPathNavigateTo(path);
                }
            } else if (e.key === 'Escape') {
                closeQuickPathDropdown();
                e.target.blur();
            }
        }

        async function quickPathNavigateTo(path) {
            if (!path) return;
            closeQuickPathDropdown();
            document.getElementById('quick-path-input').value = path;
            quickPathAddEntry(path);
            try {
                const response = await fetch('/api/quick-workspaces', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path})});
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not open this folder.');
                projects = [...projects.filter(project => project.name !== data.name), data];
                await selectProject(data.name);
            } catch (error) {
                alert(error.message || 'Could not open this folder.');
            }
        }

        // Close quick path dropdown on outside click
        document.addEventListener('click', (e) => {
            const bar = document.getElementById('quick-path-bar');
            if (bar && !bar.contains(e.target)) {
                closeQuickPathDropdown();
            }
        });

        // ── Bookmark Sub-commands ─────────────────────────────────────────────

        function loadSubcmds(bmCmd) {
            return bookmarkSubcmdsMap[bmCmd] || [];
        }

        async function saveSubcmds(bmCmd, list) {
            bookmarkSubcmdsMap[bmCmd] = list;
            try {
                await fetch('/api/subcommands', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(bookmarkSubcmdsMap)
                });
            } catch(e) {
                console.error("Error saving subcommands:", e);
            }
        }

        // ── Subcommand helpers ──────────────────────────────────────────────

        function _refreshSubcmdsStrip(bmCmd) {
            // Re-render the bookmark menu and its open quick-action editor.
            updateBookmarksDropdown();
            if (_bookmarkModalCommandKey === bmCmd && document.getElementById('bookmark-modal')?.classList.contains('show')) {
                renderBookmarkSubcommandManager();
            }
        }

        // ── Subcommand edit modal ───────────────────────────────────────────

        let _subcmdAddModalCmd = null;
        let _subcmdEditIdx = null;  // null = add mode, number = edit mode

        function resetSubcmdColors() {
            document.getElementById('subcmd-bg-color').value = '#1e293b';
            document.getElementById('subcmd-fg-color').value = '#e2e8f0';
            document.getElementById('subcmd-border-color').value = '#334155';
            document.getElementById('subcmd-border-width').value = '';
            document.getElementById('subcmd-border-radius').value = '';
        }

        function openSubcmdEditModal(bmCmd, idx) {
            _subcmdAddModalCmd = bmCmd;
            _subcmdEditIdx = idx;
            const isEdit = (idx !== null && idx !== undefined);

            document.getElementById('subcmd-modal-title').textContent = isEdit ? 'Edit Sub-command' : 'Add Sub-command';
            document.getElementById('subcmd-modal-save').textContent = isEdit ? 'Save' : 'Add';
            document.getElementById('subcmd-modal-delete').style.display = isEdit ? 'block' : 'none';

            if (isEdit) {
                const sc = (loadSubcmds(bmCmd))[idx] || {};
                document.getElementById('subcmd-add-label').value = sc.label || '';
                document.getElementById('subcmd-add-cmd').value   = sc.cmd   || '';
                document.getElementById('subcmd-add-icon-svg').value = sc.iconSvg || '';
                document.getElementById('subcmd-add-icon-svg').dataset.iconHoverMap = JSON.stringify(sc.iconHoverMap || {});
                syncBookmarkSvgTrigger('subcmd-add-icon-svg');
                document.getElementById('subcmd-bg-color').value           = sc.bg           || '#1e293b';
                document.getElementById('subcmd-fg-color').value           = sc.fg           || '#e2e8f0';
                document.getElementById('subcmd-border-color').value       = sc.borderColor  || '#334155';
                document.getElementById('subcmd-border-width').value       = sc.borderWidth  != null ? sc.borderWidth  : '';
                document.getElementById('subcmd-border-radius').value      = sc.borderRadius != null ? sc.borderRadius : '';
            } else {
                document.getElementById('subcmd-add-label').value = '';
                document.getElementById('subcmd-add-cmd').value   = '';
                document.getElementById('subcmd-add-icon-svg').value = '';
                document.getElementById('subcmd-add-icon-svg').dataset.iconHoverMap = '{}';
                syncBookmarkSvgTrigger('subcmd-add-icon-svg');
                resetSubcmdColors();
            }

            document.getElementById('subcmd-add-modal').classList.add('show');
            setTimeout(() => document.getElementById('subcmd-add-cmd').focus(), 50);
        }

        // Keep old name as alias so any lingering references still work
        function openSubcmdAddModal(bmCmd) { openSubcmdEditModal(bmCmd, null); }

        function returnToParentBookmarkFromSubcmd() {
            const parentCommand = _subcmdAddModalCmd;
            if (!parentCommand) return;

            const parentEditor = document.getElementById('bookmark-modal');
            if (parentEditor && parentEditor.classList.contains('show') && _bookmarkModalCommandKey === parentCommand) {
                closeSubcmdAddModal();
                showBookmarkEditorMainView();
                document.getElementById('edit-bookmark-cmd')?.focus();
                return;
            }

            closeSubcmdAddModal();
            for (const project of projects || []) {
                const bookmarks = project.bookmarks || [];
                const index = bookmarks.findIndex(bookmark => (typeof bookmark === 'string' ? bookmark : bookmark?.command) === parentCommand);
                if (index < 0) continue;
                const bookmark = bookmarks[index];
                openBookmarkModal(
                    project.name,
                    index,
                    parentCommand,
                    bookmark && typeof bookmark === 'object' ? bookmark.name : '',
                    bookmark && typeof bookmark === 'object' ? bookmark.windowTitle : '',
                    bookmark && typeof bookmark === 'object' ? bookmark.color : '',
                    bookmark && typeof bookmark === 'object' ? bookmark.iconSvg : '',
                    bookmark && typeof bookmark === 'object' ? bookmark.iconHoverMap : {}
                );
                return;
            }
        }
        function closeSubcmdAddModal() {
            document.getElementById('subcmd-add-modal').classList.remove('show');
            _subcmdAddModalCmd = null;
            _subcmdEditIdx = null;
        }

        function handleSaveSubcmd() {
            if (!_subcmdAddModalCmd) return;
            const cmd   = document.getElementById('subcmd-add-cmd').value.trim();
            const label = document.getElementById('subcmd-add-label').value.trim();
            const iconSvgRaw = document.getElementById('subcmd-add-icon-svg').value.trim();
            if (iconSvgRaw.length > 20000) {
                alert('SVG icon code must be 20,000 characters or less.');
                document.getElementById('subcmd-add-icon-svg').focus();
                return;
            }
            const iconSvgNode = iconSvgRaw ? createBookmarkSvgIcon(iconSvgRaw, 13) : null;
            if (iconSvgRaw && !iconSvgNode) {
                alert('Enter valid inline SVG markup with at least one supported shape.');
                document.getElementById('subcmd-add-icon-svg').focus();
                return;
            }
            const iconSvg = iconSvgRaw;
            if (!cmd) return;

            const bg           = document.getElementById('subcmd-bg-color').value;
            const fg           = document.getElementById('subcmd-fg-color').value;
            const borderColor  = document.getElementById('subcmd-border-color').value;
            const borderWidthV = document.getElementById('subcmd-border-width').value;
            const borderRadiusV= document.getElementById('subcmd-border-radius').value;
            const borderWidth  = borderWidthV  !== '' ? parseInt(borderWidthV,  10) : null;
            const borderRadius = borderRadiusV !== '' ? parseInt(borderRadiusV, 10) : null;

            const entry = { cmd, label, bg, fg, borderColor, iconSvg, iconHoverMap: getBookmarkSvgHoverMap('subcmd-add-icon-svg') };
            if (borderWidth  !== null) entry.borderWidth  = borderWidth;
            if (borderRadius !== null) entry.borderRadius = borderRadius;

            const list = loadSubcmds(_subcmdAddModalCmd);
            if (_subcmdEditIdx !== null && _subcmdEditIdx !== undefined) {
                list[_subcmdEditIdx] = entry;
            } else {
                list.push(entry);
            }
            saveSubcmds(_subcmdAddModalCmd, list);
            _refreshSubcmdsStrip(_subcmdAddModalCmd);
            closeSubcmdAddModal();
        }

        function deleteSubcmdFromModal() {
            if (!_subcmdAddModalCmd || _subcmdEditIdx === null) return;
            deleteSubcmd(_subcmdAddModalCmd, _subcmdEditIdx);
            closeSubcmdAddModal();
        }

        function deleteSubcmd(bmCmd, index) {
            const list = loadSubcmds(bmCmd);
            list.splice(index, 1);
            saveSubcmds(bmCmd, list);
            _refreshSubcmdsStrip(bmCmd);
        }

        function reorderSubcmd(bmCmd, fromIdx, toIdx) {
            const list = loadSubcmds(bmCmd);
            if (fromIdx < 0 || toIdx < 0 || fromIdx >= list.length || toIdx >= list.length) return;
            const [moved] = list.splice(fromIdx, 1);
            list.splice(toIdx, 0, moved);
            saveSubcmds(bmCmd, list);
            _refreshSubcmdsStrip(bmCmd);
        }

        function runSubcmd(cmd) {
            if (!activeProject) { alert('Select a workspace first.'); return; }
            if (socket && socket.connected) {
                const activePane = terminalPanes && terminalPanes.find(p => p.socket === socket);
                const paneId = activePane ? activePane.paneId : 'main';
                socket.emit('pty-input', { project: activeProject, paneId, data: cmd + '\r' });
            } else {
                fetch(`/input/${activeProject}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ data: cmd + '\r' })
                });
            }
        }


        async function addBookmarkFromInput() {
            if (!activeProject) return;
            const inputEl = document.getElementById('bookmark-add-input');
            if (!inputEl) return;
            
            const rawVal = inputEl.value.trim();
            if (!rawVal) return;
            
            let name = "";
            let command = rawVal;
            
            if (rawVal.includes("::")) {
                const parts = rawVal.split("::");
                name = parts[0].trim();
                command = parts.slice(1).join("::").trim();
            }
            
            if (!command) {
                alert("Command cannot be empty");
                return;
            }
            
            try {
                const response = await fetch(`/api/projects/${activeProject}/bookmarks`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ command: command, name: name })
                });
                
                if (response.ok) {
                    projects = await response.json();
                    inputEl.value = '';
                    updateBookmarksDropdown();
                } else {
                    const data = await response.json();
                    alert(data.error || "Failed to add bookmark");
                }
            } catch (err) {
                console.error("Error adding bookmark:", err);
            }
        }

        async function toggleBookmarkGlobal(projName, index, isGlobal) {
            try {
                const response = await fetch(`/api/projects/${projName}/bookmarks/${index}/global`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ global: isGlobal })
                });
                if (response.ok) {
                    projects = await response.json();
                    updateBookmarksDropdown();
                }
            } catch (err) {
                console.error("Error toggling global bookmark:", err);
            }
        }

        async function deleteBookmark(projName, index) {
            try {
                const response = await fetch(`/api/projects/${projName}/bookmarks/${index}`, {
                    method: 'DELETE'
                });
                if (response.ok) {
                    projects = await response.json();
                    updateBookmarksDropdown();
                }
            } catch (err) {
                console.error("Error deleting bookmark:", err);
            }
        }

        let _bmDragSrcIdx = null;

        async function reorderBookmark(uniqueList, fromDisplayIdx, toDisplayIdx) {
            const from = uniqueList[fromDisplayIdx];
            const to   = uniqueList[toDisplayIdx];
            if (!from || !to || fromDisplayIdx === toDisplayIdx) return;

            const reordered = uniqueList.slice();
            const [moved] = reordered.splice(fromDisplayIdx, 1);
            reordered.splice(toDisplayIdx, 0, moved);

            try {
                const res = await fetch('/api/bookmarks/display-order', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ items: reordered.map((bookmark, order) => ({
                        project: bookmark.project,
                        index: bookmark.index,
                        order
                    })) })
                });
                if (res.ok) {
                    projects = await res.json();
                    updateBookmarksDropdown();
                }
            } catch (err) {
                console.error('Bookmark reorder error:', err);
            }
        }

        // Toggle sidebar visibility
        function toggleSidebar() {
            const sidebar = document.querySelector('.sidebar');
            sidebar.classList.toggle('collapsed');
            const isCollapsed = sidebar.classList.contains('collapsed');
            document.documentElement.classList.toggle('sidebar-collapsed-layout', isCollapsed);
            
            localStorage.setItem('sidebar-collapsed', isCollapsed);
            
            const headerDropdown = document.getElementById('workspace-selector-dropdown-container');
            if (headerDropdown) {
                const isCompletelyHidden = localStorage.getItem('show-sidebar-workspaces') === 'false';
                headerDropdown.style.display = (isCollapsed || isCompletelyHidden) ? 'inline-block' : 'none';
            }
            
            // Update toggle icon
            const btn = document.getElementById('sidebar-toggle-btn');
            if (btn) {
                btn.innerHTML = isCollapsed ? `
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <polyline points="9 18 15 12 9 6"></polyline>
                    </svg>
                ` : `
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <polyline points="15 18 9 12 15 6"></polyline>
                    </svg>
                `;
                btn.title = isCollapsed ? "Show Sidebar" : "Hide Sidebar";
                btn.setAttribute('aria-label', btn.title);
            }
            
            // Keep workspace header padding compact
            const wsHeader = document.getElementById('workspace-header');
            if (wsHeader) {
                wsHeader.style.paddingLeft = '';
            }
            
            // Fit terminal to newly available width after transition finishes
            setTimeout(() => {
                terminalPanes.forEach(pane => {
                    try {
                        pane.fitAddon.fit();
                    } catch (e) {
                        // Ignore
                    }
                });
            }, 300);
        }

        let systemFonts = [];
        let selectedFontValue = '';

        async function loadSystemFonts() {
            try {
                const res = await fetch('/api/fonts');
                if (res.ok) {
                    systemFonts = await res.json();
                    
                    const savedFont = localStorage.getItem('terminal-font-family') || "'Fira Code', Consolas, monospace";
                    selectedFontValue = savedFont;
                    
                    renderFontOptions();
                    updateSelectedFontUI();
                }
            } catch (err) {
                console.error("Error loading system fonts:", err);
            }
        }

        function renderFontOptions(filterText = '') {
            const listContainer = document.getElementById('font-options-list');
            if (!listContainer) return;
            
            listContainer.innerHTML = '';
            
            const lowerFilter = filterText.toLowerCase();
            const filteredFonts = systemFonts.filter(font => font.toLowerCase().includes(lowerFilter));
            
            filteredFonts.forEach(font => {
                let fontVal = font;
                if (font.includes(' ') && !font.startsWith("'") && !font.startsWith('"')) {
                    fontVal = `'${font}', monospace`;
                } else if (font !== 'monospace' && font !== 'sans-serif') {
                    fontVal = `${font}, monospace`;
                }
                
                const isSelected = (fontVal === selectedFontValue);
                
                const optionDiv = document.createElement('div');
                optionDiv.className = `custom-option ${isSelected ? 'selected' : ''}`;
                optionDiv.setAttribute('data-value', fontVal);
                optionDiv.onclick = () => selectCustomFont(fontVal, font);
                
                optionDiv.innerHTML = `
                    <span>${font}</span>
                    ${isSelected ? '<span style="font-size: 0.8rem;">✓</span>' : ''}
                `;
                
                listContainer.appendChild(optionDiv);
            });
            
            if (filteredFonts.length === 0) {
                const noResult = document.createElement('div');
                noResult.style.padding = '12px 14px';
                noResult.style.fontSize = '0.82rem';
                noResult.style.color = 'var(--text-secondary)';
                noResult.style.textAlign = 'center';
                noResult.textContent = 'No matching fonts';
                listContainer.appendChild(noResult);
            }
        }

        function selectCustomFont(value, label) {
            selectedFontValue = value;
            updateSelectedFontUI();
            closeCustomFontDropdown();
        }

        function updateSelectedFontUI() {
            let cleanLabel = selectedFontValue;
            cleanLabel = cleanLabel.replace(/'/g, "").replace(/"/g, "").split(",")[0].trim();
            const labelEl = document.getElementById('selected-font-label');
            if (labelEl) {
                labelEl.textContent = cleanLabel;
            }
            
            // Highlight selected option in list
            const options = document.querySelectorAll('#font-options-list .custom-option');
            options.forEach(opt => {
                const val = opt.getAttribute('data-value');
                if (val === selectedFontValue) {
                    opt.classList.add('selected');
                    if (!opt.querySelector('span:nth-child(2)')) {
                        const check = document.createElement('span');
                        check.style.fontSize = '0.8rem';
                        check.textContent = '✓';
                        opt.appendChild(check);
                    }
                } else {
                    opt.classList.remove('selected');
                    const check = opt.querySelector('span:nth-child(2)');
                    if (check && check.textContent === '✓') {
                        check.remove();
                    }
                }
            });
        }

        function toggleCustomFontDropdown() {
            const container = document.getElementById('settings-font-select-container');
            const dropdown = document.getElementById('settings-font-dropdown-list');
            const searchInput = document.getElementById('font-search-input');
            
            const isOpen = container.classList.contains('open');
            if (isOpen) {
                closeCustomFontDropdown();
            } else {
                container.classList.add('open');
                dropdown.style.display = 'flex';
                searchInput.value = '';
                renderFontOptions();
                searchInput.focus();
                
                // Add click listener outside to close dropdown
                setTimeout(() => {
                    document.addEventListener('click', handleOutsideClick);
                }, 0);
            }
        }

        function closeCustomFontDropdown() {
            const container = document.getElementById('settings-font-select-container');
            const dropdown = document.getElementById('settings-font-dropdown-list');
            if (container) container.classList.remove('open');
            if (dropdown) dropdown.style.display = 'none';
            document.removeEventListener('click', handleOutsideClick);
        }

        function handleOutsideClick(e) {
            const container = document.getElementById('settings-font-select-container');
            if (container && !container.contains(e.target)) {
                closeCustomFontDropdown();
            }
        }

        function filterFontOptions() {
            const searchInput = document.getElementById('font-search-input');
            renderFontOptions(searchInput.value);
        }

        function openProjectInExplorer() {
            const pathBtn = document.getElementById('explorer-toggle-btn');
            if (pathBtn && pathBtn.dataset.path) {
                fetch('/api/open-explorer', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path: pathBtn.dataset.path })
                });
            }
        }

        async function openProjectInApp(projectName, appId = 't3code') {
            const labels = {
                t3code: 'T3 Code',
                antigravity: 'Antigravity',
                kiro: 'Kiro',
                codex: 'Codex',
            };
            const appLabel = labels[appId] || appId;
            try {
                const response = await fetch('/api/open-in-app', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ project: projectName, app: appId })
                });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error || `Could not open the project in ${appLabel}.`);
            } catch (error) {
                alert(error.message || `Could not open the project in ${appLabel}.`);
            }
        }

        async function openProjectInT3Code(projectName) {
            return openProjectInApp(projectName, 't3code');
        }

        let workspacePositionProject = '';

        function openWorkspacePositionModal(projectName) {
            workspacePositionProject = projectName;
            const project = projects.find(item => item.name === projectName);
            const input = document.getElementById('workspace-position-input');
            document.getElementById('workspace-position-title').textContent = 'Move workspace';
            document.getElementById('workspace-position-description').textContent = `Choose a position for “${projectName}” (1–${projects.length}).`;
            document.getElementById('workspace-position-error').textContent = '';
            input.max = String(Math.max(1, projects.length));
            input.value = String(Math.max(1, projects.indexOf(project) + 1));
            document.getElementById('workspace-position-modal').classList.add('show');
            setTimeout(() => { input.focus(); input.select(); }, 30);
        }

        function closeWorkspacePositionModal() {
            document.getElementById('workspace-position-modal').classList.remove('show');
            workspacePositionProject = '';
        }

        async function submitWorkspacePosition(event) {
            event.preventDefault();
            const input = document.getElementById('workspace-position-input');
            const position = Number.parseInt(input.value, 10);
            if (!Number.isInteger(position) || position < 1 || position > projects.length) {
                document.getElementById('workspace-position-error').textContent = `Enter a whole number from 1 to ${projects.length}.`;
                input.focus();
                return;
            }
            const projectName = workspacePositionProject;
            closeWorkspacePositionModal();
            await moveWorkspaceToIndex(projectName, position - 1);
        }

        function showCardContextMenu(e, proj) {
            const menu = document.getElementById('card-context-menu');
            if (!menu) return;
            
            menu.innerHTML = '';
            menu.style.display = 'flex';
            
            // Reposition context menu to follow cursor
            menu.style.left = `${e.pageX}px`;
            menu.style.top = `${e.pageY}px`;

            const addAction = (label, color, icon, onClick) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'workspace-context-action';
                button.title = label;
                button.setAttribute('aria-label', `${label} · ${proj.name}`);
                button.dataset.testid = `workspace-context-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
                button.style.color = color;
                button.innerHTML = icon;
                button.onclick = event => {
                    event.stopPropagation();
                    onClick();
                    menu.style.display = 'none';
                };
                menu.appendChild(button);
            };

            addAction(proj.orderLocked ? 'Unlock position' : 'Lock position', proj.orderLocked ? '#fbbf24' : 'var(--text-secondary)',
                '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/></svg>',
                () => setWorkspaceOrderLocked(proj));

            addAction('Move to top', '#a78bfa',
                '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6M5 21h14"/></svg>',
                () => moveWorkspaceToIndex(proj.name, 0));
            addAction('Move to bottom', '#a78bfa',
                '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14m6-6-6 6-6-6M5 3h14"/></svg>',
                () => moveWorkspaceToIndex(proj.name, projects.length - 1));
            addAction('Move to position', '#a78bfa',
                '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5h11M9 12h11M9 19h11"/><path d="M4 5h.01M4 12h.01M4 19h.01"/><path d="M3 3h4v4H3zM3 10h4v4H3zM3 17h4v4H3z"/></svg>',
                () => openWorkspacePositionModal(proj.name));

            addAction('Customize workspace', '#60a5fa',
                '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="var(--bg-sidebar)"/><circle cx="15" cy="12" r="2" fill="var(--bg-sidebar)"/><circle cx="10" cy="18" r="2" fill="var(--bg-sidebar)"/></svg>',
                () => { contextProject = proj; openThemeModal(); });

            if (proj.is_active) {
                addAction('Stop workspace session', '#fb923c',
                    '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 9h6v6H9z" fill="currentColor" stroke="none"/></svg>',
                    () => stopProjectSession(proj.name));
            }

            addAction('Remove workspace', '#f87171',
                '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m5 4v6m4-6v6"/></svg>',
                () => deleteProject(proj.name));
        }

        function updateAutoScrollBtn() {
            const btn = document.getElementById('autoscroll-toggle-btn');
            const icon = document.getElementById('autoscroll-icon');
            if (!btn) return;
            if (autoScrollEnabled) {
                btn.style.borderColor = '#10b981';
                btn.style.color = '#10b981';
                if (icon) icon.textContent = '⇓';
                btn.title = 'Auto-scroll ON — click to disable';
            } else {
                btn.style.borderColor = 'rgba(16, 185, 129, 0.4)';
                btn.style.color = 'rgba(16, 185, 129, 0.55)';
                if (icon) icon.textContent = '⇓';
                btn.title = 'Auto-scroll OFF — click to enable';
            }
        }

        function toggleAutoScroll() {
            autoScrollEnabled = !autoScrollEnabled;
            localStorage.setItem('auto-scroll-enabled', autoScrollEnabled);
            updateAutoScrollBtn();
        }

        const SETTINGS_TABS = ['general', 'layout', 'project-checks', 'notifications', 'behavior', 'voice', 'ai', 'ai-usage', 'chat-providers', 'code-merger', 'badge', 'icons'];
        let _activeSettingsTab = 'general';

        function switchSettingsTab(tabName, options = {}) {
            _activeSettingsTab = tabName;
            const searchInput = document.getElementById('settings-search-input');
            if (!options.keepSearch && searchInput && searchInput.value.trim()) {
                searchInput.value = '';
                filterSettingsItems('');
            }
            SETTINGS_TABS.forEach(t => {
                const el = document.getElementById(`settings-sec-${t}`);
                if (el) el.style.display = t === tabName ? 'block' : 'none';

                const btn = document.getElementById(`settings-tab-btn-${t}`);
                if (btn) {
                    btn.classList.toggle('active', t === tabName);
                    if (t === tabName) btn.setAttribute('aria-current', 'page');
                    else btn.removeAttribute('aria-current');
                }
            });
            const emptyState = document.getElementById('settings-search-empty');
            if (emptyState) emptyState.style.display = 'none';
            if (tabName === 'icons') {
                renderExtensionIconsList();
            }
        }

        function clearSettingsSearch() {
            const input = document.getElementById('settings-search-input');
            if (input) {
                input.value = '';
                input.focus();
            }
            filterSettingsItems('');
        }

        function filterSettingsItems(rawQuery) {
            const query = String(rawQuery || '').trim().toLowerCase();
            const clearBtn = document.getElementById('settings-search-clear');
            const countEl = document.getElementById('settings-search-count');
            const emptyState = document.getElementById('settings-search-empty');

            if (clearBtn) clearBtn.style.display = query ? 'inline-flex' : 'none';

            if (!query) {
                if (countEl) countEl.textContent = '';
                if (emptyState) emptyState.style.display = 'none';
                SETTINGS_TABS.forEach(t => {
                    const sec = document.getElementById(`settings-sec-${t}`);
                    const btn = document.getElementById(`settings-tab-btn-${t}`);
                    if (btn) {
                        btn.classList.remove('search-has-match', 'search-no-match');
                    }
                    if (!sec) return;
                    sec.querySelectorAll('.settings-search-hidden').forEach(el => el.classList.remove('settings-search-hidden'));
                    sec.querySelectorAll('.settings-search-hit').forEach(el => el.classList.remove('settings-search-hit'));
                    sec.style.display = t === _activeSettingsTab ? 'block' : 'none';
                });
                return;
            }

            const terms = query.split(/\s+/).filter(Boolean);
            let totalMatches = 0;

            SETTINGS_TABS.forEach(t => {
                const sec = document.getElementById(`settings-sec-${t}`);
                const btn = document.getElementById(`settings-tab-btn-${t}`);
                if (!sec) return;

                const navLabel = (btn?.dataset.label || '').toLowerCase();
                const sectionTitle = (sec.querySelector('.settings-section-title')?.textContent || '').toLowerCase();
                const sectionHay = `${navLabel} ${sectionTitle}`;
                const sectionMatch = terms.every(term => sectionHay.includes(term));

                const items = Array.from(sec.querySelectorAll('[data-setting-item]'));
                let secMatches = 0;

                sec.querySelectorAll('.settings-search-hidden').forEach(el => el.classList.remove('settings-search-hidden'));
                sec.querySelectorAll('.settings-search-hit').forEach(el => el.classList.remove('settings-search-hit'));

                if (t === 'ai-usage') {
                    const cards = Array.from(sec.querySelectorAll(':scope > div')).filter(d => !d.classList.contains('settings-section-title'));
                    cards.forEach(card => {
                        const text = `${sectionHay} ${card.textContent || ''}`.toLowerCase();
                        if (sectionMatch || terms.every(term => text.includes(term))) {
                            secMatches += 1;
                            if (!sectionMatch) card.classList.add('settings-search-hit');
                        } else {
                            card.classList.add('settings-search-hidden');
                        }
                    });
                } else if (items.length > 0) {
                    items.forEach(item => {
                        const card = item.closest('.settings-card');
                        const cardTitle = (card?.querySelector('.settings-card-title')?.textContent || '').toLowerCase();
                        const text = `${sectionHay} ${cardTitle} ${item.textContent || ''} ${item.getAttribute('placeholder') || ''}`.toLowerCase();
                        const matched = sectionMatch || terms.every(term => text.includes(term));
                        if (matched) {
                            secMatches += 1;
                            if (!sectionMatch) item.classList.add('settings-search-hit');
                        } else {
                            item.classList.add('settings-search-hidden');
                        }
                    });
                    sec.querySelectorAll('.settings-card').forEach(card => {
                        const cardItems = Array.from(card.querySelectorAll('[data-setting-item]'));
                        if (cardItems.length > 0 && cardItems.every(el => el.classList.contains('settings-search-hidden'))) {
                            card.classList.add('settings-search-hidden');
                        }
                    });
                } else {
                    const text = `${sectionHay} ${sec.textContent || ''}`.toLowerCase();
                    if (sectionMatch || terms.every(term => text.includes(term))) {
                        secMatches = 1;
                    }
                }

                const hasMatch = secMatches > 0;
                sec.style.display = hasMatch ? 'block' : 'none';
                if (hasMatch) totalMatches += secMatches;
                if (btn) {
                    btn.classList.toggle('search-has-match', hasMatch);
                    btn.classList.toggle('search-no-match', !hasMatch);
                }
            });

            if (countEl) countEl.textContent = totalMatches === 1 ? '1 match' : `${totalMatches}`;
            if (emptyState) emptyState.style.display = totalMatches === 0 ? 'block' : 'none';
        }

        function openSettingsModal() {
            loadProjectSpecificActionVisibilitySettings().catch(error => {
                console.warn('Could not refresh project toolbar visibility settings:', error);
            });
            loadCodexUsageAccounts().catch(() => {});
            loadAIResetWarmupSettings();
            loadDefaultCliAccountSettings();
            loadGeminiProxySettings();
            const rcloneFg = localStorage.getItem('rclone-button-fg') || '#60a5fa';
            const rcloneBg = localStorage.getItem('rclone-button-bg') || '#1e3a5f';
            document.getElementById('settings-rclone-color-fg').value = rcloneFg;
            document.getElementById('settings-rclone-color-bg').value = rcloneBg;
            document.getElementById('settings-rclone-color-preset').value = getRcloneButtonColorPreset(rcloneFg, rcloneBg);
            document.getElementById('settings-github-check-concurrency').value = localStorage.getItem('github-check-concurrency') ?? '1';
            document.getElementById('settings-rclone-check-concurrency').value = localStorage.getItem('rclone-check-concurrency') ?? '1';
            document.getElementById('settings-github-manual-check-all').checked = localStorage.getItem('github-manual-check-all') === 'true';
            document.getElementById('settings-github-group-workspaces').checked = localStorage.getItem('github-group-workspaces') === 'true';
            document.getElementById('settings-github-notifications-enabled').checked = localStorage.getItem('github-notifications-enabled') === 'true';
            document.getElementById('settings-rclone-notifications-enabled').checked = localStorage.getItem('rclone-notifications-enabled') === 'true';
            document.getElementById('settings-github-tray-notifications-enabled').checked = localStorage.getItem('github-tray-notifications-enabled') === 'true';
            document.getElementById('settings-rclone-tray-notifications-enabled').checked = localStorage.getItem('rclone-tray-notifications-enabled') === 'true';
            document.getElementById('settings-github-autocheck-enabled').checked = localStorage.getItem('github-autocheck-enabled') === 'true';
            document.getElementById('settings-github-autocheck-interval').value = localStorage.getItem('github-autocheck-interval') || '15';
            document.getElementById('settings-rclone-autocheck-enabled').checked = localStorage.getItem('rclone-autocheck-enabled') === 'true';
            document.getElementById('settings-rclone-autocheck-interval').value = localStorage.getItem('rclone-autocheck-interval') || '30';
            document.getElementById('settings-terminal-notifications-enabled').checked = localStorage.getItem('terminal-command-notifications-enabled') === 'true';
            document.getElementById('settings-terminal-inapp-notifications').checked = localStorage.getItem('terminal-inapp-notifications') !== 'false';
            document.getElementById('settings-terminal-notify-output').checked = localStorage.getItem('terminal-notify-on-output') !== 'false';
            document.getElementById('settings-terminal-notify-duration').checked = localStorage.getItem('terminal-notify-on-duration') !== 'false';
            document.getElementById('settings-terminal-notify-seconds').value = localStorage.getItem('terminal-notify-duration-seconds') || '10';
            document.getElementById('settings-terminal-browser-notifications').checked = localStorage.getItem('terminal-browser-notifications') === 'true';

            const savedFont = localStorage.getItem('terminal-font-family') || "'Fira Code', Consolas, monospace";
            selectedFontValue = savedFont;
            updateSelectedFontUI();
            closeCustomFontDropdown();
            
            const savedFontSize = parseInt(localStorage.getItem('terminal-font-size')) || 14;
            document.getElementById('settings-font-size').value = savedFontSize;
            
            const savedSidebarWidth = parseInt(localStorage.getItem('sidebar-width')) || 250;
            document.getElementById('settings-sidebar-width').value = savedSidebarWidth;
            
            const savedShowSidebarWorkspaces = localStorage.getItem('show-sidebar-workspaces') !== 'false';
            document.getElementById('settings-show-sidebar-workspaces').checked = savedShowSidebarWorkspaces;

            const savedShowPaths = localStorage.getItem('show-workspace-paths') !== 'false';
            document.getElementById('settings-show-paths').checked = savedShowPaths;
            
            const savedShowCategories = localStorage.getItem('show-workspace-categories') !== 'false';
            document.getElementById('settings-show-categories').checked = savedShowCategories;

            document.getElementById('settings-show-workspace-bar').checked = localStorage.getItem('show-workspace-bar') !== 'false';
            
            const savedContextMenu = localStorage.getItem('use-context-menu-actions') === 'true';
            document.getElementById('settings-context-menu').checked = savedContextMenu;

            const savedUseRealDirPrompt = localStorage.getItem('use-real-dir-prompt') === 'true';
            document.getElementById('settings-use-real-dir-prompt').checked = savedUseRealDirPrompt;

            document.getElementById('settings-codex-limit-auto-refresh').checked = localStorage.getItem('codex-limit-auto-refresh') !== 'false';
            document.getElementById('settings-codex-limit-refresh-interval').value = localStorage.getItem('codex-limit-refresh-interval') || '5';
            const savedBrowserCacheMinutes = localStorage.getItem('ai-usage-browser-cache-minutes');
            document.getElementById('settings-ai-usage-browser-cache').value = savedBrowserCacheMinutes !== null
                ? savedBrowserCacheMinutes
                : (localStorage.getItem('codex-limit-auto-refresh') === 'false' ? '2' : (localStorage.getItem('codex-limit-refresh-interval') || '5'));
            document.getElementById('settings-ai-usage-server-cache').value = localStorage.getItem('ai-usage-server-cache-seconds') || '120';
            syncCodexLimitAutoRefreshSettings();
            
            const savedDropdownHeight = parseInt(localStorage.getItem('workspace-dropdown-height')) || 240;
            document.getElementById('settings-dropdown-height').value = savedDropdownHeight;

            document.getElementById('settings-auto-scroll').checked = autoScrollEnabled;

            // Current badge settings
            document.getElementById('settings-cur-badge-text').value   = localStorage.getItem('cur-badge-text')   || 'current';
            document.getElementById('settings-cur-badge-size').value   = localStorage.getItem('cur-badge-size')   || '10';
            document.getElementById('settings-cur-badge-radius').value = localStorage.getItem('cur-badge-radius') || '4';
            document.getElementById('settings-cur-badge-bold').checked = localStorage.getItem('cur-badge-bold') !== 'false';

            document.getElementById('settings-selector-btn-theme').checked = localStorage.getItem('selector-btn-theme') !== 'false';
            document.getElementById('settings-diff-wrap').checked = localStorage.getItem('diff-wrap-text') === 'true';
            document.getElementById('settings-show-git-commit-hash').checked = localStorage.getItem('show-git-commit-hash') !== 'false';
            document.getElementById('settings-voice-continuous').checked = localStorage.getItem('voice-continuous') === 'true';
            document.getElementById('settings-voice-use-python').checked = localStorage.getItem('voice-use-python') === 'true';
            document.getElementById('settings-voice-manual-stop').checked = localStorage.getItem('voice-manual-stop') === 'true';
            document.getElementById('settings-ai-rich-markdown').checked = localStorage.getItem('ai-rich-markdown') !== 'false';
            document.getElementById('settings-ai-popover-height').value = localStorage.getItem('ai-popover-height') || '600';
            document.getElementById('settings-ai-popover-width').value = localStorage.getItem('ai-popover-width') || '380';
            document.getElementById('settings-cm-popover-width').value = localStorage.getItem('cm-popover-width') || '480';
            
            document.getElementById('settings-ai-custom-fallback-sign-toggle').checked = localStorage.getItem('ai-custom-fallback-sign-toggle') === 'true';
            document.getElementById('settings-ai-custom-fallback-sign-text').value = localStorage.getItem('ai-custom-fallback-sign-text') || '∞';
            
            document.getElementById('settings-ai-dropdown-reverse').checked = localStorage.getItem('ai-dropdown-reverse') === 'true';
            
            document.getElementById('settings-ai-chat-font-size').value = localStorage.getItem('ai-chat-font-size') || '12';

            document.getElementById('settings-modal').classList.add('show');
            const settingsSearchInput = document.getElementById('settings-search-input');
            if (settingsSearchInput) {
                settingsSearchInput.value = '';
                filterSettingsItems('');
            }
            switchSettingsTab('general', { keepSearch: true });
        }

        function closeSettingsModal() {
            document.getElementById('settings-modal').classList.remove('show');
        }

        function openCodexAccountHelp() {
            document.getElementById('codex-account-help-modal')?.classList.add('show');
            document.getElementById('codex-account-help-close')?.focus();
        }

        function closeCodexAccountHelp() {
            document.getElementById('codex-account-help-modal')?.classList.remove('show');
            document.getElementById('settings-codex-account-info')?.focus();
        }

        function openKiroAccountHelp() {
            document.getElementById('kiro-account-help-modal')?.classList.add('show');
            document.getElementById('kiro-account-help-close')?.focus();
        }

        function closeKiroAccountHelp() {
            document.getElementById('kiro-account-help-modal')?.classList.remove('show');
            document.getElementById('settings-kiro-account-info')?.focus();
        }

        function openAntigravityAccountHelp() {
            document.getElementById('antigravity-account-help-modal')?.classList.add('show');
            document.getElementById('antigravity-account-help-close')?.focus();
        }

        function closeAntigravityAccountHelp() {
            document.getElementById('antigravity-account-help-modal')?.classList.remove('show');
            document.getElementById('settings-antigravity-acp-info')?.focus();
        }

        function openAIUsageTimingHelp() {
            document.getElementById('ai-usage-timing-help-modal')?.classList.add('show');
            document.getElementById('ai-usage-timing-help-close')?.focus();
        }

        function closeAIUsageTimingHelp() {
            document.getElementById('ai-usage-timing-help-modal')?.classList.remove('show');
            document.getElementById('settings-ai-usage-info')?.focus();
        }

        function openExtensionIconsModal() {
            openSettingsModal();
            switchSettingsTab('icons');
        }

        function closeExtensionIconsModal() {}

        function renderExtensionIconsList() {
            const listEl = document.getElementById('extension-icons-list');
            if (!listEl) return;
            listEl.innerHTML = '';
            
            const entries = Object.entries(extensionIconsMap || {});
            if (entries.length === 0) {
                listEl.innerHTML = '<div style="padding: 16px; color: var(--text-secondary); text-align: center; font-size: 0.8rem; font-style: italic;">No custom icons configured.</div>';
                return;
            }
            
            entries.forEach(([ext, svg]) => {
                const row = document.createElement('div');
                row.style = 'display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; border-bottom: 1px solid var(--border-color); gap: 12px;';
                
                const leftPart = document.createElement('div');
                leftPart.style = 'display: flex; align-items: center; gap: 10px; overflow: hidden;';
                
                const preview = document.createElement('div');
                preview.style = 'width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; background: var(--bg-sidebar); border-radius: 4px; border: 1px solid var(--border-color); flex-shrink: 0;';
                preview.innerHTML = svg;
                const previewSvg = preview.querySelector('svg');
                if (previewSvg) {
                    previewSvg.setAttribute('width', '16');
                    previewSvg.setAttribute('height', '16');
                }
                
                const info = document.createElement('div');
                info.style = 'display: flex; flex-direction: column; overflow: hidden;';
                
                const extLabel = document.createElement('span');
                extLabel.style = 'font-size: 0.82rem; font-weight: 600; color: var(--text-primary); font-family: \'Fira Code\', monospace;';
                extLabel.innerText = ext;
                
                info.appendChild(extLabel);
                leftPart.appendChild(preview);
                leftPart.appendChild(info);
                
                const deleteBtn = document.createElement('button');
                deleteBtn.style = 'background: none; border: none; color: #f87171; cursor: pointer; padding: 4px 8px; font-size: 0.8rem; border-radius: 4px; transition: background-color 0.2s;';
                deleteBtn.innerText = '✕';
                deleteBtn.onmouseenter = () => deleteBtn.style.backgroundColor = 'rgba(248, 113, 113, 0.12)';
                deleteBtn.onmouseleave = () => deleteBtn.style.backgroundColor = 'transparent';
                deleteBtn.onclick = () => {
                    deleteExtensionIconMapping(ext);
                };
                
                row.appendChild(leftPart);
                row.appendChild(deleteBtn);
                listEl.appendChild(row);
            });
        }

        async function addExtensionIconMapping() {
            const extInput = document.getElementById('new-ext-input');
            const svgInput = document.getElementById('new-svg-input');
            if (!extInput || !svgInput) return;
            
            const extensionsText = extInput.value.trim().toLowerCase();
            const svgCode = svgInput.value.trim();
            
            if (!extensionsText || !svgCode) {
                alert("Please fill in both extensions and SVG code.");
                return;
            }
            
            if (!svgCode.startsWith('<svg') || !svgCode.endsWith('</svg>')) {
                alert("Please enter a valid SVG element starting with <svg> and ending with </svg>.");
                return;
            }
            
            const extensionsList = extensionsText.split(',').map(e => {
                let clean = e.trim();
                if (clean && !clean.startsWith('.')) {
                    clean = '.' + clean;
                }
                return clean;
            }).filter(Boolean);
            
            if (extensionsList.length === 0) {
                alert("Please enter valid extensions.");
                return;
            }
            
            extensionsList.forEach(ext => {
                extensionIconsMap[ext] = svgCode;
            });
            
            try {
                const res = await fetch('/api/extension-icons', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(extensionIconsMap)
                });
                
                if (res.ok) {
                    extInput.value = '';
                    svgInput.value = '';
                    renderExtensionIconsList();
                    if (typeof loadExplorerRoot === 'function') {
                        loadExplorerRoot();
                    }
                } else {
                    alert("Failed to save mappings to backend.");
                }
            } catch (err) {
                console.error("Error saving extension icons:", err);
                alert("Error saving extension icons.");
            }
        }

        async function deleteExtensionIconMapping(ext) {
            delete extensionIconsMap[ext];
            
            try {
                const res = await fetch('/api/extension-icons', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(extensionIconsMap)
                });
                
                if (res.ok) {
                    renderExtensionIconsList();
                    if (typeof loadExplorerRoot === 'function') {
                        loadExplorerRoot();
                    }
                } else {
                    alert("Failed to delete mapping on backend.");
                }
            } catch (err) {
                console.error("Error deleting extension icon mapping:", err);
                alert("Error deleting extension icon mapping.");
            }
        }

        async function handleSaveSettings(event) {
            event.preventDefault();
            localStorage.setItem('terminal-command-notifications-enabled', document.getElementById('settings-terminal-notifications-enabled').checked);
            localStorage.setItem('terminal-inapp-notifications', document.getElementById('settings-terminal-inapp-notifications').checked);
            localStorage.setItem('terminal-notify-on-output', document.getElementById('settings-terminal-notify-output').checked);
            localStorage.setItem('terminal-notify-on-duration', document.getElementById('settings-terminal-notify-duration').checked);
            localStorage.setItem('terminal-notify-duration-seconds', String(Math.max(1, Math.min(86400, parseInt(document.getElementById('settings-terminal-notify-seconds').value, 10) || 10))));
            localStorage.setItem('terminal-browser-notifications', document.getElementById('settings-terminal-browser-notifications').checked);
            if (document.getElementById('settings-terminal-browser-notifications').checked && 'Notification' in window && Notification.permission === 'default') {
                try { await Notification.requestPermission(); } catch (e) {}
            }
            const concurrencyValue = elementId => {
                const value = Number.parseInt(document.getElementById(elementId).value, 10);
                return Number.isFinite(value) && value >= 0 ? value : 1;
            };
            const githubCheckConcurrency = concurrencyValue('settings-github-check-concurrency');
            const rcloneCheckConcurrency = concurrencyValue('settings-rclone-check-concurrency');
            const githubCheckInterval = Math.max(1, Math.min(1440, parseInt(document.getElementById('settings-github-autocheck-interval').value, 10) || 15));
            const rcloneCheckInterval = Math.max(1, Math.min(1440, parseInt(document.getElementById('settings-rclone-autocheck-interval').value, 10) || 30));
            localStorage.setItem('github-check-concurrency', String(githubCheckConcurrency));
            localStorage.setItem('rclone-check-concurrency', String(rcloneCheckConcurrency));
            localStorage.setItem('github-manual-check-all', document.getElementById('settings-github-manual-check-all').checked);
            localStorage.setItem('github-group-workspaces', document.getElementById('settings-github-group-workspaces').checked);
            localStorage.setItem('github-notifications-enabled', document.getElementById('settings-github-notifications-enabled').checked);
            localStorage.setItem('rclone-notifications-enabled', document.getElementById('settings-rclone-notifications-enabled').checked);
            localStorage.setItem('github-tray-notifications-enabled', document.getElementById('settings-github-tray-notifications-enabled').checked);
            localStorage.setItem('rclone-tray-notifications-enabled', document.getElementById('settings-rclone-tray-notifications-enabled').checked);
            localStorage.removeItem('github-notification-interval');
            localStorage.removeItem('rclone-notification-interval');
            localStorage.setItem('github-autocheck-enabled', document.getElementById('settings-github-autocheck-enabled').checked);
            localStorage.setItem('github-autocheck-interval', String(githubCheckInterval));
            localStorage.setItem('rclone-autocheck-enabled', document.getElementById('settings-rclone-autocheck-enabled').checked);
            localStorage.setItem('rclone-autocheck-interval', String(rcloneCheckInterval));
            const checkSettingsResponse = await fetch('/api/project-check-settings', {
                method:'POST', headers:{'Content-Type':'application/json'},
                body:JSON.stringify({
                    github:{enabled:document.getElementById('settings-github-autocheck-enabled').checked,
                        intervalMinutes:githubCheckInterval, concurrency:githubCheckConcurrency,
                        manualCheckAll:document.getElementById('settings-github-manual-check-all').checked,
                        notificationsEnabled:document.getElementById('settings-github-notifications-enabled').checked,
                        trayNotificationsEnabled:document.getElementById('settings-github-tray-notifications-enabled').checked},
                    rclone:{enabled:document.getElementById('settings-rclone-autocheck-enabled').checked,
                        intervalMinutes:rcloneCheckInterval, concurrency:rcloneCheckConcurrency,
                        notificationsEnabled:document.getElementById('settings-rclone-notifications-enabled').checked,
                        trayNotificationsEnabled:document.getElementById('settings-rclone-tray-notifications-enabled').checked}
                })
            });
            if (!checkSettingsResponse.ok) {
                alert('Could not save GitHub and Rclone check settings to tui_config.json.');
                return;
            }
            const checkSettingsData = await checkSettingsResponse.json();
            projectAutoCheckServerState = checkSettingsData.state || projectAutoCheckServerState;
            configureProjectAutoChecks();
            const projectActionVisibilityResponse = await fetch('/api/project-specific-action-visibility', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({hidden: getHiddenProjectSpecificActionIds()})
            });
            if (!projectActionVisibilityResponse.ok) {
                alert('Could not save project toolbar visibility settings to tui_config.json.');
                return;
            }
            const projectActionVisibilityData = await projectActionVisibilityResponse.json();
            applyProjectSpecificActionVisibility(projectActionVisibilityData.hidden || []);
            const selectedFont = selectedFontValue || "'Fira Code', Consolas, monospace";
            localStorage.setItem('terminal-font-family', selectedFont);
            
            const selectedFontSize = parseInt(document.getElementById('settings-font-size').value) || 14;
            localStorage.setItem('terminal-font-size', selectedFontSize);
            
            const selectedSidebarWidth = parseInt(document.getElementById('settings-sidebar-width').value) || 250;
            localStorage.setItem('sidebar-width', selectedSidebarWidth);
            
            // Apply sidebar width variable dynamically
            document.documentElement.style.setProperty('--sidebar-width', `${selectedSidebarWidth}px`);
            
            const selectedShowSidebarWorkspaces = document.getElementById('settings-show-sidebar-workspaces').checked;
            localStorage.setItem('show-sidebar-workspaces', selectedShowSidebarWorkspaces);
            
            const selectedShowPaths = document.getElementById('settings-show-paths').checked;
            localStorage.setItem('show-workspace-paths', selectedShowPaths);
            
            const selectedShowCategories = document.getElementById('settings-show-categories').checked;
            localStorage.setItem('show-workspace-categories', selectedShowCategories);

            const selectedShowWorkspaceBar = document.getElementById('settings-show-workspace-bar').checked;
            localStorage.setItem('show-workspace-bar', selectedShowWorkspaceBar);
            updateWorkspaceBar();
            
            const selectedContextMenu = document.getElementById('settings-context-menu').checked;
            localStorage.setItem('use-context-menu-actions', selectedContextMenu);

            const selectedUseRealDirPrompt = document.getElementById('settings-use-real-dir-prompt').checked;
            localStorage.setItem('use-real-dir-prompt', selectedUseRealDirPrompt);

            const codexLimitAutoRefresh = document.getElementById('settings-codex-limit-auto-refresh').checked;
            localStorage.setItem('codex-limit-auto-refresh', codexLimitAutoRefresh);
            localStorage.setItem('codex-limit-refresh-interval', document.getElementById('settings-codex-limit-refresh-interval').value || '5');
            localStorage.setItem('ai-usage-browser-cache-minutes', document.getElementById('settings-ai-usage-browser-cache').value || '0');
            localStorage.setItem('ai-usage-server-cache-seconds', document.getElementById('settings-ai-usage-server-cache').value || '0');
            startCodexLimitsAutoRefresh();

            const selectedAutoScroll = document.getElementById('settings-auto-scroll').checked;
            autoScrollEnabled = selectedAutoScroll;
            localStorage.setItem('auto-scroll-enabled', selectedAutoScroll);
            updateAutoScrollBtn();

            if (selectedContextMenu) {
                document.body.classList.add('context-menu-actions');
            } else {
                document.body.classList.remove('context-menu-actions');
            }
            
            const selectedDropdownHeight = parseInt(document.getElementById('settings-dropdown-height').value) || 240;
            localStorage.setItem('workspace-dropdown-height', selectedDropdownHeight);
            const listEl = document.getElementById('workspace-selector-options-list');
            if (listEl) {
                listEl.style.maxHeight = `${selectedDropdownHeight}px`;
            }

            // Current badge settings
            localStorage.setItem('cur-badge-text',   document.getElementById('settings-cur-badge-text').value.trim() || 'current');
            localStorage.setItem('cur-badge-size',   document.getElementById('settings-cur-badge-size').value || '10');
            localStorage.setItem('cur-badge-radius', document.getElementById('settings-cur-badge-radius').value || '4');
            localStorage.setItem('cur-badge-bold',   document.getElementById('settings-cur-badge-bold').checked);

            localStorage.setItem('selector-btn-theme', document.getElementById('settings-selector-btn-theme').checked);
            localStorage.setItem('diff-wrap-text', document.getElementById('settings-diff-wrap').checked);
            const showGitCommitHash = document.getElementById('settings-show-git-commit-hash').checked;
            localStorage.setItem('show-git-commit-hash', showGitCommitHash);
            document.body.classList.toggle('hide-git-commit-hash', !showGitCommitHash);
            localStorage.setItem('voice-continuous', document.getElementById('settings-voice-continuous').checked);
            localStorage.setItem('voice-use-python', document.getElementById('settings-voice-use-python').checked);
            localStorage.setItem('voice-manual-stop', document.getElementById('settings-voice-manual-stop').checked);
            localStorage.setItem('ai-rich-markdown', document.getElementById('settings-ai-rich-markdown').checked);
            const aiPopH = parseInt(document.getElementById('settings-ai-popover-height').value) || 600;
            localStorage.setItem('ai-popover-height', aiPopH);
            document.documentElement.style.setProperty('--ai-popover-max-height', aiPopH + 'px');
            const aiPopW = parseInt(document.getElementById('settings-ai-popover-width').value) || 380;
            localStorage.setItem('ai-popover-width', aiPopW);
            document.getElementById('ai-copilot-popover').style.width = aiPopW + 'px';

            const cmPopW = parseInt(document.getElementById('settings-cm-popover-width').value) || 480;
            localStorage.setItem('cm-popover-width', cmPopW);
            document.getElementById('code-merger-popover').style.width = cmPopW + 'px';
            
            localStorage.setItem('ai-custom-fallback-sign-toggle', document.getElementById('settings-ai-custom-fallback-sign-toggle').checked);
            localStorage.setItem('ai-custom-fallback-sign-text', document.getElementById('settings-ai-custom-fallback-sign-text').value.trim());
            
            const isReversed = document.getElementById('settings-ai-dropdown-reverse').checked;
            localStorage.setItem('ai-dropdown-reverse', isReversed);
            const popoverEl = document.getElementById('ai-copilot-popover');
            if (popoverEl) {
                if (isReversed) popoverEl.classList.add('ai-dropdown-reverse');
                else popoverEl.classList.remove('ai-dropdown-reverse');
            }
            
            const aiChatFS = document.getElementById('settings-ai-chat-font-size').value || '12';
            localStorage.setItem('ai-chat-font-size', aiChatFS);
            const chatHistoryEl = document.getElementById('ai-chat-history');
            if (chatHistoryEl) chatHistoryEl.style.fontSize = aiChatFS + 'px';

            // Re-apply selector button with latest setting
            if (activeProject) {
                const ap = projects.find(p => p.name === activeProject);
                if (ap) updateWorkspaceSelectorBtn(ap);
            }
            
            applySidebarWorkspacesVisibility();
            
            // Apply font family globally to the entire application body
            document.body.style.fontFamily = selectedFont;
            
            // Apply font family directly to parent container and active terminal instance
            const termDiv = document.getElementById('terminal-parent');
            if (termDiv) {
                termDiv.style.fontFamily = selectedFont;
            }
            
            terminalPanes.forEach(pane => {
                pane.term.options.fontFamily = selectedFont;
                pane.term.options.fontSize = selectedFontSize;
                // Force layout refit to apply character width adjustments immediately
                if (pane.fitAddon) {
                    try {
                        pane.fitAddon.fit();
                    } catch (e) {
                        // Ignore
                    }
                }
            });
            
            handleSearch(); // Re-render project list with updated path visibility
            closeSettingsModal();
        }

        async function saveTerminalLayoutState() {
            if (!activeProject) {
                localStorage.removeItem('active-project');
                return;
            }
            localStorage.setItem('active-project', activeProject);
            if (terminalTabRestoreDepth === 0) {
                const paneIds = terminalPanes.map(pane => pane.paneId);
                if (paneIds.length) {
                    const activePane = terminalPanes.find(pane => pane.element.classList.contains('active-pane')) || terminalPanes[0];
                    const activePaneId = activePane ? activePane.paneId : paneIds[0];

                    localStorage.setItem(terminalTabsStoragePrefix + activeProject, paneIds.join(','));
                    localStorage.setItem(terminalActiveTabStoragePrefix + activeProject, activePaneId);

                }
            }
        }

        async function restoreTerminalLayout(projectName, restoreGeneration = ++workspaceRestoreGeneration) {
            try {
                if (restoreGeneration !== workspaceRestoreGeneration) return;
                const currentProjDetails = projects.find(p => p.name === projectName) || {};
                
                activeProject = projectName;
                rcloneRefreshDestinationState(projectName);
                // Track focus history for fallback on session close
                wsfocusHistory = wsfocusHistory.filter(n => n !== projectName);
                wsfocusHistory.push(projectName);
                startStatsMonitoring();
                handleSearch();
                applySidebarWorkspacesVisibility();
                updateWorkspaceBar();
                
                document.getElementById('no-workspace-placeholder').style.display = 'none';
                document.getElementById('workspace-header').style.display = 'flex';
                document.getElementById('terminal-wrapper').style.display = 'flex';
                
                activeCustomHeaderName = 'Default';
                document.getElementById('active-project-name-text').innerText = currentProjDetails.label || currentProjDetails.name || projectName;
                
                // Update workspace selector button to show active workspace name + theme
                updateWorkspaceSelectorBtn(currentProjDetails);
                
                const pathBtn = document.getElementById('explorer-toggle-btn');
                if (pathBtn) {
                    if (currentProjDetails.path) {
                        pathBtn.dataset.path = currentProjDetails.path;
                    } else {
                        pathBtn.dataset.path = '';
                    }
                }
                
                document.getElementById('active-project-branch').style.display = 'none';
                document.title = "Workspaces";
                
                clearTerminalPanes();
                splitPaneCounter = 1;
                
                const parent = document.getElementById('terminal-parent');
                parent.innerHTML = '';
                parent.className = 'split-tabs';
                const useRealDir = localStorage.getItem('use-real-dir-prompt') === 'true';

                const savedPaneIds = getSavedTerminalPaneIds(projectName);
                const savedActivePaneId = localStorage.getItem(terminalActiveTabStoragePrefix + projectName) || savedPaneIds[0];
                terminalTabRestoreDepth++;
                try {
                    for (const paneId of savedPaneIds) {
                        if (restoreGeneration !== workspaceRestoreGeneration) return;
                        const paneNumber = Number.parseInt(paneId.split('-').pop(), 10);
                        if (Number.isFinite(paneNumber)) splitPaneCounter = Math.max(splitPaneCounter, paneNumber + 1);

                        const response = await fetch(`/api/session/${projectName}`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ paneId, useRealDirName: useRealDir, codexAccountId: getSelectedCodexUsageAccount(), kiroAccountId: getSelectedKiroUsageAccount() })
                        });
                        if (restoreGeneration !== workspaceRestoreGeneration) return;
                        if (!response.ok) {
                            const error = await response.json().catch(() => ({}));
                            throw new Error(error.error || `Failed to open terminal (HTTP ${response.status}).`);
                        }
                        createTerminalPane(projectName, paneId, currentProjDetails.theme);
                    }
                } finally {
                    terminalTabRestoreDepth = Math.max(0, terminalTabRestoreDepth - 1);
                }
                if (restoreGeneration !== workspaceRestoreGeneration) return;
                if (terminalPanes.length === 0) {
                    const fallbackResponse = await fetch(`/api/session/${encodeURIComponent(projectName)}`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ paneId: 'main', useRealDirName: useRealDir, codexAccountId: getSelectedCodexUsageAccount(), kiroAccountId: getSelectedKiroUsageAccount() })
                    });
                    if (restoreGeneration !== workspaceRestoreGeneration) return;
                    if (!fallbackResponse.ok) {
                        const error = await fallbackResponse.json().catch(() => ({}));
                        throw new Error(error.error || `Failed to open workspace terminal (HTTP ${fallbackResponse.status}).`);
                    }
                    createTerminalPane(projectName, 'main', currentProjDetails.theme);
                }
                await saveTerminalLayoutState();
                
                updateBookmarksDropdown();
                
                if (terminalPanes.length > 0) {
                    const activePane = terminalPanes.find(pane => pane.paneId === savedActivePaneId) || terminalPanes[0];
                    term = activePane.term;
                    fitAddon = activePane.fitAddon;
                    socket = activePane.socket;
                    document.querySelectorAll('.terminal-pane').forEach(p => p.classList.remove('active-pane'));
                    activePane.element.classList.add('active-pane');
                    updateTerminalTabs();
                    saveTerminalLayoutState();
                    setTimeout(() => {
                        try { activePane.fitAddon.fit(); } catch (e) {}
                        activePane.term.focus();
                    }, 100);
                } else {
                    updateTerminalTabs();
                }
                
                if (restoreGeneration !== workspaceRestoreGeneration) return;
                fetchProjects();
                animateWorkspaceTerminalContent();
            } catch (err) {
                if (restoreGeneration !== workspaceRestoreGeneration) return;
                console.error("Error restoring terminal layout:", err);
                throw err;
            }
        }

        function animateWorkspaceTerminalContent() {
            const terminalParent = document.getElementById('terminal-parent');
            if (!terminalParent || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
            terminalParent.classList.remove('workspace-content-enter');
            // Restart the short entrance animation after the restored panes are in place.
            void terminalParent.offsetWidth;
            terminalParent.classList.add('workspace-content-enter');
            window.setTimeout(() => terminalParent.classList.remove('workspace-content-enter'), 260);
        }

