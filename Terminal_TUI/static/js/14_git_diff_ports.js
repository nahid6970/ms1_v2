        // ── Git Diff Modal ──────────────────────────────────────────
        let _diffData = null; // cache last loaded diff
        let _activeDiffFile = null;

        function syncGitDiffWrapButton() {
            const btn = document.getElementById('git-diff-wrap-btn');
            if (!btn) return;
            const wrap = localStorage.getItem('diff-wrap-text') === 'true';
            btn.setAttribute('aria-pressed', wrap ? 'true' : 'false');
            btn.style.borderColor = wrap ? '#38bdf8' : 'var(--border-color)';
            btn.style.color = wrap ? '#38bdf8' : 'var(--text-secondary)';
            btn.style.backgroundColor = wrap ? 'rgba(56,189,248,0.12)' : 'transparent';
        }

        function toggleGitDiffWrap() {
            const next = localStorage.getItem('diff-wrap-text') !== 'true';
            localStorage.setItem('diff-wrap-text', String(next));
            const settingsCb = document.getElementById('settings-diff-wrap');
            if (settingsCb) settingsCb.checked = next;
            syncGitDiffWrapButton();
            if (_diffData && _activeDiffFile) {
                renderDiffForFile(_diffData.diff, _activeDiffFile);
            }
        }

        async function openGitDiffModal(fromRef, toRef, projectName = activeProject, filePaths = null) {
            if (!projectName) return;
            syncGitDiffWrapButton();
            _activeDiffFile = null;
            const modal = document.getElementById('git-diff-modal');
            modal.style.zIndex = filePaths ? '1360' : '';
            const label = document.getElementById('git-diff-label');
            const statsEl = document.getElementById('git-diff-stats');
            const fileList = document.getElementById('git-diff-file-list');
            const content = document.getElementById('git-diff-content');

            // Make the label readable: "abc123~1 → abc123" becomes "abc123 (parent → commit)"
            const fromLabel = fromRef.endsWith('~1') ? `${fromRef.slice(0, -2)} parent` : fromRef;
            label.innerText = `${projectName} · ${toRef ? `${fromLabel}  →  ${toRef}` : `${fromRef}  →  working tree`}`;
            statsEl.innerText = '';
            fileList.innerHTML = '<div style="padding:8px 12px; color:var(--text-secondary); font-size:0.75rem;">Loading...</div>';
            content.innerHTML = '<div style="padding:12px 16px; color:var(--text-secondary); font-size:0.75rem;">Loading diff...</div>';
            modal.classList.add('show');

            try {
                const params = new URLSearchParams({ from: fromRef });
                if (toRef) params.set('to', toRef);
                (filePaths || []).forEach(file => params.append('file', file));
                const res = await fetch(`/api/project/${encodeURIComponent(projectName)}/git/diff?${params}&_=${Date.now()}`);
                const data = await res.json();
                if (!res.ok) {
                    content.innerHTML = `<div style="padding:12px 16px; color:#ef4444; font-size:0.75rem;">${data.error || 'Failed to load diff'}</div>`;
                    return;
                }
                _diffData = data;

                // Render file list
                if (!data.files || data.files.length === 0) {
                    fileList.innerHTML = '<div style="padding:8px 12px; color:var(--text-secondary); font-size:0.75rem; font-style:italic;">No changes</div>';
                    content.innerHTML = '<div style="padding:12px 16px; color:var(--text-secondary); font-size:0.75rem;">No differences found.</div>';
                    statsEl.innerText = 'No changes';
                    return;
                }

                statsEl.innerText = `${data.files.length} file${data.files.length !== 1 ? 's' : ''} changed`;

                const statusColor = { 'M': '#f59e0b', 'A': '#34d399', 'D': '#f87171', 'R': '#a78bfa' };
                const statusLabel = { 'M': 'M', 'A': 'A', 'D': 'D', 'R': 'R' };
                fileList.innerHTML = '';
                data.files.forEach((f, idx) => {
                    const row = document.createElement('div');
                    const sc = statusColor[f.status[0]] || '#94a3b8';
                    row.style.cssText = `padding:5px 10px; cursor:pointer; display:flex; align-items:center; gap:6px; font-size:0.72rem; font-family:'Fira Code',monospace; transition:background 0.1s; border-left:2px solid transparent;`;
                    row.innerHTML = `<span style="color:${sc};font-weight:700;flex-shrink:0;">${statusLabel[f.status[0]] || f.status[0]}</span><span style="color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${f.file}">${f.file.split('/').pop()}</span>`;
                    row.title = f.file;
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
                        renderDiffForFile(data.diff, f.file);
                    };
                    fileList.appendChild(row);
                });

                // Fit panel width to longest filename (display name only, not full path)
                const longestDiffName = data.files.reduce((a, b) => {
                    const an = a.file.split('/').pop();
                    const bn = b.file.split('/').pop();
                    return an.length > bn.length ? a : b;
                }, {file:''}).file.split('/').pop();
                const _cvs = document.createElement('canvas');
                const _ctx = _cvs.getContext('2d');
                _ctx.font = '11.52px "Fira Code", monospace';
                const _tw = _ctx.measureText(longestDiffName).width;
                // +36 for status badge (M/A/D) + padding + border
                const _pw = Math.min(Math.max(Math.ceil(_tw) + 50, 90), 280);
                fileList.style.width = _pw + 'px';

                // Auto-select first file
                fileList.firstChild.click();

            } catch(e) {
                content.innerHTML = `<div style="padding:12px 16px; color:#ef4444; font-size:0.75rem;">Error: ${e.message}</div>`;
            }
        }

        function renderDiffForFile(fullDiff, filename) {
            _activeDiffFile = filename;
            const content = document.getElementById('git-diff-content');
            // Extract just the section for this file
            const lines = fullDiff.split('\n');
            let inFile = false;
            const fileLines = [];
            for (const line of lines) {
                if (line.startsWith('diff --git')) {
                    inFile = line.includes(filename) || line.includes(filename.replace(/\//g,'\\'));
                    if (inFile) fileLines.push(line);
                } else if (inFile) {
                    if (line.startsWith('diff --git')) break;
                    fileLines.push(line);
                }
            }

            if (fileLines.length === 0) {
                content.innerHTML = '<div style="padding:12px 16px; color:var(--text-secondary); font-size:0.75rem;">No diff available for this file.</div>';
                return;
            }

            const wrapText = localStorage.getItem('diff-wrap-text') === 'true';
            const table = document.createElement('table');
            table.style.cssText = `border-collapse:collapse; width:100%; font-family:"Fira Code",monospace; font-size:0.74rem;${wrapText ? ' table-layout:fixed;' : ''}`;
            let lineNumOld = 0, lineNumNew = 0;

            fileLines.forEach(line => {
                const tr = document.createElement('tr');
                let bg = '', color = 'var(--text-primary)';
                let numOldTxt = '', numNewTxt = '';

                if (line.startsWith('@@')) {
                    // Parse hunk header @@ -old,n +new,n @@
                    const m = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
                    if (m) { lineNumOld = parseInt(m[1]); lineNumNew = parseInt(m[2]); }
                    bg = 'rgba(56,189,248,0.06)'; color = '#38bdf8';
                    numOldTxt = ''; numNewTxt = '';
                } else if (line.startsWith('+') && !line.startsWith('+++')) {
                    bg = 'rgba(52,211,153,0.1)'; color = '#34d399';
                    numNewTxt = lineNumNew++; numOldTxt = '';
                } else if (line.startsWith('-') && !line.startsWith('---')) {
                    bg = 'rgba(248,113,113,0.1)'; color = '#f87171';
                    numOldTxt = lineNumOld++; numNewTxt = '';
                } else if (line.startsWith('diff ') || line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ')) {
                    bg = ''; color = '#64748b';
                } else {
                    numOldTxt = lineNumOld++; numNewTxt = lineNumNew++;
                    color = 'var(--text-secondary)';
                }

                const numStyle = `${wrapText ? 'width:40px;' : 'width:1%;'}white-space:nowrap;padding:0 8px;text-align:right;color:#475569;user-select:none;font-size:0.68rem;border-right:1px solid rgba(255,255,255,0.06);vertical-align:top;`;
                const codeWrapStyle = wrapText ? 'white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;' : 'white-space:pre;';
                tr.style.backgroundColor = bg;
                tr.innerHTML = `
                    <td style="${numStyle}">${numOldTxt}</td>
                    <td style="${numStyle}">${numNewTxt}</td>
                    <td style="padding:0 12px;color:${color};${codeWrapStyle}">${line.replace(/</g,'&lt;').replace(/>/g,'&gt;')}</td>
                `;
                table.appendChild(tr);
            });

            content.innerHTML = '';
            content.appendChild(table);
        }

        function closeGitDiffModal() {
            document.getElementById('git-diff-modal').classList.remove('show');
        }

        // ── Commit Browser Modal ────────────────────────────────────
        let _browserHash = null;
        let _browserFilePath = null;

        async function openCommitBrowser(hash, msg) {
            if (!activeProject) return;
            _browserHash = hash;
            _browserFilePath = null;

            document.getElementById('commit-browser-hash').innerText = hash;
            document.getElementById('commit-browser-msg').innerText = msg || '';
            document.getElementById('commit-browser-files').innerHTML = '<div style="padding:8px 12px; color:var(--text-secondary); font-size:0.75rem;">Loading...</div>';
            document.getElementById('commit-browser-content').innerHTML = '<div style="padding:16px; color:var(--text-secondary); font-size:0.75rem; font-style:italic;">Select a file from the list</div>';
            document.getElementById('commit-browser-file-name').innerText = 'Select a file to view';
            document.getElementById('commit-browser-restore-btn').style.display = 'none';

            const modal = document.getElementById('commit-browser-modal');
            modal.classList.add('show');

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/tree?hash=${encodeURIComponent(hash)}&_=${Date.now()}`);
                const data = await res.json();
                if (!res.ok) {
                    document.getElementById('commit-browser-files').innerHTML = `<div style="padding:8px 12px; color:#ef4444; font-size:0.75rem;">${data.error || 'Failed to load'}</div>`;
                    return;
                }

                const fileList = document.getElementById('commit-browser-files');
                if (!data.files || data.files.length === 0) {
                    fileList.innerHTML = '<div style="padding:8px 12px; color:var(--text-secondary); font-size:0.75rem; font-style:italic;">No files found</div>';
                    return;
                }

                fileList.innerHTML = '';
                data.files.forEach(f => {
                    const row = document.createElement('div');
                    const ext = f.split('.').pop().toLowerCase();
                    row.style.cssText = 'padding:4px 10px; cursor:pointer; font-size:0.72rem; font-family:"Fira Code",monospace; color:var(--text-secondary); transition:background 0.1s; border-left:2px solid transparent; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;';
                    row.title = f;
                    row.innerText = f;
                    row.onmouseenter = () => { if (!row.classList.contains('active-browse-file')) row.style.backgroundColor = 'rgba(255,255,255,0.04)'; };
                    row.onmouseleave = () => { if (!row.classList.contains('active-browse-file')) row.style.backgroundColor = ''; };
                    row.onclick = () => {
                        fileList.querySelectorAll('.active-browse-file').forEach(r => {
                            r.classList.remove('active-browse-file');
                            r.style.backgroundColor = '';
                            r.style.borderLeftColor = 'transparent';
                            r.style.color = 'var(--text-secondary)';
                        });
                        row.classList.add('active-browse-file');
                        row.style.backgroundColor = 'rgba(167,139,250,0.08)';
                        row.style.borderLeftColor = '#a78bfa';
                        row.style.color = 'var(--text-primary)';
                        viewFileAtCommit(hash, f);
                    };
                    fileList.appendChild(row);
                });

                // Fit panel width to longest filename
                const longestName = data.files.reduce((a, b) => a.length > b.length ? a : b, '');
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                ctx.font = '11.52px "Fira Code", monospace';
                const textWidth = ctx.measureText(longestName).width;
                const panelWidth = Math.min(Math.max(Math.ceil(textWidth) + 28, 120), 380);
                fileList.style.width = panelWidth + 'px';

            } catch(e) {
                document.getElementById('commit-browser-files').innerHTML = `<div style="padding:8px 12px; color:#ef4444; font-size:0.75rem;">Error: ${e.message}</div>`;
            }
        }

        async function viewFileAtCommit(hash, filePath) {
            _browserFilePath = filePath;
            const contentEl = document.getElementById('commit-browser-content');
            const nameEl = document.getElementById('commit-browser-file-name');
            const restoreBtn = document.getElementById('commit-browser-restore-btn');

            nameEl.innerText = filePath;
            restoreBtn.style.display = 'none';
            contentEl.innerHTML = '<div style="padding:16px; color:var(--text-secondary); font-size:0.75rem;">Loading...</div>';

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/show?hash=${encodeURIComponent(hash)}&path=${encodeURIComponent(filePath)}&_=${Date.now()}`);
                const data = await res.json();
                if (!res.ok) {
                    contentEl.innerHTML = `<div style="padding:16px; color:#ef4444; font-size:0.75rem;">${data.error || 'Failed to load file'}</div>`;
                    return;
                }

                // Check size limit (1MB)
                if (data.size > 1048576) {
                    contentEl.innerHTML = `<div style="padding:16px; color:#f59e0b; font-size:0.75rem;">File too large to display (${(data.size/1024/1024).toFixed(1)} MB)</div>`;
                    return;
                }

                // Render as table with line numbers (same pattern as file viewer)
                const lines = data.content.split('\n');
                if (lines[lines.length-1] === '') lines.pop();
                const wrapBrowse = localStorage.getItem('diff-wrap-text') === 'true';
                const table = document.createElement('table');
                table.style.cssText = 'border-collapse:collapse; width:100%; font-family:"Fira Code",monospace; font-size:0.74rem;';
                lines.forEach((line, i) => {
                    const tr = document.createElement('tr');
                    const tdN = document.createElement('td');
                    tdN.style.cssText = 'width:1%; white-space:nowrap; padding:0 10px 0 6px; text-align:right; color:#475569; user-select:none; font-size:0.68rem; border-right:1px solid rgba(255,255,255,0.06); vertical-align:top;';
                    tdN.innerText = i + 1;
                    const tdC = document.createElement('td');
                    tdC.style.cssText = `padding:0 12px; color:var(--text-primary); white-space:${wrapBrowse ? 'pre-wrap' : 'pre'}; vertical-align:top;`;
                    tdC.textContent = line;
                    tr.appendChild(tdN);
                    tr.appendChild(tdC);
                    table.appendChild(tr);
                });
                contentEl.innerHTML = '';
                contentEl.appendChild(table);

                restoreBtn.style.display = 'inline-flex';
            } catch(e) {
                contentEl.innerHTML = `<div style="padding:16px; color:#ef4444; font-size:0.75rem;">Error: ${e.message}</div>`;
            }
        }

        async function restoreFileFromCommit() {
            if (!_browserHash || !_browserFilePath || !activeProject) return;
            if (!confirm(`Restore "${_browserFilePath}" to version ${_browserHash}?\n\nThis will overwrite your current file on disk.`)) return;

            const btn = document.getElementById('commit-browser-restore-btn');
            btn.innerText = '⏳ Restoring...';
            btn.disabled = true;

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/restore-file`, {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({ hash: _browserHash, path: _browserFilePath })
                });
                const data = await res.json();
                if (res.ok && data.success) {
                    btn.innerText = '✓ Restored';
                    btn.style.borderColor = '#34d399';
                    btn.style.color = '#34d399';
                    setTimeout(() => {
                        btn.innerText = '⏮ Restore file';
                        btn.style.borderColor = '#a78bfa';
                        btn.style.color = '#a78bfa';
                        btn.disabled = false;
                    }, 2500);
                } else {
                    alert('Restore failed: ' + (data.error || 'Unknown error'));
                    btn.innerText = '⏮ Restore file';
                    btn.disabled = false;
                }
            } catch(e) {
                alert('Error: ' + e.message);
                btn.innerText = '⏮ Restore file';
                btn.disabled = false;
            }
        }

        async function restoreAllFilesFromCommit() {
            if (!_browserHash || !activeProject) return;
            const fileListEl = document.getElementById('commit-browser-files');
            const rows = fileListEl.querySelectorAll('div[title]');
            const files = Array.from(rows).map(r => r.title).filter(f => f);
            if (files.length === 0) {
                alert('No files loaded yet. Wait for the file list to load first.');
                return;
            }
            if (!confirm(`Restore ALL ${files.length} files from commit ${_browserHash} to your working tree?\n\nThis will overwrite your current versions of these files.`)) return;

            const btn = document.getElementById('commit-browser-restore-all-btn');
            btn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/></svg> Restoring...`;
            btn.disabled = true;

            let success = 0, failed = [];
            for (const f of files) {
                try {
                    const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/restore-file`, {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({ hash: _browserHash, path: f })
                    });
                    const data = await res.json();
                    if (res.ok && data.success) success++;
                    else failed.push(f);
                } catch(e) {
                    failed.push(f);
                }
            }

            if (failed.length === 0) {
                btn.innerHTML = `✓ All ${success} restored`;
                btn.style.borderColor = '#34d399';
                btn.style.color = '#34d399';
                setTimeout(() => {
                    btn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg> Restore all files`;
                    btn.style.borderColor = '#a78bfa';
                    btn.style.color = '#a78bfa';
                    btn.disabled = false;
                }, 3000);
            } else {
                btn.innerHTML = `⚠ ${success} ok, ${failed.length} failed`;
                btn.style.borderColor = '#f59e0b';
                btn.style.color = '#f59e0b';
                btn.disabled = false;
                console.warn('Failed to restore:', failed);
            }
        }

        function closeCommitBrowser() {
            document.getElementById('commit-browser-modal').classList.remove('show');
            _browserHash = null;
            _browserFilePath = null;
        }

        function toggleGraphPanel() {
            const modal = document.getElementById('git-graph-window-modal');
            if (modal && modal.classList.contains('show')) closeGitSubModal('graph');
            else openGitSubModal('graph');
        }

        function onGraphLimitChange() {
            const sel = document.getElementById('graph-limit-select');
            if (sel) localStorage.setItem('graph-limit', sel.value);
            // Reload graph if its window is open
            const graphModal = document.getElementById('git-graph-window-modal');
            if (graphModal && graphModal.classList.contains('show')) loadGitGraph();
            // Always reload past commits in hub
            refreshPastCommits();
        }

        async function loadGitGraph() {
            const container = document.getElementById('git-graph-container');
            if (!container) return;
            if (!activeProject) {
                container.innerHTML = '<div style="padding:10px 14px; color:#f59e0b; font-size:0.76rem;">No active project.</div>';
                return;
            }
            container.innerHTML = '<div style="padding:10px 14px; color:var(--text-secondary); font-size:0.76rem;">Loading graph...</div>';
            const sel = document.getElementById('graph-limit-select');
            const limit = sel ? sel.value : (localStorage.getItem('graph-limit') || '50');
            try {
                const url = `/api/project/${encodeURIComponent(activeProject)}/git/graph?limit=${limit}&_=${Date.now()}`;
                const res = await fetch(url);
                const data = await res.json();
                if (!res.ok) {
                    container.innerHTML = `<div style="padding:10px 14px; color:#ef4444; font-size:0.76rem;">${data.error || 'API error ' + res.status}</div>`;
                    return;
                }
                if (!data.commits || data.commits.length === 0) {
                    container.innerHTML = `<div style="padding:10px 14px; color:var(--text-secondary); font-size:0.76rem;">No commits found for: <b>${activeProject}</b></div>`;
                    return;
                }
                renderGitGraph(container, data.commits, data.currentBranch);
            } catch(e) {
                container.innerHTML = `<div style="padding:10px 14px; color:#ef4444; font-size:0.76rem;">Error: ${e.message}</div>`;
            }
        }

        function renderGitGraph(container, commits, currentBranch) {
            if (!commits || commits.length === 0) {
                container.innerHTML = `<div style="padding:10px 14px; color:var(--text-secondary); font-size:0.76rem;">No commits found for project: ${activeProject}</div>`;
                return;
            }

            // --- Lane assignment (single pass, top-to-bottom) ---
            // slots[i] = fullHash we are waiting for in lane i, or null if free.
            const slots = [];
            const laneOf = {};

            // Strip parents not in this commit window — they are commits beyond
            // the -n limit, not visible in this view. Prevents open ghost slots.
            const knownHashes = new Set(commits.map(c => c.fullHash));
            commits.forEach(c => { c.parents = c.parents.filter(p => knownHashes.has(p)); });

            function getFreeSlot() {
                const i = slots.indexOf(null);
                return i !== -1 ? i : slots.length;
            }

            commits.forEach(c => {
                // Which lane is this commit expected in?
                let lane = slots.indexOf(c.fullHash);
                if (lane === -1) lane = getFreeSlot(); // new branch head
                laneOf[c.fullHash] = lane;

                // Free this slot — commit has been placed
                slots[lane] = null;

                // Assign slots to parents
                c.parents.forEach((p, pIdx) => {
                    if (slots.indexOf(p) !== -1) return; // already tracked by another lane
                    if (pIdx === 0) {
                        slots[lane] = p; // first parent continues this lane
                    } else {
                        const sl = getFreeSlot();
                        slots[sl] = p; // merge source gets a free slot
                    }
                });

                // Compact trailing nulls so lane count stays minimal
                while (slots.length > 0 && slots[slots.length - 1] === null) slots.pop();
            });

            // --- Rendering ---
            const table = document.createElement('table');
            table.style.cssText = 'border-collapse:collapse; width:100%;';
            // drawSlots mirrors slots but rebuilt as we render
            const drawSlots = [];
            const laneSpacing = 16;
            const leftPadding = 12;

            commits.forEach(c => {
                const lane = laneOf[c.fullHash] ?? 0;
                const color = GRAPH_COLORS[lane % GRAPH_COLORS.length];
                const isMerge = c.parents.length > 1;
                const isNewBranch = (drawSlots.indexOf(c.fullHash) === -1);

                // SVG width based on currently active lanes
                let maxLane = lane;
                drawSlots.forEach((h, l) => { if (h != null) maxLane = Math.max(maxLane, l); });
                const svgW = leftPadding + (maxLane + 1) * laneSpacing + laneSpacing;

                let badges = '';
                (c.refs || []).forEach(r => {
                    if (!r) return;
                    if (r.includes('HEAD ->')) {
                        const b = r.replace('HEAD ->', '').trim();
                        badges += `<span style="background:#1d4ed8;color:#bfdbfe;padding:0 5px;border-radius:3px;font-size:0.65rem;font-weight:700;">▶ ${b}</span> `;
                    } else if (r === 'HEAD') {
                        badges += `<span style="background:#374151;color:#d1d5db;padding:0 5px;border-radius:3px;font-size:0.65rem;">HEAD</span> `;
                    } else if (r.startsWith('tag:')) {
                        badges += `<span style="background:#78350f;color:#fde68a;padding:0 5px;border-radius:3px;font-size:0.65rem;">🏷 ${r.replace('tag:','').trim()}</span> `;
                    } else if (r.startsWith('origin/')) {
                        badges += `<span style="background:#164e63;color:#67e8f9;padding:0 5px;border-radius:3px;font-size:0.65rem;">↑ ${r}</span> `;
                    } else {
                        badges += `<span style="background:#1e3a5f;color:#93c5fd;padding:0 5px;border-radius:3px;font-size:0.65rem;">⎇ ${r}</span> `;
                    }
                });

                let lines = '';

                // 1. Pass-through lines for every still-active lane except this commit's lane
                drawSlots.forEach((h, l) => {
                    if (h != null && l !== lane) {
                        const x = leftPadding + l * laneSpacing;
                        lines += `<line x1="${x}" y1="0" x2="${x}" y2="50" stroke="${GRAPH_COLORS[l % GRAPH_COLORS.length]}" stroke-width="2.5" stroke-linecap="round"/>`;
                    }
                });

                // 2. Incoming line from top (only for continuing branches, not new heads)
                if (!isNewBranch) {
                    const x = leftPadding + lane * laneSpacing;
                    lines += `<line x1="${x}" y1="0" x2="${x}" y2="25" stroke="${color}" stroke-width="2.5" stroke-linecap="round"/>`;
                }

                // 3. Free this commit's draw slot
                if (drawSlots[lane] === c.fullHash) drawSlots[lane] = null;

                // 4. Outgoing lines to parents
                c.parents.forEach((p, pIdx) => {
                    let pLane = drawSlots.indexOf(p);
                    if (pLane === -1) {
                        if (pIdx === 0) {
                            pLane = lane;
                        } else {
                            pLane = drawSlots.indexOf(null);
                            if (pLane === -1) pLane = drawSlots.length;
                        }
                        drawSlots[pLane] = p;
                    }
                    const x1 = leftPadding + lane * laneSpacing;
                    const x2 = leftPadding + pLane * laneSpacing;
                    const parentColor = GRAPH_COLORS[pLane % GRAPH_COLORS.length];
                    if (x1 === x2) {
                        lines += `<line x1="${x1}" y1="25" x2="${x2}" y2="50" stroke="${parentColor}" stroke-width="2.5" stroke-linecap="round"/>`;
                    } else {
                        lines += `<path d="M ${x1} 25 C ${x1} 37, ${x2} 38, ${x2} 50" fill="none" stroke="${parentColor}" stroke-width="2.5" stroke-linecap="round"/>`;
                    }
                });

                // Root commits (no parents): free the lane so it doesn't linger
                if (c.parents.length === 0 && drawSlots[lane] === c.fullHash) drawSlots[lane] = null;

                // 5. Commit dot
                const cx = leftPadding + lane * laneSpacing;
                if (isMerge) {
                    lines += `<circle cx="${cx}" cy="25" r="5.5" fill="${color}"/>`;
                    lines += `<circle cx="${cx}" cy="25" r="2.5" fill="var(--bg-main)"/>`;
                } else {
                    lines += `<circle cx="${cx}" cy="25" r="4.5" fill="${color}"/>`;
                }

                const tr = document.createElement('tr');
                tr.style.cssText = 'border-bottom:1px solid rgba(255,255,255,0.04); height:50px;';
                tr.onmouseenter = () => tr.style.backgroundColor = 'rgba(255,255,255,0.05)';
                tr.onmouseleave = () => tr.style.backgroundColor = '';

                const tdG = document.createElement('td');
                tdG.style.cssText = `padding:0; vertical-align:middle; width:${svgW}px; min-width:${svgW}px; height:50px; line-height:0;`;
                tdG.innerHTML = `<svg width="${svgW}" height="50" style="display:block; overflow:visible;">${lines}</svg>`;

                const tdI = document.createElement('td');
                tdI.style.cssText = 'padding:4px 10px; vertical-align:middle; box-sizing:border-box;';
                const msg = c.message.replace(/</g,'&lt;').replace(/>/g,'&gt;');
                tdI.innerHTML = `
                    <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-bottom:1px;line-height:1.2;">
                        <code style="color:${color};font-size:0.7rem;font-weight:700;">${c.hash}</code>
                        ${badges}
                        <button onclick="event.stopPropagation();openGitDiffModal('${c.hash}^','${c.hash}')" title="View changes in this commit" style="background:none;border:1px solid #334155;border-radius:3px;color:#64748b;cursor:pointer;padding:0 5px;font-size:0.65rem;line-height:1.6;transition:all 0.15s;" onmouseenter="this.style.borderColor='#38bdf8';this.style.color='#38bdf8'" onmouseleave="this.style.borderColor='#334155';this.style.color='#64748b'">diff</button>
                        <button data-hash="${c.hash}" data-msg="${c.message.replace(/"/g,'&quot;').substring(0,60)}" onclick="event.stopPropagation();openCommitBrowser(this.dataset.hash,this.dataset.msg)" title="Browse files at this commit" style="background:none;border:1px solid #334155;border-radius:3px;color:#64748b;cursor:pointer;padding:0 5px;font-size:0.65rem;line-height:1.6;transition:all 0.15s;" onmouseenter="this.style.borderColor='#a78bfa';this.style.color='#a78bfa'" onmouseleave="this.style.borderColor='#334155';this.style.color='#64748b'">browse</button>
                        ${(c.insertions||c.deletions) ? `<span style="font-size:0.65rem;font-family:'Fira Code',monospace;display:inline-flex;gap:3px;align-items:center;">${c.insertions ? `<span style="color:#34d399;">+${c.insertions}</span>` : ''}${c.deletions ? `<span style="color:#f87171;">-${c.deletions}</span>` : ''}</span>` : ''}
                    </div>
                    <div style="color:var(--text-primary);font-size:0.76rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:380px;line-height:1.2;" title="${msg}">${msg}</div>
                    <div style="color:var(--text-secondary);font-size:0.67rem;margin-top:1px;line-height:1.1;">${c.author} · ${c.date}</div>
                `;

                tr.appendChild(tdG);
                tr.appendChild(tdI);
                table.appendChild(tr);
            });

            container.innerHTML = '';
            container.appendChild(table);
        }

        // ── Git Stash Manager ─────────────────────────────────────────────────
        let stashPanelOpen = false;

        function toggleStashPanel() {
            const modal = document.getElementById('git-stash-window-modal');
            if (modal && modal.classList.contains('show')) closeGitSubModal('stash');
            else openGitSubModal('stash');
        }

        async function loadStashes() {
            if (!activeProject) return;
            const listEl = document.getElementById('stash-list');
            const badge = document.getElementById('stash-count-badge');
            const statusEl = document.getElementById('stash-status-msg');
            if (!listEl) return;
            listEl.innerHTML = '<div style="padding:10px 14px; color:var(--text-secondary); font-size:0.8rem;">Loading...</div>';
            if (statusEl) statusEl.innerText = '';
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/stash/list`);
                const data = await res.json();
                if (!res.ok) {
                    listEl.innerHTML = `<div style="padding:10px 14px; color:#ef4444; font-size:0.8rem;">${data.error || 'Failed to load stashes'}</div>`;
                    return;
                }
                const stashes = data.stashes || [];
                if (badge) {
                    if (stashes.length > 0) {
                        badge.textContent = stashes.length;
                        badge.style.display = 'inline-block';
                    } else {
                        badge.style.display = 'none';
                    }
                }
                if (stashes.length === 0) {
                    listEl.innerHTML = '<div style="padding:10px 14px; color:var(--text-secondary); font-size:0.8rem; font-style:italic;">No stashes found.</div>';
                    return;
                }
                listEl.innerHTML = stashes.map(s => `
                    <div style="padding:7px 12px; border-bottom:1px solid var(--border-color); display:flex; align-items:center; gap:8px; transition:background-color 0.15s;" onmouseenter="this.style.backgroundColor='var(--bg-sidebar)'" onmouseleave="this.style.backgroundColor='transparent'">
                        <span style="font-family:'Fira Code',monospace; font-size:0.68rem; color:#fb923c; min-width:72px; flex-shrink:0;">${s.ref}</span>
                        <div style="flex:1; min-width:0;">
                            <div style="font-size:0.78rem; color:var(--text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${s.message}">${s.message}</div>
                            <div style="font-size:0.68rem; color:var(--text-muted); margin-top:1px;">${s.when}</div>
                        </div>
                        <div style="display:flex; gap:4px; flex-shrink:0;">
                            <button onclick="gitStashApply('${s.ref}')" title="Apply — restore stash, keep it in list" style="background:none; border:1px solid #38bdf8; color:#38bdf8; cursor:pointer; font-size:0.68rem; padding:2px 7px; border-radius:4px; transition:all 0.2s; white-space:nowrap;" onmouseenter="this.style.backgroundColor='rgba(56,189,248,0.12)'" onmouseleave="this.style.backgroundColor='transparent'">Apply</button>
                            <button onclick="gitStashPop('${s.ref}')" title="Pop — restore stash and remove from list" style="background:none; border:1px solid #34d399; color:#34d399; cursor:pointer; font-size:0.68rem; padding:2px 7px; border-radius:4px; transition:all 0.2s; white-space:nowrap;" onmouseenter="this.style.backgroundColor='rgba(52,211,153,0.12)'" onmouseleave="this.style.backgroundColor='transparent'">Pop</button>
                            <button onclick="gitStashDrop('${s.ref}')" title="Drop — delete this stash permanently" style="background:none; border:1px solid #f87171; color:#f87171; cursor:pointer; font-size:0.68rem; padding:2px 7px; border-radius:4px; transition:all 0.2s; white-space:nowrap;" onmouseenter="this.style.backgroundColor='rgba(248,113,113,0.12)'" onmouseleave="this.style.backgroundColor='transparent'">Drop</button>
                        </div>
                    </div>
                `).join('');
            } catch (e) {
                listEl.innerHTML = `<div style="padding:10px 14px; color:#ef4444; font-size:0.8rem;">Error loading stashes.</div>`;
            }
        }

        async function gitStashPush() {
            if (!activeProject) return;
            const msgInput = document.getElementById('stash-message-input');
            const statusEl = document.getElementById('stash-status-msg');
            const btn = document.getElementById('stash-push-btn');
            const message = msgInput ? msgInput.value.trim() : '';
            if (btn) { btn.disabled = true; btn.style.opacity = '0.6'; }
            if (statusEl) statusEl.innerText = '';
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/stash/push`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ message })
                });
                const data = await res.json();
                if (res.ok && data.success) {
                    if (msgInput) msgInput.value = '';
                    if (statusEl) { statusEl.style.color = '#34d399'; statusEl.innerText = '✓ ' + (data.output || 'Stashed!'); }
                    loadStashes();
                } else {
                    if (statusEl) { statusEl.style.color = '#ef4444'; statusEl.innerText = data.error || 'Stash failed'; }
                }
            } catch (e) {
                if (statusEl) { statusEl.style.color = '#ef4444'; statusEl.innerText = e.message; }
            } finally {
                if (btn) { btn.disabled = false; btn.style.opacity = '1'; }
            }
        }

        async function gitStashApply(ref) {
            if (!activeProject) return;
            const statusEl = document.getElementById('stash-status-msg');
            if (statusEl) statusEl.innerText = '';
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/stash/apply`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ref })
                });
                const data = await res.json();
                if (res.ok && data.success) {
                    if (statusEl) { statusEl.style.color = '#34d399'; statusEl.innerText = '✓ Applied ' + ref; }
                    // Refresh the changed files list so staged files update
                    setTimeout(() => openGitCommitModal(), 800);
                } else {
                    if (statusEl) { statusEl.style.color = '#ef4444'; statusEl.innerText = data.error || 'Apply failed'; }
                }
            } catch (e) {
                if (statusEl) { statusEl.style.color = '#ef4444'; statusEl.innerText = e.message; }
            }
        }

        async function gitStashPop(ref) {
            if (!activeProject) return;
            const statusEl = document.getElementById('stash-status-msg');
            if (statusEl) statusEl.innerText = '';
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/stash/pop`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ref })
                });
                const data = await res.json();
                if (res.ok && data.success) {
                    if (statusEl) { statusEl.style.color = '#34d399'; statusEl.innerText = '✓ Popped ' + ref; }
                    setTimeout(() => openGitCommitModal(), 800);
                } else {
                    if (statusEl) { statusEl.style.color = '#ef4444'; statusEl.innerText = data.error || 'Pop failed'; }
                }
            } catch (e) {
                if (statusEl) { statusEl.style.color = '#ef4444'; statusEl.innerText = e.message; }
            }
        }

        async function gitStashDrop(ref) {
            if (!activeProject) return;
            if (!confirm(`Drop ${ref}? This permanently deletes the stash.`)) return;
            const statusEl = document.getElementById('stash-status-msg');
            if (statusEl) statusEl.innerText = '';
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/stash/drop`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ref })
                });
                const data = await res.json();
                if (res.ok && data.success) {
                    if (statusEl) { statusEl.style.color = '#34d399'; statusEl.innerText = '✓ Dropped ' + ref; }
                    loadStashes();
                } else {
                    if (statusEl) { statusEl.style.color = '#ef4444'; statusEl.innerText = data.error || 'Drop failed'; }
                }
            } catch (e) {
                if (statusEl) { statusEl.style.color = '#ef4444'; statusEl.innerText = e.message; }
            }
        }

        function toggleBranchPanel() {
            const modal = document.getElementById('git-branches-window-modal');
            if (modal && modal.classList.contains('show')) closeGitSubModal('branches');
            else openGitSubModal('branches');
        }

        async function loadBranches() {
            if (!activeProject) return;
            const listEl = document.getElementById('branch-list');
            listEl.innerHTML = '<div style="padding:10px 14px; color:var(--text-secondary); font-size:0.8rem;">Loading...</div>';
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/branches`);
                if (!res.ok) {
                    const d = await res.json();
                    listEl.innerHTML = `<div style="padding:10px 14px;color:#ef4444;font-size:0.8rem;">${d.error || 'Failed to load branches'}</div>`;
                    return;
                }
                const data = await res.json();
                const branches = data.branches || [];
                if (!branches.length) {
                    listEl.innerHTML = '<div style="padding:10px 14px;color:var(--text-secondary);font-size:0.8rem;font-style:italic;">No branches found.</div>';
                    return;
                }
                listEl.innerHTML = '';
                branches.forEach(b => {
                    const row = document.createElement('div');
                    row.style.cssText = 'display:flex; align-items:center; gap:8px; padding:7px 12px; border-bottom:1px solid var(--border-color); transition:background-color 0.12s;';
                    row.onmouseenter = () => row.style.backgroundColor = 'var(--bg-sidebar)';
                    row.onmouseleave = () => row.style.backgroundColor = 'transparent';

                    const isCurrent = b.current;
                    row.innerHTML = `
                        <span style="font-family:'Fira Code',monospace; font-size:0.78rem; flex:1; color:${isCurrent ? '#38bdf8' : 'var(--text-primary)'}; font-weight:${isCurrent ? '600' : '400'};">
                            ${isCurrent ? '● ' : '○ '}${b.name}
                            ${isCurrent ? '<span style="font-size:0.65rem; color:#38bdf8; margin-left:4px;">(current)</span>' : ''}
                        </span>
                        ${!isCurrent ? `
                        <button onclick="switchBranch('${b.name}')" title="Switch to this branch"
                            style="padding:3px 9px; font-size:0.72rem; background:none; border:1px solid var(--border-color); border-radius:5px; color:var(--text-primary); cursor:pointer; white-space:nowrap; transition:all 0.15s;"
                            onmouseenter="this.style.borderColor='var(--accent-color)'; this.style.color='var(--accent-color)'"
                            onmouseleave="this.style.borderColor='var(--border-color)'; this.style.color='var(--text-primary)'">
                            Switch
                        </button>
                        <button onclick="mergeBranch('${b.name}')" title="Merge ${b.name} into current branch"
                            style="padding:3px 9px; font-size:0.72rem; background:none; border:1px solid var(--border-color); border-radius:5px; color:var(--text-primary); cursor:pointer; white-space:nowrap; transition:all 0.15s;"
                            onmouseenter="this.style.borderColor='#22c55e'; this.style.color='#22c55e'"
                            onmouseleave="this.style.borderColor='var(--border-color)'; this.style.color='var(--text-primary)'">
                            Merge → current
                        </button>
                        <button onclick="deleteBranch('${b.name}')" title="Delete branch ${b.name}"
                            style="padding:3px 7px; font-size:0.72rem; background:none; border:1px solid var(--border-color); border-radius:5px; color:var(--text-muted); cursor:pointer; white-space:nowrap; transition:all 0.15s;"
                            onmouseenter="this.style.borderColor='#ef4444'; this.style.color='#ef4444'"
                            onmouseleave="this.style.borderColor='var(--border-color)'; this.style.color='var(--text-muted)'">
                            🗑
                        </button>` : ''}
                    `;
                    listEl.appendChild(row);
                });
            } catch (e) {
                listEl.innerHTML = `<div style="padding:10px 14px;color:#ef4444;font-size:0.8rem;">Error: ${e.message}</div>`;
            }
        }

        async function createBranch() {
            const nameInput = document.getElementById('new-branch-name');
            const statusEl = document.getElementById('branch-status-msg');
            const name = nameInput.value.trim();
            if (!name || !activeProject) return;
            statusEl.style.color = 'var(--text-secondary)';
            statusEl.innerText = `Creating branch "${name}"...`;
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/branch/create`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ branch_name: name })
                });
                const data = await res.json();
                if (!res.ok || !data.success) {
                    statusEl.style.color = '#ef4444';
                    statusEl.innerText = data.error || 'Failed to create branch.';
                    return;
                }
                statusEl.style.color = '#22c55e';
                statusEl.innerText = `✓ Created & switched to "${name}"`;
                nameInput.value = '';
                loadBranches();
                updateStatsMonitor();
                // Update the branch shown in the modal header
                const branchEl = document.getElementById('git-modal-branch');
                if (branchEl) branchEl.innerText = name;
            } catch (e) {
                statusEl.style.color = '#ef4444';
                statusEl.innerText = 'Connection error.';
            }
        }

        async function switchBranch(name) {
            const statusEl = document.getElementById('branch-status-msg');
            statusEl.style.color = 'var(--text-secondary)';
            statusEl.innerText = `Switching to "${name}"...`;
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/branch/switch`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ branch_name: name })
                });
                const data = await res.json();
                if (!res.ok || !data.success) {
                    statusEl.style.color = '#ef4444';
                    statusEl.innerText = data.error || 'Failed to switch branch.';
                    return;
                }
                statusEl.style.color = '#22c55e';
                statusEl.innerText = `✓ Switched to "${name}"`;
                loadBranches();
                updateStatsMonitor();
                const branchEl = document.getElementById('git-modal-branch');
                if (branchEl) branchEl.innerText = name;
                // Reload changed files for new branch
                const filesEl = document.getElementById('git-changed-files');
                const subtitleEl = document.getElementById('git-modal-subtitle');
                filesEl.innerHTML = '<div style="padding:10px 14px;color:var(--text-secondary);font-size:0.8rem;">Reloading...</div>';
                const fres = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/files`);
                if (fres.ok) {
                    const fdata = await fres.json();
                    const files = fdata.files || [];
                    subtitleEl.innerText = files.length ? `${files.length} file${files.length !== 1 ? 's' : ''} changed` : 'No changes to commit';
                    filesEl.innerHTML = files.length
                        ? files.map(f => `<div style="display:flex;align-items:center;gap:10px;padding:6px 14px;border-bottom:1px solid var(--border-color);font-family:'Fira Code',monospace;font-size:0.78rem;"><span style="color:${f.color};font-weight:600;min-width:90px;font-size:0.7rem;text-transform:uppercase;">${f.label}</span><span style="color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${f.path}</span></div>`).join('')
                        : '<div style="padding:10px 14px;color:var(--text-secondary);font-size:0.8rem;font-style:italic;">No changed files.</div>';
                }
            } catch (e) {
                statusEl.style.color = '#ef4444';
                statusEl.innerText = 'Connection error.';
            }
        }

        async function mergeBranch(name) {
            const statusEl = document.getElementById('branch-status-msg');
            const currentBranch = document.getElementById('git-modal-branch')?.innerText || 'current branch';
            if (!confirm(`Merge "${name}" into "${currentBranch}"?\n\nThis will combine all commits from "${name}" into "${currentBranch}".`)) return;
            statusEl.style.color = 'var(--text-secondary)';
            statusEl.innerText = `Merging "${name}" → "${currentBranch}"...`;
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/branch/merge`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ branch_name: name })
                });
                const data = await res.json();
                if (!res.ok || !data.success) {
                    statusEl.style.color = '#ef4444';
                    statusEl.innerText = `Merge failed: ${data.error || 'Unknown error'}`;
                    return;
                }
                statusEl.style.color = '#22c55e';
                statusEl.innerText = `✓ Merged "${name}" into "${currentBranch}"`;
                loadBranches();
                updateStatsMonitor();
                openGitCommitModal(); // Refresh changed files
            } catch (e) {
                statusEl.style.color = '#ef4444';
                statusEl.innerText = 'Connection error.';
            }
        }

        async function deleteBranch(name, force = false) {
            const statusEl = document.getElementById('branch-status-msg');
            if (!force && !confirm(`Delete branch "${name}"?\n\nThis only deletes it if it has already been merged. Use force delete if you want to delete it regardless.`)) return;
            statusEl.style.color = 'var(--text-secondary)';
            statusEl.innerText = `Deleting "${name}"...`;
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/branch/delete`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ branch_name: name, force })
                });
                const data = await res.json();
                if (!res.ok || !data.success) {
                    if (data.not_merged) {
                        // Offer force delete
                        if (confirm(`"${name}" has unmerged commits.\n\nForce delete it anyway? This will permanently lose those commits.`)) {
                            deleteBranch(name, true);
                        } else {
                            statusEl.style.color = 'var(--text-secondary)';
                            statusEl.innerText = 'Delete cancelled.';
                        }
                        return;
                    }
                    statusEl.style.color = '#ef4444';
                    statusEl.innerText = data.error || 'Failed to delete branch.';
                    return;
                }
                statusEl.style.color = '#22c55e';
                statusEl.innerText = `✓ Deleted "${name}"`;
                loadBranches();
            } catch (e) {
                statusEl.style.color = '#ef4444';
                statusEl.innerText = 'Connection error.';
            }
        }

        async function discardAllChanges() {
            const statusEl = document.getElementById('git-status-msg');
            if (!confirm('Discard ALL uncommitted changes? This cannot be undone.')) return;

            statusEl.style.color = 'var(--text-secondary)';
            statusEl.innerText = 'Discarding changes...';

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/discard`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' }
                });
                const data = await res.json();
                if (!res.ok || data.error) {
                    statusEl.style.color = '#ef4444';
                    statusEl.innerText = `Failed: ${data.error || 'Unknown error'}`;
                } else {
                    statusEl.style.color = '#22c55e';
                    statusEl.innerText = 'All changes discarded ✓';
                    // Refresh changed files list and git status
                    openGitCommitModal();
                    updateStatsMonitor();
                }
            } catch (e) {
                statusEl.style.color = '#ef4444';
                statusEl.innerText = 'Connection error.';
            }
        }

        async function checkoutCommit(hash) {
            _setGitHubStatus(`Checking out ${hash}...`, 'var(--text-secondary)');

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/checkout`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ commit_hash: hash })
                });
                const data = await res.json();
                if (!res.ok || data.error) {
                    _setGitHubStatus(`Checkout failed: ${data.error || 'Unknown error'}`, '#ef4444');
                } else {
                    _setGitHubStatus(`Checked out ${hash} ✓ — in detached HEAD state`, '#a78bfa');
                    // Show return bar
                    const returnBar = document.getElementById('git-checkout-returnbar');
                    if (returnBar) returnBar.style.display = 'flex';
                }
            } catch (e) {
                _setGitHubStatus('Connection error.', '#ef4444');
            }
        }

        async function restoreWorkspaceFolderToCommit(hash) {
            if (!activeProject) return;
            const confirmed = confirm(
                `Restore the entire "${activeProject}" workspace folder to commit ${hash}?\n\n` +
                `This overwrites staged and unstaged changes in that folder, removes untracked files there, and stages the restored snapshot. ` +
                `Files outside this workspace folder are left alone. Ignored files are kept.\n\nContinue?`
            );
            if (!confirmed) return;

            _setGitHubStatus(`Restoring workspace folder to ${hash}...`, 'var(--text-secondary)');
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/restore-folder`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ hash })
                });
                const data = await res.json();
                if (!res.ok || !data.success) {
                    _setGitHubStatus(`Restore failed: ${data.error || 'Unknown error'}`, '#ef4444');
                    return;
                }

                _setGitHubStatus(`Workspace folder restored to ${hash}; snapshot changes are staged.`, '#fb923c');
                updateStatsMonitor();
                refreshPastCommits();

                const filesEl = document.getElementById('git-changed-files');
                const subtitleEl = document.getElementById('git-modal-subtitle');
                const commitSubEl = document.getElementById('git-commit-window-subtitle');
                const commitBadge = document.getElementById('git-commit-tile-badge');
                if (filesEl) filesEl.innerHTML = '<div style="padding:10px 14px;color:var(--text-secondary);font-size:0.8rem;">Reloading...</div>';
                const fres = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/files`);
                if (fres.ok) {
                    const fdata = await fres.json();
                    const files = fdata.files || [];
                    const summaryText = files.length ? `${files.length} file${files.length !== 1 ? 's' : ''} changed` : 'No changes to commit';
                    if (subtitleEl) subtitleEl.innerText = files.length ? summaryText : 'Clean';
                    if (commitSubEl) commitSubEl.innerText = summaryText;
                    if (commitBadge) { commitBadge.innerText = String(files.length); commitBadge.style.display = files.length ? 'inline-flex' : 'none'; }
                    if (filesEl) filesEl.innerHTML = files.length
                        ? files.map(f => `<div style="display:flex;align-items:center;gap:10px;padding:6px 14px;border-bottom:1px solid var(--border-color);font-family:'Fira Code',monospace;font-size:0.78rem;"><span style="color:${f.color};font-weight:600;min-width:90px;font-size:0.7rem;text-transform:uppercase;">${f.label}</span><span style="color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${f.path}</span></div>`).join('')
                        : '<div style="padding:10px 14px;color:var(--text-secondary);font-size:0.8rem;font-style:italic;">No changed files.</div>';
                }
            } catch (e) {
                _setGitHubStatus('Connection error.', '#ef4444');
            }
        }

        async function returnToLatest() {
            _setGitHubStatus('Returning to latest commit...', 'var(--text-secondary)');

            try {
                const res = await fetch(`/api/project/${encodeURIComponent(activeProject)}/git/return-branch`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' }
                });
                const data = await res.json();
                if (!res.ok || data.error) {
                    _setGitHubStatus(`Failed: ${data.error || 'Unknown error'}`, '#ef4444');
                } else {
                    _setGitHubStatus(`Returned to ${data.branch} ✓`, '#22c55e');
                    // Hide return bar
                    const returnBar = document.getElementById('git-checkout-returnbar');
                    if (returnBar) returnBar.style.display = 'none';
                    refreshPastCommits();
                    updateStatsMonitor();
                }
            } catch (e) {
                _setGitHubStatus('Connection error.', '#ef4444');
            }
        }

        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                const openSub = getOpenGitSubModalName();
                if (openSub) { closeGitSubModal(openSub); return; }
                const gitModal = document.getElementById('git-modal');
                if (gitModal && gitModal.classList.contains('show')) { closeGitModal(); return; }
            }
        });

        // ──────────────────────────────────────────────────────────────────────────

        window.addEventListener('keydown', (e) => {
            if (e.key === 'F5') {
                e.preventDefault();
                refreshPage();
                return;
            }
            const manager = document.getElementById('manager-modal');
            if (manager && manager.classList.contains('show')) {
                const rows = Array.from(document.querySelectorAll('#manager-project-list-container .manager-palette-row'));
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (rows.length) {
                        const direction = e.key === 'ArrowDown' ? 1 : -1;
                        managerPaletteIndex = (managerPaletteIndex + direction + rows.length) % rows.length;
                        updateManagerPaletteSelection();
                    }
                    return;
                }
                if (e.key === 'Enter' && managerPaletteIndex >= 0 && rows[managerPaletteIndex]) {
                    e.preventDefault();
                    rows[managerPaletteIndex].click();
                    return;
                }
                if ((e.ctrlKey || e.metaKey) && /^[1-9]$/.test(e.key) && managerPaletteView === 'projects') {
                    const index = Number(e.key) - 1;
                    if (rows[index]) {
                        e.preventDefault();
                        rows[index].click();
                        return;
                    }
                }
            }
            if (e.key === 'Escape') {
                if (manager && manager.classList.contains('show')) {
                    closeManagerModal();
                }
            } else if (e.key === 'F1') {
                e.preventDefault();
                openManagerModal();
            }
        });

        // ── Mobile keyboard viewport fix ────────────────────────────────────────
        // When the mobile keyboard opens on mobile devices, browsers shrink the viewport.
        if (window.visualViewport) {
            const applyViewportFix = () => {
                if (window.innerWidth > 768) {
                    document.body.style.position = '';
                    document.body.style.width = '';
                    document.body.style.height = '';
                    document.body.style.top = '';
                    document.body.style.left = '';
                    return;
                }
                const vv = window.visualViewport;
                document.body.style.height = vv.height + 'px';
                document.body.style.top = vv.offsetTop + 'px';
                document.body.style.left = vv.offsetLeft + 'px';
                document.body.style.position = 'fixed';
                document.body.style.width = vv.width + 'px';
            };
            window.visualViewport.addEventListener('resize', applyViewportFix);
            window.visualViewport.addEventListener('scroll', applyViewportFix);
            applyViewportFix();
        }

        // ── Active Ports Monitor ──────────────────────────────────────────────
        let portsList = [];
        let starredPorts = {};

        async function openPortsMonitorModal() {
            document.getElementById('ports-modal').classList.add('show');
            await refreshPortsList();
        }

        function closePortsMonitorModal() {
            document.getElementById('ports-modal').classList.remove('show');
        }

        async function refreshPortsList() {
            const tbody = document.getElementById('ports-table-body');
            tbody.innerHTML = '<tr><td colspan="6" style="padding:20px; text-align:center; color:var(--text-secondary);">Scanning ports...</td></tr>';
            
            try {
                const res = await fetch('/api/system/ports');
                const data = await res.json();
                if (!res.ok || data.error) {
                    tbody.innerHTML = `<tr><td colspan="6" style="padding:20px; text-align:center; color:#ef4444;">Failed to load ports: ${data.error || 'Unknown error'}</td></tr>`;
                    return;
                }
                
                portsList = data.ports || [];
                starredPorts = data.starred || {};
                
                // Add offline starred ports
                const activePortStr = portsList.map(p => String(p.port));
                for (const port in starredPorts) {
                    if (!activePortStr.includes(port)) {
                        portsList.push({
                            port: parseInt(port),
                            processName: 'Offline (Saved)',
                            pid: '-',
                            state: 'OFFLINE'
                        });
                    }
                }
                
                renderPortsTable(portsList);
            } catch (err) {
                tbody.innerHTML = `<tr><td colspan="6" style="padding:20px; text-align:center; color:#ef4444;">Connection error.</td></tr>`;
            }
        }

        function getStarredPorts() {
            return Object.keys(starredPorts);
        }
        
        async function toggleStarPort(port) {
            const isStarred = getStarredPorts().includes(String(port));
            const newStarred = !isStarred;
            const notes = newStarred ? (starredPorts[String(port)] || '') : '';
            
            try {
                const res = await fetch('/api/system/ports/starred', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ port: port, notes: notes, starred: newStarred })
                });
                const data = await res.json();
                if (res.ok && data.success) {
                    await refreshPortsList();
                }
            } catch (err) {
                console.error('Error saving starred port:', err);
            }
        }
        
        async function editPortNote(port) {
            const currentNote = starredPorts[port] || '';
            const newNote = prompt(`Edit note for port ${port}:`, currentNote);
            if (newNote === null) return; // Cancelled
            
            try {
                const res = await fetch('/api/system/ports/starred', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ port: port, notes: newNote, starred: true })
                });
                const data = await res.json();
                if (res.ok && data.success) {
                    await refreshPortsList();
                }
            } catch (err) {
                console.error('Error updating note:', err);
            }
        }

        function renderPortsTable(ports) {
            const tbody = document.getElementById('ports-table-body');
            tbody.innerHTML = '';
            
            if (ports.length === 0) {
                tbody.innerHTML = '<tr><td colspan="6" style="padding:20px; text-align:center; color:var(--text-secondary);">No active TCP or UDP endpoints found.</td></tr>';
                document.getElementById('ports-count').innerText = '0 active endpoints';
                return;
            }
            
            const starred = getStarredPorts();
            
            // Sort ports: starred first, then by port number
            const sortedPorts = [...ports].sort((a, b) => {
                const aStar = starred.includes(String(a.port)) ? 1 : 0;
                const bStar = starred.includes(String(b.port)) ? 1 : 0;
                if (aStar !== bStar) return bStar - aStar; // Starred comes first
                return a.port - b.port;
            });
            
            sortedPorts.forEach(p => {
                const tr = document.createElement('tr');
                tr.style.borderBottom = '1px solid var(--border-color)';
                tr.style.transition = 'background-color 0.15s';
                tr.onmouseenter = () => tr.style.backgroundColor = 'rgba(255,255,255,0.02)';
                tr.onmouseleave = () => tr.style.backgroundColor = 'transparent';
                
                // Highlight local developer/web ports (like 3000, 5000, 8000, etc.)
                const isDevPort = p.port >= 1024 && p.port <= 9999;
                const portStyle = isDevPort ? 'color: var(--accent-color); font-weight:600;' : 'color: var(--text-primary);';
                
                const isSystem = p.processName.toLowerCase() === 'system' || p.pid === '4';
                const rowClass = isSystem ? 'color:var(--text-muted);' : 'color:var(--text-primary);';

                const shareBtn = isSystem || p.protocol === 'UDP'
                    ? `` 
                    : `<button onclick="sharePort(${p.port})" style="padding:3px 8px; background:none; border:1px solid #3b82f6; border-radius:0; color:#3b82f6; font-size:0.7rem; cursor:pointer; font-weight:500; transition:all 0.2s;" onmouseenter="this.style.backgroundColor='rgba(59,130,246,0.15)'" onmouseleave="this.style.backgroundColor='transparent'">Funnel</button>`;

                const isOffline = p.state === 'OFFLINE';
                const killBtn = isSystem || isOffline
                    ? `<span style="color:var(--text-muted); font-size:0.75rem;">${isOffline ? 'Offline' : 'Protected'}</span>`
                    : `<button onclick="killPortProcess('${p.pid}', ${p.port})" style="padding:3px 8px; background:none; border:1px solid #ef4444; border-radius:0; color:#ef4444; font-size:0.7rem; cursor:pointer; font-weight:500; transition:all 0.2s;" onmouseenter="this.style.backgroundColor='rgba(239,68,68,0.15)'" onmouseleave="this.style.backgroundColor='transparent'">Kill</button>`;

                const isStarred = starred.includes(String(p.port));
                const starColor = isStarred ? '#fbbf24' : 'var(--text-muted)';
                const starSvg = isStarred
                    ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="#fbbf24" stroke="#fbbf24" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`
                    : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
                const starHtml = `<span onclick="toggleStarPort(${p.port})" style="cursor:pointer; color:${starColor}; margin-right:6px; display:inline-flex; align-items:center; flex-shrink:0;" title="Bookmark Port">${starSvg}</span>`;

                const notes = starredPorts[String(p.port)] || '';
                const noteHtml = isStarred 
                    ? `<div onclick="editPortNote(${p.port})" style="cursor:pointer; font-size:0.75rem; color:var(--text-secondary); word-break: break-word;" title="Click to edit notes">${notes || '<i style="opacity:0.5;">Add note...</i>'}</div>`
                    : `<div style="font-size:0.75rem; color:var(--text-muted); opacity: 0.3;">-</div>`;

                tr.innerHTML = `
                    <td style="padding:10px 12px; ${portStyle} display:flex; align-items:center;">${starHtml}${p.port}</td>
                    <td style="padding:10px 12px; color:var(--text-secondary); font-size:.72rem;">${p.protocol || '—'}</td>
                    <td style="padding:10px 12px; font-family:'Fira Code',monospace; font-size:0.76rem; ${rowClass}">${p.processName}</td>
                    <td style="padding:10px 12px; color:var(--text-secondary);">${p.pid}</td>
                    <td style="padding:10px 12px; text-align:right;">
                        <div style="display:flex; justify-content:flex-end; align-items:center; gap:6px;">
                            ${isOffline ? '' : shareBtn}${killBtn}
                        </div>
                    </td>
                    <td style="padding:10px 12px; text-align:right;">${noteHtml}</td>
                `;
                tbody.appendChild(tr);
            });
            
            document.getElementById('ports-count').innerText = `${ports.length} active endpoints`;
        }

        function filterPortsTable() {
            const query = document.getElementById('ports-search').value.toLowerCase().trim();
            if (!query) {
                renderPortsTable(portsList);
                return;
            }
            
            const filtered = portsList.filter(p => {
                return p.port.toString().includes(query) || 
                       p.processName.toLowerCase().includes(query) || 
                       p.pid.toString().includes(query);
            });
            renderPortsTable(filtered);
        }

        async function killPortProcess(pid, port) {
            if (!confirm(`Are you sure you want to terminate process PID ${pid} listening on port ${port}?`)) {
                return;
            }
            
            try {
                const res = await fetch('/api/system/ports/kill', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ pid: pid })
                });
                const data = await res.json();
                
                if (res.ok && data.ok) {
                    await refreshPortsList();
                } else {
                    alert(`Failed to kill process: ${data.error || 'Unknown error'}`);
                }
            } catch (err) {
                alert('Connection error.');
            }
        }
        function sharePort(port) {
            if (!activeProject) {
                alert("Please select a workspace project first to use the terminal.");
                return;
            }
            closePortsMonitorModal();
            splitTerminal('tabs', `tailscale funnel ${port}`);
        }


        const WORKSPACE_HEADER_ACTION_IDS = [
            'rclone-btn', 'workspace-delete-btn', 'workspace-quick-theme-btn',
            'workspace-duplicate-btn', 'workspace-add-btn', 'explorer-toggle-btn',
        ];
        const PROJECT_SPECIFIC_ACTION_SETTING_MAP = [
            {actionId: 'bookmark-dropdown-container', checkboxId: 'settings-show-project-action-bookmarks'},
            {actionId: 'project-action-framework-btn', checkboxId: 'settings-show-project-action-framework'},
            {actionId: 'project-action-export-log-btn', checkboxId: 'settings-show-project-action-log'},
            {actionId: 'project-action-split-btn', checkboxId: 'settings-show-project-action-split'},
            {actionId: 'scratchpad-toggle-btn', checkboxId: 'settings-show-project-action-scratchpad'},
            {actionId: 'project-action-ports-btn', checkboxId: 'settings-show-project-action-ports'}
        ];

        function applyProjectSpecificActionVisibility(hiddenIds) {
            const hidden = new Set(Array.isArray(hiddenIds) ? hiddenIds : []);
            PROJECT_SPECIFIC_ACTION_SETTING_MAP.forEach(({actionId}) => {
                const action = document.getElementById(actionId);
                if (action) action.dataset.userHidden = String(hidden.has(actionId));
            });
        }

        async function loadProjectSpecificActionVisibilitySettings() {
            const response = await fetch('/api/project-specific-action-visibility');
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not load project toolbar settings.');
            const hidden = Array.isArray(data.hidden) ? data.hidden : [];
            applyProjectSpecificActionVisibility(hidden);
            const hiddenSet = new Set(hidden);
            PROJECT_SPECIFIC_ACTION_SETTING_MAP.forEach(({actionId, checkboxId}) => {
                const checkbox = document.getElementById(checkboxId);
                if (checkbox) checkbox.checked = !hiddenSet.has(actionId);
            });
        }

        function getHiddenProjectSpecificActionIds() {
            return PROJECT_SPECIFIC_ACTION_SETTING_MAP
                .filter(({checkboxId}) => !document.getElementById(checkboxId)?.checked)
                .map(({actionId}) => actionId);
        }

        let workspaceHeaderOrderSaveQueue = Promise.resolve();
        function saveWorkspaceHeaderActionOrder() {
            const order = Array.from(document.querySelectorAll('#workspace-header-reorderable-actions > .workspace-header-reorderable-action'))
                .map(button => button.id);
            workspaceHeaderOrderSaveQueue = workspaceHeaderOrderSaveQueue.catch(() => {}).then(async () => {
                try {
                    const response = await fetch('/api/workspace-header-action-order', {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({order})
                    });
                    if (!response.ok) throw new Error('HTTP ' + response.status);
                } catch (error) {
                    console.error('Could not save workspace header button order:', error);
                }
            });
            return workspaceHeaderOrderSaveQueue;
        }

        async function loadWorkspaceHeaderActionOrder() {
            const container = document.getElementById('workspace-header-reorderable-actions');
            if (!container) return;
            let order = WORKSPACE_HEADER_ACTION_IDS;
            try {
                const response = await fetch('/api/workspace-header-action-order');
                const data = await response.json();
                if (response.ok && Array.isArray(data.order)
                    && data.order.length === WORKSPACE_HEADER_ACTION_IDS.length
                    && new Set(data.order).size === WORKSPACE_HEADER_ACTION_IDS.length
                    && data.order.every(id => WORKSPACE_HEADER_ACTION_IDS.includes(id))) {
                    order = data.order;
                }
            } catch (error) {
                console.warn('Could not load workspace header button order:', error);
            }
            order.forEach(id => {
                const button = document.getElementById(id);
                if (button) {
                    button.title = (button.title || button.getAttribute('aria-label') || id) + ' — drag to reposition';
                    container.appendChild(button);
                }
            });

            let draggedButton = null;
            let suppressClickUntil = 0;
            container.addEventListener('dragstart', event => {
                const button = event.target.closest('.workspace-header-reorderable-action');
                if (!button) return;
                draggedButton = button;
                button.classList.add('is-dragging');
                button.setAttribute('aria-grabbed', 'true');
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', button.id);
            });
            container.addEventListener('dragover', event => {
                if (!draggedButton) return;
                event.preventDefault();
                const target = event.target.closest('.workspace-header-reorderable-action');
                if (!target || target === draggedButton) return;
                const bounds = target.getBoundingClientRect();
                const insertAfter = event.clientX > bounds.left + bounds.width / 2;
                container.insertBefore(draggedButton, insertAfter ? target.nextSibling : target);
                container.querySelectorAll('.is-drop-target').forEach(item => item.classList.remove('is-drop-target'));
                target.classList.add('is-drop-target');
            });
            container.addEventListener('drop', event => {
                if (!draggedButton) return;
                event.preventDefault();
                suppressClickUntil = Date.now() + 800;
                saveWorkspaceHeaderActionOrder();
            });
            container.addEventListener('dragend', () => {
                if (draggedButton) {
                    draggedButton.classList.remove('is-dragging');
                    draggedButton.removeAttribute('aria-grabbed');
                }
                draggedButton = null;
                container.querySelectorAll('.is-drop-target').forEach(item => item.classList.remove('is-drop-target'));
            });
            document.addEventListener('click', event => {
                if (Date.now() < suppressClickUntil && event.target.closest('#workspace-header-reorderable-actions .workspace-header-reorderable-action')) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                }
            }, true);
        }

        window.onload = async () => {
            await loadWorkspaceHeaderActionOrder();
            await loadProjectSpecificActionVisibilitySettings().catch(error => {
                console.warn('Could not load project toolbar visibility settings:', error);
            });
            const savedFont = localStorage.getItem('terminal-font-family') || "'Fira Code', Consolas, monospace";
            document.body.style.fontFamily = savedFont;
            document.body.classList.toggle('hide-git-commit-hash', localStorage.getItem('show-git-commit-hash') === 'false');

            // Init tool config
            initAIToolsConfig();

            // Fetch system prompts config from server first
            await fetchSystemPromptsConfig();

            // Load git auto-exclude patterns
            gitExcludeLoadPatterns();

            // Init auto-scroll button state
            updateAutoScrollBtn();
            
            // Apply custom sidebar width on load
            const savedSidebarWidth = parseInt(localStorage.getItem('sidebar-width')) || 250;
            document.documentElement.style.setProperty('--sidebar-width', `${savedSidebarWidth}px`);

            const savedSidebarCollapsed = localStorage.getItem('sidebar-collapsed') === 'true';
            if (savedSidebarCollapsed) {
                const sidebar = document.querySelector('.sidebar');
                if (sidebar) sidebar.classList.add('collapsed');
                const btn = document.getElementById('sidebar-toggle-btn');
                if (btn) {
                    btn.innerHTML = `
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <polyline points="9 18 15 12 9 6"></polyline>
                        </svg>
                    `;
                    btn.title = "Show Sidebar";
                    btn.setAttribute('aria-label', btn.title);
                }
                const wsHeader = document.getElementById('workspace-header');
                if (wsHeader) {
                    wsHeader.style.paddingLeft = '';
                }
                const headerDropdown = document.getElementById('workspace-selector-dropdown-container');
                if (headerDropdown) {
                    headerDropdown.style.display = 'inline-block';
                }
            }

            const savedAiPopH = parseInt(localStorage.getItem('ai-popover-height')) || 600;
            document.documentElement.style.setProperty('--ai-popover-max-height', savedAiPopH + 'px');
            const savedAiPopW = parseInt(localStorage.getItem('ai-popover-width')) || 380;
            document.getElementById('ai-copilot-popover').style.width = savedAiPopW + 'px';
            const savedCmPopW = parseInt(localStorage.getItem('cm-popover-width')) || 480;
            document.getElementById('code-merger-popover').style.width = savedCmPopW + 'px';
            
            const isReversed = localStorage.getItem('ai-dropdown-reverse') === 'true';
            const popoverEl = document.getElementById('ai-copilot-popover');
            if (popoverEl) {
                if (isReversed) popoverEl.classList.add('ai-dropdown-reverse');
                else popoverEl.classList.remove('ai-dropdown-reverse');
            }
            
            const savedChatFontSize = localStorage.getItem('ai-chat-font-size') || '12';
            const chatHistoryEl = document.getElementById('ai-chat-history');
            if (chatHistoryEl) chatHistoryEl.style.fontSize = savedChatFontSize + 'px';
            
            const savedContextMenu = localStorage.getItem('use-context-menu-actions') === 'true';
            if (savedContextMenu) {
                document.body.classList.add('context-menu-actions');
            } else {
                document.body.classList.remove('context-menu-actions');
            }
            
            loadSystemFonts();



            await loadExtensionIconsMap();
            await loadSubcmdsMap();
            await fetchProjects();
            await loadOrphanedBookmarks();
            updateBookmarksDropdown();
            try {
                await loadProjectCheckSettings();
            } catch (error) {
                console.error('Could not load saved project check settings:', error);
            }
            applySidebarWorkspacesVisibility();
            updateProjectChangeBadges();
            configureProjectAutoChecks();

            // Tray notification launches include a manager deep link so the
            // standalone Chrome app opens the relevant project-check window.
            const openManager = new URLSearchParams(window.location.search).get('openManager');
            if (openManager === 'rclone' || openManager === 'github') {
                history.replaceState(null, '', window.location.pathname + window.location.hash);
                requestAnimationFrame(() => openProjectCheckManager(openManager));
            }
            
            const savedActiveProject = localStorage.getItem('active-project');
            if (savedActiveProject) {
                const projExists = projects.some(p => p.name === savedActiveProject);
                if (projExists) {
                    await restoreTerminalLayout(savedActiveProject).catch(err => {
                        console.error("Error restoring the active workspace:", err);
                    });
                }
            }

            completeRestartProgress();
        };
