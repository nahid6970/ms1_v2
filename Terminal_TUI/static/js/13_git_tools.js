        function restoreCustomButtonsForPane(paneId) {
            const saved = allCustomBtns || [];
            
            // Backwards compatibility for older saved buttons
            saved.forEach((item, i) => {
                const btnConfig = item.label !== undefined ? item : { label: item.label, data: item.data };
                addCustomButtonToPane(paneId, btnConfig, i);
            });
            const paneDiv = document.querySelector(`.terminal-pane[data-pane-id="${paneId}"]`);
            const addBtn = paneDiv?.querySelector('.terminal-pane-add-btn');
            if (addBtn) addBtn.style.top = `${36 + paneDiv.querySelectorAll('.terminal-pane-custom-btn').length * 30}px`;
        }

        function terminalCustomButtonVisibilityKey(button) {
            return JSON.stringify([String(button?.label || ''), String(button?.raw_data ?? button?.data ?? '')]);
        }

        function getHiddenTerminalCustomButtons() {
            try {
                const value = JSON.parse(localStorage.getItem('terminal-hidden-buttons') || '[]');
                return Array.isArray(value) ? value : [];
            } catch (_) { return []; }
        }

        function isTerminalCustomButtonHidden(button) {
            return getHiddenTerminalCustomButtons().includes(terminalCustomButtonVisibilityKey(button));
        }

        function refreshAllPaneCustomButtons() {
            document.querySelectorAll('.terminal-pane').forEach(pane => {
                pane.querySelectorAll('.terminal-pane-custom-btn').forEach(btn => btn.remove());
                const addBtn = pane.querySelector('.terminal-pane-add-btn');
                if (addBtn) addBtn.style.top = '36px';
                restoreCustomButtonsForPane(pane.dataset.paneId);
            });
        }

        function openTerminalButtonVisibilityModal() {
            document.getElementById('terminal-button-visibility-modal')?.remove();
            const overlay = document.createElement('div');
            overlay.id = 'terminal-button-visibility-modal';
            overlay.className = 'modal-overlay show';
            overlay.dataset.testid = 'terminal-button-visibility-modal';
            overlay.style.zIndex = '1300';
            overlay.addEventListener('click', event => { if (event.target === overlay) overlay.remove(); });

            const panel = document.createElement('div');
            panel.className = 'modal-content';
            panel.style.cssText = 'width:360px;max-width:92vw;max-height:80vh;padding:18px;display:flex;flex-direction:column;gap:12px;';
            const heading = document.createElement('div');
            heading.innerHTML = '<div style="font-weight:650;color:var(--text-primary);font-size:.95rem;">Terminal shortcut buttons</div><div style="color:var(--text-secondary);font-size:.72rem;margin-top:4px;">Choose which shortcuts appear along the terminal edge.</div>';
            panel.appendChild(heading);

            const list = document.createElement('div');
            list.style.cssText = 'display:flex;flex-direction:column;gap:3px;overflow:auto;';
            const buttons = Array.isArray(allCustomBtns) ? allCustomBtns : [];
            if (!buttons.length) {
                const empty = document.createElement('div');
                empty.textContent = 'No custom shortcut buttons yet. Add one with the + button.';
                empty.style.cssText = 'padding:10px 2px;color:var(--text-secondary);font-size:.76rem;';
                list.appendChild(empty);
            }
            const hidden = new Set(getHiddenTerminalCustomButtons());
            buttons.forEach(button => {
                const row = document.createElement('label');
                row.style.cssText = 'display:flex;align-items:center;gap:9px;padding:8px;border-radius:6px;color:var(--text-primary);font-size:.78rem;cursor:pointer;';
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.checked = !hidden.has(terminalCustomButtonVisibilityKey(button));
                checkbox.addEventListener('change', () => {
                    const nextHidden = new Set(getHiddenTerminalCustomButtons());
                    const key = terminalCustomButtonVisibilityKey(button);
                    if (checkbox.checked) nextHidden.delete(key);
                    else nextHidden.add(key);
                    localStorage.setItem('terminal-hidden-buttons', JSON.stringify([...nextHidden]));
                    refreshAllPaneCustomButtons();
                });
                const label = document.createElement('span');
                label.textContent = button.label || 'Unnamed button';
                row.append(checkbox, label);
                list.appendChild(row);
            });
            panel.appendChild(list);

            const footer = document.createElement('div');
            footer.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;border-top:1px solid var(--border-color);padding-top:10px;';
            const close = document.createElement('button');
            close.type = 'button';
            close.textContent = 'Done';
            close.style.cssText = 'padding:6px 14px;border:1px solid var(--accent-color);border-radius:6px;background:var(--accent-color);color:white;cursor:pointer;font-size:.76rem;';
            close.onclick = () => overlay.remove();
            footer.appendChild(close);
            panel.appendChild(footer);
            overlay.appendChild(panel);
            document.body.appendChild(overlay);
        }

        function _getCompatibleGitProxyModel() {
            const raw = (document.getElementById('git-ai-model-select')?.value || localStorage.getItem('git-ai-commit-model') || '').trim();
            return /^(?:codex:)?[A-Za-z0-9._-]{1,100}$/.test(raw) ? raw : 'gemini-2.5-flash';
        }

        function populateGitAIModelDropdown() {
            const sel = document.getElementById('git-ai-model-select');
            _populateAISuggestModelSelect(sel, 'git-ai-commit-model', () => {
                const commitModal = document.getElementById('git-commit-window-modal');
                const gitModal = document.getElementById('git-modal');
                return (commitModal && commitModal.classList.contains('show'))
                    || (gitModal && gitModal.classList.contains('show'));
            }, { includeAllProviders: true });
        }

        async function suggestGitCommitMessage() {
            const btn = document.getElementById('git-modal-ai-suggest-btn');
            const iconEl = document.getElementById('git-ai-suggest-icon');
            const statusEl = document.getElementById('git-status-msg');
            const textarea = document.getElementById('git-commit-msg');

            const apiKey = localStorage.getItem('gemini-api-key') || '';

            const modelSel = document.getElementById('git-ai-model-select');
            const savedModel = localStorage.getItem('git-ai-commit-model') || '';
            const model = (modelSel && modelSel.value) ? modelSel.value : (savedModel || 'gemini-2.5-flash');

            // Only diff against checked files — don't include unchecked/excluded ones
            const selectedFiles = getGitSelectedFiles();
            if (selectedFiles.length === 0) {
                statusEl.style.color = '#f59e0b';
                statusEl.innerText = 'No files checked. Select at least one file first.';
                setTimeout(() => { statusEl.innerText = ''; statusEl.style.color = 'var(--text-secondary)'; }, 3500);
                return;
            }

            // Show loading state on button
            btn.disabled = true;
            iconEl.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="animation:spin 0.8s linear infinite;"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';
            statusEl.style.color = 'var(--text-secondary)';
            statusEl.innerText = 'Analyzing changes with AI...';

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/suggest-commit`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ api_key: apiKey, model: model, files: selectedFiles })
                });
                const data = await res.json();

                if (!res.ok || data.error) {
                    statusEl.style.color = '#ef4444';
                    statusEl.innerText = data.error || 'AI suggestion failed.';
                    setTimeout(() => { statusEl.innerText = ''; statusEl.style.color = 'var(--text-secondary)'; }, 5000);
                    return;
                }

                if (data.suggestion) {
                    textarea.value = data.suggestion;
                    textarea.style.borderColor = 'var(--accent-color)';
                    setTimeout(() => { textarea.style.borderColor = 'var(--border-color)'; }, 1500);
                    statusEl.style.color = '#22c55e';
                    statusEl.innerText = 'AI commit message filled ✓';
                    setTimeout(() => { statusEl.innerText = ''; statusEl.style.color = 'var(--text-secondary)'; }, 3000);
                }
            } catch (e) {
                statusEl.style.color = '#ef4444';
                statusEl.innerText = 'Request failed: ' + e.message;
                setTimeout(() => { statusEl.innerText = ''; statusEl.style.color = 'var(--text-secondary)'; }, 5000);
            } finally {
                btn.disabled = false;
                iconEl.textContent = '✨';
            }
        }

        let gitIgnoreProposalProject = null;
        let gitIgnoreProposalAllowNoGit = false;

        async function suggestGitIgnorePreInit() {
            if (!activeProject) return;
            const project = activeProject;
            const button = document.getElementById('git-init-gitignore-btn');
            const icon = document.getElementById('git-init-gitignore-icon');
            const statusEl = document.getElementById('git-init-gitignore-status');
            const apiKey = localStorage.getItem('gemini-api-key') || '';

            const showStatus = (msg, color) => {
                statusEl.style.color = color || 'var(--text-secondary)';
                statusEl.textContent = msg;
                statusEl.style.display = msg ? '' : 'none';
            };

            const model = _getCompatibleGitProxyModel();
            button.disabled = true;
            icon.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="animation:spin 0.8s linear infinite;"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';
            showStatus('Scanning workspace…', 'var(--text-secondary)');
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(project)}/git/suggest-ignore`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ api_key: apiKey, model, allow_no_git: true })
                });
                const data = await response.json();
                if (!response.ok || data.error) throw new Error(data.error || 'GitIgnore suggestion failed.');
                if (activeProject !== project) throw new Error('Active workspace changed.');

                gitIgnoreProposalProject = project;
                gitIgnoreProposalAllowNoGit = true;
                document.getElementById('gitignore-ai-preview-location').textContent = `${data.exists ? 'Update existing' : 'Create new'} file: ${data.path}`;
                document.getElementById('gitignore-ai-scan-summary').textContent = `Scanned ${Number(data.files_scanned || 0).toLocaleString()} files in ${Number(data.directories_scanned || 0).toLocaleString()} folders.`;
                document.getElementById('gitignore-ai-preview-content').value = data.content || '';
                document.getElementById('gitignore-ai-save-status').textContent = data.exists
                    ? 'Review the merged rules before replacing the existing file.'
                    : 'Review the suggested rules before creating this file.';
                document.getElementById('gitignore-ai-save-status').style.color = 'var(--text-secondary)';
                document.getElementById('gitignore-ai-save-btn').textContent = data.exists ? 'Update .gitignore' : 'Create .gitignore';
                document.getElementById('gitignore-ai-preview-modal').classList.add('show');
                showStatus('Review suggestion above, then initialize when ready.', '#22c55e');
            } catch (error) {
                showStatus(`Failed: ${error.message}`, '#ef4444');
            } finally {
                button.disabled = false;
                icon.textContent = '✨';
            }
        }

        async function suggestGitIgnore() {
            if (!activeProject) return;
            const project = activeProject;
            const button = document.getElementById('gitignore-ai-suggest-btn');
            const icon = document.getElementById('gitignore-ai-suggest-icon');
            const status = document.getElementById('git-status-msg');
            const apiKey = localStorage.getItem('gemini-api-key') || '';
            const model = _getCompatibleGitProxyModel();
            button.disabled = true;
            icon.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="animation:spin 0.8s linear infinite;"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';
            status.style.color = 'var(--text-secondary)';
            status.textContent = 'Scanning all workspace paths and preparing .gitignore…';

            try {
                const response = await fetch(`/api/project/${encodeURIComponent(project)}/git/suggest-ignore`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ api_key: apiKey, model })
                });
                const data = await response.json();
                if (!response.ok || data.error) throw new Error(data.error || 'GitIgnore suggestion failed.');
                if (activeProject !== project) throw new Error('The active workspace changed before the suggestion finished.');

                gitIgnoreProposalProject = project;
                gitIgnoreProposalAllowNoGit = false;
                document.getElementById('gitignore-ai-preview-location').textContent = `${data.exists ? 'Update existing' : 'Create new'} file: ${data.path}`;
                document.getElementById('gitignore-ai-scan-summary').textContent = `Scanned ${Number(data.files_scanned || 0).toLocaleString()} files in ${Number(data.directories_scanned || 0).toLocaleString()} folders.`;
                document.getElementById('gitignore-ai-preview-content').value = data.content || '';
                document.getElementById('gitignore-ai-save-status').textContent = data.exists
                    ? 'Review the merged rules before replacing the existing file.'
                    : 'Review the suggested rules before creating this file.';
                document.getElementById('gitignore-ai-save-status').style.color = 'var(--text-secondary)';
                document.getElementById('gitignore-ai-save-btn').textContent = data.exists ? 'Update .gitignore' : 'Create .gitignore';
                document.getElementById('gitignore-ai-preview-modal').classList.add('show');
                status.style.color = '#22c55e';
                status.textContent = 'GitIgnore suggestion ready for review.';
            } catch (error) {
                status.style.color = '#ef4444';
                status.textContent = `AI GitIgnore failed: ${error.message}`;
            } finally {
                button.disabled = false;
                icon.textContent = '✨';
            }
        }

        function closeGitIgnorePreview() {
            document.getElementById('gitignore-ai-preview-modal').classList.remove('show');
        }

        let _gitDocsProposals = [];
        let _gitDocsProposalProject = null;

        function closeGitDocsMenu() {
            const menu = document.getElementById('git-docs-ai-menu');
            if (menu) menu.style.display = 'none';
            if (window._gitDocsMenuOutsideHandler) {
                document.removeEventListener('click', window._gitDocsMenuOutsideHandler);
                window._gitDocsMenuOutsideHandler = null;
            }
        }

        function toggleGitDocsMenu(e) {
            if (e) e.stopPropagation();
            const menu = document.getElementById('git-docs-ai-menu');
            const btn = document.getElementById('git-docs-ai-suggest-btn');
            if (!menu || (btn && btn.disabled)) return;
            const isOpen = menu.style.display === 'flex';
            if (isOpen) {
                closeGitDocsMenu();
                return;
            }
            const customWrap = document.getElementById('git-docs-custom-wrap');
            if (customWrap) customWrap.style.display = 'none';
            menu.style.display = 'flex';
            window._gitDocsMenuOutsideHandler = (ev) => {
                const wrap = document.getElementById('git-docs-ai-wrap');
                if (wrap && !wrap.contains(ev.target)) {
                    closeGitDocsMenu();
                }
            };
            setTimeout(() => document.addEventListener('click', window._gitDocsMenuOutsideHandler), 0);
        }

        function showGitDocsCustomInput() {
            const customWrap = document.getElementById('git-docs-custom-wrap');
            const input = document.getElementById('git-docs-custom-prompt');
            if (!customWrap) return;
            customWrap.style.display = 'flex';
            if (input) {
                input.focus();
            }
        }

        async function runGitDocsSuggest(mode) {
            if (!activeProject) return;
            const project = activeProject;
            const customInput = document.getElementById('git-docs-custom-prompt');
            const customPrompt = (customInput ? customInput.value : '').trim();
            if (mode === 'custom' && !customPrompt) {
                if (customInput) customInput.focus();
                return;
            }
            closeGitDocsMenu();

            const button = document.getElementById('git-docs-ai-suggest-btn');
            const icon = document.getElementById('git-docs-ai-suggest-icon');
            const status = document.getElementById('git-status-msg');
            const apiKey = localStorage.getItem('gemini-api-key') || '';
            const savedDocsModel = (() => {
                try { return (localStorage.getItem('tui-docs-model') || '').trim(); } catch (_) { return ''; }
            })();
            const compatibleDocsModel = /^(?:codex:)?[A-Za-z0-9._-]{1,100}$/.test(savedDocsModel) ? savedDocsModel : '';
            const model = compatibleDocsModel || _getCompatibleGitProxyModel();
            const selectedFiles = mode === 'uncommitted' ? getGitSelectedFiles() : null;

            button.disabled = true;
            icon.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="animation:spin 0.8s linear infinite;"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';
            status.style.color = 'var(--text-secondary)';
            status.textContent = mode === 'last_commit'
                ? 'Reading last commit and preparing .md updates…'
                : (mode === 'custom' ? 'Generating custom .md documentation updates…' : 'Analyzing uncommitted changes for .md updates…');

            try {
                const response = await fetch(`/api/project/${encodeURIComponent(project)}/git/suggest-docs`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        mode,
                        custom_prompt: customPrompt,
                        api_key: apiKey,
                        model,
                        files: selectedFiles,
                    })
                });
                const data = await response.json();
                if (!response.ok || data.error) throw new Error(data.error || 'Documentation suggestion failed.');
                if (activeProject !== project) throw new Error('The active workspace changed before the suggestion finished.');

                const updates = Array.isArray(data.updates) ? data.updates : [];
                if (data.applied) {
                    if (typeof refreshGitModalFiles === 'function' && activeProject === project) {
                        refreshGitModalFiles();
                    }
                    if (!updates.length) {
                        status.style.color = '#fbbf24';
                        status.textContent = data.reply ? `AI Docs: ${data.reply.slice(0, 140)}` : 'No .md files were modified.';
                        return;
                    }
                } else if (!updates.length) {
                    status.style.color = '#fbbf24';
                    status.textContent = 'AI did not propose any .md updates for these changes.';
                    return;
                }

                _gitDocsProposalProject = project;
                _gitDocsProposals = updates.map((u, i) => ({
                    path: u.path,
                    exists: !!u.exists,
                    action: u.action || 'replace',
                    summary: u.summary || '',
                    content: u.content || '',
                    checked: true,
                }));

                // Show in real git diff modal
                if (data.applied) {
                    // Files were already written, show actual git diff (all uncommitted changes)
                    openGitDiffModal('HEAD', '', project);
                    status.style.color = '#22c55e';
                    status.textContent = `Updated ${updates.length} .md file(s) via AI tools. Showing git diff.`;
                } else {
                    // Files not written yet
                    status.style.color = '#fbbf24';
                    status.textContent = 'Files not applied yet. Git diff only works after changes are written.';
                }
            } catch (error) {
                status.style.color = '#ef4444';
                status.textContent = `AI Docs failed: ${error.message}`;
            } finally {
                button.disabled = false;
                icon.textContent = '✨';
            }
        }

        function showGitDocsInDiffModal(project, updates, originalContents, mode, model, applied) {
            // Build a fake diff structure that the git diff modal can display
            const modal = document.getElementById('git-diff-modal');
            const label = document.getElementById('git-diff-label');
            const statsEl = document.getElementById('git-diff-stats');
            const fileList = document.getElementById('git-diff-file-list');
            const content = document.getElementById('git-diff-content');

            const modeLabel = mode === 'last_commit' ? 'Last commit (HEAD)' : (mode === 'custom' ? 'Custom prompt' : 'Uncommitted changes');
            label.innerText = `AI Docs: ${project} • ${modeLabel} • ${model}`;
            statsEl.innerText = `${updates.length} .md file${updates.length !== 1 ? 's' : ''}`;
            
            fileList.innerHTML = '';
            const statusColor = { 'M': '#f59e0b', 'A': '#34d399' };
            const statusLabel = { 'M': 'M', 'A': 'A' };
            
            updates.forEach((u, idx) => {
                const status = u.exists ? 'M' : 'A';
                const row = document.createElement('div');
                const sc = statusColor[status] || '#94a3b8';
                row.style.cssText = `padding:5px 10px; cursor:pointer; display:flex; align-items:center; gap:6px; font-size:0.72rem; font-family:'Fira Code',monospace; transition:background 0.1s; border-left:2px solid transparent;`;
                row.innerHTML = `<span style="color:${sc};font-weight:700;flex-shrink:0;">${statusLabel[status]}</span><span style="color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${u.path}">${u.path.split('/').pop()}</span>`;
                row.title = u.path;
                row.onmouseenter = () => { if (!row.classList.contains('active-diff-file')) row.style.backgroundColor = 'rgba(255,255,255,0.05)'; };
                row.onmouseleave = () => { if (!row.classList.contains('active-diff-file')) row.style.backgroundColor = ''; };
                row.onclick = () => {
                    fileList.querySelectorAll('.active-diff-file').forEach(r => {
                        r.classList.remove('active-diff-file');
                        r.style.backgroundColor = '';
                        r.style.borderLeftColor = 'transparent';
                    });
                    row.classList.add('active-diff-file');
                    row.style.backgroundColor = 'rgba(56,189,248,0.08)';
                    row.style.borderLeftColor = '#38bdf8';
                    renderAIDocsDiff(u.content, originalContents[idx], u.path);
                };
                fileList.appendChild(row);
            });

            // Auto-select first file
            if (fileList.firstChild) fileList.firstChild.click();
            
            modal.classList.add('show');
        }

        function renderAIDocsDiff(newContent, oldContent, filename) {
            const content = document.getElementById('git-diff-content');
            if (!oldContent || oldContent.trim() === '') {
                // New file - just show the content
                content.innerHTML = `<div style="padding:8px 12px; color:#64748b; font-size:0.72rem; font-family:'Fira Code',monospace; border-bottom:1px solid var(--border-color);">New file: ${filename}</div>` +
                    `<pre style="margin:0; padding:12px 16px; font-family:'Fira Code',monospace; font-size:0.76rem; line-height:1.5; white-space:pre-wrap; word-break:break-all; color:var(--text-primary);">${newContent.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre>`;
                return;
            }

            // Generate unified diff format with context (like git diff)
            const oldLines = (oldContent || '').split('\n');
            const newLines = (newContent || '').split('\n');
            const html = [];
            
            html.push(`<div style="padding:8px 12px; color:#64748b; font-size:0.72rem; font-family:'Fira Code',monospace; border-bottom:1px solid var(--border-color);">File: ${filename}</div>`);
            
            const contextLines = 3;
            let lineNumOld = 1;
            let lineNumNew = 1;
            let i = 0;
            
            // Skip identical lines at the start
            while (i < Math.min(oldLines.length, newLines.length) && oldLines[i] === newLines[i]) {
                i++;
                lineNumOld++;
                lineNumNew++;
            }
            
            if (i >= Math.max(oldLines.length, newLines.length)) {
                // No changes
                content.innerHTML = `<div style="padding:12px 16px; color:var(--text-secondary); font-size:0.75rem; font-style:italic;">No changes detected</div>`;
                return;
            }
            
            // Show changes with context
            while (i < Math.max(oldLines.length, newLines.length)) {
                // Find next difference
                const startDiff = i;
                
                // Skip to find where changes start (already at a difference)
                // Find where changes end
                let endDiff = i;
                while (endDiff < Math.max(oldLines.length, newLines.length)) {
                    if (endDiff < Math.min(oldLines.length, newLines.length) && oldLines[endDiff] === newLines[endDiff]) {
                        // Check if there's another change within context range
                        let foundMore = false;
                        for (let j = 1; j <= contextLines * 2 && endDiff + j < Math.max(oldLines.length, newLines.length); j++) {
                            if (endDiff + j >= oldLines.length || endDiff + j >= newLines.length || 
                                oldLines[endDiff + j] !== newLines[endDiff + j]) {
                                foundMore = true;
                                break;
                            }
                        }
                        if (!foundMore) break;
                    }
                    endDiff++;
                }
                
                // Add context before (if not at start)
                const contextStart = Math.max(startDiff - contextLines, 0);
                if (contextStart > 0 && startDiff > 0) {
                    html.push(`<div style="padding:4px 12px; color:#64748b; font-size:0.7rem; text-align:center;">...</div>`);
                }
                
                for (let j = contextStart; j < startDiff; j++) {
                    if (j < oldLines.length) {
                        const escaped = (' ' + oldLines[j]).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                        const oldNum = lineNumOld - (startDiff - j);
                        const newNum = lineNumNew - (startDiff - j);
                        html.push(`<div style="display:grid; grid-template-columns:40px 40px 1fr; font-size:0.76rem; font-family:'Fira Code',monospace; line-height:1.5; padding:0 8px;"><span style="color:#94a3b8; text-align:right; padding-right:8px; user-select:none;">${oldNum}</span><span style="color:#94a3b8; text-align:right; padding-right:8px; user-select:none;">${newNum}</span><span style="color:var(--text-muted);">${escaped}</span></div>`);
                    }
                }
                
                // Show the actual changes
                for (let j = startDiff; j < endDiff; j++) {
                    const oldLine = oldLines[j];
                    const newLine = newLines[j];
                    
                    if (oldLine === undefined && newLine !== undefined) {
                        // Added line
                        const escaped = ('+' + newLine).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                        html.push(`<div style="display:grid; grid-template-columns:40px 40px 1fr; font-size:0.76rem; font-family:'Fira Code',monospace; line-height:1.5; padding:0 8px; background:rgba(52,211,153,0.1);"><span style="color:#94a3b8; text-align:right; padding-right:8px; user-select:none;"></span><span style="color:#94a3b8; text-align:right; padding-right:8px; user-select:none;">${lineNumNew++}</span><span style="color:#34d399;">${escaped}</span></div>`);
                    } else if (oldLine !== undefined && newLine === undefined) {
                        // Deleted line
                        const escaped = ('-' + oldLine).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                        html.push(`<div style="display:grid; grid-template-columns:40px 40px 1fr; font-size:0.76rem; font-family:'Fira Code',monospace; line-height:1.5; padding:0 8px; background:rgba(248,113,113,0.1);"><span style="color:#94a3b8; text-align:right; padding-right:8px; user-select:none;">${lineNumOld++}</span><span style="color:#94a3b8; text-align:right; padding-right:8px; user-select:none;"></span><span style="color:#f87171;">${escaped}</span></div>`);
                    } else if (oldLine !== newLine) {
                        // Changed line - show as delete + add
                        const escapedOld = ('-' + oldLine).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                        const escapedNew = ('+' + newLine).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                        html.push(`<div style="display:grid; grid-template-columns:40px 40px 1fr; font-size:0.76rem; font-family:'Fira Code',monospace; line-height:1.5; padding:0 8px; background:rgba(248,113,113,0.1);"><span style="color:#94a3b8; text-align:right; padding-right:8px; user-select:none;">${lineNumOld++}</span><span style="color:#94a3b8; text-align:right; padding-right:8px; user-select:none;"></span><span style="color:#f87171;">${escapedOld}</span></div>`);
                        html.push(`<div style="display:grid; grid-template-columns:40px 40px 1fr; font-size:0.76rem; font-family:'Fira Code',monospace; line-height:1.5; padding:0 8px; background:rgba(52,211,153,0.1);"><span style="color:#94a3b8; text-align:right; padding-right:8px; user-select:none;"></span><span style="color:#94a3b8; text-align:right; padding-right:8px; user-select:none;">${lineNumNew++}</span><span style="color:#34d399;">${escapedNew}</span></div>`);
                    } else {
                        // Unchanged line in the middle of a hunk
                        const escaped = (' ' + oldLine).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                        html.push(`<div style="display:grid; grid-template-columns:40px 40px 1fr; font-size:0.76rem; font-family:'Fira Code',monospace; line-height:1.5; padding:0 8px;"><span style="color:#94a3b8; text-align:right; padding-right:8px; user-select:none;">${lineNumOld++}</span><span style="color:#94a3b8; text-align:right; padding-right:8px; user-select:none;">${lineNumNew++}</span><span style="color:var(--text-muted);">${escaped}</span></div>`);
                    }
                }
                
                // Add context after
                const contextEnd = Math.min(Math.max(oldLines.length, newLines.length), endDiff + contextLines);
                for (let j = endDiff; j < contextEnd; j++) {
                    const line = j < oldLines.length ? oldLines[j] : newLines[j];
                    if (line !== undefined) {
                        const escaped = (' ' + line).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                        html.push(`<div style="display:grid; grid-template-columns:40px 40px 1fr; font-size:0.76rem; font-family:'Fira Code',monospace; line-height:1.5; padding:0 8px;"><span style="color:#94a3b8; text-align:right; padding-right:8px; user-select:none;">${lineNumOld++}</span><span style="color:#94a3b8; text-align:right; padding-right:8px; user-select:none;">${lineNumNew++}</span><span style="color:var(--text-muted);">${escaped}</span></div>`);
                    }
                }
                
                // Move to next section
                i = endDiff + contextLines;
            }
            
            content.innerHTML = html.join('');
        }

        function closeGitDocsPreview() {
            document.getElementById('git-docs-ai-preview-modal').classList.remove('show');
        }

        function _syncActiveGitDocTextarea() {
            const ta = document.getElementById('git-docs-ai-preview-content');
            if (ta && _gitDocsActiveIdx >= 0 && _gitDocsProposals[_gitDocsActiveIdx]) {
                _gitDocsProposals[_gitDocsActiveIdx].content = ta.value;
            }
        }

        function renderGitDocsPreviewList() {
            const listEl = document.getElementById('git-docs-ai-file-list');
            if (!listEl) return;
            listEl.innerHTML = '';
            _gitDocsProposals.forEach((item, idx) => {
                const row = document.createElement('div');
                row.style.cssText = `display:flex; align-items:center; gap:7px; padding:7px 8px; border-radius:6px; cursor:pointer; border:1px solid ${idx === _gitDocsActiveIdx ? 'rgba(56,189,248,0.45)' : 'transparent'}; background:${idx === _gitDocsActiveIdx ? 'rgba(56,189,248,0.1)' : 'transparent'};`;
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = !!item.checked;
                cb.style.cssText = 'margin:0; accent-color:#38bdf8; cursor:pointer; flex-shrink:0;';
                cb.onclick = (e) => {
                    e.stopPropagation();
                    item.checked = cb.checked;
                };
                const info = document.createElement('div');
                info.style.cssText = 'min-width:0; flex:1;';
                const nameEl = document.createElement('div');
                nameEl.style.cssText = 'font-size:0.74rem; font-weight:600; color:var(--text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;';
                nameEl.textContent = item.path;
                nameEl.title = item.path;
                const badgeEl = document.createElement('div');
                const act = item.action || (item.exists ? 'replace' : 'create');
                const actLabel = !item.exists ? 'Create new' : (act === 'prepend' ? 'Prepend entry' : (act === 'append' ? 'Append section' : 'Replace file'));
                badgeEl.style.cssText = `font-size:0.62rem; color:${item.exists ? '#38bdf8' : '#4ade80'};`;
                badgeEl.textContent = actLabel;
                info.appendChild(nameEl);
                info.appendChild(badgeEl);
                row.appendChild(cb);
                row.appendChild(info);
                row.onclick = () => selectGitDocsPreviewFile(idx);
                listEl.appendChild(row);
            });
        }

        function selectGitDocsPreviewFile(idx) {
            _syncActiveGitDocTextarea();
            if (!_gitDocsProposals[idx]) return;
            _gitDocsActiveIdx = idx;
            const item = _gitDocsProposals[idx];
            const summaryEl = document.getElementById('git-docs-ai-active-summary');
            const ta = document.getElementById('git-docs-ai-preview-content');
            const rendered = document.getElementById('git-docs-ai-preview-rendered');
            const toggleBtn = document.getElementById('git-docs-ai-view-toggle');
            const toggleText = document.getElementById('git-docs-ai-view-toggle-text');
            
            if (summaryEl) {
                summaryEl.textContent = `${item.path}${item.summary ? ' — ' + item.summary : ''}`;
            }
            
            if (ta && item.content) {
                ta.value = item.content || '';
                
                // Only show diff if we have original content AND it's not empty
                const hasOriginal = item.originalContent !== undefined && 
                                   item.originalContent !== null && 
                                   item.originalContent.trim().length > 0;
                
                if (hasOriginal && _gitDocsShowDiff) {
                    if (toggleBtn) toggleBtn.style.display = 'block';
                    
                    // Generate simple line-by-line diff
                    const oldLines = (item.originalContent || '').split('\n');
                    const newLines = (item.content || '').split('\n');
                    const diffHtml = generateSimpleDiff(oldLines, newLines);
                    
                    if (rendered) {
                        rendered.innerHTML = diffHtml;
                        rendered.style.display = 'block';
                    }
                    ta.style.display = 'none';
                    if (toggleText) toggleText.textContent = 'Edit';
                } else if (hasOriginal && !_gitDocsShowDiff) {
                    // Edit mode
                    if (toggleBtn) toggleBtn.style.display = 'block';
                    if (rendered) rendered.style.display = 'none';
                    ta.style.display = 'block';
                    if (toggleText) toggleText.textContent = 'Diff View';
                } else {
                    // No original content or empty - just show new content in edit mode
                    if (toggleBtn) toggleBtn.style.display = 'none';
                    if (rendered) rendered.style.display = 'none';
                    ta.style.display = 'block';
                }
            }
            renderGitDocsPreviewList();
        }

        function generateSimpleDiff(oldLines, newLines) {
            // Generate a unified diff format showing only changed sections with 3 lines of context
            const html = [];
            const contextLines = 3;
            let i = 0;
            
            while (i < Math.max(oldLines.length, newLines.length)) {
                // Find next difference
                while (i < Math.min(oldLines.length, newLines.length) && oldLines[i] === newLines[i]) {
                    i++;
                }
                
                if (i >= Math.max(oldLines.length, newLines.length)) break;
                
                // Found a difference - find the range
                const startDiff = i;
                let endDiff = i;
                
                // Extend range to include all consecutive changes
                while (endDiff < Math.max(oldLines.length, newLines.length)) {
                    if (endDiff < Math.min(oldLines.length, newLines.length) && oldLines[endDiff] === newLines[endDiff]) {
                        // Check if there's another change within context range
                        let foundMore = false;
                        for (let j = 1; j <= contextLines * 2 && endDiff + j < Math.max(oldLines.length, newLines.length); j++) {
                            if (endDiff + j >= oldLines.length || endDiff + j >= newLines.length || 
                                oldLines[endDiff + j] !== newLines[endDiff + j]) {
                                foundMore = true;
                                break;
                            }
                        }
                        if (!foundMore) break;
                    }
                    endDiff++;
                }
                
                // Add context before
                const contextStart = Math.max(0, startDiff - contextLines);
                for (let j = contextStart; j < startDiff; j++) {
                    if (j < oldLines.length) {
                        const escaped = (oldLines[j] || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                        html.push(`<div style="color:#94a3b8;padding:0 4px;"><span style="display:inline-block;width:16px;user-select:none;color:#64748b;"> </span>${escaped}</div>`);
                    }
                }
                
                // Show the actual changes
                for (let j = startDiff; j < endDiff; j++) {
                    const oldLine = oldLines[j];
                    const newLine = newLines[j];
                    
                    if (oldLine === undefined && newLine !== undefined) {
                        // Added line
                        const escaped = newLine.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                        html.push(`<div style="color:#22c55e;background:rgba(34,197,94,0.12);padding:0 4px;"><span style="display:inline-block;width:16px;user-select:none;font-weight:600;">+</span>${escaped}</div>`);
                    } else if (oldLine !== undefined && newLine === undefined) {
                        // Removed line
                        const escaped = oldLine.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                        html.push(`<div style="color:#ef4444;background:rgba(239,68,68,0.12);padding:0 4px;"><span style="display:inline-block;width:16px;user-select:none;font-weight:600;">-</span>${escaped}</div>`);
                    } else if (oldLine !== newLine) {
                        // Changed line - show both
                        const escapedOld = oldLine.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                        const escapedNew = newLine.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                        html.push(`<div style="color:#ef4444;background:rgba(239,68,68,0.12);padding:0 4px;"><span style="display:inline-block;width:16px;user-select:none;font-weight:600;">-</span>${escapedOld}</div>`);
                        html.push(`<div style="color:#22c55e;background:rgba(34,197,94,0.12);padding:0 4px;"><span style="display:inline-block;width:16px;user-select:none;font-weight:600;">+</span>${escapedNew}</div>`);
                    } else {
                        // Unchanged line in the middle of a hunk
                        const escaped = oldLine.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                        html.push(`<div style="color:#94a3b8;padding:0 4px;"><span style="display:inline-block;width:16px;user-select:none;color:#64748b;"> </span>${escaped}</div>`);
                    }
                }
                
                // Add context after
                const contextEnd = Math.min(Math.max(oldLines.length, newLines.length), endDiff + contextLines);
                for (let j = endDiff; j < contextEnd; j++) {
                    const line = j < oldLines.length ? oldLines[j] : newLines[j];
                    if (line !== undefined) {
                        const escaped = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                        html.push(`<div style="color:#94a3b8;padding:0 4px;"><span style="display:inline-block;width:16px;user-select:none;color:#64748b;"> </span>${escaped}</div>`);
                    }
                }
                
                // Add separator if there's more
                i = endDiff + contextLines;
                if (i < Math.max(oldLines.length, newLines.length) - contextLines) {
                    html.push(`<div style="color:#64748b;padding:4px;font-size:0.7rem;text-align:center;">···</div>`);
                }
            }
            
            return html.length > 0 ? html.join('') : '<div style="padding:12px;color:var(--text-muted);font-style:italic;">No changes</div>';
        }

        function toggleGitDocsViewMode() {
            _gitDocsShowDiff = !_gitDocsShowDiff;
            selectGitDocsPreviewFile(_gitDocsActiveIdx);
        }

        async function saveGitDocsProposal() {
            _syncActiveGitDocTextarea();
            const project = _gitDocsProposalProject;
            if (!project) return;
            const selected = _gitDocsProposals.filter(p => p.checked);
            const status = document.getElementById('git-docs-ai-save-status');
            if (!selected.length) {
                status.style.color = '#fbbf24';
                status.textContent = 'Select at least one .md file to apply.';
                return;
            }
            const button = document.getElementById('git-docs-ai-save-btn');
            button.disabled = true;
            status.style.color = 'var(--text-secondary)';
            status.textContent = `Writing ${selected.length} file(s)…`;
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(project)}/git/save-docs`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        updates: selected.map(s => ({ path: s.path, action: s.action || 'replace', content: s.content }))
                    })
                });
                const data = await response.json();
                if (!response.ok || data.error) throw new Error(data.error || 'Could not save documentation updates.');
                closeGitDocsPreview();
                const gitStatus = document.getElementById('git-status-msg');
                if (gitStatus) {
                    gitStatus.style.color = '#22c55e';
                    gitStatus.textContent = `Updated ${data.saved.join(', ')}.`;
                }
                if (typeof refreshGitModalFiles === 'function' && activeProject === project) {
                    refreshGitModalFiles();
                } else if (typeof openGitModal === 'function' && activeProject === project) {
                    openGitModal();
                }
            } catch (error) {
                status.style.color = '#ef4444';
                status.textContent = String(error.message || error);
            } finally {
                button.disabled = false;
            }
        }

        async function saveGitIgnoreProposal() {
            const project = gitIgnoreProposalProject;
            if (!project) return;
            const button = document.getElementById('gitignore-ai-save-btn');
            const status = document.getElementById('gitignore-ai-save-status');
            button.disabled = true;
            status.style.color = 'var(--text-secondary)';
            status.textContent = 'Saving .gitignore…';
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(project)}/git/gitignore`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ content: document.getElementById('gitignore-ai-preview-content').value, allow_no_git: gitIgnoreProposalAllowNoGit })
                });
                const data = await response.json();
                if (!response.ok || data.error) throw new Error(data.error || 'Could not save .gitignore.');
                closeGitIgnorePreview();
                await refreshGitChangedFilesAfterIgnoreSave(project);
                if (gitIgnoreProposalAllowNoGit) {
                    const preInitStatus = document.getElementById('git-init-gitignore-status');
                    if (preInitStatus) { preInitStatus.style.color = '#22c55e'; preInitStatus.textContent = '.gitignore saved ✓ — ready to initialize.'; preInitStatus.style.display = ''; }
                } else {
                    const gitStatus = document.getElementById('git-status-msg');
                    gitStatus.style.color = '#22c55e';
                    gitStatus.textContent = '.gitignore saved and changed files refreshed.';
                }
                gitIgnoreProposalAllowNoGit = false;
                if (typeof updateStatsMonitor === 'function') updateStatsMonitor();
            } catch (error) {
                status.style.color = '#ef4444';
                status.textContent = error.message;
            } finally {
                button.disabled = false;
            }
        }

        async function refreshGitChangedFilesAfterIgnoreSave(project) {
            if (activeProject !== project) return;
            const filesEl = document.getElementById('git-changed-files');
            const subtitleEl = document.getElementById('git-modal-subtitle');
            if (!filesEl || !subtitleEl) return;
            try {
                const response = await fetch(`/api/project/${encodeURIComponent(project)}/git/files`);
                const data = await response.json();
                if (!response.ok || data.error) throw new Error(data.error || 'Could not refresh changed files.');
                const files = data.files || [];
                const previousSelection = window._gitCheckedFiles instanceof Set ? window._gitCheckedFiles : new Set();
                const patterns = gitExcludeGetPatterns();
                window._gitCheckedFiles = new Set(files
                    .filter(file => previousSelection.has(file.path) || (!previousSelection.size && !gitExcludeMatches(file.path, patterns)))
                    .map(file => file.path));
                if (!files.length) {
                    filesEl.innerHTML = '<div style="padding: 10px 14px; color: var(--text-secondary); font-size: 0.8rem; font-style: italic;">No changed files in this workspace folder.</div>';
                    subtitleEl.innerText = 'No changes to commit';
                    return;
                }
                subtitleEl.innerText = `${files.length} file${files.length !== 1 ? 's' : ''} changed`;
                const selected = window._gitCheckedFiles;
                filesEl.innerHTML = `
                    <div id="git-file-selection-header" data-testid="git-file-selection-header" style="position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:10px;padding:5px 14px;border-bottom:1px solid var(--border-color);background:var(--bg-sidebar);">
                        <input type="checkbox" id="git-files-check-all" ${selected.size === files.length ? 'checked' : ''} title="Select / deselect all"
                            style="width:13px;height:13px;accent-color:var(--accent-color);cursor:pointer;flex-shrink:0;" onchange="gitToggleAllFiles(this.checked)">
                        <span id="git-files-selection-summary" style="font-size:0.72rem;color:var(--text-muted);user-select:none;display:flex;align-items:center;gap:8px;"><span id="git-files-checked-count" style="color:var(--text-primary);font-weight:700;">${selected.size} / ${files.length}</span><span>selected</span><span id="git-files-selected-size" style="padding:2px 7px;border-radius:10px;background:rgba(34,197,94,.12);color:#4ade80;font-weight:600;">${gitFormatBytes(files.filter(f => selected.has(f.path)).reduce((sum, f) => sum + (f.size || 0), 0))}</span>${files.some(file => file.binary) ? '<span id="git-binary-warning" role="img" aria-label="Binary file detected" title="At least one changed file appears to be binary" style="width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;color:#fb7185;cursor:help;"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m10.3 3.9-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.1l-8-14a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/></svg></span>' : ''}</span>
                    </div>
                    ${files.map(file => `
                    <div class="git-file-row" data-testid="git-file-row" data-size="${file.size || 0}" data-binary="${file.binary ? 'true' : 'false'}" style="display:flex; align-items:center; gap:10px; padding:6px 14px; border-bottom:1px solid var(--border-color); font-family:'Fira Code',monospace; font-size:0.78rem;">
                        <input type="checkbox" class="git-file-check" data-path="${escapeHtml(file.path)}" ${selected.has(file.path) ? 'checked' : ''}
                            style="width:13px;height:13px;accent-color:var(--accent-color);cursor:pointer;flex-shrink:0;" onchange="gitFileCheckChanged()">
                        <span style="color:${escapeHtml(file.color)};font-weight:600;min-width:90px;font-size:0.7rem;text-transform:uppercase;">${escapeHtml(file.label)}</span>
                        <span style="color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">${escapeHtml(file.path)}</span>
                        <span class="git-file-size" title="${file.binary ? 'Binary file detected; size is based on current working copy' : 'Approximate current file size; Git compression and deltas can change actual transfer size'}" style="flex-shrink:0;padding:2px 6px;border-radius:9px;font-size:.66rem;font-family:inherit;${gitSizeBadgeStyle(file.size || 0, !!file.binary)}">${file.binary ? 'BINARY · ' : ''}${gitFormatBytes(file.size || 0)}</span>
                    </div>`).join('')}`;
                const allCheckbox = document.getElementById('git-files-check-all');
                if (allCheckbox && selected.size > 0 && selected.size < files.length) allCheckbox.indeterminate = true;
            } catch (error) {
                console.warn('Could not refresh Git changed files after saving .gitignore:', error);
            }
        }

        async function runGitCommit() {
            const msg = document.getElementById('git-commit-msg').value.trim();
            const addAll = document.getElementById('git-add-all').checked;
            const doPush = document.getElementById('git-do-push').checked;
            const selectedFiles = getGitSelectedFiles();
            const statusEl = document.getElementById('git-status-msg');
            const btn = document.getElementById('git-commit-btn');

            if (!msg) {
                document.getElementById('git-commit-msg').style.borderColor = '#ef4444';
                setTimeout(() => document.getElementById('git-commit-msg').style.borderColor = 'var(--border-color)', 1500);
                return;
            }

            btn.disabled = true;
            btn.innerHTML = `<span style="opacity:0.7;">Running...</span>`;
            statusEl.style.color = 'var(--text-secondary)';
            statusEl.innerText = doPush ? 'Committing and pushing...' : 'Committing...';

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/commit`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ message: msg, add_all: addAll, push: doPush, files: selectedFiles })
                });
                const data = await res.json();

                if (!res.ok || data.error) {
                    showGitCommitError(data.error || 'Operation failed.');
                    btn.disabled = false;
                    btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="4"/><line x1="1.05" y1="12" x2="7" y2="12"/><line x1="17.01" y1="12" x2="22.96" y2="12"/></svg> Commit`;
                    return;
                }

                if (data.push_error) {
                    statusEl.style.color = '#f59e0b';
                    statusEl.innerText = `Committed ✓  Push failed: ${data.push_error}`;
                } else if (data.pushed) {
                    statusEl.style.color = '#22c55e';
                    statusEl.innerText = `Committed & pushed ✓`;
                } else {
                    statusEl.style.color = '#22c55e';
                    statusEl.innerText = `Committed ✓`;
                }

                btn.innerHTML = '✓ Done';
                setTimeout(() => {
                    closeGitSubModal('commit');
                    btn.disabled = false;
                    btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="4"/><line x1="1.05" y1="12" x2="7" y2="12"/><line x1="17.01" y1="12" x2="22.96" y2="12"/></svg> Commit`;
                    const msgInput = document.getElementById('git-commit-msg');
                    if (msgInput) msgInput.value = '';
                }, 1200);

                // Refresh git status + past commits in the hub
                updateStatsMonitor();
                refreshPastCommits();
                // Refresh changed-files count badge
                fetch(`/api/project/${encodeURIComponent(activeProject)}/git/files`).then(r => r.ok ? r.json() : null).then(fdata => {
                    if (!fdata) return;
                    const count = (fdata.files || []).length;
                    const badge = document.getElementById('git-commit-tile-badge');
                    const sub = document.getElementById('git-modal-subtitle');
                    const csub = document.getElementById('git-commit-window-subtitle');
                    if (badge) { badge.innerText = String(count); badge.style.display = count > 0 ? 'inline-flex' : 'none'; }
                    if (sub) sub.innerText = count > 0 ? `${count} file${count !== 1 ? 's' : ''} changed` : 'Clean';
                    if (csub) csub.innerText = count > 0 ? `${count} file${count !== 1 ? 's' : ''} changed` : 'No changes to commit';
                }).catch(() => {});
            } catch (e) {
                showGitCommitError(`Connection error: ${e?.message || e || 'Could not reach the server.'}`);
                btn.disabled = false;
                btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="4"/><line x1="1.05" y1="12" x2="7" y2="12"/><line x1="17.01" y1="12" x2="22.96" y2="12"/></svg> Commit`;
            }
        }

        function showGitCommitError(errorText) {
            const statusEl = document.getElementById('git-status-msg');
            if (!statusEl) return;
            const fullError = String(errorText || 'Unknown error');
            const summary = fullError.split(/\r?\n/, 1)[0].trim() || 'The Git operation failed.';
            statusEl.style.cssText = 'margin-top:10px;padding:10px 12px;text-align:left;background:rgba(239,68,68,.08);border:1px solid rgba(239,68,68,.32);border-radius:8px;color:#fca5a5;font-size:.78rem;line-height:1.45;overflow-wrap:anywhere;';
            statusEl.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;"><span style="font-weight:600;color:#f87171;">⚠ Error occurred</span><button type="button" onclick="copyGitCommitError()" style="flex-shrink:0;padding:4px 9px;border:1px solid rgba(248,113,113,.4);border-radius:5px;background:rgba(239,68,68,.12);color:#fecaca;cursor:pointer;font:inherit;font-size:.72rem;">Copy error</button></div><div title="${escapeHtml(fullError)}" style="margin-top:5px;max-height:66px;overflow:auto;white-space:pre-wrap;color:#fca5a5;">${escapeHtml(summary)}</div>`;
            statusEl.dataset.fullError = fullError;
        }

        async function copyGitCommitError() {
            const statusEl = document.getElementById('git-status-msg');
            const button = statusEl?.querySelector('button');
            if (!statusEl?.dataset.fullError) return;
            try {
                await navigator.clipboard.writeText(statusEl.dataset.fullError);
                if (button) { button.textContent = 'Copied'; setTimeout(() => { if (button.isConnected) button.textContent = 'Copy error'; }, 1400); }
            } catch (error) {
                if (button) button.textContent = 'Copy failed';
            }
        }

        let pastCommitsOpen = true;
        window._gitAllCommits = [];

        function togglePastCommits() {
            refreshPastCommits();
        }

        function filterGitPastCommits() {
            const input = document.getElementById('git-commit-filter-input');
            const q = (input?.value || '').trim().toLowerCase();
            const rows = document.querySelectorAll('#git-past-commits .git-commit-row-item');
            let visible = 0;
            rows.forEach(row => {
                const hay = (row.dataset.search || '').toLowerCase();
                const show = !q || hay.includes(q);
                row.style.display = show ? 'flex' : 'none';
                if (show) visible++;
            });
            const badge = document.getElementById('git-commits-count-badge');
            if (badge && rows.length > 0) {
                badge.innerText = q ? `${visible}/${rows.length}` : String(rows.length);
                badge.style.display = 'inline-flex';
            }
        }

        async function refreshPastCommits() {
            if (!activeProject) return;
            const el = document.getElementById('git-past-commits');
            const badge = document.getElementById('git-commits-count-badge');
            if (!el) return;
            el.innerHTML = '<div style="padding: 14px 16px; color: var(--text-secondary); font-size: 0.82rem;">Loading commits...</div>';
            try {
                const sel = document.getElementById('graph-limit-select');
                const limit = sel ? sel.value : (localStorage.getItem('graph-limit') || '50');
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/commits?limit=${limit}`);
                if (!res.ok) {
                    const d = await res.json();
                    el.innerHTML = `<div style="padding:14px 16px;color:#ef4444;font-size:0.8rem;">${d.error || 'Failed to load commits'}</div>`;
                    if (badge) badge.style.display = 'none';
                    return;
                }
                const data = await res.json();
                const commits = data.commits || [];
                window._gitAllCommits = commits;
                if (badge) {
                    badge.innerText = String(commits.length);
                    badge.style.display = commits.length ? 'inline-flex' : 'none';
                }
                if (commits.length === 0) {
                    el.innerHTML = '<div style="padding:14px 16px;color:var(--text-secondary);font-size:0.8rem;font-style:italic;">No commits found.</div>';
                    return;
                }
                el.innerHTML = commits.map((c, i) => `
                    <div id="commit-row-${c.hash}" class="git-commit-row-item ${c.isHead ? 'git-current-commit-row' : ''}" data-search="${escapeHtml((c.hash + ' ' + c.message + ' ' + (c.date || '')).toLowerCase())}" style="padding:8px 12px; border-bottom: 1px solid var(--border-color); display:flex; align-items:center; gap:10px; transition: background-color 0.15s;" onmouseenter="this.style.backgroundColor='var(--bg-sidebar)'" onmouseleave="this.style.backgroundColor='${c.isHead ? 'rgba(56,189,248,0.075)' : 'transparent'}'">
                        <span class="git-commit-hash" style="font-family:'Fira Code',monospace; font-size:0.72rem; color:#38bdf8; min-width:54px; flex-shrink:0;">${c.hash}</span>
                        <span title="${c.date}" style="font-family:'Fira Code',monospace; font-size:0.73rem; color:#a7b4c7; width:46px; min-width:46px; flex-shrink:0;">${c.date}</span>
                        <div style="flex:1; min-width:0; display:flex; align-items:center; gap:7px;" id="commit-msg-display-${c.hash}">
                            <span style="font-size:0.8rem;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block;${c.isHead ? 'flex:0 1 auto;max-width:100%;' : 'flex:1;'}min-width:0;" title="${escapeHtml(c.message)}">${escapeHtml(c.message)}</span>
                            ${c.isHead ? '<span role="img" title="Current commit" aria-label="Current commit" style="width:7px;height:7px;flex:0 0 7px;border-radius:50%;background:#38bdf8;box-shadow:0 0 7px rgba(56,189,248,.65);"></span>' : ''}
                        </div>
                        <div style="display:grid;grid-template-columns:repeat(3,28px);gap:4px;flex:0 0 92px;align-items:center;justify-content:end;">
                            ${c.isHead ? '' : `
                            <button class="git-commit-action git-commit-diff" data-tooltip="View diff" onclick="openGitDiffModal('${c.hash}~1','${c.hash}')" aria-label="View commit diff" style="background:none;border:1px solid rgba(56,189,248,.42);color:#7dd3fc;transition:all .16s;" onmouseenter="this.style.backgroundColor='rgba(56,189,248,0.14)'" onmouseleave="this.style.backgroundColor='transparent'">
                                <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path d="M19 4v4m-2-2h4"/></svg>
                            </button>
                            <button class="git-checkout-btn git-commit-action git-commit-checkout" data-tooltip="Checkout switches HEAD to this commit in detached mode. Your workspace follows that commit." onclick="checkoutCommit('${c.hash}')" aria-label="Check out commit">
                                <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="3" r="2.25"/><circle cx="6" cy="21" r="2.25"/><circle cx="18" cy="6" r="2.25"/><path d="M6 5.25v13.5"/><path d="M6 9a9 9 0 0 0 9 9h.75"/></svg>
                            </button>
                            <button class="git-restore-snapshot-btn git-commit-action git-commit-restore" data-tooltip="Restore keeps HEAD where it is, replaces this workspace's files with the snapshot, stages them, and removes untracked files." onclick="restoreWorkspaceFolderToCommit('${c.hash}')" aria-label="Restore workspace files to this commit">
                                <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7v5h5"/><path d="M4.6 15a8 8 0 1 0 .5-8.5L3 12"/><path d="M12 7v5l3 2"/></svg>
                            </button>
                            `}
                        </div>
                    </div>
                `).join('') + `
                    <div id="git-checkout-returnbar" style="display:none; padding:8px 12px; background:rgba(167,139,250,0.1); border-top:1px solid #a78bfa; border-radius:0 0 8px 8px; align-items:center; gap:10px; justify-content:space-between;">
                        <span style="font-size:0.78rem; color:#a78bfa;">⏱ Viewing past commit — files are in read-only detached state</span>
                        <button onclick="returnToLatest()" style="background:#a78bfa; border:none; color:white; cursor:pointer; font-size:0.72rem; padding:3px 10px; border-radius:4px; white-space:nowrap;">↩ Return to latest</button>
                    </div>
                `;
                initGitCommitActionTooltips();
                filterGitPastCommits();
            } catch (e) {
                el.innerHTML = `<div style="padding:14px 16px;color:#ef4444;font-size:0.8rem;">Error loading commits.</div>`;
            }
        }

        function initGitCommitActionTooltips() {
            let tooltip = document.getElementById('git-commit-action-tooltip');
            if (!tooltip) {
                tooltip = document.createElement('div');
                tooltip.id = 'git-commit-action-tooltip';
                tooltip.setAttribute('role', 'tooltip');
                tooltip.style.cssText = 'display:none;position:fixed;z-index:5000;width:max-content;max-width:min(280px,calc(100vw - 16px));box-sizing:border-box;padding:7px 10px;border:1px solid rgba(148,163,184,.3);border-radius:7px;background:#0b1019;color:#e2e8f0;box-shadow:0 8px 22px rgba(0,0,0,.38);font:500 11px/1.45 Inter,system-ui,sans-serif;white-space:normal;pointer-events:none;';
                document.body.appendChild(tooltip);
            }
            if (document.documentElement.dataset.gitCommitTooltipsBound) return;
            document.documentElement.dataset.gitCommitTooltipsBound = 'true';

            let activeButton = null;
            const hide = () => {
                tooltip.style.display = 'none';
                activeButton?.removeAttribute('aria-describedby');
                activeButton = null;
            };
            const show = button => {
                activeButton = button;
                tooltip.textContent = button.dataset.tooltip || '';
                tooltip.style.display = 'block';
                button.setAttribute('aria-describedby', tooltip.id);
                const rect = button.getBoundingClientRect();
                const tipRect = tooltip.getBoundingClientRect();
                const left = Math.max(8, Math.min(rect.left + (rect.width - tipRect.width) / 2, window.innerWidth - tipRect.width - 8));
                const above = rect.top - tipRect.height - 7 >= 8;
                tooltip.style.left = `${left}px`;
                tooltip.style.top = `${above ? rect.top - tipRect.height - 7 : Math.max(8, Math.min(window.innerHeight - tipRect.height - 8, rect.bottom + 7))}px`;
            };

            document.addEventListener('mouseover', event => {
                const button = event.target instanceof Element ? event.target.closest('.git-commit-action[data-tooltip]') : null;
                if (button && button !== activeButton) show(button);
            });
            document.addEventListener('mouseout', event => {
                const button = event.target instanceof Element ? event.target.closest('.git-commit-action[data-tooltip]') : null;
                if (button && !button.contains(event.relatedTarget) && button === activeButton) hide();
            });
            document.addEventListener('focusin', event => {
                const button = event.target instanceof Element ? event.target.closest('.git-commit-action[data-tooltip]') : null;
                if (button) show(button);
            });
            document.addEventListener('focusout', event => {
                if (event.target === activeButton) hide();
            });
            window.addEventListener('scroll', hide, true);
        }

        let branchPanelOpen = false;
        let graphPanelOpen = false;

        // Branch colors for graph lanes
        const GRAPH_COLORS = ['#38bdf8','#a78bfa','#34d399','#f59e0b','#f87171','#fb923c','#e879f9','#4ade80','#60a5fa','#facc15'];

