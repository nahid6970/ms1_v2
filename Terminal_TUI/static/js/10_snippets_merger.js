        // ══════════════════════════════════════════════════════════════════════
        // ── SNIPPETS ──────────────────────────────────────────────────────────
        // Format: "command ;; description"  →  only "command" is sent to terminal
        // ══════════════════════════════════════════════════════════════════════

        const SNIPPETS_KEY = 'terminal-tui-snippets';

        // Load snippets from server; returns a Promise<array>
        async function loadSnippets() {
            try {
                const res = await fetch('/api/snippets');
                const data = await res.json();
                return data.snippets || [];
            } catch(e) { return []; }
        }

        // Save full snippets list to server; returns a Promise
        async function saveSnippets(list) {
            try {
                await fetch('/api/snippets', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ snippets: list })
                });
            } catch(e) { console.error('Failed to save snippets:', e); }
        }

        // One-time migration: push any localStorage snippets to server then clear
        async function migrateLocalSnippets() {
            const raw = localStorage.getItem(SNIPPETS_KEY);
            if (!raw) return;
            try {
                const local = JSON.parse(raw);
                if (!Array.isArray(local) || local.length === 0) { localStorage.removeItem(SNIPPETS_KEY); return; }
                // Merge with server (server wins on duplicates)
                const server = await loadSnippets();
                const serverCmds = new Set(server.map(s => s.command));
                const merged = [...server, ...local.filter(s => !serverCmds.has(s.command))];
                await saveSnippets(merged);
                localStorage.removeItem(SNIPPETS_KEY);
                console.log(`Migrated ${local.length} snippet(s) from localStorage to server.`);
            } catch(e) { console.error('Snippet migration failed:', e); }
        }

        // Run migration once on page load
        migrateLocalSnippets();

        // ═══════════════════════════════════════════════════════════════
        // CODE MERGER
        // ═══════════════════════════════════════════════════════════════

        let _cmCheckedFiles = new Set();  // rel paths of checked files
        let _cmVisibleFiles = [];         // currently displayed (non-excluded) files
        let _cmExcludedCount = 0;         // count of excluded files
        let _cmPromptText   = '';         // last generated prompt

        // File extensions that are worth including in prompts (text/code)
        const CM_TEXT_EXTS = new Set([
            '.py','.js','.ts','.tsx','.jsx','.html','.css','.scss','.sass',
            '.json','.yaml','.yml','.toml','.ini','.cfg','.conf','.env',
            '.md','.txt','.sh','.bat','.ps1','.psm1','.psd1',
            '.c','.cpp','.h','.hpp','.cs','.java','.go','.rs','.rb','.php',
            '.sql','.graphql','.proto','.tf','.hcl','.xml','.csv',
            '.vue','.svelte','.astro','.mjs','.cjs','.gitignore','.dockerignore','dockerfile'
        ]);

        // Folders to always skip
        const CM_SKIP_DIRS = new Set([
            'node_modules','.git','__pycache__','.venv','venv','env',
            'dist','build','out','.next','.nuxt','coverage','.cache',
            '.pytest_cache','.mypy_cache','target','vendor','eggs',
            '.eggs','*.egg-info','.tox'
        ]);

        function toggleCodeMergerPopover(e) {
            if (e) e.stopPropagation();
            const pop = document.getElementById('code-merger-popover');
            if (pop.classList.contains('show')) {
                closeCodeMergerPopover();
            } else {
                closeAllStatusPopovers();
                pop.classList.add('show');
                document.getElementById('code-merger-btn').classList.add('active');
                // Show current project name
                const lbl = document.getElementById('cm-project-label');
                if (lbl) lbl.textContent = activeProject || 'No workspace';
                const searchInput = document.getElementById('cm-file-search');
                if (searchInput) searchInput.value = '';
                // Load per-workspace exclude patterns, then files
                populateCodeMergerAIModelDropdown();
                cmLoadExcludePatterns();
                cmLoadFiles();
                _popoverOutside('code-merger-popover', 'code-merger-btn', closeCodeMergerPopover);
            }
        }

        function closeCodeMergerPopover() {
            const pop = document.getElementById('code-merger-popover');
            const btn = document.getElementById('code-merger-btn');
            cmCloseAiSuggestMenu();
            if (pop) pop.classList.remove('show');
            if (btn) btn.classList.remove('active');
        }

        function switchCMTab(tab) {
            const tabs = ['prep', 'merge', 'run'];
            tabs.forEach(t => {
                const btn   = document.getElementById(`cm-tab-${t}`);
                const panel = document.getElementById(`cm-panel-${t}`);
                const active = t === tab;
                if (btn) {
                    btn.classList.toggle('active', active);
                    btn.setAttribute('aria-selected', active ? 'true' : 'false');
                }
                if (panel) panel.style.display = active ? 'flex' : 'none';
            });
            if (tab === 'run') {
                setTimeout(() => document.getElementById('cm-run-input')?.focus(), 40);
            }
        }

        function cmToggleAiCustomPanel(e) {
            if (e) e.stopPropagation();
            const panel = document.getElementById('cm-ai-custom-panel');
            const input = document.getElementById('cm-ai-custom-input');
            const status = document.getElementById('cm-ai-custom-status');
            if (!panel) return;
            const willOpen = !panel.classList.contains('open');
            panel.classList.toggle('open', willOpen);
            if (status) status.textContent = '';
            if (willOpen && input) {
                const taskVal = (document.getElementById('cm-task-input')?.value || '').trim();
                if (!input.value.trim() && taskVal) input.value = taskVal;
                setTimeout(() => { input.focus(); input.select(); }, 20);
            }
        }

        async function cmAiSuggestCustomFiles() {
            if (!activeProject) { alert('No active workspace selected.'); return; }
            const input = document.getElementById('cm-ai-custom-input');
            const goBtn = document.getElementById('cm-ai-custom-go');
            const statusEl = document.getElementById('cm-ai-custom-status');
            const suggestBtn = document.getElementById('cm-ai-suggest-btn');
            const iconEl = document.getElementById('cm-ai-suggest-icon');
            const includeMd = Boolean(document.getElementById('cm-ai-custom-md')?.checked);
            const appendMode = Boolean(document.getElementById('cm-ai-custom-append')?.checked);
            const model = document.getElementById('cm-ai-model-select')?.value || 'gemini-2.5-flash';
            const query = (input?.value || '').trim();

            if (!query) {
                if (statusEl) statusEl.textContent = 'Enter a CSS selector, class, ID, or feature.';
                input?.focus();
                return;
            }
            if (!_cmVisibleFiles || !_cmVisibleFiles.length) {
                if (statusEl) statusEl.textContent = 'No files loaded in this workspace.';
                return;
            }

            const apiKey = (
                localStorage.getItem('ai-gemini-api-key') ||
                localStorage.getItem('gemini-api-key') ||
                localStorage.getItem('ai_api_key') ||
                localStorage.getItem('ai-api-key') ||
                ''
            ).trim();

            const prevIcon = iconEl ? iconEl.textContent : '✨';
            if (goBtn) goBtn.disabled = true;
            if (suggestBtn) suggestBtn.disabled = true;
            if (iconEl) iconEl.textContent = '⏳';
            if (statusEl) {
                statusEl.style.color = '#d8b4fe';
                statusEl.textContent = includeMd ? 'Searching contents & .md docs…' : 'Searching file contents…';
            }

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/code-merger/suggest-files`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        files: _cmVisibleFiles,
                        task: query,
                        selector: query,
                        include_md: includeMd,
                        model,
                        api_key: apiKey,
                    }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

                const selected = Array.isArray(data.selected) ? data.selected : [];
                const matched = Array.isArray(data.matched_files) ? data.matched_files : [];
                const finalPick = selected.length ? selected : matched.map(m => m.path).filter(Boolean);

                if (!appendMode) _cmCheckedFiles.clear();
                finalPick.forEach(p => _cmCheckedFiles.add(p));
                cmSaveSelection();
                cmRenderFileList(_cmVisibleFiles, _cmExcludedCount);

                const taskInput = document.getElementById('cm-task-input');
                if (taskInput && !taskInput.value.trim()) taskInput.value = query;

                if (statusEl) {
                    statusEl.style.color = '#6ee7b7';
                    statusEl.textContent = finalPick.length
                        ? `✓ Checked ${finalPick.length} file${finalPick.length === 1 ? '' : 's'}${matched.length ? ` (${matched.length} content match${matched.length === 1 ? '' : 'es'})` : ''}`
                        : 'No matching files found.';
                }
            } catch (err) {
                if (statusEl) {
                    statusEl.style.color = '#fca5a5';
                    statusEl.textContent = 'Error: ' + (err.message || err);
                }
            } finally {
                if (goBtn) goBtn.disabled = false;
                if (suggestBtn) suggestBtn.disabled = false;
                if (iconEl) iconEl.textContent = prevIcon;
            }
        }

        let _cmLastRunFormatted = '';

        async function cmPasteRunInput() {
            const ta = document.getElementById('cm-run-input');
            if (!ta) return;
            try {
                const txt = await navigator.clipboard.readText();
                if (txt) {
                    ta.value = txt;
                    ta.focus();
                }
            } catch (_) {
                ta.focus();
            }
        }

        function cmClearRunPanel() {
            const ta = document.getElementById('cm-run-input');
            const meta = document.getElementById('cm-run-meta');
            const box = document.getElementById('cm-run-output');
            const copyBtn = document.getElementById('cm-run-copy-btn');
            _cmLastRunFormatted = '';
            if (ta) { ta.value = ''; ta.focus(); }
            if (meta) { meta.style.display = 'none'; meta.innerHTML = ''; }
            if (box) { box.classList.remove('show'); box.innerHTML = ''; }
            if (copyBtn) copyBtn.disabled = true;
        }

        async function cmRunCommand() {
            if (!activeProject) { alert('No active workspace selected.'); return; }
            const ta = document.getElementById('cm-run-input');
            const execBtn = document.getElementById('cm-run-exec-btn');
            const copyBtn = document.getElementById('cm-run-copy-btn');
            const meta = document.getElementById('cm-run-meta');
            const box = document.getElementById('cm-run-output');
            const shell = document.getElementById('cm-run-shell')?.value || 'auto';
            const timeout = parseInt(document.getElementById('cm-run-timeout')?.value || '60', 10) || 60;
            const command = (ta?.value || '').trim();

            if (!command) { ta?.focus(); return; }

            if (execBtn) execBtn.disabled = true;
            if (copyBtn) copyBtn.disabled = true;
            _cmLastRunFormatted = '';
            if (meta) {
                meta.style.display = 'flex';
                meta.innerHTML = `<span class="cm-run-badge warn">Running…</span><span>in ${activeProject}</span>`;
            }
            if (box) { box.classList.remove('show'); box.innerHTML = ''; }

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/code-merger/run-command`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ command, shell, timeout }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

                _cmLastRunFormatted = data.formatted_output || '';
                if (copyBtn) copyBtn.disabled = !_cmLastRunFormatted;

                if (meta) {
                    const cls = data.timed_out ? 'warn' : (data.exit_code === 0 ? 'ok' : 'err');
                    const label = data.timed_out ? 'TIMED OUT' : `exit ${data.exit_code}`;
                    meta.style.display = 'flex';
                    meta.innerHTML = '';
                    const badge = document.createElement('span');
                    badge.className = `cm-run-badge ${cls}`;
                    badge.textContent = label;
                    const info = document.createElement('span');
                    info.textContent = `${data.shell || shell} · ${data.duration_ms ?? 0}ms${data.truncated ? ' · truncated' : ''}`;
                    meta.appendChild(badge);
                    meta.appendChild(info);
                }

                if (box) {
                    box.innerHTML = '';
                    const hasOut = Boolean(data.stdout);
                    const hasErr = Boolean(data.stderr);
                    if (hasOut) {
                        const lbl = document.createElement('div');
                        lbl.className = 'cm-run-stream-label';
                        lbl.textContent = 'STDOUT';
                        const pre = document.createElement('pre');
                        pre.className = 'cm-run-pre';
                        pre.textContent = data.stdout;
                        box.appendChild(lbl);
                        box.appendChild(pre);
                    }
                    if (hasErr) {
                        const lbl = document.createElement('div');
                        lbl.className = 'cm-run-stream-label stderr';
                        lbl.textContent = 'STDERR';
                        const pre = document.createElement('pre');
                        pre.className = 'cm-run-pre stderr';
                        pre.textContent = data.stderr;
                        box.appendChild(lbl);
                        box.appendChild(pre);
                    }
                    if (!hasOut && !hasErr) {
                        const pre = document.createElement('pre');
                        pre.className = 'cm-run-pre';
                        pre.style.color = 'var(--text-muted)';
                        pre.style.padding = '8px 10px';
                        pre.textContent = '(no output)';
                        box.appendChild(pre);
                    }
                    box.classList.add('show');
                }
            } catch (err) {
                _cmLastRunFormatted = `ERROR:\n${err.message || err}`;
                if (copyBtn) copyBtn.disabled = false;
                if (meta) {
                    meta.style.display = 'flex';
                    meta.innerHTML = '<span class="cm-run-badge err">ERROR</span>';
                }
                if (box) {
                    box.innerHTML = '';
                    const pre = document.createElement('pre');
                    pre.className = 'cm-run-pre stderr';
                    pre.style.padding = '8px 10px';
                    pre.textContent = err.message || String(err);
                    box.appendChild(pre);
                    box.classList.add('show');
                }
            } finally {
                if (execBtn) execBtn.disabled = false;
            }
        }

        async function cmCopyRunOutput() {
            if (!_cmLastRunFormatted) return;
            const btn = document.getElementById('cm-run-copy-btn');
            let copied = false;
            try {
                if (navigator.clipboard?.writeText) {
                    await navigator.clipboard.writeText(_cmLastRunFormatted);
                    copied = true;
                }
            } catch (_) {}
            if (!copied) {
                try {
                    const tmp = document.createElement('textarea');
                    tmp.value = _cmLastRunFormatted;
                    tmp.style.position = 'fixed';
                    tmp.style.opacity = '0';
                    document.body.appendChild(tmp);
                    tmp.select();
                    copied = document.execCommand('copy');
                    tmp.remove();
                } catch (_) {}
            }
            if (copied && btn) {
                const orig = btn.innerHTML;
                btn.textContent = '✓ Copied!';
                btn.style.color = '#6ee7b7';
                btn.style.borderColor = 'rgba(52,211,153,0.5)';
                setTimeout(() => {
                    btn.innerHTML = orig;
                    btn.style.color = '';
                    btn.style.borderColor = '';
                }, 1400);
            }
        }

        function _cmSelectionStorageKey() {
            return `cm-selected-${activeProject || '__global__'}`;
        }

        function cmLoadSavedSelection() {
            try {
                const raw = localStorage.getItem(_cmSelectionStorageKey());
                if (raw === null) return null;
                const parsed = JSON.parse(raw);
                return Array.isArray(parsed) ? new Set(parsed) : null;
            } catch(e) {
                return null;
            }
        }

        function cmSaveSelection() {
            try {
                localStorage.setItem(_cmSelectionStorageKey(), JSON.stringify([..._cmCheckedFiles]));
            } catch(e) { /* quota exceeded, ignore */ }
        }

        async function cmLoadFiles() {
            if (!activeProject) {
                document.getElementById('cm-file-list').innerHTML =
                    '<div style="color:var(--text-muted);font-size:0.73rem;text-align:center;padding:12px 0;">No active workspace.</div>';
                return;
            }
            const list = document.getElementById('cm-file-list');
            list.innerHTML = '<div style="color:var(--text-muted);font-size:0.73rem;text-align:center;padding:12px 0;">Loading…</div>';
            const reqProject = activeProject;
            try {
                // Single-request server-side scan: prunes excluded folders BEFORE recursing.
                const res = await fetch(`/api/project/${encodeURIComponent(reqProject)}/code-merger/files`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        exclude_patterns: _cmExcludePatterns || [],
                        text_exts: [...CM_TEXT_EXTS],
                    }),
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const data = await res.json();
                if (activeProject !== reqProject) return;
                const files = (data.files || []).filter(f => !cmIsExcluded(f));
                const excludedCount = Number(data.excluded_count || 0) + ((data.files || []).length - files.length);
                _cmVisibleFiles = files;
                _cmExcludedCount = excludedCount;
                const savedSelection = cmLoadSavedSelection();
                if (savedSelection !== null) {
                    _cmCheckedFiles = new Set(files.filter(f => savedSelection.has(f)));
                } else {
                    _cmCheckedFiles = new Set(files.filter(f => cmIsTextFile(f)));
                }
                cmRenderFileList(files, excludedCount);
            } catch(err) {
                if (activeProject !== reqProject) return;
                list.innerHTML = '<div style="color:#ef4444;font-size:0.73rem;text-align:center;padding:12px 0;">Failed to load files.</div>';
            }
        }

        function cmIsTextFile(relPath) {
            const lower = relPath.toLowerCase();
            const ext = lower.includes('.') ? '.' + lower.split('.').pop() : lower.split('/').pop();
            return CM_TEXT_EXTS.has(ext) || CM_TEXT_EXTS.has(lower.split('/').pop());
        }

        function cmIsSkipDir(name) {
            return CM_SKIP_DIRS.has(name.toLowerCase()) || name.startsWith('.');
        }

        async function cmFetchAllFiles(subdir) {
            const url = `/api/project/${encodeURIComponent(activeProject)}/files${subdir ? '?subdir=' + encodeURIComponent(subdir) : ''}`;
            const res = await fetch(url);
            if (!res.ok) return [];
            const data = await res.json();
            const results = [];
            for (const item of (data.items || [])) {
                if (item.is_dir) {
                    if (cmIsSkipDir(item.name) || cmIsExcluded(item.rel_path + '/')) continue;
                    const sub = await cmFetchAllFiles(item.rel_path);
                    results.push(...sub);
                } else {
                    if (!cmIsExcluded(item.rel_path)) results.push(item.rel_path);
                }
            }
            return results;
        }

        function cmRenderFileList(files, excludedCount = 0) {
            const list = document.getElementById('cm-file-list');
            if (!files.length) {
                list.innerHTML = '<div style="color:var(--text-muted);font-size:0.73rem;text-align:center;padding:18px 0;">No files found.</div>';
                return;
            }
            list.innerHTML = '';

            const filterQ = (document.getElementById('cm-file-search')?.value || '').trim().toLowerCase();
            const displayFiles = filterQ
                ? files.filter(rel => rel.toLowerCase().includes(filterQ))
                : files;

            // Summary row
            const summary = document.createElement('div');
            summary.style.cssText = 'font-size:0.68rem;color:var(--text-muted);padding:2px 4px 5px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;';
            const excNote = excludedCount > 0
                ? `<span style="color:#fb923c;cursor:pointer;" onclick="cmToggleExcludePanel()" title="Click to manage exclusions">⊘ ${excludedCount} excluded</span>`
                : '';
            const selectedCount = files.filter(rel => _cmCheckedFiles.has(rel)).length;
            const filterNote = filterQ ? ` · ${displayFiles.length} shown` : '';
            summary.innerHTML = `<span><strong style="color:#22d3ee;">${selectedCount}</strong> / ${files.length} selected${filterNote}</span>${excNote}`;
            list.appendChild(summary);

            if (!displayFiles.length) {
                const empty = document.createElement('div');
                empty.style.cssText = 'color:var(--text-muted);font-size:0.72rem;text-align:center;padding:14px 0;';
                empty.textContent = 'No files match this filter.';
                list.appendChild(empty);
                return;
            }

            const sortedFiles = [
                ...displayFiles.filter(rel => _cmCheckedFiles.has(rel)),
                ...displayFiles.filter(rel => !_cmCheckedFiles.has(rel))
            ];

            sortedFiles.forEach(rel => {
                const isChecked = _cmCheckedFiles.has(rel);
                const row = document.createElement('label');
                row.className = `cm-file-row${isChecked ? ' checked' : ''}`;

                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = isChecked;
                cb.style.cssText = 'cursor:pointer;accent-color:#22d3ee;flex-shrink:0;margin:0;';
                cb.onchange = () => {
                    if (cb.checked) _cmCheckedFiles.add(rel);
                    else _cmCheckedFiles.delete(rel);
                    cmSaveSelection();
                    cmRenderFileList(files, excludedCount);
                };

                const nameSpan = document.createElement('span');
                nameSpan.className = 'cm-file-path';
                nameSpan.title = rel;
                nameSpan.textContent = rel;
                if (!cmIsTextFile(rel)) nameSpan.style.color = 'var(--text-muted)';

                const ext = rel.includes('.') ? rel.split('.').pop().slice(0, 6) : '';
                row.appendChild(cb);
                row.appendChild(nameSpan);
                if (ext) {
                    const extBadge = document.createElement('span');
                    extBadge.className = 'cm-ext-badge';
                    extBadge.textContent = ext;
                    row.appendChild(extBadge);
                }
                list.appendChild(row);
            });
        }

        function cmSelectAllFiles(checked) {
            const list = document.getElementById('cm-file-list');
            list.querySelectorAll('input[type=checkbox]').forEach(cb => {
                cb.checked = checked;
                const rel = cb.closest('label').querySelector('.cm-file-path').textContent;
                if (checked) _cmCheckedFiles.add(rel);
                else _cmCheckedFiles.delete(rel);
            });
            cmSaveSelection();
            cmRenderFileList(_cmVisibleFiles, _cmExcludedCount);
        }

        // Default exclude patterns — same as CM_SKIP_DIRS in the fetch logic but user-editable
        const CM_EXCLUDE_DEFAULTS = [
            '*.pyc', '*.pyo', '*.pyd', '__pycache__/', '.git/', '.venv/', 'venv/',
            'node_modules/', 'dist/', 'build/', '.next/', 'coverage/',
            '*.log', '*.bak', '*.tmp', '*.lock', 'package-lock.json',
            '.pytest_cache/', '.mypy_cache/', '.cache/'
        ];

        // Per-workspace exclude patterns — loaded from localStorage on open
        let _cmExcludePatterns = [...CM_EXCLUDE_DEFAULTS];

        function _cmStorageKey() {
            return `cm-exclude-${activeProject || '__global__'}`;
        }

        function cmLoadExcludePatterns() {
            try {
                const raw = localStorage.getItem(_cmStorageKey());
                _cmExcludePatterns = raw ? JSON.parse(raw) : [...CM_EXCLUDE_DEFAULTS];
            } catch(e) {
                _cmExcludePatterns = [...CM_EXCLUDE_DEFAULTS];
            }
        }

        function cmSaveExcludePatterns() {
            try {
                localStorage.setItem(_cmStorageKey(), JSON.stringify(_cmExcludePatterns));
            } catch(e) { /* quota exceeded, ignore */ }
        }

        function cmToggleExcludePanel() {
            const panel = document.getElementById('cm-exclude-panel');
            const btn   = document.getElementById('cm-exclude-toggle-btn');
            const open  = panel.style.display === 'none' || panel.style.display === '';
            panel.style.display = open ? 'flex' : 'none';
            if (btn) btn.classList.toggle('active', open);
            if (open) {
                cmRenderExcludeTags();
                setTimeout(() => document.getElementById('cm-exclude-input').focus(), 60);
            }
        }

        function cmRenderExcludeTags() {
            const container = document.getElementById('cm-exclude-tags');
            container.innerHTML = '';
            if (_cmExcludePatterns.length === 0) {
                container.innerHTML = '<span style="font-size:0.68rem;color:var(--text-muted);font-style:italic;">No exclusions — all files shown.</span>';
                return;
            }
            _cmExcludePatterns.forEach((pat, idx) => {
                const tag = document.createElement('span');
                tag.style.cssText = 'display:inline-flex;align-items:center;gap:4px;padding:2px 7px;background:rgba(249,115,22,0.12);border:1px solid rgba(249,115,22,0.35);border-radius:4px;font-size:0.68rem;font-family:"Fira Code",monospace;color:#fb923c;cursor:default;';
                tag.innerHTML = `${pat} <button onclick="cmRemoveExcludePattern(${idx})" style="background:none;border:none;color:#f97316;cursor:pointer;padding:0;font-size:0.75rem;line-height:1;margin-left:1px;" title="Remove">×</button>`;
                container.appendChild(tag);
            });
        }

        function cmAddExcludePattern() {
            const input = document.getElementById('cm-exclude-input');
            const val = input.value.trim();
            if (!val) return;
            if (!_cmExcludePatterns.includes(val)) {
                _cmExcludePatterns.push(val);
                cmSaveExcludePatterns();
                cmRenderExcludeTags();
                cmLoadFiles();
            }
            input.value = '';
            input.focus();
        }

        function cmRemoveExcludePattern(idx) {
            _cmExcludePatterns.splice(idx, 1);
            cmSaveExcludePatterns();
            cmRenderExcludeTags();
            cmLoadFiles();
        }

        /**
         * Returns true if relPath should be excluded by any pattern.
         * Supports:
         *   - folder/  → matches any path segment that equals "folder"
         *   - *.ext    → matches by extension
         *   - exact    → substring match on the full relative path
         */
        function cmIsExcluded(relPath) {
            const lower = relPath.toLowerCase().replace(/\\/g, '/');
            for (const pat of _cmExcludePatterns) {
                const p = pat.toLowerCase().replace(/\\/g, '/');
                if (p.endsWith('/')) {
                    // folder pattern — match any segment
                    const folderName = p.slice(0, -1);
                    const segments = lower.split('/');
                    if (segments.some(s => s === folderName)) return true;
                } else if (p.startsWith('*.')) {
                    // extension glob
                    const ext = p.slice(1); // e.g. ".log"
                    if (lower.endsWith(ext)) return true;
                } else {
                    // exact / substring match
                    if (lower.includes(p)) return true;
                }
            }
            return false;
        }

        async function cmGeneratePrompt() {
            if (!activeProject) { alert('No active workspace.'); return; }

            const btn = document.querySelector('#cm-panel-prep button[onclick="cmGeneratePrompt()"]');
            const origHtml = btn.innerHTML;
            btn.textContent = '⏳ Loading…';
            btn.disabled = true;

            try {
                // Read PROMPT_GUIDE content from the code_merger folder
                const promptGuide = `## RESPONSE FORMAT RULES

1. Each changed file starts with \`@@FILE:\` followed by the relative path.
2. Use \`@@MODE: replace_block\` to replace a specific block of code.
3. Use \`@@MODE: replace_file\` to replace the entire file content.
4. Use \`@@MODE: insert_after\` to insert code after a specific line.
5. Use \`@@MODE: delete_block\` to delete a block of code.
6. Every change ends with \`@@END\`.
7. If NO changes needed for a file, omit it entirely.

### Replace a block (most common):
\`\`\`
@@FILE: path/to/file.py
@@MODE: replace_block
@@FROM:
exact original code here
@@TO:
new replacement code here
@@END
\`\`\`

### Replace entire file:
\`\`\`
@@FILE: path/to/file.py
@@MODE: replace_file
@@TO:
full new file content here
@@END
\`\`\`

### Insert after a line:
\`\`\`
@@FILE: path/to/file.py
@@MODE: insert_after
@@AFTER:
the exact line to insert after
@@INSERT:
new lines to insert here
@@END
\`\`\`

### Delete a block:
\`\`\`
@@FILE: path/to/file.py
@@MODE: delete_block
@@FROM:
exact block to delete
@@END
\`\`\`

Always wrap your **entire response** in a single markdown code block.

## DIAGNOSTIC COMMANDS (Code Merger → Run Tab)

If there is a \`@@FROM:\` mismatch or you need exact lines from a large file (instead of asking the user to upload the whole file or compressing commands into a one-liner):
- Give a single copyable **single-line or multiline** command block and specify the shell (\`powershell\` default on Windows, \`cmd\`, \`python\`, or \`bash\`).
- The user will paste it directly into **Code Merger → Run** (executes in the project root) and click **Copy Output** to send back \`STDOUT\`, \`STDERR\`, and exit code.
- Keep diagnostic commands read-only, non-interactive, and concise.`;

                const task = document.getElementById('cm-task-input').value.trim();
                let prompt = promptGuide + '\n\n---\n\n';
                if (task) prompt += `## TASK\n${task}\n\n---\n\n`;

                // Fetch checked file contents in parallel while preserving selection order.
                if (_cmCheckedFiles.size > 0) {
                    prompt += `## NOW, HERE ARE MY FILES:\n\n`;
                    const relList = [..._cmCheckedFiles];
                    const fileEntries = (await Promise.all(
                        relList.map(async rel => {
                            try {
                                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/file-content?path=${encodeURIComponent(rel)}`);
                                if (!res.ok) return null;
                                const data = await res.json();
                                return { rel, content: data.content };
                            } catch(e) {
                                return null;
                            }
                        })
                    )).filter(Boolean);
                    fileEntries.forEach(({ rel, content }) => {
                        prompt += `### ${rel}\n\`\`\`\n${content}\n\`\`\`\n\n`;
                    });
                }

                _cmPromptText = prompt;

                const wrap  = document.getElementById('cm-prompt-preview-wrap');
                const count = document.getElementById('cm-char-count');
                if (count) count.textContent = prompt.length.toLocaleString();
                if (wrap) wrap.style.display = 'block';

            } finally {
                btn.innerHTML = origHtml;
                btn.disabled = false;
            }
        }

        async function cmCopyPrompt() {
            const btn = document.getElementById('cm-copy-btn');
            const orig = btn.innerHTML;
            btn.disabled = true;
            try {
                await cmGeneratePrompt();
                if (!_cmPromptText) return;
                let copied = false;
                // navigator.clipboard is only available on HTTPS / localhost — use a
                // textarea execCommand fallback for plain HTTP (local IP access).
                if (navigator.clipboard) {
                    try {
                        await navigator.clipboard.writeText(_cmPromptText);
                        copied = true;
                    } catch(e) {}
                }
                if (!copied) {
                    try {
                        const ta = document.createElement('textarea');
                        ta.value = _cmPromptText;
                        ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
                        document.body.appendChild(ta);
                        ta.select();
                        document.execCommand('copy');
                        ta.remove();
                        copied = true;
                    } catch(e) {}
                }
                if (copied) {
                    btn.textContent = '✓ Copied!';
                    btn.style.color = '#22d3ee';
                    setTimeout(() => { btn.innerHTML = orig; btn.style.color = ''; }, 1800);
                } else {
                    alert('Failed to copy to clipboard.');
                }
            } finally {
                btn.disabled = false;
            }
        }

        function cmCloseAiSuggestMenu() {
            const menu = document.getElementById('cm-ai-suggest-menu');
            if (menu) menu.style.display = 'none';
            if (window._cmAiMenuOutsideHandler) {
                document.removeEventListener('click', window._cmAiMenuOutsideHandler);
                window._cmAiMenuOutsideHandler = null;
            }
        }

        function cmToggleAiSuggestMenu(e) {
            if (e) e.stopPropagation();
            const menu = document.getElementById('cm-ai-suggest-menu');
            const btn = document.getElementById('cm-ai-suggest-btn');
            if (!menu || (btn && btn.disabled)) return;
            const isOpen = menu.style.display === 'flex';
            if (isOpen) {
                cmCloseAiSuggestMenu();
                return;
            }
            menu.style.display = 'flex';
            window._cmAiMenuOutsideHandler = (ev) => {
                const wrap = document.getElementById('cm-ai-suggest-wrap');
                if (wrap && !wrap.contains(ev.target)) {
                    cmCloseAiSuggestMenu();
                }
            };
            setTimeout(() => document.addEventListener('click', window._cmAiMenuOutsideHandler), 0);
        }

        async function cmAiSuggestFiles(includeMd = false) {
            cmCloseAiSuggestMenu();
            if (!activeProject) { alert('No active workspace selected.'); return; }

            const apiKey = localStorage.getItem('gemini-api-key') || '';

            if (!_cmVisibleFiles.length) {
                alert('No project files loaded to analyze.');
                return;
            }

            const btn = document.getElementById('cm-ai-suggest-btn');
            const iconEl = document.getElementById('cm-ai-suggest-icon');
            const task = (document.getElementById('cm-task-input')?.value || '').trim();
            const model = document.getElementById('cm-ai-model-select')?.value
                || localStorage.getItem('cm-ai-model')
                || localStorage.getItem('rclone-ai-model')
                || localStorage.getItem('git-ai-commit-model')
                || localStorage.getItem('ai-model-gemini')
                || 'gemini-2.5-flash';

            btn.disabled = true;
            iconEl.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="animation:spin 0.8s linear infinite;"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/code-merger/suggest-files`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        api_key: apiKey,
                        model: model,
                        files: _cmVisibleFiles,
                        task: task,
                        include_md: !!includeMd
                    })
                });
                const raw = await res.text();
                let data;
                try { data = raw ? JSON.parse(raw) : {}; }
                catch (_) { throw new Error(`Server returned ${res.status} ${res.statusText} instead of JSON. Restart the app if the new API route is not loaded.`); }
                if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);

                const suggested = Array.isArray(data.selected) ? data.selected : [];
                _cmCheckedFiles = new Set(suggested);
                cmSaveSelection();
                cmRenderFileList(_cmVisibleFiles, _cmExcludedCount);

                const list = document.getElementById('cm-file-list');
                const summary = list?.firstElementChild;
                if (summary) {
                    const badge = document.createElement('span');
                    badge.style.cssText = 'color:#a855f7;font-weight:600;';
                    const mdNote = includeMd && data.md_files_read > 0 ? ` · ${data.md_files_read} md` : '';
                    badge.textContent = `✨ ${suggested.length} auto-checked${mdNote}`;
                    summary.appendChild(badge);
                }

                iconEl.textContent = '✓';
                btn.style.color = '#10b981';
                btn.style.borderColor = '#10b981';
                setTimeout(() => {
                    iconEl.textContent = '✨';
                    btn.style.color = '#a855f7';
                    btn.style.borderColor = 'rgba(168,85,247,0.35)';
                }, 1800);
            } catch (err) {
                alert('AI suggest failed: ' + err.message);
                iconEl.textContent = '✨';
            } finally {
                btn.disabled = false;
            }
        }

        function cmParseResponse() {
            const text = document.getElementById('cm-response-input').value.trim();
            if (!text) { alert('Paste an AI response first.'); return; }

            const blocks = cmParseBlocks(text);
            const resultsEl = document.getElementById('cm-results');
            resultsEl.innerHTML = '';

            if (!blocks.length) {
                resultsEl.innerHTML = '<div style="color:#f59e0b;font-size:0.75rem;padding:4px 0;">No @@FILE blocks found in the pasted text.</div>';
                return;
            }

            blocks.forEach(b => {
                const row = document.createElement('div');
                row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:5px 8px;background:var(--bg-main);border:1px solid var(--border-color);border-radius:6px;font-size:0.73rem;font-family:"Fira Code",monospace;';
                row.innerHTML = `
                    <span style="color:#22d3ee;flex-shrink:0;">📄</span>
                    <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-primary);">${b.file}</span>
                    <span style="color:var(--text-muted);flex-shrink:0;font-size:0.67rem;">${b.mode}</span>
                `;
                resultsEl.appendChild(row);
            });

            const summary = document.createElement('div');
            summary.style.cssText = 'font-size:0.7rem;color:var(--text-muted);padding:4px 2px;';
            summary.textContent = `${blocks.length} file change${blocks.length !== 1 ? 's' : ''} detected. Click ✔ Apply Changes to write them.`;
            resultsEl.prepend(summary);
        }

        function cmParseBlocks(text) {
            // Strip outer markdown fence if present
            const stripped = text.trim();
            let inner = stripped;
            if (stripped.startsWith('```')) {
                const lines = stripped.split('\n');
                const end = lines[lines.length - 1].trim() === '```' ? lines.length - 1 : lines.length;
                inner = lines.slice(1, end).join('\n');
            }
            const parts = inner.split(/(?=^@@FILE:)/m);
            const blocks = [];
            parts.forEach(part => {
                part = part.trim();
                if (!part.startsWith('@@FILE:')) return;
                const lines = part.split('\n');
                const file = lines[0].replace('@@FILE:', '').trim();
                const modeMatch = part.match(/^@@MODE:\s*(\S+)/m);
                const mode = modeMatch ? modeMatch[1] : 'replace_file';
                blocks.push({ file, mode });
            });
            return blocks;
        }

        async function cmApplyResponse() {
            if (!activeProject) { alert('No active workspace.'); return; }
            const text = document.getElementById('cm-response-input').value.trim();
            if (!text) { alert('Paste an AI response first.'); return; }

            const backup = false;
            const resultsEl = document.getElementById('cm-results');
            resultsEl.innerHTML = '<div style="color:var(--text-muted);font-size:0.73rem;">Applying changes…</div>';

            const applyBtn = document.querySelector('#cm-panel-merge button[onclick="cmApplyResponse()"]');
            const origHtml = applyBtn.innerHTML;
            applyBtn.disabled = true;
            applyBtn.textContent = '⏳ Applying…';

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/merge-apply`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ response: text, backup })
                });
                const data = await res.json();
                resultsEl.innerHTML = '';

                if (data.error) {
                    resultsEl.innerHTML = `<div style="color:#ef4444;font-size:0.73rem;">${data.error}</div>`;
                    return;
                }

                const allResults = data.results || [];
                const okCount  = allResults.filter(r => r.status === 'ok').length;
                const errCount = allResults.length - okCount;

                if (errCount === 0) {
                    // ── All passed — single summary line ──────────────────────
                    const row = document.createElement('div');
                    row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:5px 8px;background:var(--bg-main);border:1px solid rgba(16,185,129,0.3);border-radius:6px;font-size:0.73rem;font-family:"Fira Code",monospace;';
                    row.innerHTML = `<span>✅</span><span style="color:#86efac;">Applied ${okCount} change${okCount !== 1 ? 's' : ''} successfully.</span>`;
                    resultsEl.appendChild(row);
                } else {
                    // ── Some failed — build error text block ──────────────────
                    const errorLines = [];
                    allResults.forEach(r => {
                        if (r.status !== 'ok') {
                            const d = r.detail;
                            errorLines.push(`✘ ${r.message} → ${r.file}`);
                            if (d) {
                                errorLines.push(`  Searched for (${d.anchor_lines} line${d.anchor_lines !== 1 ? 's' : ''}):`);
                                d.anchor_text.split('\n').slice(0, 8).forEach(l => errorLines.push(`    ${l}`));
                                if (d.anchor_text.split('\n').length > 8) errorLines.push(`    …`);
                                if (d.closest_match) {
                                    const cm = d.closest_match;
                                    errorLines.push(`  Closest match in file — line ${cm.line_number} (${Math.round(cm.score * 100)}% similar):`);
                                    cm.context_snippet.split('\n').forEach(l => errorLines.push(`  ${l}`));
                                } else {
                                    errorLines.push(`  No close match found in file.`);
                                }
                            }
                            errorLines.push('');
                        }
                    });
                    const errorText = errorLines.join('\n').trimEnd();

                    // Header row: X failed, Y ok + Copy all errors button
                    const header = document.createElement('div');
                    header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:4px 2px;margin-bottom:4px;';
                    header.innerHTML = `
                        <span style="font-size:0.72rem;color:var(--text-muted);">
                            ${okCount > 0 ? `<span style="color:#86efac;">✔ ${okCount} ok</span>  ` : ''}
                            <span style="color:#fca5a5;">✘ ${errCount} failed</span>
                        </span>
                        <button id="cm-copy-errors-btn" style="background:none;border:1px solid rgba(239,68,68,0.4);border-radius:4px;color:#fca5a5;font-size:0.68rem;cursor:pointer;padding:2px 8px;font-family:inherit;transition:all 0.15s;"
                            onmouseenter="this.style.borderColor='#fca5a5';this.style.background='rgba(239,68,68,0.1)'"
                            onmouseleave="this.style.borderColor='rgba(239,68,68,0.4)';this.style.background='none'">
                            📋 Copy all errors
                        </button>
                    `;
                    resultsEl.appendChild(header);

                    // Error text block
                    const pre = document.createElement('pre');
                    pre.style.cssText = 'margin:0;padding:8px 10px;background:var(--bg-main);border:1px solid rgba(239,68,68,0.25);border-radius:6px;font-size:0.68rem;font-family:"Fira Code",monospace;color:#fca5a5;white-space:pre-wrap;word-break:break-all;max-height:200px;overflow-y:auto;line-height:1.5;';
                    pre.textContent = errorText;
                    resultsEl.appendChild(pre);

                    // Copy all errors handler
                    document.getElementById('cm-copy-errors-btn').addEventListener('click', function() {
                        const btn = this;
                        const doFlash = () => { btn.textContent = '✓ Copied!'; btn.style.color = '#34d399'; setTimeout(() => { btn.textContent = '📋 Copy all errors'; btn.style.color = '#fca5a5'; }, 1500); };
                        if (navigator.clipboard) {
                            navigator.clipboard.writeText(errorText).then(doFlash).catch(() => {});
                        } else {
                            try { const ta = document.createElement('textarea'); ta.value = errorText; ta.style.cssText = 'position:fixed;opacity:0;'; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); doFlash(); } catch(e) {}
                        }
                    });
                }

            } catch(err) {
                resultsEl.innerHTML = `<div style="color:#ef4444;font-size:0.73rem;">Request failed: ${err.message}</div>`;
            } finally {
                applyBtn.disabled = false;
                applyBtn.innerHTML = origHtml;
            }
        }

        // ── end Code Merger ──────────────────────────────────────────────────

        async function toggleSnippetsPopover(e) {
            if (e) e.stopPropagation();
            const pop = document.getElementById('snippets-popover');
            if (pop.classList.contains('show')) {
                closeSnippetsPopover();
            } else {
                closeAllStatusPopovers();
                pop.classList.add('show');
                document.getElementById('snippets-btn').classList.add('active');
                renderSnippetList();
                setTimeout(() => document.getElementById('snippet-add-input').focus(), 80);
                _popoverOutside('snippets-popover', 'snippets-btn', closeSnippetsPopover);
            }
        }

        function closeSnippetsPopover() {
            document.getElementById('snippets-popover').classList.remove('show');
            document.getElementById('snippets-btn').classList.remove('active');
        }

        async function addSnippet() {
            const raw = document.getElementById('snippet-add-input').value.trim();
            if (!raw) return;
            const snippets = await loadSnippets();
            // Parse: text before ";;" is the command, after is the label + optional bg=/fg=
            const sepIdx = raw.indexOf(';;');
            const command = (sepIdx !== -1 ? raw.slice(0, sepIdx) : raw).trim();
            let remainder = (sepIdx !== -1 ? raw.slice(sepIdx + 2) : '').trim();
            if (!command) return;

            // Extract bg= and fg= tokens (color name or #hex)
            const colorToken = /(bg|fg)=(#[0-9a-fA-F]{3,8}|[a-zA-Z]+)/g;
            let bg = '', fg = '';
            remainder = remainder.replace(colorToken, (_, key, val) => {
                if (key === 'bg') bg = val;
                if (key === 'fg') fg = val;
                return '';
            }).trim();
            const label = remainder;

            // Avoid exact duplicates
            if (!snippets.some(s => s.command === command)) {
                snippets.push({ command, label, bg, fg });
                await saveSnippets(snippets);
            }
            document.getElementById('snippet-add-input').value = '';
            renderSnippetList();
        }

        let snippetDragSrc = null;

        async function renderSnippetList() {
            const el = document.getElementById('snippets-list');
            el.innerHTML = '<div style="color:var(--text-muted); font-size:0.75rem; text-align:center; padding:12px 0;">Loading…</div>';
            const snippets = await loadSnippets();
            if (!snippets.length) {
                el.innerHTML = '<div style="color:var(--text-muted); font-size:0.75rem; text-align:center; padding:12px 0;">No snippets yet. Add one above.</div>';
                return;
            }
            el.innerHTML = '';
            snippets.forEach((s, i) => {
                const row = document.createElement('div');
                row.className = 'snippet-item';
                row.draggable = true;
                row.dataset.idx = i;
                row.title = `Click to send: ${s.command}`;

                // Apply bg/fg colors if set
                if (s.bg) row.style.backgroundColor = s.bg;
                if (s.fg) {
                    row.style.color = s.fg;
                    // propagate fg to command text via CSS variable override
                    row.style.setProperty('--snippet-fg', s.fg);
                }

                row.innerHTML = `
                    <span class="snippet-drag-handle" style="color:var(--text-muted); cursor:grab; font-size:0.85rem; padding:0 4px 0 0; flex-shrink:0; user-select:none; opacity:0.45; line-height:1;" onmouseenter="this.style.opacity='1'" onmouseleave="this.style.opacity='0.45'">⠿</span>
                    <span class="snippet-text" style="${s.fg ? `color:${s.fg}` : ''}">${s.command.replace(/</g,'&lt;')}</span>
                    ${s.label ? `<span class="snippet-label" style="${s.fg ? `color:${s.fg}; opacity:0.8` : ''}">${s.label.replace(/</g,'&lt;')}</span>` : ''}
                    <button class="snippet-edit" onclick="editSnippet(${i}, event)" title="Edit snippet">
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4z"/></svg>
                    </button>
                    <button class="snippet-del" onclick="deleteSnippet(${i}, event)" title="Delete snippet">✕</button>
                `;
                row.addEventListener('click', (e) => {
                    if (e.target.classList.contains('snippet-del') || e.target.closest('.snippet-edit') || e.target.classList.contains('snippet-drag-handle')) return;
                    sendSnippetToTerminal(s.command);
                });

                // Drag events
                row.addEventListener('dragstart', (e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', i);
                    row.style.opacity = '0.4';
                    snippetDragSrc = i;
                });
                row.addEventListener('dragend', () => {
                    row.style.opacity = '1';
                    el.querySelectorAll('.snippet-item').forEach(r => r.style.borderTop = '');
                });
                row.addEventListener('dragover', (e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    el.querySelectorAll('.snippet-item').forEach(r => r.style.borderTop = '');
                    if (snippetDragSrc !== i) row.style.borderTop = '2px solid var(--accent-color)';
                });
                row.addEventListener('dragleave', () => {
                    row.style.borderTop = '';
                });
                row.addEventListener('drop', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    row.style.borderTop = '';
                    if (snippetDragSrc === null || snippetDragSrc === i) return;
                    reorderSnippet(snippetDragSrc, i);
                });

                el.appendChild(row);
            });
        }

        async function reorderSnippet(fromIdx, toIdx) {
            const snippets = await loadSnippets();
            if (fromIdx < 0 || toIdx < 0 || fromIdx >= snippets.length || toIdx >= snippets.length) return;
            const [moved] = snippets.splice(fromIdx, 1);
            snippets.splice(toIdx, 0, moved);
            await saveSnippets(snippets);
            renderSnippetList();
        }

        function sendSnippetToTerminal(command) {
            if (!activeProject) { alert('Select a workspace first.'); return; }
            if (socket && socket.connected) {
                const activePane = terminalPanes && terminalPanes.find(p => p.socket === socket);
                const paneId = activePane ? activePane.paneId : 'main';
                socket.emit('pty-input', { project: activeProject, paneId, data: command + '\r' });
            } else {
                fetch(`/input/${activeProject}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ data: command + '\r' })
                }).catch(err => console.error('Snippet send error:', err));
            }
            closeSnippetsPopover();
        }

        async function deleteSnippet(index, e) {
            if (e) e.stopPropagation();
            const snippets = await loadSnippets();
            snippets.splice(index, 1);
            await saveSnippets(snippets);
            renderSnippetList();
        }

        async function editSnippet(index, e) {
            if (e) e.stopPropagation();
            const snippets = await loadSnippets();
            const s = snippets[index];
            if (!s) return;
            // Rebuild the raw input string so the user can edit it
            let raw = s.command;
            const hasMeta = s.label || s.bg || s.fg;
            if (hasMeta) {
                raw += ' ;; ' + (s.label || '');
                if (s.bg) raw += ' bg=' + s.bg;
                if (s.fg) raw += ' fg=' + s.fg;
            }
            const input = document.getElementById('snippet-add-input');
            input.value = raw.trim();
            input.focus();
            // Remove the old entry so saving via Add replaces it
            snippets.splice(index, 1);
            await saveSnippets(snippets);
            renderSnippetList();
        }

