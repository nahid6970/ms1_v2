        let _todoState = { project: '', items: [], notes: '', path: '', markdown: '', counts: { total: 0, done: 0, pending: 0 } };
        let _todoActiveTab = 'list';
        let _todoLoadSeq = 0;

        function _todoEscHtml(str) {
            return String(str ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
        }

        function _todoInlineMarkdown(text) {
            const raw = String(text || '');
            if (typeof window.marked !== 'undefined') {
                try {
                    if (typeof window.marked.parseInline === 'function') {
                        return window.marked.parseInline(raw);
                    }
                    if (typeof window.marked.parse === 'function') {
                        return window.marked.parse(raw).replace(/^<p>|<\/p>\s*$/g, '');
                    }
                } catch (_) {}
            }
            return _todoEscHtml(raw)
                .replace(/`([^`]+)`/g, '<code style="background:rgba(255,255,255,0.08);padding:0 4px;border-radius:4px;font-family:\'Fira Code\',monospace;font-size:0.9em;">$1</code>')
                .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
                .replace(/\*([^*]+)\*/g, '<em>$1</em>');
        }

        function _setTodoStatus(text, isGreen = false) {
            const statusEl = document.getElementById('scratchpad-autosave-status');
            if (!statusEl) return;
            statusEl.innerText = text;
            statusEl.style.color = isGreen ? 'var(--green-active)' : 'var(--text-secondary)';
        }

        function switchTodoTab(tab) {
            _todoActiveTab = tab;
            const tabs = ['list', 'notes', 'preview', 'agents'];
            for (const t of tabs) {
                const btn = document.getElementById(`todo-tab-${t}`);
                const view = document.getElementById(`todo-view-${t}`);
                const active = t === tab;
                if (btn) {
                    btn.style.background = active ? 'var(--bg-card-hover)' : 'transparent';
                    btn.style.color = active ? 'var(--text-primary)' : 'var(--text-secondary)';
                    btn.style.borderColor = active ? 'var(--border-color)' : 'transparent';
                }
                if (view) {
                    view.style.display = active ? 'flex' : 'none';
                }
            }
            const pathHint = document.getElementById('todo-file-path-hint');
            if (tab === 'preview') {
                renderTodoPreview();
            } else if (tab === 'agents') {
                loadAgentsMd();
                if (pathHint) {
                    pathHint.textContent = _agentsMdState.path || 'md/AGENTS.md';
                    pathHint.title = pathHint.textContent;
                }
                return;
            }
            if (pathHint) {
                pathHint.textContent = _todoState.path || `Project_data/${activeProject || '<workspace>'}/todo.json`;
                pathHint.title = pathHint.textContent;
            }
        }

        function toggleScratchpad(event) {
            if (event) event.stopPropagation();
            const panel = document.getElementById('scratchpad-panel');
            if (!panel) return;
            const isOpen = panel.classList.contains('open');
            if (isOpen) {
                closeScratchpad();
            } else {
                panel.classList.add('open');
                panel.style.right = '0';
                loadScratchpadNotes();
                setTimeout(() => {
                    if (_todoActiveTab === 'list') {
                        document.getElementById('todo-new-input')?.focus();
                    } else if (_todoActiveTab === 'notes') {
                        document.getElementById('scratchpad-textarea')?.focus();
                    } else if (_todoActiveTab === 'agents') {
                        document.getElementById('agents-md-textarea')?.focus();
                    }
                }, 150);
            }
        }

        function closeScratchpad() {
            const panel = document.getElementById('scratchpad-panel');
            if (!panel) return;
            panel.classList.remove('open');
            panel.style.right = '-420px';
        }

        function _applyTodoDoc(data) {
            if (!data || typeof data !== 'object') return;
            _todoState = {
                project: data.project || activeProject || '',
                items: Array.isArray(data.items) ? data.items : [],
                deleted_items: Array.isArray(data.deleted_items) ? data.deleted_items : [],
                notes: typeof data.notes === 'string' ? data.notes : '',
                path: data.path || '',
                markdown: data.markdown || '',
                counts: data.counts || { total: 0, done: 0, pending: 0 },
            };
            const textarea = document.getElementById('scratchpad-textarea');
            if (textarea && document.activeElement !== textarea) {
                textarea.value = _todoState.notes;
            }
            const pathHint = document.getElementById('todo-file-path-hint');
            if (pathHint) {
                pathHint.textContent = _todoState.path || `Project_data/${activeProject || '<workspace>'}/todo.json`;
                pathHint.title = pathHint.textContent;
            }
            renderTodoItems();
            if (_todoActiveTab === 'preview') renderTodoPreview();
            updateScratchpadBadge();
        }

        let _todoSelectedSection = '';
        let _todoCustomSections = [];
        let _todoSelectedItemIds = [];
        let _todoSelectedProject = '';
        let _todoTrashExpanded = true;
        let _todoSearchQuery = '';

        function onTodoSearchInput(val) {
            _todoSearchQuery = String(val || '').trim().toLowerCase();
            const clearBtn = document.getElementById('todo-search-clear-btn');
            if (clearBtn) clearBtn.style.display = _todoSearchQuery ? 'inline-flex' : 'none';
            renderTodoItems();
        }

        function clearTodoSearch() {
            _todoSearchQuery = '';
            const input = document.getElementById('todo-search-input');
            if (input) {
                input.value = '';
                input.focus();
            }
            const clearBtn = document.getElementById('todo-search-clear-btn');
            if (clearBtn) clearBtn.style.display = 'none';
            renderTodoItems();
        }

        const _TODO_SECTION_COLORS = {
            improvements: { text: '#38bdf8', bg: 'rgba(56,189,248,0.14)', border: 'rgba(56,189,248,0.35)' },
            features:     { text: '#34d399', bg: 'rgba(52,211,153,0.14)', border: 'rgba(52,211,153,0.35)' },
            bugs:         { text: '#fb7185', bg: 'rgba(251,113,133,0.14)', border: 'rgba(251,113,133,0.35)' },
            mobile:       { text: '#c084fc', bg: 'rgba(192,132,252,0.14)', border: 'rgba(192,132,252,0.35)' },
            planning:     { text: '#fbbf24', bg: 'rgba(251,191,36,0.14)', border: 'rgba(251,191,36,0.35)' },
            general:      { text: '#94a3b8', bg: 'rgba(148,163,184,0.14)', border: 'rgba(148,163,184,0.35)' },
            tasks:        { text: '#60a5fa', bg: 'rgba(96,165,250,0.14)', border: 'rgba(96,165,250,0.35)' },
        };
        const _TODO_FALLBACK_PALETTE = [
            { text: '#2dd4bf', bg: 'rgba(45,212,191,0.14)', border: 'rgba(45,212,191,0.35)' },
            { text: '#f472b6', bg: 'rgba(244,114,182,0.14)', border: 'rgba(244,114,182,0.35)' },
            { text: '#a3e635', bg: 'rgba(163,230,53,0.14)', border: 'rgba(163,230,53,0.35)' },
            { text: '#fb923c', bg: 'rgba(251,146,60,0.14)', border: 'rgba(251,146,60,0.35)' },
        ];
        function _getTodoSectionColor(secName) {
            const key = (secName || '').trim().toLowerCase();
            if (_TODO_SECTION_COLORS[key]) return _TODO_SECTION_COLORS[key];
            let hash = 0;
            for (let i = 0; i < key.length; i++) hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0;
            return _TODO_FALLBACK_PALETTE[Math.abs(hash) % _TODO_FALLBACK_PALETTE.length];
        }

        function _getSelectedTodoStorageKey(project) {
            return `todo-selected-items-${project || ''}`;
        }

        function _loadSelectedTodoIds(project) {
            if (!project) return [];
            try {
                const raw = localStorage.getItem(_getSelectedTodoStorageKey(project));
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (Array.isArray(parsed)) return parsed.filter(id => typeof id === 'string' && id.trim());
                }
                const legacy = localStorage.getItem(`todo-selected-item-${project}`);
                if (legacy && legacy.trim()) return [legacy.trim()];
            } catch (_) {}
            return [];
        }

        function _saveSelectedTodoIds(project, ids) {
            if (!project) return;
            try {
                const key = _getSelectedTodoStorageKey(project);
                if (Array.isArray(ids) && ids.length) localStorage.setItem(key, JSON.stringify(ids));
                else localStorage.removeItem(key);
                localStorage.removeItem(`todo-selected-item-${project}`);
            } catch (_) {}
        }

        function _getSelectedTodoItems() {
            if (!_todoSelectedItemIds.length) return [];
            const set = new Set(_todoSelectedItemIds);
            return (_todoState.items || []).filter(it => set.has(it.id));
        }

        function renderSelectedTodoBanner() {
            const banner = document.getElementById('todo-selected-banner');
            const labelEl = document.getElementById('todo-selected-label');
            const textEl = document.getElementById('todo-selected-text');
            if (!banner || !textEl) return;
            const selected = _getSelectedTodoItems();
            if (!selected.length) {
                banner.style.display = 'none';
                banner.removeAttribute('data-selected-id');
                textEl.innerHTML = '';
                return;
            }
            banner.style.display = 'flex';
            banner.setAttribute('data-selected-id', selected.map(it => it.id).join(','));
            if (selected.length === 1) {
                const item = selected[0];
                if (labelEl) {
                    const sec = (item.section || '').trim();
                    const suffix = item.done ? ' (Done)' : '';
                    labelEl.textContent = sec ? `Selected · ${sec}${suffix}` : `Selected for Agent${suffix}`;
                }
                textEl.innerHTML = _todoInlineMarkdown(item.text);
            } else {
                if (labelEl) {
                    labelEl.textContent = `Selected (${selected.length})`;
                }
                textEl.innerHTML = selected
                    .map(it => `<div class="todo-selected-multi-item">• ${_todoInlineMarkdown(it.text)}</div>`)
                    .join('');
            }
        }

        function selectTodoTaskForAgent(itemId) {
            const id = (itemId || '').trim();
            if (!id) return;
            const idx = _todoSelectedItemIds.indexOf(id);
            if (idx >= 0) {
                _todoSelectedItemIds.splice(idx, 1);
            } else {
                _todoSelectedItemIds.push(id);
            }
            _saveSelectedTodoIds(activeProject, _todoSelectedItemIds);
            renderTodoItems();
        }

        function clearSelectedTodoTask() {
            _todoSelectedItemIds = [];
            _saveSelectedTodoIds(activeProject, []);
            renderTodoItems();
        }

        function sendSelectedTodoToChat() {
            const selected = _getSelectedTodoItems();
            if (!selected.length) return;
            let prompt = '';
            if (selected.length === 1) {
                const item = selected[0];
                const sec = (item.section || '').trim();
                const secTag = sec ? ` [${sec}]` : '';
                prompt = `Implement this todo item (${item.id}${secTag}): ${item.text}`;
            } else {
                const lines = selected.map((item, i) => {
                    const sec = (item.section || '').trim();
                    const secTag = sec ? ` [${sec}]` : '';
                    return `${i + 1}. (${item.id}${secTag}) ${item.text}`;
                });
                prompt = `Implement these ${selected.length} todo items:\n${lines.join('\n')}`;
            }
            const input = document.getElementById('tchat-input');
            if (input) {
                input.focus();
                if (input.isContentEditable) {
                    input.textContent = prompt;
                    const range = document.createRange();
                    const sel = window.getSelection();
                    range.selectNodeContents(input);
                    range.collapse(false);
                    sel?.removeAllRanges();
                    sel?.addRange(range);
                } else {
                    input.value = prompt;
                }
                input.dispatchEvent(new Event('input', { bubbles: true }));
                clearSelectedTodoTask();
                closeScratchpad();
            } else if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(prompt).catch(() => {});
                _setTodoStatus('Copied task prompt', true);
                setTimeout(() => _setTodoStatus('Saved in todo.json', false), 1200);
            }
        }

        function closeTodoSectionDropdown() {
            const menu = document.getElementById('todo-section-dd-menu');
            const btn = document.getElementById('todo-section-dd-btn');
            if (menu) menu.hidden = true;
            if (btn) btn.setAttribute('aria-expanded', 'false');
        }

        function toggleTodoSectionDropdown(event) {
            if (event) event.stopPropagation();
            const menu = document.getElementById('todo-section-dd-menu');
            const btn = document.getElementById('todo-section-dd-btn');
            if (!menu || !btn) return;
            const opening = menu.hidden;
            if (opening) {
                const sections = [...new Set((_todoState.items || []).map(it => (it.section || '').trim()).filter(Boolean))];
                renderTodoSectionChips(sections);
            }
            menu.hidden = !opening;
            btn.setAttribute('aria-expanded', opening ? 'true' : 'false');
        }

        document.addEventListener('click', (e) => {
            if (!e.target.closest?.('#todo-section-chips')) closeTodoSectionDropdown();
        });

        function renderTodoSectionChips(sectionsFromItems) {
            const menuEl = document.getElementById('todo-section-dd-menu');
            const labelEl = document.getElementById('todo-section-dd-label');
            const hiddenInput = document.getElementById('todo-new-section');
            if (!menuEl) return;

            const allSections = [...new Set([...(sectionsFromItems || []), ..._todoCustomSections].filter(Boolean))];
            if (_todoSelectedSection && !allSections.includes(_todoSelectedSection)) {
                allSections.push(_todoSelectedSection);
            }
            if (hiddenInput) hiddenInput.value = _todoSelectedSection;

            if (labelEl) {
                const activeName = _todoSelectedSection || 'General';
                const clr = _getTodoSectionColor(activeName);
                labelEl.innerHTML = `<span class="todo-section-dd-dot" style="background:${clr.text};"></span><span>${_todoEscHtml(activeName)}</span>`;
            }

            const makeOpt = (label, value, isSelected) => {
                const clr = _getTodoSectionColor(label);
                const escapedVal = _todoEscHtml(value).replace(/'/g, '&#39;');
                const cls = isSelected ? 'todo-section-dd-opt is-active' : 'todo-section-dd-opt';
                return `<button type="button" class="${cls}" role="option" aria-selected="${isSelected ? 'true' : 'false'}" onclick="selectTodoSection('${escapedVal}')"><span class="todo-section-dd-dot" style="background:${clr.text};"></span><span>${_todoEscHtml(label)}</span></button>`;
            };

            menuEl.innerHTML =
                makeOpt('General', '', _todoSelectedSection === '') +
                allSections.map(s => makeOpt(s, s, _todoSelectedSection === s)).join('');
        }

        function selectTodoSection(section) {
            _todoSelectedSection = (section || '').trim();
            const hiddenInput = document.getElementById('todo-new-section');
            if (hiddenInput) hiddenInput.value = _todoSelectedSection;
            const sections = [...new Set((_todoState.items || []).map(it => (it.section || '').trim()).filter(Boolean))];
            renderTodoSectionChips(sections);
            closeTodoSectionDropdown();
            document.getElementById('todo-new-input')?.focus();
        }

        function toggleTodoSectionCustomInput() {
            const customInput = document.getElementById('todo-new-section-custom');
            const chipsEl = document.getElementById('todo-section-chips');
            const addBtn = document.getElementById('todo-section-add-btn');
            if (!customInput) return;
            const opening = customInput.style.display === 'none';
            customInput.style.display = opening ? 'block' : 'none';
            if (chipsEl) chipsEl.style.display = opening ? 'none' : 'flex';
            if (addBtn) addBtn.style.display = opening ? 'none' : 'inline-flex';
            if (opening) {
                customInput.value = '';
                customInput.focus();
            }
        }

        function commitTodoCustomSection() {
            const customInput = document.getElementById('todo-new-section-custom');
            const chipsEl = document.getElementById('todo-section-chips');
            const addBtn = document.getElementById('todo-section-add-btn');
            if (!customInput || customInput.style.display === 'none') return;
            const val = customInput.value.trim();
            customInput.style.display = 'none';
            if (chipsEl) chipsEl.style.display = 'flex';
            if (addBtn) addBtn.style.display = 'inline-flex';
            if (val) {
                if (!_todoCustomSections.includes(val)) _todoCustomSections.push(val);
                selectTodoSection(val);
            }
        }

        function handleTodoCustomSectionKey(event) {
            if (event.key === 'Enter') {
                event.preventDefault();
                event.stopPropagation();
                commitTodoCustomSection();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                const customInput = document.getElementById('todo-new-section-custom');
                if (customInput) customInput.value = '';
                commitTodoCustomSection();
            }
        }

        function renderTodoItems() {
            const container = document.getElementById('todo-items-container');
            const countsPill = document.getElementById('todo-counts-pill');
            if (!container) return;

            const items = _todoState.items || [];
            if (activeProject) {
                if (_todoSelectedProject !== activeProject) {
                    _todoSelectedProject = activeProject;
                    _todoSelectedItemIds = _loadSelectedTodoIds(activeProject);
                }
                const validIds = new Set(items.map(it => it.id));
                const filtered = _todoSelectedItemIds.filter(id => validIds.has(id));
                if (filtered.length !== _todoSelectedItemIds.length) {
                    _todoSelectedItemIds = filtered;
                    _saveSelectedTodoIds(activeProject, _todoSelectedItemIds);
                }
            } else {
                _todoSelectedProject = '';
                _todoSelectedItemIds = [];
            }
            renderSelectedTodoBanner();

            const total = items.length;
            const done = items.filter(it => it.done).length;
            if (countsPill) countsPill.textContent = `${done}/${total}`;

            // Update section chips
            const sections = [...new Set(items.map(it => (it.section || '').trim()).filter(Boolean))];
            renderTodoSectionChips(sections);

            if (!activeProject) {
                container.innerHTML = '<div style="color:var(--text-secondary);font-size:0.78rem;text-align:center;padding:24px 10px;">Select a workspace to view its todo list.</div>';
                return;
            }
            const deletedItems = Array.isArray(_todoState.deleted_items) ? _todoState.deleted_items : [];
            if (!items.length && !deletedItems.length) {
                container.innerHTML = '<div style="color:var(--text-secondary);font-size:0.76rem;text-align:center;padding:24px 12px;line-height:1.5;">No todo items yet.<br>Add one above or ask an AI agent to add feature options to the workspace todo list.</div>';
                return;
            }

            const grouped = new Map();
            const q = _todoSearchQuery;
            for (const it of items) {
                const sec = (it.section || '').trim() || 'Tasks';
                if (q) {
                    const hay = `${it.text || ''} ${sec} ${it.id || ''}`.toLowerCase();
                    if (!hay.includes(q)) continue;
                }
                if (!grouped.has(sec)) grouped.set(sec, []);
                grouped.get(sec).push(it);
            }
            if (q && grouped.size === 0 && !deletedItems.length) {
                container.innerHTML = `<div style="color:var(--text-secondary);font-size:0.76rem;text-align:center;padding:24px 12px;">No checklist items matching "${_todoEscHtml(q)}".</div>`;
                return;
            }

            const selectedSet = new Set(_todoSelectedItemIds);
            const htmlParts = [];
            for (const [sec, groupItems] of grouped.entries()) {
                if (grouped.size > 1 || sec !== 'Tasks') {
                    const secDone = groupItems.filter(it => it.done).length;
                    const clr = _getTodoSectionColor(sec);
                    htmlParts.push(`<div class="todo-section-heading" style="color:${clr.text};"><span class="todo-section-heading-left"><span class="todo-section-dot" style="background:${clr.text};box-shadow:0 0 6px ${clr.text};"></span><span>${_todoEscHtml(sec)}</span></span><span class="todo-section-count" style="background:${clr.bg};border-color:${clr.border};color:${clr.text};">${secDone}/${groupItems.length}</span></div>`);
                }
                for (const it of groupItems) {
                    const checked = it.done ? 'checked' : '';
                    const isSelected = selectedSet.has(it.id);
                    const textStyle = it.done
                        ? 'text-decoration:line-through;color:var(--text-secondary);opacity:0.72;'
                        : 'color:var(--text-primary);';
                    const safeId = _todoEscHtml(it.id);
                    const rowClass = isSelected ? 'todo-item-row todo-item-selected' : 'todo-item-row';
                    const selBtnClass = isSelected ? 'todo-select-btn is-selected' : 'todo-select-btn';
                    const selTitle = isSelected ? 'Selected for agent (click to deselect)' : 'Select for agent (multi-select supported)';
                    htmlParts.push(`
                        <div class="${rowClass}" data-testid="todo-item-row" data-todo-id="${safeId}">
                            <input type="checkbox" ${checked} onchange="toggleTodoItem('${safeId}', this.checked)" style="margin-top:2px;cursor:pointer;accent-color:#10b981;flex-shrink:0;">
                            <div class="todo-item-text" style="${textStyle}">${_todoInlineMarkdown(it.text)}</div>
                            <div class="todo-item-controls">
                                <button type="button" class="${selBtnClass}" data-testid="todo-select-btn" data-todo-id="${safeId}" aria-pressed="${isSelected ? 'true' : 'false'}" aria-label="${selTitle}" onclick="selectTodoTaskForAgent('${safeId}')" title="${selTitle}"><span class="todo-select-dot" aria-hidden="true"></span></button>
                                <button type="button" class="todo-del-btn" data-testid="todo-del-btn" data-todo-id="${safeId}" onclick="deleteTodoItem('${safeId}')" title="Delete item" aria-label="Delete item">×</button>
                            </div>
                        </div>
                    `);
                }
            }
            if (deletedItems.length) {
                const arrow = _todoTrashExpanded ? '▾' : '▸';
                const trashRows = _todoTrashExpanded ? deletedItems.map(it => {
                    const safeId = _todoEscHtml(it.id);
                    const secTag = (it.section || '').trim();
                    const secBadge = secTag ? `<span class="todo-trash-sec">${_todoEscHtml(secTag)}</span>` : '';
                    return `
                        <div class="todo-trash-item" data-testid="todo-trash-item" data-todo-id="${safeId}">
                            <div class="todo-trash-text">${_todoInlineMarkdown(it.text)}${secBadge}</div>
                            <div class="todo-trash-item-actions">
                                <button type="button" class="todo-restore-btn" data-testid="todo-restore-btn" onclick="restoreDeletedTodoItem('${safeId}')" title="Restore this item">Restore</button>
                                <button type="button" class="todo-perm-del-btn" data-testid="todo-perm-del-btn" onclick="permanentlyDeleteTodoItem('${safeId}')" title="Delete permanently" aria-label="Delete permanently">×</button>
                            </div>
                        </div>`;
                }).join('') : '';
                htmlParts.push(`
                    <div class="todo-trash-section" id="todo-trash-section">
                        <div class="todo-trash-header">
                            <button type="button" class="todo-trash-toggle" id="todo-trash-toggle" onclick="toggleTodoTrashSection()" aria-expanded="${_todoTrashExpanded ? 'true' : 'false'}">
                                <span class="todo-trash-arrow">${arrow}</span>
                                <span>Deleted</span>
                                <span class="todo-trash-count">${deletedItems.length}</span>
                            </button>
                            <button type="button" class="todo-trash-empty-btn" id="todo-empty-trash-btn" onclick="emptyTodoTrash()" title="Permanently delete all items in Deleted">Delete all</button>
                        </div>
                        ${_todoTrashExpanded ? `<div class="todo-trash-list" id="todo-trash-list">${trashRows}</div>` : ''}
                    </div>
                `);
            }
            container.innerHTML = htmlParts.join('');
        }

        function renderTodoPreview() {
            const el = document.getElementById('todo-markdown-preview');
            if (!el) return;
            const md = _todoState.markdown || '';
            if (!md.trim()) {
                el.innerHTML = '<div style="color:var(--text-secondary);font-size:0.78rem;text-align:center;padding:24px 10px;">Nothing to preview yet.</div>';
                return;
            }
            if (typeof window.marked !== 'undefined' && typeof window.marked.parse === 'function') {
                el.innerHTML = window.marked.parse(md);
                el.querySelectorAll('h2').forEach(h => {
                    if (h.textContent.trim().toLowerCase() === 'notes' && h !== el.firstElementChild) {
                        h.classList.add('todo-preview-notes-heading');
                    }
                });
            } else {
                el.innerHTML = `<pre style="white-space:pre-wrap;font-family:'Fira Code',monospace;font-size:0.75rem;">${_todoEscHtml(md)}</pre>`;
            }
        }

        async function submitNewTodoItem(event) {
            if (event) event.preventDefault();
            if (!activeProject) return;
            const input = document.getElementById('todo-new-input');
            const secInput = document.getElementById('todo-new-section');
            const text = (input?.value || '').trim();
            if (!text) return;
            const section = (secInput?.value || '').trim();
            try {
                const resp = await fetch(`/api/todo/${encodeURIComponent(activeProject)}/items`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ text, section }),
                });
                const data = await resp.json();
                if (resp.ok) {
                    if (input) input.value = '';
                    _applyTodoDoc(data);
                    _setTodoStatus('Saved to todo.json', true);
                    setTimeout(() => _setTodoStatus('Saved in todo.json', false), 900);
                }
            } catch (err) {
                console.error('Failed to add todo item:', err);
                _setTodoStatus('Save failed', false);
            }
        }

        async function toggleTodoItem(itemId, done) {
            if (!activeProject) return;
            try {
                const resp = await fetch(`/api/todo/${encodeURIComponent(activeProject)}/items/${encodeURIComponent(itemId)}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ done: !!done }),
                });
                const data = await resp.json();
                if (resp.ok) _applyTodoDoc(data);
            } catch (err) {
                console.error('Failed to toggle todo item:', err);
            }
        }

        function toggleTodoTrashSection() {
            _todoTrashExpanded = !_todoTrashExpanded;
            renderTodoItems();
        }

        async function deleteTodoItem(itemId) {
            if (!activeProject) return;
            try {
                const resp = await fetch(`/api/todo/${encodeURIComponent(activeProject)}/items/${encodeURIComponent(itemId)}`, {
                    method: 'DELETE',
                });
                const data = await resp.json();
                if (resp.ok) {
                    _todoTrashExpanded = true;
                    _applyTodoDoc(data);
                    _setTodoStatus('Moved to Deleted', true);
                    setTimeout(() => _setTodoStatus('Saved in todo.json', false), 1200);
                }
            } catch (err) {
                console.error('Failed to delete todo item:', err);
            }
        }

        async function restoreDeletedTodoItem(itemId) {
            if (!activeProject) return;
            try {
                const resp = await fetch(`/api/todo/${encodeURIComponent(activeProject)}/deleted/${encodeURIComponent(itemId)}/restore`, {
                    method: 'POST',
                });
                const data = await resp.json();
                if (resp.ok) {
                    _applyTodoDoc(data);
                    _setTodoStatus('Restored item', true);
                    setTimeout(() => _setTodoStatus('Saved in todo.json', false), 1200);
                }
            } catch (err) {
                console.error('Failed to restore todo item:', err);
            }
        }

        async function permanentlyDeleteTodoItem(itemId) {
            if (!activeProject) return;
            try {
                const resp = await fetch(`/api/todo/${encodeURIComponent(activeProject)}/deleted/${encodeURIComponent(itemId)}`, {
                    method: 'DELETE',
                });
                const data = await resp.json();
                if (resp.ok) _applyTodoDoc(data);
            } catch (err) {
                console.error('Failed to permanently delete todo item:', err);
            }
        }

        async function emptyTodoTrash() {
            if (!activeProject) return;
            const trashCount = (_todoState.deleted_items || []).length;
            if (!trashCount) return;
            try {
                const resp = await fetch(`/api/todo/${encodeURIComponent(activeProject)}/deleted`, {
                    method: 'DELETE',
                });
                const data = await resp.json();
                if (resp.ok) {
                    _applyTodoDoc(data);
                    _setTodoStatus('Deleted permanently', true);
                    setTimeout(() => _setTodoStatus('Saved in todo.json', false), 1200);
                }
            } catch (err) {
                console.error('Failed to empty todo trash:', err);
            }
        }

        async function clearCompletedTodos() {
            if (!activeProject) return;
            const doneCount = (_todoState.items || []).filter(it => it.done).length;
            if (!doneCount) return;
            try {
                const resp = await fetch(`/api/todo/${encodeURIComponent(activeProject)}/items/completed`, {
                    method: 'DELETE',
                });
                const data = await resp.json();
                if (resp.ok) {
                    _applyTodoDoc(data);
                    _setTodoStatus(`Cleared ${data.removed || 0} done`, true);
                    setTimeout(() => _setTodoStatus('Saved in todo.json', false), 1200);
                }
            } catch (err) {
                console.error('Failed to clear completed todos:', err);
            }
        }

        function openTodoImportPrompt() {
            if (_todoActiveTab !== 'list') switchTodoTab('list');
            const box = document.getElementById('todo-import-box');
            if (!box) return;
            box.style.display = box.style.display === 'flex' ? 'none' : 'flex';
            if (box.style.display === 'flex') {
                setTimeout(() => document.getElementById('todo-import-textarea')?.focus(), 50);
            }
        }

        function closeTodoImportBox() {
            const box = document.getElementById('todo-import-box');
            if (box) box.style.display = 'none';
        }

        async function submitTodoMarkdownImport() {
            if (!activeProject) return;
            const ta = document.getElementById('todo-import-textarea');
            const md = (ta?.value || '').trim();
            if (!md) return;
            try {
                const resp = await fetch(`/api/todo/${encodeURIComponent(activeProject)}/import-markdown`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ markdown: md, bullets_as_items: true }),
                });
                const data = await resp.json();
                if (resp.ok) {
                    if (ta) ta.value = '';
                    closeTodoImportBox();
                    _applyTodoDoc(data);
                    _setTodoStatus(`Imported ${data.imported_count || 0} item(s)`, true);
                    setTimeout(() => _setTodoStatus('Saved in todo.json', false), 1400);
                }
            } catch (err) {
                console.error('Failed to import markdown todos:', err);
            }
        }

        async function copyTodoAsMarkdown() {
            const md = _todoState.markdown || '';
            if (!md.trim()) {
                _setTodoStatus('Nothing to copy', false);
                setTimeout(() => _setTodoStatus('Saved in todo.json', false), 1000);
                return;
            }
            try {
                await navigator.clipboard.writeText(md);
                _setTodoStatus('Copied Markdown!', true);
                setTimeout(() => _setTodoStatus('Saved in todo.json', false), 1200);
            } catch (err) {
                console.error('Failed to copy todo markdown:', err);
            }
        }

        let saveNotesTimeout = null;
        function saveScratchpadNotes() {
            if (!activeProject) return;
            const textarea = document.getElementById('scratchpad-textarea');
            if (!textarea) return;
            const project = activeProject;
            const notesVal = textarea.value;
            _todoState.notes = notesVal;
            _setTodoStatus('Saving...', true);
            if (saveNotesTimeout) clearTimeout(saveNotesTimeout);
            saveNotesTimeout = setTimeout(async () => {
                try {
                    const resp = await fetch(`/api/todo/${encodeURIComponent(project)}`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ notes: notesVal }),
                    });
                    const data = await resp.json();
                    if (resp.ok && activeProject === project) {
                        _applyTodoDoc(data);
                        _setTodoStatus('Saved in todo.json', false);
                    }
                } catch (err) {
                    console.error('Failed to save workspace notes:', err);
                    _setTodoStatus('Save failed', false);
                }
            }, 350);
        }

        async function loadScratchpadNotes() {
            const textarea = document.getElementById('scratchpad-textarea');
            const seq = ++_todoLoadSeq;
            if (!activeProject) {
                if (textarea) textarea.value = '';
                _todoState = { project: '', items: [], notes: '', path: '', markdown: '', counts: { total: 0, done: 0, pending: 0 } };
                renderTodoItems();
                closeScratchpad();
                updateScratchpadBadge();
                return;
            }
            const project = activeProject;
            try {
                const legacyKey = `scratchpad-notes-${project}`;
                const legacyNotes = localStorage.getItem(legacyKey);
                if (legacyNotes && legacyNotes.trim()) {
                    const migResp = await fetch(`/api/todo/${encodeURIComponent(project)}/migrate`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ text: legacyNotes }),
                    });
                    if (migResp.ok) {
                        localStorage.removeItem(legacyKey);
                    }
                }
                const resp = await fetch(`/api/todo/${encodeURIComponent(project)}`, { cache: 'no-store' });
                if (!resp.ok) return;
                const data = await resp.json();
                if (seq !== _todoLoadSeq || activeProject !== project) return;
                _applyTodoDoc(data);
            } catch (err) {
                console.error('Failed to load workspace todo:', err);
            }
        }

        function updateScratchpadBadge() {
            const badge = document.getElementById('scratchpad-badge');
            if (!badge) return;
            if (!activeProject) {
                badge.style.display = 'none';
                badge.textContent = '';
                return;
            }
            const pending = (_todoState.items || []).filter(it => !it.done).length;
            const hasNotes = !!(_todoState.notes || '').trim();
            if (pending > 0) {
                badge.textContent = pending > 99 ? '99' : String(pending);
                badge.style.backgroundColor = '#fbbf24';
                badge.style.color = '#422006';
                badge.style.display = 'inline-block';
                badge.style.minWidth = '14px';
                badge.style.height = '14px';
                badge.style.padding = '0 3px';
            } else if (hasNotes) {
                badge.textContent = '';
                badge.style.backgroundColor = '#38bdf8';
                badge.style.display = 'block';
                badge.style.minWidth = '8px';
                badge.style.height = '8px';
                badge.style.padding = '0';
            } else {
                badge.style.display = 'none';
                badge.textContent = '';
            }
        }

        // ─────────────────────────────────────────────────────────────────────────────
        // Unified Global AGENTS.md Editor & Multi-Agent Sync
        // ─────────────────────────────────────────────────────────────────────────────
        let _agentsMdState = { content: '', path: '', targets: [], syncedCount: 0, totalTargets: 0, loaded: false };

        function _applyAgentsMdPayload(data, preserveTextarea = false) {
            if (!data || typeof data !== 'object') return;
            _agentsMdState = {
                content: typeof data.content === 'string' ? data.content : '',
                path: data.path || '',
                targets: Array.isArray(data.targets) ? data.targets : [],
                syncedCount: Number(data.syncedCount || 0),
                totalTargets: Number(data.totalTargets || 0),
                loaded: true,
            };
            const ta = document.getElementById('agents-md-textarea');
            if (ta && !preserveTextarea) {
                ta.value = _agentsMdState.content;
            }
            const summary = document.getElementById('agents-md-sync-summary');
            if (summary) {
                const errs = Array.isArray(data.syncErrors) ? data.syncErrors.length : 0;
                if (errs > 0) {
                    summary.textContent = `Synced ${_agentsMdState.syncedCount}/${_agentsMdState.totalTargets} (${errs} err)`;
                    summary.style.color = '#fbbf24';
                } else {
                    summary.textContent = `Synced ${_agentsMdState.syncedCount}/${_agentsMdState.totalTargets} agents`;
                    summary.style.color = (_agentsMdState.syncedCount === _agentsMdState.totalTargets && _agentsMdState.totalTargets > 0)
                        ? 'var(--green-active)'
                        : 'var(--text-secondary)';
                }
            }
            if (_todoActiveTab === 'agents') {
                const pathHint = document.getElementById('todo-file-path-hint');
                if (pathHint && _agentsMdState.path) {
                    pathHint.textContent = _agentsMdState.path;
                    pathHint.title = _agentsMdState.path;
                }
            }
            renderAgentsMdTargets();
        }

        function renderAgentsMdTargets() {
            const list = document.getElementById('agents-md-targets-list');
            if (!list) return;
            const targets = _agentsMdState.targets || [];
            if (!targets.length) {
                list.innerHTML = '<div style="font-size:0.69rem;color:var(--text-muted);">No targets discovered.</div>';
                return;
            }
            list.innerHTML = targets.map(t => {
                const badgeColor = t.synced ? '#34d399' : (t.exists ? '#fbbf24' : '#94a3b8');
                const badgeText = t.synced ? 'synced' : (t.exists ? 'out of sync' : 'not created');
                const safeLabel = escapeHtml(t.label || t.id || '');
                const safePath = escapeHtml(t.path || '');
                return `
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:3px 0;border-bottom:1px solid rgba(255,255,255,0.04);">
                        <div style="min-width:0;">
                            <div style="font-size:0.7rem;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${safeLabel}</div>
                            <div style="font-size:0.62rem;color:var(--text-muted);font-family:'Fira Code',monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${safePath}">${safePath}</div>
                        </div>
                        <span style="font-size:0.62rem;color:${badgeColor};font-family:'Fira Code',monospace;white-space:nowrap;flex-shrink:0;">${badgeText}</span>
                    </div>
                `;
            }).join('');
        }

        async function loadAgentsMd() {
            const summary = document.getElementById('agents-md-sync-summary');
            if (summary && !_agentsMdState.loaded) summary.textContent = 'Loading AGENTS.md...';
            try {
                const resp = await fetch('/api/agents-md', { cache: 'no-store' });
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                const data = await resp.json();
                _applyAgentsMdPayload(data, false);
            } catch (err) {
                console.error('Failed to load AGENTS.md:', err);
                if (summary) {
                    summary.textContent = 'Load failed';
                    summary.style.color = '#f87171';
                }
            }
        }

        async function saveAgentsMd() {
            const ta = document.getElementById('agents-md-textarea');
            const btn = document.getElementById('agents-md-save-btn');
            const content = ta ? ta.value : '';
            if (btn) btn.disabled = true;
            _setTodoStatus('Syncing AGENTS.md...', true);
            try {
                const resp = await fetch('/api/agents-md', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ content, sync: true }),
                });
                const data = await resp.json();
                if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
                _applyAgentsMdPayload(data, true);
                _setTodoStatus(`Synced ${data.syncedCount}/${data.totalTargets} agents`, true);
                setTimeout(() => _setTodoStatus('Saved in todo.json', false), 1800);
            } catch (err) {
                console.error('Failed to save AGENTS.md:', err);
                _setTodoStatus('AGENTS.md save failed', false);
            } finally {
                if (btn) btn.disabled = false;
            }
        }

        async function syncAgentsMdNow() {
            _setTodoStatus('Syncing targets...', true);
            try {
                const resp = await fetch('/api/agents-md/sync', { method: 'POST' });
                const data = await resp.json();
                if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
                _applyAgentsMdPayload(data, true);
                _setTodoStatus(`Synced ${data.syncedCount}/${data.totalTargets} agents`, true);
                setTimeout(() => _setTodoStatus('Saved in todo.json', false), 1500);
            } catch (err) {
                console.error('Failed to sync AGENTS.md:', err);
                _setTodoStatus('Sync failed', false);
            }
        }

