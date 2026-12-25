/* Integrated Chat GUI for Terminal TUI.
 * - Gemini models -> Gemini_CLI failover proxy + shared tools
 * - Codex models  -> Direct `codex --no-daemon app-server` JSON-RPC harness
 */
(function () {
    'use strict';

    const state = {
        open: false,
        threadsVisible: true,
        project: null,
        chats: [],
        activeChat: null,
        models: [],
        geminiModels: [],
        codexModels: [],
        toolsCatalog: [],
        skills: [],
        usage: null,
        contextBudget: 128000,
        streaming: false,
        runId: null,
        abortController: null,
        attachments: [],        // uploaded {type,name,url,path,mime,size,data/content}
        referencedFiles: [],    // @relative/path
        referencedSkills: [],   // $SkillName
        acItems: [],
        acIndex: 0,
        acMode: null,           // '@' | '$' | '/'
        acRange: null,          // {start, end}
    };

    const SLASH_COMMANDS = [
        { cmd: '/new', desc: 'Start a new chat in this project' },
        { cmd: '/reset', desc: 'Clear messages in the current chat' },
        { cmd: '/summ', desc: 'Summarize older messages to save context' },
        { cmd: '/tool', desc: 'Open the Tools Manager modal' },
        { cmd: '/usage', desc: 'Open Gemini CLI usage summary' },
        { cmd: '/effort', desc: 'Set effort (/effort low|medium|high|xhigh)' },
        { cmd: '/folder', desc: 'Open active project folder in Explorer' },
    ];

    const $ = (id) => document.getElementById(id);

    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function renderMarkdown(text) {
        const raw = String(text || '');
        if (!raw) return '';
        try {
            if (window.marked && typeof window.marked.parse === 'function') {
                return window.marked.parse(raw, { breaks: true, gfm: true });
            }
        } catch (_) {}
        return escHtml(raw).replace(/\n/g, '<br>');
    }

    function getSelectedCodexAccount() {
        try {
            if (typeof getSelectedCodexUsageAccount === 'function') {
                return getSelectedCodexUsageAccount() || '';
            }
        } catch (_) {}
        return '';
    }

    function formatTime(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '';
        const now = new Date();
        if (d.toDateString() === now.toDateString()) {
            return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        }
        return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    }

    function activeProjectName() {
        return typeof activeProject === 'string' && activeProject ? activeProject : null;
    }

    // ------------------------------------------------------------------
    // Toggle Chat <-> Terminal view
    // ------------------------------------------------------------------

    window.toggleTUIChatView = async function (forceState) {
        const next = typeof forceState === 'boolean' ? forceState : !state.open;
        const proj = activeProjectName();
        if (next && !proj) {
            alert('Select a workspace first to open Chat.');
            return;
        }
        state.open = next;
        try { localStorage.setItem('tui-chat-open', next ? '1' : '0'); } catch (_) {}
        applyViewVisibility();
        if (next) {
            await ensureBootstrapLoaded();
            await syncChatProject(proj);
            setTimeout(() => $('tchat-input')?.focus(), 60);
        }
    };

    window.onTUIChatProjectChanged = async function (projName) {
        if (!projName) {
            state.project = null;
            state.chats = [];
            state.activeChat = null;
            if (state.open) {
                state.open = false;
                applyViewVisibility();
            }
            return;
        }
        if (state.open) {
            applyViewVisibility();
            await ensureBootstrapLoaded();
            await syncChatProject(projName);
        } else {
            state.project = projName;
        }
    };

    function applyViewVisibility() {
        const panel = $('tui-chat-panel');
        const termWrap = $('terminal-wrapper');
        const btn = $('tui-chat-toggle-btn');
        if (!panel) return;
        panel.classList.toggle('open', state.open);
        if (btn) btn.classList.toggle('active', state.open);
        if (termWrap) {
            if (state.open) {
                termWrap.style.display = 'none';
            } else if (activeProjectName()) {
                termWrap.style.display = 'flex';
                setTimeout(() => {
                    try {
                        if (typeof terminalPanes !== 'undefined') {
                            terminalPanes.forEach(p => { try { p.fitAddon?.fit(); } catch (_) {} });
                        }
                    } catch (_) {}
                }, 40);
            }
        }
    }

    // ------------------------------------------------------------------
    // Data loading
    // ------------------------------------------------------------------

    let bootstrapPromise = null;
    async function ensureBootstrapLoaded() {
        if (bootstrapPromise) return bootstrapPromise;
        bootstrapPromise = Promise.all([
            loadModels(false),
            loadToolsCatalog(),
            loadSkills(),
            loadUsage(),
        ]).catch(() => {});
        return bootstrapPromise;
    }

    async function loadModels(forceRefresh) {
        try {
            const acc = getSelectedCodexAccount();
            const qs = new URLSearchParams();
            if (forceRefresh) qs.set('refresh', '1');
            if (acc) qs.set('codexAccountId', acc);
            const res = await fetch('/api/chat/models?' + qs.toString(), { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            state.geminiModels = data.gemini || [];
            state.codexModels = data.codex || [];
            state.models = data.models || [];
            renderModelSelect();
        } catch (_) {}
    }

    async function loadToolsCatalog() {
        try {
            const res = await fetch('/api/chat/tools', { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            state.toolsCatalog = data.tools || [];
            updateComposerMeta();
        } catch (_) {}
    }

    async function loadSkills() {
        try {
            const res = await fetch('/api/chat/skills', { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            state.skills = data.skills || [];
        } catch (_) {}
    }

    async function loadUsage() {
        try {
            const res = await fetch('/api/chat/usage', { cache: 'no-store' });
            if (!res.ok) return;
            state.usage = await res.json();
            updateComposerMeta();
        } catch (_) {}
    }

    async function syncChatProject(projName) {
        state.project = projName;
        const label = $('tchat-project-label');
        if (label) label.textContent = projName;
        await loadProjectThreads(projName);
    }

    async function loadProjectThreads(projName) {
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(projName)}/threads`, { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            state.chats = data.chats || [];
            renderThreadList();

            const savedId = localStorage.getItem('tui-chat-last-' + projName);
            const pick = state.chats.find(c => c.id === savedId) || state.chats[0];
            if (pick) {
                await openChatThread(pick.id);
            } else {
                state.activeChat = null;
                renderActiveChat();
            }
        } catch (_) {}
    }

    async function createNewChat() {
        if (!state.project) return;
        const modelSel = $('tchat-model-select');
        const model = modelSel?.value || undefined;
        const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model, title: 'New chat' }),
        });
        if (!res.ok) return;
        const data = await res.json();
        state.activeChat = data.chat;
        state.attachments = [];
        state.referencedFiles = [];
        state.referencedSkills = [];
        try { localStorage.setItem('tui-chat-last-' + state.project, data.chat.id); } catch (_) {}
        await refreshThreadListOnly();
        renderActiveChat();
        renderAttachmentChips();
        $('tchat-input')?.focus();
    }

    async function refreshThreadListOnly() {
        if (!state.project) return;
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads`, { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            state.chats = data.chats || [];
            renderThreadList();
        } catch (_) {}
    }

    async function openChatThread(chatId) {
        if (!state.project || !chatId) return;
        const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(chatId)}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        state.activeChat = data.chat;
        state.contextBudget = data.context_budget || state.contextBudget;
        try { localStorage.setItem('tui-chat-last-' + state.project, chatId); } catch (_) {}
        renderThreadList();
        renderActiveChat();
    }

    async function deleteChatThread(chatId, ev) {
        if (ev) ev.stopPropagation();
        if (!state.project || !chatId) return;
        if (!confirm('Delete this conversation?')) return;
        const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(chatId)}`, { method: 'DELETE' });
        if (!res.ok) return;
        if (state.activeChat && state.activeChat.id === chatId) {
            state.activeChat = null;
        }
        await loadProjectThreads(state.project);
    }

    async function patchActiveChat(updates) {
        if (!state.project || !state.activeChat) return;
        Object.assign(state.activeChat, updates);
        updateComposerMeta();
        try {
            await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(state.activeChat.id)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(updates),
            });
        } catch (_) {}
    }

    // ------------------------------------------------------------------
    // Rendering
    // ------------------------------------------------------------------

    function renderThreadList() {
        const el = $('tchat-thread-list');
        if (!el) return;
        if (!state.chats.length) {
            el.innerHTML = '';
            return;
        }
        el.innerHTML = state.chats.map(c => {
            const active = state.activeChat && state.activeChat.id === c.id ? 'active' : '';
            const badgeCls = c.provider === 'codex' ? 'codex' : 'gemini';
            const badgeTxt = c.provider === 'codex' ? 'Codex' : 'Gemini';
            return `
                <div class="tchat-thread-item ${active}" data-chat-id="${escHtml(c.id)}">
                    <div class="tchat-thread-name" title="${escHtml(c.title)}">${escHtml(c.title)}</div>
                    <div class="tchat-thread-meta">
                        <span class="tchat-badge ${badgeCls}">${badgeTxt}</span>
                        <span>${c.message_count || 0} msgs</span>
                        <span>${escHtml(formatTime(c.updated_at))}</span>
                    </div>
                    <button class="tchat-thread-del" type="button" title="Delete chat" data-del-id="${escHtml(c.id)}">×</button>
                </div>`;
        }).join('');

        el.querySelectorAll('.tchat-thread-item').forEach(node => {
            node.onclick = () => openChatThread(node.dataset.chatId);
        });
        el.querySelectorAll('.tchat-thread-del').forEach(btn => {
            btn.onclick = (e) => deleteChatThread(btn.dataset.delId, e);
        });
    }

    function renderModelSelect() {
        const sel = $('tchat-model-select');
        if (!sel) return;
        const currentVal = state.activeChat?.model || sel.value;
        let html = '';
        if (state.geminiModels.length) {
            html += '<optgroup label="Gemini (Gemini CLI Proxy)">';
            for (const m of state.geminiModels) {
                html += `<option value="${escHtml(m.val)}">${escHtml(m.label || m.val)}</option>`;
            }
            html += '</optgroup>';
        }
        if (state.codexModels.length) {
            html += '<optgroup label="Codex (App-Server Harness)">';
            for (const m of state.codexModels) {
                html += `<option value="${escHtml(m.val)}">${escHtml(m.label || m.raw_id || m.val)}</option>`;
            }
            html += '</optgroup>';
        }
        if (!html) {
            html = '<option value="gemini-4-hydrogen">gemini-4-hydrogen</option>';
        }
        sel.innerHTML = html;
        if (currentVal && [...sel.options].some(o => o.value === currentVal)) {
            sel.value = currentVal;
        }
    }

    function updateComposerMeta() {
        const chat = state.activeChat;
        const modelSel = $('tchat-model-select');
        const effortSel = $('tchat-effort-select');
        const modeSel = $('tchat-mode-select');
        const toolsCount = $('tchat-tools-count');
        const ctxPill = $('tchat-ctx-pill');
        const usagePill = $('tchat-usage-pill');
        const toolsBtn = $('tchat-tools-btn');

        const selectedModel = chat?.model || modelSel?.value || '';
        const isCodex = selectedModel.toLowerCase().startsWith('codex:');
        if (modelSel && chat?.model && [...modelSel.options].some(o => o.value === chat.model)) {
            modelSel.value = chat.model;
        }
        if (effortSel && chat?.effort) effortSel.value = chat.effort;
        if (modeSel && chat?.access_mode) {
            modeSel.value = chat.access_mode;
            modeSel.classList.remove('mode-full', 'mode-ask', 'mode-read');
            modeSel.classList.add('mode-' + chat.access_mode);
        }
        if (toolsCount) {
            toolsCount.textContent = isCodex ? 'Codex' : String((chat?.enabled_tools || []).length);
        }
        if (toolsBtn) {
            toolsBtn.title = isCodex
                ? 'Codex uses its native app-server tools (shell, patch, MCP)'
                : 'Configure Gemini CLI tools for this chat';
            toolsBtn.style.opacity = isCodex ? '0.65' : '1';
        }
        if (ctxPill) {
            const tokens = Number(chat?.context_tokens || 0);
            const pct = Math.min(100, Math.round((tokens / Math.max(1, state.contextBudget)) * 100));
            ctxPill.textContent = `${pct}% ctx`;
            ctxPill.title = `~${tokens.toLocaleString()} / ${state.contextBudget.toLocaleString()} tokens`;
        }
        if (usagePill && state.usage) {
            usagePill.textContent = `${state.usage.today_total || 0}/${state.usage.daily_soft_cap || 200}`;
            usagePill.title = `Today's Gemini CLI requests (${state.usage.date})`;
        }
        const sendBtn = $('tchat-send-btn');
        if (sendBtn) {
            sendBtn.classList.toggle('stop', state.streaming);
            sendBtn.title = state.streaming ? 'Stop generation' : 'Send (Enter)';
            sendBtn.innerHTML = state.streaming
                ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>'
                : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
        }
    }

    function renderToolCard(tc) {
        const status = tc.status || 'running';
        const argsPreview = tc.args ? JSON.stringify(tc.args) : '';
        const shortPreview = argsPreview.length > 90 ? argsPreview.slice(0, 87) + '...' : argsPreview;
        const bodyParts = [];
        if (argsPreview && argsPreview !== '{}') {
            bodyParts.push('ARGS:\n' + argsPreview);
        }
        if (tc.result) {
            bodyParts.push('RESULT:\n' + tc.result);
        }
        let approvalHtml = '';
        if (status === 'waiting_approval' && tc.approval_id) {
            approvalHtml = `
                <div class="tchat-approval-bar" data-approval-id="${escHtml(tc.approval_id)}">
                    <span style="color:#fcd34d;font-weight:600;margin-right:auto;">Approval required</span>
                    <button type="button" class="tchat-approve-allow" onclick="window._tuiChatDecide('${escHtml(tc.approval_id)}','allow')">Allow</button>
                    <button type="button" class="tchat-approve-all" onclick="window._tuiChatDecide('${escHtml(tc.approval_id)}','allow_all')">Allow all</button>
                    <button type="button" class="tchat-approve-deny" onclick="window._tuiChatDecide('${escHtml(tc.approval_id)}','deny')">Deny</button>
                </div>`;
        }
        return `
            <details class="tchat-tool-card" data-tc-id="${escHtml(tc.id)}" ${status === 'waiting_approval' ? 'open' : ''}>
                <summary>
                    <span class="tchat-tool-dot ${escHtml(status)}"></span>
                    <span class="tchat-tool-name">${escHtml(tc.name || 'tool')}</span>
                    <span class="tchat-tool-preview">${escHtml(shortPreview)}</span>
                    <span style="color:var(--text-muted);font-size:0.65rem;">${escHtml(status)}</span>
                </summary>
                ${approvalHtml}
                ${bodyParts.length ? `<div class="tchat-tool-body">${escHtml(bodyParts.join('\n\n'))}</div>` : ''}
            </details>`;
    }

    function renderMessageHtml(m) {
        if (m.role === 'user') {
            const chipParts = [];
            (m.attachments || []).forEach(a => chipParts.push(`<span class="tchat-chip file">${escHtml(a.name || 'file')}</span>`));
            (m.skills || []).forEach(s => chipParts.push(`<span class="tchat-chip skill">$${escHtml(s)}</span>`));
            return `
                <div class="tchat-msg user" data-msg-id="${escHtml(m.id || '')}">
                    ${chipParts.length ? `<div class="tchat-chips">${chipParts.join('')}</div>` : ''}
                    <div class="tchat-msg-bubble">${escHtml(m.content || '')}</div>
                </div>`;
        }
        const toolsHtml = (m.tool_calls || []).length
            ? `<div class="tchat-tools-list">${m.tool_calls.map(renderToolCard).join('')}</div>`
            : '';
        const statusHtml = m.in_progress && m.status_text
            ? `<div class="tchat-status-line">${escHtml(m.status_text)}</div>`
            : '';
        const errHtml = m.error ? `<div class="tchat-error-box">${escHtml(m.error)}</div>` : '';
        const bodyHtml = m.content ? `<div class="tchat-md">${renderMarkdown(m.content)}</div>` : '';
        const isCodex = String(m.model || '').toLowerCase().startsWith('codex:') || m.provider === 'codex';
        const sec = m.elapsed_ms ? ` · ${(m.elapsed_ms / 1000).toFixed(1)}s` : '';
        return `
            <div class="tchat-msg assistant" data-msg-id="${escHtml(m.id || '')}">
                <div class="tchat-msg-bubble">
                    ${toolsHtml}
                    ${statusHtml}
                    ${bodyHtml}
                    ${errHtml}
                </div>
                <div class="tchat-msg-meta">
                    <span class="tchat-badge ${isCodex ? 'codex' : 'gemini'}">${isCodex ? 'Codex' : 'Gemini'}</span>
                    <span>${escHtml(m.model || '')}${sec}</span>
                </div>
            </div>`;
    }

    function renderActiveChat(scrollBottom = true) {
        const titleEl = $('tchat-active-title');
        const msgEl = $('tchat-messages');
        if (!msgEl) return;

        if (!state.activeChat) {
            if (titleEl) titleEl.textContent = state.project ? `${state.project} — Chat` : 'Chat';
            msgEl.innerHTML = `
                <div class="tchat-empty">
                    <h3>${escHtml(state.project || 'Terminal TUI Chat')}</h3>
                    <p>Start a conversation scoped to this project. Use <b>Gemini</b> models via Gemini CLI proxy or <b>Codex</b> models directly via the local <code>codex app-server</code> harness.</p>
                </div>`;
            updateComposerMeta();
            return;
        }

        if (titleEl) titleEl.textContent = state.activeChat.title || 'New chat';
        const msgs = state.activeChat.messages || [];
        if (!msgs.length) {
            msgEl.innerHTML = `
                <div class="tchat-empty">
                    <h3>Ready in ${escHtml(state.project)}</h3>
                    <p>Type <b>@</b> to attach project files, <b>$</b> for Gemini CLI skills, or <b>/</b> for quick commands.</p>
                </div>`;
        } else {
            msgEl.innerHTML = msgs.map(renderMessageHtml).join('');
        }
        if (scrollBottom) {
            msgEl.scrollTop = msgEl.scrollHeight;
        }
        updateComposerMeta();
    }

    function renderAttachmentChips() {
        const el = $('tchat-composer-chips');
        if (!el) return;
        const parts = [];
        state.referencedFiles.forEach((f, i) => {
            parts.push(`<span class="tchat-chip file">@${escHtml(f)} <button type="button" data-rm-file="${i}">×</button></span>`);
        });
        state.referencedSkills.forEach((s, i) => {
            parts.push(`<span class="tchat-chip skill">$${escHtml(s)} <button type="button" data-rm-skill="${i}">×</button></span>`);
        });
        state.attachments.forEach((a, i) => {
            parts.push(`<span class="tchat-chip">${escHtml(a.name)} <button type="button" data-rm-att="${i}">×</button></span>`);
        });
        el.innerHTML = parts.join('');
        el.querySelectorAll('[data-rm-file]').forEach(b => b.onclick = () => { state.referencedFiles.splice(Number(b.dataset.rmFile), 1); renderAttachmentChips(); });
        el.querySelectorAll('[data-rm-skill]').forEach(b => b.onclick = () => { state.referencedSkills.splice(Number(b.dataset.rmSkill), 1); renderAttachmentChips(); });
        el.querySelectorAll('[data-rm-att]').forEach(b => b.onclick = () => { state.attachments.splice(Number(b.dataset.rmAtt), 1); renderAttachmentChips(); });
    }

    // ------------------------------------------------------------------
    // Streaming Send / Stop / Approval
    // ------------------------------------------------------------------

    window._tuiChatDecide = async function (approvalId, decision) {
        if (!state.runId) return;
        try {
            await fetch('/api/chat/approve', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ run_id: state.runId, approval_id: approvalId, decision }),
            });
        } catch (_) {}
    };

    async function stopActiveRun() {
        if (!state.streaming) return;
        if (state.runId) {
            fetch('/api/chat/stop', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ run_id: state.runId }),
            }).catch(() => {});
        }
        try { state.abortController?.abort(); } catch (_) {}
    }

    async function sendMessage() {
        if (state.streaming) {
            await stopActiveRun();
            return;
        }
        const input = $('tchat-input');
        const text = (input?.value || '').trim();
        if (!text && !state.attachments.length && !state.referencedFiles.length) return;

        // Slash commands
        if (text.startsWith('/') && !state.attachments.length) {
            const [cmd, ...rest] = text.split(/\s+/);
            const arg = rest.join(' ').trim().toLowerCase();
            if (cmd === '/new') { input.value = ''; await createNewChat(); return; }
            if (cmd === '/reset') { input.value = ''; if (state.activeChat) { await patchActiveChat({ reset_messages: true, messages: [], summary: '', codex_thread_id: '' }); renderActiveChat(); } return; }
            if (cmd === '/tool') { input.value = ''; openToolsModal(); return; }
            if (cmd === '/usage') { input.value = ''; openUsageModal(); return; }
            if (cmd === '/folder') { input.value = ''; if (typeof openProjectInExplorer === 'function') openProjectInExplorer(); return; }
            if (cmd === '/effort' && ['low', 'medium', 'high', 'xhigh', 'max'].includes(arg)) {
                input.value = '';
                await patchActiveChat({ effort: arg });
                return;
            }
            if (cmd === '/summ') {
                input.value = '';
                await summarizeActiveChat();
                return;
            }
        }

        if (!state.activeChat) {
            await createNewChat();
            if (!state.activeChat) return;
        }

        const model = $('tchat-model-select')?.value || state.activeChat.model;
        const effort = $('tchat-effort-select')?.value || state.activeChat.effort;
        const access_mode = $('tchat-mode-select')?.value || state.activeChat.access_mode;

        const payload = {
            project: state.project,
            chat_id: state.activeChat.id,
            message: text,
            model,
            effort,
            access_mode,
            enabled_tools: state.activeChat.enabled_tools || [],
            attachments: state.attachments,
            referenced_files: state.referencedFiles,
            referenced_skills: state.referencedSkills,
            codexAccountId: getSelectedCodexAccount(),
        };

        // Optimistically show user message
        state.activeChat.messages = state.activeChat.messages || [];
        state.activeChat.messages.push({
            id: 'tmp_u_' + Date.now(),
            role: 'user',
            content: text,
            attachments: payload.attachments.map(a => ({ name: a.name, type: a.type })),
            skills: payload.referenced_skills,
        });
        const liveAssistant = {
            id: 'tmp_a_' + Date.now(),
            role: 'assistant',
            content: '',
            tool_calls: [],
            model,
            provider: model.toLowerCase().startsWith('codex:') ? 'codex' : 'gemini',
            in_progress: true,
            status_text: 'Starting…',
        };
        state.activeChat.messages.push(liveAssistant);

        input.value = '';
        autoResizeInput();
        state.attachments = [];
        state.referencedFiles = [];
        state.referencedSkills = [];
        renderAttachmentChips();

        state.streaming = true;
        state.abortController = new AbortController();
        renderActiveChat(true);

        const msgContainer = $('tchat-messages');
        const stickBottom = () => {
            if (!msgContainer) return;
            msgContainer.scrollTop = msgContainer.scrollHeight;
        };

        let rafScheduled = false;
        const scheduleRender = () => {
            if (rafScheduled) return;
            rafScheduled = true;
            requestAnimationFrame(() => {
                rafScheduled = false;
                renderActiveChat(true);
                stickBottom();
            });
        };

        try {
            const resp = await fetch('/api/chat/stream', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: state.abortController.signal,
            });
            if (!resp.ok || !resp.body) {
                const errData = await resp.json().catch(() => ({}));
                throw new Error(errData.error || `HTTP ${resp.status}`);
            }

            const reader = resp.body.getReader();
            const decoder = new TextDecoder();
            let buf = '';
            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                buf += decoder.decode(value, { stream: true });
                const parts = buf.split('\n\n');
                buf = parts.pop() || '';
                for (const block of parts) {
                    const lines = block.split('\n');
                    let evt = 'message';
                    let dataStr = '';
                    for (const ln of lines) {
                        if (ln.startsWith('event:')) evt = ln.slice(6).trim();
                        else if (ln.startsWith('data:')) dataStr += ln.slice(5).trim();
                    }
                    if (!dataStr) continue;
                    let data;
                    try { data = JSON.parse(dataStr); } catch (_) { continue; }
                    handleStreamEvent(evt, data, liveAssistant, scheduleRender);
                }
            }
        } catch (err) {
            if (err.name !== 'AbortError') {
                liveAssistant.error = err.message || String(err);
            }
            liveAssistant.in_progress = false;
            renderActiveChat(true);
        } finally {
            state.streaming = false;
            state.runId = null;
            state.abortController = null;
            liveAssistant.in_progress = false;
            renderActiveChat(true);
            refreshThreadListOnly();
            loadUsage();
        }
    }

    function handleStreamEvent(evt, data, liveAssistant, scheduleRender) {
        if (evt === 'meta') {
            state.runId = data.run_id || null;
            liveAssistant.id = data.assistant_id || liveAssistant.id;
            if (data.title && state.activeChat) state.activeChat.title = data.title;
        } else if (evt === 'status') {
            liveAssistant.status_text = data.text || '';
            scheduleRender();
        } else if (evt === 'token') {
            liveAssistant.status_text = '';
            liveAssistant.content += data.text || '';
            scheduleRender();
        } else if (evt === 'tool_start') {
            const idx = liveAssistant.tool_calls.findIndex(t => t.id === data.id);
            if (idx >= 0) liveAssistant.tool_calls[idx] = data;
            else liveAssistant.tool_calls.push(data);
            scheduleRender();
        } else if (evt === 'tool_result') {
            const idx = liveAssistant.tool_calls.findIndex(t => t.id === data.id);
            if (idx >= 0) liveAssistant.tool_calls[idx] = data;
            else liveAssistant.tool_calls.push(data);
            scheduleRender();
        } else if (evt === 'approval_required') {
            const tc = data.tool_call;
            if (tc) {
                const idx = liveAssistant.tool_calls.findIndex(t => t.id === tc.id);
                if (idx >= 0) liveAssistant.tool_calls[idx] = tc;
                else liveAssistant.tool_calls.push(tc);
            }
            scheduleRender();
        } else if (evt === 'error') {
            liveAssistant.error = data.message || 'Unknown error';
            liveAssistant.in_progress = false;
            scheduleRender();
        } else if (evt === 'done') {
            liveAssistant.in_progress = false;
            if (data.assistant) Object.assign(liveAssistant, data.assistant);
            if (state.activeChat) {
                state.activeChat.context_tokens = data.context_tokens || 0;
                if (data.codex_thread_id) state.activeChat.codex_thread_id = data.codex_thread_id;
                if (data.title) state.activeChat.title = data.title;
            }
            if (data.usage) state.usage = data.usage;
        }
    }

    async function summarizeActiveChat() {
        if (!state.project || !state.activeChat) return;
        const btn = $('tchat-summ-btn');
        if (btn) btn.textContent = 'Summarizing…';
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(state.activeChat.id)}/summarize`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model: $('tchat-model-select')?.value }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Summarize failed');
            state.activeChat = data.chat;
            renderActiveChat();
        } catch (err) {
            alert(err.message || 'Could not summarize chat');
        } finally {
            if (btn) btn.textContent = 'Summarize';
        }
    }

    // ------------------------------------------------------------------
    // File upload & image paste
    // ------------------------------------------------------------------

    async function uploadFileObj(file) {
        const fd = new FormData();
        fd.append('file', file);
        const res = await fetch('/api/chat/uploads', { method: 'POST', body: fd });
        const data = await res.json();
        if (!res.ok || !data.attachment) {
            alert(data.error || 'Upload failed');
            return;
        }
        state.attachments.push(data.attachment);
        renderAttachmentChips();
    }

    // ------------------------------------------------------------------
    // Autocomplete (@files, $skills, /commands)
    // ------------------------------------------------------------------

    function hideAC() {
        state.acMode = null;
        state.acItems = [];
        $('tchat-ac')?.classList.remove('show');
    }

    function renderAC() {
        const ac = $('tchat-ac');
        if (!ac) return;
        if (!state.acItems.length) {
            ac.classList.remove('show');
            return;
        }
        ac.innerHTML = state.acItems.map((it, i) => `
            <div class="tchat-ac-item ${i === state.acIndex ? 'active' : ''}" data-idx="${i}">
                <span>${escHtml(it.label)}</span>
                <span class="tchat-ac-sub">${escHtml(it.sub || '')}</span>
            </div>`).join('');
        ac.classList.add('show');
        ac.querySelectorAll('.tchat-ac-item').forEach(el => {
            el.onmousedown = (e) => {
                e.preventDefault();
                applyAC(Number(el.dataset.idx));
            };
        });
    }

    function applyAC(idx) {
        const item = state.acItems[idx];
        const input = $('tchat-input');
        if (!item || !input || !state.acRange) { hideAC(); return; }
        const before = input.value.slice(0, state.acRange.start);
        const after = input.value.slice(state.acRange.end);
        if (state.acMode === '@') {
            if (!state.referencedFiles.includes(item.value)) state.referencedFiles.push(item.value);
            input.value = before + after;
            renderAttachmentChips();
        } else if (state.acMode === '$') {
            if (!state.referencedSkills.includes(item.value)) state.referencedSkills.push(item.value);
            input.value = before + after;
            renderAttachmentChips();
        } else if (state.acMode === '/') {
            input.value = item.value + ' ';
        }
        hideAC();
        input.focus();
        autoResizeInput();
    }

    let fileSearchTimer = null;
    function updateAC() {
        const input = $('tchat-input');
        if (!input) return;
        const pos = input.selectionStart || 0;
        const before = input.value.slice(0, pos);
        const match = before.match(/(?:^|\s)([@$/])([^\s]*)$/);
        if (!match) { hideAC(); return; }
        const trigger = match[1];
        const query = match[2] || '';
        const start = pos - trigger.length - query.length;
        state.acMode = trigger;
        state.acRange = { start, end: pos };
        state.acIndex = 0;

        if (trigger === '/') {
            if (start !== 0) { hideAC(); return; }
            const q = ('/' + query).toLowerCase();
            state.acItems = SLASH_COMMANDS
                .filter(c => c.cmd.startsWith(q))
                .map(c => ({ label: c.cmd, sub: c.desc, value: c.cmd }));
            renderAC();
        } else if (trigger === '$') {
            const q = query.toLowerCase();
            state.acItems = state.skills
                .filter(s => s.name.toLowerCase().includes(q))
                .slice(0, 12)
                .map(s => ({ label: '$' + s.name, sub: s.description, value: s.name }));
            renderAC();
        } else if (trigger === '@' && state.project) {
            clearTimeout(fileSearchTimer);
            fileSearchTimer = setTimeout(async () => {
                try {
                    const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/files?q=${encodeURIComponent(query)}`);
                    if (!res.ok) return;
                    const data = await res.json();
                    state.acItems = (data.files || []).slice(0, 16).map(f => ({
                        label: f.path,
                        sub: f.size ? `${Math.max(1, Math.round(f.size / 1024))} KB` : '',
                        value: f.path,
                    }));
                    renderAC();
                } catch (_) {}
            }, 90);
        }
    }

    function autoResizeInput() {
        const input = $('tchat-input');
        if (!input) return;
        input.style.height = 'auto';
        input.style.height = Math.min(200, Math.max(44, input.scrollHeight)) + 'px';
    }

    // ------------------------------------------------------------------
    // Tools Manager & Usage Modals
    // ------------------------------------------------------------------

    function openToolsModal() {
        const modal = $('tchat-tools-modal');
        if (!modal) return;
        renderToolsModal('');
        modal.classList.add('show');
        setTimeout(() => $('tchat-tools-search')?.focus(), 50);
    }

    function renderToolsModal(filter) {
        const list = $('tchat-tools-grid');
        if (!list) return;
        const q = (filter || '').trim().toLowerCase();
        const enabled = new Set(state.activeChat?.enabled_tools || []);
        const groups = {};
        for (const t of state.toolsCatalog) {
            if (q && !t.name.toLowerCase().includes(q) && !(t.description || '').toLowerCase().includes(q) && !(t.category || '').toLowerCase().includes(q)) {
                continue;
            }
            const cat = t.category || 'Other';
            (groups[cat] = groups[cat] || []).push(t);
        }
        list.innerHTML = Object.entries(groups).map(([cat, tools]) => `
            <div>
                <div class="tchat-tool-cat-title">${escHtml(cat)}</div>
                ${tools.map(t => `
                    <label class="tchat-tool-row">
                        <input type="checkbox" value="${escHtml(t.name)}" ${enabled.has(t.name) ? 'checked' : ''} />
                        <div>
                            <div class="tchat-tool-row-name">${escHtml(t.name)}</div>
                            <div class="tchat-tool-row-desc">${escHtml((t.description || '').slice(0, 180))}</div>
                        </div>
                    </label>`).join('')}
            </div>`).join('') || '<div style="color:var(--text-secondary);padding:12px;">No matching tools.</div>';

        list.querySelectorAll('input[type=checkbox]').forEach(cb => {
            cb.onchange = () => {
                if (!state.activeChat) return;
                const set = new Set(state.activeChat.enabled_tools || []);
                if (cb.checked) set.add(cb.value);
                else set.delete(cb.value);
                patchActiveChat({ enabled_tools: [...set] });
            };
        });
    }

    async function openUsageModal() {
        await loadUsage();
        const modal = $('tchat-usage-modal');
        const body = $('tchat-usage-body');
        if (!modal || !body) return;
        const u = state.usage;
        if (!u) {
            body.innerHTML = '<div style="color:var(--text-secondary);">No usage data available.</div>';
        } else {
            const rows = (u.accounts || []).map(a => `
                <tr>
                    <td style="padding:6px 8px;border-bottom:1px solid var(--border-color);">${escHtml(a.name)}</td>
                    <td style="padding:6px 8px;border-bottom:1px solid var(--border-color);text-align:right;">${a.today}</td>
                    <td style="padding:6px 8px;border-bottom:1px solid var(--border-color);text-align:right;">${a.total}</td>
                </tr>`).join('');
            body.innerHTML = `
                <div style="display:flex;gap:12px;margin-bottom:12px;">
                    <div class="tchat-pill ctx">Today: ${u.today_total} / ${u.daily_soft_cap}</div>
                    <div class="tchat-pill">All time: ${u.all_total}</div>
                </div>
                <table style="width:100%;border-collapse:collapse;font-size:0.8rem;">
                    <thead><tr style="color:var(--text-secondary);text-align:left;">
                        <th style="padding:6px 8px;border-bottom:1px solid var(--border-color);">Account</th>
                        <th style="padding:6px 8px;border-bottom:1px solid var(--border-color);text-align:right;">Today</th>
                        <th style="padding:6px 8px;border-bottom:1px solid var(--border-color);text-align:right;">Total</th>
                    </tr></thead>
                    <tbody>${rows || '<tr><td colspan="3" style="padding:10px;color:var(--text-secondary);">No account usage logged yet.</td></tr>'}</tbody>
                </table>`;
        }
        modal.classList.add('show');
    }

    // ------------------------------------------------------------------
    // Wire DOM events on load
    // ------------------------------------------------------------------

    function bindEvents() {
        $('tchat-new-btn')?.addEventListener('click', createNewChat);
        $('tchat-toggle-threads-btn')?.addEventListener('click', () => {
            state.threadsVisible = !state.threadsVisible;
            $('tchat-threads')?.classList.toggle('collapsed', !state.threadsVisible);
        });
        $('tchat-back-terminal-btn')?.addEventListener('click', () => window.toggleTUIChatView(false));
        $('tchat-summ-btn')?.addEventListener('click', summarizeActiveChat);
        $('tchat-refresh-models-btn')?.addEventListener('click', () => loadModels(true));
        $('tchat-tools-btn')?.addEventListener('click', openToolsModal);
        $('tchat-usage-pill')?.addEventListener('click', openUsageModal);
        $('tchat-send-btn')?.addEventListener('click', sendMessage);
        $('tchat-attach-btn')?.addEventListener('click', () => $('tchat-file-input')?.click());
        $('tchat-file-input')?.addEventListener('change', (e) => {
            for (const f of e.target.files || []) uploadFileObj(f);
            e.target.value = '';
        });

        $('tchat-model-select')?.addEventListener('change', (e) => {
            patchActiveChat({ model: e.target.value });
        });
        $('tchat-effort-select')?.addEventListener('change', (e) => {
            patchActiveChat({ effort: e.target.value });
        });
        $('tchat-mode-select')?.addEventListener('change', (e) => {
            patchActiveChat({ access_mode: e.target.value });
        });
        $('tchat-tools-search')?.addEventListener('input', (e) => renderToolsModal(e.target.value));

        const input = $('tchat-input');
        if (input) {
            input.addEventListener('input', () => { autoResizeInput(); updateAC(); });
            input.addEventListener('keydown', (e) => {
                if (state.acMode && state.acItems.length) {
                    if (e.key === 'ArrowDown') { e.preventDefault(); state.acIndex = (state.acIndex + 1) % state.acItems.length; renderAC(); return; }
                    if (e.key === 'ArrowUp') { e.preventDefault(); state.acIndex = (state.acIndex - 1 + state.acItems.length) % state.acItems.length; renderAC(); return; }
                    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyAC(state.acIndex); return; }
                    if (e.key === 'Escape') { e.preventDefault(); hideAC(); return; }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendMessage();
                }
            });
            input.addEventListener('paste', (e) => {
                const items = e.clipboardData?.items || [];
                for (const it of items) {
                    if (it.kind === 'file') {
                        const f = it.getAsFile();
                        if (f) uploadFileObj(f);
                    }
                }
            });
        }

        // Close modals on overlay click
        ['tchat-tools-modal', 'tchat-usage-modal'].forEach(id => {
            const m = $(id);
            if (!m) return;
            m.addEventListener('click', (e) => { if (e.target === m) m.classList.remove('show'); });
        });

        // Hook into Terminal_TUI's selectProject / restoreTerminalLayout state changes
        const origRestore = window.restoreTerminalLayout;
        if (typeof origRestore === 'function') {
            window.restoreTerminalLayout = async function (projectName, ...args) {
                const res = await origRestore.call(this, projectName, ...args);
                try { await window.onTUIChatProjectChanged(projectName); } catch (_) {}
                return res;
            };
        }
        const origGoHome = window.goHome;
        if (typeof origGoHome === 'function') {
            window.goHome = function (...args) {
                state.open = false;
                applyViewVisibility();
                return origGoHome.apply(this, args);
            };
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindEvents);
    } else {
        bindEvents();
    }
})();
