/* Integrated Chat GUI for Terminal TUI.
 * - Gemini models -> Gemini_CLI failover proxy + shared tools
 * - Codex models  -> Direct `codex --no-daemon app-server` JSON-RPC harness
 * - Pi models     -> Pi CLI's native RPC agent and configured providers
 * - Kiro models   -> Kiro CLI ACP v3 (`kiro-cli acp --agent-engine=v3 --auth-method=cli`)
 */
(function () {
    'use strict';

    const state = {
        open: false,
        threadsVisible: true,
        project: null,
        chats: [],
        chatsTotal: 0,
        chatsHasMore: false,
        chatsLoadingMore: false,
        chatsPageSize: 25,
        activeChat: null,
        threadSearch: '',
        threadSearchTimer: null,
        threadDragSuppressClickUntil: 0,
        settledCount: 0,
        settledOpen: false,
        settledChats: null,     // null = not loaded (lazy-loaded on click only)
        settledLoading: false,
        trashCount: 0,
        trashOpen: false,
        trashChats: null,       // null = not loaded (lazy-loaded on click only)
        trashLoading: false,
        models: [],
        geminiModels: [],
        codexModels: [],
        piModels: [],
        kiroModels: [],
        ollamaModels: [],
        liveModels: [],
        liveVoiceMode: (() => {
            try {
                const m = localStorage.getItem('tui-chat-live-voice-mode');
                if (m === 'mute' || m === 'speak' || m === 'text') return m;
                return localStorage.getItem('tui-chat-live-voice') === '1' ? 'speak' : 'mute';
            } catch (_) { return 'mute'; }
        })(),
        liveVoiceOn: (() => {
            try {
                const m = localStorage.getItem('tui-chat-live-voice-mode');
                if (m) return m === 'speak';
                return localStorage.getItem('tui-chat-live-voice') === '1';
            } catch (_) { return false; }
        })(),
        ollamaLoaded: [],
        ollamaRunning: null,
        ollamaLocal: true,
        ollamaActionBusy: false,
        providerSettingsLoaded: false,
        enabledProviders: { gemini: true, codex: true, pi: true, kiro: true, ollama: true, live: true },
        titleModel: '',
        summaryModel: '',
        titleModels: [],
        toolsCatalog: [],
        skills: [],
        usage: null,
        contextBudget: 128000,
        streaming: false,
        activeRuns: new Map(),
        serverRuns: [],
        recentRuns: [],
        hasPolledRuns: false,
        runningPopoverOpen: false,
        runningPollTimer: null,
        lastRunningIdsKey: '',
        historyIndex: -1,
        historyDraft: null,
        historyFastBrowse: false,
        globalHistory: [],
        globalHistoryIndex: -1,
        globalHistoryDraft: null,
        globalHistoryFetching: false,
        globalHistorySeq: 0,
        openChatSeq: 0,
        liveDictation: null,
        queuedSend: null,
        draftProject: null,
        draftChatId: null,
        attachments: [],        // uploaded {type,name,url,path,mime,size,data/content}
        referencedFiles: [],    // @relative/path
        referencedSkills: [],   // $SkillName
        referencedAgents: [],   // /agent custom reusable agents
        customAgents: [],       // loaded from /api/chat/agents
        referencedThreads: [],  // {project, chat_id, title, message_count}
        referencedElements: [], // picked DOM elements from live browser pane
        acItems: [],
        acIndex: 0,
        acMode: null,           // '@' | '$' | '/'
        acRange: null,          // {start, end}
        // ChatBOX-style dropdown & model picker state
        selectedModel: (() => {
            try { return localStorage.getItem('tui-chat-last-model') || 'gemini-4-hydrogen'; }
            catch (_) { return 'gemini-4-hydrogen'; }
        })(),
        selectedEffort: 'medium',
        selectedAccessMode: 'full',
        orchestrateEnabled: false,
        orchestrateConfig: {
            orchestrate_scout_model: '',
            orchestrate_impl_model: 'codex:gpt-6-luna',
            orchestrate_impl_count: 1,
            orchestrate_impl_auto_agents: false,
            orchestrate_review_model: '',
            orchestrate_scout_fallback_model: '',
            orchestrate_review_fallback_model: '',
            orchestrate_scout_effort: 'low',
            orchestrate_impl_effort: '',
            orchestrate_review_effort: 'low',
            orchestrate_auto_review: false,
            orchestrate_auto_fix: false,
            orchestrate_max_fixes: 2,
            orchestrate_impl_use_selected: true,
            orchestrate_approve_plan: false,
            orchestrate_starred_only: false,
            orchestrate_attach_browser_errors: false,
            orchestrate_presets: [],
        },
        orchestrateConfigLoaded: false,
        collapsedOrchSteps: new Set(),
        autoCollapsedOrchSteps: new Set(),
        openDropdown: null,     // 'model' | 'effort' | 'access' | null
        mpTab: 'fav',
        mpTarget: 'chat',       // 'chat' | 'compareA' | 'compareB'
        mpKbIndex: 0,
        mpVisibleItems: [],
        mpAnchor: null,
        modelsLoading: false,
        modelsLoadError: false,
        favModels: [],
        providerOrder: [],
        editingMsgId: null,
        editingDraft: null,
        planOptionSelections: new Map(),
        parsedPlanCache: new Map(),
        compareOpen: false,
        dialogueOpen: false,
        gameOpen: false,
        arenaMode: (() => {
            try {
                const m = localStorage.getItem('tui-chat-arena-mode');
                return ['compare', 'dialogue', 'game'].includes(m) ? m : 'compare';
            } catch (_) { return 'compare'; }
        })(),
        snippets: [],
        snippetsLoaded: false,
        snippetsOpen: false,
        snippetsSavedRange: null,
        quota: {
            loading: false,
            popoverOpen: false,
            codex: null,
            kiro: null,
            lastFetchedAt: 0,
            dismissedWarnKey: '',
        },
        savedItemsCount: 0,
        savedItemsCache: [],
        userInteracting: false, // pause renders during interaction (workspace switch, thread click, etc)
        renderSuppressedUntil: 0,
    };




    try {
        const savedFavs = JSON.parse(localStorage.getItem('tui-chat-fav-models') || '[]');
        if (Array.isArray(savedFavs)) state.favModels = savedFavs.filter(x => typeof x === 'string');
    } catch (_) {}
    try {
        const savedProviders = JSON.parse(localStorage.getItem('tui-chat-provider-order') || '[]');
        if (Array.isArray(savedProviders)) state.providerOrder = savedProviders.filter(x => typeof x === 'string');
    } catch (_) {}

    const PROVIDER_ICONS = {
        fav: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.4l2.9 6.03 6.64.91-4.84 4.65 1.18 6.6L12 17.42l-5.88 3.17 1.18-6.6-4.84-4.65 6.64-.91L12 2.4z"/></svg>`,
        codex: `<img src="/static/icon-codex.svg" alt="Codex">`,
        gemini: `<img src="/static/icon-gemini.svg" alt="Gemini">`,
        pi: `<img src="/static/icon-pi.svg" alt="Pi">`,
        kiro: `<img src="/static/icon-kiro.svg" alt="Kiro">`,
        ollama: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.5 10V4.8a1.5 1.5 0 0 1 3 0V7.5h3V4.8a1.5 1.5 0 0 1 3 0V10"/><path d="M6 12.8c0-2.9 2.6-5.2 6-5.2s6 2.3 6 5.2v1.6c0 3.4-2.6 5.9-6 5.9s-6-2.5-6-5.9z"/><circle cx="9.7" cy="13.1" r="1" fill="currentColor" stroke="none"/><circle cx="14.3" cy="13.1" r="1" fill="currentColor" stroke="none"/><path d="M10.8 16.2c.4.4.8.6 1.2.6s.8-.2 1.2-.6"/></svg>`,
        live: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12h2"/><path d="M6 8v8"/><path d="M10 5v14"/><path d="M14 9v6"/><path d="M18 6v12"/><path d="M22 12h-2"/></svg>`,
        starOutline: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 16.9 6.6 19.8l1-6.1L3.2 9.4l6.1-.9L12 3z"/></svg>`,
        starFilled: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.4l2.9 6.03 6.64.91-4.84 4.65 1.18 6.6L12 17.42l-5.88 3.17 1.18-6.6-4.84-4.65 6.64-.91L12 2.4z"/></svg>`,
    };

    const COPY_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>`;
    const CHECK_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;
    const EDIT_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`;
    const RETRY_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>`;
    const FORK_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M6 8.5v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3v-2"/><path d="M12 13.5v2"/></svg>`;
    const HISTORY_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>`;
    const LOCK_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/></svg>`;
    const SETTLE_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.3 2.4 2.4 4.8-5.1"/></svg>`;
    const RESTORE_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>`;
    const DEBUG_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 8 7 5M15 8l2-3M8 13H4m16 0h-4M9 17l-2 3m8-3 2 3M12 8v12"/><rect x="8" y="7" width="8" height="11" rx="4"/><path d="M10 4h4"/></svg>`;
    const TRASH_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`;
    const THREAD_REF_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8"/><path d="M8 13h5"/></svg>`;
    const PASTE_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/><path d="m9 14 2 2 4-4"/></svg>`;
    const EJECT_ICON_SVG = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 5.2 5.4 14h13.2L12 5.2zM5 17.5h14v2H5v-2z"/></svg>`;
    const PLAY_ICON_SVG = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5v14l11-7z"/></svg>`;
    const POWER_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v10"/><path d="M18.36 6.64a9 9 0 1 1-12.73 0"/></svg>`;
    const PIN_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>`;
    const PIN_FILLED_SVG = `<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>`;
    const THREAD_COPY_STORAGE_KEY = 'tui-chat-copied-thread';
    const THREAD_REF_PATTERN = /tui-thread:\/\/([^/\s\]]+)\/([A-Za-z0-9_-]{4,80})/g;

    const SLASH_COMMANDS = [
        { cmd: '/new', desc: 'Start a new chat in this project' },
        { cmd: '/reset', desc: 'Clear messages in the current chat' },
        { cmd: '/summ', desc: 'Summarize older messages to save context' },
        { cmd: '/sync', desc: 'Review & include file changes from other/forked threads' },
        { cmd: '/agent', desc: 'Manage & attach custom reusable agents' },
        { cmd: '/tool', desc: 'Open the Tools Manager modal' },
        { cmd: '/usage', desc: 'Open Gemini CLI usage summary' },
        { cmd: '/effort', desc: 'Set effort (/effort low|medium|high|xhigh)' },
        { cmd: '/folder', desc: 'Open active project folder in Explorer' },
        { cmd: '/docs-init', desc: 'Initialize project .md docs using Terminal_TUI layout' },
        { cmd: '/docs-organize', desc: 'Reorganize existing .md docs into Terminal_TUI md/ layout' },
    ];

    const $ = (id) => document.getElementById(id);

    function suppressRendersBriefly(durationMs = 500) {
        state.renderSuppressedUntil = Date.now() + durationMs;
    }

    function areRendersSuppressed() {
        return state.renderSuppressedUntil > Date.now();
    }

    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // Custom confirmation dialog (replaces native confirm())
    function showConfirmDialog(title = 'Confirm Action', message = 'Are you sure?', okText = 'OK', cancelText = 'Cancel') {
        return new Promise((resolve) => {
            const overlay = document.getElementById('confirm-dialog');
            const titleEl = document.getElementById('confirm-title');
            const messageEl = document.getElementById('confirm-message');
            const okBtn = document.getElementById('confirm-ok-btn');
            const cancelBtn = document.getElementById('confirm-cancel-btn');

            titleEl.textContent = title;
            messageEl.textContent = message;
            okBtn.textContent = okText;
            cancelBtn.textContent = cancelText;

            const cleanup = () => {
                overlay.classList.remove('show');
                okBtn.removeEventListener('click', handleOk);
                cancelBtn.removeEventListener('click', handleCancel);
                overlay.removeEventListener('click', handleOverlayClick);
                document.removeEventListener('keydown', handleKeyDown);
            };

            const handleOk = () => {
                cleanup();
                resolve(true);
            };

            const handleCancel = () => {
                cleanup();
                resolve(false);
            };

            const handleOverlayClick = (e) => {
                if (e.target === overlay) {
                    cleanup();
                    resolve(false);
                }
            };

            const handleKeyDown = (e) => {
                if (e.key === 'Escape') {
                    cleanup();
                    resolve(false);
                } else if (e.key === 'Enter') {
                    cleanup();
                    resolve(true);
                }
            };

            okBtn.addEventListener('click', handleOk);
            cancelBtn.addEventListener('click', handleCancel);
            overlay.addEventListener('click', handleOverlayClick);
            document.addEventListener('keydown', handleKeyDown);

            overlay.classList.add('show');
            cancelBtn.focus();
        });
    }

    function normalizeMathDelimiters(text) {
        // Keep fenced and inline code untouched while supporting Gemini's common
        // LaTeX wrappers in addition to Markdown's $ / $$ notation (matches ChatBOX).
        const parts = String(text).split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`]*`)/g);
        return parts.map((part, index) => {
            if (index % 2) return part;
            const normalized = part
                .replace(/\\\[([\s\S]*?)\\\]/g, (_, formula) => `$$${formula.trim()}$$`)
                .replace(/\\\(([\s\S]*?)\\\)/g, (_, formula) => `$${formula.trim()}$`)
                .replace(/\$\$\$([\s\S]*?)\$\$\$/g, (_, formula) => `$$${formula.trim()}$$`);
            const mathParts = normalized.split(/(\$\$[\s\S]*?\$\$|(?<!\\)\$(?:\\.|[^$\\\n])+(?<!\\)\$)/g);
            return mathParts.map((mathPart, mathIndex) => {
                if (mathIndex % 2) return mathPart.replace(/\\\$/g, '\\char36 ');
                return mathPart.split('\n').map(line => {
                    const command = /\\(?:sum|prod|int|lim|frac|dfrac|tfrac|sqrt|times|div|cdot)\b/.exec(line);
                    if (command && !line.includes('$')) {
                        const colon = line.lastIndexOf(':', command.index);
                        if (colon >= 0 && line.slice(colon + 1).trim()) {
                            return `${line.slice(0, colon + 1)} $${line.slice(colon + 1).trim()}$`;
                        }
                    }
                    return line.replace(/\\(?:dfrac|tfrac|frac)\s*\{[^{}\n]*\}\s*\{[^{}\n]*\}|\\sqrt(?:\[[^\]\n]*\])?\s*\{[^{}\n]*\}/g, formula => `$${formula}$`);
                }).join('\n');
            }).join('');
        }).join('');
    }

    function normalizeMarkdownTables(text) {
        const lines = String(text || '').split('\n');
        let inFence = false;
        const countCells = (line) => {
            const trimmed = line.trim();
            if (!trimmed.includes('|')) return 0;
            const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '');
            return inner.split('|').length;
        };
        for (let i = 0; i < lines.length - 1; i++) {
            const cur = lines[i];
            if (/^\s*(```|~~~)/.test(cur)) {
                inFence = !inFence;
                continue;
            }
            if (inFence) continue;
            const cols = countCells(cur);
            if (cols < 2) continue;
            const nextRaw = lines[i + 1];
            const nextTrim = nextRaw.trim();
            if (!nextTrim || !nextTrim.includes('|')) continue;
            // Must look like a separator row (only pipes, colons, dashes, and whitespace)
            if (!/^[|:\-\s]+$/.test(nextTrim) || !nextTrim.includes('-')) continue;
            // Already valid GFM separator with matching column count? Leave untouched.
            const sepCells = nextTrim.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
            const allValid = sepCells.length === cols && sepCells.every(c => /^:?-{3,}:?$/.test(c));
            if (allValid) continue;
            // Extract individual alignment tokens (e.g. ":---", "---:", ":---:", "---") separated by spaces or pipes
            const tokens = nextTrim.match(/:?-{2,}:?/g) || [];
            if (!tokens.length) continue;
            const normCells = [];
            for (let c = 0; c < cols; c++) {
                const tok = tokens[c] || '---';
                const leftColon = tok.startsWith(':') ? ':' : '';
                const rightColon = tok.endsWith(':') ? ':' : '';
                normCells.push(`${leftColon}---${rightColon}`);
            }
            lines[i + 1] = `| ${normCells.join(' | ')} |`;
        }
        return lines.join('\n');
    }

    function renderMarkdown(text) {
        const raw = String(text || '');
        if (!raw) return '';
        const source = normalizeMarkdownTables(normalizeMathDelimiters(raw));
        const mathHtml = [];
        const protectedSource = source.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`]*`)/g).map((part, partIndex) => {
            if (partIndex % 2) return part;
            return part.replace(/(\$\$[\s\S]*?\$\$|(?<!\\)\$(?:\\.|[^$\\\n])+(?<!\\)\$)/g, formula => {
                if (!window.katex || typeof window.katex.renderToString !== 'function') return formula;
                const displayMode = formula.startsWith('$$') && formula.endsWith('$$');
                const body = displayMode ? formula.slice(2, -2) : formula.slice(1, -1);
                try {
                    const rendered = window.katex.renderToString(body.replace(/\\\$/g, '\\char36 '), {
                        displayMode, throwOnError: false, strict: 'ignore', trust: false,
                    });
                    const marker = `TCHATMATHBLOCK${mathHtml.length}END`;
                    mathHtml.push(rendered);
                    return marker;
                } catch (_) { return formula; }
            });
        }).join('');
        let html = '';
        try {
            if (window.marked && typeof window.marked.parse === 'function') {
                html = window.marked.parse(protectedSource, { breaks: true, gfm: true });
            } else {
                html = escHtml(protectedSource).replace(/\n/g, '<br>');
            }
        } catch (_) {
            html = escHtml(protectedSource).replace(/\n/g, '<br>');
        }
        mathHtml.forEach((rendered, index) => { html = html.replace(`TCHATMATHBLOCK${index}END`, rendered); });
        const tmp = document.createElement('div');
        tmp.innerHTML = html;
        tmp.querySelectorAll('script').forEach(s => s.remove());
        tmp.querySelectorAll('a[href]').forEach(link => {
            const rawHref = link.getAttribute('href') || '';
            let url;
            try { url = new URL(rawHref, window.location.href); } catch (_) { return; }
            if (url.protocol === 'file:' && state.project) {
                let localPath = decodeURIComponent(url.pathname || '').replace(/^\/([A-Za-z]:)/, '$1');
                if (url.host) localPath = `\\\\${url.host}${localPath}`;
                localPath = localPath.replace(/\//g, '\\\\');
                link.href = `/api/chat/projects/${encodeURIComponent(state.project)}/file?path=${encodeURIComponent(localPath)}`;
                link.title = 'Open in Chrome';
                link.dataset.openInChrome = 'true';
                return;
            }
            if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== window.location.origin) {
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.dataset.openExternal = 'true';
            }
        });
        tmp.querySelectorAll('pre').forEach(pre => {
            const code = pre.querySelector('code');
            if (code && window.hljs) {
                try { window.hljs.highlightElement(code); } catch (_) {}
            }
            const cls = code ? (code.className || '') : '';
            const langMatch = cls.match(/language-([\w+-]+)/);
            const lang = langMatch ? langMatch[1] : 'code';
            const rawCode = code ? code.textContent : (pre.textContent || '');
            const isCodePinned = Boolean(findSavedCodeItem(rawCode, lang));
            const isShellRunnable = new Set(['bash', 'sh', 'shell', 'zsh', 'powershell', 'pwsh', 'ps1', 'cmd', 'bat', 'console', 'terminal']).has(String(lang || '').toLowerCase());
            const runBtnHtml = isShellRunnable
                ? `<button class="tchat-code-run" type="button" aria-label="Run in terminal" title="Run in active terminal (Shift+Click to paste without Enter)">${PLAY_ICON_SVG}</button>`
                : '';
            const wrap = document.createElement('div');
            wrap.className = 'tchat-code-wrap' + (isCodePinned ? ' is-pinned' : '');
            const head = document.createElement('div');
            head.className = 'tchat-code-head';
            head.innerHTML = `<span>${escHtml(lang)}</span><span class="tchat-code-acts">${runBtnHtml}<button class="tchat-code-pin${isCodePinned ? ' pinned' : ''}" type="button" aria-label="${isCodePinned ? 'Remove code snippet from Saved Items' : 'Save code snippet'}" title="${isCodePinned ? 'Remove code snippet from Saved Items' : 'Save code snippet'}">${isCodePinned ? PIN_FILLED_SVG : PIN_ICON_SVG}</button><button class="tchat-code-copy" type="button" aria-label="Copy code" title="Copy code">${COPY_ICON_SVG}</button></span>`;
            pre.parentNode.insertBefore(wrap, pre);
            wrap.appendChild(head);
            wrap.appendChild(pre);
        });
        return tmp.innerHTML;
    }

    function cap(s) {
        const str = String(s || '');
        if (!str) return '';
        if (str.toLowerCase() === 'xhigh') return 'XHigh';
        return str.charAt(0).toUpperCase() + str.slice(1);
    }

    function providerIconHtml(provider) {
        const p = String(provider || 'gemini').toLowerCase();
        return PROVIDER_ICONS[p] || PROVIDER_ICONS.gemini;
    }

    function providerForModelId(modelId) {
        const low = String(modelId || '').toLowerCase();
        if (low.startsWith('codex:')) return 'codex';
        if (low.startsWith('pi:')) return 'pi';
        if (low.startsWith('kiro:')) return 'kiro';
        if (low.startsWith('ollama:')) return 'ollama';
        if (low.startsWith('live:')) return 'live';
        return 'gemini';
    }

    function providerBadgeText(provider) {
        const p = String(provider || 'gemini').toLowerCase();
        if (p === 'codex') return 'Codex';
        if (p === 'gemini') return 'Gemini';
        if (p === 'pi') return 'Pi';
        if (p === 'kiro') return 'Kiro';
        if (p === 'ollama') return 'Ollama';
        if (p === 'live') return 'Live';
        return cap(p);
    }

    function cleanModelDisplayName(m) {
        if (String(m?.provider || '').toLowerCase() === 'pi') {
            return String(m?.raw_id || m?.label || m?.val || '').split(' · ')[0].trim();
        }
        return String(m?.label || m?.raw_id || m?.val || '')
            .replace(/\s*\(Codex\)\s*$/i, '')
            .trim();
    }

    function shortModelName(id) {
        if (!id) return 'Model';
        const found = state.models.find(m => m.val === id);
        if (found) {
            return cleanModelDisplayName(found).replace(/^Gemini\s+/i, '');
        }
        return String(id).replace(/^codex:/i, '').replace(/^pi:[^/]+\//i, '').replace(/^kiro:/i, '').replace(/^ollama:/i, '').replace(/^live:/i, '').replace(/^gemini-/i, '');
    }

    function syncFavModelsToBackend(list) {
        const payload = Array.isArray(list) ? list : (state.favModels || []);
        fetch('/api/browser/aistudio/bookmarked-models', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat: payload }),
        }).catch(() => {});
    }

    function saveFavModels() {
        try { localStorage.setItem('tui-chat-fav-models', JSON.stringify(state.favModels)); } catch (_) {}
        syncFavModelsToBackend(state.favModels);
    }

    function saveProviderOrder() {
        try { localStorage.setItem('tui-chat-provider-order', JSON.stringify(state.providerOrder)); } catch (_) {}
    }

    function sortProvidersByOrder(list) {
        if (!Array.isArray(state.providerOrder) || !state.providerOrder.length) return list;
        const rank = new Map(state.providerOrder.map((p, i) => [p, i]));
        return [...list].sort((a, b) => {
            const ra = rank.has(a) ? rank.get(a) : Number.MAX_SAFE_INTEGER;
            const rb = rank.has(b) ? rank.get(b) : Number.MAX_SAFE_INTEGER;
            return ra - rb;
        });
    }

    function toggleFavModel(id) {
        const idx = state.favModels.indexOf(id);
        if (idx >= 0) state.favModels.splice(idx, 1);
        else state.favModels.push(id);
        saveFavModels();
    }

    function getFavModelList() {
        const byId = new Map(state.models.map(m => [m.val, m]));
        const list = state.favModels.map(id => byId.get(id)).filter(Boolean);
        return list.length ? list : state.models.slice(0, 6);
    }

    function getSelectedCodexAccount() {
        const qCodex = state.quota?.codex;
        if (qCodex && typeof qCodex.active_id === 'string') {
            if (qCodex.active_id !== '' || qCodex.explicit) {
                return qCodex.active_id;
            }
        }
        try {
            if (typeof getSelectedCodexUsageAccount === 'function') {
                return getSelectedCodexUsageAccount() || '';
            }
        } catch (_) {}
        return qCodex?.active_id || '';
    }

    function getSelectedKiroAccount() {
        const qKiro = state.quota?.kiro;
        return (qKiro && typeof qKiro.active_id === 'string') ? qKiro.active_id : '';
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
            ensureBootstrapLoaded();
            await syncChatProject(proj);
            animateChatWorkspaceContent();
            setTimeout(() => $('tchat-input')?.focus(), 60);
        }
    };

    function reportActiveProjectToBridge(projName) {
        const name = String(projName || '').trim();
        if (!name) return;
        fetch('/api/browser/aistudio/active-project', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ project: name }),
        }).catch(() => {});
    }

    window.onTUIChatProjectChanged = async function (projName) {
        suppressRendersBriefly(500); // pause renders during workspace switch
        if (!projName) {
            persistComposerDraft();
            state.project = null;
            state.chats = [];
            state.activeChat = null;
            if (state.open) {
                state.open = false;
                applyViewVisibility();
            }
            return;
        }
        reportActiveProjectToBridge(projName);
        syncWorkspaceSelectorIcon(projName, true);
        refreshDocsStatus(projName);
        if (state.open) {
            applyViewVisibility();
            ensureBootstrapLoaded();
            await syncChatProject(projName);
            animateChatWorkspaceContent();
        } else {
            state.project = projName;
        }
    };

    function applyViewVisibility() {
        const panel = $('tui-chat-panel');
        const termWrap = $('terminal-wrapper');
        const btn = $('tui-chat-toggle-btn');
        if (!panel) return;
        document.body.classList.toggle('tui-chat-open', state.open);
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
        updateRunningAgentsUI();
    }

    // ------------------------------------------------------------------
    // Data loading
    // ------------------------------------------------------------------

    let bootstrapPromise = null;
    let modelsLoadPromise = null;
    let modelsLoadSeq = 0;

    async function ensureBootstrapLoaded() {
        if (!bootstrapPromise) {
            bootstrapPromise = Promise.all([
                loadModels(false),
                loadToolsCatalog(),
                loadSkills(),
                loadCustomAgents(),
                loadUsage(),
                loadAccountQuotas(false),
            ]).catch(() => {});
        } else if (!state.models.length && !state.modelsLoading) {
            await Promise.all([bootstrapPromise, loadModels(false)]).catch(() => {});
            return;
        }
        return bootstrapPromise;
    }

    async function loadModels(forceRefresh) {
        if (!forceRefresh && modelsLoadPromise) return modelsLoadPromise;
        const seq = ++modelsLoadSeq;
        state.modelsLoading = true;
        state.modelsLoadError = false;
        refreshOpenModelPicker();

        const p = (async () => {
            try {
                const acc = getSelectedCodexAccount();
                const qs = new URLSearchParams();
                if (forceRefresh) qs.set('refresh', '1');
                if (acc) qs.set('codexAccountId', acc);
                const res = await fetch('/api/chat/models?' + qs.toString(), { cache: 'no-store' });
                if (seq !== modelsLoadSeq) return;
                if (!res.ok) {
                    state.modelsLoadError = true;
                    return;
                }
                const data = await res.json();
                if (seq !== modelsLoadSeq) return;
                state.geminiModels = data.gemini || [];
                state.codexModels = data.codex || [];
                state.piModels = data.pi || [];
                state.kiroModels = data.kiro || [];
                state.ollamaModels = data.ollama || [];
                state.liveModels = data.live || [];
                if (Array.isArray(data.ollama_loaded)) state.ollamaLoaded = data.ollama_loaded;
                if (typeof data.ollama_running === 'boolean') state.ollamaRunning = data.ollama_running;
                if (typeof data.ollama_local === 'boolean') state.ollamaLocal = data.ollama_local;
                state.models = data.models || [];
                state.enabledProviders = data.enabled_providers || state.enabledProviders;
                state.modelsLoadError = false;
                await ensureActiveModelProviderEnabled();
                if (seq !== modelsLoadSeq) return;
                renderModelSelect();
                if (state.providerSettingsLoaded) {
                    state.titleModels = state.models;
                    renderTitleModelOptions(state.titleModel);
                    renderSummaryModelOptions(state.summaryModel);
                    renderDefaultProviderOptions(state.defaultProvider, state.defaultModel);
                    updateDefaultProviderUIState();
                }
            } catch (_) {
                if (seq === modelsLoadSeq) state.modelsLoadError = true;
            } finally {
                if (seq === modelsLoadSeq) {
                    state.modelsLoading = false;
                    modelsLoadPromise = null;
                    refreshOpenModelPicker();
                }
            }
        })();

        modelsLoadPromise = p;
        return p;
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

    async function loadCustomAgents() {
        try {
            const res = await fetch('/api/chat/agents', { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            state.customAgents = Array.isArray(data.agents) ? data.agents : [];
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

    let _syncChatSeq = 0;
    let _syncingProject = null;
    let _syncPromise = null;

    async function syncChatProject(projName) {
        if (!projName) return;
        if (_syncPromise && _syncingProject === projName) {
            return _syncPromise;
        }
        const seq = ++_syncChatSeq;
        _syncingProject = projName;
        persistComposerDraft();
        resetPromptHistory();
        state.project = projName;
        state.settledOpen = false;
        state.settledChats = null;
        state.settledCount = 0;
        state.trashOpen = false;
        state.trashChats = null;
        state.trashCount = 0;
        onCompareProjectChanged(projName);
        const label = $('tchat-project-label');
        if (label) label.textContent = projName;
        if (br.aiStudio?.open) brRenderAiStudioDrawer();
        const listEl = $('tchat-thread-list');
        if (listEl && !state.chats.length) {
            listEl.innerHTML = `<div class="tchat-thread-empty">Loading chats…</div>`;
        }
        refreshSavedItemsCount(projName);
        const p = loadProjectThreads(projName).finally(() => {
            if (seq === _syncChatSeq) {
                _syncingProject = null;
                _syncPromise = null;
            }
        });
        _syncPromise = p;
        return p;
    }

    function animateChatWorkspaceContent() {
        const panel = $('tui-chat-panel');
        if (!panel || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        panel.classList.remove('workspace-content-enter');
        void panel.offsetWidth;
        panel.classList.add('workspace-content-enter');
        window.setTimeout(() => panel.classList.remove('workspace-content-enter'), 260);
    }

    function threadListUrl(projName, query = state.threadSearch, limit = state.chatsPageSize, offset = 0) {
        const params = new URLSearchParams();
        const q = String(query || '').trim();
        if (q) params.set('q', q);
        if (limit > 0) params.set('limit', String(limit));
        if (offset > 0) params.set('offset', String(offset));
        const qs = params.toString();
        const base = `/api/chat/projects/${encodeURIComponent(projName)}/threads`;
        return qs ? `${base}?${qs}` : base;
    }

    async function loadProjectThreads(projName) {
        try {
            const res = await fetch(threadListUrl(projName, state.threadSearch, state.chatsPageSize, 0), { cache: 'no-store' });
            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                const listEl = $('tchat-thread-list');
                if (listEl && !state.chats.length) {
                    listEl.innerHTML = `<div class="tchat-thread-empty">${escHtml(errData.error || 'Could not load chats')}</div>`;
                }
                return;
            }
            const data = await res.json();
            state.chats = data.chats || [];
            state.chatsTotal = Number(data.total ?? state.chats.length) || 0;
            state.chatsHasMore = Boolean(data.has_more);
            state.chatsLoadingMore = false;
            state.settledCount = Number(data.settled_count) || 0;
            state.trashCount = Number(data.trash_count) || 0;
            renderThreadList();
            renderSettledDock();

            const savedId = localStorage.getItem('tui-chat-last-' + projName);
            const inPage = savedId ? state.chats.find(c => c.id === savedId) : null;
            if (inPage) {
                if (inPage.model) {
                    state.selectedModel = inPage.model;
                    updateComposerMeta();
                }
                await openChatThread(inPage.id);
            } else if (savedId) {
                // Saved thread may be beyond the first lazy-loaded page — fetch it directly first.
                await openChatThread(savedId);
                if (!state.activeChat && state.chats[0]) {
                    if (state.chats[0].model) {
                        state.selectedModel = state.chats[0].model;
                        updateComposerMeta();
                    }
                    await openChatThread(state.chats[0].id);
                }
            } else if (state.chats[0]) {
                if (state.chats[0].model) {
                    state.selectedModel = state.chats[0].model;
                    updateComposerMeta();
                }
                await openChatThread(state.chats[0].id);
            } else {
                state.openChatSeq += 1;
                state.activeChat = null;
                restoreComposerDraft(null);
                renderActiveChat();
            }
        } catch (_) {}
    }

    async function loadMoreThreads() {
        if (!state.project || !state.chatsHasMore || state.chatsLoadingMore) return;
        const requestedProject = state.project;
        const requestedQuery = state.threadSearch;
        const offset = state.chats.length;
        state.chatsLoadingMore = true;
        renderThreadList();
        try {
            const res = await fetch(threadListUrl(requestedProject, requestedQuery, state.chatsPageSize, offset), { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            if (state.project !== requestedProject || state.threadSearch !== requestedQuery) return;
            const incoming = data.chats || [];
            const seen = new Set(state.chats.map(c => c.id));
            for (const item of incoming) {
                if (item && item.id && !seen.has(item.id)) {
                    seen.add(item.id);
                    state.chats.push(item);
                }
            }
            state.chatsTotal = Number(data.total ?? state.chats.length) || state.chats.length;
            state.chatsHasMore = Boolean(data.has_more);
        } catch (_) {
        } finally {
            state.chatsLoadingMore = false;
            renderThreadList();
        }
    }

    async function createNewChat(rawOpts) {
        if (!state.project) return;
        const opts = (rawOpts && typeof rawOpts === 'object' && !(rawOpts instanceof Event)) ? rawOpts : {};
        const preserveComposer = Boolean(opts.preserveComposer);
        const clearDraft = Boolean(opts.clearDraft);
        const seq = ++state.openChatSeq;
        persistComposerDraft();
        resetPromptHistory();
        const carriedDraft = clearDraft ? '' : getComposerDraftRaw();

        const explicitModel = (typeof opts.model === 'string' && opts.model.trim()) ? opts.model.trim() : '';
        // Only inherit model from active chat if the setting is enabled (unless caller explicitly provides one)
        const inheritModel = state.inheritModelFromActiveChat === true;
        const model = explicitModel || (inheritModel ? (state.activeChat?.model || state.selectedModel || undefined) : undefined);
        const title = (typeof opts.title === 'string' && opts.title.trim()) ? opts.title.trim() : 'New chat';

        const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model, title }),
        });
        if (!res.ok || seq !== state.openChatSeq) return;
        const data = await res.json();
        if (seq !== state.openChatSeq) return;
        state.activeChat = data.chat;
        if (!preserveComposer) {
            state.orchestrateEnabled = false;
            if (state.activeChat) state.activeChat.orchestrate_enabled = false;
            const hasNewChatDraft = !clearDraft && readComposerDraft(state.project, data.chat?.id) !== null;
            if (hasNewChatDraft) {
                restoreComposerDraft(data.chat?.id);
            } else {
                setComposerDraftContext(state.project, data.chat?.id);
                applyComposerDraftRaw(carriedDraft);
                persistComposerDraft();
                autoResizeInput();
                updateAC();
            }
            state.attachments = [];
            state.referencedFiles = [];
            state.referencedSkills = [];
            state.referencedAgents = [];
            state.referencedThreads = [];
            state.referencedElements = [];
        } else {
            removeComposerDraft(state.project, null);
            setComposerDraftContext(state.project, data.chat?.id);
            if (state.activeChat) state.activeChat.orchestrate_enabled = !!state.orchestrateEnabled;
        }
        if (data.chat?.model) {
            state.selectedModel = data.chat.model;
            try { localStorage.setItem('tui-chat-last-model', data.chat.model); } catch (_) {}
        }
        try { localStorage.setItem('tui-chat-last-' + state.project, data.chat.id); } catch (_) {}
        if (data.chat && !state.chats.some(c => c.id === data.chat.id)) {
            state.chats.unshift({
                id: data.chat.id,
                project: state.project,
                title: data.chat.title || 'New chat',
                model: data.chat.model || '',
                provider: providerForModelId(data.chat.model),
                effort: data.chat.effort || 'medium',
                access_mode: data.chat.access_mode || 'full',
                order_locked: false,
                needs_debug: false,
                created_at: data.chat.created_at || '',
                updated_at: data.chat.updated_at || '',
                message_count: 0,
                context_tokens: 0,
                preview: '',
                is_running: false,
            });
            state.chatsTotal = Math.max(state.chatsTotal + 1, state.chats.length);
        }
        renderThreadList();
        if (!preserveComposer) {
            renderActiveChat();
            renderAttachmentChips();
            $('tchat-input')?.focus();
        }
        refreshThreadListOnly();
    }

    async function refreshThreadListOnly() {
        if (!state.project) return;
        const requestedQuery = state.threadSearch;
        const requestedProject = state.project;
        const keepCount = Math.max(state.chatsPageSize, state.chats.length);
        try {
            const res = await fetch(threadListUrl(requestedProject, requestedQuery, keepCount, 0), { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            if (state.project !== requestedProject || state.threadSearch !== requestedQuery) return;
            state.chats = data.chats || [];
            state.chatsTotal = Number(data.total ?? state.chats.length) || 0;
            state.chatsHasMore = Boolean(data.has_more);
            if (typeof data.settled_count === 'number') state.settledCount = data.settled_count;
            if (typeof data.trash_count === 'number') state.trashCount = data.trash_count;
            renderThreadList();
            renderSettledDock();
        } catch (_) {}
    }

    function keepLockedThreadSlots(proposedIds, currentItems) {
        const result = [...proposedIds];
        currentItems.forEach((item, fixedIndex) => {
            if (!item.order_locked) return;
            const movedIndex = result.indexOf(item.id);
            if (movedIndex < 0 || movedIndex === fixedIndex) return;
            result.splice(movedIndex, 1);
            result.splice(Math.min(fixedIndex, result.length), 0, item.id);
        });
        return result;
    }

    function getDragAfterThreadElement(container, y) {
        const rows = [...container.querySelectorAll('.tchat-thread-item:not(.dragging)')];
        return rows.reduce((closest, child) => {
            const box = child.getBoundingClientRect();
            const offset = y - box.top - box.height / 2;
            if (offset < 0 && offset > closest.offset) return { offset, element: child };
            return closest;
        }, { offset: Number.NEGATIVE_INFINITY }).element;
    }

    async function saveThreadOrder(sourceEl) {
        if (!state.project || !sourceEl) return;
        const visibleIds = [...sourceEl.querySelectorAll('.tchat-thread-item')].map(n => n.dataset.chatId).filter(Boolean);
        if (!visibleIds.length) return;
        const visibleSet = new Set(visibleIds);
        const queue = [...visibleIds];
        let newIds = state.chats.map(c => (visibleSet.has(c.id) ? queue.shift() : c.id));
        const byId = new Map(state.chats.map(c => [c.id, c]));
        state.chats = newIds.map(id => byId.get(id)).filter(Boolean);
        renderThreadList();
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/reorder`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ids: newIds }),
            });
            if (res.ok) {
                const data = await res.json();
                if (!state.threadSearch.trim() && Array.isArray(data.chats)) {
                    state.chats = data.chats;
                    renderThreadList();
                } else {
                    await refreshThreadListOnly();
                }
            }
        } catch (_) {}
    }

    async function toggleThreadOrderLock(chatId, ev) {
        if (ev) ev.stopPropagation();
        if (!state.project || !chatId) return;
        const target = state.chats.find(c => c.id === chatId) || (state.activeChat?.id === chatId ? state.activeChat : null);
        if (!target) return;
        const nextLocked = !target.order_locked;
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(chatId)}/order-lock`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ locked: nextLocked }),
            });
            if (!res.ok) return;
            const data = await res.json();
            if (state.activeChat && state.activeChat.id === chatId) {
                state.activeChat.order_locked = Boolean(data.chat?.order_locked);
            }
            if (!state.threadSearch.trim() && Array.isArray(data.chats)) {
                state.chats = data.chats;
                renderThreadList();
            } else {
                await refreshThreadListOnly();
            }
        } catch (_) {}
    }

    async function toggleThreadDebugFlag(chatId, ev) {
        if (ev) ev.stopPropagation();
        if (!state.project || !chatId) return;
        const target = state.chats.find(c => c.id === chatId) || (state.activeChat?.id === chatId ? state.activeChat : null);
        if (!target) return;
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(chatId)}/debug-flag`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ flagged: !target.needs_debug }),
            });
            if (!res.ok) return;
            const data = await res.json();
            if (state.activeChat?.id === chatId) state.activeChat.needs_debug = Boolean(data.chat?.needs_debug);
            if (!state.threadSearch.trim() && Array.isArray(data.chats)) {
                state.chats = data.chats;
                renderThreadList();
            } else {
                await refreshThreadListOnly();
            }
        } catch (_) {}
    }

    async function openChatThread(chatId) {
        if (!state.project || !chatId) return;
        suppressRendersBriefly(500); // pause renders during chat switch
        const targetProject = state.project;
        const seq = ++state.openChatSeq;
        persistComposerDraft();
        resetPromptHistory();
        const res = await fetch(`/api/chat/projects/${encodeURIComponent(targetProject)}/threads/${encodeURIComponent(chatId)}`, { cache: 'no-store' });
        if (!res.ok || seq !== state.openChatSeq || state.project !== targetProject) return;
        const data = await res.json();
        if (seq !== state.openChatSeq || state.project !== targetProject) return;
        if (data.chat) mergeLiveRunIntoChat(targetProject, data.chat);
        state.activeChat = data.chat;
        state.orchestrateEnabled = !!data.chat?.orchestrate_enabled;
        restoreComposerDraft(chatId);
        if (data.chat?.model) {
            state.selectedModel = data.chat.model;
            try { localStorage.setItem('tui-chat-last-model', data.chat.model); } catch (_) {}
        }
        await ensureActiveModelProviderEnabled();
        if (seq !== state.openChatSeq || state.project !== targetProject) return;
        state.contextBudget = data.context_budget || state.contextBudget;
        try { localStorage.setItem('tui-chat-last-' + targetProject, chatId); } catch (_) {}
        if (data.active_run?.run_id && !getActiveRun(targetProject, chatId)) {
            reattachActiveRun(targetProject, data.chat, data.active_run);
        }
        renderThreadList();
        renderActiveChat();
        if (!getActiveRun(targetProject, chatId)) {
            const allQueue = Array.isArray(state.queuedSend) ? state.queuedSend : (state.queuedSend ? [state.queuedSend] : []);
            const nextIdx = allQueue.findIndex(item => item.project === targetProject && item.chatId === chatId);
            if (nextIdx >= 0) {
                const queuedSend = allQueue.splice(nextIdx, 1)[0];
                state.queuedSend = allQueue;
                syncQueuedSendIndicator();
                queueMicrotask(() => sendMessage({ queuedSend: true, text: queuedSend.text, segments: queuedSend.segments, attachments: queuedSend.attachments, referencedFiles: queuedSend.referencedFiles, skills: queuedSend.skills, referencedThreads: queuedSend.referencedThreads, referencedElements: queuedSend.referencedElements }));
            }
        }
    }

    async function forkChatThread(chatId, messageId, ev) {
        if (ev) ev.stopPropagation();
        if (!state.project || !chatId || isChatStreaming(state.project, chatId)) return;
        persistComposerDraft();
        try {
            const payload = messageId ? { message_id: messageId } : {};
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(chatId)}/fork`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                alert(err.error || 'Could not fork conversation.');
                return;
            }
            const data = await res.json();
            if (!data.chat) return;
            state.activeChat = data.chat;
            state.editingMsgId = null;
        state.editingDraft = null;
            setComposerDraftContext(state.project, data.chat.id);
            clearComposerEditor();
            persistComposerDraft();
            autoResizeInput();
            updateAC();
            if (data.chat.model) {
                state.selectedModel = data.chat.model;
                try { localStorage.setItem('tui-chat-last-model', data.chat.model); } catch (_) {}
            }
            state.attachments = [];
            state.referencedFiles = [];
            state.referencedSkills = [];
            state.referencedAgents = [];
            state.referencedThreads = [];
            state.referencedElements = [];
            try { localStorage.setItem('tui-chat-last-' + state.project, data.chat.id); } catch (_) {}
            await refreshThreadListOnly();
            renderActiveChat();
            renderAttachmentChips();
            $('tchat-input')?.focus();
        } catch (_) {
            alert('Could not fork conversation.');
        }
    }

    async function deleteChatThread(chatId, ev) {
        if (ev) ev.stopPropagation();
        if (!state.project || !chatId) return;
        // Soft-delete immediately to Trash with no blocking prompt; permanent removal happens inside Trash.
        const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(chatId)}`, { method: 'DELETE' });
        if (!res.ok) return;
        const delData = await res.json().catch(() => ({}));
        const deletedRun = getActiveRun(state.project, chatId);
        if (deletedRun) {
            stopActiveRun(state.project, chatId);
            state.activeRuns.delete(runKeyFor(state.project, chatId));
        }
        removeComposerDraft(state.project, chatId);
        if (typeof delData.settled_count === 'number') state.settledCount = delData.settled_count;
        if (typeof delData.trash_count === 'number') state.trashCount = delData.trash_count;

        if (delData.settled) {
            if (state.activeChat?.id === chatId) {
                state.activeChat = null;
                setComposerDraftContext(state.project, null);
                clearComposerEditor();
                renderActiveChat();
            }
            if (state.settledOpen) await loadSettledThreads();
            else if (state.trashOpen) await loadTrashThreads();
            else renderSettledDock();
            showChatToast(`Moved "${(delData.title || 'chat').slice(0, 32)}" to Trash`);
            return;
        }

        const wasActive = state.activeChat && state.activeChat.id === chatId;
        state.chats = state.chats.filter(c => c.id !== chatId);
        renderThreadList();
        if (wasActive) {
            state.activeChat = null;
            setComposerDraftContext(state.project, null);
            clearComposerEditor();
            persistComposerDraft();
            autoResizeInput();
            const next = state.chats[0];
            if (next) await openChatThread(next.id);
            else renderActiveChat();
        }
        if (state.trashOpen) await loadTrashThreads();
        else renderSettledDock();
        showChatToast(`Moved "${(delData.title || 'chat').slice(0, 32)}" to Trash`);
    }

    function ensureSettledDock() {
        const rail = $('tchat-threads');
        if (!rail) return null;
        let dock = $('tchat-settled-dock');
        if (!dock) {
            dock = document.createElement('div');
            dock.id = 'tchat-settled-dock';
            dock.className = 'tchat-settled-dock';
            dock.innerHTML = `
                <div class="tchat-settled-drawer" id="tchat-settled-drawer"></div>
                <div class="tchat-dock-tabs">
                    <button type="button" class="tchat-settled-bar empty" id="tchat-settled-bar" title="Toggle settled threads (lazy-loaded on click)">
                        <span class="tchat-settled-bar-icon">${SETTLE_ICON_SVG}</span>
                        <span>Settled</span>
                        <span class="tchat-settled-count" id="tchat-settled-count">0</span>
                    </button>
                    <button type="button" class="tchat-settled-bar trash empty" id="tchat-trash-bar" title="Toggle deleted threads (lazy-loaded on click)">
                        <span class="tchat-settled-bar-icon">${TRASH_ICON_SVG}</span>
                        <span>Trash</span>
                        <span class="tchat-settled-count" id="tchat-trash-count">0</span>
                    </button>
                </div>`;
            rail.appendChild(dock);
            dock.querySelector('#tchat-settled-bar').addEventListener('click', toggleSettledDrawer);
            dock.querySelector('#tchat-trash-bar').addEventListener('click', toggleTrashDrawer);
        }
        return dock;
    }

    function renderSettledDock() {
        const dock = ensureSettledDock();
        if (!dock) return;
        const bar = $('tchat-settled-bar');
        const countEl = $('tchat-settled-count');
        const tBar = $('tchat-trash-bar');
        const tCountEl = $('tchat-trash-count');
        const sCount = Number(state.settledCount) || 0;
        const tCount = Number(state.trashCount) || 0;
        if (countEl) countEl.textContent = String(sCount);
        if (bar) {
            bar.classList.toggle('empty', sCount === 0);
            bar.classList.toggle('has-items', sCount > 0);
            bar.classList.toggle('active', Boolean(state.settledOpen));
        }
        if (tCountEl) tCountEl.textContent = String(tCount);
        if (tBar) {
            tBar.classList.toggle('empty', tCount === 0);
            tBar.classList.toggle('has-items', tCount > 0);
            tBar.classList.toggle('active', Boolean(state.trashOpen));
        }
        dock.classList.toggle('open', Boolean(state.settledOpen || state.trashOpen));
        if (state.settledOpen) {
            renderSettledList();
        } else if (state.trashOpen) {
            renderTrashList();
        } else {
            const drawer = $('tchat-settled-drawer');
            if (drawer) drawer.innerHTML = '';
        }
    }

    function renderTrashList() {
        const drawer = $('tchat-settled-drawer');
        if (!drawer) return;
        if (state.trashLoading) {
            drawer.innerHTML = `<div class="tchat-settled-empty">Loading trash…</div>`;
            return;
        }
        const items = Array.isArray(state.trashChats) ? state.trashChats : [];
        const headHtml = `
            <div class="tchat-trash-head">
                <span>${items.length} in trash</span>
                <button type="button" class="tchat-empty-trash-btn" id="tchat-empty-trash-btn" ${items.length ? '' : 'disabled'}>Empty Trash</button>
            </div>`;
        if (!items.length) {
            drawer.innerHTML = headHtml + `<div class="tchat-settled-empty">Trash is empty</div>`;
            return;
        }
        drawer.innerHTML = headHtml + items.map(c => {
            const active = state.activeChat && state.activeChat.id === c.id ? 'active' : '';
            const badgeCls = c.provider || 'gemini';
            const badgeIcon = providerIconHtml(c.provider);
            return `
                <div class="tchat-thread-item trashed ${active}" data-trash-chat-id="${escHtml(c.id)}" title="${escHtml(c.title)}">
                    <div class="tchat-thread-name">
                        <span class="tchat-trashed-icon" title="In Trash">${TRASH_ICON_SVG}</span>
                        <span class="tchat-thread-name-text">${escHtml(c.title)}</span>
                    </div>
                    <div class="tchat-thread-meta">
                        <span class="tchat-badge ${badgeCls}">${badgeIcon}</span>
                        <span class="tchat-thread-meta-info">${c.message_count || 0} msgs</span>
                        <span class="tchat-thread-meta-time">${escHtml(formatTime(c.trashed_at || c.updated_at))}</span>
                        <div class="tchat-thread-actions">
                            <button class="tchat-thread-act-btn restore" type="button" title="Restore thread" aria-label="Restore thread" data-trestore-id="${escHtml(c.id)}">${RESTORE_ICON_SVG}</button>
                            <button class="tchat-thread-act-btn del" type="button" title="Delete permanently" aria-label="Delete permanently" data-tpdel-id="${escHtml(c.id)}">${TRASH_ICON_SVG}</button>
                        </div>
                    </div>
                </div>`;
        }).join('');

        drawer.querySelector('#tchat-empty-trash-btn')?.addEventListener('click', emptyTrash);
        drawer.querySelectorAll('.tchat-thread-item.trashed').forEach(node => {
            node.onclick = () => openChatThread(node.dataset.trashChatId);
            node.oncontextmenu = (e) => {
                const obj = items.find(c => c.id === node.dataset.trashChatId);
                if (!obj) return;
                e.preventDefault();
                e.stopPropagation();
                openThreadContextMenu(obj, e);
            };
        });
        drawer.querySelectorAll('[data-trestore-id]').forEach(btn => {
            btn.onclick = (e) => restoreTrashedChat(btn.dataset.trestoreId, e);
        });
        drawer.querySelectorAll('[data-tpdel-id]').forEach(btn => {
            btn.onclick = (e) => permanentlyDeleteChat(btn.dataset.tpdelId, e);
        });
    }

    async function loadTrashThreads() {
        if (!state.project) return;
        const targetProject = state.project;
        state.trashLoading = true;
        renderTrashList();
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(targetProject)}/threads/trash`, { cache: 'no-store' });
            if (!res.ok) throw new Error('Could not load trash');
            const data = await res.json();
            if (state.project !== targetProject || !state.trashOpen) return;
            state.trashChats = data.chats || [];
            state.trashCount = Number(data.trash_count ?? state.trashChats.length) || 0;
        } catch (_) {
            if (state.project === targetProject) state.trashChats = [];
        } finally {
            if (state.project === targetProject) {
                state.trashLoading = false;
                renderSettledDock();
            }
        }
    }

    async function toggleTrashDrawer() {
        state.trashOpen = !state.trashOpen;
        if (state.trashOpen) {
            state.settledOpen = false;
            state.settledChats = null;
            state.settledLoading = false;
            renderSettledDock();
            await loadTrashThreads();
        } else {
            state.trashChats = null;
            state.trashLoading = false;
            renderSettledDock();
        }
    }

    async function restoreTrashedChat(chatId, ev) {
        if (ev) ev.stopPropagation();
        if (!state.project || !chatId) return;
        try {
            const res = await fetch(
                `/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(chatId)}/restore`,
                { method: 'POST' }
            );
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not restore thread');
            state.chats = data.chats || [];
            state.trashCount = Number(data.trash_count) || 0;
            state.settledCount = Number(data.settled_count) || state.settledCount;
            if (state.activeChat?.id === chatId) state.activeChat.trashed = false;
            renderThreadList();
            if (state.trashOpen) await loadTrashThreads();
            else renderSettledDock();
            showChatToast(`Restored "${(data.chat?.title || 'chat').slice(0, 34)}"`);
        } catch (err) {
            showChatToast(err.message || 'Could not restore thread');
        }
    }

    async function permanentlyDeleteChat(chatId, ev) {
        if (ev) ev.stopPropagation();
        if (!state.project || !chatId) return;
        const confirmed = await showConfirmDialog(
            'Delete Permanently',
            'Permanently delete this conversation? This cannot be undone.',
            'Delete',
            'Cancel'
        );
        if (!confirmed) return;
        const res = await fetch(
            `/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(chatId)}?permanent=1`,
            { method: 'DELETE' }
        );
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        if (typeof data.trash_count === 'number') state.trashCount = data.trash_count;
        if (typeof data.settled_count === 'number') state.settledCount = data.settled_count;
        removeComposerDraft(state.project, chatId);
        if (state.activeChat?.id === chatId) {
            state.activeChat = null;
            renderActiveChat();
        }
        if (state.trashOpen) await loadTrashThreads();
        else renderSettledDock();
        showChatToast('Deleted permanently');
    }

    async function emptyTrash() {
        if (!state.project) return;
        const count = Number(state.trashCount) || (Array.isArray(state.trashChats) ? state.trashChats.length : 0);
        if (!count) return;
        const confirmed = await showConfirmDialog(
            'Empty Trash',
            `Permanently delete all ${count} trashed conversation${count === 1 ? '' : 's'}? This cannot be undone.`,
            'Empty Trash',
            'Cancel'
        );
        if (!confirmed) return;
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/trash/empty`, { method: 'DELETE' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not empty trash');
            state.trashCount = 0;
            state.trashChats = [];
            if (state.activeChat?.trashed) {
                state.activeChat = null;
                renderActiveChat();
            }
            renderSettledDock();
            showChatToast(`Emptied Trash (${Number(data.removed) || count} removed)`);
        } catch (err) {
            showChatToast(err.message || 'Could not empty trash');
        }
    }

    function renderSettledList() {
        const drawer = $('tchat-settled-drawer');
        if (!drawer) return;
        if (state.settledLoading) {
            drawer.innerHTML = `<div class="tchat-settled-empty">Loading settled threads…</div>`;
            return;
        }
        const items = Array.isArray(state.settledChats) ? state.settledChats : [];
        if (!items.length) {
            drawer.innerHTML = `<div class="tchat-settled-empty">No settled threads yet</div>`;
            return;
        }
        drawer.innerHTML = items.map(c => {
            const active = state.activeChat && state.activeChat.id === c.id ? 'active' : '';
            const badgeCls = c.provider || 'gemini';
            const badgeIcon = providerIconHtml(c.provider);
            return `
                <div class="tchat-thread-item settled ${active}" data-settled-chat-id="${escHtml(c.id)}" title="${escHtml(c.title)}">
                    <div class="tchat-thread-name">
                        <span class="tchat-settled-check-icon" title="Settled">${SETTLE_ICON_SVG}</span>
                        <span class="tchat-thread-name-text">${escHtml(c.title)}</span>
                    </div>
                    <div class="tchat-thread-meta">
                        <span class="tchat-badge ${badgeCls}">${badgeIcon}</span>
                        <span class="tchat-thread-meta-info">${c.message_count || 0} msgs</span>
                        <span class="tchat-thread-meta-time">${escHtml(formatTime(c.settled_at || c.updated_at))}</span>
                        <div class="tchat-thread-actions">
                            <button class="tchat-thread-act-btn restore" type="button" title="Restore to active threads" aria-label="Restore thread" data-restore-id="${escHtml(c.id)}">${RESTORE_ICON_SVG}</button>
                            <button class="tchat-thread-act-btn del" type="button" title="Delete settled chat" aria-label="Delete settled chat" data-sdel-id="${escHtml(c.id)}">${TRASH_ICON_SVG}</button>
                        </div>
                    </div>
                </div>`;
        }).join('');

        drawer.querySelectorAll('.tchat-thread-item.settled').forEach(node => {
            node.onclick = () => openChatThread(node.dataset.settledChatId);
            node.oncontextmenu = (e) => {
                const obj = items.find(c => c.id === node.dataset.settledChatId);
                if (!obj) return;
                e.preventDefault();
                e.stopPropagation();
                openThreadContextMenu(obj, e);
            };
        });
        drawer.querySelectorAll('[data-restore-id]').forEach(btn => {
            btn.onclick = (e) => settleChatThread(btn.dataset.restoreId, false, e);
        });
        drawer.querySelectorAll('[data-sdel-id]').forEach(btn => {
            btn.onclick = (e) => deleteChatThread(btn.dataset.sdelId, e);
        });
    }

    async function loadSettledThreads() {
        if (!state.project) return;
        const targetProject = state.project;
        state.settledLoading = true;
        renderSettledList();
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(targetProject)}/threads/settled`, { cache: 'no-store' });
            if (!res.ok) throw new Error('Could not load settled threads');
            const data = await res.json();
            if (state.project !== targetProject || !state.settledOpen) return;
            state.settledChats = data.chats || [];
            state.settledCount = Number(data.settled_count ?? state.settledChats.length) || 0;
        } catch (_) {
            if (state.project === targetProject) state.settledChats = [];
        } finally {
            if (state.project === targetProject) {
                state.settledLoading = false;
                renderSettledDock();
            }
        }
    }

    function closeSettledAndTrashDrawers() {
        if (!state.settledOpen && !state.trashOpen) return;
        state.settledOpen = false;
        state.trashOpen = false;
        state.settledChats = null;
        state.settledLoading = false;
        state.trashChats = null;
        state.trashLoading = false;
        renderSettledDock();
    }

    async function toggleSettledDrawer() {
        state.settledOpen = !state.settledOpen;
        if (state.settledOpen) {
            state.trashOpen = false;
            state.trashChats = null;
            state.trashLoading = false;
            renderSettledDock();
            await loadSettledThreads();
        } else {
            // Release loaded settled list from memory & DOM immediately when collapsed
            state.settledChats = null;
            state.settledLoading = false;
            renderSettledDock();
        }
    }

    async function settleChatThread(chatId, settled, ev) {
        if (ev) ev.stopPropagation();
        if (!state.project || !chatId) return;
        try {
            const res = await fetch(
                `/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(chatId)}/settle`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ settled: Boolean(settled) }),
                }
            );
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not update thread status');
            state.settledCount = Number(data.settled_count) || 0;
            state.chats = data.chats || [];
            renderThreadList();

            if (settled) {
                removeComposerDraft(state.project, chatId);
                if (state.activeChat?.id === chatId) {
                    state.activeChat = null;
                    const next = state.chats[0];
                    if (next) {
                        await openChatThread(next.id);
                    } else {
                        setComposerDraftContext(state.project, null);
                        clearComposerEditor();
                        renderActiveChat();
                    }
                }
                showChatToast(`Settled "${(data.chat?.title || 'chat').slice(0, 34)}"`);
            } else {
                if (state.activeChat?.id === chatId) state.activeChat.settled = false;
                showChatToast(`Restored "${(data.chat?.title || 'chat').slice(0, 34)}"`);
            }

            if (state.settledOpen) {
                await loadSettledThreads();
            } else {
                renderSettledDock();
            }
        } catch (err) {
            showChatToast(err.message || 'Could not settle thread');
        }
    }

    async function patchActiveChat(updates) {
        if (!state.project || !state.activeChat) return;
        Object.assign(state.activeChat, updates);
        const listItem = state.chats.find(c => c.id === state.activeChat.id);
        if (listItem) {
            Object.assign(listItem, updates);
            if (updates.model !== undefined) {
                listItem.provider = providerForModelId(updates.model);
            }
            renderThreadList();
        }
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

    async function renameChatThread(chatId, ev) {
        if (ev) ev.stopPropagation();
        if (!state.project || !chatId) return;
        const target = state.chats.find(c => c.id === chatId) || (state.activeChat?.id === chatId ? state.activeChat : null);
        const current = target?.title || 'New chat';
        const next = prompt('Rename conversation:', current);
        if (next === null) return;
        const trimmed = next.trim();
        if (!trimmed || trimmed === current) return;
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(chatId)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ title: trimmed }),
            });
            if (!res.ok) return;
            if (state.activeChat && state.activeChat.id === chatId) {
                state.activeChat.title = trimmed;
                const titleEl = $('tchat-active-title');
                if (titleEl) titleEl.textContent = trimmed;
            }
            await refreshThreadListOnly();
        } catch (_) {}
    }

    async function regenerateChatTitle(chatId, ev) {
        if (ev) ev.stopPropagation();
        if (!state.project || !chatId) return;
        const button = ev?.currentTarget;
        if (button?.disabled) return;
        if (button) { button.disabled = true; button.classList.add('busy'); }
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(chatId)}/regenerate-title`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model: state.titleModel || undefined }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not regenerate chat title.');
            if (state.activeChat?.id === chatId) {
                state.activeChat.title = data.title;
                const titleEl = $('tchat-active-title');
                if (titleEl) titleEl.textContent = data.title;
            }
            await refreshThreadListOnly();
        } catch (err) {
            window.alert(err.message || 'Could not regenerate chat title.');
        } finally {
            if (button) { button.disabled = false; button.classList.remove('busy'); }
        }
    }

    function openLightbox(src, alt) {
        const box = $('tchat-lightbox');
        const img = $('tchat-lightbox-img');
        if (!box || !img || !src) return;
        img.src = src;
        img.alt = alt || 'Image preview';
        box.classList.add('show');
    }

    function formatConversationMarkdown() {
        if (!state.activeChat) return '';
        const chat = state.activeChat;
        const lines = [
            `# ${chat.title || 'Conversation'}`,
            `Project: ${state.project || ''}  |  Model: ${chat.model || ''}  |  Updated: ${chat.updated_at || ''}`,
            '',
        ];
        if (chat.summary) {
            lines.push('## Summary', '', chat.summary, '');
        }
        for (const m of (chat.messages || [])) {
            if (m.role === 'user') {
                lines.push('## User', '');
                const refs = [];
                (m.attachments || []).forEach(a => refs.push(a.name || 'attachment'));
                (m.skills || []).forEach(s => refs.push(`$${s}`));
                if (refs.length) lines.push(`_Attachments: ${refs.join(', ')}_`, '');
                if (m.content) lines.push(m.content, '');
            } else {
                const who = m.model ? `Assistant (${m.model})` : 'Assistant';
                lines.push(`## ${who}`, '');
                if ((m.tool_calls || []).length) {
                    for (const tc of m.tool_calls) {
                        lines.push(`<details><summary>Tool: \`${tc.name || 'tool'}\` (${tc.status || 'done'})</summary>`, '');
                        if (tc.args) lines.push('```json', JSON.stringify(tc.args, null, 2), '```');
                        if (tc.result) lines.push('```', String(tc.result).slice(0, 4000), '```');
                        lines.push('</details>', '');
                    }
                }
                if (m.content) lines.push(m.content, '');
                if (m.error) lines.push(`> Error: ${m.error}`, '');
            }
        }
        return lines.join('\n').trim() + '\n';
    }

    let _chatToastTimer = null;
    function showChatToast(message, opts = null) {
        let el = $('tchat-toast');
        if (!el) {
            el = document.createElement('div');
            el.id = 'tchat-toast';
            el.className = 'tchat-toast';
            el.setAttribute('role', 'status');
            el.setAttribute('aria-live', 'polite');
            document.body.appendChild(el);
        }
        el.innerHTML = '';
        const msgSpan = document.createElement('span');
        msgSpan.textContent = String(message || '');
        el.appendChild(msgSpan);
        if (opts && opts.actionLabel && typeof opts.onAction === 'function') {
            const actBtn = document.createElement('button');
            actBtn.type = 'button';
            actBtn.className = 'tchat-toast-btn';
            actBtn.textContent = String(opts.actionLabel);
            actBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                el.classList.remove('show');
                opts.onAction();
            });
            el.appendChild(actBtn);
        }
        el.classList.add('show');
        clearTimeout(_chatToastTimer);
        const dur = Number(opts?.duration) > 0 ? Number(opts.duration) : (opts?.actionLabel ? 4200 : 2200);
        _chatToastTimer = setTimeout(() => el.classList.remove('show'), dur);
    }

    async function writeTextToClipboard(text) {
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
                return true;
            }
        } catch (_) {}
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            return ok;
        } catch (_) {
            return false;
        }
    }

    function getCopiedThreadMeta() {
        try {
            const raw = localStorage.getItem(THREAD_COPY_STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (parsed && parsed.project && parsed.chat_id) return parsed;
        } catch (_) {}
        return null;
    }

    async function copyThreadReference(thread) {
        if (!thread || !thread.id || !state.project) return;
        const meta = {
            project: state.project,
            chat_id: thread.id,
            title: String(thread.title || 'Untitled chat'),
            message_count: Number(thread.message_count) || 0,
            provider: thread.provider || providerForModelId(thread.model),
            copied_at: Date.now(),
        };
        try { localStorage.setItem(THREAD_COPY_STORAGE_KEY, JSON.stringify(meta)); } catch (_) {}
        const token = `tui-thread://${encodeURIComponent(meta.project)}/${meta.chat_id}`;
        await writeTextToClipboard(token);
        showChatToast(`Copied "${meta.title.slice(0, 38)}" — press Ctrl+V in any chat`);
    }

    async function copyThreadAsMarkdown(thread) {
        if (!thread || !thread.id || !state.project) return;
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(thread.id)}`, { cache: 'no-store' });
            if (!res.ok) throw new Error('Could not load thread');
            const data = await res.json();
            const chat = data.chat;
            if (!chat) return;
            const lines = [
                `# ${chat.title || 'Conversation'}`,
                `Project: ${state.project}  |  Model: ${chat.model || ''}  |  Updated: ${chat.updated_at || ''}`,
                '',
            ];
            if (chat.summary) lines.push('## Summary', '', chat.summary, '');
            for (const m of (chat.messages || [])) {
                lines.push(m.role === 'user' ? '## User' : `## Assistant (${m.model || 'assistant'})`, '');
                if (m.content) lines.push(m.content, '');
            }
            const ok = await writeTextToClipboard(lines.join('\n').trim() + '\n');
            if (ok) showChatToast(`Copied Markdown for "${(chat.title || 'chat').slice(0, 36)}"`);
        } catch (_) {
            showChatToast('Could not copy thread Markdown');
        }
    }

    function attachThreadReference(ref) {
        const refProj = String(ref?.project || state.project || '').trim();
        const refId = String(ref?.chat_id || '').trim();
        if (!refProj || !refId) return false;
        if (state.activeChat && refProj.toLowerCase() === String(state.project || '').toLowerCase() && refId === state.activeChat.id) {
            showChatToast('Cannot reference the active thread itself');
            return false;
        }
        if (state.referencedThreads.some(t => t.project.toLowerCase() === refProj.toLowerCase() && t.chat_id === refId)) {
            showChatToast('Thread is already attached');
            return false;
        }
        const saved = getCopiedThreadMeta();
        const localMatch = (refProj.toLowerCase() === String(state.project || '').toLowerCase())
            ? state.chats.find(c => c.id === refId)
            : null;
        const metaMatch = (saved && saved.project.toLowerCase() === refProj.toLowerCase() && saved.chat_id === refId)
            ? saved
            : null;
        const entry = {
            project: refProj,
            chat_id: refId,
            title: String(ref.title || localMatch?.title || metaMatch?.title || refId),
            message_count: Number(ref.message_count ?? localMatch?.message_count ?? metaMatch?.message_count) || 0,
        };
        state.referencedThreads.push(entry);
        renderAttachmentChips();

        if (!localMatch && !metaMatch && !ref.title) {
            fetch(`/api/chat/projects/${encodeURIComponent(refProj)}/threads/${encodeURIComponent(refId)}`, { cache: 'no-store' })
                .then(r => r.ok ? r.json() : null)
                .then(data => {
                    if (!data?.chat) return;
                    entry.title = String(data.chat.title || entry.title);
                    entry.message_count = Array.isArray(data.chat.messages) ? data.chat.messages.length : entry.message_count;
                    renderAttachmentChips();
                })
                .catch(() => {});
        }
        return true;
    }

    async function pasteCopiedThreadInto(targetThread) {
        const copied = getCopiedThreadMeta();
        if (!copied) return;
        if (targetThread?.id && (!state.activeChat || state.activeChat.id !== targetThread.id)) {
            await openChatThread(targetThread.id);
        }
        if (attachThreadReference(copied)) {
            showChatToast(`Attached "${copied.title.slice(0, 34)}"`);
            $('tchat-input')?.focus();
        }
    }

    async function openReferencedThread(refProject, refChatId) {
        if (!refChatId) return;
        const targetProj = String(refProject || state.project || '').trim();
        if (!targetProj) return;
        if (targetProj.toLowerCase() === String(state.project || '').toLowerCase()) {
            await openChatThread(refChatId);
            return;
        }
        try { localStorage.setItem('tui-chat-last-' + targetProj, refChatId); } catch (_) {}
        if (typeof selectProject === 'function') {
            selectProject(targetProj);
        } else {
            await syncChatProject(targetProj);
        }
    }

    function closeThreadContextMenu() {
        const menu = $('tchat-thread-ctx-menu');
        if (menu) menu.classList.remove('show');
    }

    function openThreadContextMenu(thread, ev) {
        if (!thread) return;
        closeDropdown();
        let menu = $('tchat-thread-ctx-menu');
        if (!menu) {
            menu = document.createElement('div');
            menu.id = 'tchat-thread-ctx-menu';
            menu.className = 'tchat-ctx-menu';
            menu.setAttribute('role', 'menu');
            document.body.appendChild(menu);
        }
        const locked = Boolean(thread.order_locked);
        const needsDebug = Boolean(thread.needs_debug);
        const isSettled = Boolean(thread.settled);
        const isTrashed = Boolean(thread.trashed);
        const copied = getCopiedThreadMeta();
        const canPasteCopied = Boolean(
            !isTrashed && copied && !(copied.project.toLowerCase() === String(state.project || '').toLowerCase() && copied.chat_id === thread.id)
        );
        const pasteLabel = canPasteCopied
            ? `Paste "${escHtml(String(copied.title || 'thread').slice(0, 22))}"`
            : '';

        if (isTrashed) {
            menu.innerHTML = `
                <div class="tchat-ctx-head" title="${escHtml(thread.title || '')}">${escHtml(thread.title || 'Untitled chat')}</div>
                <button type="button" class="tchat-ctx-item accent" data-ctx-act="trash-restore" style="color:#7dd3fc;">
                    ${RESTORE_ICON_SVG}<span>Restore thread</span>
                </button>
                <button type="button" class="tchat-ctx-item accent" data-ctx-act="copy-ref">
                    ${THREAD_REF_ICON_SVG}<span>Copy thread ref</span><span class="tchat-ctx-hint">AI</span>
                </button>
                <button type="button" class="tchat-ctx-item" data-ctx-act="copy-md">
                    ${COPY_ICON_SVG}<span>Copy as Markdown</span>
                </button>
                <div class="tchat-ctx-sep"></div>
                <button type="button" class="tchat-ctx-item danger" data-ctx-act="trash-delete">
                    ${TRASH_ICON_SVG}<span>Delete permanently</span>
                </button>`;
        } else {
            menu.innerHTML = `
                <div class="tchat-ctx-head" title="${escHtml(thread.title || '')}">${escHtml(thread.title || 'Untitled chat')}</div>
                <button type="button" class="tchat-ctx-item accent" data-ctx-act="settle" style="color:${isSettled ? '#7dd3fc' : '#6ee7b7'};">
                    ${isSettled ? RESTORE_ICON_SVG : SETTLE_ICON_SVG}<span>${isSettled ? 'Restore thread' : 'Settle thread'}</span>
                </button>
                <button type="button" class="tchat-ctx-item accent" data-ctx-act="copy-ref">
                    ${THREAD_REF_ICON_SVG}<span>Copy thread ref</span><span class="tchat-ctx-hint">AI</span>
                </button>
                ${canPasteCopied ? `
                <button type="button" class="tchat-ctx-item accent" data-ctx-act="paste-ref">
                    ${PASTE_ICON_SVG}<span>${pasteLabel}</span>
                </button>` : ''}
                <button type="button" class="tchat-ctx-item" data-ctx-act="copy-md">
                    ${COPY_ICON_SVG}<span>Copy as Markdown</span>
                </button>
                <div class="tchat-ctx-sep"></div>
                ${!isSettled ? `
                <button type="button" class="tchat-ctx-item" data-ctx-act="lock">
                    ${LOCK_ICON_SVG}<span>${locked ? 'Unlock position' : 'Lock position'}</span>
                </button>
                <button type="button" class="tchat-ctx-item" data-ctx-act="debug">
                    ${DEBUG_ICON_SVG}<span>${needsDebug ? 'Clear bug fix flag' : 'Mark for bug fixing'}</span>
                </button>` : ''}
                <button type="button" class="tchat-ctx-item" data-ctx-act="fork">
                    ${FORK_ICON_SVG}<span>Fork chat</span>
                </button>
                <button type="button" class="tchat-ctx-item" data-ctx-act="rename">
                    ${EDIT_ICON_SVG}<span>Rename</span>
                </button>
                <button type="button" class="tchat-ctx-item" data-ctx-act="regen-title">
                    ${RETRY_ICON_SVG}<span>Regenerate title</span>
                </button>
                <div class="tchat-ctx-sep"></div>
                <button type="button" class="tchat-ctx-item danger" data-ctx-act="delete">
                    ${TRASH_ICON_SVG}<span>Move to Trash</span>
                </button>`;
        }

        menu.querySelectorAll('[data-ctx-act]').forEach(btn => {
            btn.onclick = async (clickEv) => {
                clickEv.stopPropagation();
                const act = btn.dataset.ctxAct;
                closeThreadContextMenu();
                if (act === 'trash-restore') await restoreTrashedChat(thread.id);
                else if (act === 'trash-delete') await permanentlyDeleteChat(thread.id);
                else if (act === 'settle') await settleChatThread(thread.id, !isSettled);
                else if (act === 'copy-ref') await copyThreadReference(thread);
                else if (act === 'paste-ref') await pasteCopiedThreadInto(thread);
                else if (act === 'copy-md') await copyThreadAsMarkdown(thread);
                else if (act === 'lock') await toggleThreadOrderLock(thread.id);
                else if (act === 'debug') await toggleThreadDebugFlag(thread.id);
                else if (act === 'fork') await forkChatThread(thread.id, null);
                else if (act === 'rename') await renameChatThread(thread.id);
                else if (act === 'regen-title') await regenerateChatTitle(thread.id);
                else if (act === 'delete') await deleteChatThread(thread.id);
            };
        });

        menu.classList.add('show');
        const mw = menu.offsetWidth || 226;
        const mh = menu.offsetHeight || 280;
        const left = Math.min(window.innerWidth - mw - 10, Math.max(8, ev.clientX));
        const top = Math.min(window.innerHeight - mh - 10, Math.max(8, ev.clientY));
        menu.style.left = left + 'px';
        menu.style.top = top + 'px';
    }

    async function copyConversation() {
        const md = formatConversationMarkdown();
        if (!md) return;
        const btn = $('tchat-copy-chat-btn');
        try {
            await navigator.clipboard.writeText(md);
            if (btn) {
                const origHtml = btn.innerHTML;
                btn.innerHTML = CHECK_ICON_SVG;
                btn.style.color = '#34d399';
                setTimeout(() => { btn.innerHTML = origHtml; btn.style.color = ''; }, 1500);
            }
        } catch (_) {
            alert('Could not copy to clipboard.');
        }
    }

    function renderThreadList() {
        const el = $('tchat-thread-list');
        if (!el) return;
        if (!el.dataset.dragBound) {
            el.dataset.dragBound = 'true';
            el.addEventListener('scroll', () => {
                closeThreadContextMenu();
                if (state.chatsHasMore && !state.chatsLoadingMore) {
                    if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
                        loadMoreThreads();
                    }
                }
            }, { passive: true });
            el.addEventListener('click', (e) => {
                if (e.target.closest('.tchat-load-more-btn')) { loadMoreThreads(); return; }
                const settleBtn = e.target.closest('[data-settle-id]');
                if (settleBtn) { settleChatThread(settleBtn.dataset.settleId, true, e); return; }
                const lockBtn = e.target.closest('[data-lock-id]');
                if (lockBtn) { toggleThreadOrderLock(lockBtn.dataset.lockId, e); return; }
                const debugBtn = e.target.closest('[data-debug-id]');
                if (debugBtn) { toggleThreadDebugFlag(debugBtn.dataset.debugId, e); return; }
                const forkBtn = e.target.closest('[data-fork-id]');
                if (forkBtn) { forkChatThread(forkBtn.dataset.forkId, null, e); return; }
                const renBtn = e.target.closest('[data-ren-id]');
                if (renBtn) { renameChatThread(renBtn.dataset.renId, e); return; }
                const titleBtn = e.target.closest('[data-title-id]');
                if (titleBtn) { regenerateChatTitle(titleBtn.dataset.titleId, e); return; }
                const delBtn = e.target.closest('[data-del-id]');
                if (delBtn) { deleteChatThread(delBtn.dataset.delId, e); return; }
                const ackBtn = e.target.closest('[data-ack-run-id]');
                if (ackBtn) { dismissRecentRun(ackBtn.dataset.ackRunId, e); return; }
                const node = e.target.closest('.tchat-thread-item');
                if (node) {
                    if (Date.now() < state.threadDragSuppressClickUntil) return;
                    openChatThread(node.dataset.chatId);
                }
            });
            el.addEventListener('contextmenu', (e) => {
                const node = e.target.closest('.tchat-thread-item');
                if (!node) return;
                const threadObj = state.chats.find(c => c.id === node.dataset.chatId);
                if (!threadObj) return;
                e.preventDefault();
                e.stopPropagation();
                openThreadContextMenu(threadObj, e);
            });
            el.addEventListener('dragstart', (e) => {
                const node = e.target.closest('.tchat-thread-item');
                if (!node || state.threadSearch.trim() || e.target.closest('.tchat-thread-actions')) {
                    e.preventDefault();
                    return;
                }
                e.stopPropagation();
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', node.dataset.chatId);
                setTimeout(() => node.classList.add('dragging'), 0);
            });
            el.addEventListener('dragend', async (e) => {
                const node = e.target.closest('.tchat-thread-item');
                if (!node) return;
                node.classList.remove('dragging');
                state.threadDragSuppressClickUntil = Date.now() + 400;
                await saveThreadOrder(el);
            });
            el.addEventListener('dragover', (e) => {
                const dragging = el.querySelector('.tchat-thread-item.dragging');
                if (!dragging) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const after = getDragAfterThreadElement(el, e.clientY);
                if (after) el.insertBefore(dragging, after);
                else el.appendChild(dragging);
            });
            el.addEventListener('drop', (e) => {
                if (el.querySelector('.tchat-thread-item.dragging')) e.preventDefault();
            });
        }
        const clearBtn = $('tchat-thread-search-clear');
        if (clearBtn) clearBtn.hidden = !state.threadSearch;
        const canReorder = !state.threadSearch.trim();
        if (!state.chats.length) {
            el.innerHTML = state.threadSearch.trim()
                ? `<div class="tchat-thread-empty">No matching chats</div>`
                : '';
            return;
        }
        const currentProjKey = String(state.project || '').toLowerCase();
        const runningByChatId = new Map();
        const recentByChatId = new Map();
        getMergedRunningAgents().forEach(r => {
            if (String(r.project || '').toLowerCase() === currentProjKey && r.chat_id) {
                runningByChatId.set(r.chat_id, r);
            }
        });
        (state.recentRuns || []).forEach(r => {
            if (!r || !r.chat_id || runningByChatId.has(r.chat_id)) return;
            if (String(r.project || '').toLowerCase() === currentProjKey && !recentByChatId.has(r.chat_id)) {
                recentByChatId.set(r.chat_id, r);
            }
        });
        el.innerHTML = state.chats.map(c => {
            const active = state.activeChat && state.activeChat.id === c.id ? 'active' : '';
            const locked = Boolean(c.order_locked);
            const needsDebug = Boolean(c.needs_debug);
            const isFork = Boolean(c.is_fork || c.forked_from?.chat_id);
            const runInfo = runningByChatId.get(c.id) || null;
            // Once /api/chat/runs has responded at least once, rely on live merged runs
            // so a stale c.is_running flag in state.chats can never leave a spinner stuck.
            const isRunning = Boolean(runInfo || (!state.hasPolledRuns && c.is_running));
            const isWaitingApproval = Boolean(runInfo?.waiting_approval);
            const recentInfo = !isRunning ? (recentByChatId.get(c.id) || null) : null;
            const recentStatus = recentInfo ? (recentInfo.status === 'error' ? 'error' : (recentInfo.status === 'stopped' ? 'stopped' : 'completed')) : '';
            const badgeCls = c.provider || 'gemini';
            const badgeIcon = providerIconHtml(c.provider);
            const forkTitle = c.forked_from?.title
                ? `Forked from ${c.forked_from.title}`
                : 'Forked conversation';
            const forkBadge = isFork
                ? `<span class="tchat-thread-fork-icon" title="${escHtml(forkTitle)}" aria-label="${escHtml(forkTitle)}">${FORK_ICON_SVG}</span>`
                : '';
            const lockBadge = locked
                ? `<span class="tchat-thread-lock-icon" title="Position locked" aria-label="Position locked">${LOCK_ICON_SVG}</span>`
                : '';
            const debugBadge = needsDebug
                ? `<span class="tchat-thread-debug-icon" data-testid="chat-debug-flag" title="Marked for bug fixing" aria-label="Marked for bug fixing">${DEBUG_ICON_SVG}</span>`
                : '';
            const runningBadge = isRunning
                ? (isWaitingApproval
                    ? `<span class="tchat-thread-running-icon approval" title="Waiting for approval" aria-label="Waiting for approval">${toolStatusIconSvg('waiting_approval')}</span>`
                    : `<span class="tchat-thread-running-icon" title="${escHtml(runInfo?.status_text || 'Running…')}" aria-label="Running">${toolStatusIconSvg('running')}</span>`)
                : (recentInfo
                    ? `<button type="button" class="tchat-thread-running-icon ${recentStatus}" data-ack-run-id="${escHtml(recentInfo.run_id)}" title="${escHtml(recentInfo.status_text || 'Completed')} — click checkmark to dismiss" aria-label="Dismiss ${escHtml(recentInfo.status_text || 'completed')}">${recentStatus === 'error' ? toolStatusIconSvg('error') : CHECK_ICON_SVG}</button>`
                    : '');
            return `
                <div class="tchat-thread-item ${active} ${isFork ? 'is-forked' : ''} ${locked ? 'order-locked' : ''} ${needsDebug ? 'needs-debug' : ''} ${isRunning ? 'is-running' : ''} ${isWaitingApproval ? 'needs-approval' : ''} ${recentStatus === 'completed' ? 'is-completed' : ''} ${recentStatus === 'error' ? 'is-error' : ''}" data-testid="chat-thread-card" data-chat-id="${escHtml(c.id)}" ${canReorder ? 'draggable="true" title="Drag to reorder · click to open"' : ''}>
                    <div class="tchat-thread-name" title="${escHtml(c.title)}">${forkBadge}<span class="tchat-thread-name-text">${escHtml(c.title)}</span>${debugBadge}${lockBadge}${runningBadge}</div>
                    <div class="tchat-thread-meta">
                        <span class="tchat-badge ${badgeCls}">${badgeIcon}</span>
                        <span class="tchat-thread-meta-info">${c.message_count || 0} msgs</span>
                        <span class="tchat-thread-meta-time">${escHtml(formatTime(c.updated_at))}</span>
                        <div class="tchat-thread-actions">
                            <button class="tchat-thread-act-btn settle" type="button" title="Settle thread (move to archive)" aria-label="Settle thread" data-settle-id="${escHtml(c.id)}">${SETTLE_ICON_SVG}</button>
                            <button class="tchat-thread-act-btn ${locked ? 'locked' : ''}" type="button" title="${locked ? 'Unlock position' : 'Lock position'}" aria-label="${locked ? 'Unlock position' : 'Lock position'}" data-lock-id="${escHtml(c.id)}">${LOCK_ICON_SVG}</button>
                            <button class="tchat-thread-act-btn ${needsDebug ? 'debug-flagged' : ''}" type="button" title="${needsDebug ? 'Clear bug fixing flag' : 'Mark for bug fixing'}" aria-label="${needsDebug ? 'Clear bug fixing flag' : 'Mark for bug fixing'}" data-debug-id="${escHtml(c.id)}">${DEBUG_ICON_SVG}</button>
                            <button class="tchat-thread-act-btn" type="button" title="Fork chat" aria-label="Fork chat" data-fork-id="${escHtml(c.id)}">${FORK_ICON_SVG}</button>
                            <button class="tchat-thread-act-btn" type="button" title="Rename chat" aria-label="Rename chat" data-ren-id="${escHtml(c.id)}">${EDIT_ICON_SVG}</button>
                            <button class="tchat-thread-act-btn" type="button" title="Regenerate chat title" aria-label="Regenerate chat title" data-title-id="${escHtml(c.id)}">${RETRY_ICON_SVG}</button>
                            <button class="tchat-thread-act-btn del" type="button" title="Delete chat" aria-label="Delete chat" data-del-id="${escHtml(c.id)}">${TRASH_ICON_SVG}</button>
                        </div>
                    </div>
                </div>`;
        }).join('');

        if (state.chatsHasMore || state.chatsLoadingMore) {
            const remaining = Math.max(0, (state.chatsTotal || 0) - state.chats.length);
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'tchat-load-more-btn';
            btn.disabled = Boolean(state.chatsLoadingMore);
            btn.textContent = state.chatsLoadingMore
                ? 'Loading more…'
                : (remaining > 0 ? `Load more (${remaining} remaining)` : 'Load more');
            el.appendChild(btn);
        }
        renderSettledDock();
    }

    function renderModelSelect() {
        if (!state.selectedModel && state.models.length) {
            state.selectedModel = state.models[0].val;
        }
        updateComposerMeta();
        refreshOpenModelPicker();
    }

    function refreshOpenModelPicker() {
        if (state.openDropdown === 'model' && state.mpAnchor) {
            renderModelPickerMenu(state.mpAnchor, { preserveFocus: true });
        }
    }

    async function ensureActiveModelProviderEnabled() {
        const current = state.activeChat?.model || state.selectedModel;
        if (!current) return;
        const provider = providerForModelId(current);
        if (state.enabledProviders[provider] !== false) return;
        const fallback = state.models[0]?.val;
        if (!fallback) return;
        state.selectedModel = fallback;
        if (state.activeChat) {
            state.activeChat.model = fallback;
            await patchActiveChat({ model: fallback });
        } else {
            try { localStorage.setItem('tui-chat-last-model', fallback); } catch (_) {}
        }
        updateComposerMeta();
    }

    function selectModelById(modelId) {
        if (state.mpTarget === 'compareA') {
            cmp.modelA = modelId;
            try { localStorage.setItem('tui-chat-cmp-a', modelId); } catch (_) {}
            renderCompareHeader();
            return;
        }
        if (state.mpTarget === 'compareB') {
            cmp.modelB = modelId;
            try { localStorage.setItem('tui-chat-cmp-b', modelId); } catch (_) {}
            renderCompareHeader();
            return;
        }
        if (state.mpTarget === 'dialogueA') {
            dlg.modelA = modelId;
            try { localStorage.setItem('tui-chat-dlg-a', modelId); } catch (_) {}
            renderDialogueToolbar();
            return;
        }
        if (state.mpTarget === 'dialogueB') {
            dlg.modelB = modelId;
            try { localStorage.setItem('tui-chat-dlg-b', modelId); } catch (_) {}
            renderDialogueToolbar();
            return;
        }
        if (state.mpTarget === 'gameA') {
            game.modelA = modelId;
            try { localStorage.setItem('tui-chat-game-a', modelId); } catch (_) {}
            renderGameToolbar();
            return;
        }
        if (state.mpTarget === 'gameB') {
            game.modelB = modelId;
            try { localStorage.setItem('tui-chat-game-b', modelId); } catch (_) {}
            renderGameToolbar();
            return;
        }
        state.selectedModel = modelId;
        try { localStorage.setItem('tui-chat-last-model', modelId); } catch (_) {}
        if (state.activeChat) {
            patchActiveChat({ model: modelId });
        } else {
            updateComposerMeta();
        }
        const prov = providerForModelId(modelId);
        if (prov === 'codex' && !state.quota.codex?.accounts?.some(a => a.cached)) {
            loadAccountQuotas(false, 'codex');
        } else if (prov === 'kiro' && !state.quota.kiro?.accounts?.some(a => a.cached)) {
            loadAccountQuotas(false, 'kiro');
        }
    }

    function closeDropdown() {
        state.openDropdown = null;
        state.mpAnchor = null;
        state.mpTarget = 'chat';
        const dm = $('tchat-dropdown-menu');
        if (dm) { dm.classList.remove('show'); dm.innerHTML = ''; }
        const mp = $('tchat-model-picker-menu');
        if (mp) { mp.classList.remove('show'); mp.innerHTML = ''; }
        if (typeof closeSnippetsPopover === 'function') closeSnippetsPopover();
        if (typeof closeQuotaPopover === 'function') closeQuotaPopover();
    }

    function positionMenu(menu, anchor) {
        if (!menu || !anchor) return;
        const r = anchor.getBoundingClientRect();
        menu.classList.add('show');
        const mw = menu.offsetWidth || 260;
        const mh = menu.offsetHeight || 220;
        const left = Math.min(window.innerWidth - mw - 12, Math.max(12, r.right - mw));
        let top = r.top - mh - 8;
        if (top < 12) top = Math.max(12, r.bottom + 8);
        menu.style.left = left + 'px';
        menu.style.top = top + 'px';
    }

    function getOllamaLoadedEntry(modelValOrId) {
        if (!modelValOrId) return null;
        const raw = String(modelValOrId).replace(/^ollama:/i, '').trim().toLowerCase();
        if (!raw) return null;
        const list = Array.isArray(state.ollamaLoaded) ? state.ollamaLoaded : [];
        return list.find(item => {
            const name = String(item?.name || '').trim().toLowerCase();
            return name === raw || (!raw.includes(':') && name === `${raw}:latest`);
        }) || null;
    }

    let _lastFooterFitWidth = -1;
    let _footerFitRaf = null;

    function fitComposerFooterSingleLine(force = false) {
        const footer = document.querySelector('.tchat-composer-footer');
        if (!footer) return;
        const avail = footer.clientWidth;
        if (avail <= 0) return;
        if (!force && Math.abs(avail - _lastFooterFitWidth) < 1) return;
        _lastFooterFitWidth = avail;

        // Hide lowest-priority controls first so higher-priority ones fit on one line:
        // #tchat-send-btn > #tchat-live-mic-btn > #tchat-model-btn >
        // #tchat-mode-btn > #tchat-orchestrate-btn > #tchat-effort-btn > everything else
        const hideOrder = [
            'tchat-usage-pill',
            'tchat-tools-btn',
            'tchat-term-grab-btn',
            'tchat-snippets-btn',
            'tchat-open-chats-folder-btn',
            'tchat-attach-btn',
            'tchat-quota-btn',
            'tchat-ollama-eject-btn',
            'tchat-live-voice-btn',
            'tchat-effort-btn',
            'tchat-orchestrate-btn',
            'tchat-mode-btn',
            'tchat-model-btn',
            'tchat-live-mic-btn',
        ];

        footer.querySelectorAll('.tchat-footer-tight-hide').forEach(el => el.classList.remove('tchat-footer-tight-hide'));

        if (footer.scrollWidth <= avail + 1) return;

        for (const id of hideOrder) {
            const el = $(id);
            if (!el || el.hidden) continue;
            el.classList.add('tchat-footer-tight-hide');
            if (footer.scrollWidth <= avail + 1) return;
        }
    }

    function initComposerFooterFit() {
        const footer = document.querySelector('.tchat-composer-footer');
        if (!footer || footer.dataset.fitBound) return;
        footer.dataset.fitBound = '1';
        if (typeof ResizeObserver === 'function') {
            const ro = new ResizeObserver(() => {
                if (_footerFitRaf) cancelAnimationFrame(_footerFitRaf);
                _footerFitRaf = requestAnimationFrame(() => {
                    _footerFitRaf = null;
                    fitComposerFooterSingleLine(false);
                });
            });
            ro.observe(footer);
        }
        fitComposerFooterSingleLine(true);
    }

    function syncComposerEjectButton() {
        const btn = $('tchat-ollama-eject-btn');
        if (!btn) return;
        const selectedModel = state.activeChat?.model || state.selectedModel || '';
        const isOllama = providerForModelId(selectedModel) === 'ollama';
        const loaded = isOllama ? getOllamaLoadedEntry(selectedModel) : null;
        btn.hidden = !loaded;
        if (loaded) {
            const mem = loaded.size_vram || loaded.size || '';
            btn.title = `Eject ${loaded.name} from memory${mem ? ` (${mem})` : ''}`;
            btn.setAttribute('aria-label', btn.title);
        }
        fitComposerFooterSingleLine(true);
    }

    async function refreshOllamaLoaded() {
        if (state.enabledProviders?.ollama === false) return;
        try {
            const res = await fetch('/api/chat/ollama/loaded', { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            if (typeof data.running === 'boolean') state.ollamaRunning = data.running;
            if (typeof data.local === 'boolean') state.ollamaLocal = data.local;
            if (Array.isArray(data.loaded)) state.ollamaLoaded = data.loaded;
            syncComposerEjectButton();
            refreshOpenModelPicker();
        } catch (_) {}
    }

    async function startOllama(mode = 'app', ev) {
        if (ev) ev.stopPropagation();
        if (state.ollamaActionBusy) return;
        state.ollamaActionBusy = true;
        refreshOpenModelPicker();
        try {
            const res = await fetch('/api/chat/ollama/start', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ mode }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not start Ollama');
            state.ollamaRunning = Boolean(data.running);
            if (Array.isArray(data.loaded)) state.ollamaLoaded = data.loaded;
            if (data.running) {
                showChatToast(data.status === 'already_running' ? 'Ollama is already running' : `Ollama started (${data.mode || mode})`);
                await loadModels(true);
            } else {
                showChatToast('Ollama is starting… click Refresh in a moment');
                setTimeout(() => { refreshOllamaLoaded(); loadModels(true); }, 2500);
            }
        } catch (err) {
            showChatToast(err.message || 'Could not start Ollama');
        } finally {
            state.ollamaActionBusy = false;
            syncComposerEjectButton();
            refreshOpenModelPicker();
        }
    }

    async function killOllama(ev) {
        if (ev) ev.stopPropagation();
        if (state.ollamaActionBusy) return;
        state.ollamaActionBusy = true;
        refreshOpenModelPicker();
        try {
            const res = await fetch('/api/chat/ollama/kill', { method: 'POST' });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not kill Ollama');
            state.ollamaRunning = Boolean(data.running);
            state.ollamaLoaded = Array.isArray(data.loaded) ? data.loaded : [];
            if (!data.running) {
                state.ollamaModels = [];
                state.models = (state.models || []).filter(m => String(m?.provider || '').toLowerCase() !== 'ollama');
                renderModelSelect();
            }
            const killedList = Array.isArray(data.killed) ? data.killed : [];
            if (data.running) {
                showChatToast('Ollama is still responding — check Task Manager');
            } else if (killedList.length) {
                showChatToast(`Killed Ollama (${killedList.join(', ')})`);
            } else {
                showChatToast('Ollama was not running');
            }
        } catch (err) {
            showChatToast(err.message || 'Could not kill Ollama');
        } finally {
            state.ollamaActionBusy = false;
            syncComposerEjectButton();
            refreshOpenModelPicker();
        }
    }

    async function ejectOllamaModel(modelValOrAll, ev) {
        if (ev) ev.stopPropagation();
        const btn = ev?.currentTarget;
        if (btn?.disabled) return;
        const isAll = modelValOrAll === 'all';
        const payload = isAll ? { all: true } : { model: String(modelValOrAll || '') };
        if (btn) btn.disabled = true;
        try {
            const res = await fetch('/api/chat/ollama/eject', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not eject Ollama model');
            if (Array.isArray(data.loaded)) state.ollamaLoaded = data.loaded;
            syncComposerEjectButton();
            refreshOpenModelPicker();
            const ejected = Array.isArray(data.ejected) ? data.ejected : [];
            if (isAll) {
                showChatToast(ejected.length ? `Ejected ${ejected.length} Ollama model${ejected.length === 1 ? '' : 's'}` : 'No Ollama models loaded');
            } else {
                const label = ejected[0] || String(modelValOrAll || '').replace(/^ollama:/i, '');
                showChatToast(`Ejected ${label} from memory`);
            }
        } catch (err) {
            showChatToast(err.message || 'Could not eject Ollama model');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    function openModelDropdown(anchor, target = 'chat') {
        if (state.openDropdown === 'model' && state.mpTarget === target) { closeDropdown(); return; }
        suppressRendersBriefly(300); // pause renders during dropdown interaction
        closeDropdown();
        state.openDropdown = 'model';
        state.mpTarget = target;
        state.mpAnchor = anchor;
        state.mpKbIndex = 0;

        renderModelPickerMenu(anchor, { preserveFocus: false });
        if (!state.models.length && !state.modelsLoading) {
            loadModels(false);
        } else {
            refreshOllamaLoaded();
        }
    }

    function renderModelPickerMenu(anchor, opts = {}) {
        const menu = $('tchat-model-picker-menu');
        if (!menu) return;
        const prevInput = menu.querySelector('.tchat-mp-search-input');
        const prevQuery = prevInput ? prevInput.value : '';
        const wasInputFocused = Boolean(prevInput && document.activeElement === prevInput);
        const selStart = wasInputFocused ? prevInput.selectionStart : null;
        const selEnd = wasInputFocused ? prevInput.selectionEnd : null;
        menu.innerHTML = '';

        const baseProviders = [];
        if (state.models.some(m => m.provider === 'codex')) baseProviders.push('codex');
        if (state.models.some(m => m.provider === 'gemini')) baseProviders.push('gemini');
        if (state.models.some(m => m.provider === 'pi')) baseProviders.push('pi');
        if (state.models.some(m => m.provider === 'kiro')) baseProviders.push('kiro');
        if (state.enabledProviders?.ollama !== false || state.models.some(m => m.provider === 'ollama')) baseProviders.push('ollama');
        if (state.models.some(m => m.provider === 'live')) baseProviders.push('live');
        state.models.forEach(m => {
            const p = String(m.provider || 'gemini').toLowerCase();
            if (!baseProviders.includes(p)) baseProviders.push(p);
        });
        const providers = sortProvidersByOrder(baseProviders);
        if (state.mpTab !== 'fav' && !providers.includes(state.mpTab)) {
            state.mpTab = 'fav';
        }

        const rail = document.createElement('div');
        rail.className = 'tchat-mp-rail';
        let draggingProvider = null;
        const clearRailDragMarks = () => {
            rail.querySelectorAll('.tchat-mp-rail-btn').forEach(b => {
                b.classList.remove('drag-over-top', 'drag-over-bottom');
            });
        };
        const makeRailBtn = (tabId, title, iconHtml, reorderable = false) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'tchat-mp-rail-btn' + (state.mpTab === tabId ? ' active' : '');
            btn.title = reorderable ? `${title} (drag to reorder)` : title;
            btn.innerHTML = iconHtml;
            btn.addEventListener('click', () => {
                state.mpTab = tabId;
                state.mpKbIndex = 0;
                rail.querySelectorAll('.tchat-mp-rail-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                renderList();
                searchInput.focus();
            });
            if (reorderable) {
                btn.draggable = true;
                btn.dataset.providerId = tabId;
                btn.addEventListener('dragstart', (e) => {
                    draggingProvider = tabId;
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', tabId);
                    btn.classList.add('dragging');
                });
                btn.addEventListener('dragend', () => {
                    draggingProvider = null;
                    btn.classList.remove('dragging');
                    clearRailDragMarks();
                });
                btn.addEventListener('dragover', (e) => {
                    if (!draggingProvider || draggingProvider === tabId) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    clearRailDragMarks();
                    const rect = btn.getBoundingClientRect();
                    btn.classList.add(e.clientY < rect.top + rect.height / 2 ? 'drag-over-top' : 'drag-over-bottom');
                });
                btn.addEventListener('dragleave', () => {
                    btn.classList.remove('drag-over-top', 'drag-over-bottom');
                });
                btn.addEventListener('drop', (e) => {
                    e.preventDefault();
                    const fromId = draggingProvider || e.dataTransfer.getData('text/plain');
                    clearRailDragMarks();
                    if (!fromId || fromId === tabId || fromId === 'fav') return;
                    const rect = btn.getBoundingClientRect();
                    const insertAfter = e.clientY >= rect.top + rect.height / 2;
                    const ordered = providers.filter(id => id !== fromId);
                    const targetIdx = ordered.indexOf(tabId);
                    if (targetIdx < 0) return;
                    ordered.splice(targetIdx + (insertAfter ? 1 : 0), 0, fromId);
                    const missingSaved = state.providerOrder.filter(id => !ordered.includes(id));
                    state.providerOrder = [...ordered, ...missingSaved];
                    saveProviderOrder();
                    renderModelPickerMenu(anchor, { preserveFocus: true });
                });
            }
            return btn;
        };

        rail.appendChild(makeRailBtn('fav', 'Favorites', PROVIDER_ICONS.fav, false));
        const sep = document.createElement('div');
        sep.className = 'tchat-mp-rail-sep';
        rail.appendChild(sep);
        providers.forEach(p => {
            const title = p === 'codex' ? 'Codex (app-server)' : (p === 'gemini' ? 'Gemini (CLI proxy)' : (p === 'pi' ? 'Pi AI agent' : (p === 'kiro' ? 'Kiro CLI (ACP v3)' : (p === 'ollama' ? 'Ollama (local)' : (p === 'live' ? 'Gemini Live (Voice + Coding)' : cap(p))))));
            rail.appendChild(makeRailBtn(p, title, providerIconHtml(p), true));
        });

        const main = document.createElement('div');
        main.className = 'tchat-mp-main';
        const searchWrap = document.createElement('div');
        searchWrap.className = 'tchat-mp-search-wrap';
        searchWrap.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`;
        const searchInput = document.createElement('input');
        searchInput.className = 'tchat-mp-search-input';
        searchInput.placeholder = 'Search models...';
        searchInput.autocomplete = 'off';
        searchInput.value = prevQuery;
        searchWrap.appendChild(searchInput);

        const loadedBar = document.createElement('div');
        loadedBar.className = 'tchat-mp-loaded-bar';
        loadedBar.hidden = true;
        const listEl = document.createElement('div');
        listEl.className = 'tchat-mp-list';
        main.appendChild(searchWrap);
        main.appendChild(loadedBar);
        main.appendChild(listEl);
        menu.appendChild(rail);
        menu.appendChild(main);

        const renderList = () => {
            const q = searchInput.value.trim().toLowerCase();
            const loadedList = Array.isArray(state.ollamaLoaded) ? state.ollamaLoaded : [];
            const ollamaOnline = state.ollamaRunning === true || state.ollamaModels.length > 0;
            const busyAttr = state.ollamaActionBusy ? 'disabled' : '';
            if (state.mpTab === 'ollama' && !q) {
                loadedBar.hidden = false;
                loadedBar.classList.toggle('offline', !ollamaOnline);
                if (ollamaOnline) {
                    const memSummary = loadedList.length === 1
                        ? (loadedList[0].size_vram || loadedList[0].size || '')
                        : '';
                    const statusText = loadedList.length > 0
                        ? `${loadedList.length} loaded${memSummary ? ` · ${escHtml(memSummary)}` : ''}`
                        : 'Ollama online';
                    loadedBar.innerHTML = `
                        <span class="tchat-mp-loaded-summary">
                            <span class="tchat-mp-loaded-dot" aria-hidden="true"></span>
                            <span>${statusText}</span>
                        </span>
                        <span class="tchat-mp-bar-actions">
                            ${loadedList.length > 0 ? `<button type="button" class="tchat-mp-eject-all-btn" title="Unload all Ollama models from RAM/VRAM" ${busyAttr}>${EJECT_ICON_SVG}<span>Eject all</span></button>` : ''}
                            ${state.ollamaLocal ? `<button type="button" class="tchat-mp-kill-btn" title="Force-kill Ollama app, server &amp; lingering runners" ${busyAttr}>${POWER_ICON_SVG}<span>Kill</span></button>` : ''}
                        </span>`;
                    loadedBar.querySelector('.tchat-mp-eject-all-btn')?.addEventListener('click', (e) => ejectOllamaModel('all', e));
                    loadedBar.querySelector('.tchat-mp-kill-btn')?.addEventListener('click', (e) => killOllama(e));
                } else {
                    loadedBar.innerHTML = `
                        <span class="tchat-mp-loaded-summary">
                            <span class="tchat-mp-loaded-dot offline" aria-hidden="true"></span>
                            <span>${state.ollamaActionBusy ? 'Working…' : 'Ollama offline'}</span>
                        </span>
                        ${state.ollamaLocal ? `
                        <span class="tchat-mp-bar-actions">
                            <button type="button" class="tchat-mp-start-btn" title="Launch Ollama desktop app" ${busyAttr}>${PLAY_ICON_SVG}<span>Start</span></button>
                            <button type="button" class="tchat-mp-serve-btn" title="Start headless ollama serve" ${busyAttr}><span>Serve</span></button>
                            <button type="button" class="tchat-mp-kill-btn" title="Kill any lingering Ollama processes" ${busyAttr}>${POWER_ICON_SVG}</button>
                        </span>` : ''}`;
                    loadedBar.querySelector('.tchat-mp-start-btn')?.addEventListener('click', (e) => startOllama('app', e));
                    loadedBar.querySelector('.tchat-mp-serve-btn')?.addEventListener('click', (e) => startOllama('serve', e));
                    loadedBar.querySelector('.tchat-mp-kill-btn')?.addEventListener('click', (e) => killOllama(e));
                }
            } else {
                loadedBar.hidden = true;
                loadedBar.innerHTML = '';
            }
            let pool;
            if (q) pool = state.models;
            else if (state.mpTab === 'fav') pool = getFavModelList();
            else pool = state.models.filter(m => String(m.provider || 'gemini').toLowerCase() === state.mpTab);

            const filtered = q
                ? pool.filter(m =>
                    m.val.toLowerCase().includes(q) ||
                    (m.label || '').toLowerCase().includes(q) ||
                    (m.provider || '').toLowerCase().includes(q)
                )
                : pool;

            state.mpVisibleItems = filtered;
            if (state.mpKbIndex >= filtered.length) state.mpKbIndex = Math.max(0, filtered.length - 1);

            listEl.innerHTML = '';
            if (!filtered.length) {
                if (q) {
                    listEl.innerHTML = `<div class="tchat-mp-empty">No matching models</div>`;
                } else if (state.mpTab === 'ollama' && !ollamaOnline) {
                    listEl.innerHTML = `
                        <div class="tchat-mp-empty">
                            <div>Ollama is not running</div>
                            ${state.ollamaLocal ? `
                            <div class="tchat-mp-offline-actions">
                                <button type="button" class="tchat-mp-start-btn" ${busyAttr}>${PLAY_ICON_SVG}<span>Start Ollama App</span></button>
                                <button type="button" class="tchat-mp-serve-btn" ${busyAttr}><span>Run ollama serve</span></button>
                            </div>` : ''}
                        </div>`;
                    listEl.querySelector('.tchat-mp-start-btn')?.addEventListener('click', (e) => startOllama('app', e));
                    listEl.querySelector('.tchat-mp-serve-btn')?.addEventListener('click', (e) => startOllama('serve', e));
                } else if (state.mpTab === 'ollama' && ollamaOnline) {
                    listEl.innerHTML = `<div class="tchat-mp-empty">No local Ollama models found</div>`;
                } else if (state.modelsLoading && !state.models.length) {
                    listEl.innerHTML = `<div class="tchat-mp-empty">Loading models…</div>`;
                } else if (state.modelsLoadError && !state.models.length) {
                    listEl.innerHTML = `<div class="tchat-mp-empty"><div>Could not load models</div><button type="button" class="tchat-mp-retry-btn">Retry</button></div>`;
                    listEl.querySelector('.tchat-mp-retry-btn')?.addEventListener('click', (e) => {
                        e.stopPropagation();
                        loadModels(true);
                    });
                } else {
                    listEl.innerHTML = `<div class="tchat-mp-empty">No models in this tab</div>`;
                }
                return;
            }
            const current = state.mpTarget === 'compareA'
                ? cmp.modelA
                : (state.mpTarget === 'compareB' ? cmp.modelB
                : (state.mpTarget === 'dialogueA' ? dlg.modelA
                : (state.mpTarget === 'dialogueB' ? dlg.modelB
                : (state.mpTarget === 'gameA' ? game.modelA
                : (state.mpTarget === 'gameB' ? game.modelB
                : (state.activeChat?.model || state.selectedModel))))));
            filtered.forEach((m, idx) => {
                const isCurrent = m.val === current;
                const isFav = state.favModels.includes(m.val);
                const canReorderFavs = state.mpTab === 'fav' && !q && isFav;
                const row = document.createElement('div');
                row.className = 'tchat-mp-item' + (isCurrent ? ' active' : '') + (idx === state.mpKbIndex ? ' kb-focus' : '');
                if (canReorderFavs) {
                    row.classList.add('tchat-mp-item-reorderable');
                    row.dataset.modelId = m.val;
                    row.draggable = true;
                }
                const pBadge = m.provider === 'ollama'
                    ? (m.parameter_size || m.size || providerBadgeText(m.provider))
                    : providerBadgeText(m.provider);
                const loadedEntry = m.provider === 'ollama' ? getOllamaLoadedEntry(m.val) : null;
                const loadedMem = loadedEntry ? (loadedEntry.size_vram || loadedEntry.size || '') : '';
                const shortcut = idx < 9 ? `<span class="tchat-mp-kbd">Ctrl+${idx + 1}</span>` : '';
                row.innerHTML = `
                    ${canReorderFavs ? '<span class="tchat-mp-drag-handle" title="Drag to reorder" aria-label="Drag to reorder">⠿</span>' : ''}
                    <span class="tchat-mp-item-icon">${providerIconHtml(m.provider)}</span>
                    <span class="tchat-mp-item-name" title="${escHtml(m.val)}">${escHtml(cleanModelDisplayName(m))}</span>
                    ${loadedEntry ? `<span class="tchat-mp-loaded-dot" title="Loaded in memory${loadedMem ? ` (${escHtml(loadedMem)})` : ''}" aria-label="Loaded in memory"></span>` : ''}
                    ${isCurrent ? '<span class="tchat-mp-item-check" title="Selected">✓</span>' : ''}
                    ${pBadge ? `<span class="tchat-mp-item-provider">${escHtml(pBadge)}</span>` : ''}
                    ${loadedEntry ? `<button type="button" class="tchat-mp-eject-btn" title="Eject ${escHtml(cleanModelDisplayName(m))} from memory${loadedMem ? ` (${escHtml(loadedMem)})` : ''}" aria-label="Eject ${escHtml(cleanModelDisplayName(m))}">${EJECT_ICON_SVG}</button>` : ''}
                    <button type="button" class="tchat-mp-star-btn ${isFav ? 'fav' : ''}" title="${isFav ? 'Remove from favorites' : 'Add to favorites'}">${isFav ? PROVIDER_ICONS.starFilled : PROVIDER_ICONS.starOutline}</button>
                    ${shortcut}
                `;
                row.addEventListener('click', (e) => {
                    const ejectBtn = e.target.closest('.tchat-mp-eject-btn');
                    if (ejectBtn) {
                        ejectOllamaModel(m.val, { stopPropagation: () => e.stopPropagation(), currentTarget: ejectBtn });
                        return;
                    }
                    if (e.target.closest('.tchat-mp-star-btn')) {
                        e.stopPropagation();
                        toggleFavModel(m.val);
                        renderList();
                        return;
                    }
                    selectModelById(m.val);
                    closeDropdown();
                });
                row.addEventListener('mouseenter', () => {
                    state.mpKbIndex = idx;
                    listEl.querySelectorAll('.tchat-mp-item').forEach((n, i) => n.classList.toggle('kb-focus', i === idx));
                });
                if (canReorderFavs) {
                    const dragHandle = row.querySelector('.tchat-mp-drag-handle');
                    dragHandle.addEventListener('pointerdown', () => { row.dataset.dragArmed = 'true'; });
                    dragHandle.addEventListener('pointerup', () => { delete row.dataset.dragArmed; });
                    dragHandle.addEventListener('pointercancel', () => { delete row.dataset.dragArmed; });
                    row.addEventListener('dragstart', (e) => {
                        if (row.dataset.dragArmed !== 'true') {
                            e.preventDefault();
                            return;
                        }
                        delete row.dataset.dragArmed;
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', m.val);
                        row.classList.add('dragging');
                    });
                    row.addEventListener('dragend', () => {
                        row.classList.remove('dragging');
                        listEl.querySelectorAll('.tchat-mp-item').forEach(n => n.classList.remove('drag-over'));
                    });
                    row.addEventListener('dragover', (e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        listEl.querySelectorAll('.tchat-mp-item').forEach(n => n.classList.remove('drag-over'));
                        row.classList.add('drag-over');
                    });
                    row.addEventListener('drop', (e) => {
                        e.preventDefault();
                        const fromId = e.dataTransfer.getData('text/plain');
                        const toId = m.val;
                        if (!fromId || fromId === toId) return;
                        const ordered = state.favModels.filter(id => id !== fromId);
                        const targetIndex = ordered.indexOf(toId);
                        if (targetIndex < 0) return;
                        const rect = row.getBoundingClientRect();
                        const insertIndex = targetIndex + (e.clientY > rect.top + rect.height / 2 ? 1 : 0);
                        ordered.splice(insertIndex, 0, fromId);
                        state.favModels = ordered;
                        saveFavModels();
                        state.mpKbIndex = Math.max(0, insertIndex);
                        renderList();
                    });
                }
                listEl.appendChild(row);
            });
        };

        searchInput.addEventListener('input', () => { state.mpKbIndex = 0; renderList(); });
        searchInput.addEventListener('keydown', (e) => {
            const items = state.mpVisibleItems;
            if (e.key === 'ArrowDown' && items.length) {
                e.preventDefault();
                state.mpKbIndex = (state.mpKbIndex + 1) % items.length;
                renderList();
                listEl.children[state.mpKbIndex]?.scrollIntoView({ block: 'nearest' });
            } else if (e.key === 'ArrowUp' && items.length) {
                e.preventDefault();
                state.mpKbIndex = (state.mpKbIndex - 1 + items.length) % items.length;
                renderList();
                listEl.children[state.mpKbIndex]?.scrollIntoView({ block: 'nearest' });
            } else if (e.key === 'Enter' && items[state.mpKbIndex]) {
                e.preventDefault();
                selectModelById(items[state.mpKbIndex].val);
                closeDropdown();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                closeDropdown();
            }
        });

        renderList();
        positionMenu(menu, anchor);
        if (opts.preserveFocus) {
            if (wasInputFocused) {
                searchInput.focus();
                if (selStart !== null && selEnd !== null) {
                    try { searchInput.setSelectionRange(selStart, selEnd); } catch (_) {}
                }
            }
        } else {
            setTimeout(() => searchInput.focus(), 10);
        }
    }

    function openEffortDropdown(anchor) {
        if (state.openDropdown === 'effort') { closeDropdown(); return; }
        suppressRendersBriefly(300); // pause renders during dropdown interaction
        closeDropdown();
        state.openDropdown = 'effort';
        const menu = $('tchat-dropdown-menu');
        if (!menu) return;
        const current = state.activeChat?.effort || state.selectedEffort || 'medium';
        const allOpts = [
            { id: 'off', label: 'Off', desc: 'Disable extended thinking' },
            { id: 'minimal', label: 'Minimal', desc: 'Fast, light thinking' },
            { id: 'low', label: 'Low', desc: 'Fast, light thinking' },
            { id: 'medium', label: 'Medium', desc: 'Balanced' },
            { id: 'high', label: 'High', desc: 'Deeper reasoning' },
            { id: 'xhigh', label: 'XHigh', desc: 'Extended reasoning' },
            { id: 'max', label: 'Max', desc: 'Maximum reasoning' },
        ];
        const selectedModel = state.activeChat?.model || state.selectedModel;
        const modelInfo = state.models.find(m => m.val === selectedModel);
        const opts = (modelInfo?.provider === 'pi' || modelInfo?.provider === 'kiro' || modelInfo?.provider === 'live') && Array.isArray(modelInfo.efforts) && modelInfo.efforts.length
            ? allOpts.filter(o => modelInfo.efforts.includes(o.id))
            : allOpts.filter(o => ['low', 'medium', 'high', 'xhigh'].includes(o.id));
        opts.forEach(o => {
            const it = document.createElement('div');
            it.className = 'tchat-dd-item' + (o.id === current ? ' active' : '');
            it.innerHTML = `<span>${o.label}</span><span class="tchat-dd-tag">${o.desc}</span>`;
            it.addEventListener('click', () => {
                state.selectedEffort = o.id;
                if (state.activeChat) patchActiveChat({ effort: o.id });
                else updateComposerMeta();
                closeDropdown();
            });
            menu.appendChild(it);
        });
        positionMenu(menu, anchor);
    }

    function openAccessDropdown(anchor) {
        if (state.openDropdown === 'access') { closeDropdown(); return; }
        suppressRendersBriefly(300); // pause renders during dropdown interaction
        closeDropdown();
        state.openDropdown = 'access';
        const menu = $('tchat-dropdown-menu');
        if (!menu) return;
        const current = state.activeChat?.access_mode || state.selectedAccessMode || 'full';
        const opts = [
            { id: 'full', label: 'Full access', desc: 'Run tools without asking' },
            { id: 'ask', label: 'Ask approval', desc: 'Confirm edits & commands' },
            { id: 'read', label: 'Read-only', desc: 'Inspect & search only' },
        ];
        opts.forEach(o => {
            const it = document.createElement('div');
            it.className = 'tchat-dd-item' + (o.id === current ? ' active' : '');
            it.innerHTML = `<span>${o.label}</span><span class="tchat-dd-tag">${o.desc}</span>`;
            it.addEventListener('click', () => {
                state.selectedAccessMode = o.id;
                if (state.activeChat) patchActiveChat({ access_mode: o.id });
                else updateComposerMeta();
                closeDropdown();
            });
            menu.appendChild(it);
        });
        positionMenu(menu, anchor);
    }

    const ORCH_AGENTS = ['gemini', 'codex', 'pi', 'kiro', 'live'];
    const ORCH_CHEVRON_SVG = `<svg class="tchat-orch-dd-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>`;
    const ORCH_AUTO_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/></svg>`;
    const ORCH_NONE_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="8" y1="12" x2="16" y2="12"/></svg>`;

    function normalizeOrchConfigFromServer(cfg) {
        return {
            orchestrate_scout_model: String(cfg.orchestrate_scout_model || '').trim(),
            orchestrate_impl_model: String(cfg.orchestrate_impl_model || 'codex:gpt-6-luna').trim(),
            orchestrate_impl_count: Math.max(1, Math.min(5, Number(cfg.orchestrate_impl_count) || 1)),
            orchestrate_impl_auto_agents: !!cfg.orchestrate_impl_auto_agents,
            orchestrate_review_model: String(cfg.orchestrate_review_model || '').trim(),
            orchestrate_scout_fallback_model: String(cfg.orchestrate_scout_fallback_model || '').trim(),
            orchestrate_review_fallback_model: String(cfg.orchestrate_review_fallback_model || '').trim(),
            orchestrate_scout_effort: String(cfg.orchestrate_scout_effort || 'low').trim().toLowerCase() || 'low',
            orchestrate_impl_effort: String(cfg.orchestrate_impl_effort || '').trim().toLowerCase(),
            orchestrate_review_effort: String(cfg.orchestrate_review_effort || 'low').trim().toLowerCase() || 'low',
            orchestrate_auto_review: !!cfg.orchestrate_auto_review,
            orchestrate_auto_fix: !!cfg.orchestrate_auto_fix,
            orchestrate_max_fixes: Math.max(1, Math.min(3, Number(cfg.orchestrate_max_fixes) || 2)),
            orchestrate_impl_use_selected: cfg.orchestrate_impl_use_selected !== false,
            orchestrate_approve_plan: !!cfg.orchestrate_approve_plan,
            orchestrate_starred_only: !!cfg.orchestrate_starred_only,
            orchestrate_attach_browser_errors: !!cfg.orchestrate_attach_browser_errors,
            orchestrate_presets: Array.isArray(cfg.orchestrate_presets) ? cfg.orchestrate_presets : [],
        };
    }

    function loadOrchestrateConfig(force = false) {
        if (state.orchestrateConfigLoaded && !force) return Promise.resolve(state.orchestrateConfig);
        return fetch('/api/chat/config')
            .then(r => r.ok ? r.json() : null)
            .then(data => {
                const cfg = data?.config;
                if (cfg && typeof cfg === 'object') {
                    state.orchestrateConfig = normalizeOrchConfigFromServer(cfg);
                    state.orchestrateConfigLoaded = true;
                    updateComposerMeta();
                }
                return state.orchestrateConfig;
            })
            .catch(() => state.orchestrateConfig);
    }

    function saveOrchestrateConfig(patch) {
        state.orchestrateConfig = { ...state.orchestrateConfig, ...patch };
        updateComposerMeta();
        return fetch('/api/chat/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch),
        })
            .then(r => r.ok ? r.json() : null)
            .then(data => {
                if (data?.config) {
                    state.orchestrateConfig = normalizeOrchConfigFromServer(data.config);
                }
                return state.orchestrateConfig;
            })
            .catch(() => state.orchestrateConfig);
    }

    function orchEffortShortLabel(eff, allowAuto) {
        const e = String(eff || '').toLowerCase();
        if (!e && allowAuto) return 'Auto';
        if (e === 'off') return 'Off';
        if (e === 'minimal') return 'Min';
        if (e === 'low') return 'Low';
        if (e === 'medium') return 'Med';
        if (e === 'high') return 'High';
        if (e === 'xhigh') return 'XHigh';
        if (e === 'max') return 'Max';
        return allowAuto ? 'Auto' : 'Low';
    }

    function getBuiltInOrchPresets() {
        const firstGemini = orchModelsForAgent('gemini', false)[0]?.val || '';
        const flashGemini = orchModelsForAgent('gemini', false).find(m => /flash/i.test(m.val))?.val || firstGemini;
        const firstCodex = orchModelsForAgent('codex', false)[0]?.val || 'codex:gpt-6-luna';
        return [
            {
                id: '__builtin_quota',
                builtin: true,
                name: 'Quota Saver',
                scout_model: flashGemini,
                impl_model: firstCodex,
                review_model: '',
                scout_effort: 'low',
                impl_effort: '',
                review_effort: 'low',
                approve_plan: false,
                auto_review: false,
                auto_fix: false,
                adapt_selected: false,
            },
            {
                id: '__builtin_balanced',
                builtin: true,
                name: 'Balanced',
                scout_model: flashGemini,
                impl_model: firstCodex,
                review_model: flashGemini,
                scout_effort: 'medium',
                impl_effort: 'medium',
                review_effort: 'low',
                approve_plan: false,
                auto_review: true,
                auto_fix: false,
                adapt_selected: false,
            },
            {
                id: '__builtin_careful',
                builtin: true,
                name: 'Plan + Auto-Fix',
                scout_model: flashGemini,
                impl_model: firstCodex,
                review_model: flashGemini,
                scout_effort: 'high',
                impl_effort: 'high',
                review_effort: 'medium',
                approve_plan: true,
                auto_review: true,
                auto_fix: true,
                adapt_selected: false,
            },
        ];
    }

    function orchPresetMatchesCurrent(p) {
        const cfg = state.orchestrateConfig || {};
        const pAuto = p.impl_auto_agents !== undefined ? Boolean(p.impl_auto_agents) : (Number(p.impl_count) > 1);
        return (
            String(cfg.orchestrate_scout_model || '') === String(p.scout_model || '') &&
            String(cfg.orchestrate_impl_model || '') === String(p.impl_model || '') &&
            String(cfg.orchestrate_review_model || '') === String(p.review_model || '') &&
            String(cfg.orchestrate_scout_fallback_model || '') === String(p.scout_fallback_model || '') &&
            String(cfg.orchestrate_review_fallback_model || '') === String(p.review_fallback_model || '') &&
            String(cfg.orchestrate_scout_effort || 'low') === String(p.scout_effort || 'low') &&
            String(cfg.orchestrate_impl_effort || '') === String(p.impl_effort || '') &&
            String(cfg.orchestrate_review_effort || 'low') === String(p.review_effort || 'low') &&
            Boolean(cfg.orchestrate_impl_auto_agents) === pAuto &&
            Boolean(cfg.orchestrate_approve_plan) === Boolean(p.approve_plan) &&
            Boolean(cfg.orchestrate_auto_review) === Boolean(p.auto_review) &&
            Boolean(cfg.orchestrate_auto_fix) === Boolean(p.auto_fix) &&
            Boolean(cfg.orchestrate_impl_use_selected) === Boolean(p.adapt_selected) &&
            Boolean(cfg.orchestrate_attach_browser_errors) === Boolean(p.attach_browser_errors)
        );
    }

    function orchAgentLabel(agent) {
        if (agent === 'none') return 'None';
        if (agent === 'auto') return 'Auto';
        if (agent === 'gemini') return 'Gemini';
        if (agent === 'codex') return 'Codex';
        if (agent === 'pi') return 'Pi';
        if (agent === 'kiro') return 'Kiro';
        if (agent === 'live') return 'Live';
        return cap(agent);
    }

    function orchModelsForAgent(agent, starredOnly) {
        const all = Array.isArray(state.models) ? state.models : [];
        const byAgent = all.filter(m => String(m?.provider || providerForModelId(m?.val)).toLowerCase() === agent);
        if (!starredOnly) return byAgent;
        const favSet = new Set(state.favModels || []);
        return byAgent.filter(m => favSet.has(m.val));
    }

    function resolveOrchestratePreview() {
        const cfg = state.orchestrateConfig || {};
        const selectedModel = state.activeChat?.model || state.selectedModel || '';
        const selectedProvider = providerForModelId(selectedModel);
        const adapt = cfg.orchestrate_impl_use_selected !== false;
        const isGeminiSel = selectedProvider === 'gemini';
        const isImplAdaptSel = selectedProvider === 'codex' || selectedProvider === 'pi' || selectedProvider === 'kiro' || selectedProvider === 'live';

        const configuredScout = String(cfg.orchestrate_scout_model || '').trim();
        const configuredImpl = String(cfg.orchestrate_impl_model || 'codex:gpt-6-luna').trim();
        const configuredReview = String(cfg.orchestrate_review_model || '').trim();

        const scoutId = configuredScout
            || (adapt && isGeminiSel && selectedModel ? selectedModel : 'auto Gemini');
        const implAdapted = !!(adapt && isImplAdaptSel && selectedModel && configuredImpl !== selectedModel);
        const implId = (adapt && isImplAdaptSel && selectedModel)
            ? selectedModel
            : (configuredImpl || 'codex:gpt-6-luna');
        const reviewId = configuredReview || scoutId;

        const fmt = (id) => (id === 'auto Gemini' ? 'Auto Gemini' : shortModelName(id));
        const provOf = (id) => (id === 'auto Gemini' ? 'gemini' : providerForModelId(id));
        return {
            scout: fmt(scoutId),
            scoutProvider: provOf(scoutId),
            impl: fmt(implId),
            implProvider: provOf(implId),
            implAdapted,
            review: fmt(reviewId),
            reviewProvider: provOf(reviewId),
            selectedModel,
            selectedProvider,
        };
    }

    let orchPopoverEl = null;
    let orchDdMenuEl = null;
    let orchActiveDdKey = null;
    let orchPopoverCleanup = null;

    function closeOrchSubMenu() {
        orchActiveDdKey = null;
        if (orchDdMenuEl) {
            orchDdMenuEl.classList.remove('show');
            orchDdMenuEl.innerHTML = '';
        }
        if (orchPopoverEl) {
            orchPopoverEl.querySelectorAll('.tchat-orch-dd-btn.open').forEach(b => b.classList.remove('open'));
        }
    }

    function closeOrchestrateSettingsPopover() {
        closeOrchSubMenu();
        if (orchPopoverEl) orchPopoverEl.classList.remove('show');
        if (orchPopoverCleanup) {
            orchPopoverCleanup();
            orchPopoverCleanup = null;
        }
    }

    function openOrchestrateSettingsPopover(anchorEl) {
        if (orchPopoverEl && orchPopoverEl.classList.contains('show')) {
            closeOrchestrateSettingsPopover();
            return;
        }
        if (!orchPopoverEl) {
            orchPopoverEl = document.createElement('div');
            orchPopoverEl.className = 'tchat-orch-popover';
            orchPopoverEl.id = 'tchat-orch-popover';
            document.body.appendChild(orchPopoverEl);
        }
        if (!orchDdMenuEl) {
            orchDdMenuEl = document.createElement('div');
            orchDdMenuEl.className = 'tchat-orch-dd-menu';
            orchDdMenuEl.id = 'tchat-orch-dd-menu';
            document.body.appendChild(orchDdMenuEl);
        }

        const positionPopover = () => {
            if (!orchPopoverEl) return;
            const rect = anchorEl.getBoundingClientRect();
            const refEl = anchorEl.closest('.tchat-composer') || anchorEl.closest('.tchat-main');
            const refRect = refEl ? refEl.getBoundingClientRect() : null;
            const popW = orchPopoverEl.offsetWidth || 620;
            const popH = orchPopoverEl.offsetHeight || 340;
            let left = refRect
                ? (refRect.left + (refRect.width - popW) / 2)
                : ((window.innerWidth - popW) / 2);
            if (left + popW > window.innerWidth - 10) left = window.innerWidth - popW - 10;
            if (left < 10) left = 10;
            let top = rect.top - popH - 8;
            if (top < 10) top = Math.min(window.innerHeight - popH - 10, rect.bottom + 8);
            orchPopoverEl.style.left = `${Math.round(left)}px`;
            orchPopoverEl.style.top = `${Math.round(top)}px`;
        };

        const positionSubMenu = (btn) => {
            if (!orchDdMenuEl || !btn) return;
            orchDdMenuEl.classList.add('show');
            const br = btn.getBoundingClientRect();
            const minW = Math.max(btn.offsetWidth || 160, 175);
            orchDdMenuEl.style.minWidth = `${minW}px`;
            const mw = orchDdMenuEl.offsetWidth || minW;
            const mh = orchDdMenuEl.offsetHeight || 200;
            let left = br.left;
            if (left + mw > window.innerWidth - 10) left = Math.max(10, window.innerWidth - mw - 10);
            let top = br.bottom + 5;
            if (top + mh > window.innerHeight - 10) {
                top = Math.max(10, br.top - mh - 5);
            }
            orchDdMenuEl.style.left = `${Math.round(left)}px`;
            orchDdMenuEl.style.top = `${Math.round(top)}px`;
        };

        const buildPreviewHtml = () => {
            const p = resolveOrchestratePreview();
            const cfg = state.orchestrateConfig || {};
            const revOn = !!cfg.orchestrate_auto_review;
            const autoAgents = !!cfg.orchestrate_impl_auto_agents;
            const implCount = Math.max(1, Math.min(5, Number(cfg.orchestrate_impl_count) || 1));
            const scoutFb = String(cfg.orchestrate_scout_fallback_model || '').trim();
            const revFb = String(cfg.orchestrate_review_fallback_model || '').trim();
            const chip = (prov, label, extraCls = '', fbId = '', countBadge = 1, isAutoAgents = false) => {
                const fbBadge = fbId ? `<span class="tchat-orch-flow-fb" title="Fallback: ${escHtml(fbId)}">↺</span>` : '';
                const cntBadge = isAutoAgents
                    ? `<span class="tchat-orch-flow-count" title="Planner decides how many parallel implementer agents (1–5) to spawn">Auto</span>`
                    : (countBadge > 1 ? `<span class="tchat-orch-flow-count" title="${countBadge} parallel implementer agents">${countBadge}×</span>` : '');
                return `<span class="tchat-orch-flow-chip${extraCls ? ' ' + extraCls : ''}">${providerIconHtml(prov)}<span class="lbl" title="${escHtml(label)}${fbId ? ` (Fallback: ${escHtml(fbId)})` : ''}">${escHtml(label)}</span>${cntBadge}${fbBadge}</span>`;
            };
            const note = p.implAdapted
                ? `<div class="tchat-orch-override-note">
                    <span>Composer overrides Step 2 (${escHtml(p.impl)}).</span>
                    <button type="button" class="tchat-orch-lock-btn" data-orch-lock-picks title="Turn off 'Adapt to composer model' so your exact step picks always run">Lock picks</button>
                </div>`
                : '';
            return `
                <div class="tchat-orch-flow">
                    ${chip(p.scoutProvider, p.scout, '', scoutFb)}
                    <span class="tchat-orch-flow-arrow">→</span>
                    ${chip(p.implProvider, p.impl, p.implAdapted ? 'adapted' : '', '', implCount, autoAgents)}
                    ${revOn ? `<span class="tchat-orch-flow-arrow">→</span>${chip(p.reviewProvider, p.review, '', revFb)}` : ''}
                </div>
                ${note}`;
        };

        const flashSaved = (msg = 'Saved ✓') => {
            const statusEl = orchPopoverEl?.querySelector('#tchat-orch-status');
            if (statusEl) {
                statusEl.textContent = msg;
                if (msg !== 'Saving…') {
                    setTimeout(() => {
                        const s = orchPopoverEl?.querySelector('#tchat-orch-status');
                        if (s && s.textContent === msg) s.textContent = 'Saved to config';
                    }, 1200);
                }
            }
            const previewEl = orchPopoverEl?.querySelector('#tchat-orch-preview');
            if (previewEl) previewEl.innerHTML = buildPreviewHtml();
        };

        const commitPatch = (patch, shouldRerender = false) => {
            flashSaved('Saving…');
            if (shouldRerender) {
                state.orchestrateConfig = { ...state.orchestrateConfig, ...patch };
                render();
                positionPopover();
            }
            saveOrchestrateConfig(patch).then(() => flashSaved('Saved ✓'));
        };

        const stepAgentMap = {
            scout: 'gemini',
            scout_fb: 'none',
            impl: 'codex',
            review: 'gemini',
            review_fb: 'none',
        };
        const syncStepAgentsFromConfig = () => {
            const cfg = state.orchestrateConfig || {};
            stepAgentMap.scout = cfg.orchestrate_scout_model ? providerForModelId(cfg.orchestrate_scout_model) : 'auto';
            if (stepAgentMap.scout !== 'auto' && !ORCH_AGENTS.includes(stepAgentMap.scout)) stepAgentMap.scout = 'gemini';
            stepAgentMap.scout_fb = cfg.orchestrate_scout_fallback_model ? providerForModelId(cfg.orchestrate_scout_fallback_model) : 'none';
            if (stepAgentMap.scout_fb !== 'none' && !ORCH_AGENTS.includes(stepAgentMap.scout_fb)) stepAgentMap.scout_fb = 'none';
            stepAgentMap.impl = cfg.orchestrate_impl_model ? providerForModelId(cfg.orchestrate_impl_model) : 'codex';
            if (!ORCH_AGENTS.includes(stepAgentMap.impl)) stepAgentMap.impl = 'codex';
            stepAgentMap.review = cfg.orchestrate_review_model ? providerForModelId(cfg.orchestrate_review_model) : 'auto';
            if (stepAgentMap.review !== 'auto' && !ORCH_AGENTS.includes(stepAgentMap.review)) stepAgentMap.review = 'gemini';
            stepAgentMap.review_fb = cfg.orchestrate_review_fallback_model ? providerForModelId(cfg.orchestrate_review_fallback_model) : 'none';
            if (stepAgentMap.review_fb !== 'none' && !ORCH_AGENTS.includes(stepAgentMap.review_fb)) stepAgentMap.review_fb = 'none';
        };
        syncStepAgentsFromConfig();

        const openAgentMenu = (stepKey, btn, allowAuto, configKey, allowNone = false) => {
            const ddKey = `agent:${stepKey}`;
            if (orchActiveDdKey === ddKey) { closeOrchSubMenu(); return; }
            closeOrchSubMenu();
            orchActiveDdKey = ddKey;
            btn.classList.add('open');

            const currentAgent = stepAgentMap[stepKey];
            const starredOnly = !!state.orchestrateConfig?.orchestrate_starred_only;
            const orderedOrchAgents = sortProvidersByOrder(ORCH_AGENTS);
            const opts = allowNone ? ['none', ...orderedOrchAgents] : (allowAuto ? ['auto', ...orderedOrchAgents] : orderedOrchAgents);

            orchDdMenuEl.innerHTML = `<div class="tchat-orch-dd-list"></div>`;
            const listEl = orchDdMenuEl.querySelector('.tchat-orch-dd-list');

            opts.forEach(ag => {
                const isAct = ag === currentAgent;
                const count = (ag === 'auto' || ag === 'none') ? '' : orchModelsForAgent(ag, starredOnly).length;
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'tchat-orch-dd-item' + (isAct ? ' active' : '');
                const icon = ag === 'none' ? ORCH_NONE_ICON_SVG : (ag === 'auto' ? ORCH_AUTO_ICON_SVG : providerIconHtml(ag));
                const subTxt = ag === 'none'
                    ? 'No fallback'
                    : (ag === 'auto'
                        ? (stepKey === 'scout' ? 'Smart default' : 'Same as Step 1')
                        : `${count}${starredOnly ? ' ★' : ''}`);
                item.innerHTML = `
                    <span class="tchat-orch-dd-item-icon">${icon}</span>
                    <span class="tchat-orch-dd-item-name">${escHtml(orchAgentLabel(ag))}</span>
                    <span class="tchat-orch-dd-item-sub">${escHtml(subTxt)}</span>
                    <span class="tchat-orch-dd-check">${isAct ? '✓' : ''}</span>`;
                item.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    closeOrchSubMenu();
                    stepAgentMap[stepKey] = ag;
                    if (ag === 'auto' || ag === 'none') {
                        commitPatch({ [configKey]: '' }, true);
                        return;
                    }
                    const curVal = String(state.orchestrateConfig?.[configKey] || '');
                    if (curVal && providerForModelId(curVal) === ag) {
                        render();
                        positionPopover();
                        return;
                    }
                    const starredPool = orchModelsForAgent(ag, true);
                    const fullPool = orchModelsForAgent(ag, false);
                    const picked = (starredOnly && starredPool.length ? starredPool[0] : fullPool[0])?.val || '';
                    if (picked) {
                        commitPatch({ [configKey]: picked }, true);
                    } else {
                        render();
                        positionPopover();
                    }
                });
                listEl.appendChild(item);
            });
            positionSubMenu(btn);
        };

        const openModelMenu = (stepKey, btn, configKey) => {
            const agent = stepAgentMap[stepKey];
            if (!agent || agent === 'auto' || agent === 'none') return;
            const ddKey = `model:${stepKey}`;
            if (orchActiveDdKey === ddKey) { closeOrchSubMenu(); return; }
            closeOrchSubMenu();
            orchActiveDdKey = ddKey;
            btn.classList.add('open');

            const starredOnly = !!state.orchestrateConfig?.orchestrate_starred_only;
            const pool = orchModelsForAgent(agent, starredOnly);
            const fullPool = orchModelsForAgent(agent, false);
            const favSet = new Set(state.favModels || []);
            const currentVal = String(state.orchestrateConfig?.[configKey] || '');
            const showSearch = pool.length > 6;

            orchDdMenuEl.innerHTML = `
                ${showSearch ? `<input type="text" class="tchat-orch-dd-search" placeholder="Search ${escHtml(orchAgentLabel(agent))} models…" autocomplete="off" />` : ''}
                <div class="tchat-orch-dd-list"></div>`;

            const searchEl = orchDdMenuEl.querySelector('.tchat-orch-dd-search');
            const listEl = orchDdMenuEl.querySelector('.tchat-orch-dd-list');

            const renderItems = (query = '') => {
                const q = query.trim().toLowerCase();
                const items = q
                    ? pool.filter(m => String(m.val || '').toLowerCase().includes(q) || cleanModelDisplayName(m).toLowerCase().includes(q))
                    : pool;
                listEl.innerHTML = '';

                if (!items.length) {
                    const empty = document.createElement('div');
                    empty.className = 'tchat-orch-dd-empty';
                    if (starredOnly && fullPool.length > 0 && !q) {
                        empty.innerHTML = `
                            <span>No starred ${escHtml(orchAgentLabel(agent))} models</span>
                            <button type="button" class="tchat-orch-dd-empty-btn">Show all models</button>`;
                        empty.querySelector('.tchat-orch-dd-empty-btn')?.addEventListener('click', (ev) => {
                            ev.stopPropagation();
                            closeOrchSubMenu();
                            commitPatch({ orchestrate_starred_only: false }, true);
                        });
                    } else if (state.modelsLoading) {
                        empty.textContent = 'Loading models…';
                    } else {
                        empty.textContent = q ? 'No matching models' : `No ${orchAgentLabel(agent)} models available`;
                    }
                    listEl.appendChild(empty);
                    return;
                }

                items.forEach(m => {
                    const isAct = m.val === currentVal;
                    const isFav = favSet.has(m.val);
                    const row = document.createElement('button');
                    row.type = 'button';
                    row.className = 'tchat-orch-dd-item' + (isAct ? ' active' : '');
                    row.title = m.val;
                    row.innerHTML = `
                        <span class="tchat-orch-dd-item-icon">${providerIconHtml(agent)}</span>
                        <span class="tchat-orch-dd-item-name">${escHtml(cleanModelDisplayName(m))}</span>
                        ${isFav ? `<span class="tchat-orch-dd-star" title="Starred">${PROVIDER_ICONS.starFilled}</span>` : ''}
                        <span class="tchat-orch-dd-check">${isAct ? '✓' : ''}</span>`;
                    row.addEventListener('click', (ev) => {
                        ev.stopPropagation();
                        closeOrchSubMenu();
                        commitPatch({ [configKey]: m.val }, true);
                    });
                    listEl.appendChild(row);
                });
            };

            if (searchEl) {
                searchEl.addEventListener('input', () => renderItems(searchEl.value));
                searchEl.addEventListener('keydown', (ev) => {
                    if (ev.key === 'Escape') { ev.stopPropagation(); closeOrchSubMenu(); }
                });
            }
            renderItems();
            positionSubMenu(btn);
            if (searchEl) setTimeout(() => searchEl.focus(), 0);
        };

        const openEffortMenu = (stepKey, btn, effortKey, allowAuto) => {
            const ddKey = `effort:${stepKey}`;
            if (orchActiveDdKey === ddKey) { closeOrchSubMenu(); return; }
            closeOrchSubMenu();
            orchActiveDdKey = ddKey;
            btn.classList.add('open');

            const current = String(state.orchestrateConfig?.[effortKey] ?? (allowAuto ? '' : 'low')).toLowerCase();
            const opts = allowAuto
                ? [
                    { id: '', label: 'Auto (composer)' },
                    { id: 'off', label: 'Off' },
                    { id: 'low', label: 'Low' },
                    { id: 'medium', label: 'Medium' },
                    { id: 'high', label: 'High' },
                    { id: 'xhigh', label: 'XHigh' },
                    { id: 'max', label: 'Max' },
                ]
                : [
                    { id: 'off', label: 'Off' },
                    { id: 'low', label: 'Low' },
                    { id: 'medium', label: 'Medium' },
                    { id: 'high', label: 'High' },
                    { id: 'xhigh', label: 'XHigh' },
                    { id: 'max', label: 'Max' },
                ];

            orchDdMenuEl.innerHTML = `<div class="tchat-orch-dd-list"></div>`;
            const listEl = orchDdMenuEl.querySelector('.tchat-orch-dd-list');
            opts.forEach(o => {
                const isAct = o.id === current;
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'tchat-orch-dd-item' + (isAct ? ' active' : '');
                item.innerHTML = `
                    <span class="tchat-orch-dd-item-name">${escHtml(o.label)}</span>
                    <span class="tchat-orch-dd-check">${isAct ? '✓' : ''}</span>`;
                item.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    closeOrchSubMenu();
                    commitPatch({ [effortKey]: o.id }, true);
                });
                listEl.appendChild(item);
            });
            positionSubMenu(btn);
        };

        const renderStepCard = (num, title, hint, stepKey, configKey, effortKey, allowAuto, fallbackStepKey = '', fallbackConfigKey = '') => {
            const cfg = state.orchestrateConfig || {};
            const agent = stepAgentMap[stepKey];
            const modelVal = String(cfg[configKey] || '');
            const isAuto = agent === 'auto';
            const agentIcon = isAuto ? ORCH_AUTO_ICON_SVG : providerIconHtml(agent);
            const autoText = stepKey === 'scout' ? 'Selected Gemini or default' : 'Same as Plan / Scout';
            const matched = modelVal ? state.models.find(m => m.val === modelVal) : null;
            const modelMatchesAgent = !isAuto && modelVal && providerForModelId(modelVal) === agent;
            const modelLabel = isAuto
                ? autoText
                : (modelMatchesAgent
                    ? (matched ? cleanModelDisplayName(matched) : shortModelName(modelVal))
                    : 'Choose model…');
            const isFav = modelMatchesAgent && (state.favModels || []).includes(modelVal);
            const effortAllowAuto = stepKey === 'impl';
            const effortVal = String(cfg[effortKey] ?? (effortAllowAuto ? '' : 'low')).toLowerCase();
            const effortLabel = orchEffortShortLabel(effortVal, effortAllowAuto);

            let fallbackHtml = '';
            if (fallbackStepKey && fallbackConfigKey) {
                const fbAgent = stepAgentMap[fallbackStepKey] || 'none';
                const fbModelVal = String(cfg[fallbackConfigKey] || '');
                const fbIsNone = fbAgent === 'none';
                const fbIcon = fbIsNone ? ORCH_NONE_ICON_SVG : providerIconHtml(fbAgent);
                const fbMatched = fbModelVal ? state.models.find(m => m.val === fbModelVal) : null;
                const fbMatchesAgent = !fbIsNone && fbModelVal && providerForModelId(fbModelVal) === fbAgent;
                const fbModelLabel = fbIsNone
                    ? 'Disabled (no retry)'
                    : (fbMatchesAgent
                        ? (fbMatched ? cleanModelDisplayName(fbMatched) : shortModelName(fbModelVal))
                        : 'Choose fallback…');
                const fbIsFav = fbMatchesAgent && (state.favModels || []).includes(fbModelVal);
                fallbackHtml = `
                    <div class="tchat-orch-fallback-row">
                        <span class="tchat-orch-fallback-lbl" title="Automatically retry with this fallback if primary hits 429 rate limit or CLI failure">Fallback</span>
                        <button type="button" class="tchat-orch-dd-btn small" data-orch-agent="${escHtml(fallbackStepKey)}" data-cfg="${escHtml(fallbackConfigKey)}" data-none="1" title="Pick fallback agent provider">
                            <span class="tchat-orch-dd-btn-icon">${fbIcon}</span>
                            <span class="tchat-orch-dd-btn-label">${escHtml(orchAgentLabel(fbAgent))}</span>
                            ${ORCH_CHEVRON_SVG}
                        </button>
                        <button type="button" class="tchat-orch-dd-btn small" data-orch-model="${escHtml(fallbackStepKey)}" data-cfg="${escHtml(fallbackConfigKey)}" ${fbIsNone ? 'disabled' : ''} title="${escHtml(fbIsNone ? 'No fallback selected' : fbModelVal)}">
                            <span class="tchat-orch-dd-btn-label">${escHtml(fbModelLabel)}</span>
                            ${fbIsFav ? `<span class="tchat-orch-dd-btn-star">${PROVIDER_ICONS.starFilled}</span>` : ''}
                            ${ORCH_CHEVRON_SVG}
                        </button>
                    </div>`;
            }

            let implCountHtml = '';
            if (stepKey === 'impl') {
                implCountHtml = `
                    <label class="tchat-orch-auto-agents-row">
                        <input type="checkbox" id="tchat-orch-auto-agents"${cfg.orchestrate_impl_auto_agents ? ' checked' : ''} />
                        <span>Let planner decide sub-agents
                            <small>Scout runs 1 agent for small/coupled edits, or 2–5 parallel agents for disjoint files</small>
                        </span>
                    </label>`;
            }

            return `
                <div class="tchat-orch-step" data-step="${escHtml(stepKey)}">
                    <div class="tchat-orch-step-head">
                        <span class="tchat-orch-step-label">
                            <span class="tchat-orch-step-num">${num}</span>
                            ${escHtml(title)}
                        </span>
                        <span class="tchat-orch-step-hint">${escHtml(hint)}</span>
                    </div>
                    <div class="tchat-orch-step-grid">
                        <button type="button" class="tchat-orch-dd-btn" data-orch-agent="${escHtml(stepKey)}" data-cfg="${escHtml(configKey)}" data-auto="${allowAuto ? '1' : '0'}" title="Pick agent provider">
                            <span class="tchat-orch-dd-btn-icon">${agentIcon}</span>
                            <span class="tchat-orch-dd-btn-label">${escHtml(orchAgentLabel(agent))}</span>
                            ${ORCH_CHEVRON_SVG}
                        </button>
                        <button type="button" class="tchat-orch-dd-btn" data-orch-model="${escHtml(stepKey)}" data-cfg="${escHtml(configKey)}" ${isAuto ? 'disabled' : ''} title="${escHtml(isAuto ? autoText : (modelVal || 'Pick model'))}">
                            <span class="tchat-orch-dd-btn-label">${escHtml(modelLabel)}</span>
                            ${isFav ? `<span class="tchat-orch-dd-btn-star">${PROVIDER_ICONS.starFilled}</span>` : ''}
                            ${ORCH_CHEVRON_SVG}
                        </button>
                        <button type="button" class="tchat-orch-dd-btn" data-orch-effort="${escHtml(stepKey)}" data-effort-cfg="${escHtml(effortKey)}" data-effort-auto="${effortAllowAuto ? '1' : '0'}" title="Reasoning effort for ${escHtml(title)}">
                            <span class="tchat-orch-dd-btn-label">${escHtml(effortLabel)}</span>
                            ${ORCH_CHEVRON_SVG}
                        </button>
                    </div>
                    ${fallbackHtml}
                    ${implCountHtml}
                </div>`;
        };

        const renderPresetsBarHtml = () => {
            const builtins = getBuiltInOrchPresets();
            const custom = Array.isArray(state.orchestrateConfig?.orchestrate_presets) ? state.orchestrateConfig.orchestrate_presets : [];
            const all = [...builtins, ...custom];
            const chips = all.map(p => {
                const active = orchPresetMatchesCurrent(p);
                const delBtn = p.builtin ? '' : `<span class="tchat-orch-preset-del" data-orch-preset-del="${escHtml(p.id)}" title="Delete preset">×</span>`;
                return `<button type="button" class="tchat-orch-preset-chip${active ? ' active' : ''}" data-orch-preset-id="${escHtml(p.id)}" title="Apply preset: ${escHtml(p.name)}">${escHtml(p.name)}${delBtn}</button>`;
            }).join('');
            return `${chips}<button type="button" class="tchat-orch-preset-chip save" id="tchat-orch-preset-save" title="Save current orchestration settings as a preset">+ Save</button>`;
        };

        const render = () => {
            const cfg = state.orchestrateConfig || {};
            const on = !!state.orchestrateEnabled;
            const starredOnly = !!cfg.orchestrate_starred_only;
            const favCount = (state.favModels || []).filter(id => state.models.some(m => m.val === id)).length;

            orchPopoverEl.innerHTML = `
                <div class="tchat-orch-head">
                    <span class="tchat-orch-title">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="6" height="6" rx="1.5"/><rect x="15" y="4" width="6" height="6" rx="1.5"/><rect x="9" y="14" width="6" height="6" rx="1.5"/><path d="M9 7h6"/><path d="M6 10v1.5a2 2 0 0 0 2 2h1"/><path d="M18 10v1.5a2 2 0 0 1-2 2h-1"/></svg>
                        Orchestration
                    </span>
                    <span class="tchat-orch-head-actions">
                        <button type="button" class="tchat-orch-star-toggle${starredOnly ? ' on' : ''}" id="tchat-orch-starred-toggle" aria-pressed="${starredOnly ? 'true' : 'false'}" title="Show only starred models in dropdowns">
                            ${starredOnly ? PROVIDER_ICONS.starFilled : PROVIDER_ICONS.starOutline}
                            <span>Starred${favCount ? ` (${favCount})` : ''}</span>
                        </button>
                        <button type="button" class="tchat-orch-pill-toggle${on ? ' on' : ''}" id="tchat-orch-toggle-pill">${on ? 'ON' : 'OFF'}</button>
                        <button type="button" class="tchat-orch-close" id="tchat-orch-close" aria-label="Close">×</button>
                    </span>
                </div>
                <div class="tchat-orch-presets">${renderPresetsBarHtml()}</div>
                <div class="tchat-orch-preview" id="tchat-orch-preview">${buildPreviewHtml()}</div>
                <div class="tchat-orch-steps">
                    ${renderStepCard(1, 'Plan / Scout', 'Read-only', 'scout', 'orchestrate_scout_model', 'orchestrate_scout_effort', true, 'scout_fb', 'orchestrate_scout_fallback_model')}
                    ${renderStepCard(2, 'Implement', 'Writer', 'impl', 'orchestrate_impl_model', 'orchestrate_impl_effort', false)}
                    ${renderStepCard(3, 'Review', 'Git diff', 'review', 'orchestrate_review_model', 'orchestrate_review_effort', true, 'review_fb', 'orchestrate_review_fallback_model')}
                </div>
                <div class="tchat-orch-checks">
                    <label class="tchat-orch-check">
                        <input type="checkbox" id="tchat-orch-adapt"${cfg.orchestrate_impl_use_selected !== false ? ' checked' : ''} />
                        <span>Adapt to composer model
                            <small>Uses selected Gemini to scout, or Codex/Pi/Kiro/Live to implement</small>
                        </span>
                    </label>
                    <label class="tchat-orch-check">
                        <input type="checkbox" id="tchat-orch-approveplan"${cfg.orchestrate_approve_plan ? ' checked' : ''} />
                        <span>Review plan before implementing
                            <small>Pause after Scout Brief for Allow / Edit / Comment / Deny</small>
                        </span>
                    </label>
                    <label class="tchat-orch-check">
                        <input type="checkbox" id="tchat-orch-autoreview"${cfg.orchestrate_auto_review ? ' checked' : ''} />
                        <span>Auto-review git diff after edits
                            <small>Runs Step 3 automatically when files change</small>
                        </span>
                    </label>
                    <label class="tchat-orch-check">
                        <input type="checkbox" id="tchat-orch-autofix"${cfg.orchestrate_auto_fix ? ' checked' : ''} />
                        <span>Auto-fix review issues
                            <small>Re-runs Implement → Review if verdict is NEEDS FIXES (max ${cfg.orchestrate_max_fixes || 2}×)</small>
                        </span>
                    </label>
                    <label class="tchat-orch-check">
                        <input type="checkbox" id="tchat-orch-browser-errs"${cfg.orchestrate_attach_browser_errors ? ' checked' : ''} />
                        <span>Auto-attach live browser errors
                            <small>Injects open Browser pane console &amp; network errors into Scout &amp; Review</small>
                        </span>
                    </label>
                </div>
                <div class="tchat-orch-foot">
                    <span>Right-click icon anytime</span>
                    <span class="tchat-orch-status" id="tchat-orch-status">Saved to config</span>
                </div>
            `;

            orchPopoverEl.querySelector('#tchat-orch-close')?.addEventListener('click', closeOrchestrateSettingsPopover);
            orchPopoverEl.querySelector('#tchat-orch-toggle-pill')?.addEventListener('click', (ev) => {
                setActiveChatOrchestrate(!state.orchestrateEnabled);
                ev.currentTarget.classList.toggle('on', state.orchestrateEnabled);
                ev.currentTarget.textContent = state.orchestrateEnabled ? 'ON' : 'OFF';
            });
            orchPopoverEl.querySelector('#tchat-orch-starred-toggle')?.addEventListener('click', () => {
                closeOrchSubMenu();
                commitPatch({ orchestrate_starred_only: !state.orchestrateConfig?.orchestrate_starred_only }, true);
            });
            orchPopoverEl.querySelectorAll('[data-orch-preset-id]').forEach(chip => {
                chip.addEventListener('click', (ev) => {
                    const delEl = ev.target.closest('[data-orch-preset-del]');
                    if (delEl) {
                        ev.stopPropagation();
                        const delId = delEl.dataset.orchPresetDel;
                        const nextList = (state.orchestrateConfig?.orchestrate_presets || []).filter(p => p.id !== delId);
                        commitPatch({ orchestrate_presets: nextList }, true);
                        return;
                    }
                    const pid = chip.dataset.orchPresetId;
                    const allPresets = [...getBuiltInOrchPresets(), ...(state.orchestrateConfig?.orchestrate_presets || [])];
                    const found = allPresets.find(p => p.id === pid);
                    if (!found) return;
                    closeOrchSubMenu();
                    commitPatch({
                        orchestrate_scout_model: found.scout_model || '',
                        orchestrate_impl_model: found.impl_model || 'codex:gpt-6-luna',
                        orchestrate_impl_count: 1,
                        orchestrate_impl_auto_agents: found.impl_auto_agents !== undefined ? !!found.impl_auto_agents : (Number(found.impl_count) > 1),
                        orchestrate_review_model: found.review_model || '',
                        orchestrate_scout_fallback_model: found.scout_fallback_model || '',
                        orchestrate_review_fallback_model: found.review_fallback_model || '',
                        orchestrate_scout_effort: found.scout_effort || 'low',
                        orchestrate_impl_effort: found.impl_effort || '',
                        orchestrate_review_effort: found.review_effort || 'low',
                        orchestrate_approve_plan: !!found.approve_plan,
                        orchestrate_auto_review: !!found.auto_review,
                        orchestrate_auto_fix: !!found.auto_fix,
                        orchestrate_impl_use_selected: !!found.adapt_selected,
                        orchestrate_attach_browser_errors: !!found.attach_browser_errors,
                    }, true);
                    syncStepAgentsFromConfig();
                    render();
                    positionPopover();
                    showChatToast(`Applied preset "${found.name}"`);
                });
            });
            orchPopoverEl.querySelector('#tchat-orch-preset-save')?.addEventListener('click', () => {
                const name = window.prompt('Preset name (e.g. Fast Fix, Deep Refactor):');
                if (name === null) return;
                const clean = name.trim().slice(0, 36);
                if (!clean) return;
                const cur = state.orchestrateConfig || {};
                const entry = {
                    id: 'p_' + Date.now().toString(36),
                    name: clean,
                    scout_model: cur.orchestrate_scout_model || '',
                    impl_model: cur.orchestrate_impl_model || 'codex:gpt-6-luna',
                    impl_count: 1,
                    impl_auto_agents: !!cur.orchestrate_impl_auto_agents,
                    review_model: cur.orchestrate_review_model || '',
                    scout_fallback_model: cur.orchestrate_scout_fallback_model || '',
                    review_fallback_model: cur.orchestrate_review_fallback_model || '',
                    scout_effort: cur.orchestrate_scout_effort || 'low',
                    impl_effort: cur.orchestrate_impl_effort || '',
                    review_effort: cur.orchestrate_review_effort || 'low',
                    approve_plan: !!cur.orchestrate_approve_plan,
                    auto_review: !!cur.orchestrate_auto_review,
                    auto_fix: !!cur.orchestrate_auto_fix,
                    adapt_selected: !!cur.orchestrate_impl_use_selected,
                    attach_browser_errors: !!cur.orchestrate_attach_browser_errors,
                };
                const existing = Array.isArray(cur.orchestrate_presets) ? cur.orchestrate_presets : [];
                commitPatch({ orchestrate_presets: [...existing.slice(-19), entry] }, true);
                showChatToast(`Saved preset "${clean}"`);
            });
            orchPopoverEl.querySelectorAll('[data-orch-agent]').forEach(btn => {
                btn.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    openAgentMenu(btn.dataset.orchAgent, btn, btn.dataset.auto === '1', btn.dataset.cfg, btn.dataset.none === '1');
                });
            });
            orchPopoverEl.querySelectorAll('[data-orch-model]').forEach(btn => {
                btn.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    openModelMenu(btn.dataset.orchModel, btn, btn.dataset.cfg);
                });
            });
            orchPopoverEl.querySelectorAll('[data-orch-effort]').forEach(btn => {
                btn.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    openEffortMenu(btn.dataset.orchEffort, btn, btn.dataset.effortCfg, btn.dataset.effortAuto === '1');
                });
            });
            orchPopoverEl.querySelector('#tchat-orch-auto-agents')?.addEventListener('change', (ev) => {
                commitPatch({ orchestrate_impl_auto_agents: ev.target.checked, orchestrate_impl_count: 1 }, true);
            });
            orchPopoverEl.querySelector('#tchat-orch-adapt')?.addEventListener('change', (ev) => {
                commitPatch({ orchestrate_impl_use_selected: ev.target.checked }, false);
            });
            orchPopoverEl.querySelector('#tchat-orch-approveplan')?.addEventListener('change', (ev) => {
                commitPatch({ orchestrate_approve_plan: ev.target.checked }, false);
            });
            orchPopoverEl.querySelector('#tchat-orch-autoreview')?.addEventListener('change', (ev) => {
                commitPatch({ orchestrate_auto_review: ev.target.checked }, false);
            });
            orchPopoverEl.querySelector('#tchat-orch-autofix')?.addEventListener('change', (ev) => {
                commitPatch({ orchestrate_auto_fix: ev.target.checked }, false);
            });
            orchPopoverEl.querySelector('#tchat-orch-browser-errs')?.addEventListener('change', (ev) => {
                commitPatch({ orchestrate_attach_browser_errors: ev.target.checked }, false);
            });
            if (!orchPopoverEl.dataset.lockDelegated) {
                orchPopoverEl.dataset.lockDelegated = '1';
                orchPopoverEl.addEventListener('click', (ev) => {
                    if (!ev.target.closest('[data-orch-lock-picks]')) return;
                    ev.stopPropagation();
                    commitPatch({ orchestrate_impl_use_selected: false }, true);
                });
            }
        };

        render();
        orchPopoverEl.classList.add('show');
        positionPopover();

        if (!state.orchestrateConfigLoaded) {
            loadOrchestrateConfig(true).then(() => {
                if (orchPopoverEl?.classList.contains('show')) {
                    syncStepAgentsFromConfig();
                    render();
                    positionPopover();
                }
            });
        }
        if (!state.models.length && !state.modelsLoading) {
            loadModels(false).then(() => {
                if (orchPopoverEl?.classList.contains('show')) {
                    render();
                    positionPopover();
                }
            });
        }

        const onDocClick = (ev) => {
            const inPop = orchPopoverEl && orchPopoverEl.contains(ev.target);
            const inMenu = orchDdMenuEl && orchDdMenuEl.contains(ev.target);
            const inAnchor = ev.target === anchorEl || anchorEl.contains(ev.target);
            if (!inMenu && orchActiveDdKey && !inPop) {
                closeOrchSubMenu();
            } else if (!inMenu && orchActiveDdKey && inPop && !ev.target.closest('.tchat-orch-dd-btn')) {
                closeOrchSubMenu();
            }
            if (!inPop && !inMenu && !inAnchor) {
                closeOrchestrateSettingsPopover();
            }
        };
        const onKey = (ev) => {
            if (ev.key === 'Escape') {
                if (orchActiveDdKey) closeOrchSubMenu();
                else closeOrchestrateSettingsPopover();
            }
        };
        setTimeout(() => {
            document.addEventListener('mousedown', onDocClick);
            document.addEventListener('keydown', onKey);
        }, 0);
        orchPopoverCleanup = () => {
            document.removeEventListener('mousedown', onDocClick);
            document.removeEventListener('keydown', onKey);
        };
    }

    function updateComposerMeta() {
        const chat = state.activeChat;
        const modelLabel = $('tchat-model-label');
        const modelIcon = $('tchat-model-btn-icon');
        const effortLabel = $('tchat-effort-label');
        const modeBtn = $('tchat-mode-btn');
        const modeLabel = $('tchat-mode-label');
        const toolsCount = $('tchat-tools-count');
        const ctxPill = $('tchat-ctx-pill');
        const usagePill = $('tchat-usage-pill');
        const toolsBtn = $('tchat-tools-btn');

        let selectedModel = chat?.model || state.selectedModel || '';
        const selectedProviderKey = providerForModelId(selectedModel);
        if (state.enabledProviders[selectedProviderKey] === false) {
            const fallback = state.models[0]?.val;
            if (fallback) {
                selectedModel = fallback;
                state.selectedModel = fallback;
                if (chat && chat.model !== fallback) {
                    chat.model = fallback;
                    fetch(`/api/chat/projects/${encodeURIComponent(state.project || '')}/threads/${encodeURIComponent(chat.id)}`, {
                        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ model: fallback }),
                    }).catch(() => {});
                }
            }
        }
        const selectedEffort = chat?.effort || state.selectedEffort || 'medium';
        const selectedMode = chat?.access_mode || state.selectedAccessMode || 'full';
        const selectedProvider = providerForModelId(selectedModel);
        const isCodex = selectedProvider === 'codex';
        state.selectedModel = selectedModel || state.selectedModel;
        state.selectedEffort = selectedEffort;
        state.selectedAccessMode = selectedMode;

        if (modelLabel) modelLabel.textContent = selectedModel ? shortModelName(selectedModel) : 'Model';
        if (modelIcon) modelIcon.innerHTML = providerIconHtml(selectedProvider);
        if (effortLabel) effortLabel.textContent = cap(selectedEffort);
        if (modeBtn) {
            modeBtn.classList.remove('access-full', 'access-ask', 'access-read');
            modeBtn.classList.add('access-' + selectedMode);
        }
        if (modeLabel) {
            modeLabel.textContent = selectedMode === 'ask' ? 'Ask approval' : (selectedMode === 'read' ? 'Read-only' : 'Full access');
        }
        if (toolsCount) {
            const isNativeProvider = selectedProvider === 'codex' || selectedProvider === 'pi' || selectedProvider === 'kiro';
            toolsCount.classList.toggle('is-provider-icon', isNativeProvider);
            if (isNativeProvider) {
                toolsCount.innerHTML = providerIconHtml(selectedProvider);
                toolsCount.title = `${providerBadgeText(selectedProvider)} native tools`;
            } else {
                toolsCount.textContent = String((chat?.enabled_tools || []).length);
                toolsCount.removeAttribute('title');
            }
        }
        if (toolsBtn) {
            toolsBtn.title = isCodex
                ? 'Codex uses its native app-server tools (shell, patch, MCP)'
                : (selectedProvider === 'pi'
                    ? 'Pi uses its configured native tools and access mode'
                    : (selectedProvider === 'kiro'
                        ? 'Kiro uses its native ACP tools, agents, and MCP servers'
                        : (selectedProvider === 'ollama'
                            ? 'Configure tools for this Ollama chat (requires a tool-capable model)'
                            : (selectedProvider === 'live'
                                ? 'Configure Gemini Live tools for this chat'
                                : 'Configure Gemini CLI tools for this chat'))));
            toolsBtn.style.opacity = (selectedProvider === 'gemini' || selectedProvider === 'ollama' || selectedProvider === 'live') ? '1' : '0.65';
            toolsBtn.disabled = false;
        }
        const ctxTokens = Number(chat?.context_tokens || 0);
        const ctxPct = Math.min(100, Math.round((ctxTokens / Math.max(1, state.contextBudget)) * 100));
        if (ctxPill) {
            ctxPill.hidden = true;
            ctxPill.textContent = `${ctxPct}% ctx`;
        }
        if (usagePill) {
            const ctxColor = ctxPct < 50 ? '#6ee7b7' : (ctxPct < 75 ? '#fde68a' : (ctxPct < 90 ? '#fdba74' : '#fca5a5'));
            if (state.usage) {
                const usageTxt = `${state.usage.today_total || 0}/${state.usage.daily_soft_cap || 200}`;
                usagePill.innerHTML = `<span class="tchat-upill-ctx" style="color:${ctxColor};">${ctxPct}%</span><span class="tchat-upill-sep" aria-hidden="true">|</span><span class="tchat-upill-req">${escHtml(usageTxt)}</span>`;
                usagePill.title = `Context ${ctxPct}% (~${ctxTokens.toLocaleString()} / ${state.contextBudget.toLocaleString()} tokens) · Today's Gemini CLI requests: ${usageTxt} (${state.usage.date}) — click for Quota, Context & Telemetry`;
            } else {
                usagePill.innerHTML = `<span class="tchat-upill-ctx" style="color:${ctxColor};">${ctxPct}%</span>`;
                usagePill.title = `Context ${ctxPct}% (~${ctxTokens.toLocaleString()} / ${state.contextBudget.toLocaleString()} tokens) — click for Quota, Context & Telemetry`;
            }
        }
        const sendBtn = $('tchat-send-btn');
        const orchBtn = $('tchat-orchestrate-btn');
        if (orchBtn) {
            const on = !!state.orchestrateEnabled;
            orchBtn.classList.toggle('active', on);
            orchBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
            const prev = resolveOrchestratePreview();
            const revPart = state.orchestrateConfig?.orchestrate_auto_review ? ` → ${prev.review}` : '';
            orchBtn.title = on
                ? `Orchestrate ON: ${prev.scout} → ${prev.impl}${revPart} (click off · right-click settings)`
                : `Orchestrate OFF · Right-click to configure (${prev.scout} → ${prev.impl})`;
        }
        const activeStreaming = isActiveChatStreaming();
        state.streaming = activeStreaming;
        if (sendBtn) {
            sendBtn.classList.toggle('stop', activeStreaming);
            sendBtn.title = activeStreaming ? 'Stop generation' : 'Send (Enter) · Empty Enter sends "continue"';
            sendBtn.innerHTML = activeStreaming
                ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>'
                : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
        }
        syncComposerEjectButton();
        syncLiveVoiceButton();
        renderQuotaIndicator();
        fitComposerFooterSingleLine(true);
    }

    function toolStatusIconSvg(status) {
        if (status === 'running') {
            return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`;
        }
        if (status === 'done') {
            return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.8-5"/></svg>`;
        }
        if (status === 'error' || status === 'denied') {
            return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/></svg>`;
        }
        if (status === 'waiting_approval') {
            return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;
        }
        return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="9" y1="12" x2="15" y2="12"/></svg>`;
    }

    function formatToolDuration(ms) {
        if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
        const sec = ms / 1000;
        if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)}s`;
        const whole = Math.round(sec);
        const m = Math.floor(whole / 60);
        const s = whole % 60;
        return `${m}m ${String(s).padStart(2, '0')}s`;
    }

    function formatClockTime(isoStr) {
        if (!isoStr) return '';
        try {
            const d = new Date(isoStr);
            if (Number.isNaN(d.getTime())) return '';
            return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        } catch (_) {
            return '';
        }
    }

    function formatLiveElapsed(ms) {
        if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
        const sec = ms / 1000;
        if (sec < 60) return `${sec.toFixed(1)}s`;
        const whole = Math.floor(sec);
        const m = Math.floor(whole / 60);
        const s = whole % 60;
        return `${m}m ${String(s).padStart(2, '0')}s`;
    }

    const CP_FILE_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M9 15h6M9 11h3"/></svg>`;

    function renderCheckpointBar(m) {
        const cp = m?.checkpoint;
        if (!cp || !cp.turn_id || !cp.file_count) return '';
        const reverted = Boolean(cp.reverted);
        const count = Number(cp.file_count) || 0;
        const ins = Number(cp.insertions) || 0;
        const dels = Number(cp.deletions) || 0;
        const tid = escHtml(cp.turn_id);
        return `
            <div class="tchat-cp-bar ${reverted ? 'reverted' : ''}" data-cp-turn="${tid}">
                <span class="tchat-cp-summary">
                    ${CP_FILE_ICON_SVG}
                    <span>${count} file${count === 1 ? '' : 's'} changed</span>
                    <span class="tchat-cp-ins">+${ins}</span>
                    <span class="tchat-cp-del">−${dels}</span>
                    ${reverted ? '<span class="tchat-cp-reverted-pill">Undone</span>' : ''}
                </span>
                <span class="tchat-cp-actions">
                    <button type="button" class="tchat-cp-btn" data-cp-review="${tid}" title="Review exact changes from this turn">Review</button>
                    ${reverted
                        ? `<button type="button" class="tchat-cp-btn redo" data-cp-redo="${tid}" title="Re-apply this turn's file changes">Redo</button>`
                        : `<button type="button" class="tchat-cp-btn undo" data-cp-undo="${tid}" title="Undo only this turn's file changes">Undo</button>`}
                </span>
            </div>`;
    }

    async function mutateTurnCheckpoint(turnId, action, onlyFiles = null) {
        if (!state.project || !state.activeChat || !turnId) return null;
        if (!onlyFiles && action === 'undo') {
            const msg = (state.activeChat.messages || []).find(m => m.id === turnId);
            const count = Number(msg?.checkpoint?.file_count || 0);
            const preview = (msg?.checkpoint?.files || []).slice(0, 6).map(f => `• ${f.status === 'added' ? 'Delete' : 'Restore'} ${f.path}`).join('\n');
            const more = count > 6 ? `\n…and ${count - 6} more file(s)` : '';
            const ok = await showConfirmDialog(
                'Undo Turn Changes',
                `Revert ${count} file${count === 1 ? '' : 's'} from this turn?\n\n${preview}${more}`,
                'Undo',
                'Cancel'
            );
            if (!ok) return null;
        }
        try {
            const res = await fetch(
                `/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(state.activeChat.id)}/turns/${encodeURIComponent(turnId)}/${action}`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(onlyFiles ? { files: onlyFiles } : {}),
                }
            );
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || `Could not ${action} changes`);
            const msg = (state.activeChat.messages || []).find(m => m.id === turnId);
            if (msg && data.checkpoint) msg.checkpoint = data.checkpoint;
            renderActiveChat(false);
            const touched = (data.restored?.length || 0) + (data.removed?.length || 0);
            const skipNote = data.skipped?.length ? ` (${data.skipped.length} skipped)` : '';
            showChatToast(`${action === 'undo' ? 'Undid' : 'Re-applied'} ${touched} file${touched === 1 ? '' : 's'}${skipNote}`);
            return data;
        } catch (err) {
            showChatToast(err.message || `Could not ${action} changes`);
            return null;
        }
    }

    function renderUnifiedDiffLines(diffText, binary, status) {
        if (binary) return `<div class="tchat-dline meta" style="padding:14px;">Binary file (${escHtml(status)}) — inline preview unavailable. Undo/Redo still restores it.</div>`;
        if (!diffText) return `<div class="tchat-dline meta" style="padding:14px;">No textual diff available.</div>`;
        return diffText.split('\n').map(line => {
            let cls = '';
            if (line.startsWith('+++') || line.startsWith('---')) cls = 'meta';
            else if (line.startsWith('@@')) cls = 'hunk';
            else if (line.startsWith('+')) cls = 'add';
            else if (line.startsWith('-')) cls = 'del';
            return `<div class="tchat-dline ${cls}">${escHtml(line || ' ')}</div>`;
        }).join('');
    }

    async function openTurnDiffModal(turnId) {
        if (!state.project || !state.activeChat || !turnId) return;
        let modal = $('tchat-cp-diff-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'tchat-cp-diff-modal';
            modal.className = 'tchat-cp-modal';
            modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.remove('show'); });
            document.body.appendChild(modal);
        }
        modal.innerHTML = `<div class="tchat-cp-dialog"><div class="tchat-cp-modal-head"><div class="tchat-cp-modal-title">Loading turn diff…</div><button type="button" class="tbr-icon-btn" id="tchat-cp-close">×</button></div></div>`;
        modal.querySelector('#tchat-cp-close').onclick = () => modal.classList.remove('show');
        modal.classList.add('show');

        try {
            const res = await fetch(
                `/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(state.activeChat.id)}/turns/${encodeURIComponent(turnId)}/diff`,
                { cache: 'no-store' }
            );
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not load turn diff');

            let selectedIdx = 0;
            const paint = () => {
                const files = data.files || [];
                const active = files[selectedIdx] || null;
                const allReverted = Boolean(data.reverted);
                modal.innerHTML = `
                    <div class="tchat-cp-dialog">
                        <div class="tchat-cp-modal-head">
                            <div class="tchat-cp-modal-title">
                                <span>Turn Changes · ${files.length} file${files.length === 1 ? '' : 's'}</span>
                                <span class="tchat-cp-ins">+${Number(data.total_insertions) || 0}</span>
                                <span class="tchat-cp-del">−${Number(data.total_deletions) || 0}</span>
                                ${allReverted ? '<span class="tchat-cp-reverted-pill">Undone</span>' : ''}
                            </div>
                            <div class="tchat-cp-actions">
                                ${allReverted
                                    ? `<button type="button" class="tchat-cp-btn redo" id="tchat-cp-all-btn">Redo all</button>`
                                    : `<button type="button" class="tchat-cp-btn undo" id="tchat-cp-all-btn">Undo all</button>`}
                                <button type="button" class="tbr-icon-btn" id="tchat-cp-close" aria-label="Close">×</button>
                            </div>
                        </div>
                        <div class="tchat-cp-modal-body">
                            <div class="tchat-cp-filelist">
                                ${files.map((f, i) => {
                                    const badge = f.status === 'added' ? 'A' : (f.status === 'deleted' ? 'D' : 'M');
                                    return `
                                        <button type="button" class="tchat-cp-file ${i === selectedIdx ? 'active' : ''} ${f.reverted ? 'reverted' : ''}" data-cp-fidx="${i}" title="${escHtml(f.path)}">
                                            <span class="tchat-cp-status ${escHtml(f.status)}">${badge}</span>
                                            <span class="tchat-cp-fpath">${escHtml(f.path)}</span>
                                            <span class="tchat-cp-fstats">
                                                ${f.insertions ? `<span class="tchat-cp-ins">+${f.insertions}</span>` : ''}
                                                ${f.deletions ? `<span class="tchat-cp-del">−${f.deletions}</span>` : ''}
                                            </span>
                                        </button>`;
                                }).join('')}
                            </div>
                            <div class="tchat-cp-diffview">
                                ${active ? `
                                    <div class="tchat-cp-diffhead">
                                        <span>${escHtml(active.path)}</span>
                                        <div class="tchat-cp-actions">
                                            ${active.reverted
                                                ? `<button type="button" class="tchat-cp-btn redo" id="tchat-cp-one-btn">Redo file</button>`
                                                : `<button type="button" class="tchat-cp-btn undo" id="tchat-cp-one-btn">Undo file</button>`}
                                        </div>
                                    </div>
                                    <div class="tchat-cp-diffcode">${renderUnifiedDiffLines(active.diff, active.binary, active.status)}</div>
                                ` : '<div class="tchat-dline meta" style="padding:16px;">No files changed.</div>'}
                            </div>
                        </div>
                    </div>`;
                modal.querySelector('#tchat-cp-close').onclick = () => modal.classList.remove('show');
                modal.querySelectorAll('[data-cp-fidx]').forEach(btn => {
                    btn.onclick = () => { selectedIdx = Number(btn.dataset.cpFidx); paint(); };
                });
                modal.querySelector('#tchat-cp-all-btn')?.addEventListener('click', async () => {
                    const nextAct = allReverted ? 'redo' : 'undo';
                    const resMut = await mutateTurnCheckpoint(turnId, nextAct);
                    if (resMut?.checkpoint) {
                        data.reverted = resMut.checkpoint.reverted;
                        const statusMap = new Map((resMut.checkpoint.files || []).map(x => [x.path, x.reverted]));
                        files.forEach(x => { if (statusMap.has(x.path)) x.reverted = statusMap.get(x.path); });
                        paint();
                    }
                });
                modal.querySelector('#tchat-cp-one-btn')?.addEventListener('click', async () => {
                    if (!active) return;
                    const nextAct = active.reverted ? 'redo' : 'undo';
                    const resMut = await mutateTurnCheckpoint(turnId, nextAct, [active.path]);
                    if (resMut?.checkpoint) {
                        data.reverted = resMut.checkpoint.reverted;
                        const statusMap = new Map((resMut.checkpoint.files || []).map(x => [x.path, x.reverted]));
                        files.forEach(x => { if (statusMap.has(x.path)) x.reverted = statusMap.get(x.path); });
                        paint();
                    }
                });
            };
            paint();
        } catch (err) {
            modal.innerHTML = `<div class="tchat-cp-dialog" style="height:auto;max-width:440px;padding:18px;"><div style="color:#fca5a5;margin-bottom:12px;">${escHtml(err.message || 'Could not load diff')}</div><button type="button" class="tchat-cp-btn" id="tchat-cp-close">Close</button></div>`;
            modal.querySelector('#tchat-cp-close').onclick = () => modal.classList.remove('show');
        }
    }

    let _liveTimerId = null;
    function ensureLiveElapsedTimer() {
        if (_liveTimerId) return;
        _liveTimerId = setInterval(() => {
            const run = getActiveRun(state.project, state.activeChat?.id);
            const hasAnyRuns = getMergedRunningAgents().length > 0;
            if (!run && !hasAnyRuns) {
                document.querySelectorAll('.tchat-meta-spin').forEach(node => node.remove());
                clearInterval(_liveTimerId);
                _liveTimerId = null;
                return;
            }
            if (run && run.startedAtMs) {
                const elapsedMs = Math.max(0, Date.now() - run.startedAtMs);
                const msgId = run.liveAssistant?.id;
                if (msgId) {
                    const el = document.querySelector(`.tchat-msg.assistant[data-msg-id="${CSS.escape(msgId)}"] .tchat-elapsed`);
                    if (el) {
                        el.textContent = ` · ${formatLiveElapsed(elapsedMs)}`;
                    }
                }
            }
            if (state.runningPopoverOpen) {
                document.querySelectorAll('#tchat-running-popover [data-run-started-ms]').forEach(el => {
                    const sMs = Number(el.dataset.runStartedMs) || 0;
                    if (sMs > 0) el.textContent = formatLiveElapsed(Math.max(0, Date.now() - sMs));
                });
            }
        }, 100);
    }

    function toolStatusLabel(status, tc) {
        if (status === 'running') return 'Running…';
        if (status === 'done') {
            const dur = formatToolDuration(tc?.elapsed_ms);
            return dur || 'Done';
        }
        if (status === 'error') return 'Failed';
        if (status === 'denied') return 'Denied';
        if (status === 'waiting_approval') return 'Approval';
        if (status === 'interrupted') return 'Stopped';
        return status || 'Done';
    }

    function formatToolSummary(tc) {
        const name = String(tc.name || 'tool');
        const args = tc.args && typeof tc.args === 'object' ? tc.args : {};
        if (name === 'codex_shell' || name === 'run_powershell' || name === 'run_shell_command') {
            let cmd = String(args.command || args.cmd || '').trim();
            // Strip verbose pwsh.exe / powershell.exe -Command wrapper for readable previews
            const wrapped = cmd.match(/(?:pwsh|powershell)(?:\.exe)?["']?\s+(?:-\w+\s+)*-Command\s+['"]?([\s\S]+?)['"]?$/i);
            if (wrapped && wrapped[1]) cmd = wrapped[1].trim();
            cmd = cmd.replace(/\s+/g, ' ');
            return cmd.length > 100 ? cmd.slice(0, 97) + '…' : cmd;
        }
        if (name === 'codex_file_change' && Array.isArray(args.files)) {
            const joined = args.files.filter(Boolean).join(', ');
            return joined.length > 100 ? joined.slice(0, 97) + '…' : joined;
        }
        if (args.path || args.file_path || args.filename) {
            return String(args.path || args.file_path || args.filename);
        }
        if (args.query) {
            return String(args.query);
        }
        const raw = Object.keys(args).length ? JSON.stringify(args) : '';
        return raw.length > 90 ? raw.slice(0, 87) + '…' : raw;
    }

    function parsePlanOptions(rawText) {
        const text = String(rawText || '');
        if (!text) return [];
        const questions = [];
        let currentQ = null;
        let inCodeFence = false;

        const stripMd = (s) => String(s || '')
            .replace(/\*\*/g, '')
            .replace(/__/g, '')
            .replace(/`([^`]*)`/g, '$1')
            .trim();

        const flushQuestion = () => {
            if (currentQ && currentQ.options.length >= 2) {
                questions.push(currentQ);
            }
            currentQ = null;
        };

        for (const rawLine of text.split(/\r?\n/)) {
            const trimmed = rawLine.trim();
            if (/^```/.test(trimmed)) {
                inCodeFence = !inCodeFence;
                continue;
            }
            if (inCodeFence) continue;
            if (!trimmed) continue;

            const clean = stripMd(trimmed.replace(/^#{1,6}\s+/, ''));
            if (!clean) continue;

            // Check option line first when inside a question (handles sequential a, b, c...)
            if (currentQ) {
                const expectedLetter = String.fromCharCode(97 + currentQ.options.length);
                const optClean = clean.replace(/^[-*]\s+/, '').trim();
                const optMatch = optClean.match(/^(?:\(([a-hA-H])\)|\[([a-hA-H])\]|([a-hA-H])[.):])\s+(.+)$/);
                if (optMatch) {
                    const letter = String(optMatch[1] || optMatch[2] || optMatch[3] || '').toLowerCase();
                    if (letter === expectedLetter) {
                        const rest = optMatch[4].trim();
                        const sep = rest.match(/^(.*?)\s+(?:-|—|–)\s+(.+)$/) || rest.match(/^([^:]{2,55}):\s+(.+)$/);
                        const title = (sep ? sep[1] : rest).trim();
                        const desc = (sep ? sep[2] : '').trim();
                        currentQ.options.push({
                            key: letter,
                            title,
                            desc,
                            isOther: /^(?:other|custom|specify)\b/i.test(title),
                        });
                        continue;
                    }
                }
            }

            // Check question header: [1]: ..., Q1: ..., 1. ...? / 1. ...:
            const qBracket = clean.match(/^\[(\d{1,2})\]:?\s+(.+)$/);
            const qPrefix = clean.match(/^Q(\d{1,2})[.:)]\s+(.+)$/i);
            const qNum = clean.match(/^(\d{1,2})[.)]\s+(.+)$/);
            if (qBracket || qPrefix || qNum) {
                flushQuestion();
                const m = qBracket || qPrefix || qNum;
                currentQ = {
                    id: m[1],
                    question: m[2].trim(),
                    options: [],
                };
                continue;
            }

            // Non-option prose ends the current question block
            if (currentQ) {
                flushQuestion();
            }
        }
        flushQuestion();
        return questions;
    }

    function getPlanSelectionState(key) {
        let entry = state.planOptionSelections.get(key);
        if (!entry) {
            entry = { answers: {}, otherText: {}, extraNote: '' };
            state.planOptionSelections.set(key, entry);
        }
        return entry;
    }

    function buildPlanAnswersSummary(key, questions) {
        const sel = state.planOptionSelections.get(key);
        if (!sel) return { codeList: [], lines: [], extra: '' };
        const codeList = [];
        const lines = [];
        for (const q of questions) {
            const pickedKey = sel.answers[q.id];
            if (!pickedKey) continue;
            const opt = q.options.find(o => o.key === pickedKey);
            if (!opt) continue;
            const custom = opt.isOther ? String(sel.otherText[q.id] || '').trim() : '';
            codeList.push(`${q.id}=${opt.key}`);
            const label = custom ? `${opt.title}: ${custom}` : opt.title;
            lines.push(`- [${q.id}] ${q.question} -> ${opt.key}. ${label}`);
        }
        const extra = String(sel.extraNote || '').trim();
        return { codeList, lines, extra };
    }

    function buildPlanAnswersText(key, questions) {
        const { codeList, lines, extra } = buildPlanAnswersSummary(key, questions);
        const parts = [];
        if (codeList.length) {
            parts.push(`Selected answers: ${codeList.join(', ')}`);
            parts.push(lines.join('\n'));
        }
        if (extra) {
            parts.push(`Additional notes: ${extra}`);
        }
        return parts.join('\n\n').trim();
    }

    function renderPlanOptionsInner(key, questions, mode, approvalId) {
        const sel = getPlanSelectionState(key);
        const { codeList, extra } = buildPlanAnswersSummary(key, questions);
        const hasAny = codeList.length > 0 || Boolean(extra);
        const pillText = codeList.length ? codeList.join(', ') : `0/${questions.length} selected`;

        const qHtml = questions.map(q => {
            const pickedKey = sel.answers[q.id] || '';
            const pickedOpt = q.options.find(o => o.key === pickedKey) || null;
            const optsHtml = q.options.map(opt => {
                const isSel = pickedKey === opt.key;
                return `
                    <button type="button" class="tchat-plan-opt-btn ${isSel ? 'selected' : ''}" data-plan-key="${escHtml(key)}" data-plan-qid="${escHtml(q.id)}" data-plan-opt="${escHtml(opt.key)}">
                        <span class="tchat-plan-opt-key">${escHtml(opt.key)}</span>
                        <span class="tchat-plan-opt-text">
                            <span class="tchat-plan-opt-title">${escHtml(opt.title)}</span>${opt.desc ? `<span class="tchat-plan-opt-desc">— ${escHtml(opt.desc)}</span>` : ''}
                        </span>
                        ${isSel ? `<span class="tchat-plan-opt-check">${CHECK_ICON_SVG}</span>` : ''}
                    </button>`;
            }).join('');

            const otherHtml = pickedOpt?.isOther ? `
                <div class="tchat-plan-other-wrap">
                    <input type="text" class="tchat-plan-other-input" data-plan-other="${escHtml(key)}" data-plan-qid="${escHtml(q.id)}" value="${escHtml(sel.otherText[q.id] || '')}" placeholder="Specify your preference for [${escHtml(q.id)}]…" />
                </div>` : '';

            return `
                <div class="tchat-plan-q">
                    <div class="tchat-plan-q-title">
                        <span class="tchat-plan-q-num">[${escHtml(q.id)}]</span>
                        <span>${escHtml(q.question)}</span>
                    </div>
                    <div class="tchat-plan-opt-list">${optsHtml}</div>
                    ${otherHtml}
                </div>`;
        }).join('');

        const footHtml = mode === 'approval'
            ? `
                <input type="text" class="tchat-plan-extra-input" data-plan-extra="${escHtml(key)}" value="${escHtml(sel.extraNote || '')}" placeholder="Optional extra details…" />
                <button type="button" class="tchat-plan-comment-replan" data-plan-submit="replan" data-plan-key="${escHtml(key)}" data-approval-id="${escHtml(approvalId)}" ${hasAny ? '' : 'disabled'}>New Plan</button>
                <button type="button" class="tchat-plan-comment-send" data-plan-submit="comment" data-plan-key="${escHtml(key)}" data-approval-id="${escHtml(approvalId)}" ${hasAny ? '' : 'disabled'}>Implement</button>`
            : `
                <input type="text" class="tchat-plan-extra-input" data-plan-extra="${escHtml(key)}" value="${escHtml(sel.extraNote || '')}" placeholder="Optional extra details…" />
                <button type="button" class="tchat-plan-comment-send" data-plan-submit="send" data-plan-key="${escHtml(key)}" ${hasAny ? '' : 'disabled'}>Send Answers</button>`;

        return `
            <div class="tchat-plan-opt-head">
                <span class="tchat-plan-opt-head-left">
                    <span>Select Options</span>
                    <span class="tchat-plan-opt-pill">${escHtml(pillText)}</span>
                </span>
                ${hasAny ? `<button type="button" class="tchat-plan-opt-clear" data-plan-clear="${escHtml(key)}">Clear</button>` : ''}
            </div>
            ${qHtml}
            <div class="tchat-plan-opt-foot">${footHtml}</div>`;
    }

    function renderPlanOptionsPanel(key, rawText, mode, approvalId) {
        const questions = parsePlanOptions(rawText);
        if (!questions.length) return '';
        state.parsedPlanCache.set(key, { questions, mode, approvalId });
        return `<div class="tchat-plan-options" data-plan-panel="${escHtml(key)}">${renderPlanOptionsInner(key, questions, mode, approvalId)}</div>`;
    }

    function refreshPlanOptionsDom(key, focusOtherQid = '') {
        const meta = state.parsedPlanCache.get(key);
        const panel = document.querySelector(`.tchat-plan-options[data-plan-panel="${CSS.escape(key)}"]`);
        if (!meta || !panel) return;
        panel.innerHTML = renderPlanOptionsInner(key, meta.questions, meta.mode, meta.approvalId);
        if (focusOtherQid) {
            const inp = panel.querySelector(`.tchat-plan-other-input[data-plan-qid="${CSS.escape(focusOtherQid)}"]`);
            if (inp) setTimeout(() => inp.focus(), 0);
        }
    }

    function syncPlanOptionsFooterState(key) {
        const meta = state.parsedPlanCache.get(key);
        const panel = document.querySelector(`.tchat-plan-options[data-plan-panel="${CSS.escape(key)}"]`);
        if (!meta || !panel) return;
        const { codeList, extra } = buildPlanAnswersSummary(key, meta.questions);
        const hasAny = codeList.length > 0 || Boolean(extra);
        const pill = panel.querySelector('.tchat-plan-opt-pill');
        if (pill) pill.textContent = codeList.length ? codeList.join(', ') : `0/${meta.questions.length} selected`;
        panel.querySelectorAll('[data-plan-submit]').forEach(b => { b.disabled = !hasAny; });
    }

    function renderToolCard(tc, segKey) {
        const status = tc.status || 'running';
        const argsPretty = tc.args && Object.keys(tc.args).length ? JSON.stringify(tc.args, null, 2) : '';
        const shortPreview = formatToolSummary(tc);
        const bodyParts = [];
        if (argsPretty) {
            bodyParts.push('ARGS:\n' + argsPretty);
        }
        if (tc.result) {
            bodyParts.push('RESULT:\n' + tc.result);
        }
        let approvalHtml = '';
        if (status === 'waiting_approval' && tc.approval_id) {
            const isPlanGate = tc.name === 'plan_approval';
            const briefVal = isPlanGate ? String(tc.args?.brief || '') : '';
            const optionsHtml = isPlanGate ? renderPlanOptionsPanel(tc.approval_id, briefVal, 'approval', tc.approval_id) : '';
            approvalHtml = isPlanGate
                ? `
                <div class="tchat-approval-bar" data-approval-id="${escHtml(tc.approval_id)}">
                    <span style="color:#fcd34d;font-weight:600;margin-right:auto;">Proceed with implementation?</span>
                    <button type="button" class="tchat-approve-allow" onclick="window._tuiChatDecide('${escHtml(tc.approval_id)}','allow')">Allow</button>
                    <button type="button" class="tchat-approve-edit" onclick="window._tuiTogglePlanEdit('${escHtml(tc.approval_id)}')">Edit</button>
                    <button type="button" class="tchat-approve-comment" onclick="window._tuiTogglePlanComment('${escHtml(tc.approval_id)}')">Comment</button>
                    <button type="button" class="tchat-approve-deny" onclick="window._tuiChatDecide('${escHtml(tc.approval_id)}','deny')">Deny</button>
                </div>
                ${optionsHtml}
                <div class="tchat-plan-edit-box" id="tchat-plan-edit-${escHtml(tc.approval_id)}">
                    <textarea class="tchat-plan-edit-ta" id="tchat-plan-edit-ta-${escHtml(tc.approval_id)}" placeholder="Edit the Scout Brief before implementing…">${escHtml(briefVal)}</textarea>
                    <div class="tchat-plan-edit-actions">
                        <button type="button" class="tchat-edit-btn" onclick="window._tuiTogglePlanEdit('${escHtml(tc.approval_id)}')">Cancel</button>
                        <button type="button" class="tchat-plan-comment-send" onclick="window._tuiSubmitPlanEdit('${escHtml(tc.approval_id)}')">Save &amp; Implement</button>
                    </div>
                </div>
                <div class="tchat-plan-comment-box" id="tchat-plan-comment-${escHtml(tc.approval_id)}">
                    <input type="text" class="tchat-plan-comment-input" id="tchat-plan-comment-input-${escHtml(tc.approval_id)}" placeholder="Write feedback, then choose New Plan or Implement…" />
                    <button type="button" class="tchat-plan-comment-replan" onclick="window._tuiSubmitPlanComment('${escHtml(tc.approval_id)}','replan')">New Plan</button>
                    <button type="button" class="tchat-plan-comment-send" onclick="window._tuiSubmitPlanComment('${escHtml(tc.approval_id)}','comment')">Implement</button>
                </div>`
                : `
                <div class="tchat-approval-bar" data-approval-id="${escHtml(tc.approval_id)}">
                    <span style="color:#fcd34d;font-weight:600;margin-right:auto;">Approval required</span>
                    <button type="button" class="tchat-approve-allow" onclick="window._tuiChatDecide('${escHtml(tc.approval_id)}','allow')">Allow</button>
                    <button type="button" class="tchat-approve-all" onclick="window._tuiChatDecide('${escHtml(tc.approval_id)}','allow_all')">Allow all</button>
                    <button type="button" class="tchat-approve-deny" onclick="window._tuiChatDecide('${escHtml(tc.approval_id)}','deny')">Deny</button>
                </div>`;
        }
        const chevron = `<svg class="tchat-tool-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>`;
        const segAttr = segKey ? ` data-seg-key="${escHtml(segKey)}"` : '';
        return `
            <details class="tchat-tool-card status-${escHtml(status)}" data-tc-id="${escHtml(tc.id)}"${segAttr} ${status === 'waiting_approval' ? 'open' : ''}>
                <summary>
                    <span class="tchat-tool-status-icon ${escHtml(status)}">${toolStatusIconSvg(status)}</span>
                    <span class="tchat-tool-name">${escHtml(tc.name || 'tool')}</span>
                    <span class="tchat-tool-preview" title="${escHtml(shortPreview)}">${escHtml(shortPreview)}</span>
                    <span class="tchat-tool-state ${escHtml(status)}">${escHtml(toolStatusLabel(status, tc))}</span>
                    ${chevron}
                </summary>
                ${approvalHtml}
                ${bodyParts.length ? `<div class="tchat-tool-body">${escHtml(bodyParts.join('\n\n'))}</div>` : ''}
            </details>`;
    }

    function imageSrcFromAtt(a) {
        if (!a) return '';
        if (a.url) return a.url;
        if (a.data) return `data:${a.mime || 'image/png'};base64,${a.data}`;
        return '';
    }

    function shortUrlHost(url) {
        try {
            const u = new URL(url);
            return u.host + (u.pathname && u.pathname !== '/' ? u.pathname : '');
        } catch (_) {
            return String(url || '').slice(0, 42);
        }
    }

    function renderSentElementCard(el) {
        const tag = String(el.tag || 'element');
        const sel = String(el.selector || tag);
        const imgUrl = el.image?.url || '';
        const errCount = Array.isArray(el.recent_errors) ? el.recent_errors.length : 0;
        const rect = el.rect || {};
        const dimTxt = rect.width && rect.height ? `${rect.width}×${rect.height}` : '';
        const subParts = [shortUrlHost(el.url)];
        if (dimTxt) subParts.push(dimTxt);
        if (errCount) subParts.push(`${errCount} err${errCount === 1 ? '' : 's'}`);
        const thumbHtml = imgUrl
            ? `<img src="${escHtml(imgUrl)}" alt="Element preview" data-preview-src="${escHtml(imgUrl)}" />`
            : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 9h6M9 13h4"/></svg>`;
        const chevron = `<svg class="tchat-el-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`;
        const stylesStr = el.styles && typeof el.styles === 'object'
            ? Object.entries(el.styles).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ')
            : '';
        return `
            <details class="tchat-msg-el-card">
                <summary>
                    <span class="tchat-el-thumb">${thumbHtml}</span>
                    <span class="tchat-el-info" style="padding-right:0;">
                        <span class="tchat-el-title"><span class="tchat-el-tag-badge">&lt;${escHtml(tag)}&gt;</span><span class="tchat-el-sel">${escHtml(sel)}</span></span>
                        <span class="tchat-el-sub">${errCount ? '<span class="tchat-el-err-dot"></span>' : ''}${escHtml(subParts.filter(Boolean).join(' · '))}</span>
                    </span>
                    ${chevron}
                </summary>
                <div class="tchat-msg-el-body">
                    ${el.url ? `<div class="tchat-msg-el-row"><b>URL</b><span>${escHtml(el.url)}</span></div>` : ''}
                    ${el.text ? `<div class="tchat-msg-el-row"><b>Text</b><span>${escHtml(el.text)}</span></div>` : ''}
                    ${stylesStr ? `<div class="tchat-msg-el-row"><b>Style</b><span>${escHtml(stylesStr)}</span></div>` : ''}
                    ${el.outerHTML ? `<pre class="tchat-msg-el-code">${escHtml(el.outerHTML)}</pre>` : ''}
                    ${errCount ? `<div class="tchat-msg-el-row"><b style="color:#fca5a5;">Errors</b><span>${el.recent_errors.map(er => escHtml(er.text || er)).join(' | ')}</span></div>` : ''}
                </div>
            </details>`;
    }

    function openMessageHistoryModal(msgId) {
        if (!state.activeChat || !msgId) return;
        const msg = (state.activeChat.messages || []).find(m => m && m.id === msgId);
        const history = Array.isArray(msg?.edit_history) ? msg.edit_history : [];
        if (!msg || !history.length) return;

        let modal = $('tchat-history-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'tchat-history-modal';
            modal.className = 'tchat-cp-modal';
            modal.addEventListener('click', (e) => {
                if (e.target === modal) modal.classList.remove('show');
            });
            document.body.appendChild(modal);
        }

        // Display newest saved version first
        const versions = [...history].reverse();
        let selectedIdx = 0;

        const kindLabel = (kind) => {
            if (kind === 'save') return 'Edited';
            if (kind === 'retry') return 'Retried';
            if (kind === 'restore_backup') return 'Replaced branch';
            return 'Resent';
        };

        const renderVersionMsg = (vm) => {
            if (!vm || typeof vm !== 'object') return '';
            const role = vm.role === 'user' ? 'user' : 'assistant';
            const content = String(vm.content || '');
            const atts = Array.isArray(vm.attachments) ? vm.attachments : [];
            const chips = [];
            atts.forEach(a => {
                if (!a) return;
                if (a.type === 'image' && imageSrcFromAtt(a)) {
                    const src = imageSrcFromAtt(a);
                    chips.push(`<img class="tchat-msg-img tchat-hist-img" src="${escHtml(src)}" alt="${escHtml(a.name || 'image')}" data-preview-src="${escHtml(src)}" />`);
                } else {
                    chips.push(`<span class="tchat-chip file">${escHtml(a.name || 'file')}</span>`);
                }
            });
            (vm.skills || []).forEach(s => chips.push(`<span class="tchat-chip skill">$${escHtml(s)}</span>`));
            const tcs = Array.isArray(vm.tool_calls) ? vm.tool_calls : [];
            const toolMeta = tcs.length
                ? `<div class="tchat-hist-tool-note">${tcs.length} tool call${tcs.length === 1 ? '' : 's'}</div>`
                : '';
            const bodyHtml = role === 'user'
                ? `<div class="tchat-hist-user-text">${escHtml(content)}</div>`
                : (content ? `<div class="tchat-md">${renderMarkdown(content)}</div>` : '');
            const errHtml = vm.error ? `<div class="tchat-error-box">${escHtml(vm.error)}</div>` : '';
            const modelLbl = role === 'assistant' && vm.model ? ` · ${escHtml(vm.model)}` : '';
            return `
                <div class="tchat-hist-msg ${role}">
                    <div class="tchat-hist-msg-role">${role === 'user' ? 'User' : 'Assistant'}${modelLbl}</div>
                    ${chips.length ? `<div class="tchat-chips" style="margin-bottom:6px;">${chips.join('')}</div>` : ''}
                    ${toolMeta}
                    ${bodyHtml}
                    ${errHtml}
                </div>`;
        };

        const paint = () => {
            const active = versions[selectedIdx] || versions[0];
            if (!active) { modal.classList.remove('show'); return; }
            const trailing = Array.isArray(active.trailing_messages) ? active.trailing_messages : [];
            const streaming = isActiveChatStreaming();
            modal.innerHTML = `
                <div class="tchat-cp-dialog tchat-hist-dialog">
                    <div class="tchat-cp-modal-head">
                        <div class="tchat-cp-modal-title">
                            ${HISTORY_ICON_SVG}
                            <span>Edit History · ${versions.length} prior version${versions.length === 1 ? '' : 's'}</span>
                        </div>
                        <button type="button" class="tbr-icon-btn" id="tchat-hist-close" aria-label="Close">×</button>
                    </div>
                    <div class="tchat-cp-modal-body">
                        <div class="tchat-cp-filelist tchat-hist-list">
                            ${versions.map((v, i) => {
                                const orig = v.original_message || {};
                                const preview = String(orig.content || '').replace(/\s+/g, ' ').trim().slice(0, 72) || '(attachment)';
                                const tCount = Array.isArray(v.trailing_messages) ? v.trailing_messages.length : (Number(v.trailing_count) || 0);
                                const verNum = versions.length - i;
                                return `
                                    <button type="button" class="tchat-hist-item ${i === selectedIdx ? 'active' : ''}" data-hist-idx="${i}">
                                        <div class="tchat-hist-item-top">
                                            <span class="tchat-hist-ver">v${verNum}</span>
                                            <span class="tchat-hist-kind">${escHtml(kindLabel(v.kind))}</span>
                                            <span class="tchat-hist-time">${escHtml(formatTime(v.saved_at))}</span>
                                        </div>
                                        <div class="tchat-hist-item-preview">${escHtml(preview)}</div>
                                        ${tCount > 0 ? `<div class="tchat-hist-item-meta">+${tCount} removed message${tCount === 1 ? '' : 's'}</div>` : ''}
                                    </button>`;
                            }).join('')}
                        </div>
                        <div class="tchat-cp-diffview tchat-hist-preview">
                            <div class="tchat-cp-diffhead">
                                <span>Saved ${escHtml(formatTime(active.saved_at))}${trailing.length ? ` · includes ${trailing.length} removed message${trailing.length === 1 ? '' : 's'}` : ''}</span>
                                <div class="tchat-cp-actions">
                                    <button type="button" class="tchat-cp-btn" id="tchat-hist-fork-btn" title="Open this preserved version in a new forked chat thread">Fork as new chat</button>
                                    <button type="button" class="tchat-cp-btn redo" id="tchat-hist-restore-btn" ${streaming ? 'disabled title="Stop the active run first"' : 'title="Restore this version here (current branch is kept in history)"'}>Restore here</button>
                                    <button type="button" class="tchat-cp-btn undo" id="tchat-hist-del-btn" title="Delete this saved version">Delete</button>
                                </div>
                            </div>
                            <div class="tchat-hist-thread">
                                ${renderVersionMsg(active.original_message)}
                                ${trailing.length ? `<div class="tchat-hist-divider"><span>${trailing.length} preserved message${trailing.length === 1 ? '' : 's'} below</span></div>` : ''}
                                ${trailing.map(renderVersionMsg).join('')}
                            </div>
                        </div>
                    </div>
                </div>`;

            modal.querySelector('#tchat-hist-close').onclick = () => modal.classList.remove('show');
            modal.querySelectorAll('[data-hist-idx]').forEach(btn => {
                btn.onclick = () => { selectedIdx = Number(btn.dataset.histIdx); paint(); };
            });
            modal.querySelectorAll('[data-preview-src]').forEach(img => {
                img.onclick = () => openLightbox(img.dataset.previewSrc, img.alt);
            });
            modal.querySelector('#tchat-hist-fork-btn')?.addEventListener('click', async () => {
                try {
                    const res = await fetch(
                        `/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(state.activeChat.id)}/messages/${encodeURIComponent(msgId)}/restore-version`,
                        {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ version_id: active.id, mode: 'fork' }),
                        }
                    );
                    const data = await res.json();
                    if (!res.ok || !data.chat) throw new Error(data.error || 'Could not fork version');
                    modal.classList.remove('show');
                    state.activeChat = data.chat;
                    try { localStorage.setItem('tui-chat-last-' + state.project, data.chat.id); } catch (_) {}
                    await refreshThreadListOnly();
                    renderActiveChat(true);
                    showChatToast('Opened prior version as a new forked chat');
                } catch (err) {
                    showChatToast(err.message || 'Could not fork version');
                }
            });
            modal.querySelector('#tchat-hist-restore-btn')?.addEventListener('click', async () => {
                if (isActiveChatStreaming()) return;
                const ok = await showConfirmDialog(
                    'Restore Prior Version',
                    trailing.length
                        ? `Restore this message and its ${trailing.length} removed message${trailing.length === 1 ? '' : 's'}? Your current branch will be saved in history so you can switch back.`
                        : 'Restore this prior version? Your current version will be saved in history.',
                    'Restore',
                    'Cancel'
                );
                if (!ok) return;
                try {
                    const res = await fetch(
                        `/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(state.activeChat.id)}/messages/${encodeURIComponent(msgId)}/restore-version`,
                        {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ version_id: active.id, mode: 'restore' }),
                        }
                    );
                    const data = await res.json();
                    if (!res.ok || !data.chat) throw new Error(data.error || 'Could not restore version');
                    modal.classList.remove('show');
                    state.activeChat = data.chat;
                    await refreshThreadListOnly();
                    renderActiveChat(true);
                    showChatToast('Restored prior version');
                } catch (err) {
                    showChatToast(err.message || 'Could not restore version');
                }
            });
            modal.querySelector('#tchat-hist-del-btn')?.addEventListener('click', async () => {
                const ok = await showConfirmDialog(
                    'Delete Saved Version',
                    'Delete this saved version from edit history? This cannot be undone.',
                    'Delete',
                    'Cancel'
                );
                if (!ok) return;
                try {
                    const res = await fetch(
                        `/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(state.activeChat.id)}/messages/${encodeURIComponent(msgId)}/versions/${encodeURIComponent(active.id)}`,
                        { method: 'DELETE' }
                    );
                    const data = await res.json();
                    if (!res.ok || !data.chat) throw new Error(data.error || 'Could not delete version');
                    state.activeChat = data.chat;
                    versions.splice(selectedIdx, 1);
                    if (selectedIdx >= versions.length) selectedIdx = Math.max(0, versions.length - 1);
                    renderActiveChat(false);
                    if (!versions.length) {
                        modal.classList.remove('show');
                        showChatToast('Deleted saved version');
                    } else {
                        paint();
                    }
                } catch (err) {
                    showChatToast(err.message || 'Could not delete version');
                }
            });
        };

        paint();
        modal.classList.add('show');
    }

    function openElementPreviewModal(el) {
        if (!el) return;
        let modal = $('tchat-el-preview-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'tchat-el-preview-modal';
            modal.className = 'tchat-el-modal';
            modal.addEventListener('click', (e) => {
                if (e.target === modal) modal.classList.remove('show');
            });
            document.body.appendChild(modal);
        }
        const tag = String(el.tag || 'element');
        const sel = String(el.selector || tag);
        const imgUrl = el.image?.url || '';
        const errCount = Array.isArray(el.recent_errors) ? el.recent_errors.length : 0;
        const stylesStr = el.styles && typeof el.styles === 'object'
            ? Object.entries(el.styles).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ')
            : '';
        modal.innerHTML = `
            <div class="tchat-el-modal-card">
                <div class="tchat-el-modal-head">
                    <h4 title="${escHtml(sel)}">&lt;${escHtml(tag)}&gt; ${escHtml(sel)}</h4>
                    <div style="display:flex;gap:6px;flex-shrink:0;">
                        <button type="button" class="tbr-btn secondary" style="height:26px;padding:0 9px;font-size:0.7rem;" id="tchat-el-copy-sel">Copy selector</button>
                        <button type="button" class="tbr-icon-btn" id="tchat-el-modal-close" aria-label="Close">×</button>
                    </div>
                </div>
                ${imgUrl ? `<img class="tchat-el-modal-shot" src="${escHtml(imgUrl)}" alt="Picked element" />` : ''}
                <div class="tchat-msg-el-body" style="border-radius:8px;border:1px solid rgba(56,189,248,.22);">
                    ${el.url ? `<div class="tchat-msg-el-row"><b>URL</b><span>${escHtml(el.url)}</span></div>` : ''}
                    ${el.rect?.width ? `<div class="tchat-msg-el-row"><b>Bounds</b><span>${el.rect.width}×${el.rect.height} at (${el.rect.x || 0}, ${el.rect.y || 0})</span></div>` : ''}
                    ${el.text ? `<div class="tchat-msg-el-row"><b>Text</b><span>${escHtml(el.text)}</span></div>` : ''}
                    ${stylesStr ? `<div class="tchat-msg-el-row"><b>Style</b><span>${escHtml(stylesStr)}</span></div>` : ''}
                    ${el.outerHTML ? `<pre class="tchat-msg-el-code">${escHtml(el.outerHTML)}</pre>` : ''}
                    ${errCount ? `<div class="tchat-msg-el-row"><b style="color:#fca5a5;">Errors</b><span>${el.recent_errors.map(er => escHtml(er.text || er)).join(' | ')}</span></div>` : ''}
                </div>
            </div>`;
        modal.querySelector('#tchat-el-modal-close').onclick = () => modal.classList.remove('show');
        modal.querySelector('#tchat-el-copy-sel').onclick = async () => {
            await writeTextToClipboard(sel);
            showChatToast('Copied CSS selector');
        };
        modal.classList.add('show');
    }

    let _attPreviewSeq = 0;

    const NON_TEXT_FILE_EXTS = new Set([
        'pdf', 'doc', 'docx', 'xls', 'xlsx', 'xlsm', 'ppt', 'pptx',
        'odt', 'ods', 'odp', 'rtf',
        'zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz',
        'mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'wma',
        'mp4', 'mkv', 'avi', 'mov', 'webm', 'wmv', 'flv',
        'exe', 'msi', 'dll', 'so', 'dylib', 'bin', 'iso', 'dmg', 'apk',
        'db', 'sqlite', 'sqlite3', 'parquet', 'pickle', 'pkl', 'whl',
        'psd', 'ai', 'eps', 'sketch', 'fig',
        'ttf', 'otf', 'woff', 'woff2', 'eot',
    ]);

    function isNonTextFilePath(nameOrPath) {
        const raw = String(nameOrPath || '').split('?')[0].split('#')[0].replace(/^@/, '').trim();
        const dot = raw.lastIndexOf('.');
        const sep = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
        if (dot <= sep || dot < 0) return false;
        const ext = raw.slice(dot + 1).toLowerCase();
        return NON_TEXT_FILE_EXTS.has(ext);
    }

    function isExternalOpenAttachment(att) {
        if (!att || att.source === 'terminal') return false;
        if (att.type === 'image' || att.type === 'element' || att.type === 'thread') return false;
        if (att.type === 'file') return true;
        if (isNonTextFilePath(att.name || att.path || att.url)) return true;
        if (typeof att.content === 'string' && att.content.includes('\u0000')) return true;
        return false;
    }

    async function openFileInDefaultApp({ path = '', url = '', name = '', project = state.project } = {}) {
        try {
            const res = await fetch('/api/chat/open-file', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    path: String(path || ''),
                    url: String(url || ''),
                    project: String(project || ''),
                    name: String(name || ''),
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not open file in default app');
            showChatToast(`Opened ${name || data.name || 'file'} in default app`);
            return true;
        } catch (err) {
            showChatToast(err.message || 'Could not open file in default app');
            return false;
        }
    }

    function openAttachmentPreviewModal({
        title = 'Attachment',
        badge = 'FILE',
        badgeKind = 'file',
        meta = '',
        content = null,
        loadFn = null,
        actionLabel = '',
        onAction = null,
        emptyNote = 'No text preview available for this attachment.',
    } = {}) {
        let modal = $('tchat-att-preview-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'tchat-att-preview-modal';
            modal.className = 'tchat-el-modal';
            modal.addEventListener('click', (e) => {
                if (e.target === modal) modal.classList.remove('show');
            });
            document.body.appendChild(modal);
        }

        const seq = ++_attPreviewSeq;
        let currentText = typeof content === 'string' ? content : '';
        const hasLoader = typeof loadFn === 'function';

        modal.innerHTML = `
            <div class="tchat-el-modal-card tchat-att-modal-card" role="dialog" aria-label="${escHtml(title)}">
                <div class="tchat-el-modal-head tchat-att-modal-head">
                    <div class="tchat-att-modal-title-wrap">
                        <span class="tchat-att-modal-badge ${escHtml(badgeKind)}">${escHtml(badge)}</span>
                        <div class="tchat-att-modal-titles">
                            <h4 title="${escHtml(title)}">${escHtml(title)}</h4>
                            <span class="tchat-att-modal-meta" id="tchat-att-modal-meta"${meta ? '' : ' hidden'}>${escHtml(meta)}</span>
                        </div>
                    </div>
                    <div class="tchat-att-modal-acts">
                        ${actionLabel && typeof onAction === 'function' ? `<button type="button" class="tbr-btn secondary" id="tchat-att-action-btn">${escHtml(actionLabel)}</button>` : ''}
                        <button type="button" class="tbr-btn secondary" id="tchat-att-copy-btn" ${currentText ? '' : 'disabled'}>Copy</button>
                        <button type="button" class="tbr-icon-btn" id="tchat-att-modal-close" aria-label="Close">×</button>
                    </div>
                </div>
                <div class="tchat-att-modal-body">
                    <pre class="tchat-att-modal-code" id="tchat-att-modal-code">${escHtml(hasLoader && content === null ? 'Loading preview…' : (currentText || emptyNote))}</pre>
                </div>
            </div>`;

        const codeEl = modal.querySelector('#tchat-att-modal-code');
        const metaEl = modal.querySelector('#tchat-att-modal-meta');
        const copyBtn = modal.querySelector('#tchat-att-copy-btn');

        modal.querySelector('#tchat-att-modal-close').onclick = () => modal.classList.remove('show');
        copyBtn.onclick = async () => {
            if (!currentText) return;
            const ok = await writeTextToClipboard(currentText);
            if (ok) {
                copyBtn.textContent = 'Copied';
                setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = 'Copy'; }, 1300);
            }
        };
        if (actionLabel && typeof onAction === 'function') {
            modal.querySelector('#tchat-att-action-btn').onclick = () => {
                modal.classList.remove('show');
                onAction();
            };
        }

        modal.classList.add('show');

        if (hasLoader) {
            Promise.resolve()
                .then(loadFn)
                .then((res) => {
                    if (seq !== _attPreviewSeq) return;
                    const text = typeof res === 'string' ? res : String(res?.text ?? '');
                    const nextMeta = (res && typeof res === 'object' && res.meta) ? String(res.meta) : meta;
                    currentText = text;
                    if (codeEl) {
                        codeEl.classList.toggle('empty', !text);
                        codeEl.textContent = text || emptyNote;
                    }
                    if (metaEl) {
                        metaEl.textContent = nextMeta;
                        metaEl.hidden = !nextMeta;
                    }
                    if (copyBtn) copyBtn.disabled = !text;
                })
                .catch((err) => {
                    if (seq !== _attPreviewSeq) return;
                    currentText = '';
                    if (codeEl) {
                        codeEl.classList.add('empty');
                        codeEl.textContent = err?.message || 'Could not load preview.';
                    }
                    if (copyBtn) copyBtn.disabled = true;
                });
        } else if (codeEl) {
            codeEl.classList.toggle('empty', !currentText);
        }
    }

    function formatTextAttachmentMeta(text, sizeBytes, extra = '') {
        const parts = [];
        if (extra) parts.push(extra);
        const body = String(text || '');
        if (body) {
            const lines = body.split('\n').length;
            parts.push(`${lines} line${lines === 1 ? '' : 's'}`);
        }
        const sz = Number(sizeBytes) || body.length;
        if (sz > 0) parts.push(formatBytesShort(sz));
        return parts.join(' · ');
    }

    function previewChatAttachment(att) {
        if (!att) return;
        if (att.type === 'image') {
            const src = imageSrcFromAtt(att);
            if (src) openLightbox(src, att.name || 'image');
            return;
        }
        if (att.type === 'element') {
            openElementPreviewModal(att);
            return;
        }
        if (att.type === 'thread' && att.chat_id) {
            previewReferencedThread(att);
            return;
        }

        const isTerminal = att.source === 'terminal';
        const name = String(att.name || 'Attachment');
        const resolvedPath = att.path || (name.startsWith('@') ? name.slice(1) : '');
        const canOpenExternal = !isTerminal && Boolean(att.url || resolvedPath);

        if (isExternalOpenAttachment(att)) {
            if (canOpenExternal) {
                openFileInDefaultApp({
                    path: resolvedPath,
                    url: att.url || '',
                    name,
                    project: state.project,
                });
                return;
            }
        }

        const badge = isTerminal ? 'TERMINAL' : (String(att.type || '').toUpperCase() === 'TEXT' ? 'FILE' : String(att.type || 'FILE').toUpperCase());
        const badgeKind = isTerminal ? 'terminal' : 'file';
        const openOpts = canOpenExternal ? {
            actionLabel: 'Open',
            onAction: () => openFileInDefaultApp({
                path: resolvedPath,
                url: att.url || '',
                name,
                project: state.project,
            }),
        } : {};

        if (typeof att.content === 'string') {
            openAttachmentPreviewModal({
                title: name,
                badge,
                badgeKind,
                meta: formatTextAttachmentMeta(att.content, att.size),
                content: att.content,
                ...openOpts,
            });
            return;
        }

        if (att.url) {
            openAttachmentPreviewModal({
                title: name,
                badge,
                badgeKind,
                meta: formatBytesShort(att.size),
                ...openOpts,
                loadFn: async () => {
                    const res = await fetch(att.url, { cache: 'no-store' });
                    if (!res.ok) throw new Error(`Could not load attachment (HTTP ${res.status}).`);
                    const text = await res.text();
                    return { text, meta: formatTextAttachmentMeta(text, att.size || text.length) };
                },
            });
            return;
        }

        if (name.startsWith('@') && state.project) {
            previewReferencedFile(name.slice(1));
            return;
        }

        openAttachmentPreviewModal({
            title: name,
            badge,
            badgeKind,
            meta: att.path || formatBytesShort(att.size),
            content: '',
            emptyNote: 'No inline content stored for this attachment.',
            ...openOpts,
        });
    }

    function previewReferencedFile(relPath) {
        const clean = String(relPath || '').trim();
        if (!clean) return;
        const proj = state.project;
        if (isNonTextFilePath(clean)) {
            openFileInDefaultApp({ path: clean, name: clean, project: proj });
            return;
        }
        openAttachmentPreviewModal({
            title: `@${clean}`,
            badge: 'FILE',
            badgeKind: 'file',
            meta: proj || '',
            actionLabel: 'Open',
            onAction: () => openFileInDefaultApp({ path: clean, name: clean, project: proj }),
            loadFn: async () => {
                if (!proj) throw new Error('Select a workspace first.');
                const res = await fetch(`/api/project/${encodeURIComponent(proj)}/file-content?path=${encodeURIComponent(clean)}`, { cache: 'no-store' });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || `Could not read ${clean}`);
                const text = String(data.content ?? '');
                return { text, meta: formatTextAttachmentMeta(text, data.size, proj) };
            },
        });
    }

    function previewReferencedSkill(skillName) {
        const clean = String(skillName || '').trim().replace(/^\$/, '');
        if (!clean) return;
        const findSkill = () => (state.skills || []).find(s => String(s?.name || '').toLowerCase() === clean.toLowerCase());
        const existing = findSkill();
        if (existing) {
            openAttachmentPreviewModal({
                title: `$${existing.name}`,
                badge: 'SKILL',
                badgeKind: 'skill',
                meta: existing.filename || existing.description || '',
                content: String(existing.content || ''),
            });
            return;
        }
        openAttachmentPreviewModal({
            title: `$${clean}`,
            badge: 'SKILL',
            badgeKind: 'skill',
            loadFn: async () => {
                await loadSkills();
                const found = findSkill();
                if (!found) throw new Error(`Skill "$${clean}" was not found.`);
                return {
                    text: String(found.content || ''),
                    meta: found.filename || found.description || '',
                };
            },
        });
    }

    function previewReferencedAgent(agentRef) {
        const key = (typeof agentRef === 'string' ? agentRef : (agentRef?.id || agentRef?.name || '')).trim();
        if (!key) return;
        const findAgent = () => (state.customAgents || []).find(
            a => a && (String(a.id || '').toLowerCase() === key.toLowerCase() || String(a.name || '').toLowerCase() === key.toLowerCase())
        );
        const buildAgentText = (ag) => {
            const header = [];
            if (ag.description) header.push(`Description: ${ag.description}`);
            if (ag.model) header.push(`Model: ${ag.model}`);
            if (ag.effort) header.push(`Effort: ${ag.effort}`);
            if (ag.thread_mode && ag.thread_mode !== 'current') header.push(`Thread mode: ${ag.thread_mode}`);
            return header.length ? `${header.join('\n')}\n\n${ag.instructions || ''}` : String(ag.instructions || '');
        };
        const existing = findAgent();
        if (existing) {
            openAttachmentPreviewModal({
                title: existing.name,
                badge: 'AGENT',
                badgeKind: 'agent',
                meta: existing.model ? shortModelName(existing.model) : 'Custom agent',
                content: buildAgentText(existing),
            });
            return;
        }
        openAttachmentPreviewModal({
            title: (typeof agentRef === 'object' && agentRef?.name) ? agentRef.name : key,
            badge: 'AGENT',
            badgeKind: 'agent',
            loadFn: async () => {
                await loadCustomAgents();
                const found = findAgent();
                if (!found) throw new Error(`Agent "${key}" was not found.`);
                return {
                    text: buildAgentText(found),
                    meta: found.model ? shortModelName(found.model) : 'Custom agent',
                };
            },
        });
    }

    function previewReferencedThread(ref) {
        const refProj = String(ref?.project || state.project || '').trim();
        const refId = String(ref?.chat_id || '').trim();
        if (!refProj || !refId) return;
        const title = String(ref?.title || ref?.name || refId);
        openAttachmentPreviewModal({
            title,
            badge: 'THREAD',
            badgeKind: 'thread',
            meta: refProj,
            actionLabel: 'Open thread',
            onAction: () => openReferencedThread(refProj, refId),
            loadFn: async () => {
                const res = await fetch(`/api/chat/projects/${encodeURIComponent(refProj)}/threads/${encodeURIComponent(refId)}`, { cache: 'no-store' });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data.chat) throw new Error(data.error || 'Could not load referenced thread.');
                const chat = data.chat;
                const lines = [];
                if (chat.summary) lines.push(`## Summary\n${String(chat.summary).trim()}`);
                for (const m of (chat.messages || [])) {
                    const role = m.role === 'user' ? 'USER' : `ASSISTANT${m.model ? ` (${m.model})` : ''}`;
                    const body = String(m.content || '').trim();
                    const tcCount = Array.isArray(m.tool_calls) ? m.tool_calls.length : 0;
                    const note = tcCount ? `\n[${tcCount} tool call${tcCount === 1 ? '' : 's'}]` : '';
                    lines.push(`### ${role}${note}${body ? `\n${body}` : ''}`);
                }
                const text = lines.join('\n\n') || '(No messages in this thread yet.)';
                const count = Array.isArray(chat.messages) ? chat.messages.length : 0;
                return { text, meta: `${refProj} · ${count} msg${count === 1 ? '' : 's'}` };
            },
        });
    }

    function renderEditAttachmentsHtml(draft) {
        if (!draft) return '';
        const parts = [];
        (draft.attachments || []).forEach((a, i) => {
            if (!a) return;
            if (a.type === 'image') {
                const src = imageSrcFromAtt(a);
                if (!src) return;
                parts.push(`
                    <div class="tchat-img-tile tchat-edit-img-tile" title="${escHtml(a.name || 'image')}">
                        <img src="${escHtml(src)}" alt="${escHtml(a.name || 'image')}" data-preview-src="${escHtml(src)}" />
                        <span class="tchat-img-tile-name">${escHtml(a.name || 'image')}</span>
                        <button type="button" class="tchat-img-tile-rm" data-edit-rm-att="${i}" aria-label="Remove image" title="Remove image">×</button>
                    </div>`);
            } else if (a.type === 'element') {
                const tag = String(a.tag || 'element');
                const sel = String(a.selector || tag);
                parts.push(`
                    <span class="tchat-edit-chip element clickable" data-edit-preview-att="${i}" title="Click to preview ${escHtml(sel)}">
                        <span class="tchat-edit-chip-label">&lt;${escHtml(tag)}&gt; ${escHtml(sel)}</span>
                        <button type="button" class="tchat-edit-chip-rm" data-edit-rm-att="${i}" aria-label="Remove element" title="Remove element">×</button>
                    </span>`);
            } else if (a.type === 'thread') {
                const lbl = a.title || a.name || a.chat_id || 'thread';
                parts.push(`
                    <span class="tchat-edit-chip thread clickable" data-edit-preview-att="${i}" title="Click to preview ${escHtml(lbl)}">
                        <span class="tchat-edit-chip-label">${escHtml(lbl)}</span>
                        <button type="button" class="tchat-edit-chip-rm" data-edit-rm-att="${i}" aria-label="Remove thread" title="Remove thread">×</button>
                    </span>`);
            } else {
                const lbl = a.name || 'file';
                const tip = isExternalOpenAttachment(a) ? `Click to open ${lbl} in default app` : `Click to preview ${lbl}`;
                parts.push(`
                    <span class="tchat-edit-chip file clickable" data-edit-preview-att="${i}" title="${escHtml(tip)}">
                        <span class="tchat-edit-chip-label">${escHtml(lbl)}</span>
                        <button type="button" class="tchat-edit-chip-rm" data-edit-rm-att="${i}" aria-label="Remove attachment" title="Remove attachment">×</button>
                    </span>`);
            }
        });
        (draft.skills || []).forEach((s, i) => {
            parts.push(`
                <span class="tchat-edit-chip skill clickable" data-edit-preview-skill="${i}" title="Click to preview $${escHtml(s)}">
                    <span class="tchat-edit-chip-label">$${escHtml(s)}</span>
                    <button type="button" class="tchat-edit-chip-rm" data-edit-rm-skill="${i}" aria-label="Remove skill" title="Remove skill">×</button>
                </span>`);
        });
        return parts.join('');
    }

    function refreshEditAttachmentsDom() {
        const draft = state.editingDraft;
        if (!draft) return;
        const wrap = document.querySelector(`[data-edit-atts="${CSS.escape(draft.id)}"]`);
        if (wrap) wrap.innerHTML = renderEditAttachmentsHtml(draft);
    }

    function beginEditMessage(msg) {
        if (!msg || !msg.id) return;
        state.editingMsgId = msg.id;
        state.editingDraft = msg.role === 'user' ? {
            id: msg.id,
            origContent: String(msg.content || ''),
            attachments: Array.isArray(msg.attachments) ? msg.attachments.map(a => ({ ...a })) : [],
            skills: Array.isArray(msg.skills) ? [...msg.skills] : [],
            segments: Array.isArray(msg.segments) ? msg.segments.map(s => ({ ...s })) : [],
            attsChanged: false,
            addedAtts: false,
        } : null;
        renderActiveChat(false);
        const ta = document.querySelector(`[data-edit-ta="${CSS.escape(msg.id)}"]`);
        if (ta) {
            const fitEditor = () => {
                ta.style.height = 'auto';
                ta.style.height = `${Math.min(ta.scrollHeight, window.innerHeight * 0.7)}px`;
            };
            ta.addEventListener('input', fitEditor);
            fitEditor();
            ta.focus();
            ta.setSelectionRange(ta.value.length, ta.value.length);
        }
    }

    function finalizeEditPayload(draft, newText) {
        const attsForPayload = (draft?.attachments || []).map(a => {
            if (a && a.type === 'image' && a.url) {
                const copy = { ...a };
                delete copy.data;
                return copy;
            }
            return a;
        });
        const textChanged = newText !== (draft?.origContent || '');
        const keepSegs = !textChanged && !draft?.addedAtts && Array.isArray(draft?.segments) && draft.segments.some(s => s && s.type === 'image');
        return {
            attachments: attsForPayload,
            skills: [...(draft?.skills || [])],
            segments: keepSegs ? draft.segments : [],
        };
    }

    async function uploadEditFileObj(file) {
        if (!file || !state.editingDraft) return;
        const targetId = state.editingDraft.id;
        const statusEl = document.querySelector(`.tchat-msg[data-msg-id="${CSS.escape(targetId)}"] .tchat-edit-box [data-edit-upload-status]`);
        if (statusEl) {
            statusEl.textContent = `Uploading ${file.name || 'file'}…`;
            statusEl.hidden = false;
        }
        try {
            const fd = new FormData();
            fd.append('file', file);
            const res = await fetch('/api/chat/uploads', { method: 'POST', body: fd });
            const data = await res.json();
            if (!res.ok || !data.attachment) {
                throw new Error(data.error || 'Upload failed');
            }
            if (!state.editingDraft || state.editingDraft.id !== targetId) return;
            state.editingDraft.attachments.push(data.attachment);
            state.editingDraft.attsChanged = true;
            state.editingDraft.addedAtts = true;
            refreshEditAttachmentsDom();
        } catch (err) {
            showChatToast(err.message || 'Upload failed');
        } finally {
            const s = document.querySelector(`.tchat-msg[data-msg-id="${CSS.escape(targetId)}"] .tchat-edit-box [data-edit-upload-status]`);
            if (s) {
                s.textContent = '';
                s.hidden = true;
            }
        }
    }

    function renderMessageHtml(m) {
        const isEditing = state.editingMsgId && state.editingMsgId === m.id;
        if (isEditing) {
            const isUser = m.role === 'user';
            const draft = (isUser && state.editingDraft?.id === m.id) ? state.editingDraft : null;
            const attsHtml = isUser ? `<div class="tchat-edit-attachments" data-edit-atts="${escHtml(m.id)}">${renderEditAttachmentsHtml(draft)}</div>` : '';
            const attachBtnHtml = isUser ? `
                <div class="tchat-edit-actions-left">
                    <button type="button" class="tchat-edit-attach-btn" data-edit-attach-btn="${escHtml(m.id)}" title="Attach images or files">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
                        <span>Attach</span>
                    </button>
                    <input type="file" multiple hidden data-edit-file-input="${escHtml(m.id)}" />
                    <span class="tchat-edit-upload-status" data-edit-upload-status hidden></span>
                </div>` : '<div></div>';
            return `
                <div class="tchat-msg ${isUser ? 'user' : 'assistant'}" data-msg-id="${escHtml(m.id || '')}">
                    <div class="tchat-edit-box" data-edit-box="${escHtml(m.id)}">
                        ${attsHtml}
                        <textarea class="tchat-edit-ta" data-edit-ta="${escHtml(m.id)}" placeholder="${isUser ? 'Edit message… (paste or drop images/files)' : ''}">${escHtml(m.content || '')}</textarea>
                        <div class="tchat-edit-actions">
                            ${attachBtnHtml}
                            <div class="tchat-edit-actions-right">
                                <button type="button" class="tchat-edit-btn" data-edit-cancel>Cancel</button>
                                <button type="button" class="tchat-edit-btn" data-edit-save="${escHtml(m.id)}">Save only</button>
                                ${isUser ? `<button type="button" class="tchat-edit-btn primary" data-edit-resend="${escHtml(m.id)}">Save &amp; resend</button>` : ''}
                            </div>
                        </div>
                    </div>
                </div>`;
        }

        if (m.role === 'user') {
            const atts = m.attachments || [];
            const segs = Array.isArray(m.segments) ? m.segments : [];
            const hasInlineImgs = segs.some(s => s && s.type === 'image');
            const imgParts = [];
            const chipParts = [];
            atts.forEach((a, idx) => {
                const src = a.type === 'image' ? imageSrcFromAtt(a) : '';
                if (src) {
                    imgParts.push(`<img class="tchat-msg-img" src="${escHtml(src)}" alt="${escHtml(a.name || 'image')}" data-preview-src="${escHtml(src)}" title="${escHtml(a.name || 'Preview image')}" />`);
                } else if (a.type === 'element') {
                    chipParts.push(renderSentElementCard(a));
                } else if (a.type === 'thread' && a.chat_id) {
                    const label = a.title || a.name || a.chat_id;
                    const refProj = a.project || state.project || '';
                    const countTxt = Number(a.message_count) > 0 ? ` · ${Number(a.message_count)} msgs` : '';
                    chipParts.push(`<button type="button" class="tchat-chip thread clickable" data-open-thread-project="${escHtml(refProj)}" data-open-thread-id="${escHtml(a.chat_id)}" title="Open referenced thread: ${escHtml(label)} (${escHtml(refProj)})">${THREAD_REF_ICON_SVG}<span>${escHtml(label)}${escHtml(countTxt)}</span></button>`);
                } else {
                    const isTerm = a.source === 'terminal';
                    const cls = isTerm ? 'terminal' : 'file';
                    const tip = isExternalOpenAttachment(a)
                        ? `Click to open ${a.name || 'file'} in default app`
                        : `Click to preview ${a.name || 'attachment'}`;
                    chipParts.push(`<button type="button" class="tchat-chip ${cls} clickable" data-msg-att-preview="${idx}" title="${escHtml(tip)}">${escHtml(a.name || 'file')}</button>`);
                }
            });
            (m.skills || []).forEach(s => chipParts.push(`<button type="button" class="tchat-chip skill clickable" data-msg-skill-preview="${escHtml(s)}" title="Click to preview $${escHtml(s)}">$${escHtml(s)}</button>`));
            const inlineLinkHtml = (att) => {
                const src = imageSrcFromAtt(att);
                if (!src) return '';
                const sizeLbl = formatBytesShort(att.size);
                return `<button type="button" class="tchat-msg-inline-img-link" data-preview-src="${escHtml(src)}" title="Preview ${escHtml(att.name || 'image')}"><img src="${escHtml(src)}" alt="${escHtml(att.name || 'image')}" /><span class="tchat-inline-img-name">${escHtml(att.name || 'image')}</span>${sizeLbl ? `<span class="tchat-inline-img-size">${escHtml(sizeLbl)}</span>` : ''}</button>`;
            };
            let bubbleHtml = '';
            if (hasInlineImgs) {
                const usedIdxs = new Set();
                const parts = segs.map(s => {
                    if (!s) return '';
                    if (s.type === 'text') return escHtml(s.text || '');
                    if (s.type === 'image') {
                        const att = atts[s.index];
                        if (att) {
                            usedIdxs.add(s.index);
                            return inlineLinkHtml(att);
                        }
                    }
                    return '';
                });
                atts.forEach((a, idx) => {
                    if (usedIdxs.has(idx) || a.type !== 'image') return;
                    parts.push(inlineLinkHtml(a));
                });
                bubbleHtml = `<div class="tchat-msg-bubble has-inline-imgs">${parts.join('')}</div>`;
            } else if (m.content) {
                bubbleHtml = `<div class="tchat-msg-bubble">${escHtml(m.content)}</div>`;
            }
            const isPinned = Boolean(m.pinned);
            const actionsHtml = !isActiveChatStreaming() && m.id ? `
                <div class="tchat-msg-actions">
                    <button type="button" class="tchat-msg-act pin ${isPinned ? 'pinned' : ''}" data-msg-pin="${escHtml(m.id)}" title="${isPinned ? 'Remove from Saved Items' : 'Save / Pin message'}" aria-label="${isPinned ? 'Unpin message' : 'Pin message'}">${isPinned ? PIN_FILLED_SVG : PIN_ICON_SVG}</button>
                    <button type="button" class="tchat-msg-act" data-msg-copy="${escHtml(m.id)}" title="Copy message" aria-label="Copy message">${COPY_ICON_SVG}</button>
                    <button type="button" class="tchat-msg-act" data-msg-edit="${escHtml(m.id)}" title="Edit message" aria-label="Edit message">${EDIT_ICON_SVG}</button>
                    <button type="button" class="tchat-msg-act" data-msg-retry="${escHtml(m.id)}" title="Regenerate from here" aria-label="Regenerate from here">${RETRY_ICON_SVG}</button>
                    <button type="button" class="tchat-msg-act" data-msg-fork="${escHtml(m.id)}" title="Fork conversation from here" aria-label="Fork conversation from here">${FORK_ICON_SVG}</button>
                    <button type="button" class="tchat-msg-act del" data-msg-del="${escHtml(m.id)}" title="Delete message" aria-label="Delete message">${TRASH_ICON_SVG}</button>
                </div>` : '';
            const userHistCount = Array.isArray(m.edit_history) ? m.edit_history.length : 0;
            const userHistBtnHtml = userHistCount > 0 && m.id
                ? `<button type="button" class="tchat-msg-hist-btn" data-msg-history="${escHtml(m.id)}" title="View ${userHistCount} prior version${userHistCount === 1 ? '' : 's'} &amp; removed replies" aria-label="View ${userHistCount} prior version${userHistCount === 1 ? '' : 's'}">${HISTORY_ICON_SVG}<span>${userHistCount}</span></button>`
                : '';
            return `
                <div class="tchat-msg user${isPinned ? ' is-pinned' : ''}" data-msg-id="${escHtml(m.id || '')}">
                    ${imgParts.length ? `<div class="tchat-msg-imgs">${imgParts.join('')}</div>` : ''}
                    ${chipParts.length ? `<div class="tchat-chips">${chipParts.join('')}</div>` : ''}
                    ${bubbleHtml}
                    <div class="tchat-msg-meta">
                        ${actionsHtml}
                        ${m.edited_at ? '<span>edited</span>' : ''}
                        ${userHistBtnHtml}
                    </div>
                </div>`;
        }
        const chatIsRunning = isChatStreaming(state.project, state.activeChat?.id);
        const activeRun = chatIsRunning ? getActiveRun(state.project, state.activeChat?.id) : null;
        const isLiveMsg = Boolean(activeRun && activeRun.liveAssistant?.id && activeRun.liveAssistant.id === m.id);
        const isMsgRunning = Boolean(chatIsRunning && !m.finished_at && !m.stopped && !m.interrupted && !m.error && (m.in_progress || isLiveMsg));
        const innerHtml = renderAssistantBodyHtml(m, isMsgRunning);
        const statusHtml = isMsgRunning && m.status_text
            ? `<div class="tchat-status-line">${escHtml(m.status_text)}</div>`
            : '';
        const metaSpinHtml = isMsgRunning
            ? `<span class="tchat-meta-spin" title="${escHtml(m.status_text || 'Running…')}" aria-label="Running">${toolStatusIconSvg('running')}</span>`
            : '';
        const errHtml = m.error ? `<div class="tchat-error-box">${escHtml(m.error)}</div>` : '';
        const liveOrchModel = (isMsgRunning && m.active_model) ? m.active_model : '';
        const liveOrchProvider = (isMsgRunning && m.active_provider) ? m.active_provider : '';
        const orchModels = (m.orchestrated && m.orchestrate_models && typeof m.orchestrate_models === 'object') ? m.orchestrate_models : null;
        const displayModel = liveOrchModel || m.model || orchModels?.implement || '';
        const msgProvider = liveOrchProvider || (displayModel ? providerForModelId(displayModel) : (m.provider || 'gemini'));
        const modelTitle = orchModels
            ? `Scout: ${orchModels.scout || '—'} · Implement: ${orchModels.implement || '—'}${orchModels.review ? ` · Review: ${orchModels.review}` : ''}`
            : displayModel;
        const liveElapsedMs = isLiveMsg && activeRun?.startedAtMs ? Math.max(0, Date.now() - activeRun.startedAtMs) : null;
        const elapsedMsToShow = liveElapsedMs != null ? liveElapsedMs : (typeof m.elapsed_ms === 'number' && m.elapsed_ms > 0 ? m.elapsed_ms : null);
        const sec = elapsedMsToShow != null ? ` · ${formatLiveElapsed(elapsedMsToShow)}` : '';
        const finishedClock = (!m.in_progress && !isLiveMsg && m.finished_at) ? formatClockTime(m.finished_at) : '';
        const finishedHtml = finishedClock ? ` · ${escHtml(finishedClock)}` : '';
        const isPinned = Boolean(m.pinned);
        const actionsHtml = !chatIsRunning && !m.in_progress && m.id ? `
            <div class="tchat-msg-actions">
                <button type="button" class="tchat-msg-act" data-msg-copy="${escHtml(m.id)}" title="Copy response" aria-label="Copy response">${COPY_ICON_SVG}</button>
                <button type="button" class="tchat-msg-act pin ${isPinned ? 'pinned' : ''}" data-msg-pin="${escHtml(m.id)}" title="${isPinned ? 'Remove from Saved Items' : 'Save / Pin response'}" aria-label="${isPinned ? 'Unpin response' : 'Pin response'}">${isPinned ? PIN_FILLED_SVG : PIN_ICON_SVG}</button>
                <button type="button" class="tchat-msg-act" data-msg-edit="${escHtml(m.id)}" title="Edit response" aria-label="Edit response">${EDIT_ICON_SVG}</button>
                <button type="button" class="tchat-msg-act" data-msg-regen="${escHtml(m.id)}" title="Regenerate response" aria-label="Regenerate response">${RETRY_ICON_SVG}</button>
                <button type="button" class="tchat-msg-act" data-msg-fork="${escHtml(m.id)}" title="Fork conversation from here" aria-label="Fork conversation from here">${FORK_ICON_SVG}</button>
                <button type="button" class="tchat-msg-act del" data-msg-del="${escHtml(m.id)}" title="Delete response" aria-label="Delete response">${TRASH_ICON_SVG}</button>
            </div>` : '';
        const msgs = state.activeChat?.messages || [];
        const isLastMsg = Boolean(m.id && msgs.length && msgs[msgs.length - 1]?.id === m.id);
        const hasPlanApproval = (m.tool_calls || []).some(tc => tc && tc.name === 'plan_approval');
        const standaloneOptsHtml = (!chatIsRunning && !m.in_progress && isLastMsg && !hasPlanApproval && m.content)
            ? renderPlanOptionsPanel(`msg:${m.id}`, m.content, 'chat', '')
            : '';
        const ctxNoticeHtml = renderContextNoticeHtml(m, chatIsRunning);
        const cpBarHtml = (!isMsgRunning && m.checkpoint?.file_count) ? renderCheckpointBar(m) : '';
        const orchStripHtml = renderOrchStripHtml(m, isMsgRunning);
        return `
            <div class="tchat-msg assistant${isPinned ? ' is-pinned' : ''}" data-msg-id="${escHtml(m.id || '')}">
                ${ctxNoticeHtml}
                <div class="tchat-msg-bubble tchat-timeline">
                    ${innerHtml}
                    ${standaloneOptsHtml}
                    ${statusHtml}
                    ${errHtml}
                </div>
                ${cpBarHtml}
                ${orchStripHtml}
                <div class="tchat-msg-meta">
                    ${metaSpinHtml}
                    <span class="tchat-badge tchat-meta-badge ${escHtml(msgProvider)}">${providerIconHtml(msgProvider)}</span>
                    <span title="${escHtml(modelTitle)}"><span class="tchat-meta-model">${escHtml(displayModel)}</span><span class="tchat-elapsed">${escHtml(sec)}</span>${finishedHtml}${m.edited_at ? ' · edited' : ''}</span>
                    ${(Array.isArray(m.edit_history) && m.edit_history.length && m.id) ? `<button type="button" class="tchat-msg-hist-btn" data-msg-history="${escHtml(m.id)}" title="View ${m.edit_history.length} prior version${m.edit_history.length === 1 ? '' : 's'}" aria-label="View ${m.edit_history.length} prior version${m.edit_history.length === 1 ? '' : 's'}">${HISTORY_ICON_SVG}<span>${m.edit_history.length}</span></button>` : ''}
                    ${actionsHtml}
                </div>
            </div>`;
    }

    function renderOrchStripHtml(m, isMsgRunning) {
        const steps = Array.isArray(m?.orchestrate_steps) ? m.orchestrate_steps : [];
        if (!steps.length) return '';
        const msgKey = String(m.id || '');
        const stepIdsKey = steps.map(s => s.id).join('|');
        const doneCount = steps.filter(s => s && s.status === 'done').length;
        const canFix = Boolean(!isMsgRunning && m.review_needs_fixes && m.id);
        const rowsHtml = steps.map(st => {
            const dur = Number(st.elapsed_ms) > 0 ? formatToolDuration(Number(st.elapsed_ms)) : (st.status === 'running' ? 'Running…' : '');
            const stCls = st.status === 'running' ? 'running' : (st.status === 'warn' ? 'warn' : (st.status === 'done' ? 'done' : (st.status === 'stopped' ? 'stopped' : '')));
            const statusMark = st.status === 'done' ? '✓' : (st.status === 'warn' ? '!' : (st.status === 'stopped' ? '■' : ''));
            const modelInfo = st.model ? `${shortModelName(st.model)}${st.effort ? ` · ${st.effort}` : ''}` : '';
            const rowFp = `${st.status || ''}|${dur}|${st.label || ''}`;
            return `<button type="button" class="tchat-orch-strip-chip ${stCls}" data-orch-toggle-step="${escHtml(st.id)}" data-orch-msg="${escHtml(msgKey)}" data-row-fp="${escHtml(rowFp)}" title="${escHtml(`${st.label}: ${st.model}${st.effort ? ` (${st.effort})` : ''}`)}">
                <span class="tchat-orch-strip-ico">${providerIconHtml(st.provider)}</span>
                <span class="tchat-orch-strip-lbl">${escHtml(st.label)}</span>
                ${modelInfo ? `<span class="tchat-orch-strip-model">${escHtml(modelInfo)}</span>` : ''}
                <span class="tchat-orch-strip-right" data-status="${escHtml(st.status || '')}">
                    ${dur ? `<span class="tchat-orch-strip-dur">${escHtml(dur)}</span>` : ''}
                    ${st.status === 'running' ? `<span class="tchat-orch-strip-spin" aria-hidden="true">${toolStatusIconSvg('running')}</span>` : (statusMark ? `<span class="tchat-orch-strip-mark" aria-hidden="true">${statusMark}</span>` : '')}
                </span>
            </button>`;
        }).join('');

        const fixBtnHtml = canFix
            ? `<button type="button" class="tchat-orch-fix-btn" data-orch-fix-msg="${escHtml(m.id)}" title="Run Implement → Review again to fix reported issues">Fix issues</button>`
            : '';

        return `<div class="tchat-orch-strip" data-step-ids="${escHtml(stepIdsKey)}" data-can-fix="${canFix ? '1' : '0'}">
            <div class="tchat-orch-strip-head">
                <span class="tchat-orch-strip-title">Orchestration</span>
                <span class="tchat-orch-strip-count">${doneCount}/${steps.length}</span>
                ${fixBtnHtml}
            </div>
            <div class="tchat-orch-strip-list">${rowsHtml}</div>
        </div>`;
    }

    function renderAssistantBodyHtml(m, isMsgRunning) {
        const segs = Array.isArray(m.segments) ? m.segments : [];
        const tcMap = new Map((m.tool_calls || []).map(tc => [tc.id, tc]));
        const steps = Array.isArray(m.orchestrate_steps) ? m.orchestrate_steps : [];
        if (steps.length) {
            const msgKey = String(m.id || '');
            const stepById = new Map(steps.map(s => [s.id, s]));
            const grouped = new Map();
            const ungrouped = [];
            const renderedTcIds = new Set();

            for (let i = 0; i < segs.length; i++) {
                const seg = segs[i];
                if (!seg) continue;
                let html = '';
                if (seg.type === 'text' && seg.text) {
                    html = `<div class="tchat-md tchat-seg-text" data-seg-key="t:${i}">${renderMarkdown(seg.text)}</div>`;
                } else if (seg.type === 'tool' && tcMap.has(seg.id)) {
                    renderedTcIds.add(seg.id);
                    html = renderToolCard(tcMap.get(seg.id), `tool:${seg.id}`);
                }
                if (!html) continue;
                if (seg.step_id && stepById.has(seg.step_id)) {
                    if (!grouped.has(seg.step_id)) grouped.set(seg.step_id, []);
                    grouped.get(seg.step_id).push(html);
                } else {
                    ungrouped.push(html);
                }
            }
            for (const tc of (m.tool_calls || [])) {
                if (renderedTcIds.has(tc.id)) continue;
                ungrouped.push(renderToolCard(tc, `tool:${tc.id}`));
            }

            const sectionsHtml = steps.map(st => {
                const k = `${msgKey}:${st.id}`;
                const hasWaiting = (segs.some(s => s && s.step_id === st.id && s.type === 'tool' && tcMap.get(s.id)?.status === 'waiting_approval'));
                const isCollapsed = !hasWaiting && state.collapsedOrchSteps.has(k);
                const dur = Number(st.elapsed_ms) > 0 ? formatToolDuration(Number(st.elapsed_ms)) : (st.status === 'running' ? 'Running…' : '');
                const stCls = st.status === 'running' ? 'status-running' : (st.status === 'warn' ? 'status-warn' : '');
                const body = (grouped.get(st.id) || []).join('');
                const chevron = `<svg class="tchat-orch-step-sec-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>`;
                return `
                    <details class="tchat-orch-step-sec ${stCls}" data-orch-step-id="${escHtml(st.id)}" data-orch-msg="${escHtml(msgKey)}" ${isCollapsed ? '' : 'open'}>
                        <summary>
                            <span class="tchat-orch-step-sec-icon">${providerIconHtml(st.provider)}</span>
                            <span>${escHtml(st.label)}</span>
                            <span class="tchat-orch-step-sec-model">${escHtml(shortModelName(st.model))}${st.effort ? ` · ${escHtml(st.effort)}` : ''}</span>
                            <span class="tchat-orch-step-sec-meta">${escHtml(dur)}${chevron}</span>
                        </summary>
                        <div class="tchat-orch-step-sec-body">${body || '<span class="tchat-orch-working" style="font-size:0.7rem;color:var(--text-muted);">Working…</span>'}</div>
                    </details>`;
            }).join('');

            return sectionsHtml + ungrouped.join('');
        }

        if (segs.length) {
            const renderedTcIds = new Set();
            const parts = [];
            for (let i = 0; i < segs.length; i++) {
                const seg = segs[i];
                if (seg.type === 'text' && seg.text) {
                    parts.push(`<div class="tchat-md tchat-seg-text" data-seg-key="t:${i}">${renderMarkdown(seg.text)}</div>`);
                } else if (seg.type === 'tool' && tcMap.has(seg.id)) {
                    renderedTcIds.add(seg.id);
                    parts.push(renderToolCard(tcMap.get(seg.id), `tool:${seg.id}`));
                }
            }
            for (const tc of (m.tool_calls || [])) {
                if (!renderedTcIds.has(tc.id)) parts.push(renderToolCard(tc, `tool:${tc.id}`));
            }
            return parts.join('');
        }
        const toolsHtml = (m.tool_calls || []).length
            ? `<div class="tchat-tools-list">${m.tool_calls.map(tc => renderToolCard(tc, `tool:${tc.id}`)).join('')}</div>`
            : '';
        const bodyHtml = m.content ? `<div class="tchat-md">${renderMarkdown(m.content)}</div>` : '';
        return toolsHtml + bodyHtml;
    }

    function updateAssistantMetaBadgeDom(liveAssistant) {
        if (!liveAssistant?.id) return;
        const msgNode = document.querySelector(`.tchat-msg.assistant[data-msg-id="${CSS.escape(liveAssistant.id)}"]`);
        if (!msgNode) return;
        const displayModel = liveAssistant.active_model || liveAssistant.model || '';
        const displayProvider = liveAssistant.active_provider || (displayModel ? providerForModelId(displayModel) : (liveAssistant.provider || 'gemini'));
        const badgeEl = msgNode.querySelector('.tchat-meta-badge');
        if (badgeEl) {
            badgeEl.className = `tchat-badge tchat-meta-badge ${displayProvider}`;
            badgeEl.innerHTML = providerIconHtml(displayProvider);
        }
        const modelEl = msgNode.querySelector('.tchat-meta-model');
        if (modelEl && modelEl.textContent !== displayModel) {
            modelEl.textContent = displayModel;
        }
    }

    function renderActiveChat(scrollBottom = true) {
        const titleEl = $('tchat-active-title');
        const msgEl = $('tchat-messages');
        syncQueuedSendIndicator();
        if (!msgEl) return;

        const summary = String(state.activeChat?.summary || '').trim();
        const summaryHtml = summary ? `<section class="tchat-summary-card" id="tchat-summary-card" aria-label="Conversation summary"><div class="tchat-summary-heading">Conversation summary</div><div class="tchat-summary-content">${renderMarkdown(summary)}</div></section>` : '';

        if (!state.activeChat) {
            if (titleEl) titleEl.textContent = state.project ? `${state.project} — Chat` : 'Chat';
            msgEl.innerHTML = `
                <div class="tchat-empty">
                    <h3>${escHtml(state.project || 'Terminal TUI Chat')}</h3>
                    <p>Start a conversation scoped to this project. Choose <b>Gemini</b>, <b>Codex</b>, <b>Pi</b>, or <b>Kiro</b> from the selector. Pi uses your existing Pi CLI configuration and Kiro runs over its native ACP v3 CLI session.</p>
                </div>`;
            updateComposerMeta();
            return;
        }

        if (titleEl) titleEl.textContent = state.activeChat.title || 'New chat';
        const forkOrigin = $('tchat-fork-origin');
        const source = state.activeChat.forked_from || state.activeChat.summarized_from;
        if (forkOrigin) {
            forkOrigin.hidden = !source?.chat_id;
            forkOrigin.setAttribute('aria-label', source?.title ? `Open original conversation: ${source.title}` : 'Open original conversation');
            forkOrigin.title = source?.title ? `Forked from ${source.title} · open original` : 'Open original conversation';
            forkOrigin.dataset.chatId = source?.chat_id || '';
        }
        refreshOtherChangesIndicator(false);
        const msgs = state.activeChat.messages || [];
        if (isActiveChatStreaming()) ensureLiveElapsedTimer();
        if (!msgs.length) {
            msgEl.innerHTML = `
                <div class="tchat-empty">
                    <h3>Ready in ${escHtml(state.project)}</h3>
                    <p>Type <b>@</b> to attach project files, <b>$</b> for Gemini CLI skills, or <b>/</b> for quick commands.</p>
                </div>`;
        } else {
            const openToolIds = new Set();
            msgEl.querySelectorAll('details.tchat-tool-card[open][data-tc-id]').forEach(d => {
                if (d.dataset.tcId) openToolIds.add(d.dataset.tcId);
            });
            msgEl.innerHTML = msgs.map(renderMessageHtml).join('') + summaryHtml;
            if (openToolIds.size) {
                msgEl.querySelectorAll('details.tchat-tool-card[data-tc-id]').forEach(d => {
                    if (openToolIds.has(d.dataset.tcId)) d.open = true;
                });
            }
        }
        if (scrollBottom) {
            msgEl.scrollTop = msgEl.scrollHeight;
        }
        updateComposerMeta();
    }

    function composerDraftKey(project, chatId) {
        if (!project) return null;
        return `tui-chat-draft:${encodeURIComponent(project)}:${encodeURIComponent(chatId || 'new')}`;
    }

    // ------------------------------------------------------------------
    // Contenteditable Composer (Inline Image Chips)
    // ------------------------------------------------------------------

    const inlineAttMap = new Map();
    let inlineAttSeq = 0;

    function formatBytesShort(bytes) {
        const n = Number(bytes);
        if (!Number.isFinite(n) || n <= 0) return '';
        if (n < 1024) return `${n} B`;
        if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
        return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    }

    function createInlineImgChip(att) {
        const uid = 'iatt_' + (++inlineAttSeq);
        inlineAttMap.set(uid, { ...att });
        const chip = document.createElement('span');
        chip.className = 'tchat-inline-img';
        chip.setAttribute('contenteditable', 'false');
        chip.dataset.attUid = uid;
        chip.title = `Preview ${att.name || 'image'}`;
        const src = imageSrcFromAtt(att);
        const img = document.createElement('img');
        img.src = src;
        img.alt = att.name || 'image';
        const nameEl = document.createElement('span');
        nameEl.className = 'tchat-inline-img-name';
        nameEl.textContent = att.name || 'image';
        chip.appendChild(img);
        chip.appendChild(nameEl);
        const sizeLbl = formatBytesShort(att.size);
        if (sizeLbl) {
            const sizeEl = document.createElement('span');
            sizeEl.className = 'tchat-inline-img-size';
            sizeEl.textContent = sizeLbl;
            chip.appendChild(sizeEl);
        }
        chip.addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            if (src) openLightbox(src, att.name || 'image');
        });
        return chip;
    }

    function syncInlineAttMapWithDom() {
        const input = $('tchat-input');
        const liveUids = new Set();
        if (input) {
            input.querySelectorAll('.tchat-inline-img').forEach(el => {
                if (el.dataset.attUid) liveUids.add(el.dataset.attUid);
            });
        }
        let changed = false;
        for (const uid of [...inlineAttMap.keys()]) {
            if (!liveUids.has(uid)) {
                inlineAttMap.delete(uid);
                changed = true;
            }
        }
        return changed;
    }

    function removeInlineImgByUid(uid) {
        const input = $('tchat-input');
        if (input) {
            const el = input.querySelector(`.tchat-inline-img[data-att-uid="${CSS.escape(uid)}"]`);
            if (el) el.remove();
        }
        inlineAttMap.delete(uid);
        cleanupEditorIfEmpty();
        persistComposerDraft();
        autoResizeInput();
        renderAttachmentChips();
    }

    function cleanupEditorIfEmpty(forceWhitespace = false) {
        const input = $('tchat-input');
        if (!input) return false;
        const hasChips = !!input.querySelector('.tchat-inline-img');
        if (!hasChips) {
            const raw = input.textContent || '';
            const cleaned = raw.replace(/\u200b/g, '');
            const isArtifactOnly = forceWhitespace
                ? !cleaned.trim().length
                : (!cleaned.length || (
                    !cleaned.replace(/[\r\n]/g, '').length
                    && input.querySelectorAll('br').length <= 1
                    && input.querySelectorAll('div, p').length <= 1
                ));
            if (isArtifactOnly && input.innerHTML !== '') {
                input.innerHTML = '';
                return true;
            }
        }
        return false;
    }

    function clearComposerEditor() {
        const input = $('tchat-input');
        if (input) input.innerHTML = '';
        inlineAttMap.clear();
        renderAttachmentChips();
    }

    function insertNodesAtRange(nodes, savedRange) {
        const input = $('tchat-input');
        if (!input || !nodes.length) return;
        const sel = window.getSelection();
        let range = null;
        if (savedRange && input.contains(savedRange.startContainer)) {
            range = savedRange.cloneRange();
        } else if (sel && sel.rangeCount && input.contains(sel.getRangeAt(0).startContainer)) {
            range = sel.getRangeAt(0).cloneRange();
        } else {
            range = document.createRange();
            range.selectNodeContents(input);
            range.collapse(false);
        }
        range.deleteContents();
        let lastNode = null;
        const frag = document.createDocumentFragment();
        for (const n of nodes) {
            frag.appendChild(n);
            lastNode = n;
        }
        range.insertNode(frag);
        if (lastNode && sel) {
            const after = document.createRange();
            after.setStartAfter(lastNode);
            after.collapse(true);
            sel.removeAllRanges();
            sel.addRange(after);
        }
        autoResizeInput();
        persistComposerDraft();
        renderAttachmentChips();
    }

    function getComposerPayload() {
        const input = $('tchat-input');
        const segments = [];
        const inlineAtts = [];
        const textParts = [];
        let hasInlineImg = false;

        function pushText(str) {
            if (!str) return;
            textParts.push(str);
            if (segments.length && segments[segments.length - 1].type === 'text') {
                segments[segments.length - 1].text += str;
            } else {
                segments.push({ type: 'text', text: str });
            }
        }

        function walk(node) {
            if (!node) return;
            if (node.nodeType === Node.TEXT_NODE) {
                pushText(node.nodeValue || '');
                return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            const el = node;
            if (el.classList && el.classList.contains('tchat-inline-img')) {
                const uid = el.dataset.attUid;
                const att = inlineAttMap.get(uid);
                if (att) {
                    const idx = inlineAtts.length;
                    inlineAtts.push({ ...att });
                    segments.push({ type: 'image', index: idx });
                    hasInlineImg = true;
                }
                return;
            }
            if (el.tagName === 'BR') {
                pushText('\n');
                return;
            }
            const isBlock = el.tagName === 'DIV' || el.tagName === 'P';
            if (isBlock && textParts.length && !textParts[textParts.length - 1].endsWith('\n')) {
                pushText('\n');
            }
            for (const child of el.childNodes) {
                walk(child);
            }
        }

        if (input) {
            for (const child of input.childNodes) {
                walk(child);
            }
        }

        const nonImgFiles = (state.attachments || []).filter(a => a && a.type !== 'image');
        const legacyImgs = (state.attachments || []).filter(a => a && a.type === 'image');
        const attachments = [...inlineAtts, ...legacyImgs, ...nonImgFiles];
        const rawText = textParts.join('').replace(/\u00a0/g, ' ');
        return {
            text: rawText,
            segments: hasInlineImg ? segments : [],
            attachments,
        };
    }

    function getComposerText() {
        return getComposerPayload().text;
    }

    function setComposerTextOnly(text) {
        const input = $('tchat-input');
        clearComposerEditor();
        if (!input || !text) return;
        input.appendChild(document.createTextNode(String(text)));
    }

    function getComposerDraftRaw() {
        const p = getComposerPayload();
        if (p.segments.length) {
            return JSON.stringify({ v: 2, text: p.text, segments: p.segments, attachments: p.attachments.filter(a => a.type === 'image') });
        }
        return p.text;
    }

    function applyComposerDraftRaw(raw) {
        const input = $('tchat-input');
        clearComposerEditor();
        if (!input || !raw) return;
        if (raw.startsWith('{') && raw.includes('"v":2')) {
            try {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.v === 2 && Array.isArray(parsed.segments)) {
                    const atts = Array.isArray(parsed.attachments) ? parsed.attachments : [];
                    const frag = document.createDocumentFragment();
                    for (const seg of parsed.segments) {
                        if (!seg) continue;
                        if (seg.type === 'text' && seg.text) {
                            frag.appendChild(document.createTextNode(seg.text));
                        } else if (seg.type === 'image') {
                            const att = atts[seg.index];
                            if (att) frag.appendChild(createInlineImgChip(att));
                        }
                    }
                    input.appendChild(frag);
                    return;
                }
            } catch (_) {}
        }
        input.appendChild(document.createTextNode(raw));
    }

    function getCaretTextOffset(root) {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount || !root) return 0;
        const range = sel.getRangeAt(0);
        if (!root.contains(range.startContainer)) return getComposerText().length;
        let offset = 0;
        let done = false;
        function walk(node) {
            if (done || !node) return;
            if (node === range.startContainer) {
                if (node.nodeType === Node.TEXT_NODE) {
                    offset += range.startOffset;
                } else {
                    for (let i = 0; i < range.startOffset; i++) {
                        countAll(node.childNodes[i]);
                    }
                }
                done = true;
                return;
            }
            if (node.nodeType === Node.TEXT_NODE) {
                offset += (node.nodeValue || '').length;
                return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            if (node.classList?.contains('tchat-inline-img')) return;
            if (node.tagName === 'BR') { offset += 1; return; }
            for (const c of node.childNodes) {
                walk(c);
                if (done) return;
            }
        }
        function countAll(node) {
            if (!node) return;
            if (node.nodeType === Node.TEXT_NODE) { offset += (node.nodeValue || '').length; return; }
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            if (node.classList?.contains('tchat-inline-img')) return;
            if (node.tagName === 'BR') { offset += 1; return; }
            for (const c of node.childNodes) countAll(c);
        }
        walk(root);
        return offset;
    }

    function replaceTextRangeBeforeCaret(root, startOffset, endOffset, replacement) {
        if (!root) return;
        let cur = 0;
        let startNode = null, startOff = 0;
        let endNode = null, endOff = 0;
        function walk(node) {
            if (!node) return;
            if (node.nodeType === Node.TEXT_NODE) {
                const len = (node.nodeValue || '').length;
                if (!startNode && startOffset >= cur && startOffset <= cur + len) {
                    startNode = node;
                    startOff = startOffset - cur;
                }
                if (!endNode && endOffset >= cur && endOffset <= cur + len) {
                    endNode = node;
                    endOff = endOffset - cur;
                }
                cur += len;
                return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            if (node.classList?.contains('tchat-inline-img')) return;
            if (node.tagName === 'BR') { cur += 1; return; }
            for (const c of node.childNodes) walk(c);
        }
        walk(root);
        if (startNode && endNode) {
            const range = document.createRange();
            range.setStart(startNode, startOff);
            range.setEnd(endNode, endOff);
            range.deleteContents();
            const textNode = document.createTextNode(replacement);
            range.insertNode(textNode);
            const sel = window.getSelection();
            if (sel) {
                const after = document.createRange();
                after.setStartAfter(textNode);
                after.collapse(true);
                sel.removeAllRanges();
                sel.addRange(after);
            }
        }
        cleanupEditorIfEmpty();
    }

    function setComposerDraftContext(project, chatId) {
        state.draftProject = project || null;
        state.draftChatId = chatId || null;
    }

    function readComposerDraft(project, chatId) {
        const key = composerDraftKey(project, chatId);
        if (!key) return null;
        try { return localStorage.getItem(key); } catch (_) { return null; }
    }

    function persistComposerDraft() {
        const key = composerDraftKey(state.draftProject, state.draftChatId);
        if (!key) return;
        try {
            const raw = getComposerDraftRaw();
            if (raw) localStorage.setItem(key, raw);
            else localStorage.removeItem(key);
        } catch (_) {}
    }

    function restoreComposerDraft(chatId) {
        const input = $('tchat-input');
        if (!state.project || !input) return;
        setComposerDraftContext(state.project, chatId);
        applyComposerDraftRaw(readComposerDraft(state.project, chatId) || '');
        renderAttachmentChips();
        autoResizeInput();
        updateAC();
    }

    function removeComposerDraft(project, chatId) {
        const key = composerDraftKey(project, chatId);
        if (!key) return;
        try { localStorage.removeItem(key); } catch (_) {}
    }

    function resetPromptHistory() {
        state.historyIndex = -1;
        state.historyDraft = null;
        state.historyFastBrowse = false;
        state.globalHistoryIndex = -1;
        state.globalHistoryDraft = null;
        state.globalHistorySeq += 1;
    }

    function formatPromptAge(iso) {
        if (!iso) return '';
        const t = new Date(iso).getTime();
        if (Number.isNaN(t)) return '';
        const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
        if (sec < 60) return `${sec}s ago`;
        if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
        if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
        return `${Math.floor(sec / 86400)}d ago`;
    }

    async function fetchGlobalPromptHistory() {
        const params = new URLSearchParams({ limit: '100' });
        if (state.project) params.set('project', state.project);
        if (state.activeChat?.id) params.set('exclude_chat_id', state.activeChat.id);
        const res = await fetch('/api/chat/prompt-history?' + params.toString(), { cache: 'no-store' });
        if (!res.ok) return [];
        const data = await res.json();
        return Array.isArray(data.prompts) ? data.prompts : [];
    }

    async function stepGlobalPromptHistory(delta) {
        const input = $('tchat-input');
        if (!input || state.globalHistoryFetching) return;
        if (delta > 0 && state.globalHistoryIndex < 0) {
            state.globalHistoryFetching = true;
            const seq = ++state.globalHistorySeq;
            const draft = state.historyDraft !== null ? state.historyDraft : getComposerDraftRaw();
            try {
                const list = await fetchGlobalPromptHistory();
                if (seq !== state.globalHistorySeq) return;
                if (!list.length) {
                    showChatToast('No recent prompts found in other chats or workspaces');
                    return;
                }
                state.historyIndex = -1;
                state.historyDraft = null;
                state.historyFastBrowse = false;
                state.globalHistory = list;
                state.globalHistoryDraft = draft;
                state.globalHistoryIndex = 0;
            } catch (_) {
                showChatToast('Could not load cross-workspace prompt history');
                return;
            } finally {
                state.globalHistoryFetching = false;
            }
        } else if (state.globalHistoryIndex < 0) {
            return;
        } else if (delta > 0) {
            if (state.globalHistoryIndex < state.globalHistory.length - 1) {
                state.globalHistoryIndex += 1;
            }
        } else {
            if (state.globalHistoryIndex > 0) {
                state.globalHistoryIndex -= 1;
            } else {
                const saved = state.globalHistoryDraft || '';
                resetPromptHistory();
                applyComposerDraftRaw(saved);
                persistComposerDraft();
                autoResizeInput();
                placeCaretAtEnd(input);
                hideAC();
                return;
            }
        }

        const item = state.globalHistory[state.globalHistoryIndex];
        if (!item) return;
        setComposerTextOnly(item.text);
        autoResizeInput();
        placeCaretAtEnd(input);
        hideAC();
        const age = formatPromptAge(item.created_at);
        const parts = [item.project, item.chat_title, age].filter(Boolean);
        showChatToast(parts.join(' · '));
    }

    function getSentPromptHistory() {
        const msgs = state.activeChat?.messages || [];
        const list = [];
        for (const m of msgs) {
            if (!m || m.role !== 'user') continue;
            const txt = String(m.content || '').trim();
            if (!txt) continue;
            if (list.length && list[list.length - 1] === txt) continue;
            list.push(txt);
        }
        return list;
    }

    function placeCaretAtEnd(root) {
        if (!root) return;
        const sel = window.getSelection();
        if (!sel) return;
        const range = document.createRange();
        const last = root.lastChild;
        if (last && last.nodeType === Node.TEXT_NODE) {
            range.setStart(last, (last.nodeValue || '').length);
            range.collapse(true);
        } else {
            range.selectNodeContents(root);
            range.collapse(false);
        }
        sel.removeAllRanges();
        sel.addRange(range);
    }

    function isCaretOnEdgeLine(root, edge) {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
        const range = sel.getRangeAt(0);
        if (!root.contains(range.startContainer)) return false;
        const fullText = getComposerText();
        if (!fullText && !root.querySelector('.tchat-inline-img')) return true;
        const offset = getCaretTextOffset(root);
        if (edge === 'start' && offset === 0) return true;
        if (edge === 'end' && offset >= fullText.length) return true;

        const rect = range.getClientRects()[0] || range.getBoundingClientRect();
        const rootRect = root.getBoundingClientRect();
        if (!rect || (rect.width === 0 && rect.height === 0 && rect.top === 0)) {
            return edge === 'start' ? offset === 0 : offset >= fullText.length;
        }
        const cs = window.getComputedStyle(root);
        const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) * 1.5) || 21;
        const padTop = parseFloat(cs.paddingTop) || 0;
        if (edge === 'start') {
            return rect.top <= rootRect.top + padTop + lh * 0.75;
        }
        const fullRange = document.createRange();
        fullRange.selectNodeContents(root);
        const allRects = fullRange.getClientRects();
        if (!allRects.length) return true;
        const lastRect = allRects[allRects.length - 1];
        return rect.bottom >= lastRect.bottom - lh * 0.75 && rect.top >= lastRect.top - lh * 0.75;
    }

    async function toggleLiveDictation() {
        const button = $('tchat-live-mic-btn');
        if (state.liveDictation) {
            const live = state.liveDictation;
            state.liveDictation = null;
            try { live.processor.disconnect(); live.source.disconnect(); live.mute.disconnect(); } catch (_) {}
            live.stream.getTracks().forEach(track => track.stop());
            live.context.close().catch(() => {});
            try { live.socket.close(); } catch (_) {}
            button?.classList.remove('recording');
            button?.setAttribute('aria-pressed', 'false');
            button?.setAttribute('aria-label', 'Start Gemini Live dictation');
            button.title = 'Dictate with Gemini Live';
            return;
        }
        if (!navigator.mediaDevices?.getUserMedia || !window.WebSocket) {
            alert('Microphone capture is unavailable in this browser.'); return;
        }
        try {
            const socket = new WebSocket('ws://127.0.0.1:18766/live');
            await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Gemini Live bridge did not connect. Start Gemini Live first.')), 5000);
                socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
                socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Could not connect to the Gemini Live bridge. Start Gemini Live first.')); }, { once: true });
            });
            const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
            const context = new AudioContext({ sampleRate: 16000 });
            await context.resume();
            const source = context.createMediaStreamSource(stream);
            const processor = context.createScriptProcessor(4096, 1, 1);
            const mute = context.createGain(); mute.gain.value = 0;
            processor.onaudioprocess = event => {
                if (socket.readyState !== WebSocket.OPEN) return;
                const samples = event.inputBuffer.getChannelData(0), pcm = new Int16Array(samples.length);
                for (let i = 0; i < samples.length; i++) pcm[i] = Math.max(-1, Math.min(1, samples[i])) * 32767;
                let raw = ''; const bytes = new Uint8Array(pcm.buffer);
                for (let i = 0; i < bytes.length; i++) raw += String.fromCharCode(bytes[i]);
                socket.send(JSON.stringify({ type: 'audio', data: btoa(raw) }));
            };
            socket.addEventListener('message', event => {
                let message; try { message = JSON.parse(event.data); } catch (_) { return; }
                if (message.type === 'transcript' && message.role === 'user' && message.text) {
                    const input = $('tchat-input'); if (!input) return;
                    const text = message.text.trim();
                    const cur = getComposerText();
                    if (text && !cur.endsWith(text)) {
                        insertNodesAtRange([document.createTextNode(`${cur && !/\s$/.test(cur) ? ' ' : ''}${text}`)]);
                    }
                } else if (message.type === 'error') { console.warn('Gemini Live dictation:', message.message); }
            });
            source.connect(processor); processor.connect(mute); mute.connect(context.destination);
            state.liveDictation = { socket, stream, context, source, processor, mute };
            button?.classList.add('recording'); button?.setAttribute('aria-pressed', 'true');
            button?.setAttribute('aria-label', 'Stop Gemini Live dictation'); button.title = 'Stop Gemini Live dictation';
        } catch (error) {
            console.error(error); alert(error.message || 'Could not start Gemini Live dictation.');
        }
    }

    function syncQueuedSendIndicator() {
        const indicator = $('tchat-queued-send-indicator');
        if (!indicator) return;
        const queued = state.queuedSend;
        const allQueue = Array.isArray(queued) ? queued : (queued ? [queued] : []);
        const queue = allQueue.filter(item => item.project === state.project && item.chatId === state.activeChat?.id);
        const isQueued = queue.length > 0;
        indicator.hidden = !isQueued;
        const preview = $('tchat-queued-send-preview');
        if (preview) {
            preview.textContent = isQueued ? `${queue.length > 1 ? `${queue.length} queued · ` : ''}${(queue[0].text || '').replace(/\s+/g, ' ').trim()}` : '';
            preview.title = isQueued ? queue.map((item, i) => `${i + 1}. ${item.text || '(attachment)'}`).join('\n') : 'Queued message';
        }
        const list = $('tchat-queue-list');
        if (list) list.innerHTML = isQueued ? queue.map((item, i) => `<div class="tchat-queue-item"><span>${i + 1}. ${escHtml((item.text || '(attachment)').replace(/\s+/g, ' ').trim())}</span><button type="button" data-queue-remove="${i}" aria-label="Remove queued message ${i + 1}" title="Remove this queued message">×</button></div>`).join('') : '';
    }

    function renderAttachmentChips() {
        const el = $('tchat-composer-chips');
        if (!el) return;
        const parts = [];
        state.referencedFiles.forEach((f, i) => {
            const tip = isNonTextFilePath(f) ? `Click to open @${f} in default app` : `Click to preview @${f}`;
            parts.push(`<span class="tchat-chip file clickable" data-preview-file="${i}" title="${escHtml(tip)}">@${escHtml(f)} <button type="button" data-rm-file="${i}" aria-label="Remove file">×</button></span>`);
        });
        state.referencedElements.forEach((el, i) => {
            const tag = String(el.tag || 'element');
            const sel = String(el.selector || tag);
            const imgUrl = el.image?.url || '';
            const errCount = Array.isArray(el.recent_errors) ? el.recent_errors.length : 0;
            const dimTxt = el.rect?.width && el.rect?.height ? `${el.rect.width}×${el.rect.height}` : '';
            const subTxt = [dimTxt, el.text ? `"${el.text.slice(0, 26)}"` : shortUrlHost(el.url)].filter(Boolean).join(' · ');
            const thumb = imgUrl
                ? `<img src="${escHtml(imgUrl)}" alt="Element preview" data-preview-src="${escHtml(imgUrl)}" />`
                : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 9h6M9 13h4"/></svg>`;
            parts.push(`
                <div class="tchat-el-chip" data-el-idx="${i}" title="Click to inspect details">
                    <span class="tchat-el-thumb">${thumb}</span>
                    <div class="tchat-el-info">
                        <div class="tchat-el-title"><span class="tchat-el-tag-badge">&lt;${escHtml(tag)}&gt;</span><span class="tchat-el-sel">${escHtml(sel)}</span></div>
                        <div class="tchat-el-sub">${errCount ? '<span class="tchat-el-err-dot" title="Has console errors"></span>' : ''}<span>${escHtml(subTxt || 'Picked element')}</span></div>
                    </div>
                    <button type="button" class="tchat-el-rm" data-rm-el="${i}" aria-label="Remove element">×</button>
                </div>`);
        });
        state.referencedThreads.forEach((t, i) => {
            const countTxt = Number(t.message_count) > 0 ? ` · ${Number(t.message_count)}` : '';
            parts.push(`<span class="tchat-chip thread clickable" data-preview-thread="${i}" title="Click to preview ${escHtml(t.project)}: ${escHtml(t.title)}">${THREAD_REF_ICON_SVG}<span>${escHtml(t.title)}${escHtml(countTxt)}</span> <button type="button" data-rm-thread="${i}" aria-label="Remove referenced thread">×</button></span>`);
        });
        state.referencedAgents.forEach((ag, i) => {
            const name = typeof ag === 'string' ? ag : (ag.name || ag.id);
            const title = typeof ag === 'object' && ag.description ? ag.description : 'Custom agent';
            parts.push(`<span class="tchat-chip agent clickable" data-preview-agent="${i}" title="Click to preview ${escHtml(title)}">🤖 ${escHtml(name)} <button type="button" data-rm-agent="${i}" aria-label="Remove agent">×</button></span>`);
        });
        state.referencedSkills.forEach((s, i) => {
            parts.push(`<span class="tchat-chip skill clickable" data-preview-skill="${i}" title="Click to preview $${escHtml(s)}">$${escHtml(s)} <button type="button" data-rm-skill="${i}" aria-label="Remove skill">×</button></span>`);
        });
        const inputEl = $('tchat-input');
        const inlineEntries = [];
        if (inputEl) {
            inputEl.querySelectorAll('.tchat-inline-img').forEach(node => {
                const uid = node.dataset.attUid;
                const att = uid ? inlineAttMap.get(uid) : null;
                if (att) inlineEntries.push({ uid, att });
            });
        }
        inlineEntries.forEach(({ uid, att }) => {
            const imgSrc = imageSrcFromAtt(att);
            if (!imgSrc) return;
            parts.push(`
                <div class="tchat-img-tile" title="${escHtml(att.name || 'image')}">
                    <img src="${escHtml(imgSrc)}" alt="${escHtml(att.name || 'image')}" data-preview-src="${escHtml(imgSrc)}" />
                    <span class="tchat-img-tile-name">${escHtml(att.name || 'image')}</span>
                    <button type="button" class="tchat-img-tile-rm" data-rm-inline-uid="${escHtml(uid)}" aria-label="Remove image">×</button>
                </div>`);
        });
        state.attachments.forEach((a, i) => {
            const imgSrc = a.type === 'image' ? imageSrcFromAtt(a) : '';
            if (imgSrc) {
                parts.push(`
                    <div class="tchat-img-tile" title="${escHtml(a.name || 'image')}">
                        <img src="${escHtml(imgSrc)}" alt="${escHtml(a.name || 'image')}" data-preview-src="${escHtml(imgSrc)}" />
                        <span class="tchat-img-tile-name">${escHtml(a.name || 'image')}</span>
                        <button type="button" class="tchat-img-tile-rm" data-rm-att="${i}" aria-label="Remove image">×</button>
                    </div>`);
            } else {
                const cls = a.source === 'terminal' ? 'terminal' : 'file';
                const tip = isExternalOpenAttachment(a)
                    ? `Click to open ${a.name || 'file'} in default app`
                    : `Click to preview ${a.name || 'attachment'}`;
                parts.push(`<span class="tchat-chip ${cls} clickable" data-preview-att="${i}" title="${escHtml(tip)}">${escHtml(a.name)} <button type="button" data-rm-att="${i}" aria-label="Remove attachment">×</button></span>`);
            }
        });
        el.innerHTML = parts.join('');
        el.querySelectorAll('[data-rm-el]').forEach(b => b.onclick = (e) => { e.stopPropagation(); state.referencedElements.splice(Number(b.dataset.rmEl), 1); renderAttachmentChips(); });
        el.querySelectorAll('.tchat-el-chip').forEach(card => {
            card.onclick = (e) => {
                if (e.target.closest('[data-rm-el]') || e.target.closest('[data-preview-src]')) return;
                const picked = state.referencedElements[Number(card.dataset.elIdx)];
                if (picked) openElementPreviewModal(picked);
            };
        });
        el.querySelectorAll('[data-rm-thread]').forEach(b => b.onclick = (e) => { e.stopPropagation(); state.referencedThreads.splice(Number(b.dataset.rmThread), 1); renderAttachmentChips(); });
        el.querySelectorAll('[data-rm-file]').forEach(b => b.onclick = (e) => { e.stopPropagation(); state.referencedFiles.splice(Number(b.dataset.rmFile), 1); renderAttachmentChips(); });
        el.querySelectorAll('[data-rm-agent]').forEach(b => b.onclick = (e) => { e.stopPropagation(); state.referencedAgents.splice(Number(b.dataset.rmAgent), 1); renderAttachmentChips(); });
        el.querySelectorAll('[data-rm-skill]').forEach(b => b.onclick = (e) => { e.stopPropagation(); state.referencedSkills.splice(Number(b.dataset.rmSkill), 1); renderAttachmentChips(); });
        el.querySelectorAll('[data-rm-inline-uid]').forEach(b => b.onclick = (e) => { e.stopPropagation(); removeInlineImgByUid(b.dataset.rmInlineUid); });
        el.querySelectorAll('[data-rm-att]').forEach(b => b.onclick = (e) => { e.stopPropagation(); state.attachments.splice(Number(b.dataset.rmAtt), 1); renderAttachmentChips(); });
        el.querySelectorAll('[data-preview-file]').forEach(chip => {
            chip.onclick = (e) => {
                if (e.target.closest('button')) return;
                const f = state.referencedFiles[Number(chip.dataset.previewFile)];
                if (f) previewReferencedFile(f);
            };
        });
        el.querySelectorAll('[data-preview-thread]').forEach(chip => {
            chip.onclick = (e) => {
                if (e.target.closest('button')) return;
                const t = state.referencedThreads[Number(chip.dataset.previewThread)];
                if (t) previewReferencedThread(t);
            };
        });
        el.querySelectorAll('[data-preview-agent]').forEach(chip => {
            chip.onclick = (e) => {
                if (e.target.closest('button')) return;
                const ag = state.referencedAgents[Number(chip.dataset.previewAgent)];
                if (ag) previewReferencedAgent(ag);
            };
        });
        el.querySelectorAll('[data-preview-skill]').forEach(chip => {
            chip.onclick = (e) => {
                if (e.target.closest('button')) return;
                const s = state.referencedSkills[Number(chip.dataset.previewSkill)];
                if (s) previewReferencedSkill(s);
            };
        });
        el.querySelectorAll('[data-preview-att]').forEach(chip => {
            chip.onclick = (e) => {
                if (e.target.closest('button')) return;
                const a = state.attachments[Number(chip.dataset.previewAtt)];
                if (a) previewChatAttachment(a);
            };
        });
        el.querySelectorAll('[data-preview-src]').forEach(img => img.onclick = () => openLightbox(img.dataset.previewSrc, img.alt));
    }

    // ------------------------------------------------------------------
    // Streaming Send / Stop / Approval
    // ------------------------------------------------------------------

    function runKeyFor(project, chatId) {
        if (!project || !chatId) return null;
        return `${project}::${chatId}`;
    }

    function getActiveRun(project = state.project, chatId = state.activeChat?.id) {
        const key = runKeyFor(project, chatId);
        return key ? (state.activeRuns.get(key) || null) : null;
    }

    function isChatStreaming(project, chatId) {
        return Boolean(getActiveRun(project, chatId));
    }

    function isActiveChatStreaming() {
        return Boolean(getActiveRun(state.project, state.activeChat?.id));
    }

    function mergeLiveRunIntoChat(project, chat) {
        if (!project || !chat?.id) return chat;
        const run = getActiveRun(project, chat.id);
        if (!run) return chat;
        const msgs = Array.isArray(chat.messages) ? [...chat.messages] : [];
        if (run.liveUser && !msgs.some(m => m.id === run.liveUser.id) && !msgs.some(m => m.role === 'user' && m.content === run.liveUser.content && msgs.indexOf(m) >= Math.max(0, msgs.length - 3))) {
            msgs.push(run.liveUser);
        }
        const liveIdx = msgs.findIndex(m => m.id === run.liveAssistant.id);
        if (liveIdx >= 0) {
            msgs[liveIdx] = { ...msgs[liveIdx], ...run.liveAssistant };
        } else {
            const last = msgs[msgs.length - 1];
            if (last && last.role === 'assistant' && last.in_progress) {
                msgs[msgs.length - 1] = { ...last, ...run.liveAssistant };
            } else {
                msgs.push(run.liveAssistant);
            }
        }
        chat.messages = msgs;
        return chat;
    }

    function setActiveChatOrchestrate(enabled) {
        const next = !!enabled;
        state.orchestrateEnabled = next;
        if (state.activeChat) {
            state.activeChat.orchestrate_enabled = next;
            if (state.project && state.activeChat.id) {
                fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(state.activeChat.id)}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ orchestrate_enabled: next }),
                }).catch(() => {});
            }
        }
        updateComposerMeta();
    }

    window._tuiChatDecide = async function (approvalId, decision, comment) {
        const run = getActiveRun();
        if (!run?.runId) return;
        try {
            const body = { run_id: run.runId, approval_id: approvalId, decision };
            if (comment) body.comment = comment;
            await fetch('/api/chat/approve', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
        } catch (_) {}
    };

    window._tuiTogglePlanComment = function (approvalId) {
        document.getElementById(`tchat-plan-edit-${approvalId}`)?.classList.remove('show');
        const box = document.getElementById(`tchat-plan-comment-${approvalId}`);
        if (!box) return;
        const willShow = !box.classList.contains('show');
        box.classList.toggle('show', willShow);
        if (willShow) {
            const inp = document.getElementById(`tchat-plan-comment-input-${approvalId}`);
            setTimeout(() => inp?.focus(), 0);
        }
    };

    window._tuiSubmitPlanComment = function (approvalId, decision = 'comment') {
        const inp = document.getElementById(`tchat-plan-comment-input-${approvalId}`);
        const text = (inp?.value || '').trim();
        if (!text) {
            inp?.focus();
            return;
        }
        window._tuiChatDecide(approvalId, decision === 'replan' ? 'replan' : 'comment', text);
    };

    window._tuiTogglePlanEdit = function (approvalId) {
        document.getElementById(`tchat-plan-comment-${approvalId}`)?.classList.remove('show');
        const box = document.getElementById(`tchat-plan-edit-${approvalId}`);
        if (!box) return;
        const willShow = !box.classList.contains('show');
        box.classList.toggle('show', willShow);
        if (willShow) {
            const ta = document.getElementById(`tchat-plan-edit-ta-${approvalId}`);
            setTimeout(() => ta?.focus(), 0);
        }
    };

    window._tuiSubmitPlanEdit = function (approvalId) {
        const ta = document.getElementById(`tchat-plan-edit-ta-${approvalId}`);
        const edited = (ta?.value || '').trim();
        if (!edited) {
            ta?.focus();
            return;
        }
        window._tuiChatDecide(approvalId, 'edit_brief', edited);
    };

    async function stopActiveRun(project = state.project, chatId = state.activeChat?.id) {
        const run = getActiveRun(project, chatId);
        if (!run) return;
        run.stopping = true;
        if (run.liveAssistant) run.liveAssistant.stopped = true;
        for (const tc of (run.liveAssistant?.tool_calls || [])) {
            if (tc && (tc.status === 'running' || tc.status === 'waiting_approval')) {
                tc.status = 'interrupted';
                if (typeof tc.started_at === 'number' && tc.elapsed_ms == null) {
                    tc.elapsed_ms = Math.max(0, Math.round(Date.now() - tc.started_at * 1000));
                }
            }
        }
        if (run.liveAssistant) {
            run.liveAssistant.status_text = '';
        }
        if (state.project === project && state.activeChat?.id === chatId) {
            renderActiveChat(false);
        }
        stopLiveAudioPlayback();
        fetch('/api/chat/stop', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ run_id: run.runId || '', project, chat_id: chatId }),
        }).catch(() => {});
        try { run.abortController?.abort(); } catch (_) {}
    }

    function patchLiveAssistantDom(liveAssistant, runState) {
        const msgContainer = $('tchat-messages');
        if (!msgContainer || !liveAssistant?.id) return false;
        if (state.editingMsgId && state.editingMsgId === liveAssistant.id) return false;
        const msgNode = msgContainer.querySelector(`.tchat-msg.assistant[data-msg-id="${CSS.escape(liveAssistant.id)}"]`);
        if (!msgNode) return false;
        const timeline = msgNode.querySelector('.tchat-msg-bubble.tchat-timeline');
        if (!timeline) return false;

        updateAssistantMetaBadgeDom(liveAssistant);
        const nearBottom = (msgContainer.scrollHeight - msgContainer.scrollTop - msgContainer.clientHeight) < 140;
        const cache = runState.segCache || (runState.segCache = new Map());
        const segs = Array.isArray(liveAssistant.segments) ? liveAssistant.segments : [];
        const toolCalls = Array.isArray(liveAssistant.tool_calls) ? liveAssistant.tool_calls : [];
        const tcMap = new Map(toolCalls.map(tc => [tc.id, tc]));

        const patchSegList = (container, desired, startAfter, anchor) => {
            const existingByKey = new Map();
            container.querySelectorAll(':scope > [data-seg-key]').forEach(el => {
                existingByKey.set(el.dataset.segKey, el);
            });
            const keepKeys = new Set();
            let prevEl = startAfter || null;
            for (const item of desired) {
                keepKeys.add(item.key);
                let el = existingByKey.get(item.key) || null;
                const cached = cache.get(item.key);

                if (item.type === 'text') {
                    if (!el || !cached || cached.text !== item.text) {
                        const html = renderMarkdown(item.text);
                        cache.set(item.key, { text: item.text, html });
                        if (!el) {
                            el = document.createElement('div');
                            el.className = 'tchat-md tchat-seg-text';
                            el.dataset.segKey = item.key;
                        }
                        el.innerHTML = html;
                    }
                } else {
                    const tc = item.tc;
                    const fp = `${tc.status || ''}|${(tc.result || '').length}|${tc.approval_id || ''}|${tc.elapsed_ms ?? ''}|${tc.name || ''}|${tc.args ? Object.keys(tc.args).length : 0}`;
                    if (!el || !cached || cached.fp !== fp) {
                        const wasOpen = el ? Boolean(el.open) : false;
                        const tpl = document.createElement('template');
                        tpl.innerHTML = renderToolCard(tc, item.key).trim();
                        const nextEl = tpl.content.firstElementChild;
                        if (nextEl) {
                            nextEl.open = wasOpen || tc.status === 'waiting_approval';
                            if (el) el.replaceWith(nextEl);
                            el = nextEl;
                        }
                        cache.set(item.key, { fp });
                    }
                }

                if (el) {
                    const expectedNext = prevEl ? prevEl.nextElementSibling : container.firstElementChild;
                    if (el !== expectedNext) {
                        container.insertBefore(el, expectedNext || anchor || null);
                    }
                    prevEl = el;
                }
            }
            for (const [key, el] of existingByKey.entries()) {
                if (!keepKeys.has(key)) {
                    el.remove();
                    cache.delete(key);
                }
            }
        };

        const patchOrchStrip = () => {
            const steps = Array.isArray(liveAssistant.orchestrate_steps) ? liveAssistant.orchestrate_steps : [];
            const msgMeta = msgNode.querySelector(':scope > .tchat-msg-meta');
            const existingStrip = msgNode.querySelector(':scope > .tchat-orch-strip');
            if (!steps.length) {
                if (existingStrip) existingStrip.remove();
                return;
            }
            const stepIdsKey = steps.map(s => s.id).join('|');
            const doneCount = steps.filter(s => s && s.status === 'done').length;
            const canFix = Boolean(liveAssistant.review_needs_fixes && liveAssistant.id && !liveAssistant.in_progress);
            if (!existingStrip || existingStrip.dataset.stepIds !== stepIdsKey || existingStrip.dataset.canFix !== (canFix ? '1' : '0')) {
                const tpl = document.createElement('template');
                tpl.innerHTML = renderOrchStripHtml(liveAssistant, true).trim();
                const nextStripEl = tpl.content.firstElementChild;
                if (nextStripEl) {
                    if (existingStrip) existingStrip.replaceWith(nextStripEl);
                    else msgNode.insertBefore(nextStripEl, msgMeta || null);
                }
                return;
            }
            const countEl = existingStrip.querySelector('.tchat-orch-strip-count');
            const nextCount = `${doneCount}/${steps.length}`;
            if (countEl && countEl.textContent !== nextCount) countEl.textContent = nextCount;
            for (const st of steps) {
                const row = existingStrip.querySelector(`[data-orch-toggle-step="${CSS.escape(st.id)}"]`);
                if (!row) continue;
                const dur = Number(st.elapsed_ms) > 0 ? formatToolDuration(Number(st.elapsed_ms)) : (st.status === 'running' ? 'Running…' : '');
                const rowFp = `${st.status || ''}|${dur}|${st.label || ''}`;
                if (row.dataset.rowFp === rowFp) continue;
                row.dataset.rowFp = rowFp;
                const stCls = st.status === 'running' ? 'running' : (st.status === 'warn' ? 'warn' : (st.status === 'done' ? 'done' : (st.status === 'stopped' ? 'stopped' : '')));
                const nextCls = `tchat-orch-strip-chip${stCls ? ' ' + stCls : ''}`;
                if (row.className !== nextCls) row.className = nextCls;
                const lblEl = row.querySelector('.tchat-orch-strip-lbl');
                if (lblEl && lblEl.textContent !== String(st.label || '')) lblEl.textContent = String(st.label || '');
                const rightEl = row.querySelector('.tchat-orch-strip-right');
                if (rightEl) {
                    const nextStatus = String(st.status || '');
                    if (rightEl.dataset.status !== nextStatus) {
                        rightEl.dataset.status = nextStatus;
                        const statusMark = st.status === 'done' ? '✓' : (st.status === 'warn' ? '!' : (st.status === 'stopped' ? '■' : ''));
                        const durHtml = dur ? `<span class="tchat-orch-strip-dur">${escHtml(dur)}</span>` : '';
                        const iconHtml = st.status === 'running'
                            ? `<span class="tchat-orch-strip-spin" aria-hidden="true">${toolStatusIconSvg('running')}</span>`
                            : (statusMark ? `<span class="tchat-orch-strip-mark" aria-hidden="true">${statusMark}</span>` : '');
                        rightEl.innerHTML = durHtml + iconHtml;
                    } else {
                        const durEl = rightEl.querySelector('.tchat-orch-strip-dur');
                        if (durEl && durEl.textContent !== dur) durEl.textContent = dur;
                    }
                }
            }
        };

        const anchor = timeline.querySelector(':scope > .tchat-status-line')
            || timeline.querySelector(':scope > .tchat-error-box')
            || null;

        if (Array.isArray(liveAssistant.orchestrate_steps) && liveAssistant.orchestrate_steps.length) {
            const steps = liveAssistant.orchestrate_steps;
            const msgKey = String(liveAssistant.id || '');
            const stepById = new Map(steps.map(s => [s.id, s]));
            const grouped = new Map();
            const ungrouped = [];
            const seenTcIds = new Set();

            for (let i = 0; i < segs.length; i++) {
                const seg = segs[i];
                if (!seg) continue;
                let item = null;
                if (seg.type === 'text' && seg.text) {
                    item = { key: `t:${i}`, type: 'text', text: seg.text };
                } else if (seg.type === 'tool' && tcMap.has(seg.id)) {
                    seenTcIds.add(seg.id);
                    item = { key: `tool:${seg.id}`, type: 'tool', tc: tcMap.get(seg.id) };
                }
                if (!item) continue;
                if (seg.step_id && stepById.has(seg.step_id)) {
                    if (!grouped.has(seg.step_id)) grouped.set(seg.step_id, []);
                    grouped.get(seg.step_id).push(item);
                } else {
                    ungrouped.push(item);
                }
            }
            for (const tc of toolCalls) {
                if (!seenTcIds.has(tc.id)) {
                    ungrouped.push({ key: `tool:${tc.id}`, type: 'tool', tc });
                }
            }

            timeline.querySelectorAll(':scope > .tchat-tools-list, :scope > .tchat-md:not([data-seg-key])').forEach(el => el.remove());

            const existingSecs = new Map();
            timeline.querySelectorAll(':scope > details.tchat-orch-step-sec[data-orch-step-id]').forEach(sec => {
                existingSecs.set(sec.dataset.orchStepId, sec);
            });
            const keepStepIds = new Set();
            let prevSec = null;

            for (const st of steps) {
                keepStepIds.add(st.id);
                const k = `${msgKey}:${st.id}`;
                const hasWaiting = segs.some(s => s && s.step_id === st.id && s.type === 'tool' && tcMap.get(s.id)?.status === 'waiting_approval');
                const shouldAutoCollapse = !hasWaiting && state.autoCollapsedOrchSteps.has(k) && state.collapsedOrchSteps.has(k);
                const dur = Number(st.elapsed_ms) > 0 ? formatToolDuration(Number(st.elapsed_ms)) : (st.status === 'running' ? 'Running…' : '');
                const stCls = st.status === 'running' ? 'status-running' : (st.status === 'warn' ? 'status-warn' : '');
                const nextSecCls = `tchat-orch-step-sec${stCls ? ' ' + stCls : ''}`;

                let sec = existingSecs.get(st.id) || null;
                if (!sec) {
                    const isCollapsed = !hasWaiting && state.collapsedOrchSteps.has(k);
                    const chevron = `<svg class="tchat-orch-step-sec-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>`;
                    const tpl = document.createElement('template');
                    tpl.innerHTML = `<details class="${nextSecCls}" data-orch-step-id="${escHtml(st.id)}" data-orch-msg="${escHtml(msgKey)}" ${isCollapsed ? '' : 'open'}>
                        <summary>
                            <span class="tchat-orch-step-sec-icon">${providerIconHtml(st.provider)}</span>
                            <span>${escHtml(st.label)}</span>
                            <span class="tchat-orch-step-sec-model">${escHtml(shortModelName(st.model))}${st.effort ? ` · ${escHtml(st.effort)}` : ''}</span>
                            <span class="tchat-orch-step-sec-meta"><span class="tchat-orch-step-sec-dur">${escHtml(dur)}</span>${chevron}</span>
                        </summary>
                        <div class="tchat-orch-step-sec-body"><span class="tchat-orch-working" style="font-size:0.7rem;color:var(--text-muted);">Working…</span></div>
                    </details>`;
                    sec = tpl.content.firstElementChild;
                } else {
                    if (sec.className !== nextSecCls) sec.className = nextSecCls;
                    const durNode = sec.querySelector(':scope > summary .tchat-orch-step-sec-dur');
                    if (durNode) {
                        if (durNode.textContent !== dur) durNode.textContent = dur;
                    } else {
                        const metaEl = sec.querySelector(':scope > summary .tchat-orch-step-sec-meta');
                        const chevEl = metaEl?.querySelector('.tchat-orch-step-sec-chev');
                        if (metaEl) {
                            const span = document.createElement('span');
                            span.className = 'tchat-orch-step-sec-dur';
                            span.textContent = dur;
                            metaEl.textContent = '';
                            metaEl.appendChild(span);
                            if (chevEl) metaEl.appendChild(chevEl);
                        }
                    }
                    if (hasWaiting && !sec.open) sec.open = true;
                    if (shouldAutoCollapse && sec.dataset.autoCollapsed !== '1') {
                        sec.dataset.autoCollapsed = '1';
                        sec.open = false;
                    }
                }

                if (sec) {
                    const expectedNext = prevSec ? prevSec.nextElementSibling : timeline.firstElementChild;
                    if (sec !== expectedNext) {
                        timeline.insertBefore(sec, expectedNext || anchor || null);
                    }
                    prevSec = sec;
                    const bodyEl = sec.querySelector(':scope > .tchat-orch-step-sec-body');
                    if (bodyEl) {
                        const stepItems = grouped.get(st.id) || [];
                        const workingEl = bodyEl.querySelector(':scope > .tchat-orch-working');
                        if (stepItems.length) {
                            if (workingEl) workingEl.remove();
                            patchSegList(bodyEl, stepItems, null, null);
                        } else if (!workingEl) {
                            const sp = document.createElement('span');
                            sp.className = 'tchat-orch-working';
                            sp.style.cssText = 'font-size:0.7rem;color:var(--text-muted);';
                            sp.textContent = 'Working…';
                            bodyEl.appendChild(sp);
                        }
                    }
                }
            }
            for (const [id, sec] of existingSecs.entries()) {
                if (!keepStepIds.has(id)) sec.remove();
            }

            patchSegList(timeline, ungrouped, prevSec, anchor);
            patchOrchStrip();
        } else {
            const desired = [];
            const seenTcIds = new Set();
            for (let i = 0; i < segs.length; i++) {
                const seg = segs[i];
                if (!seg) continue;
                if (seg.type === 'text' && seg.text) {
                    desired.push({ key: `t:${i}`, type: 'text', text: seg.text });
                } else if (seg.type === 'tool' && tcMap.has(seg.id)) {
                    seenTcIds.add(seg.id);
                    desired.push({ key: `tool:${seg.id}`, type: 'tool', tc: tcMap.get(seg.id) });
                }
            }
            for (const tc of toolCalls) {
                if (!seenTcIds.has(tc.id)) {
                    desired.push({ key: `tool:${tc.id}`, type: 'tool', tc });
                }
            }
            if (desired.length) {
                timeline.querySelectorAll(':scope > .tchat-tools-list, :scope > .tchat-md:not([data-seg-key])').forEach(el => el.remove());
            }
            patchSegList(timeline, desired, null, anchor);
        }

        // Update status line in place
        const isMsgRunning = Boolean(
            isChatStreaming(state.project, state.activeChat?.id)
            && !liveAssistant.finished_at && !liveAssistant.stopped && !liveAssistant.interrupted && !liveAssistant.error
        );
        let statusEl = timeline.querySelector(':scope > .tchat-status-line');
        if (isMsgRunning && liveAssistant.status_text) {
            if (!statusEl) {
                statusEl = document.createElement('div');
                statusEl.className = 'tchat-status-line';
                const errEl = timeline.querySelector(':scope > .tchat-error-box');
                timeline.insertBefore(statusEl, errEl || null);
            }
            if (statusEl.textContent !== liveAssistant.status_text) {
                statusEl.textContent = liveAssistant.status_text;
            }
        } else if (statusEl) {
            statusEl.remove();
        }

        // Update error box in place
        let errEl = timeline.querySelector(':scope > .tchat-error-box');
        if (liveAssistant.error) {
            if (!errEl) {
                errEl = document.createElement('div');
                errEl.className = 'tchat-error-box';
                timeline.appendChild(errEl);
            }
            if (errEl.textContent !== liveAssistant.error) {
                errEl.textContent = liveAssistant.error;
            }
        } else if (errEl) {
            errEl.remove();
        }

        if (nearBottom) {
            msgContainer.scrollTop = msgContainer.scrollHeight;
        }
        return true;
    }

    function createStreamScheduler(runProject, runChatId, liveAssistant, runState) {
        let rafId = null;
        let lastPaintAt = 0;
        let timerId = null;
        const paint = () => {
            rafId = null;
            timerId = null;
            if (state.project !== runProject || state.activeChat?.id !== runChatId) return;
            if (areRendersSuppressed()) return;
            lastPaintAt = performance.now();
            if (!patchLiveAssistantDom(liveAssistant, runState)) {
                renderActiveChat(true);
            }
        };
        return () => {
            if (rafId !== null || timerId !== null) return;
            if (areRendersSuppressed()) return;
            const elapsed = performance.now() - lastPaintAt;
            if (elapsed >= 50) {
                rafId = requestAnimationFrame(paint);
            } else {
                timerId = setTimeout(() => {
                    timerId = null;
                    rafId = requestAnimationFrame(paint);
                }, Math.max(16, 50 - elapsed));
            }
        };
    }

    function reattachActiveRun(runProject, runChat, activeRunInfo) {
        const runChatId = runChat?.id;
        const runId = activeRunInfo?.run_id;
        if (!runProject || !runChatId || !runId) return;
        const runKey = runKeyFor(runProject, runChatId);
        if (!runKey || state.activeRuns.has(runKey)) return;

        const msgs = Array.isArray(runChat.messages) ? runChat.messages : [];
        let liveAssistant = null;
        if (activeRunInfo.assistant_id) {
            liveAssistant = msgs.find(m => m.id === activeRunInfo.assistant_id) || null;
        }
        if (!liveAssistant) {
            const last = msgs[msgs.length - 1];
            if (last && last.role === 'assistant' && last.in_progress) {
                liveAssistant = last;
            }
        }
        if (!liveAssistant) {
            liveAssistant = {
                id: activeRunInfo.assistant_id || ('tmp_a_' + Date.now()),
                role: 'assistant',
                content: '',
                tool_calls: [],
                segments: [],
                model: runChat.model || state.selectedModel,
                provider: providerForModelId(runChat.model || state.selectedModel),
                in_progress: true,
                status_text: activeRunInfo.status_text || 'Running…',
            };
            msgs.push(liveAssistant);
            runChat.messages = msgs;
        } else {
            liveAssistant.in_progress = true;
            if (activeRunInfo.status_text) liveAssistant.status_text = activeRunInfo.status_text;
        }

        const runState = {
            key: runKey,
            project: runProject,
            chatId: runChatId,
            assistantId: liveAssistant.id || '',
            title: runChat.title || 'New chat',
            model: runChat.model || state.selectedModel || '',
            provider: providerForModelId(runChat.model || state.selectedModel || ''),
            runId,
            startedAtMs: activeRunInfo.started_at ? Math.round(activeRunInfo.started_at * 1000) : Date.now(),
            abortController: new AbortController(),
            liveUser: null,
            liveAssistant,
        };
        state.activeRuns.set(runKey, runState);
        ensureLiveElapsedTimer();
        updateRunningAgentsUI();

        let refreshInFlight = null;
        const refreshRunningChat = (mergeLive = true) => {
            if (refreshInFlight) return refreshInFlight;
            refreshInFlight = (async () => {
                try {
                    const res = await fetch(`/api/chat/projects/${encodeURIComponent(runProject)}/threads/${encodeURIComponent(runChatId)}`, { cache: 'no-store' });
                    if (!res.ok) return;
                    const data = await res.json();
                    if (state.project !== runProject || state.activeChat?.id !== runChatId || !data.chat) return;
                    if (mergeLive && state.activeRuns.get(runKey) === runState) {
                        mergeLiveRunIntoChat(runProject, data.chat);
                    }
                    state.activeChat = data.chat;
                    renderActiveChat(false);
                } catch (_) {
                } finally {
                    refreshInFlight = null;
                }
            })();
            return refreshInFlight;
        };
        const isRunChatVisible = () => state.project === runProject && state.activeChat?.id === runChatId;
        const scheduleRender = createStreamScheduler(runProject, runChatId, liveAssistant, runState);

        (async () => {
            let reader = null;
            try {
                const resp = await fetch(`/api/chat/runs/${encodeURIComponent(runId)}/events?since=0`, {
                    method: 'GET',
                    signal: runState.abortController.signal,
                    cache: 'no-store',
                });
                if (!resp.ok || !resp.body) return;
                // Reset live buffers before replaying events from index 0 so we don't duplicate saved text.
                liveAssistant.content = '';
                liveAssistant.tool_calls = [];
                liveAssistant.segments = [];

                reader = resp.body.getReader();
                const decoder = new TextDecoder();
                let buf = '';
                let streamFinished = false;
                while (!streamFinished) {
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
                        if (handleStreamEvent(evt, data, liveAssistant, scheduleRender, runChat, runState)) {
                            streamFinished = true;
                            break;
                        }
                    }
                }
                if (streamFinished && reader) {
                    reader.cancel().catch(() => {});
                }
            } catch (err) {
                if (err.name !== 'AbortError') {
                    liveAssistant.error = err.message || String(err);
                }
            } finally {
                liveAssistant.in_progress = false;
                const clientError = liveAssistant.error || null;
                if (state.activeRuns.get(runKey) === runState) {
                    state.activeRuns.delete(runKey);
                }
                state.serverRuns = (state.serverRuns || []).filter(
                    r => !(String(r.project).toLowerCase() === String(runProject).toLowerCase() && r.chat_id === runChatId)
                );
                recordLocalFinishedRun(runState, liveAssistant);
                _runningPollSeq += 1;
                if (isRunChatVisible()) {
                    updateComposerMeta();
                    renderActiveChat(true);
                }
                updateRunningAgentsUI();
                pollRunningAgents(true);
                notifyChatResponseFinished(runChat, runProject, runChatId, liveAssistant, runState.startedAtMs);
                await refreshRunningChat(false);
                // Preserve client-side error after server refresh
                if (clientError && isRunChatVisible() && state.activeChat?.messages) {
                    const assistantMsg = state.activeChat.messages.find(m => m.id === liveAssistant.id);
                    if (assistantMsg && !assistantMsg.error) {
                        assistantMsg.error = clientError;
                    } else if (!assistantMsg) {
                        state.activeChat.messages.push({ ...liveAssistant, in_progress: false, error: clientError });
                    }
                }
                if (isRunChatVisible()) renderActiveChat(true);
                refreshThreadListOnly();
                loadUsage();
                if (runState.provider === 'ollama') refreshOllamaLoaded();
                if (runState.provider === 'codex' || runState.provider === 'kiro' || liveAssistant?.orchestrated) {
                    setTimeout(() => loadAccountQuotas(false), 1100);
                }
            }
        })();
    }

    async function sendMessage(overrideOpts) {
        const isOverride = Boolean(overrideOpts && typeof overrideOpts === 'object' && overrideOpts.replaceFromId);
        const isQueuedSend = Boolean(overrideOpts && typeof overrideOpts === 'object' && overrideOpts.queuedSend);
        const isOrchFixSend = Boolean(overrideOpts && typeof overrideOpts === 'object' && overrideOpts.orchestrate_skip_scout);
        if (!isQueuedSend && isActiveChatStreaming()) {
            await stopActiveRun();
            return;
        }
        const input = $('tchat-input');
        const useDirectOpts = isOverride || isQueuedSend || isOrchFixSend;
        const composed = !useDirectOpts ? getComposerPayload() : null;
        const text = useDirectOpts ? String(overrideOpts.text || '').trim() : composed.text.trim();
        const attsToSend = isOverride ? (overrideOpts.attachments || []) : (useDirectOpts ? (overrideOpts.attachments || []) : composed.attachments);
        const segsToSend = isOverride ? (overrideOpts.segments || []) : (useDirectOpts ? (overrideOpts.segments || []) : composed.segments);
        const filesToSend = useDirectOpts ? (overrideOpts.referencedFiles || []) : state.referencedFiles;
        const skillsToSend = isOverride ? (overrideOpts.skills || []) : (useDirectOpts ? (overrideOpts.skills || []) : state.referencedSkills);
        const threadsToSend = useDirectOpts ? (overrideOpts.referencedThreads || []) : state.referencedThreads;
        const elsToSend = useDirectOpts ? (overrideOpts.referencedElements || []) : state.referencedElements;
        if (!text && !attsToSend.length && !filesToSend.length && !threadsToSend.length && !elsToSend.length) return;

        // Slash commands (normal composer sends only)
        if (!isOverride && text.startsWith('/') && !attsToSend.length) {
            const [cmd, ...rest] = text.split(/\s+/);
            const arg = rest.join(' ').trim().toLowerCase();
            if (cmd === '/new') { clearComposerEditor(); persistComposerDraft(); await createNewChat(); return; }
            if (cmd === '/reset') { clearComposerEditor(); persistComposerDraft(); if (state.activeChat) { await patchActiveChat({ reset_messages: true, messages: [], summary: '', codex_thread_id: '' }); renderActiveChat(); } return; }
            if (cmd === '/tool') { clearComposerEditor(); persistComposerDraft(); openToolsModal(); return; }
            if (cmd === '/usage') { clearComposerEditor(); persistComposerDraft(); openUsageModal(); return; }
            if (cmd === '/folder') { clearComposerEditor(); persistComposerDraft(); if (typeof openProjectInExplorer === 'function') openProjectInExplorer(); return; }
            if (cmd === '/effort' && ['low', 'medium', 'high', 'xhigh', 'max'].includes(arg)) {
                clearComposerEditor();
                persistComposerDraft();
                await patchActiveChat({ effort: arg });
                return;
            }
            if (cmd === '/summ') {
                clearComposerEditor();
                persistComposerDraft();
                await summarizeActiveChat();
                return;
            }
            if (cmd === '/sync' || cmd === '/changes') {
                clearComposerEditor();
                persistComposerDraft();
                await openSyncChangesModal();
                return;
            }
            if (cmd === '/docs-init' || cmd === '/docs-organize') {
                const extraNote = rest.join(' ').trim();
                clearComposerEditor();
                persistComposerDraft();
                await runCatchUpDocs(cmd === '/docs-organize' ? 'organize' : 'init', state.project, extraNote);
                return;
            }
            if (cmd === '/agent' || cmd === '/agents') {
                clearComposerEditor();
                persistComposerDraft();
                if (arg) {
                    if (!state.customAgents.length) await loadCustomAgents();
                    const found = state.customAgents.find(a =>
                        a.id.toLowerCase() === arg || a.name.toLowerCase() === arg || a.name.toLowerCase().includes(arg)
                    );
                    if (found) {
                        attachCustomAgent(found);
                        return;
                    }
                }
                await openAgentsModal();
                return;
            }
        }

        if (!state.activeChat) {
            const preModel = state.selectedModel;
            const preEffort = state.selectedEffort;
            const preAccessMode = state.selectedAccessMode;
            const preOrchestrate = state.orchestrateEnabled;
            await createNewChat({
                model: preModel,
                preserveComposer: true,
            });
            if (!state.activeChat) return;
            if (preModel) state.activeChat.model = preModel;
            if (preEffort) state.activeChat.effort = preEffort;
            if (preAccessMode) state.activeChat.access_mode = preAccessMode;
            state.activeChat.orchestrate_enabled = !!preOrchestrate;
        }

        const model = state.activeChat.model || state.selectedModel;
        const runProject = state.project;
        const runChatId = state.activeChat.id;
        const runChat = state.activeChat;
        const effort = state.activeChat.effort || state.selectedEffort;
        const access_mode = state.activeChat.access_mode || state.selectedAccessMode;

        const payload = {
            project: state.project,
            chat_id: state.activeChat.id,
            message: text,
            model,
            effort,
            access_mode,
            enabled_tools: state.activeChat.enabled_tools || [],
            attachments: attsToSend,
            segments: segsToSend.length ? segsToSend : undefined,
            referenced_files: filesToSend,
            referenced_skills: skillsToSend,
            referenced_agents: (state.referencedAgents || []).map(a => typeof a === 'string' ? a : a.id),
            referenced_threads: threadsToSend,
            referenced_elements: elsToSend,
            codexAccountId: getSelectedCodexAccount(),
            kiroAccountId: getSelectedKiroAccount(),
            force_reseed: Boolean(overrideOpts?.forceReseed),
            orchestrate: !!(overrideOpts?.orchestrate ?? state.orchestrateEnabled),
            orchestrate_auto_review: !!(overrideOpts?.orchestrate_auto_review ?? state.orchestrateConfig?.orchestrate_auto_review),
            orchestrate_auto_fix: !!(overrideOpts?.orchestrate_auto_fix ?? state.orchestrateConfig?.orchestrate_auto_fix),
            orchestrate_approve_plan: Boolean(overrideOpts?.orchestrate_approve_plan ?? state.orchestrateConfig?.orchestrate_approve_plan),
            orchestrate_skip_scout: Boolean(overrideOpts?.orchestrate_skip_scout),
            orchestrate_attach_browser_errors: Boolean(overrideOpts?.orchestrate_attach_browser_errors ?? state.orchestrateConfig?.orchestrate_attach_browser_errors),
            browser_pane_open: Boolean(br.open),
            live_text_only: providerForModelId(model) === 'live' && state.liveVoiceMode === 'text',
        };
        let optimisticEditHistory = null;
        if (isOverride) {
            payload.replace_from_id = overrideOpts.replaceFromId;
            if (overrideOpts.replaceAttachments) payload.replace_attachments = true;
            const idx = (state.activeChat.messages || []).findIndex(m => m.id === overrideOpts.replaceFromId);
            if (idx >= 0) {
                const oldMsg = state.activeChat.messages[idx];
                const priorHist = Array.isArray(oldMsg?.edit_history) ? [...oldMsg.edit_history] : [];
                const trailing = state.activeChat.messages.slice(idx + 1);
                const snap = {
                    id: 'tmp_v_' + Date.now(),
                    saved_at: new Date().toISOString(),
                    kind: (overrideOpts.replaceAttachments || text !== String(oldMsg?.content || '').trim()) ? 'resend' : 'retry',
                    original_message: { ...oldMsg, edit_history: undefined },
                    trailing_messages: trailing.map(t => ({ ...t, edit_history: undefined })),
                    trailing_count: trailing.length,
                };
                optimisticEditHistory = [...priorHist, snap].slice(-20);
                state.activeChat.messages = state.activeChat.messages.slice(0, idx);
                state.activeChat.codex_thread_id = '';
            }
        }

        // Optimistically show user message (keep image URL for thumbnail preview)
        state.activeChat.messages = state.activeChat.messages || [];
        const liveUser = {
            id: 'tmp_u_' + Date.now(),
            role: 'user',
            content: text,
            attachments: [
                ...attsToSend.map(a => (a.type === 'thread' || a.type === 'element'
                    ? { ...a }
                    : (a.type === 'image'
                        ? { name: a.name, type: a.type, url: a.url, mime: a.mime, size: a.size }
                        : { name: a.name, type: a.type, url: a.url, mime: a.mime, size: a.size, source: a.source, path: a.path, content: a.content }))),
                ...threadsToSend.map(t => ({
                    type: 'thread',
                    project: t.project,
                    chat_id: t.chat_id,
                    title: t.title,
                    name: `Thread: ${t.title}`,
                    message_count: t.message_count || 0,
                })),
                ...elsToSend.map(el => ({ ...el, type: 'element' })),
            ],
            segments: segsToSend.length ? segsToSend : undefined,
            skills: skillsToSend,
            ...(optimisticEditHistory ? { edit_history: optimisticEditHistory } : {}),
        };
        state.activeChat.messages.push(liveUser);
        const liveAssistant = {
            id: 'tmp_a_' + Date.now(),
            role: 'assistant',
            content: '',
            tool_calls: [],
            segments: [],
            model,
            provider: providerForModelId(model),
            in_progress: true,
            status_text: 'Starting…',
        };
        state.activeChat.messages.push(liveAssistant);

        if (!isOverride && input) {
            clearComposerEditor();
            resetPromptHistory();
            persistComposerDraft();
            autoResizeInput();
            state.attachments = [];
            state.referencedFiles = [];
            state.referencedSkills = [];
            state.referencedAgents = [];
            state.referencedThreads = [];
            state.referencedElements = [];
            renderAttachmentChips();
        }
        state.editingMsgId = null;
        state.editingDraft = null;

        const runKey = runKeyFor(runProject, runChatId);
        const runState = {
            key: runKey,
            project: runProject,
            chatId: runChatId,
            assistantId: liveAssistant.id || '',
            title: runChat.title || 'New chat',
            model: model || '',
            provider: providerForModelId(model),
            runId: null,
            startedAtMs: Date.now(),
            abortController: new AbortController(),
            liveUser,
            liveAssistant,
        };
        if (runKey) state.activeRuns.set(runKey, runState);
        ensureLiveElapsedTimer();
        updateRunningAgentsUI();
        setTimeout(pollRunningAgents, 600);
        renderActiveChat(true);

        let refreshInFlight = null;
        const refreshRunningChat = (mergeLive = true) => {
            if (refreshInFlight) return refreshInFlight;
            refreshInFlight = (async () => {
                try {
                    const res = await fetch(`/api/chat/projects/${encodeURIComponent(runProject)}/threads/${encodeURIComponent(runChatId)}`, { cache: 'no-store' });
                    if (!res.ok) return;
                    const data = await res.json();
                    if (state.project !== runProject || state.activeChat?.id !== runChatId || !data.chat) return;
                    if (mergeLive && runKey && state.activeRuns.get(runKey) === runState) {
                        mergeLiveRunIntoChat(runProject, data.chat);
                    }
                    state.activeChat = data.chat;
                    renderActiveChat(false);
                } catch (_) {
                    // The SSE stream remains the source of truth if a refresh briefly fails.
                } finally {
                    refreshInFlight = null;
                }
            })();
            return refreshInFlight;
        };
        const isRunChatVisible = () => state.project === runProject && state.activeChat?.id === runChatId;
        const scheduleRender = createStreamScheduler(runProject, runChatId, liveAssistant, runState);

        let reader = null;
        try {
            const resp = await fetch('/api/chat/stream', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: runState.abortController.signal,
            });
            if (!resp.ok || !resp.body) {
                const errData = await resp.json().catch(() => ({}));
                throw new Error(errData.error || `HTTP ${resp.status}`);
            }

            reader = resp.body.getReader();
            const decoder = new TextDecoder();
            let buf = '';
            let streamFinished = false;
            while (!streamFinished) {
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
                    if (handleStreamEvent(evt, data, liveAssistant, scheduleRender, runChat, runState)) {
                        streamFinished = true;
                        break;
                    }
                }
            }
            if (streamFinished && reader) {
                reader.cancel().catch(() => {});
            }
        } catch (err) {
            if (err.name !== 'AbortError') {
                liveAssistant.error = err.message || String(err);
            }
            liveAssistant.in_progress = false;
            if (isRunChatVisible()) renderActiveChat(true);
        } finally {
            liveAssistant.in_progress = false;
            const clientError = liveAssistant.error || null;
            if (runKey && state.activeRuns.get(runKey) === runState) {
                state.activeRuns.delete(runKey);
            }
            state.serverRuns = (state.serverRuns || []).filter(
                r => !(String(r.project).toLowerCase() === String(runProject).toLowerCase() && r.chat_id === runChatId)
            );
            recordLocalFinishedRun(runState, liveAssistant);
            _runningPollSeq += 1;
            if (isRunChatVisible()) {
                updateComposerMeta();
                renderActiveChat(true);
            }
            updateRunningAgentsUI();
            pollRunningAgents(true);
            notifyChatResponseFinished(runChat, runProject, runChatId, liveAssistant, runState.startedAtMs);
            await refreshRunningChat(false);
            // Preserve client-side error after server refresh
            if (clientError && isRunChatVisible() && state.activeChat?.messages) {
                const assistantMsg = state.activeChat.messages.find(m => m.id === liveAssistant.id);
                if (assistantMsg && !assistantMsg.error) {
                    assistantMsg.error = clientError;
                } else if (!assistantMsg) {
                    state.activeChat.messages.push({ ...liveAssistant, in_progress: false, error: clientError });
                }
            }
            if (isRunChatVisible()) renderActiveChat(true);
            refreshThreadListOnly();
            loadUsage();
            if (runState.provider === 'ollama') refreshOllamaLoaded();
            if (runState.provider === 'codex' || runState.provider === 'kiro' || liveAssistant?.orchestrated) {
                setTimeout(() => loadAccountQuotas(false), 1100);
            }
            const allQueue = Array.isArray(state.queuedSend) ? state.queuedSend : (state.queuedSend ? [state.queuedSend] : []);
            const nextIdx = allQueue.findIndex(item => item.project === runProject && item.chatId === runChatId);
            if (nextIdx >= 0 && runProject === state.project && runChatId === state.activeChat?.id) {
                const queuedSend = allQueue.splice(nextIdx, 1)[0];
                state.queuedSend = allQueue;
                syncQueuedSendIndicator();
                queueMicrotask(() => sendMessage({ queuedSend: true, text: queuedSend.text, segments: queuedSend.segments, attachments: queuedSend.attachments, referencedFiles: queuedSend.referencedFiles, skills: queuedSend.skills, referencedThreads: queuedSend.referencedThreads, referencedElements: queuedSend.referencedElements }));
            } else {
                state.queuedSend = allQueue;
                syncQueuedSendIndicator();
            }
        }
    }

    function ensureSegText(liveAssistant, text, stepId = '') {
        if (!text) return;
        liveAssistant.segments = liveAssistant.segments || [];
        const segs = liveAssistant.segments;
        const sid = stepId || '';
        const last = segs.length ? segs[segs.length - 1] : null;
        if (last && last.type === 'text' && (last.step_id || '') === sid) {
            last.text += text;
        } else {
            const entry = { type: 'text', text };
            if (sid) entry.step_id = sid;
            segs.push(entry);
        }
    }

    function ensureSegTool(liveAssistant, tcId, stepId = '') {
        if (!tcId) return;
        liveAssistant.segments = liveAssistant.segments || [];
        const existing = liveAssistant.segments.find(s => s.type === 'tool' && s.id === tcId);
        if (!existing) {
            const entry = { type: 'tool', id: tcId };
            if (stepId) entry.step_id = stepId;
            liveAssistant.segments.push(entry);
        } else if (stepId && !existing.step_id) {
            existing.step_id = stepId;
        }
    }

    function handleStreamEvent(evt, data, liveAssistant, scheduleRender, runChat, runState) {
        if (evt === 'meta') {
            if (runState) {
                runState.runId = data.run_id || null;
                if (data.assistant_id) runState.assistantId = data.assistant_id;
                if (data.title) runState.title = data.title;
            }
            const oldAssistantId = liveAssistant.id;
            liveAssistant.id = data.assistant_id || liveAssistant.id;
            if (oldAssistantId && liveAssistant.id && oldAssistantId !== liveAssistant.id) {
                const oldNode = document.querySelector(`.tchat-msg.assistant[data-msg-id="${CSS.escape(oldAssistantId)}"]`);
                if (oldNode) oldNode.dataset.msgId = liveAssistant.id;
            }
            if (data.title && runChat) runChat.title = data.title;
            updateRunningAgentsUI();
        } else if (evt === 'orch_step') {
            if (Array.isArray(data.steps)) {
                liveAssistant.orchestrate_steps = data.steps;
                // Auto-collapse finished/fallback Scout step once Implement starts (only once per step)
                const hasImplStarted = data.steps.some(s => s && (s.kind === 'implement' || s.kind === 'fix'));
                const implCount = data.steps.filter(s => s && s.kind === 'implement').length;
                const hasReviewStarted = data.steps.some(s => s && s.kind === 'review');
                if (hasImplStarted && liveAssistant.id) {
                    data.steps.forEach(s => {
                        if (!s || !s.id) return;
                        const isScoutDone = s.kind === 'scout' && (s.status === 'done' || s.status === 'warn');
                        const isParallelDone = (implCount > 1 && (s.kind === 'implement' || s.kind === 'fix') && s.status === 'done')
                            || (hasReviewStarted && (s.kind === 'implement' || s.kind === 'fix') && s.status === 'done');
                        if (isScoutDone || isParallelDone) {
                            const k = `${liveAssistant.id}:${s.id}`;
                            if (!state.autoCollapsedOrchSteps.has(k)) {
                                state.autoCollapsedOrchSteps.add(k);
                                state.collapsedOrchSteps.add(k);
                            }
                        }
                    });
                }
            }
            if (data.active_model) liveAssistant.active_model = data.active_model;
            if (data.active_provider) liveAssistant.active_provider = data.active_provider;
            if (data.active_step_label) liveAssistant.active_step_label = data.active_step_label;
            if (runState) {
                if (data.active_model) runState.model = data.active_model;
                if (data.active_provider) runState.provider = data.active_provider;
            }
            updateAssistantMetaBadgeDom(liveAssistant);
            scheduleRender();
            if (state.runningPopoverOpen) updateRunningAgentsUI();
        } else if (evt === 'account_switched') {
            if (data.reset_partial) {
                liveAssistant.content = '';
                liveAssistant.tool_calls = [];
                liveAssistant.segments = [];
                if (runState?.segCache) runState.segCache.clear();
            }
            if (data.provider === 'codex') {
                if (!state.quota.codex) state.quota.codex = { provider: 'codex', accounts: [] };
                state.quota.codex.active_id = data.to_id || '';
                state.quota.codex.active_name = data.to_name || data.to_id || 'Default';
                if (typeof data.to_left === 'number') state.quota.codex.active_min_left = data.to_left;
                state.quota.codex.explicit = true;
                try {
                    if (typeof setSelectedCodexUsageAccount === 'function') {
                        setSelectedCodexUsageAccount(data.to_id || '');
                    }
                } catch (_) {}
            } else if (data.provider === 'kiro') {
                if (!state.quota.kiro) state.quota.kiro = { provider: 'kiro', accounts: [] };
                state.quota.kiro.active_id = data.to_id || '';
                state.quota.kiro.active_name = data.to_name || data.to_id || 'Default';
                if (typeof data.to_left === 'number') state.quota.kiro.active_min_left = data.to_left;
            }
            renderQuotaIndicator();
            const fromLbl = data.from_name || data.from_id || 'previous';
            const toLbl = data.to_name || data.to_id || 'next';
            const leftPart = typeof data.to_left === 'number' ? ` (${data.to_left}% left)` : '';
            showChatToast(`Auto-switched ${cap(data.provider)} account: ${fromLbl} → ${toLbl}${leftPart}`);
            scheduleRender();
        } else if (evt === 'context_notice') {
            liveAssistant.context_notice = data;
            if (runState && state.project === runState.project && state.activeChat?.id === runState.chatId) {
                renderActiveChat(false);
            }
        } else if (evt === 'status') {
            liveAssistant.status_text = data.text || '';
            scheduleRender();
            if (state.runningPopoverOpen) updateRunningAgentsUI();
        } else if (evt === 'token') {
            const runningOrchCount = Array.isArray(liveAssistant.orchestrate_steps)
                ? liveAssistant.orchestrate_steps.filter(s => s && s.status === 'running').length
                : 0;
            if (runningOrchCount <= 1) liveAssistant.status_text = '';
            const txt = data.text || '';
            liveAssistant.content += txt;
            ensureSegText(liveAssistant, txt, data.step_id || '');
            scheduleRender();
        } else if (evt === 'audio') {
            if (state.liveVoiceOn && data.data) playLivePcm24k(data.data);
        } else if (evt === 'interrupted') {
            stopLiveAudioPlayback();
        } else if (evt === 'tool_start') {
            const idx = liveAssistant.tool_calls.findIndex(t => t.id === data.id);
            if (idx >= 0) liveAssistant.tool_calls[idx] = data;
            else liveAssistant.tool_calls.push(data);
            ensureSegTool(liveAssistant, data.id, data.step_id || '');
            scheduleRender();
        } else if (evt === 'tool_result') {
            const idx = liveAssistant.tool_calls.findIndex(t => t.id === data.id);
            if (idx >= 0) liveAssistant.tool_calls[idx] = data;
            else liveAssistant.tool_calls.push(data);
            ensureSegTool(liveAssistant, data.id, data.step_id || '');
            scheduleRender();
        } else if (evt === 'approval_required') {
            const tc = data.tool_call;
            if (tc) {
                const idx = liveAssistant.tool_calls.findIndex(t => t.id === tc.id);
                if (idx >= 0) liveAssistant.tool_calls[idx] = tc;
                else liveAssistant.tool_calls.push(tc);
                ensureSegTool(liveAssistant, tc.id, data.step_id || '');
            }
            notifyChatApprovalRequired(runChat, runState?.project || state.project, runState?.chatId || runChat?.id, tc);
            pollRunningAgents();
            scheduleRender();
        } else if (evt === 'error') {
            liveAssistant.error = data.message || 'Unknown error';
            liveAssistant.in_progress = false;
            scheduleRender();
            return true;
        } else if (evt === 'done') {
            liveAssistant.in_progress = false;
            if (data.assistant) Object.assign(liveAssistant, data.assistant);
            if (runChat) {
                runChat.context_tokens = data.context_tokens || 0;
                if (data.codex_thread_id !== undefined) runChat.codex_thread_id = data.codex_thread_id;
                if (data.kiro_session_id !== undefined) runChat.kiro_session_id = data.kiro_session_id;
                if (data.title) runChat.title = data.title;
            }
            if (data.usage) state.usage = data.usage;
            return true;
        }
        return false;
    }

    async function summarizeActiveChat() {
        if (!state.project || !state.activeChat) return;
        const btn = $('tchat-summ-btn');
        const msgEl = $('tchat-messages');
        if (btn?.disabled) return;
        if (btn) { btn.disabled = true; btn.classList.add('busy'); btn.title = 'Summarizing…'; }
        const statusId = 'tchat-summary-status';
        if (msgEl) {
            $(statusId)?.remove();
            msgEl.insertAdjacentHTML('beforeend', `<div class="tchat-summary-progress" id="${statusId}" role="status"><span class="tchat-summary-progress-spinner" aria-hidden="true"></span>Summarizing with ${escHtml(state.summaryModel || state.titleModel || state.selectedModel || 'selected model')}…</div>`);
            msgEl.scrollTop = msgEl.scrollHeight;
        }
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(state.activeChat.id)}/summarize`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model: state.summaryModel || state.titleModel || state.selectedModel }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Summarize failed');
            state.activeChat = data.chat;
            try { localStorage.setItem('tui-chat-last-' + state.project, data.chat.id); } catch (_) {}
            await refreshThreadListOnly();
            renderActiveChat();
            const updatedMessages = $('tchat-messages');
            if (updatedMessages) updatedMessages.scrollTop = updatedMessages.scrollHeight;
        } catch (err) {
            alert(err.message || 'Could not summarize chat');
        } finally {
            if (btn) { btn.disabled = false; btn.classList.remove('busy'); btn.title = 'Summarize older messages'; }
            $(statusId)?.remove();
        }
    }

    let _copiedMsgCache = null;

    async function copyMessageWithAttachments(msg, btn) {
        if (!msg) return;
        const text = String(msg.content || '');
        const allAtts = Array.isArray(msg.attachments) ? msg.attachments : [];
        const atts = allAtts.filter(a => a && a.type === 'image' && (a.url || a.path || a.data));
        const rawSegs = Array.isArray(msg.segments) ? msg.segments : [];
        const copiedSegments = rawSegs.some(s => s && s.type === 'image')
            ? rawSegs.map(s => {
                if (s.type === 'text') return { type: 'text', text: String(s.text || '') };
                if (s.type === 'image') {
                    const target = allAtts[s.index];
                    const imgIdx = target ? atts.indexOf(target) : -1;
                    return imgIdx >= 0 ? { type: 'image', index: imgIdx } : null;
                }
                return null;
            }).filter(Boolean)
            : [];
        _copiedMsgCache = {
            text,
            segments: copiedSegments,
            attachments: atts.map(a => ({
                name: a.name,
                type: a.type,
                url: a.url,
                path: a.path,
                mime: a.mime,
                size: a.size,
            })),
            copiedAt: Date.now(),
        };
        let ok = false;
        try {
            if (atts.length === 1 && window.ClipboardItem && navigator.clipboard?.write) {
                const src = imageSrcFromAtt(atts[0]);
                const blob = src ? await fetch(src).then(r => r.blob()) : null;
                if (blob && blob.type.startsWith('image/')) {
                    const mime = blob.type === 'image/png' ? 'image/png' : 'image/png';
                    let pngBlob = blob;
                    if (blob.type !== 'image/png') {
                        const img = await createImageBitmap(blob);
                        const canvas = document.createElement('canvas');
                        canvas.width = img.width;
                        canvas.height = img.height;
                        canvas.getContext('2d').drawImage(img, 0, 0);
                        pngBlob = await new Promise(res => canvas.toBlob(res, 'image/png'));
                    }
                    await navigator.clipboard.write([
                        new ClipboardItem({
                            'text/plain': new Blob([text], { type: 'text/plain' }),
                            [mime]: pngBlob,
                        }),
                    ]);
                    ok = true;
                }
            }
        } catch (_) {}
        if (!ok) {
            try {
                await navigator.clipboard?.writeText(text);
                ok = true;
            } catch (_) {}
        }
        if (ok && btn) {
            btn.innerHTML = CHECK_ICON_SVG;
            btn.style.color = '#34d399';
            setTimeout(() => { btn.innerHTML = COPY_ICON_SVG; btn.style.color = ''; }, 1300);
        }
    }

    // ------------------------------------------------------------------
    // File upload & image paste
    // ------------------------------------------------------------------

    async function uploadFileObj(file, insertRange) {
        const fd = new FormData();
        fd.append('file', file);
        const res = await fetch('/api/chat/uploads', { method: 'POST', body: fd });
        const data = await res.json();
        if (!res.ok || !data.attachment) {
            alert(data.error || 'Upload failed');
            return;
        }
        if (data.attachment.type === 'image') {
            const chip = createInlineImgChip(data.attachment);
            insertNodesAtRange([chip, document.createTextNode(' ')], insertRange);
            $('tchat-input')?.focus();
        } else {
            state.attachments.push(data.attachment);
            renderAttachmentChips();
        }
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
        if (state.acMode === '@') {
            if (!state.referencedFiles.includes(item.value)) state.referencedFiles.push(item.value);
            replaceTextRangeBeforeCaret(input, state.acRange.start, state.acRange.end, '');
            persistComposerDraft();
            renderAttachmentChips();
        } else if (state.acMode === '$') {
            if (!state.referencedSkills.includes(item.value)) state.referencedSkills.push(item.value);
            replaceTextRangeBeforeCaret(input, state.acRange.start, state.acRange.end, '');
            persistComposerDraft();
            renderAttachmentChips();
        } else if (state.acMode === '/') {
            setComposerTextOnly(item.value + ' ');
            persistComposerDraft();
        }
        hideAC();
        input.focus();
        autoResizeInput();
    }

    let fileSearchTimer = null;
    function updateAC() {
        const input = $('tchat-input');
        if (!input) return;
        const fullText = getComposerText();
        const pos = getCaretTextOffset(input);
        const before = fullText.slice(0, pos);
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

    // ── Other / Forked Thread Changes Handoff (indicator + /sync modal) ──────
    let _otherChangesLastKey = '';
    let _otherChangesData = null;
    let _otherChangesDismissedKey = '';
    let _otherChangesFetchSeq = 0;

    function formatOtherChangesSummaryBlock(selectedThreads) {
        if (!Array.isArray(selectedThreads) || !selectedThreads.length) return '';
        const lines = ['[Recent project changes made in other thread(s)]'];
        for (const t of selectedThreads) {
            const kind = t.is_fork_of_current ? 'fork of this thread' : 'separate thread';
            const modelTxt = t.model ? ` · model: ${t.model}` : '';
            lines.push(`- **${t.title || t.chat_id}** (${kind}${modelTxt}, ${t.turn_count || 1} turn(s), +${t.total_insertions || 0}/-${t.total_deletions || 0})`);
            const files = Array.isArray(t.files) ? t.files : [];
            const shown = files.slice(0, 12);
            for (const f of shown) {
                lines.push(`  - \`${f.path}\` (${f.status || 'modified'}, +${f.insertions || 0}/-${f.deletions || 0})`);
            }
            if (files.length > shown.length) {
                lines.push(`  - …and ${files.length - shown.length} more file(s)`);
            }
            if (t.last_assistant_excerpt) {
                lines.push(`  - Last note: ${t.last_assistant_excerpt}`);
            }
        }
        lines.push('[/Recent project changes]');
        return lines.join('\n');
    }

    function insertOtherChangesIntoComposer(selectedThreads) {
        const block = formatOtherChangesSummaryBlock(selectedThreads);
        if (!block) return false;
        const current = getComposerText().trim();
        const combined = current ? `${block}\n\n${current}` : `${block}\n\n`;
        setComposerTextOnly(combined);
        persistComposerDraft();
        autoResizeInput();
        const input = $('tchat-input');
        if (input) {
            input.focus();
            try {
                const range = document.createRange();
                range.selectNodeContents(input);
                range.collapse(false);
                const sel = window.getSelection();
                sel.removeAllRanges();
                sel.addRange(range);
            } catch (_) {}
        }
        return true;
    }

    function renderOtherChangesBar(data) {
        const bar = $('tchat-other-changes-bar');
        const summaryEl = $('tchat-other-changes-summary');
        if (!bar || !summaryEl) return;
        const newerThreads = (data?.threads || []).filter(t => t.is_newer);
        const fileCount = Number(data?.newer_file_count || 0);
        const threadCount = Number(data?.newer_thread_count || newerThreads.length);
        if (!threadCount || !fileCount) {
            bar.hidden = true;
            return;
        }
        const sigKey = `${state.project}:${state.activeChat?.id || ''}:${data?.since_at || ''}:${newerThreads.map(t => `${t.chat_id}@${t.latest_change_at}`).join(',')}`;
        if (sigKey === _otherChangesDismissedKey) {
            bar.hidden = true;
            return;
        }
        const forkCount = newerThreads.filter(t => t.is_fork_of_current).length;
        const forkNote = forkCount ? ` (${forkCount} fork${forkCount === 1 ? '' : 's'})` : '';
        summaryEl.textContent = `${fileCount} file${fileCount === 1 ? '' : 's'} changed in ${threadCount} other thread${threadCount === 1 ? '' : 's'}${forkNote}`;
        bar.dataset.sigKey = sigKey;
        bar.hidden = false;
    }

    async function refreshOtherChangesIndicator(force = false) {
        const bar = $('tchat-other-changes-bar');
        if (!state.project || !state.activeChat?.id) {
            if (bar) bar.hidden = true;
            _otherChangesData = null;
            _otherChangesLastKey = '';
            return;
        }
        const lastActivity = (() => {
            const msgs = state.activeChat.messages || [];
            const last = msgs.length ? msgs[msgs.length - 1] : null;
            return String(last?.id || last?.timestamp || state.activeChat.updated_at || '');
        })();
        const key = `${state.project}:${state.activeChat.id}:${lastActivity}`;
        if (!force && key === _otherChangesLastKey) {
            if (_otherChangesData) renderOtherChangesBar(_otherChangesData);
            return;
        }
        _otherChangesLastKey = key;
        const seq = ++_otherChangesFetchSeq;
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(state.activeChat.id)}/other-changes`);
            if (!res.ok || seq !== _otherChangesFetchSeq) return;
            const data = await res.json();
            if (seq !== _otherChangesFetchSeq) return;
            _otherChangesData = data;
            renderOtherChangesBar(data);
        } catch (_) {
            if (bar && seq === _otherChangesFetchSeq) bar.hidden = true;
        }
    }

    function renderSyncModalList(data) {
        const listEl = $('tchat-sync-list');
        const countEl = $('tchat-sync-count-label');
        if (!listEl) return;
        const threads = Array.isArray(data?.threads) ? data.threads : [];
        if (countEl) {
            countEl.textContent = threads.length ? `${threads.length} thread${threads.length === 1 ? '' : 's'}` : '';
        }
        if (!threads.length) {
            listEl.innerHTML = `<div style="padding:18px;text-align:center;color:var(--text-muted);font-size:0.82rem;">No other thread file changes found.</div>`;
            return;
        }
        listEl.innerHTML = threads.map((t, idx) => {
            const badge = t.is_fork_of_current
                ? `<span class="tchat-sync-badge fork">Fork</span>`
                : `<span class="tchat-sync-badge other">Other thread</span>`;
            const newerBadge = t.is_newer ? `<span class="tchat-sync-badge newer">New</span>` : '';
            const filesHtml = (t.files || []).slice(0, 8).map(f =>
                `<div class="tchat-sync-file"><span class="tchat-sync-file-path">${escHtml(f.path)}</span><span class="tchat-sync-file-stat">+${Number(f.insertions || 0)}/-${Number(f.deletions || 0)}</span></div>`
            ).join('');
            const moreCount = Math.max(0, (t.files || []).length - 8);
            const moreHtml = moreCount ? `<div class="tchat-sync-file-more">…and ${moreCount} more file${moreCount === 1 ? '' : 's'}</div>` : '';
            const excerptHtml = t.last_assistant_excerpt
                ? `<div class="tchat-sync-excerpt">${escHtml(t.last_assistant_excerpt)}</div>`
                : '';
            const checkedAttr = (t.is_newer || idx === 0) ? 'checked' : '';
            return `
                <label class="tchat-sync-item" data-sync-chat-id="${escHtml(t.chat_id)}">
                    <div class="tchat-sync-item-head">
                        <input type="checkbox" class="tchat-sync-check" data-sync-idx="${idx}" ${checkedAttr} />
                        <span class="tchat-sync-title">${escHtml(t.title || t.chat_id)}</span>
                        ${badge}${newerBadge}
                        <span class="tchat-sync-stats">+${Number(t.total_insertions || 0)}/-${Number(t.total_deletions || 0)}</span>
                    </div>
                    <div class="tchat-sync-meta">${escHtml(t.model || 'unknown model')} · ${Number(t.turn_count || 1)} turn${Number(t.turn_count || 1) === 1 ? '' : 's'}${t.latest_change_at ? ' · ' + escHtml(String(t.latest_change_at).replace('T', ' ').slice(0, 16)) : ''}</div>
                    <div class="tchat-sync-files">${filesHtml}${moreHtml}</div>
                    ${excerptHtml}
                </label>`;
        }).join('');
        listEl._threads = threads;
    }

    async function loadSyncModalData(showAll) {
        const listEl = $('tchat-sync-list');
        if (!state.project || !state.activeChat?.id || !listEl) return;
        listEl.innerHTML = `<div style="padding:18px;text-align:center;color:var(--text-muted);font-size:0.82rem;">Scanning other threads…</div>`;
        try {
            const url = `/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(state.activeChat.id)}/other-changes${showAll ? '?all=1' : ''}`;
            const res = await fetch(url);
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            if (!showAll) {
                _otherChangesData = data;
                renderOtherChangesBar(data);
            }
            renderSyncModalList(data);
        } catch (err) {
            listEl.innerHTML = `<div style="padding:18px;text-align:center;color:#f87171;font-size:0.82rem;">Failed to load other thread changes: ${escHtml(err.message || err)}</div>`;
        }
    }

    async function openSyncChangesModal() {
        const modal = $('tchat-sync-modal');
        if (!modal) return;
        const showAllEl = $('tchat-sync-show-all');
        if (showAllEl) showAllEl.checked = false;
        modal.classList.add('show');
        await loadSyncModalData(false);
    }

    function closeSyncChangesModal() {
        $('tchat-sync-modal')?.classList.remove('show');
    }

    // ── Custom Reusable Agents (/agent modal & invocation) ───────────────────
    let _agentPickerProvider = '';

    function _agentModelVal(m) {
        return String((m && (m.val || m.id)) || '').trim();
    }

    function _shortModelLabel(modelId) {
        const s = String(modelId || '');
        if (!s) return '';
        const found = _getAllAgentModels().find(m => _agentModelVal(m) === s);
        if (found && (found.label || found.name)) return found.label || found.name;
        return s.includes(':') ? s.split(':').slice(1).join(':') : s;
    }

    function _availableAgentProviders() {
        const seen = new Set();
        const order = [];
        for (const m of _getAllAgentModels()) {
            const val = _agentModelVal(m);
            if (!val) continue;
            const prov = String(m.provider || providerForModelId(val) || 'gemini').toLowerCase();
            if (!seen.has(prov)) {
                seen.add(prov);
                order.push(prov);
            }
        }
        return order;
    }

    function _getAllAgentModels() {
        if (Array.isArray(state.models) && state.models.length) return state.models;
        const fallback = [];
        for (const [prov, arr] of [
            ['gemini', state.geminiModels],
            ['codex', state.codexModels],
            ['pi', state.piModels],
            ['kiro', state.kiroModels],
            ['ollama', state.ollamaModels],
            ['live', state.liveModels],
        ]) {
            if (!Array.isArray(arr)) continue;
            for (const m of arr) {
                if (m && (m.val || m.id)) fallback.push({ ...m, provider: m.provider || prov });
            }
        }
        return fallback;
    }

    function _setAgentEffortPill(val) {
        const clean = String(val || '').toLowerCase();
        const input = $('tchat-agent-effort');
        if (input) input.value = clean;
        $('tchat-agent-effort-pills')?.querySelectorAll('[data-agent-effort]').forEach(btn => {
            btn.classList.toggle('is-active', btn.dataset.agentEffort === clean);
        });
    }

    function _setAgentThreadModePill(val) {
        const clean = ['current', 'fork', 'new'].includes(String(val || '').toLowerCase())
            ? String(val).toLowerCase()
            : 'current';
        const input = $('tchat-agent-thread-mode');
        if (input) input.value = clean;
        $('tchat-agent-thread-mode-pills')?.querySelectorAll('[data-agent-thread-mode]').forEach(btn => {
            btn.classList.toggle('is-active', btn.dataset.agentThreadMode === clean);
        });
    }

    function _closeAgentProviderMenu() {
        const menu = $('tchat-agent-provider-menu');
        const btn = $('tchat-agent-provider-btn');
        if (menu) menu.hidden = true;
        if (btn) btn.setAttribute('aria-expanded', 'false');
    }

    function _closeAgentModelMenu() {
        const menu = $('tchat-agent-model-menu');
        const btn = $('tchat-agent-model-btn');
        if (menu) menu.hidden = true;
        if (btn) btn.setAttribute('aria-expanded', 'false');
    }

    function _getStarredAgentModels() {
        try {
            if (typeof getFavModelList === 'function') {
                return (getFavModelList() || []).filter(m => _agentModelVal(m));
            }
        } catch (_) {}
        return [];
    }

    function _updateAgentProviderTrigger() {
        const content = $('tchat-agent-provider-btn-content');
        if (!content) return;
        if (!_agentPickerProvider) {
            content.innerHTML = `<span class="tchat-agent-model-placeholder">Select provider</span>`;
            return;
        }
        if (_agentPickerProvider === 'fav') {
            content.innerHTML = `<span class="tchat-agent-prov-icon" style="color:#fbbf24;">${PROVIDER_ICONS.starFilled || '★'}</span><span class="tchat-agent-model-name">Starred</span>`;
            return;
        }
        const icon = typeof providerIconHtml === 'function' ? providerIconHtml(_agentPickerProvider) : (PROVIDER_ICONS[_agentPickerProvider] || '');
        content.innerHTML = `<span class="tchat-agent-prov-icon">${icon}</span><span class="tchat-agent-model-name">${escHtml(providerBadgeText(_agentPickerProvider))}</span>`;
    }

    function _updateAgentModelTrigger() {
        const modelId = ($('tchat-agent-model')?.value || '').trim();
        const content = $('tchat-agent-model-btn-content');
        if (!content) return;
        if (!modelId) {
            content.innerHTML = `<span class="tchat-agent-model-placeholder">Select model</span>`;
            return;
        }
        const prov = providerForModelId(modelId);
        const icon = typeof providerIconHtml === 'function' ? providerIconHtml(prov) : (PROVIDER_ICONS[prov] || '');
        content.innerHTML = `<span class="tchat-agent-prov-icon">${icon}</span><span class="tchat-agent-model-name">${escHtml(_shortModelLabel(modelId))}</span>`;
    }

    function _renderAgentProviderPills() {
        const menu = $('tchat-agent-provider-menu');
        if (!menu) return;
        const providers = _availableAgentProviders();
        if (!providers.length) {
            menu.innerHTML = `<div style="padding:8px 10px;font-size:0.74rem;color:var(--text-muted);">No providers loaded yet.</div>`;
            _updateAgentProviderTrigger();
            return;
        }
        const allModels = _getAllAgentModels();
        const starred = _getStarredAgentModels();
        const favRow = `<button type="button" class="tchat-agent-model-opt${_agentPickerProvider === 'fav' ? ' is-active' : ''}" role="option" data-agent-prov="fav">
                <span class="tchat-agent-prov-icon" style="color:#fbbf24;">${PROVIDER_ICONS.starFilled || '★'}</span>
                <span class="tchat-agent-model-opt-label">Starred</span>
                <span class="tchat-agent-model-opt-prov">${starred.length}</span>
            </button>`;
        menu.innerHTML = favRow + providers.map(p => {
            const icon = typeof providerIconHtml === 'function' ? providerIconHtml(p) : (PROVIDER_ICONS[p] || '');
            const active = _agentPickerProvider === p ? ' is-active' : '';
            const count = allModels.filter(m => {
                const v = _agentModelVal(m);
                return v && String(m.provider || providerForModelId(v)).toLowerCase() === p;
            }).length;
            return `<button type="button" class="tchat-agent-model-opt${active}" role="option" data-agent-prov="${escHtml(p)}">
                <span class="tchat-agent-prov-icon">${icon}</span>
                <span class="tchat-agent-model-opt-label">${escHtml(providerBadgeText(p))}</span>
                <span class="tchat-agent-model-opt-prov">${count}</span>
            </button>`;
        }).join('');
        menu.querySelectorAll('[data-agent-prov]').forEach(btn => {
            btn.onclick = () => {
                const prov = btn.dataset.agentProv || '';
                _agentPickerProvider = prov;
                const provModels = prov === 'fav'
                    ? _getStarredAgentModels()
                    : _getAllAgentModels().filter(m => {
                        const v = _agentModelVal(m);
                        return v && String(m.provider || providerForModelId(v)).toLowerCase() === prov;
                    });
                const curModel = ($('tchat-agent-model')?.value || '').trim();
                const inPool = curModel && provModels.some(m => _agentModelVal(m) === curModel);
                if (!inPool) {
                    if ($('tchat-agent-model')) $('tchat-agent-model').value = _agentModelVal(provModels[0]);
                }
                _updateAgentProviderTrigger();
                _renderAgentProviderPills();
                _renderAgentModelMenu();
                _updateAgentModelTrigger();
                _closeAgentProviderMenu();
            };
        });
        _updateAgentProviderTrigger();
    }

    function _renderAgentModelMenu() {
        const menu = $('tchat-agent-model-menu');
        if (!menu) return;
        const currentVal = ($('tchat-agent-model')?.value || '').trim();
        const pool = _agentPickerProvider === 'fav'
            ? _getStarredAgentModels()
            : _getAllAgentModels().filter(m => {
                const v = _agentModelVal(m);
                if (!v) return false;
                if (!_agentPickerProvider) return true;
                return String(m.provider || providerForModelId(v)).toLowerCase() === _agentPickerProvider;
            });
        if (!pool.length) {
            menu.innerHTML = `<div style="padding:8px 10px;font-size:0.74rem;color:var(--text-muted);">${_agentPickerProvider === 'fav' ? 'No starred models yet.' : 'No models available for this provider.'}</div>`;
            return;
        }
        menu.innerHTML = pool.map(m => {
            const val = _agentModelVal(m);
            const prov = String(m.provider || providerForModelId(val)).toLowerCase();
            const icon = typeof providerIconHtml === 'function' ? providerIconHtml(prov) : (PROVIDER_ICONS[prov] || '');
            const active = val === currentVal ? ' is-active' : '';
            return `<button type="button" class="tchat-agent-model-opt${active}" role="option" data-agent-model-val="${escHtml(val)}">
                <span class="tchat-agent-prov-icon">${icon}</span>
                <span class="tchat-agent-model-opt-label">${escHtml(m.label || m.name || val)}</span>
            </button>`;
        }).join('');
        menu.querySelectorAll('[data-agent-model-val]').forEach(opt => {
            opt.onclick = () => {
                const val = opt.dataset.agentModelVal || '';
                if ($('tchat-agent-model')) $('tchat-agent-model').value = val;
                if (val) {
                    const found = _getAllAgentModels().find(m => _agentModelVal(m) === val);
                    _agentPickerProvider = String(found?.provider || providerForModelId(val)).toLowerCase();
                    _renderAgentProviderPills();
                }
                _updateAgentModelTrigger();
                _closeAgentModelMenu();
            };
        });
    }

    function populateAgentModelSelect(selectedModel = '') {
        let clean = String(selectedModel || '').trim();
        const allModels = _getAllAgentModels();
        if (!clean) {
            const activeM = state.activeChat?.model || state.selectedModel || '';
            const providers = _availableAgentProviders();
            if (activeM && allModels.some(m => _agentModelVal(m) === activeM)) {
                clean = activeM;
            } else if (providers.length) {
                const firstProv = providers[0];
                const firstM = allModels.find(m => {
                    const v = _agentModelVal(m);
                    return v && String(m.provider || providerForModelId(v)).toLowerCase() === firstProv;
                });
                clean = _agentModelVal(firstM);
            }
        }
        const matched = clean ? allModels.find(m => _agentModelVal(m) === clean) : null;
        if ($('tchat-agent-model')) $('tchat-agent-model').value = clean;
        _agentPickerProvider = clean
            ? String(matched?.provider || providerForModelId(clean)).toLowerCase()
            : (_availableAgentProviders()[0] || '');
        _renderAgentProviderPills();
        _renderAgentModelMenu();
        _updateAgentModelTrigger();
        _closeAgentProviderMenu();
        _closeAgentModelMenu();
    }

    async function attachCustomAgent(agent) {
        if (!agent || !agent.id) return;
        const mode = ['current', 'fork', 'new'].includes(agent.thread_mode) ? agent.thread_mode : 'current';
        if (mode === 'fork' && state.project && state.activeChat?.id && !isChatStreaming(state.project, state.activeChat.id)) {
            await forkChatThread(state.activeChat.id);
        } else if (mode === 'new' && state.project) {
            await createNewChat({ model: agent.model || state.selectedModel, preserveComposer: true });
        }
        if (!state.referencedAgents.some(a => (typeof a === 'string' ? a : a.id) === agent.id)) {
            state.referencedAgents.push({ id: agent.id, name: agent.name, description: agent.description || '' });
        }
        renderAttachmentChips();
        let metaChanged = false;
        if (agent.model && typeof agent.model === 'string') {
            if (state.activeChat) {
                state.activeChat.model = agent.model;
            }
            state.selectedModel = agent.model;
            metaChanged = true;
        }
        if (agent.effort && ['low', 'medium', 'high', 'xhigh', 'max'].includes(agent.effort)) {
            if (state.activeChat) {
                state.activeChat.effort = agent.effort;
            }
            state.selectedEffort = agent.effort;
            metaChanged = true;
        }
        if (metaChanged) updateComposerMeta();
        $('tchat-input')?.focus();
    }

    function resetAgentForm() {
        const editId = $('tchat-agent-edit-id');
        const nameEl = $('tchat-agent-name');
        const descEl = $('tchat-agent-desc');
        const instEl = $('tchat-agent-instructions');
        const titleEl = $('tchat-agent-form-title');
        const resetBtn = $('tchat-agent-reset-btn');
        if (editId) editId.value = '';
        if (nameEl) nameEl.value = '';
        if (descEl) descEl.value = '';
        if (instEl) instEl.value = '';
        populateAgentModelSelect('');
        _setAgentEffortPill('');
        _setAgentThreadModePill('current');
        if (titleEl) titleEl.textContent = 'New Agent';
        if (resetBtn) resetBtn.hidden = true;
    }

    function renderAgentsModalList() {
        const listEl = $('tchat-agents-list');
        if (!listEl) return;
        const agents = state.customAgents || [];
        if (!agents.length) {
            listEl.innerHTML = `<div style="padding:14px;text-align:center;color:var(--text-muted);font-size:0.8rem;">No custom agents yet. Create one below to reuse across chats.</div>`;
            return;
        }
        listEl.innerHTML = agents.map(ag => {
            const prov = ag.model ? providerForModelId(ag.model) : '';
            const provIcon = prov ? (typeof providerIconHtml === 'function' ? providerIconHtml(prov) : (PROVIDER_ICONS[prov] || '')) : '';
            const modelBadge = ag.model
                ? `<span class="tchat-agent-model" title="${escHtml(ag.model)}"><span class="tchat-agent-prov-icon">${provIcon}</span><span>${escHtml(_shortModelLabel(ag.model))}</span></span>`
                : '';
            const effBadge = ag.effort ? `<span class="tchat-agent-effort">${escHtml(ag.effort)}</span>` : '';
            const modeLabel = ag.thread_mode === 'fork' ? 'Fork' : (ag.thread_mode === 'new' ? 'New' : '');
            const modeBadge = modeLabel ? `<span class="tchat-agent-mode ${escHtml(ag.thread_mode)}" title="Starts in a ${escHtml(modeLabel.toLowerCase())} thread">${modeLabel}</span>` : '';
            const descHtml = ag.description ? `<div class="tchat-agent-desc">${escHtml(ag.description)}</div>` : '';
            const preview = String(ag.instructions || '').replace(/\s+/g, ' ').trim();
            const shortInst = preview.length > 140 ? preview.slice(0, 139).trimEnd() + '…' : preview;
            return `
                <div class="tchat-agent-card" data-agent-id="${escHtml(ag.id)}">
                    <div class="tchat-agent-card-head">
                        <span class="tchat-agent-name">🤖 ${escHtml(ag.name)}</span>
                        ${modelBadge}
                        ${effBadge}
                        ${modeBadge}
                        <div class="tchat-agent-actions">
                            <button type="button" class="tchat-agent-btn use" data-agent-use="${escHtml(ag.id)}" title="Attach this agent to your next message">Use</button>
                            <button type="button" class="tchat-agent-btn" data-agent-edit="${escHtml(ag.id)}" title="Edit agent">Edit</button>
                            <button type="button" class="tchat-agent-btn del" data-agent-del="${escHtml(ag.id)}" title="Delete agent">Delete</button>
                        </div>
                    </div>
                    ${descHtml}
                    <div class="tchat-agent-inst">${escHtml(shortInst)}</div>
                </div>`;
        }).join('');
        listEl.querySelectorAll('[data-agent-use]').forEach(btn => {
            btn.onclick = async () => {
                const ag = state.customAgents.find(a => a.id === btn.dataset.agentUse);
                if (ag) {
                    closeAgentsModal();
                    await attachCustomAgent(ag);
                }
            };
        });
        listEl.querySelectorAll('[data-agent-edit]').forEach(btn => {
            btn.onclick = () => {
                const ag = state.customAgents.find(a => a.id === btn.dataset.agentEdit);
                if (!ag) return;
                if ($('tchat-agent-edit-id')) $('tchat-agent-edit-id').value = ag.id;
                if ($('tchat-agent-name')) $('tchat-agent-name').value = ag.name;
                if ($('tchat-agent-desc')) $('tchat-agent-desc').value = ag.description || '';
                if ($('tchat-agent-instructions')) $('tchat-agent-instructions').value = ag.instructions;
                populateAgentModelSelect(ag.model || '');
                _setAgentEffortPill(ag.effort || '');
                _setAgentThreadModePill(ag.thread_mode || 'current');
                if ($('tchat-agent-form-title')) $('tchat-agent-form-title').textContent = `Edit Agent: ${ag.name}`;
                if ($('tchat-agent-reset-btn')) $('tchat-agent-reset-btn').hidden = false;
                $('tchat-agent-name')?.focus();
            };
        });
        listEl.querySelectorAll('[data-agent-del]').forEach(btn => {
            btn.onclick = async () => {
                const id = btn.dataset.agentDel;
                try {
                    const res = await fetch(`/api/chat/agents/${encodeURIComponent(id)}`, { method: 'DELETE' });
                    if (!res.ok) return;
                    const data = await res.json();
                    state.customAgents = Array.isArray(data.agents) ? data.agents : [];
                    state.referencedAgents = state.referencedAgents.filter(a => (typeof a === 'string' ? a : a.id) !== id);
                    renderAttachmentChips();
                    renderAgentsModalList();
                } catch (_) {}
            };
        });
    }

    async function openAgentsModal() {
        const modal = $('tchat-agents-modal');
        if (!modal) return;
        modal.classList.add('show');
        await Promise.all([
            loadCustomAgents(),
            (!_getAllAgentModels().length ? loadModels(false) : Promise.resolve()),
        ]);
        resetAgentForm();
        renderAgentsModalList();
    }

    function closeAgentsModal() {
        $('tchat-agents-modal')?.classList.remove('show');
    }

    // ── F2 Cross-Workspace Conversation Switcher ────────────────────────────
    let _switcherItems = [];
    let _switcherActiveIdx = 0;
    let _switcherTimer = null;
    let _switcherSeq = 0;

    function _relativeTimeShort(iso) {
        if (!iso) return '';
        const t = Date.parse(iso);
        if (Number.isNaN(t)) return '';
        const diff = Math.max(0, Math.floor((Date.now() - t) / 1000));
        if (diff < 60) return 'now';
        if (diff < 3600) return `${Math.floor(diff / 60)}m`;
        if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
        if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}d`;
        return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    }

    function _renderSwitcherList() {
        const listEl = $('tchat-switcher-list');
        if (!listEl) return;
        if (!_switcherItems.length) {
            listEl.innerHTML = `<div class="tchat-switcher-empty">No matching conversations.</div>`;
            return;
        }
        const curProj = (state.project || '').toLowerCase();
        const curId = state.activeChat?.id || '';
        listEl.innerHTML = _switcherItems.map((it, idx) => {
            const active = idx === _switcherActiveIdx ? ' is-active' : '';
            const isCurrent = it.project.toLowerCase() === curProj && it.chat_id === curId;
            const prov = it.provider || (it.model ? providerForModelId(it.model) : '');
            const provIcon = prov ? (typeof providerIconHtml === 'function' ? providerIconHtml(prov) : (PROVIDER_ICONS[prov] || '')) : '';
            const modelTxt = it.model ? _shortModelLabel(it.model) : '';
            const when = _relativeTimeShort(it.updated_at);
            const wsInfo = _wsIconMap.get(String(it.project || '').toLowerCase());
            const wsIconPath = wsInfo?.iconPath || '';
            const wsIconHtml = wsIconPath 
                ? `<img src="/api/project/${encodeURIComponent(it.project)}/icon?path=${encodeURIComponent(wsIconPath)}" alt="" class="tchat-switcher-ws-icon" onerror="this.style.display='none'">` 
                : '';
            return `
                <button type="button" class="tchat-switcher-row${active}${isCurrent ? ' is-current' : ''}" role="option" data-sw-idx="${idx}" aria-selected="${idx === _switcherActiveIdx ? 'true' : 'false'}">
                    <div class="tchat-switcher-row-top">
                        <span class="tchat-switcher-title">${escHtml(it.title || 'New chat')}</span>
                        ${isCurrent ? '<span class="tchat-switcher-cur-badge">Current</span>' : ''}
                        <span class="tchat-switcher-time">${escHtml(when)}</span>
                    </div>
                    <div class="tchat-switcher-row-meta">
                        <span class="tchat-switcher-ws">${wsIconHtml}${escHtml(it.project)}</span>
                        ${prov ? `<span class="tchat-switcher-prov"><span class="tchat-agent-prov-icon">${provIcon}</span></span>` : ''}
                        ${modelTxt ? `<span class="tchat-switcher-model">${escHtml(modelTxt)}</span>` : ''}
                        ${Number(it.message_count) > 0 ? `<span class="tchat-switcher-msgs">${Number(it.message_count)} msgs</span>` : ''}
                    </div>
                </button>`;
        }).join('');
        listEl.querySelectorAll('[data-sw-idx]').forEach(btn => {
            btn.onmouseenter = () => {
                _switcherActiveIdx = Number(btn.dataset.swIdx);
                listEl.querySelectorAll('.tchat-switcher-row').forEach((r, i) => {
                    r.classList.toggle('is-active', i === _switcherActiveIdx);
                    r.setAttribute('aria-selected', i === _switcherActiveIdx ? 'true' : 'false');
                });
            };
            btn.onclick = () => _activateSwitcherIndex(Number(btn.dataset.swIdx));
        });
        const activeRow = listEl.querySelector('.tchat-switcher-row.is-active');
        if (activeRow) activeRow.scrollIntoView({ block: 'nearest' });
    }

    async function _loadSwitcherThreads(query = '') {
        const listEl = $('tchat-switcher-list');
        const seq = ++_switcherSeq;
        if (listEl && !_switcherItems.length) {
            listEl.innerHTML = `<div class="tchat-switcher-empty">Loading recent chats…</div>`;
        }
        try {
            const url = `/api/chat/threads/recent?limit=60${query ? '&q=' + encodeURIComponent(query) : ''}`;
            const res = await fetch(url, { cache: 'no-store' });
            if (!res.ok || seq !== _switcherSeq) return;
            const data = await res.json();
            if (seq !== _switcherSeq) return;
            _switcherItems = Array.isArray(data.threads) ? data.threads : [];
            _switcherActiveIdx = 0;
            _renderSwitcherList();
        } catch (_) {
            if (listEl && seq === _switcherSeq) {
                listEl.innerHTML = `<div class="tchat-switcher-empty">Failed to load conversations.</div>`;
            }
        }
    }

    async function _activateSwitcherIndex(idx) {
        const item = _switcherItems[idx];
        if (!item) return;
        closeConversationSwitcher();
        await jumpToRunningChat(item.project, item.chat_id);
    }

    async function openConversationSwitcher() {
        const modal = $('tchat-switcher-modal');
        if (!modal) return;
        modal.classList.add('show');
        const input = $('tchat-switcher-search');
        if (input) {
            input.value = '';
            setTimeout(() => input.focus(), 20);
        }
        await loadWorkspaceIconMap();
        await _loadSwitcherThreads('');
    }

    function closeConversationSwitcher() {
        $('tchat-switcher-modal')?.classList.remove('show');
    }

    function toggleConversationSwitcher() {
        const modal = $('tchat-switcher-modal');
        if (!modal) return;
        if (modal.classList.contains('show')) closeConversationSwitcher();
        else openConversationSwitcher();
    }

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

    const USAGE_PALETTE = [
        '#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#f472b6',
        '#22d3ee', '#fb923c', '#818cf8', '#4ade80', '#f87171',
    ];
    let usageMetricMode = null; // null = auto ('today' if >0, else 'total')
    let usageActiveTab = (() => {
        try {
            const v = localStorage.getItem('tui-usage-modal-tab');
            return (v === 'telemetry' || v === 'quota' || v === 'context') ? v : 'quota';
        } catch (_) { return 'quota'; }
    })();
    const telemetryState = {
        data: null,
        loading: false,
        backfilling: false,
        project: '', // '' = all workspaces
        range: 'all', // 'today' | '7d' | '30d' | 'all'
        provMetric: 'runs', // 'runs' | 'speed' | 'tokens' | 'tools' | 'errors'
        sortCol: 'runs',
        sortDir: 'desc',
    };

    function renderUsageModalBody(u) {
        const body = $('tchat-usage-body');
        if (!body) return;
        if (!u) {
            body.innerHTML = '<div class="tusage-empty">No usage data available.</div>';
            return;
        }

        const todayTotal = Number(u.today_total) || 0;
        const allTotal = Number(u.all_total) || 0;
        const softCap = Math.max(1, Number(u.daily_soft_cap) || 200);
        const capPctRaw = Math.round((todayTotal / softCap) * 100);
        const capPctClamped = Math.min(100, Math.max(0, capPctRaw));
        const remaining = Math.max(0, softCap - todayTotal);
        const ringR = 48;
        const ringCirc = 2 * Math.PI * ringR;
        const ringOffset = ringCirc * (1 - capPctClamped / 100);
        const gradColors = capPctRaw >= 80
            ? ['#f97316', '#ef4444']
            : (capPctRaw >= 50 ? ['#f59e0b', '#fbbf24'] : ['#10b981', '#38bdf8']);

        const accounts = Array.isArray(u.accounts) ? u.accounts : [];
        const mode = usageMetricMode || (todayTotal > 0 ? 'today' : 'total');

        const sortedAccounts = [...accounts].sort((a, b) => {
            const va = Number(mode === 'today' ? a.today : a.total) || 0;
            const vb = Number(mode === 'today' ? b.today : b.total) || 0;
            if (vb !== va) return vb - va;
            return String(a.name || '').localeCompare(String(b.name || ''));
        });

        const modeTotal = sortedAccounts.reduce((s, a) => s + (Number(mode === 'today' ? a.today : a.total) || 0), 0);
        const maxVal = sortedAccounts.reduce((m, a) => Math.max(m, Number(mode === 'today' ? a.today : a.total) || 0), 0);
        const topAccount = sortedAccounts.find(a => (Number(mode === 'today' ? a.today : a.total) || 0) > 0) || null;
        const activeTodayCount = accounts.filter(a => (Number(a.today) || 0) > 0).length;

        const colorForAcc = new Map();
        accounts.forEach((a, idx) => {
            colorForAcc.set(String(a.name || ''), USAGE_PALETTE[idx % USAGE_PALETTE.length]);
        });

        // Aggregate models used today across all accounts
        const modelTotals = new Map();
        accounts.forEach(a => {
            const mt = a.models_today && typeof a.models_today === 'object' ? a.models_today : {};
            Object.entries(mt).forEach(([modelName, count]) => {
                const n = Number(count) || 0;
                if (n > 0) {
                    modelTotals.set(modelName, (modelTotals.get(modelName) || 0) + n);
                }
            });
        });
        const sortedModels = [...modelTotals.entries()].sort((a, b) => b[1] - a[1]);
        const modelsSum = sortedModels.reduce((s, [, n]) => s + n, 0);
        const topModel = sortedModels[0] || null;

        // Stacked proportion bar
        const stackedHtml = modeTotal > 0
            ? `<div class="tusage-stacked">${sortedAccounts.map((a, i) => {
                const v = Number(mode === 'today' ? a.today : a.total) || 0;
                if (v <= 0) return '';
                const pct = (v / modeTotal) * 100;
                const col = colorForAcc.get(String(a.name || '')) || USAGE_PALETTE[i % USAGE_PALETTE.length];
                return `<div class="tusage-stacked-seg" style="width:${pct.toFixed(2)}%;background:${col};animation-delay:${i * 35}ms" title="${escHtml(a.name)}: ${v.toLocaleString()} (${Math.round(pct)}%)"></div>`;
            }).join('')}</div>`
            : '';

        // Horizontal account bar rows
        const barsHtml = sortedAccounts.length
            ? `<div class="tusage-bars">${sortedAccounts.map((a, i) => {
                const v = Number(mode === 'today' ? a.today : a.total) || 0;
                const otherV = Number(mode === 'today' ? a.total : a.today) || 0;
                const otherLbl = mode === 'today' ? `${otherV.toLocaleString()} all` : `${otherV.toLocaleString()} today`;
                const barPct = maxVal > 0 ? Math.max(v > 0 ? 3 : 0, (v / maxVal) * 100) : 0;
                const sharePct = modeTotal > 0 ? Math.round((v / modeTotal) * 100) : 0;
                const col = colorForAcc.get(String(a.name || '')) || USAGE_PALETTE[i % USAGE_PALETTE.length];
                const modelChips = mode === 'today' && a.models_today && typeof a.models_today === 'object'
                    ? Object.entries(a.models_today)
                        .filter(([, c]) => Number(c) > 0)
                        .sort((x, y) => Number(y[1]) - Number(x[1]))
                        .slice(0, 5)
                        .map(([mName, c]) => `<span class="tusage-model-chip">${escHtml(mName)}: ${Number(c)}</span>`)
                        .join('')
                    : '';
                return `
                    <div class="tusage-bar-row">
                        <div class="tusage-bar-top">
                            <span class="tusage-bar-name" title="${escHtml(a.name)}">
                                <span class="tusage-bar-dot" style="background:${col};"></span>
                                <span class="name">${escHtml(a.name)}</span>
                            </span>
                            <span class="tusage-bar-stats">
                                <span class="tusage-bar-secondary">${otherLbl}</span>
                                <span class="tusage-bar-pct">${sharePct}%</span>
                                <span class="tusage-bar-count">${v.toLocaleString()}</span>
                            </span>
                        </div>
                        <div class="tusage-bar-track">
                            <div class="tusage-bar-fill" style="width:${barPct.toFixed(1)}%;background:linear-gradient(90deg, ${col}cc, ${col});animation-delay:${i * 40}ms;"></div>
                        </div>
                        ${modelChips ? `<div class="tusage-model-chips">${modelChips}</div>` : ''}
                    </div>`;
            }).join('')}</div>`
            : '<div class="tusage-empty">No account usage logged yet.</div>';

        // Models today donut chart
        let modelsSectionHtml = '';
        if (sortedModels.length && modelsSum > 0) {
            const donutR = 42;
            const donutCirc = 2 * Math.PI * donutR;
            let offset = 0;
            const slicesSvg = sortedModels.map(([mName, count], i) => {
                const frac = count / modelsSum;
                const segLen = frac * donutCirc;
                const gap = sortedModels.length > 1 ? Math.min(2.6, segLen * 0.14) : 0;
                const col = USAGE_PALETTE[i % USAGE_PALETTE.length];
                const dash = `${Math.max(0.5, segLen - gap).toFixed(2)} ${donutCirc.toFixed(2)}`;
                const curOffset = (-offset).toFixed(2);
                offset += segLen;
                return `<circle cx="58" cy="58" r="${donutR}" fill="none" stroke="${col}" stroke-width="11" stroke-dasharray="${dash}" stroke-dashoffset="${curOffset}"><title>${escHtml(mName)}: ${count} (${Math.round(frac * 100)}%)</title></circle>`;
            }).join('');
            const legendRows = sortedModels.map(([mName, count], i) => {
                const col = USAGE_PALETTE[i % USAGE_PALETTE.length];
                const pct = Math.round((count / modelsSum) * 100);
                return `
                    <div class="tusage-legend-row" title="${escHtml(mName)}">
                        <span class="tusage-legend-dot" style="background:${col};"></span>
                        <span class="tusage-legend-name">${escHtml(mName)}</span>
                        <span class="tusage-legend-pct">${pct}%</span>
                        <span class="tusage-legend-val">${count.toLocaleString()}</span>
                    </div>`;
            }).join('');
            modelsSectionHtml = `
                <div class="tusage-section">
                    <div class="tusage-section-head">
                        <span class="tusage-section-title">Models Today</span>
                        <span class="tusage-bar-secondary">${sortedModels.length} model${sortedModels.length === 1 ? '' : 's'} active</span>
                    </div>
                    <div class="tusage-donut-grid">
                        <div class="tusage-donut-wrap">
                            <svg class="tusage-donut-svg" viewBox="0 0 116 116" aria-label="Models used today chart">
                                <circle cx="58" cy="58" r="${donutR}" fill="none" stroke="rgba(148,163,184,0.12)" stroke-width="11"></circle>
                                ${slicesSvg}
                            </svg>
                            <div class="tusage-donut-center">
                                <div class="tusage-donut-num">${modelsSum.toLocaleString()}</div>
                                <div class="tusage-donut-lbl">requests</div>
                            </div>
                        </div>
                        <div class="tusage-legend">${legendRows}</div>
                    </div>
                </div>`;
        } else {
            modelsSectionHtml = `
                <div class="tusage-section">
                    <div class="tusage-section-head">
                        <span class="tusage-section-title">Models Today</span>
                        <span class="tusage-bar-secondary">Quota day ${escHtml(u.date || '—')}</span>
                    </div>
                    <div class="tusage-empty">No model requests logged yet today.</div>
                </div>`;
        }

        body.innerHTML = `
            <div class="tusage-wrap">
                <div class="tusage-toolbar">
                    <span class="tusage-date-badge">
                        <span class="tusage-date-dot"></span>
                        Quota day · ${escHtml(u.date || 'Today')} (PT)
                    </span>
                    <button type="button" class="tusage-refresh-btn" id="tusage-refresh-btn" title="Refresh usage stats">
                        ${RETRY_ICON_SVG}
                        <span>Refresh</span>
                    </button>
                </div>

                <div class="tusage-hero">
                    <div class="tusage-gauge-card">
                        <div class="tusage-ring-wrap">
                            <svg class="tusage-ring-svg" viewBox="0 0 120 120" aria-label="Daily quota progress">
                                <defs>
                                    <linearGradient id="tusage-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                                        <stop offset="0%" stop-color="${gradColors[0]}"/>
                                        <stop offset="100%" stop-color="${gradColors[1]}"/>
                                    </linearGradient>
                                </defs>
                                <circle class="tusage-ring-track" cx="60" cy="60" r="${ringR}"></circle>
                                <circle class="tusage-ring-fill" cx="60" cy="60" r="${ringR}"
                                    stroke="url(#tusage-ring-grad)"
                                    stroke-dasharray="${ringCirc.toFixed(2)}"
                                    stroke-dashoffset="${ringOffset.toFixed(2)}"></circle>
                            </svg>
                            <div class="tusage-ring-center">
                                <div class="tusage-ring-pct">${capPctRaw}%</div>
                                <div class="tusage-ring-sub">of cap</div>
                            </div>
                        </div>
                        <div class="tusage-gauge-caption">${todayTotal.toLocaleString()} / ${softCap.toLocaleString()} today</div>
                    </div>

                    <div class="tusage-kpis">
                        <div class="tusage-kpi">
                            <div class="tusage-kpi-label"><span class="tusage-kpi-dot" style="background:#34d399;"></span>Remaining</div>
                            <div class="tusage-kpi-value">${remaining.toLocaleString()}</div>
                            <div class="tusage-kpi-foot">${todayTotal > softCap ? 'Over soft cap' : `of ${softCap.toLocaleString()} soft cap`}</div>
                        </div>
                        <div class="tusage-kpi">
                            <div class="tusage-kpi-label"><span class="tusage-kpi-dot" style="background:#a78bfa;"></span>All Time</div>
                            <div class="tusage-kpi-value">${allTotal.toLocaleString()}</div>
                            <div class="tusage-kpi-foot">${accounts.length} account${accounts.length === 1 ? '' : 's'} tracked</div>
                        </div>
                        <div class="tusage-kpi">
                            <div class="tusage-kpi-label"><span class="tusage-kpi-dot" style="background:#38bdf8;"></span>${mode === 'today' ? 'Top Today' : 'Top Account'}</div>
                            <div class="tusage-kpi-value compact" title="${escHtml(topAccount?.name || '')}">${topAccount ? escHtml(topAccount.name) : '—'}</div>
                            <div class="tusage-kpi-foot">${topAccount ? `${(Number(mode === 'today' ? topAccount.today : topAccount.total) || 0).toLocaleString()} reqs` : `${activeTodayCount} active today`}</div>
                        </div>
                        <div class="tusage-kpi">
                            <div class="tusage-kpi-label"><span class="tusage-kpi-dot" style="background:#fbbf24;"></span>Top Model</div>
                            <div class="tusage-kpi-value compact" title="${escHtml(topModel ? topModel[0] : '')}">${topModel ? escHtml(topModel[0].replace(/^gemini-/i, '')) : '—'}</div>
                            <div class="tusage-kpi-foot">${topModel ? `${topModel[1].toLocaleString()} reqs today` : 'Idle today'}</div>
                        </div>
                    </div>
                </div>

                <div class="tusage-section">
                    <div class="tusage-section-head">
                        <span class="tusage-section-title">Account Breakdown</span>
                        <div class="tusage-seg" role="tablist" aria-label="Usage metric">
                            <button type="button" class="tusage-seg-btn ${mode === 'today' ? 'active' : ''}" data-usage-mode="today">Today</button>
                            <button type="button" class="tusage-seg-btn ${mode === 'total' ? 'active' : ''}" data-usage-mode="total">All Time</button>
                        </div>
                    </div>
                    ${stackedHtml}
                    ${barsHtml}
                </div>

                ${modelsSectionHtml}
            </div>`;

        body.querySelectorAll('[data-usage-mode]').forEach(btn => {
            btn.addEventListener('click', () => {
                usageMetricMode = btn.dataset.usageMode;
                renderUsageModalBody(state.usage);
            });
        });

        const refreshBtn = $('tusage-refresh-btn');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', async () => {
                refreshBtn.classList.add('spinning');
                refreshBtn.disabled = true;
                await loadUsage();
                renderUsageModalBody(state.usage);
            });
        }
    }

    function formatTelemetryMs(ms) {
        const n = Number(ms) || 0;
        if (n <= 0) return '—';
        if (n < 1000) return `${Math.round(n)}ms`;
        const sec = n / 1000;
        if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)}s`;
        const m = Math.floor(sec / 60);
        const s = Math.round(sec % 60);
        return `${m}m ${s}s`;
    }

    function formatCompactNum(n) {
        const v = Number(n) || 0;
        if (v < 1000) return String(Math.round(v));
        if (v < 1000000) return `${(v / 1000).toFixed(v < 10000 ? 1 : 0)}k`;
        return `${(v / 1000000).toFixed(2)}M`;
    }

    function ensureUsageModalTabs(modal) {
        const dialog = modal?.querySelector(':scope > div');
        const body = $('tchat-usage-body');
        if (!dialog || !body) return null;
        let tabs = $('tusage-main-tabs');
        if (!tabs) {
            tabs = document.createElement('div');
            tabs.id = 'tusage-main-tabs';
            tabs.className = 'tusage-main-tabs';
            tabs.setAttribute('role', 'tablist');
            tabs.innerHTML = `
                <button type="button" class="tusage-main-tab" data-usage-tab="quota" role="tab">Gemini Quota</button>
                <button type="button" class="tusage-main-tab" data-usage-tab="context" role="tab" id="tusage-ctx-tab-btn">Context</button>
                <button type="button" class="tusage-main-tab" data-usage-tab="telemetry" role="tab">Telemetry &amp; Speed</button>`;
            if (body.parentNode === dialog) dialog.insertBefore(tabs, body);
            else dialog.appendChild(tabs);
            tabs.querySelectorAll('[data-usage-tab]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const nextTab = btn.dataset.usageTab;
                    if (nextTab === usageActiveTab) return;
                    usageActiveTab = nextTab;
                    try { localStorage.setItem('tui-usage-modal-tab', nextTab); } catch (_) {}
                    paintActiveUsageModalTab();
                });
            });
        }
        const ctxTabBtn = $('tusage-ctx-tab-btn');
        if (ctxTabBtn) {
            const tokens = Number(state.activeChat?.context_tokens || 0);
            const budget = state.contextBudget || 128000;
            const pct = Math.min(100, Math.round((tokens / Math.max(1, budget)) * 100));
            ctxTabBtn.textContent = state.activeChat ? `Context (${pct}%)` : 'Context';
        }
        return tabs;
    }

    async function loadTelemetry(force = false) {
        if (telemetryState.loading && !force) return;
        telemetryState.loading = true;
        if (usageActiveTab === 'telemetry') renderTelemetryTabBody();
        try {
            const qs = new URLSearchParams({ range: telemetryState.range });
            if (telemetryState.project) qs.set('project', telemetryState.project);
            const res = await fetch('/api/chat/telemetry?' + qs.toString(), { cache: 'no-store' });
            if (!res.ok) return;
            telemetryState.data = await res.json();
        } catch (_) {
        } finally {
            telemetryState.loading = false;
            if (usageActiveTab === 'telemetry') renderTelemetryTabBody();
        }
    }

    async function backfillTelemetryFromChats() {
        if (telemetryState.backfilling) return;
        telemetryState.backfilling = true;
        renderTelemetryTabBody();
        try {
            const res = await fetch('/api/chat/telemetry/backfill', { method: 'POST' });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Import failed');
            showChatToast(`Imported ${Number(data.added) || 0} turn${Number(data.added) === 1 ? '' : 's'} from saved chats`);
            await loadTelemetry(true);
        } catch (err) {
            showChatToast(err.message || 'Could not import past chats');
        } finally {
            telemetryState.backfilling = false;
            if (usageActiveTab === 'telemetry') renderTelemetryTabBody();
        }
    }

    function renderTelemetryTabBody() {
        const body = $('tchat-usage-body');
        if (!body) return;
        const d = telemetryState.data;
        const projects = Array.isArray(d?.projects) ? d.projects : (state.project ? [state.project] : []);
        const totals = d?.totals || {};
        const providers = Array.isArray(d?.providers) ? d.providers : [];
        const modelsRaw = Array.isArray(d?.models) ? [...d.models] : [];
        const pMetric = telemetryState.provMetric;

        const sortCol = telemetryState.sortCol;
        const sortDir = telemetryState.sortDir === 'asc' ? 1 : -1;
        modelsRaw.sort((a, b) => {
            if (sortCol === 'model') return a.model.localeCompare(b.model) * sortDir;
            const av = Number(a[sortCol]) || 0;
            const bv = Number(b[sortCol]) || 0;
            if (av === bv) return (b.runs || 0) - (a.runs || 0);
            if (sortCol === 'median_ms' || sortCol === 'avg_ms') {
                if (!av && bv) return 1;
                if (av && !bv) return -1;
            }
            return (av - bv) * sortDir;
        });

        const sortInd = (col) => (sortCol === col ? `<span class="ttel-sort-ind">${sortDir > 0 ? '▲' : '▼'}</span>` : '');

        const provVal = (p) => {
            if (pMetric === 'speed') return Number(p.median_ms) || 0;
            if (pMetric === 'tokens') return Number(p.total_tokens) || 0;
            if (pMetric === 'tools') return Number(p.tool_calls) || 0;
            if (pMetric === 'errors') return Number(p.error_rate) || 0;
            return Number(p.runs) || 0;
        };
        const provColors = {
            gemini: '#a78bfa',
            codex: '#22d3ee',
            pi: '#f472b6',
            kiro: '#c084fc',
            ollama: '#34d399',
            live: '#2dd4bf',
        };
        const provSorted = [...providers].sort((a, b) => {
            const av = provVal(a);
            const bv = provVal(b);
            if (pMetric === 'speed') {
                if (!av && bv) return 1;
                if (av && !bv) return -1;
                return av - bv;
            }
            return bv - av;
        });
        const provMax = provSorted.reduce((m, p) => Math.max(m, provVal(p)), 0);

        const provBarsHtml = provSorted.length
            ? `<div class="tusage-bars">${provSorted.map((p, i) => {
                const v = provVal(p);
                const col = provColors[p.provider] || USAGE_PALETTE[i % USAGE_PALETTE.length];
                const barPct = provMax > 0 ? Math.max(v > 0 ? 4 : 0, (v / provMax) * 100) : 0;
                const valTxt = pMetric === 'speed' ? formatTelemetryMs(v)
                    : (pMetric === 'tokens' ? formatCompactNum(v)
                    : (pMetric === 'tools' ? `${v} calls`
                    : (pMetric === 'errors' ? `${p.error_rate}%` : `${v} runs`)));
                const secParts = [];
                if (pMetric !== 'speed' && p.median_ms) secParts.push(`med ${formatTelemetryMs(p.median_ms)}`);
                if (p.tok_per_sec) secParts.push(`${p.tok_per_sec} t/s`);
                if (pMetric !== 'errors' && (p.errors || p.retries)) secParts.push(`${p.error_rate}% err`);
                if (p.arena_wins) secParts.push(`${p.arena_wins}W`);
                return `
                    <div class="tusage-bar-row">
                        <div class="tusage-bar-top">
                            <span class="tusage-bar-name">
                                <span class="ttel-prov-ico">${providerIconHtml(p.provider)}</span>
                                <span class="name">${escHtml(providerBadgeText(p.provider))}</span>
                            </span>
                            <span class="tusage-bar-stats">
                                <span class="tusage-bar-secondary">${escHtml(secParts.join(' · '))}</span>
                                <span class="tusage-bar-count">${escHtml(valTxt)}</span>
                            </span>
                        </div>
                        <div class="tusage-bar-track">
                            <div class="tusage-bar-fill" style="width:${barPct.toFixed(1)}%;background:linear-gradient(90deg, ${col}bb, ${col});animation-delay:${i * 35}ms;"></div>
                        </div>
                    </div>`;
            }).join('')}</div>`
            : `<div class="tusage-empty">No provider runs recorded in this filter yet.</div>`;

        const arenaLeader = [...modelsRaw].filter(m => m.arena_wins > 0).sort((a, b) => b.arena_wins - a.arena_wins || b.win_rate - a.win_rate)[0] || null;
        const fastObj = d?.fastest_model ? modelsRaw.find(m => m.model === d.fastest_model) : null;
        const relObj = d?.reliable_model ? modelsRaw.find(m => m.model === d.reliable_model) : null;

        const hasData = (Number(totals.runs) || 0) > 0 || (Number(totals.arena_matches) || 0) > 0;
        const tableHtml = modelsRaw.length ? `
            <div class="ttel-table-wrap">
                <table class="ttel-table">
                    <thead>
                        <tr>
                            <th data-tel-sort="model">Model${sortInd('model')}</th>
                            <th class="num" data-tel-sort="runs">Runs${sortInd('runs')}</th>
                            <th class="num" data-tel-sort="median_ms" title="Median elapsed time (avg in subtext)">Med / Avg${sortInd('median_ms')}</th>
                            <th class="num" data-tel-sort="tok_per_sec" title="Estimated output tokens per second">Tok/s${sortInd('tok_per_sec')}</th>
                            <th class="num" data-tel-sort="tool_calls" title="Total tool calls (tool errors in subtext)">Tools${sortInd('tool_calls')}</th>
                            <th class="num" data-tel-sort="error_rate" title="Turn error rate / retry rate">Err / Retry${sortInd('error_rate')}</th>
                            <th class="num" data-tel-sort="total_tokens" title="Estimated input + output tokens">Tokens${sortInd('total_tokens')}</th>
                            <th class="num" data-tel-sort="arena_wins" title="Arena wins / losses">Arena${sortInd('arena_wins')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${modelsRaw.map(m => {
                            const errCls = m.error_rate >= 20 ? 'bad' : (m.error_rate > 0 ? 'warn' : 'ok');
                            const arenaTxt = (m.arena_wins || m.arena_losses)
                                ? `${m.arena_wins}W / ${m.arena_losses}L`
                                : '—';
                            const badges = [];
                            if (m.is_fastest) badges.push('<span class="ttel-badge-mini fastest" title="Fastest median latency">Fast</span>');
                            if (m.is_reliable && m.error_rate === 0) badges.push('<span class="ttel-badge-mini reliable" title="Most reliable error rate">Top</span>');
                            if (arenaLeader && m.model === arenaLeader.model) badges.push('<span class="ttel-badge-mini arena" title="Most Arena wins">★</span>');
                            return `
                                <tr>
                                    <td>
                                        <div class="ttel-model-cell" title="${escHtml(m.model)}">
                                            <span class="ttel-prov-ico">${providerIconHtml(m.provider)}</span>
                                            <span class="ttel-model-name">${escHtml(shortModelName(m.model))}</span>
                                            ${badges.join('')}
                                        </div>
                                    </td>
                                    <td class="num">
                                        <div>${m.runs}</div>
                                        <div class="ttel-sub">${m.completed} ok${m.stopped ? ` · ${m.stopped} stp` : ''}</div>
                                    </td>
                                    <td class="num">
                                        <div>${escHtml(formatTelemetryMs(m.median_ms))}</div>
                                        <div class="ttel-sub">avg ${escHtml(formatTelemetryMs(m.avg_ms))}</div>
                                    </td>
                                    <td class="num">${m.tok_per_sec ? `${m.tok_per_sec}` : '—'}</td>
                                    <td class="num">
                                        <div>${m.tool_calls}</div>
                                        ${m.tool_errors ? `<div class="ttel-sub warn">${m.tool_errors} err</div>` : ''}
                                    </td>
                                    <td class="num">
                                        <div class="ttel-rate ${errCls}">${m.error_rate}%</div>
                                        <div class="ttel-sub">${m.retry_rate}% rty</div>
                                    </td>
                                    <td class="num">
                                        <div>${escHtml(formatCompactNum(m.total_tokens))}</div>
                                        <div class="ttel-sub">${escHtml(formatCompactNum(m.input_tokens))}/${escHtml(formatCompactNum(m.output_tokens))}</div>
                                    </td>
                                    <td class="num">
                                        <div>${escHtml(arenaTxt)}</div>
                                        ${(m.arena_wins || m.arena_losses) ? `<div class="ttel-sub">${m.win_rate}%</div>` : ''}
                                    </td>
                                </tr>`;
                        }).join('')}
                    </tbody>
                </table>
            </div>` : `<div class="tusage-empty">No model telemetry yet. Run a chat/Arena turn or click <b>Import Past</b> to scan saved threads.</div>`;

        body.innerHTML = `
            <div class="tusage-wrap">
                <div class="ttel-filters">
                    <select class="ttel-ws-select" id="ttel-ws-select" title="Filter telemetry by workspace">
                        <option value="" ${!telemetryState.project ? 'selected' : ''}>All Workspaces</option>
                        ${projects.map(p => `<option value="${escHtml(p)}" ${telemetryState.project.toLowerCase() === p.toLowerCase() ? 'selected' : ''}>${escHtml(p)}</option>`).join('')}
                    </select>
                    <div class="tusage-seg" role="tablist" aria-label="Time range">
                        ${['today', '7d', '30d', 'all'].map(r => `<button type="button" class="tusage-seg-btn ${telemetryState.range === r ? 'active' : ''}" data-tel-range="${r}">${r === 'today' ? 'Today' : (r === 'all' ? 'All' : r.toUpperCase())}</button>`).join('')}
                    </div>
                    <div class="ttel-filter-acts">
                        <button type="button" class="tusage-refresh-btn" id="ttel-backfill-btn" ${telemetryState.backfilling ? 'disabled' : ''} title="Scan saved chat histories across workspaces to populate speed, tools, error, and rough token stats">
                            <span>${telemetryState.backfilling ? 'Importing…' : 'Import Past'}</span>
                        </button>
                        <button type="button" class="tusage-refresh-btn ${telemetryState.loading ? 'spinning' : ''}" id="ttel-refresh-btn" ${telemetryState.loading ? 'disabled' : ''} title="Refresh telemetry">
                            ${RETRY_ICON_SVG}
                            <span>Refresh</span>
                        </button>
                    </div>
                </div>

                ${(!hasData && !telemetryState.loading) ? `
                    <div class="tusage-empty" style="padding:26px 16px;">
                        <div style="margin-bottom:10px;">No telemetry recorded${telemetryState.project ? ` for <b>${escHtml(telemetryState.project)}</b>` : ''} in this range yet.</div>
                        <button type="button" class="tusage-refresh-btn" id="ttel-empty-import-btn">Import Past Chats</button>
                    </div>
                ` : `
                    <div class="ttel-kpis">
                        <div class="tusage-kpi">
                            <div class="tusage-kpi-label"><span class="tusage-kpi-dot" style="background:#38bdf8;"></span>Turns</div>
                            <div class="tusage-kpi-value">${(totals.runs || 0).toLocaleString()}</div>
                            <div class="tusage-kpi-foot">${totals.completed || 0} ok · ${totals.errors || 0} err · ${totals.stopped || 0} stp</div>
                        </div>
                        <div class="tusage-kpi">
                            <div class="tusage-kpi-label"><span class="tusage-kpi-dot" style="background:#34d399;"></span>Fastest</div>
                            <div class="tusage-kpi-value compact" title="${escHtml(fastObj?.model || '')}">${fastObj ? escHtml(shortModelName(fastObj.model)) : '—'}</div>
                            <div class="tusage-kpi-foot">${fastObj ? `med ${escHtml(formatTelemetryMs(fastObj.median_ms))}${fastObj.tok_per_sec ? ` · ${fastObj.tok_per_sec} t/s` : ''}` : `avg ${escHtml(formatTelemetryMs(totals.avg_ms))}`}</div>
                        </div>
                        <div class="tusage-kpi">
                            <div class="tusage-kpi-label"><span class="tusage-kpi-dot" style="background:#a78bfa;"></span>Most Reliable</div>
                            <div class="tusage-kpi-value compact" title="${escHtml(relObj?.model || '')}">${relObj ? escHtml(shortModelName(relObj.model)) : '—'}</div>
                            <div class="tusage-kpi-foot">${relObj ? `${(100 - relObj.error_rate).toFixed(1)}% ok · ${relObj.retry_rate}% rty` : `${totals.error_rate || 0}% err`}</div>
                        </div>
                        <div class="tusage-kpi">
                            <div class="tusage-kpi-label"><span class="tusage-kpi-dot" style="background:#22d3ee;"></span>Rough Tokens</div>
                            <div class="tusage-kpi-value">${escHtml(formatCompactNum(totals.total_tokens || 0))}</div>
                            <div class="tusage-kpi-foot">in ${escHtml(formatCompactNum(totals.input_tokens || 0))} · out ${escHtml(formatCompactNum(totals.output_tokens || 0))}</div>
                        </div>
                        <div class="tusage-kpi">
                            <div class="tusage-kpi-label"><span class="tusage-kpi-dot" style="background:#f472b6;"></span>Tool Calls</div>
                            <div class="tusage-kpi-value">${(totals.tool_calls || 0).toLocaleString()}</div>
                            <div class="tusage-kpi-foot">${totals.tool_errors || 0} failed · ${totals.retries || 0} retries</div>
                        </div>
                        <div class="tusage-kpi">
                            <div class="tusage-kpi-label"><span class="tusage-kpi-dot" style="background:#fbbf24;"></span>Arena Leader</div>
                            <div class="tusage-kpi-value compact" title="${escHtml(arenaLeader?.model || '')}">${arenaLeader ? escHtml(shortModelName(arenaLeader.model)) : '—'}</div>
                            <div class="tusage-kpi-foot">${arenaLeader ? `${arenaLeader.arena_wins}W / ${arenaLeader.arena_losses}L (${arenaLeader.win_rate}%)` : `${totals.arena_matches || 0} matches`}</div>
                        </div>
                    </div>

                    <div class="tusage-section">
                        <div class="tusage-section-head">
                            <span class="tusage-section-title">Providers</span>
                            <div class="tusage-seg" role="tablist" aria-label="Provider metric">
                                ${[
                                    ['runs', 'Runs'],
                                    ['speed', 'Speed'],
                                    ['tokens', 'Tokens'],
                                    ['tools', 'Tools'],
                                    ['errors', 'Err%'],
                                ].map(([k, lbl]) => `<button type="button" class="tusage-seg-btn ${pMetric === k ? 'active' : ''}" data-tel-pmetric="${k}">${lbl}</button>`).join('')}
                            </div>
                        </div>
                        ${provBarsHtml}
                    </div>

                    <div class="tusage-section">
                        <div class="tusage-section-head">
                            <span class="tusage-section-title">Model Leaderboard</span>
                            <span class="tusage-bar-secondary">${modelsRaw.length} model${modelsRaw.length === 1 ? '' : 's'} · click header to sort</span>
                        </div>
                        ${tableHtml}
                    </div>
                `}
            </div>`;

        body.querySelector('#ttel-ws-select')?.addEventListener('change', (e) => {
            telemetryState.project = e.target.value;
            loadTelemetry(true);
        });
        body.querySelectorAll('[data-tel-range]').forEach(btn => {
            btn.addEventListener('click', () => {
                telemetryState.range = btn.dataset.telRange;
                loadTelemetry(true);
            });
        });
        body.querySelectorAll('[data-tel-pmetric]').forEach(btn => {
            btn.addEventListener('click', () => {
                telemetryState.provMetric = btn.dataset.telPmetric;
                renderTelemetryTabBody();
            });
        });
        body.querySelectorAll('[data-tel-sort]').forEach(th => {
            th.addEventListener('click', () => {
                const col = th.dataset.telSort;
                if (telemetryState.sortCol === col) {
                    telemetryState.sortDir = telemetryState.sortDir === 'desc' ? 'asc' : 'desc';
                } else {
                    telemetryState.sortCol = col;
                    telemetryState.sortDir = (col === 'median_ms' || col === 'avg_ms' || col === 'model') ? 'asc' : 'desc';
                }
                renderTelemetryTabBody();
            });
        });
        body.querySelector('#ttel-refresh-btn')?.addEventListener('click', () => loadTelemetry(true));
        body.querySelector('#ttel-backfill-btn')?.addEventListener('click', backfillTelemetryFromChats);
        body.querySelector('#ttel-empty-import-btn')?.addEventListener('click', backfillTelemetryFromChats);
    }

    function renderContextTabBody(modal) {
        const body = $('tchat-usage-body');
        if (!body) return;

        const chat = state.activeChat;
        const tokens = Number(chat?.context_tokens || 0);
        const budget = state.contextBudget || 128000;
        const pct = Math.min(100, Math.round((tokens / Math.max(1, budget)) * 100));
        const remaining = Math.max(0, budget - tokens);

        const statusColor = pct < 50 ? '#10b981' : (pct < 75 ? '#f59e0b' : (pct < 90 ? '#f97316' : '#ef4444'));
        const prov = providerForModelId(chat?.model || state.selectedModel);
        const sid = prov === 'kiro'
            ? (chat?.kiro_session_id || '')
            : (prov === 'codex' ? (chat?.codex_thread_id || '') : (prov === 'pi' ? (chat?.pi_session_id || '') : ''));
        const hasNative = (prov === 'kiro' || prov === 'codex' || prov === 'pi');

        body.innerHTML = `
            <div style="display:flex;flex-direction:column;gap:14px;">
                <div style="display:flex;align-items:center;justify-content:space-between;padding:12px;background:rgba(0,0,0,0.3);border-radius:8px;border-left:3px solid ${statusColor};">
                    <div>
                        <div style="font-size:0.75rem;color:var(--text-secondary);margin-bottom:4px;">Context Usage</div>
                        <div style="font-size:1.5rem;font-weight:600;color:${statusColor};">${pct}%</div>
                    </div>
                    <div style="text-align:right;">
                        <div style="font-size:0.75rem;color:var(--text-secondary);margin-bottom:4px;">Tokens Used</div>
                        <div style="font-size:1.1rem;font-weight:500;">${tokens.toLocaleString()}</div>
                    </div>
                </div>

                <div style="background:rgba(0,0,0,0.2);border-radius:8px;padding:12px;">
                    <div style="display:flex;justify-content:space-between;margin-bottom:8px;font-size:0.8rem;">
                        <span style="color:var(--text-secondary);">Context Budget</span>
                        <span style="color:var(--text-primary);font-weight:500;">${budget.toLocaleString()} tokens</span>
                    </div>
                    <div style="width:100%;height:8px;background:rgba(255,255,255,0.1);border-radius:4px;overflow:hidden;">
                        <div style="height:100%;background:linear-gradient(90deg, ${statusColor}, ${statusColor}99);width:${pct}%;transition:width 0.3s ease;"></div>
                    </div>
                    <div style="display:flex;justify-content:space-between;margin-top:8px;font-size:0.8rem;">
                        <span style="color:var(--text-secondary);">Remaining</span>
                        <span style="color:var(--text-primary);font-weight:500;">${remaining.toLocaleString()} tokens</span>
                    </div>
                </div>

                <div class="tchat-ctx-session-card">
                    <div class="tchat-ctx-session-head">
                        <span class="tchat-ctx-session-title">Provider Session &amp; Context Recovery</span>
                        <span class="tchat-ctx-session-badge">${escHtml(cap(prov))}</span>
                    </div>
                    <div class="tchat-ctx-session-info">
                        ${hasNative
                            ? (sid
                                ? `Active native session: <code>${escHtml(sid)}</code>. If the agent seems to have lost memory, reset or re-sync below to re-inject prior messages.`
                                : `No active native ${cap(prov)} session yet — your next message will automatically re-inject prior conversation history.`)
                            : `Stateless turn history is sent on every message for ${cap(prov)}.`}
                    </div>
                    ${chat ? `
                        <div class="tchat-ctx-session-acts">
                            ${hasNative ? `<button type="button" class="tchat-cp-btn" id="tchat-ctx-reset-session-btn" title="Clear native session ID so the next message starts fresh with full conversation history">Reset Native Session</button>` : ''}
                            <button type="button" class="tchat-cp-btn redo" id="tchat-ctx-resync-now-btn" title="${hasNative ? 'Reset native session and immediately send a context catch-up turn' : 'Rebuild conversation context briefing and send a catch-up turn'}">Re-sync Context Now</button>
                            <button type="button" class="tchat-cp-btn" id="tchat-ctx-summ-btn" title="Condense conversation into a summary">Summarize (/summ)</button>
                        </div>` : ''}
                </div>

                <div style="background:rgba(59,130,246,0.1);border:1px solid rgba(59,130,246,0.3);border-radius:8px;padding:10px;font-size:0.75rem;color:var(--text-secondary);">
                    <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
                        <span style="font-weight:600;color:#3b82f6;">About Context Window</span>
                    </div>
                    <p style="margin:0;line-height:1.5;">The context window is the amount of text (measured in tokens) that the AI model can process at once. When context usage is high, consider summarizing older messages to free up space.</p>
                </div>
            </div>
        `;

        body.querySelector('#tchat-ctx-reset-session-btn')?.addEventListener('click', async () => {
            if (!state.project || !state.activeChat) return;
            await patchActiveChat({ reset_provider_session: true, kiro_session_id: '', codex_thread_id: '', pi_session_id: '' });
            modal?.classList.remove('show');
            showChatToast('Native session reset — next message will re-inject conversation history');
        });
        body.querySelector('#tchat-ctx-resync-now-btn')?.addEventListener('click', async () => {
            modal?.classList.remove('show');
            if (!state.project || !state.activeChat || isActiveChatStreaming()) return;
            await sendMessage({
                queuedSend: true,
                forceReseed: true,
                text: 'Briefly review the conversation context above so we are back in sync, and reply with a 1-line confirmation of what we were working on.',
                segments: [],
                attachments: [],
                referencedFiles: [],
                skills: [],
                referencedThreads: [],
                referencedElements: [],
            });
        });
        body.querySelector('#tchat-ctx-summ-btn')?.addEventListener('click', async () => {
            modal?.classList.remove('show');
            await summarizeActiveChat();
        });
    }

    async function paintActiveUsageModalTab() {
        const modal = $('tchat-usage-modal');
        if (!modal) return;
        const dialog = modal.querySelector(':scope > div');
        const tabs = ensureUsageModalTabs(modal);
        tabs?.querySelectorAll('[data-usage-tab]').forEach(btn => {
            const act = btn.dataset.usageTab === usageActiveTab;
            btn.classList.toggle('active', act);
            btn.setAttribute('aria-selected', act ? 'true' : 'false');
        });
        dialog?.classList.toggle('tusage-wide', usageActiveTab === 'telemetry');
        if (usageActiveTab === 'telemetry') {
            renderTelemetryTabBody();
            await loadTelemetry(false);
        } else if (usageActiveTab === 'context') {
            renderContextTabBody(modal);
        } else {
            usageMetricMode = null;
            renderUsageModalBody(state.usage);
        }
    }

    async function openUsageModal() {
        const modal = $('tchat-usage-modal');
        if (!modal) return;
        ensureUsageModalTabs(modal);
        modal.classList.add('show');
        if (usageActiveTab === 'telemetry' || usageActiveTab === 'context') {
            await paintActiveUsageModalTab();
        } else {
            await loadUsage();
            await paintActiveUsageModalTab();
        }
    }

    function openContextDetailsModal() {
        usageActiveTab = 'context';
        try { localStorage.setItem('tui-usage-modal-tab', 'context'); } catch (_) {}
        openUsageModal();
    }

    // ------------------------------------------------------------------
    // Wire DOM events on load
    // ------------------------------------------------------------------

    // ------------------------------------------------------------------
    // Running Agents Switcher (cross-workspace live visibility & quick jump)
    // ------------------------------------------------------------------

    function isRunAlreadyCompletedInActiveChat(run) {
        if (!run || !state.activeChat || !state.project) return false;
        if (String(run.project || '').toLowerCase() !== String(state.project).toLowerCase()) return false;
        if (run.chat_id !== state.activeChat.id) return false;
        if (getActiveRun(run.project, run.chat_id)) return false;
        if (!run.assistant_id) return false;
        const msg = (state.activeChat.messages || []).find(m => m && m.id === run.assistant_id);
        return Boolean(msg && msg.finished_at && !msg.in_progress);
    }

    function getMergedRunningAgents() {
        const byKey = new Map();
        for (const r of (state.serverRuns || [])) {
            if (!r || !r.project || !r.chat_id) continue;
            if (isRunAlreadyCompletedInActiveChat(r)) continue;
            const key = `${String(r.project).toLowerCase()}::${r.chat_id}`;
            byKey.set(key, {
                run_id: r.run_id || '',
                project: r.project,
                chat_id: r.chat_id,
                assistant_id: r.assistant_id || '',
                title: r.title || 'New chat',
                model: r.model || '',
                provider: r.provider || providerForModelId(r.model),
                status_text: r.status_text || 'Running…',
                startedAtMs: r.started_at ? Math.round(r.started_at * 1000) : 0,
                waiting_approval: Boolean(r.waiting_approval),
                approval_count: Number(r.approval_count) || 0,
            });
        }
        for (const local of state.activeRuns.values()) {
            if (!local || !local.project || !local.chatId) continue;
            const key = `${String(local.project).toLowerCase()}::${local.chatId}`;
            const existing = byKey.get(key);
            const hasLocalApproval = Boolean((local.liveAssistant?.tool_calls || []).some(tc => tc && tc.status === 'waiting_approval'));
            const localStatus = String(local.liveAssistant?.status_text || '').trim();
            const merged = {
                run_id: local.runId || existing?.run_id || '',
                project: local.project,
                chat_id: local.chatId,
                assistant_id: local.assistantId || local.liveAssistant?.id || existing?.assistant_id || '',
                title: local.title || existing?.title || 'New chat',
                model: local.model || local.liveAssistant?.model || existing?.model || '',
                provider: local.provider || local.liveAssistant?.provider || existing?.provider || providerForModelId(local.model || ''),
                status_text: localStatus || existing?.status_text || 'Running…',
                startedAtMs: existing?.startedAtMs || local.startedAtMs || Date.now(),
                waiting_approval: Boolean(existing?.waiting_approval || hasLocalApproval),
                approval_count: Math.max(Number(existing?.approval_count) || 0, hasLocalApproval ? 1 : 0),
            };
            byKey.set(key, merged);
        }
        const list = [...byKey.values()];
        list.sort((a, b) => {
            if (a.waiting_approval !== b.waiting_approval) return a.waiting_approval ? -1 : 1;
            return (a.startedAtMs || 0) - (b.startedAtMs || 0);
        });
        return list;
    }

    function recordLocalFinishedRun(runState, liveAssistant) {
        if (!runState || !runState.project || !runState.chatId) return;
        const status = liveAssistant?.error
            ? 'error'
            : ((runState.stopping || liveAssistant?.stopped) ? 'stopped' : 'completed');
        const label = status === 'completed' ? 'Completed' : (status === 'stopped' ? 'Stopped' : 'Failed');
        const runId = runState.runId || '';
        const elapsedMs = (typeof liveAssistant?.elapsed_ms === 'number' && liveAssistant.elapsed_ms > 0)
            ? liveAssistant.elapsed_ms
            : (runState.startedAtMs ? Math.max(0, Date.now() - runState.startedAtMs) : 0);
        const entry = {
            run_id: runId || `local_${Date.now()}_${runState.chatId}`,
            project: runState.project,
            chat_id: runState.chatId,
            assistant_id: liveAssistant?.id || runState.assistantId || '',
            title: runState.title || 'New chat',
            model: liveAssistant?.model || runState.model || '',
            provider: liveAssistant?.provider || runState.provider || providerForModelId(runState.model || ''),
            status,
            status_text: label,
            elapsed_ms: Math.round(elapsedMs),
            finished_at: Date.now() / 1000,
            error: String(liveAssistant?.error || '').slice(0, 200),
            _localPending: !runId,
        };
        const entryProj = String(entry.project).toLowerCase();
        const list = (state.recentRuns || []).filter(r => {
            if (!r) return false;
            if (runId && r.run_id === runId) return false;
            if (String(r.project || '').toLowerCase() === entryProj && r.chat_id === entry.chat_id) return false;
            return true;
        });
        list.unshift(entry);
        state.recentRuns = list;
    }

    async function dismissRecentRun(runId, ev) {
        if (ev) ev.stopPropagation();
        if (!runId) return;
        _runningPollSeq += 1;
        state.recentRuns = (state.recentRuns || []).filter(r => r && r.run_id !== runId);
        updateRunningAgentsUI();
        if (state.open && state.project) renderThreadList();
        if (String(runId).startsWith('local_')) return;
        try {
            const res = await fetch(`/api/chat/runs/recent/${encodeURIComponent(runId)}`, { method: 'DELETE' });
            if (res.ok) {
                const data = await res.json();
                if (Array.isArray(data.recent)) {
                    state.recentRuns = data.recent;
                    updateRunningAgentsUI();
                    if (state.open && state.project) renderThreadList();
                }
            }
        } catch (_) {}
    }

    async function clearRecentRuns() {
        _runningPollSeq += 1;
        state.recentRuns = [];
        updateRunningAgentsUI();
        if (state.open && state.project) renderThreadList();
        try {
            await fetch('/api/chat/runs/clear-recent', { method: 'POST' });
        } catch (_) {}
    }

    function initRunningAgentsUI() {
        const topActions = document.querySelector('.tchat-topbar-actions');
        if (topActions && !$('tchat-running-btn')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'tchat-running-btn';
            btn.className = 'tchat-running-btn';
            btn.hidden = true;
            btn.title = 'View & jump to running AI agents across workspaces';
            btn.setAttribute('aria-label', 'Running AI agents');
            btn.setAttribute('aria-expanded', 'false');
            btn.innerHTML = `<span class="tchat-running-dot" aria-hidden="true"></span><span id="tchat-running-btn-label">0 running</span>`;
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleRunningAgentsPopover(btn);
            });
            const otherChangesBar = $('tchat-other-changes-bar');
            if (otherChangesBar && otherChangesBar.parentElement === topActions) {
                topActions.insertBefore(btn, otherChangesBar.nextSibling);
            } else {
                topActions.insertBefore(btn, topActions.firstChild);
            }
        }

        if (!$('tchat-running-float-btn')) {
            const floatBtn = document.createElement('button');
            floatBtn.type = 'button';
            floatBtn.id = 'tchat-running-float-btn';
            floatBtn.className = 'tchat-running-float-btn';
            floatBtn.hidden = true;
            floatBtn.title = 'View & jump to running AI agents across workspaces';
            floatBtn.setAttribute('aria-label', 'Running AI agents');
            floatBtn.setAttribute('aria-expanded', 'false');
            floatBtn.innerHTML = `<span class="tchat-running-dot" aria-hidden="true"></span><span id="tchat-running-float-label">0 running</span>`;
            floatBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleRunningAgentsPopover(floatBtn);
            });
            document.body.appendChild(floatBtn);
        }

        if (!$('tchat-running-popover')) {
            const pop = document.createElement('div');
            pop.id = 'tchat-running-popover';
            pop.className = 'tchat-running-popover';
            pop.setAttribute('role', 'dialog');
            pop.setAttribute('aria-label', 'Running AI agents');
            document.body.appendChild(pop);
        }

        updateRunningAgentsUI();
        pollRunningAgents();
    }

    let _runningPopoverAnchor = null;

    function closeRunningAgentsPopover() {
        state.runningPopoverOpen = false;
        _runningPopoverAnchor = null;
        const pop = $('tchat-running-popover');
        if (pop) pop.classList.remove('show');
        $('tchat-running-btn')?.setAttribute('aria-expanded', 'false');
        $('tchat-running-float-btn')?.setAttribute('aria-expanded', 'false');
    }

    function positionRunningAgentsPopover(anchor) {
        const pop = $('tchat-running-popover');
        if (!pop || !anchor) return;
        const r = anchor.getBoundingClientRect();
        pop.classList.add('show');
        const pw = pop.offsetWidth || 360;
        const ph = pop.offsetHeight || 180;
        const left = Math.min(window.innerWidth - pw - 12, Math.max(12, r.right - pw));
        let top;
        if (r.top > window.innerHeight / 2) {
            top = Math.max(12, r.top - ph - 8);
        } else {
            top = Math.min(window.innerHeight - ph - 12, Math.max(12, r.bottom + 8));
        }
        pop.style.left = left + 'px';
        pop.style.top = top + 'px';
    }

    function toggleRunningAgentsPopover(anchor) {
        if (state.runningPopoverOpen && _runningPopoverAnchor === anchor) {
            closeRunningAgentsPopover();
            return;
        }
        closeDropdown();
        closeThreadContextMenu();
        state.runningPopoverOpen = true;
        _runningPopoverAnchor = anchor;
        anchor?.setAttribute('aria-expanded', 'true');
        renderRunningAgentsPopover();
        positionRunningAgentsPopover(anchor);
        pollRunningAgents();
    }

    function renderRunningAgentsPopover() {
        const pop = $('tchat-running-popover');
        if (!pop) return;
        const runs = getMergedRunningAgents();
        const activeKeys = new Set(runs.map(r => `${String(r.project).toLowerCase()}::${r.chat_id}`));
        const recent = (state.recentRuns || []).filter(r => r && r.chat_id && !activeKeys.has(`${String(r.project).toLowerCase()}::${r.chat_id}`));
        const stopIcon = `<svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>`;
        const statusIcon = (st) => {
            if (st === 'completed') return CHECK_ICON_SVG;
            if (st === 'error') return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>`;
            return stopIcon;
        };
        const isCurrentChat = (r) => Boolean(
            state.open &&
            state.project &&
            state.activeChat &&
            state.project.toLowerCase() === String(r.project).toLowerCase() &&
            state.activeChat.id === r.chat_id
        );

        const activeHtml = runs.map((r, idx) => {
            const isCurrent = isCurrentChat(r);
            const elapsed = r.startedAtMs ? formatLiveElapsed(Math.max(0, Date.now() - r.startedAtMs)) : '';
            const statusLabel = r.waiting_approval
                ? `Approval required${r.approval_count > 1 ? ` (${r.approval_count})` : ''}`
                : (r.status_text || 'Running…');
            const wsInfo = _wsIconMap.get(String(r.project || '').toLowerCase());
            const wsIconPath = wsInfo?.iconPath || '';
            const wsIconHtml = wsIconPath 
                ? `<img src="/api/project/${encodeURIComponent(r.project)}/icon?path=${encodeURIComponent(wsIconPath)}" alt="" class="tchat-running-ws-icon" onerror="this.style.display='none'">` 
                : '';
            return `
                <div class="tchat-running-row ${isCurrent ? 'current' : ''} ${r.waiting_approval ? 'approval' : ''}" data-run-idx="${idx}" title="Jump to ${escHtml(r.project)} · ${escHtml(r.title)}">
                    <span class="tchat-running-row-icon">${providerIconHtml(r.provider)}</span>
                    <div class="tchat-running-row-body">
                        <div class="tchat-running-row-top">
                            <span class="tchat-running-row-title">${escHtml(r.title)}</span>
                            ${isCurrent ? '<span class="tchat-running-cur-dot" title="Current chat" aria-label="Current chat"></span>' : ''}
                        </div>
                        <div class="tchat-running-row-meta">
                            <span class="tchat-running-ws-pill" title="${escHtml(r.project)}">${wsIconHtml}${escHtml(r.project)}</span>
                            <span class="tchat-running-model" title="${escHtml(r.model)}">${escHtml(shortModelName(r.model))}</span>
                            <span class="tchat-running-elapsed" data-run-started-ms="${r.startedAtMs || 0}">${escHtml(elapsed)}</span>
                        </div>
                        <div class="tchat-running-row-status">${escHtml(statusLabel)}</div>
                    </div>
                    <button type="button" class="tchat-running-stop-btn" data-stop-run-idx="${idx}" title="Stop this agent" aria-label="Stop ${escHtml(r.title)}">${stopIcon}</button>
                </div>`;
        }).join('');

        const recentHtml = recent.length ? `
            <div class="tchat-running-section-head">
                <span>Completed (${recent.length})</span>
                <button type="button" class="tchat-running-clear-btn" id="tchat-running-clear-btn">Clear all</button>
            </div>
            ${recent.map((r, idx) => {
                const isCurrent = isCurrentChat(r);
                const st = r.status === 'error' ? 'error' : (r.status === 'stopped' ? 'stopped' : 'completed');
                const pillLabel = st === 'completed' ? 'Completed' : (st === 'stopped' ? 'Stopped' : 'Failed');
                const elapsed = Number(r.elapsed_ms) > 0 ? formatLiveElapsed(Number(r.elapsed_ms)) : '';
                const finClock = r.finished_at ? new Date(r.finished_at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
                const detail = st === 'error' && r.error ? r.error : finClock;
                const hasStatusLine = st !== 'completed';
                const timeMeta = [elapsed, !hasStatusLine ? finClock : ''].filter(Boolean).join(' · ');
                const wsInfo = _wsIconMap.get(String(r.project || '').toLowerCase());
                const wsIconPath = wsInfo?.iconPath || '';
                const wsIconHtml = wsIconPath 
                    ? `<img src="/api/project/${encodeURIComponent(r.project)}/icon?path=${encodeURIComponent(wsIconPath)}" alt="" class="tchat-running-ws-icon" onerror="this.style.display='none'">` 
                    : '';
                return `
                    <div class="tchat-running-row finished ${st} ${isCurrent ? 'current' : ''}" data-recent-idx="${idx}" title="Open ${escHtml(r.project)} · ${escHtml(r.title)}">
                        <span class="tchat-running-row-icon">${providerIconHtml(r.provider)}</span>
                        <div class="tchat-running-row-body">
                            <div class="tchat-running-row-top">
                                <span class="tchat-running-row-title">${escHtml(r.title)}</span>
                                ${isCurrent ? '<span class="tchat-running-cur-dot" title="Current chat" aria-label="Current chat"></span>' : ''}
                            </div>
                            <div class="tchat-running-row-meta">
                                <span class="tchat-running-ws-pill" title="${escHtml(r.project)}">${wsIconHtml}${escHtml(r.project)}</span>
                                <span class="tchat-running-model" title="${escHtml(r.model)}">${escHtml(shortModelName(r.model))}</span>
                                ${timeMeta ? `<span class="tchat-running-elapsed">${escHtml(timeMeta)}</span>` : ''}
                            </div>
                            ${hasStatusLine ? `
                            <div class="tchat-running-row-status">
                                <span class="tchat-running-status-pill ${st}">${statusIcon(st)}<span>${pillLabel}</span></span>
                                ${detail ? `<span class="tchat-running-fin-time" title="${escHtml(detail)}">${escHtml(detail)}</span>` : ''}
                            </div>` : ''}
                        </div>
                        <button type="button" class="tchat-running-ack-btn" data-pop-ack-id="${escHtml(r.run_id)}" title="Mark as checked &amp; remove" aria-label="Dismiss ${escHtml(r.title)}">${CHECK_ICON_SVG}</button>
                    </div>`;
            }).join('')}` : '';

        const bodyHtml = (activeHtml || recentHtml)
            ? activeHtml + recentHtml
            : `<div class="tchat-running-empty">No agents running right now.</div>`;

        const headBadge = runs.length > 0
            ? `<span class="tchat-running-pop-count">${runs.length}</span>`
            : (recent.length > 0 ? `<span class="tchat-running-pop-count done">${recent.length} done</span>` : `<span class="tchat-running-pop-count">0</span>`);

        pop.innerHTML = `
            <div class="tchat-running-pop-head">
                <span class="tchat-running-pop-title">Running Agents</span>
                ${headBadge}
                <button type="button" class="tchat-running-pop-close" id="tchat-running-pop-close" aria-label="Close">×</button>
            </div>
            <div class="tchat-running-pop-list">${bodyHtml}</div>`;

        pop.querySelector('#tchat-running-pop-close')?.addEventListener('click', (e) => {
            e.stopPropagation();
            closeRunningAgentsPopover();
        });
        pop.querySelector('#tchat-running-clear-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            clearRecentRuns();
        });
        pop.querySelectorAll('[data-stop-run-idx]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const run = runs[Number(btn.dataset.stopRunIdx)];
                stopRunningAgentFromList(run, e);
            });
        });
        pop.querySelectorAll('[data-pop-ack-id]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                dismissRecentRun(btn.dataset.popAckId, e);
            });
        });
        pop.querySelectorAll('[data-run-idx]').forEach(row => {
            row.addEventListener('click', (e) => {
                if (e.target.closest('[data-stop-run-idx]')) return;
                const run = runs[Number(row.dataset.runIdx)];
                if (run) jumpToRunningChat(run.project, run.chat_id);
            });
        });
        pop.querySelectorAll('[data-recent-idx]').forEach(row => {
            row.addEventListener('click', (e) => {
                if (e.target.closest('[data-pop-ack-id]')) return;
                const run = recent[Number(row.dataset.recentIdx)];
                if (run) jumpToRunningChat(run.project, run.chat_id);
            });
        });
    }

    function updateRunningAgentsUI() {
        loadWorkspaceIconMap().catch(() => {});
        const runs = getMergedRunningAgents();
        const activeKeys = new Set(runs.map(r => `${String(r.project).toLowerCase()}::${r.chat_id}`));
        const recent = (state.recentRuns || []).filter(r => r && r.chat_id && !activeKeys.has(`${String(r.project).toLowerCase()}::${r.chat_id}`));
        const count = runs.length;
        const recentCount = recent.length;
        const approvalCount = runs.filter(r => r.waiting_approval).length;
        const allDoneView = count === 0 && recentCount > 0;
        let labelText = '0 running';
        if (count > 0) {
            const parts = [`${count} running`];
            if (approvalCount > 0) parts.push(`${approvalCount} approval`);
            if (recentCount > 0) parts.push(`${recentCount} done`);
            labelText = parts.join(' · ');
        } else if (recentCount > 0) {
            labelText = `${recentCount} done`;
        }

        const topBtn = $('tchat-running-btn');
        const topLabel = $('tchat-running-btn-label');
        if (topBtn) {
            topBtn.hidden = count === 0 && recentCount === 0;
            topBtn.classList.toggle('has-approval', approvalCount > 0);
            topBtn.classList.toggle('all-done', allDoneView);
        }
        if (topLabel) topLabel.textContent = labelText;

        const floatBtn = $('tchat-running-float-btn');
        const floatLabel = $('tchat-running-float-label');
        if (floatBtn) {
            floatBtn.hidden = (count === 0 && recentCount === 0) || state.open;
            floatBtn.classList.toggle('has-approval', approvalCount > 0);
            floatBtn.classList.toggle('all-done', allDoneView);
        }
        if (floatLabel) floatLabel.textContent = labelText;

        if (count > 0) ensureLiveElapsedTimer();

        if (state.runningPopoverOpen) {
            renderRunningAgentsPopover();
            const activeAnchor = (state.open ? topBtn : floatBtn) || _runningPopoverAnchor;
            if (activeAnchor && !activeAnchor.hidden) {
                _runningPopoverAnchor = activeAnchor;
                positionRunningAgentsPopover(activeAnchor);
            } else if (count === 0 && recentCount === 0) {
                closeRunningAgentsPopover();
            }
        }

        // Sync active project's chat list running flags with live server state so finished
        // threads never keep a stale spinner in the sidebar.
        const currentProjKey = String(state.project || '').toLowerCase();
        const projRunIds = new Set(
            runs.filter(r => String(r.project || '').toLowerCase() === currentProjKey).map(r => r.chat_id)
        );
        if (state.hasPolledRuns) {
            (state.chats || []).forEach(c => {
                c.is_running = projRunIds.has(c.id);
            });
        }
        const activePart = runs
            .filter(r => String(r.project || '').toLowerCase() === currentProjKey)
            .map(r => `A:${r.chat_id}:${r.waiting_approval ? 1 : 0}`);
        const recentPart = recent
            .filter(r => String(r.project || '').toLowerCase() === currentProjKey)
            .map(r => `R:${r.chat_id}:${r.run_id}:${r.status || 'completed'}`);
        const nextIdsKey = [...activePart, ...recentPart].sort().join('|');
        if (nextIdsKey !== state.lastRunningIdsKey) {
            if (state.open && state.project) {
                if (areRendersSuppressed()) {
                    setTimeout(() => {
                        if (state.open && state.project) updateRunningAgentsUI();
                    }, 350);
                } else {
                    state.lastRunningIdsKey = nextIdsKey;
                    renderThreadList();
                }
            } else {
                state.lastRunningIdsKey = nextIdsKey;
            }
        }
    }

    async function jumpToRunningChat(targetProject, targetChatId) {
        closeRunningAgentsPopover();
        if (!targetProject || !targetChatId) return;
        try { localStorage.setItem('tui-chat-last-' + targetProject, targetChatId); } catch (_) {}
        const currentProj = activeProjectName();
        const sameProject = currentProj && currentProj.toLowerCase() === targetProject.toLowerCase();
        if (sameProject) {
            if (!state.open) {
                await window.toggleTUIChatView(true);
            }
            if (!state.project || state.project.toLowerCase() !== targetProject.toLowerCase()) {
                await syncChatProject(targetProject);
            } else if (state.activeChat?.id !== targetChatId) {
                await openChatThread(targetChatId);
            }
            return;
        }
        state.open = true;
        try { localStorage.setItem('tui-chat-open', '1'); } catch (_) {}
        applyViewVisibility();
        await ensureBootstrapLoaded();
        if (typeof selectProject === 'function') {
            selectProject(targetProject);
        } else {
            await syncChatProject(targetProject);
        }
    }

    async function stopRunningAgentFromList(run, ev) {
        if (ev) ev.stopPropagation();
        if (!run) return;
        const localRun = getActiveRun(run.project, run.chat_id);
        if (localRun) {
            await stopActiveRun(run.project, run.chat_id);
        } else {
            fetch('/api/chat/stop', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ run_id: run.run_id || '', project: run.project, chat_id: run.chat_id }),
            }).catch(() => {});
        }
        state.serverRuns = (state.serverRuns || []).filter(
            r => !(String(r.project).toLowerCase() === String(run.project).toLowerCase() && r.chat_id === run.chat_id)
        );
        updateRunningAgentsUI();
        pollRunningAgents(true);
    }

    let _runningPollInFlight = false;
    let _runningPollQueued = false;
    let _runningPollSeq = 0;
    function scheduleRunningAgentsPoll() {
        clearTimeout(state.runningPollTimer);
        const hasRuns = getMergedRunningAgents().length > 0;
        const delay = state.runningPopoverOpen ? 1000 : (hasRuns ? 1200 : 5000);
        state.runningPollTimer = setTimeout(pollRunningAgents, delay);
    }

    async function pollRunningAgents(force = false) {
        if (_runningPollInFlight) {
            if (force) _runningPollQueued = true;
            return;
        }
        if (document.hidden && !force) {
            scheduleRunningAgentsPoll();
            return;
        }
        _runningPollInFlight = true;
        _runningPollQueued = false;
        const seq = ++_runningPollSeq;
        const ac = new AbortController();
        const timeoutId = setTimeout(() => ac.abort(), 8000);
        try {
            const res = await fetch('/api/chat/runs', { cache: 'no-store', signal: ac.signal });
            if (res.ok && seq === _runningPollSeq) {
                const data = await res.json();
                state.hasPolledRuns = true;
                if (Array.isArray(data.runs)) state.serverRuns = data.runs;
                if (Array.isArray(data.recent)) state.recentRuns = data.recent;
                updateRunningAgentsUI();
            }
        } catch (_) {
        } finally {
            clearTimeout(timeoutId);
            _runningPollInFlight = false;
            if (_runningPollQueued) {
                _runningPollQueued = false;
                pollRunningAgents(true);
            } else {
                scheduleRunningAgentsPoll();
            }
        }
    }

    function initChatFolderButton() {
        const footerLeft = document.querySelector('.tchat-footer-left');
        if (!footerLeft || $('tchat-open-chats-folder-btn')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'tchat-open-chats-folder-btn';
        btn.className = 'tchat-icon-ctrl';
        btn.title = 'Open chat conversation folder';
        btn.setAttribute('aria-label', 'Open chat conversation folder');
        btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;
        btn.addEventListener('click', async () => {
            if (!state.project) {
                showChatToast('Select a workspace first');
                return;
            }
            try {
                const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/open-chats-folder`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ chat_id: state.activeChat?.id || '' }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || 'Could not open conversation folder');
            } catch (err) {
                showChatToast(err.message || 'Could not open conversation folder');
            }
        });
        const attachBtn = $('tchat-attach-btn');
        if (attachBtn && attachBtn.parentNode === footerLeft) {
            footerLeft.insertBefore(btn, attachBtn.nextSibling);
        } else {
            footerLeft.appendChild(btn);
        }
        initChatSnippetsButton();
        initTerminalGrabButton();

        const modelBtn = $('tchat-model-btn');
        if (modelBtn && modelBtn.parentNode && !$('tchat-ollama-eject-btn')) {
            const ejectBtn = document.createElement('button');
            ejectBtn.type = 'button';
            ejectBtn.id = 'tchat-ollama-eject-btn';
            ejectBtn.className = 'tchat-ollama-eject-btn';
            ejectBtn.hidden = true;
            ejectBtn.title = 'Eject Ollama model from memory';
            ejectBtn.setAttribute('aria-label', 'Eject Ollama model from memory');
            ejectBtn.innerHTML = EJECT_ICON_SVG;
            ejectBtn.addEventListener('click', (e) => {
                const selectedModel = state.activeChat?.model || state.selectedModel || '';
                if (providerForModelId(selectedModel) === 'ollama') {
                    ejectOllamaModel(selectedModel, e);
                }
            });
            modelBtn.parentNode.insertBefore(ejectBtn, modelBtn.nextSibling);
            syncComposerEjectButton();

            if (!$('tchat-live-voice-btn')) {
                const voiceBtn = document.createElement('button');
                voiceBtn.type = 'button';
                voiceBtn.id = 'tchat-live-voice-btn';
                voiceBtn.className = 'tchat-live-voice-btn';
                voiceBtn.hidden = true;
                voiceBtn.addEventListener('click', () => {
                    const order = ['mute', 'speak', 'text'];
                    const curIdx = order.indexOf(state.liveVoiceMode);
                    const nextMode = order[(curIdx + 1) % order.length];
                    state.liveVoiceMode = nextMode;
                    state.liveVoiceOn = nextMode === 'speak';
                    try {
                        localStorage.setItem('tui-chat-live-voice-mode', nextMode);
                        localStorage.setItem('tui-chat-live-voice', state.liveVoiceOn ? '1' : '0');
                    } catch (_) {}
                    if (nextMode !== 'speak') stopLiveAudioPlayback();
                    syncLiveVoiceButton();
                });
                modelBtn.parentNode.insertBefore(voiceBtn, ejectBtn.nextSibling);
                syncLiveVoiceButton();
            }
        }
        initQuotaUI();
    }

    function activeQuotaProvider() {
        const selectedModel = state.activeChat?.model || state.selectedModel || '';
        const directProv = providerForModelId(selectedModel);
        if (directProv === 'codex' || directProv === 'kiro') return directProv;
        if (state.orchestrateEnabled) {
            const prev = resolveOrchestratePreview();
            if (prev.implProvider === 'codex' || prev.scoutProvider === 'codex' || prev.reviewProvider === 'codex') return 'codex';
            if (prev.implProvider === 'kiro' || prev.scoutProvider === 'kiro' || prev.reviewProvider === 'kiro') return 'kiro';
        }
        return '';
    }

    function formatQuotaResetEta(val) {
        if (!val) return '';
        if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) return `Resets ${val}`;
        const ts = typeof val === 'number' ? val : Number(val);
        if (!Number.isFinite(ts) || ts <= 0) return '';
        const diffSec = Math.max(0, Math.round(ts - Date.now() / 1000));
        if (diffSec < 60) return 'Resets <1m';
        const mins = Math.floor(diffSec / 60);
        if (mins < 60) return `Resets in ${mins}m`;
        const hrs = Math.floor(mins / 60);
        if (hrs < 48) return `Resets in ${hrs}h ${mins % 60}m`;
        return `Resets in ${Math.floor(hrs / 24)}d ${hrs % 24}h`;
    }

    async function loadAccountQuotas(force = false, onlyProvider = '') {
        if (state.quota.loading && !force) return;
        state.quota.loading = true;
        if (state.quota.popoverOpen) renderQuotaPopover();
        try {
            const qs = new URLSearchParams();
            if (onlyProvider) qs.set('provider', onlyProvider);
            if (force) qs.set('refresh', '1');
            const externalCodex = (() => {
                try { return (typeof getSelectedCodexUsageAccount === 'function') ? (getSelectedCodexUsageAccount() || '') : ''; }
                catch (_) { return ''; }
            })();
            if (externalCodex) qs.set('codexAccountId', externalCodex);
            const res = await fetch('/api/chat/accounts/quota?' + qs.toString(), { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            if (data.codex) state.quota.codex = data.codex;
            if (data.kiro) state.quota.kiro = data.kiro;
            state.quota.lastFetchedAt = Date.now();
            renderQuotaIndicator();
            if (state.quota.popoverOpen) renderQuotaPopover();
        } catch (_) {
        } finally {
            state.quota.loading = false;
            if (state.quota.popoverOpen) renderQuotaPopover();
        }
    }

    async function selectProviderAccount(provider, accountId) {
        try {
            const res = await fetch('/api/chat/accounts/select', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    provider,
                    account_id: accountId,
                    project: state.project || '',
                    chat_id: state.activeChat?.id || '',
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not switch account');
            if (provider === 'codex' && data.quota) {
                state.quota.codex = data.quota;
                try {
                    if (typeof setSelectedCodexUsageAccount === 'function') {
                        setSelectedCodexUsageAccount(accountId || '');
                    }
                } catch (_) {}
            } else if (provider === 'kiro' && data.quota) {
                state.quota.kiro = data.quota;
            }
            if (data.chat && state.activeChat?.id === data.chat.id) {
                state.activeChat = data.chat;
            }
            state.quota.dismissedWarnKey = '';
            renderQuotaIndicator();
            if (state.quota.popoverOpen) renderQuotaPopover();
            const label = data.quota?.active_name || accountId || 'Default';
            const left = data.quota?.active_min_left;
            showChatToast(`Switched ${cap(provider)} account to ${label}${typeof left === 'number' ? ` (${left}% left)` : ''}`);
        } catch (err) {
            showChatToast(err.message || 'Could not switch account');
        }
    }

    async function updateQuotaSettings(patch) {
        try {
            const res = await fetch('/api/chat/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(patch),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not save quota settings');
            if (typeof patch.quota_auto_switch === 'boolean') {
                if (state.quota.codex) state.quota.codex.auto_switch = patch.quota_auto_switch;
                if (state.quota.kiro) state.quota.kiro.auto_switch = patch.quota_auto_switch;
            }
            if (patch.quota_warn_threshold !== undefined) {
                const th = Number(patch.quota_warn_threshold) || 15;
                if (state.quota.codex) state.quota.codex.threshold = th;
                if (state.quota.kiro) state.quota.kiro.threshold = th;
            }
            await loadAccountQuotas(false);
        } catch (err) {
            showChatToast(err.message || 'Could not save quota settings');
        }
    }

    function initQuotaUI() {
        const footerLeft = document.querySelector('.tchat-footer-left');
        const anchor = $('tchat-live-voice-btn') || $('tchat-ollama-eject-btn') || $('tchat-model-btn');
        if (footerLeft && anchor && !$('tchat-quota-btn')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'tchat-quota-btn';
            btn.className = 'tchat-quota-btn';
            btn.hidden = true;
            btn.setAttribute('aria-expanded', 'false');
            btn.innerHTML = `<span class="tchat-quota-dot" aria-hidden="true"></span><span class="tchat-quota-lbl" id="tchat-quota-lbl">Account</span>`;
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleQuotaPopover(btn);
            });
            anchor.parentNode.insertBefore(btn, anchor.nextSibling);
        }

        const composer = document.querySelector('.tchat-composer');
        const chipsEl = $('tchat-composer-chips');
        if (composer && chipsEl && chipsEl.parentNode === composer && !$('tchat-quota-warn-bar')) {
            const bar = document.createElement('div');
            bar.id = 'tchat-quota-warn-bar';
            bar.className = 'tchat-quota-warn-bar';
            bar.hidden = true;
            composer.insertBefore(bar, chipsEl);
        }

        renderQuotaIndicator();
    }

    function renderQuotaIndicator() {
        const btn = $('tchat-quota-btn');
        const lbl = $('tchat-quota-lbl');
        const warnBar = $('tchat-quota-warn-bar');
        const prov = activeQuotaProvider();
        if (!btn || !lbl) return;

        if (!prov) {
            btn.hidden = true;
            if (warnBar) warnBar.hidden = true;
            return;
        }

        const summary = prov === 'codex' ? state.quota.codex : state.quota.kiro;
        const hasCachedProvider = Boolean(summary?.accounts?.some(a => a.cached));
        if (!summary || (prov === 'kiro' && !hasCachedProvider && !state.quota.kiroAttempted)) {
            btn.hidden = false;
            btn.className = 'tchat-quota-btn';
            lbl.textContent = `${cap(prov)} · …`;
            btn.title = `Loading ${cap(prov)} account quota…`;
            if (warnBar) warnBar.hidden = true;
            if (!state.quota.loading) {
                if (prov === 'kiro') state.quota.kiroAttempted = true;
                loadAccountQuotas(false, prov);
            }
            return;
        }

        const accounts = Array.isArray(summary.accounts) ? summary.accounts : [];
        const activeName = summary.active_name || 'Default';
        const minLeft = summary.active_min_left;
        const th = Number(summary.threshold || 15);
        const activeEntry = accounts.find(a => a.id === summary.active_id);
        let levelCls = '';
        if (typeof minLeft === 'number') {
            if (minLeft <= 0) levelCls = 'crit';
            else if (minLeft <= th) levelCls = 'warn';
            else levelCls = 'ok';
        } else if (activeEntry?.error) {
            levelCls = 'warn';
        }
        const autoOn = Boolean(summary.auto_switch);
        btn.hidden = false;
        btn.className = `tchat-quota-btn${levelCls ? ' ' + levelCls : ''}${autoOn ? ' auto-on' : ''}`;
        lbl.textContent = typeof minLeft === 'number'
            ? `${activeName} · ${Math.round(minLeft)}%`
            : (activeEntry?.error ? `${activeName} · !` : activeName);

        const winLines = (activeEntry?.windows || []).map(w => {
            const eta = formatQuotaResetEta(w.resetsAt);
            return `${w.label}: ${Math.round(w.leftPercent)}% left${eta ? ` (${eta})` : ''}`;
        });
        if (prov === 'kiro' && typeof minLeft === 'number' && !winLines.length) {
            const rem = activeEntry?.remaining_credits;
            const inc = activeEntry?.included_credits;
            const crTxt = (typeof rem === 'number' && typeof inc === 'number' && inc > 0)
                ? ` (${rem}/${inc} credits)`
                : '';
            const eta = formatQuotaResetEta(activeEntry?.resets_on);
            winLines.push(`Remaining: ${Math.round(minLeft)}%${crTxt}${eta ? ` · ${eta}` : ''}`);
        } else if (activeEntry?.error) {
            winLines.push(`Status: ${activeEntry.error}`);
        }
        btn.title = [
            `${cap(prov)} account: ${activeName}${activeEntry?.email ? ` (${activeEntry.email})` : ''}`,
            ...winLines,
            `Auto-Switch: ${autoOn ? 'ON' : 'OFF'} (warn ≤ ${th}%)`,
            'Click to switch account or configure Auto-Switch',
        ].join('\n');

        if (warnBar) {
            const alt = summary.best_alternative;
            const warnKey = `${prov}:${summary.active_id}:${typeof minLeft === 'number' ? Math.round(minLeft) : 'na'}`;
            const showWarn = Boolean(
                !autoOn
                && typeof minLeft === 'number'
                && minLeft <= th
                && alt
                && alt.min_left > minLeft
                && state.quota.dismissedWarnKey !== warnKey
            );
            warnBar.hidden = !showWarn;
            if (showWarn) {
                warnBar.innerHTML = `
                    <span class="tchat-qwarn-msg">
                        <strong>${cap(prov)} "${escHtml(activeName)}"</strong> is low (${Math.round(minLeft)}% left)
                    </span>
                    <div class="tchat-qwarn-acts">
                        <button type="button" class="tchat-qwarn-btn primary" id="tchat-qwarn-switch">Switch → ${escHtml(alt.name)} (${Math.round(alt.min_left)}%)</button>
                        <button type="button" class="tchat-qwarn-btn" id="tchat-qwarn-auto">Auto-Switch</button>
                        <button type="button" class="tchat-qwarn-close" id="tchat-qwarn-dismiss" title="Dismiss warning">×</button>
                    </div>`;
                warnBar.querySelector('#tchat-qwarn-switch')?.addEventListener('click', () => {
                    selectProviderAccount(prov, alt.id);
                });
                warnBar.querySelector('#tchat-qwarn-auto')?.addEventListener('click', async () => {
                    await updateQuotaSettings({ quota_auto_switch: true });
                    await selectProviderAccount(prov, alt.id);
                });
                warnBar.querySelector('#tchat-qwarn-dismiss')?.addEventListener('click', () => {
                    state.quota.dismissedWarnKey = warnKey;
                    warnBar.hidden = true;
                });
            }
        }
        fitComposerFooterSingleLine(true);
    }

    function closeQuotaPopover() {
        state.quota.popoverOpen = false;
        const pop = $('tchat-quota-popover');
        if (pop) {
            pop.classList.remove('show');
            pop.innerHTML = '';
        }
        const btn = $('tchat-quota-btn');
        if (btn) btn.setAttribute('aria-expanded', 'false');
    }

    function positionQuotaPopover(pop, anchor) {
        if (!pop || !anchor) return;
        const r = anchor.getBoundingClientRect();
        pop.classList.add('show');
        const pw = pop.offsetWidth || 340;
        const ph = pop.offsetHeight || 280;
        const left = Math.min(window.innerWidth - pw - 10, Math.max(10, r.left));
        let top = r.top - ph - 8;
        if (top < 10) top = Math.min(window.innerHeight - ph - 10, r.bottom + 8);
        pop.style.left = `${Math.round(left)}px`;
        pop.style.top = `${Math.round(top)}px`;
    }

    function renderQuotaPopover() {
        let pop = $('tchat-quota-popover');
        const anchor = $('tchat-quota-btn');
        if (!pop) {
            pop = document.createElement('div');
            pop.id = 'tchat-quota-popover';
            pop.className = 'tchat-quota-popover';
            pop.setAttribute('role', 'dialog');
            pop.setAttribute('aria-label', 'Account Quota & Auto-Switch');
            document.body.appendChild(pop);
        }
        const prov = activeQuotaProvider() || 'codex';
        const summary = prov === 'kiro' ? state.quota.kiro : state.quota.codex;
        const accounts = Array.isArray(summary?.accounts) ? summary.accounts : [];
        const autoOn = Boolean(summary?.auto_switch);
        const th = Number(summary?.threshold || 15);
        const alt = summary?.best_alternative;

        const rowsHtml = accounts.length ? accounts.map(acc => {
            const isAct = acc.id === summary?.active_id;
            const ml = acc.min_left;
            const lvl = typeof ml === 'number' ? (ml <= 0 ? 'crit' : (ml <= th ? 'warn' : 'ok')) : 'na';
            let metricsHtml = '';
            if (prov === 'codex' && Array.isArray(acc.windows) && acc.windows.length) {
                metricsHtml = acc.windows.map(w => {
                    const lp = Math.round(Number(w.leftPercent ?? 0));
                    const wCls = lp <= 0 ? 'crit' : (lp <= th ? 'warn' : 'ok');
                    const eta = formatQuotaResetEta(w.resetsAt);
                    const shortLbl = String(w.label || '').toLowerCase().includes('5-hour') ? '5h'
                        : (String(w.label || '').toLowerCase().includes('week') ? 'Wk' : String(w.label || ''));
                    return `<span class="tchat-qwin ${wCls}" title="${escHtml(`${w.label}: ${lp}% left${eta ? ` · ${eta}` : ''}`)}">
                        <span class="tchat-qwin-lbl">${escHtml(shortLbl)}</span>
                        <span class="tchat-qwin-bar"><i style="width:${Math.max(0, Math.min(100, lp))}%"></i></span>
                        <span class="tchat-qwin-pct">${lp}%</span>
                    </span>`;
                }).join('');
            } else if (typeof ml === 'number') {
                const eta = formatQuotaResetEta(acc.resets_on);
                const crTxt = (typeof acc.remaining_credits === 'number' && typeof acc.included_credits === 'number' && acc.included_credits > 0)
                    ? `${Math.round(acc.remaining_credits)}/${Math.round(acc.included_credits)} cr · `
                    : '';
                metricsHtml = `<span class="tchat-qwin ${lvl}" title="${escHtml(`${crTxt}${ml}% left${eta ? ` · ${eta}` : ''}`)}">
                    ${crTxt ? `<span class="tchat-qwin-lbl">${escHtml(crTxt.replace(/ · $/, ''))}</span>` : ''}
                    <span class="tchat-qwin-bar"><i style="width:${Math.max(0, Math.min(100, ml))}%"></i></span>
                    <span class="tchat-qwin-pct">${Math.round(ml)}%</span>
                </span>`;
            } else {
                metricsHtml = `<span class="tchat-qacc-err" title="${escHtml(acc.error || 'Quota not checked')}">${escHtml(acc.error ? acc.error.slice(0, 28) : 'Unchecked')}</span>`;
            }
            return `
                <button type="button" class="tchat-qacc-row${isAct ? ' active' : ''} ${lvl}" data-qacc-id="${escHtml(acc.id)}" title="${escHtml(acc.email || acc.name)}">
                    <span class="tchat-qacc-main">
                        <span class="tchat-qacc-name">${escHtml(acc.name)}</span>
                        ${acc.email ? `<span class="tchat-qacc-email">${escHtml(acc.email)}</span>` : ''}
                    </span>
                    <span class="tchat-qacc-metrics">${metricsHtml}</span>
                    <span class="tchat-qacc-chk">${isAct ? '✓' : ''}</span>
                </button>`;
        }).join('') : `<div class="tchat-qacc-empty">${state.quota.loading ? 'Loading accounts…' : `No ${cap(prov)} accounts configured.`}</div>`;

        pop.innerHTML = `
            <div class="tchat-qpop-head">
                <span class="tchat-qpop-title">${providerIconHtml(prov)}<span>${cap(prov)} Accounts</span></span>
                <div class="tchat-qpop-acts">
                    <button type="button" class="tchat-qpop-refresh${state.quota.loading ? ' spinning' : ''}" id="tchat-qpop-refresh" title="Refresh all account quotas" ${state.quota.loading ? 'disabled' : ''}>${RETRY_ICON_SVG}</button>
                    <button type="button" class="tchat-qpop-auto${autoOn ? ' on' : ''}" id="tchat-qpop-auto" title="Automatically switch to the highest-quota account when low or rate-limited">Auto: ${autoOn ? 'ON' : 'OFF'}</button>
                </div>
            </div>
            <div class="tchat-qpop-sub">
                <label class="tchat-qpop-th">
                    <span>Warn / switch at ≤</span>
                    <select id="tchat-qpop-th">
                        ${[5, 10, 15, 25, 35].map(v => `<option value="${v}" ${th === v ? 'selected' : ''}>${v}%</option>`).join('')}
                    </select>
                </label>
                ${alt && summary?.active_low ? `<button type="button" class="tchat-qpop-best" id="tchat-qpop-best">Use ${escHtml(alt.name)} (${Math.round(alt.min_left)}%)</button>` : ''}
            </div>
            <div class="tchat-qpop-list">${rowsHtml}</div>`;

        if (anchor) positionQuotaPopover(pop, anchor);

        pop.querySelector('#tchat-qpop-refresh')?.addEventListener('click', (e) => {
            e.stopPropagation();
            loadAccountQuotas(true, prov);
        });
        pop.querySelector('#tchat-qpop-auto')?.addEventListener('click', (e) => {
            e.stopPropagation();
            updateQuotaSettings({ quota_auto_switch: !autoOn });
        });
        pop.querySelector('#tchat-qpop-th')?.addEventListener('change', (e) => {
            updateQuotaSettings({ quota_warn_threshold: Number(e.target.value) });
        });
        pop.querySelector('#tchat-qpop-best')?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (alt) selectProviderAccount(prov, alt.id);
        });
        pop.querySelectorAll('[data-qacc-id]').forEach(row => {
            row.addEventListener('click', (e) => {
                e.stopPropagation();
                selectProviderAccount(prov, row.dataset.qaccId || '');
            });
        });
    }

    async function toggleQuotaPopover(anchor) {
        if (state.quota.popoverOpen) {
            closeQuotaPopover();
            return;
        }
        closeDropdown();
        closeThreadContextMenu();
        closeRunningAgentsPopover();
        state.quota.popoverOpen = true;
        anchor.setAttribute('aria-expanded', 'true');
        renderQuotaPopover();
        const prov = activeQuotaProvider() || 'codex';
        const stale = (Date.now() - state.quota.lastFetchedAt) > 120000;
        if (!state.quota[prov] || stale) {
            await loadAccountQuotas(false, prov);
        }
    }

    function syncLiveVoiceButton() {
        const btn = $('tchat-live-voice-btn');
        if (!btn) return;
        const selectedModel = state.activeChat?.model || state.selectedModel || '';
        const isLive = providerForModelId(selectedModel) === 'live';
        btn.hidden = !isLive;
        if (isLive) {
            const mode = ['mute', 'speak', 'text'].includes(state.liveVoiceMode) ? state.liveVoiceMode : (state.liveVoiceOn ? 'speak' : 'mute');
            btn.classList.toggle('active', mode === 'speak');
            btn.classList.toggle('text-only', mode === 'text');
            if (mode === 'speak') {
                btn.title = 'Gemini Live: Speak (voice ON · click for Text only)';
                btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
            } else if (mode === 'text') {
                btn.title = 'Gemini Live: Text only (instructs model not to speak · click to Mute)';
                btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`;
            } else {
                btn.title = 'Gemini Live: Mute (voice OFF · click to Speak)';
                btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;
            }
            btn.setAttribute('aria-label', btn.title);
        }
    }

    let _livePlayCtx = null;
    let _liveNextPlayTime = 0;
    const _livePlayNodes = new Set();

    function playLivePcm24k(b64) {
        try {
            if (!_livePlayCtx || _livePlayCtx.state === 'closed') {
                _livePlayCtx = new AudioContext({ sampleRate: 24000 });
                _liveNextPlayTime = 0;
            }
            const ctx = _livePlayCtx;
            if (ctx.state === 'suspended') ctx.resume().catch(() => {});
            const bin = atob(b64);
            const len = bin.length;
            if (len < 2) return;
            const bytes = new Uint8Array(len);
            for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
            const view = new DataView(bytes.buffer);
            const sampleCount = Math.floor(len / 2);
            const floats = new Float32Array(sampleCount);
            for (let i = 0; i < sampleCount; i++) {
                floats[i] = view.getInt16(i * 2, true) / 32768;
            }
            const buf = ctx.createBuffer(1, sampleCount, 24000);
            buf.copyToChannel(floats, 0);
            const node = ctx.createBufferSource();
            node.buffer = buf;
            node.connect(ctx.destination);
            const startAt = Math.max(ctx.currentTime, _liveNextPlayTime);
            _liveNextPlayTime = startAt + buf.duration;
            _livePlayNodes.add(node);
            node.onended = () => _livePlayNodes.delete(node);
            node.start(startAt);
        } catch (_) {}
    }

    function stopLiveAudioPlayback() {
        for (const node of _livePlayNodes) {
            try { node.stop(); } catch (_) {}
        }
        _livePlayNodes.clear();
        _liveNextPlayTime = 0;
    }

    const SNIPPET_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;

    async function loadChatSnippets(force = false) {
        if (state.snippetsLoaded && !force) return state.snippets;
        try {
            const res = await fetch('/api/chat/snippets', { cache: 'no-store' });
            if (!res.ok) return state.snippets;
            const data = await res.json();
            state.snippets = Array.isArray(data.snippets) ? data.snippets : [];
            state.snippetsLoaded = true;
        } catch (_) {}
        return state.snippets;
    }

    async function saveChatSnippets(nextList) {
        const res = await fetch('/api/chat/snippets', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ snippets: nextList }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not save snippets');
        state.snippets = Array.isArray(data.snippets) ? data.snippets : nextList;
        state.snippetsLoaded = true;
        return state.snippets;
    }

    function closeSnippetsPopover() {
        state.snippetsOpen = false;
        const pop = $('tchat-snippets-popover');
        if (pop) {
            pop.classList.remove('show');
            pop.innerHTML = '';
        }
        const btn = $('tchat-snippets-btn');
        if (btn) {
            btn.classList.remove('active');
            btn.setAttribute('aria-expanded', 'false');
        }
    }

    function applySnippetToComposer(snippet, forceSend = false) {
        if (!snippet || !snippet.prompt) return;
        const input = $('tchat-input');
        const shouldSend = Boolean(forceSend || snippet.auto_send);
        if (input) {
            const existing = getComposerText();
            const needsSep = Boolean(existing && !/\s$/.test(existing));
            const textToInsert = (needsSep ? '\n' : '') + snippet.prompt;
            insertNodesAtRange([document.createTextNode(textToInsert)], state.snippetsSavedRange);
            state.snippetsSavedRange = null;
            updateAC();
            input.focus();
        }
        closeSnippetsPopover();
        if (!shouldSend) return;

        if (isActiveChatStreaming()) {
            const composed = getComposerPayload();
            if (!Array.isArray(state.queuedSend)) state.queuedSend = state.queuedSend ? [state.queuedSend] : [];
            state.queuedSend.push({
                project: state.project,
                chatId: state.activeChat?.id || null,
                text: composed.text,
                segments: composed.segments,
                attachments: [...composed.attachments],
                referencedFiles: [...state.referencedFiles],
                skills: [...state.referencedSkills],
                referencedThreads: [...state.referencedThreads],
                referencedElements: [...state.referencedElements],
            });
            clearComposerEditor();
            state.referencedThreads = [];
            state.referencedElements = [];
            renderAttachmentChips();
            autoResizeInput();
            persistComposerDraft();
            syncQueuedSendIndicator();
            showChatToast('Snippet queued');
            return;
        }
        sendMessage();
    }

    function positionSnippetsPopover(pop, anchor) {
        if (!pop || !anchor) return;
        const r = anchor.getBoundingClientRect();
        pop.classList.add('show');
        const pw = pop.offsetWidth || 340;
        const ph = pop.offsetHeight || 260;
        const left = Math.min(window.innerWidth - pw - 10, Math.max(10, r.left));
        let top = r.top - ph - 8;
        if (top < 10) top = Math.min(window.innerHeight - ph - 10, r.bottom + 8);
        pop.style.left = `${Math.round(left)}px`;
        pop.style.top = `${Math.round(top)}px`;
    }

    function renderSnippetsPopover(anchor) {
        let pop = $('tchat-snippets-popover');
        if (!pop) {
            pop = document.createElement('div');
            pop.id = 'tchat-snippets-popover';
            pop.className = 'tchat-snippets-popover';
            pop.setAttribute('role', 'dialog');
            pop.setAttribute('aria-label', 'Prompt Snippets');
            document.body.appendChild(pop);
        }

        let search = '';
        let kbIdx = 0;
        let formMode = null; // null | { id, label, prompt, auto_send }
        let saving = false;

        const filteredSnippets = () => {
            const q = search.trim().toLowerCase();
            const list = state.snippets || [];
            if (!q) return list;
            return list.filter((s) =>
                String(s.label || '').toLowerCase().includes(q) ||
                String(s.prompt || '').toLowerCase().includes(q)
            );
        };

        const paint = () => {
            const draftText = getComposerText().trim();
            const items = filteredSnippets();
            if (kbIdx >= items.length) kbIdx = Math.max(0, items.length - 1);

            const formHtml = formMode ? `
                <form class="tchat-snp-form" id="tchat-snp-form">
                    <input type="text" class="tchat-snp-input" id="tchat-snp-label" value="${escHtml(formMode.label)}" placeholder="Snippet title (e.g. Find root cause)" maxlength="60" required />
                    <textarea class="tchat-snp-ta" id="tchat-snp-prompt" rows="3" placeholder="Prompt text to insert or send…" required>${escHtml(formMode.prompt)}</textarea>
                    <div class="tchat-snp-form-foot">
                        <label class="tchat-snp-check">
                            <input type="checkbox" id="tchat-snp-autosend" ${formMode.auto_send ? 'checked' : ''} />
                            <span>Auto-send on click</span>
                        </label>
                        <div class="tchat-snp-form-btns">
                            <button type="button" class="tchat-edit-btn" id="tchat-snp-cancel">Cancel</button>
                            <button type="submit" class="tchat-edit-btn primary" id="tchat-snp-save" ${saving ? 'disabled' : ''}>${saving ? 'Saving…' : 'Save'}</button>
                        </div>
                    </div>
                </form>` : '';

            const listHtml = !formMode ? (
                items.length
                    ? items.map((s, i) => `
                        <div class="tchat-snp-item${i === kbIdx ? ' kb' : ''}" data-snp-idx="${i}">
                            <div class="tchat-snp-item-main">
                                <div class="tchat-snp-item-top">
                                    <span class="tchat-snp-item-lbl">${escHtml(s.label)}</span>
                                    ${s.auto_send ? '<span class="tchat-snp-auto-tag" title="Sends immediately on click">auto</span>' : ''}
                                </div>
                                <div class="tchat-snp-item-prev">${escHtml(String(s.prompt || '').replace(/\s+/g, ' ').trim())}</div>
                            </div>
                            <div class="tchat-snp-item-acts">
                                <button type="button" class="tchat-snp-act send" data-snp-send="${escHtml(s.id)}" title="Send immediately">${PLAY_ICON_SVG}</button>
                                <button type="button" class="tchat-snp-act" data-snp-edit="${escHtml(s.id)}" title="Edit snippet">${EDIT_ICON_SVG}</button>
                                <button type="button" class="tchat-snp-act del" data-snp-del="${escHtml(s.id)}" title="Delete snippet">${TRASH_ICON_SVG}</button>
                            </div>
                        </div>`).join('')
                    : `<div class="tchat-snp-empty">${(state.snippets || []).length ? 'No matching snippets.' : 'No snippets yet. Click + New to add one.'}</div>`
            ) : '';

            pop.innerHTML = `
                <div class="tchat-snp-head">
                    <span class="tchat-snp-title">${SNIPPET_ICON_SVG}<span>Prompt Snippets</span></span>
                    <div class="tchat-snp-head-acts">
                        ${(!formMode && draftText) ? `<button type="button" class="tchat-snp-head-btn draft" id="tchat-snp-save-draft" title="Save current composer text as a snippet">+ Save draft</button>` : ''}
                        ${!formMode ? `<button type="button" class="tchat-snp-head-btn" id="tchat-snp-new-btn">+ New</button>` : ''}
                    </div>
                </div>
                ${(!formMode && (state.snippets || []).length > 0) ? `<input type="text" class="tchat-snp-search" id="tchat-snp-search" value="${escHtml(search)}" placeholder="Search snippets… (Enter to use)" autocomplete="off" />` : ''}
                ${formHtml}
                ${!formMode ? `<div class="tchat-snp-list" id="tchat-snp-list">${listHtml}</div>` : ''}`;

            positionSnippetsPopover(pop, anchor);

            pop.querySelector('#tchat-snp-new-btn')?.addEventListener('click', (e) => {
                e.stopPropagation();
                formMode = { id: '', label: '', prompt: '', auto_send: false };
                paint();
                pop.querySelector('#tchat-snp-label')?.focus();
            });

            pop.querySelector('#tchat-snp-save-draft')?.addEventListener('click', (e) => {
                e.stopPropagation();
                const firstLine = draftText.split(/\r?\n/)[0].trim().slice(0, 42);
                formMode = { id: '', label: firstLine || 'Quick prompt', prompt: draftText, auto_send: false };
                paint();
                const lbl = pop.querySelector('#tchat-snp-label');
                if (lbl) { lbl.focus(); lbl.select(); }
            });

            const searchInp = pop.querySelector('#tchat-snp-search');
            if (searchInp) {
                searchInp.addEventListener('input', () => {
                    search = searchInp.value;
                    kbIdx = 0;
                    const pos = searchInp.selectionStart || 0;
                    paint();
                    const nextInp = pop.querySelector('#tchat-snp-search');
                    if (nextInp) {
                        nextInp.focus();
                        try { nextInp.setSelectionRange(pos, pos); } catch (_) {}
                    }
                });
                searchInp.addEventListener('keydown', (e) => {
                    const list = filteredSnippets();
                    if (e.key === 'ArrowDown' && list.length) {
                        e.preventDefault();
                        kbIdx = (kbIdx + 1) % list.length;
                        pop.querySelectorAll('.tchat-snp-item').forEach((n, idx) => n.classList.toggle('kb', idx === kbIdx));
                        pop.querySelectorAll('.tchat-snp-item')[kbIdx]?.scrollIntoView({ block: 'nearest' });
                    } else if (e.key === 'ArrowUp' && list.length) {
                        e.preventDefault();
                        kbIdx = (kbIdx - 1 + list.length) % list.length;
                        pop.querySelectorAll('.tchat-snp-item').forEach((n, idx) => n.classList.toggle('kb', idx === kbIdx));
                        pop.querySelectorAll('.tchat-snp-item')[kbIdx]?.scrollIntoView({ block: 'nearest' });
                    } else if (e.key === 'Enter' && list[kbIdx]) {
                        e.preventDefault();
                        applySnippetToComposer(list[kbIdx], Boolean(e.ctrlKey || e.metaKey || e.shiftKey));
                    }
                });
            }

            pop.querySelector('#tchat-snp-cancel')?.addEventListener('click', (e) => {
                e.stopPropagation();
                formMode = null;
                paint();
            });

            pop.querySelector('#tchat-snp-form')?.addEventListener('submit', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                const label = String(pop.querySelector('#tchat-snp-label')?.value || '').trim();
                const prompt = String(pop.querySelector('#tchat-snp-prompt')?.value || '').trim();
                const autoSend = Boolean(pop.querySelector('#tchat-snp-autosend')?.checked);
                if (!label || !prompt || saving) return;
                saving = true;
                paint();
                try {
                    const cur = [...(state.snippets || [])];
                    if (formMode.id) {
                        const idx = cur.findIndex((x) => x.id === formMode.id);
                        if (idx >= 0) cur[idx] = { ...cur[idx], label, prompt, auto_send: autoSend };
                    } else {
                        cur.push({ id: `snp_${Date.now().toString(36)}`, label, prompt, auto_send: autoSend });
                    }
                    await saveChatSnippets(cur);
                    formMode = null;
                    showChatToast('Snippet saved');
                } catch (err) {
                    showChatToast(err.message || 'Could not save snippet');
                } finally {
                    saving = false;
                    paint();
                }
            });

            pop.querySelectorAll('.tchat-snp-item').forEach((row) => {
                row.addEventListener('click', (e) => {
                    if (e.target.closest('.tchat-snp-item-acts')) return;
                    const item = filteredSnippets()[Number(row.dataset.snpIdx)];
                    if (item) applySnippetToComposer(item, Boolean(e.shiftKey));
                });
                row.addEventListener('mouseenter', () => {
                    kbIdx = Number(row.dataset.snpIdx);
                    pop.querySelectorAll('.tchat-snp-item').forEach((n, idx) => n.classList.toggle('kb', idx === kbIdx));
                });
            });

            pop.querySelectorAll('[data-snp-send]').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const item = (state.snippets || []).find((s) => s.id === btn.dataset.snpSend);
                    if (item) applySnippetToComposer(item, true);
                });
            });

            pop.querySelectorAll('[data-snp-edit]').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const item = (state.snippets || []).find((s) => s.id === btn.dataset.snpEdit);
                    if (!item) return;
                    formMode = { ...item };
                    paint();
                    pop.querySelector('#tchat-snp-label')?.focus();
                });
            });

            pop.querySelectorAll('[data-snp-del]').forEach((btn) => {
                btn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    const id = btn.dataset.snpDel;
                    const next = (state.snippets || []).filter((s) => s.id !== id);
                    try {
                        await saveChatSnippets(next);
                        paint();
                    } catch (err) {
                        showChatToast(err.message || 'Could not delete snippet');
                    }
                });
            });
        };

        paint();
        if (!state.snippetsLoaded) {
            loadChatSnippets(true).then(() => {
                if (state.snippetsOpen && !formMode) paint();
            });
        }
        setTimeout(() => pop.querySelector('#tchat-snp-search')?.focus(), 10);
    }

    async function toggleSnippetsPopover(anchor) {
        if (state.snippetsOpen) {
            closeSnippetsPopover();
            return;
        }
        closeDropdown();
        closeThreadContextMenu();
        closeRunningAgentsPopover();
        state.snippetsOpen = true;
        anchor.classList.add('active');
        anchor.setAttribute('aria-expanded', 'true');
        await loadChatSnippets(false);
        if (!state.snippetsOpen) return;
        renderSnippetsPopover(anchor);
    }

    function initChatSnippetsButton() {
        const footerLeft = document.querySelector('.tchat-footer-left');
        if (!footerLeft || $('tchat-snippets-btn')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'tchat-snippets-btn';
        btn.className = 'tchat-icon-ctrl';
        btn.title = 'Prompt snippets (insert or auto-send)';
        btn.setAttribute('aria-label', 'Prompt snippets');
        btn.setAttribute('aria-expanded', 'false');
        btn.innerHTML = SNIPPET_ICON_SVG;
        btn.addEventListener('pointerdown', () => {
            const input = $('tchat-input');
            const sel = window.getSelection();
            state.snippetsSavedRange = (input && sel && sel.rangeCount && input.contains(sel.getRangeAt(0).startContainer))
                ? sel.getRangeAt(0).cloneRange()
                : null;
        });
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleSnippetsPopover(btn);
        });
        const folderBtn = $('tchat-open-chats-folder-btn');
        if (folderBtn && folderBtn.parentNode === footerLeft) {
            footerLeft.insertBefore(btn, folderBtn.nextSibling);
        } else {
            footerLeft.appendChild(btn);
        }
        fitComposerFooterSingleLine(true);
    }

    function ensureOllamaProviderCheckbox() {
        if ($('chat-provider-ollama')) return $('chat-provider-ollama');
        const kiroInput = $('chat-provider-kiro');
        if (!kiroInput) return null;
        const row = kiroInput.closest('label') || kiroInput.parentElement;
        if (!row || !row.parentNode) return null;
        const clone = row.cloneNode(true);
        const input = clone.matches?.('#chat-provider-kiro') ? clone : clone.querySelector('#chat-provider-kiro');
        if (!input) return null;
        input.id = 'chat-provider-ollama';
        input.checked = state.enabledProviders?.ollama !== false;
        clone.querySelectorAll?.('label[for="chat-provider-kiro"]').forEach(lbl => {
            lbl.setAttribute('for', 'chat-provider-ollama');
        });
        const textNodes = [];
        const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            if (node.nodeValue && node.nodeValue.trim()) textNodes.push(node);
        }
        let replaced = false;
        if (textNodes.length === 1 && /kiro/i.test(textNodes[0].nodeValue)) {
            textNodes[0].nodeValue = ' Ollama · Local models';
            replaced = true;
        } else {
            for (const tn of textNodes) {
                if (/kiro cli acp/i.test(tn.nodeValue)) {
                    tn.nodeValue = tn.nodeValue.replace(/Kiro CLI ACP v\d+/i, 'Local models');
                    replaced = true;
                } else if (/kiro/i.test(tn.nodeValue)) {
                    tn.nodeValue = tn.nodeValue.replace(/Kiro/gi, 'Ollama');
                    replaced = true;
                }
            }
        }
        if (!replaced) {
            clone.appendChild(document.createTextNode(' Ollama · Local models'));
        }
        row.parentNode.insertBefore(clone, row.nextSibling);
        return input;
    }

    function ensureLiveProviderCheckbox() {
        if ($('chat-provider-live')) return $('chat-provider-live');
        const anchorInput = $('chat-provider-ollama') || $('chat-provider-kiro');
        if (!anchorInput) return null;
        const row = anchorInput.closest('label') || anchorInput.parentElement;
        if (!row || !row.parentNode) return null;
        const clone = row.cloneNode(true);
        const input = clone.querySelector('input[type="checkbox"]');
        if (!input) return null;
        input.id = 'chat-provider-live';
        input.checked = state.enabledProviders?.live !== false;
        const textNodes = [];
        const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            if (node.nodeValue && node.nodeValue.trim()) textNodes.push(node);
        }
        if (textNodes.length) {
            textNodes[textNodes.length - 1].nodeValue = ' Gemini Live · Voice & Coding';
        } else {
            clone.appendChild(document.createTextNode(' Gemini Live · Voice & Coding'));
        }
        row.parentNode.insertBefore(clone, row.nextSibling);
        return input;
    }

    function ensureDocsToastNotifyCheckbox() {
        if ($('chat-notify-docs-toast')) return $('chat-notify-docs-toast');
        const anchorInput = $('chat-notify-browser') || $('chat-notify-inapp') || $('chat-notify-approval') || $('chat-notify-enabled');
        if (!anchorInput) return null;
        const labelRow = anchorInput.closest('label');
        const row = labelRow || (anchorInput.parentElement && anchorInput.parentElement.querySelectorAll('input[type="checkbox"]').length === 1 ? anchorInput.parentElement : null);
        if (!row || !row.parentNode) return null;
        const clone = row.cloneNode(true);
        const input = clone.matches?.('input[type="checkbox"]')
            ? clone
            : clone.querySelector('input[type="checkbox"]');
        if (!input) return null;
        input.id = 'chat-notify-docs-toast';
        input.checked = state.chatNotify?.docsToast !== false;
        const anchorId = anchorInput.id;
        if (anchorId && clone.querySelectorAll) {
            clone.querySelectorAll(`label[for="${anchorId}"]`).forEach(lbl => {
                lbl.setAttribute('for', 'chat-notify-docs-toast');
            });
        }
        clone.querySelectorAll?.('button').forEach(b => b.remove());
        clone.removeAttribute?.('data-tui-tip');
        clone.title = 'Show the docs drift toast reminder after git commits when .md docs are behind';
        input.removeAttribute?.('data-tui-tip');
        input.removeAttribute?.('title');
        const textNodes = [];
        const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            if (node.nodeValue && node.nodeValue.trim()) textNodes.push(node);
        }
        if (textNodes.length === 1) {
            textNodes[0].nodeValue = ' Docs drift toast (after git commit)';
        } else if (textNodes.length > 1) {
            textNodes[0].nodeValue = 'Docs drift toast';
            for (let i = 1; i < textNodes.length; i++) {
                textNodes[i].nodeValue = i === 1 ? 'Show reminder toast when commits lack .md updates' : '';
            }
        } else {
            clone.appendChild(document.createTextNode(' Docs drift toast (after git commit)'));
        }
        row.parentNode.insertBefore(clone, row.nextSibling);
        return input;
    }

    function findGitCommitInput(modal, commitBtn) {
        if (!modal) return null;
        let scope = commitBtn?.parentElement;
        for (let depth = 0; depth < 3 && scope && modal.contains(scope); depth++) {
            const candidate = scope.querySelector(
                'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="button"]):not([type="submit"]), textarea'
            );
            if (candidate) return candidate;
            scope = scope.parentElement;
        }
        const prioritySelectors = [
            '#git-commit-msg',
            '#git-commit-message',
            '#git-msg-input',
            'input[placeholder*="commit" i]:not([type="checkbox"])',
            'textarea[placeholder*="commit" i]',
            'input[id*="commit" i]:not([type="checkbox"])',
            'textarea[id*="commit" i]',
        ];
        for (const sel of prioritySelectors) {
            const el = modal.querySelector(sel);
            if (el) return el;
        }
        return null;
    }

    async function triggerGitSuggestAndCommit() {
        const modal = $('git-commit-window-modal') || $('git-modal');
        const suggestBtn = $('git-modal-ai-suggest-btn');
        const commitBtn = $('git-commit-btn');
        const comboBtn = $('git-modal-ai-suggest-commit-btn');
        if (!modal || !suggestBtn || !commitBtn || !comboBtn) return;
        if (comboBtn.disabled || suggestBtn.disabled) return;

        comboBtn.disabled = true;
        comboBtn.classList.add('busy');

        let suggestFetchPromise = null;
        let suggestResOk = null;
        let suggestText = '';
        const origFetch = window.fetch;
        window.fetch = function (resource) {
            const url = typeof resource === 'string' ? resource : (resource?.url || '');
            const p = origFetch.apply(this, arguments);
            if (String(url).includes('/git/suggest-commit') && !suggestFetchPromise) {
                suggestFetchPromise = p.then(
                    async (res) => {
                        suggestResOk = res.ok;
                        try {
                            const data = await res.clone().json();
                            suggestText = String(data?.suggestion || '').trim();
                        } catch (_) {}
                        return res;
                    },
                    (err) => { suggestResOk = false; throw err; }
                );
            }
            return p;
        };

        try {
            suggestBtn.click();
            const startDeadline = Date.now() + 300;
            while (Date.now() < startDeadline && !suggestFetchPromise && !suggestBtn.disabled) {
                await new Promise((r) => setTimeout(r, 25));
            }

            if (suggestFetchPromise) {
                window.fetch = origFetch;
                try {
                    await suggestFetchPromise;
                } catch (_) {
                    return;
                }
                const deadline = Date.now() + 4000;
                while (Date.now() < deadline && suggestBtn.disabled) {
                    await new Promise((r) => setTimeout(r, 40));
                }
                await new Promise((r) => setTimeout(r, 80));
            } else if (suggestBtn.disabled) {
                const deadline = Date.now() + 125000;
                while (Date.now() < deadline && suggestBtn.disabled) {
                    await new Promise((r) => setTimeout(r, 80));
                }
                await new Promise((r) => setTimeout(r, 80));
            } else {
                return;
            }

            if (suggestResOk === false) return;
            const msgEl = findGitCommitInput(modal, commitBtn);
            if (msgEl && !String(msgEl.value || '').trim() && suggestText) {
                msgEl.value = suggestText;
                msgEl.dispatchEvent(new Event('input', { bubbles: true }));
            }
            const finalVal = msgEl ? String(msgEl.value || '').trim() : suggestText;
            if (!finalVal) return;
            if (commitBtn.disabled && msgEl) {
                msgEl.dispatchEvent(new Event('input', { bubbles: true }));
                await new Promise((r) => setTimeout(r, 30));
            }
            if (!commitBtn.disabled) {
                commitBtn.click();
            }
        } finally {
            if (window.fetch !== origFetch) {
                window.fetch = origFetch;
            }
            comboBtn.disabled = false;
            comboBtn.classList.remove('busy');
        }
    }

    function syncGitSuggestCommitSize() {
        const suggestBtn = $('git-modal-ai-suggest-btn');
        const comboBtn = $('git-modal-ai-suggest-commit-btn');
        if (!suggestBtn || !comboBtn) return;
        const rect = suggestBtn.getBoundingClientRect();
        if (rect.width >= 20 && rect.height >= 20) {
            comboBtn.style.width = Math.round(rect.width) + 'px';
            comboBtn.style.height = Math.round(rect.height) + 'px';
        }
        const cs = getComputedStyle(suggestBtn);
        if (cs.borderRadius && cs.borderRadius !== '0px') {
            comboBtn.style.borderRadius = cs.borderRadius;
        }
        const refSvg = suggestBtn.querySelector('svg');
        const mySvg = comboBtn.querySelector('svg');
        if (refSvg && mySvg) {
            const sr = refSvg.getBoundingClientRect();
            const w = sr.width >= 12 ? Math.round(sr.width) : 16;
            const h = sr.height >= 12 ? Math.round(sr.height) : 16;
            mySvg.setAttribute('width', String(w));
            mySvg.setAttribute('height', String(h));
            mySvg.style.width = w + 'px';
            mySvg.style.height = h + 'px';
        }
    }

    function ensureGitSuggestAndCommitBtn() {
        const suggestBtn = $('git-modal-ai-suggest-btn');
        if (!suggestBtn) return;
        let comboBtn = $('git-modal-ai-suggest-commit-btn');
        if (!comboBtn) {
            comboBtn = document.createElement('button');
            comboBtn.type = 'button';
            comboBtn.id = 'git-modal-ai-suggest-commit-btn';
            if (suggestBtn.className) comboBtn.className = suggestBtn.className;
            comboBtn.title = 'AI Suggest commit message and commit immediately';
            comboBtn.setAttribute('aria-label', 'AI Suggest and Commit');
            comboBtn.innerHTML = '<svg class="tui-gsc-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.5"/><line x1="2" y1="12" x2="8.5" y2="12"/><line x1="15.5" y1="12" x2="22" y2="12"/></svg>';
            comboBtn.addEventListener('click', triggerGitSuggestAndCommit);
            suggestBtn.insertAdjacentElement('afterend', comboBtn);
        }
        syncGitSuggestCommitSize();
    }

    let _docsStatus = null;
    let _docsStatusProject = '';
    let _docsBusy = false;
    let _docsToastTimer = null;
    let _docsFetchSeq = 0;

    function resolveDocsAIModel() {
        const selVal = $('git-ai-model-select')?.value || '';
        if (selVal) return selVal;
        try {
            const saved = localStorage.getItem('git-ai-commit-model') || '';
            if (saved) return saved;
        } catch (_) {}
        if (state.selectedModel && !/^(?:pi|kiro|ollama|live):/i.test(state.selectedModel)) {
            return state.selectedModel;
        }
        return 'gemini-2.5-flash';
    }

    function hideDocsToast() {
        clearTimeout(_docsToastTimer);
        const toast = $('tui-docs-toast');
        if (toast) toast.classList.remove('show');
    }

    function showDocsToast(message, actionLabel, onAction, kind = 'info', durationMs = 12000) {
        if (state.chatNotify?.docsToast === false) {
            if (kind === 'err') showChatToast(message);
            return;
        }
        let toast = $('tui-docs-toast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'tui-docs-toast';
            toast.setAttribute('role', 'status');
            toast.setAttribute('aria-live', 'polite');
            document.body.appendChild(toast);
        }
        toast.className = `tui-docs-toast ${kind}`;
        toast.innerHTML = `
            <span class="tui-docs-toast-msg">${escHtml(message)}</span>
            ${actionLabel ? `<button type="button" class="tui-docs-toast-btn" id="tui-docs-toast-act">${escHtml(actionLabel)}</button>` : ''}
            <button type="button" class="tui-docs-toast-close" id="tui-docs-toast-close" aria-label="Dismiss">×</button>`;
        toast.querySelector('#tui-docs-toast-close')?.addEventListener('click', hideDocsToast);
        if (actionLabel && typeof onAction === 'function') {
            toast.querySelector('#tui-docs-toast-act')?.addEventListener('click', () => {
                hideDocsToast();
                onAction();
            });
        }
        requestAnimationFrame(() => toast.classList.add('show'));
        clearTimeout(_docsToastTimer);
        if (durationMs > 0) {
            _docsToastTimer = setTimeout(hideDocsToast, durationMs);
        }
    }

    function closeDocsCtxMenu() {
        const menu = $('tui-docs-ctx-menu');
        if (menu) menu.classList.remove('show');
    }

    async function setDocsDriftIgnore(action = 'ignore', projName = _docsStatusProject || activeProjectName(), opts = {}) {
        const target = String(projName || '').trim();
        if (!target) return null;
        try {
            const res = await fetch(`/api/project/${encodeURIComponent(target)}/git/docs-ignore`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action,
                    commit: opts.commit || 'HEAD',
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
            if (data.status && typeof data.status === 'object') {
                _docsStatus = data.status;
                _docsStatusProject = target;
                renderDocsDriftBadges();
            } else {
                await refreshDocsStatus(target);
            }
            if (!opts.silent) {
                if (action === 'clear') {
                    showChatToast('Cleared docs drift ignore');
                } else {
                    const shortSha = data.status?.ignored_short || data.status?.head_short || 'HEAD';
                    showChatToast(`Ignored docs drift through ${shortSha}`, {
                        actionLabel: 'Undo',
                        onAction: () => setDocsDriftIgnore('clear', target, { silent: false }),
                        duration: 5000,
                    });
                }
            }
            return data.status || null;
        } catch (err) {
            showChatToast(err.message || 'Could not update docs drift ignore');
            return null;
        }
    }

    let _docsCtxSeq = 0;
    const DOCS_BADGE_MODE_KEY = 'tui-docs-badge-mode';

    function getDocsBadgeMode() {
        try {
            return localStorage.getItem(DOCS_BADGE_MODE_KEY) === 'uncommitted' ? 'uncommitted' : 'committed';
        } catch (_) {
            return 'committed';
        }
    }

    function setDocsBadgeMode(nextMode) {
        const clean = nextMode === 'uncommitted' ? 'uncommitted' : 'committed';
        try { localStorage.setItem(DOCS_BADGE_MODE_KEY, clean); } catch (_) {}
        renderDocsDriftBadges();
        return clean;
    }

    const DOCS_AUTO_COMMIT_KEY = 'tui-docs-auto-commit';

    function getDocsAutoCommit() {
        try {
            return localStorage.getItem(DOCS_AUTO_COMMIT_KEY) === '1';
        } catch (_) {
            return false;
        }
    }

    function setDocsAutoCommit(enabled) {
        const next = Boolean(enabled);
        try { localStorage.setItem(DOCS_AUTO_COMMIT_KEY, next ? '1' : '0'); } catch (_) {}
        return next;
    }

    function positionDocsCtxMenu(menu, anchorX, anchorY) {
        if (!menu) return;
        const mw = menu.offsetWidth || 340;
        const mh = menu.offsetHeight || 180;
        const left = Math.min(window.innerWidth - mw - 10, Math.max(8, anchorX));
        const top = Math.min(window.innerHeight - mh - 10, Math.max(8, anchorY));
        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
    }

    function renderDocsFileRowHtml(f) {
        const rawPath = String(f?.path || '');
        const lastSlash = rawPath.lastIndexOf('/');
        const dirPart = lastSlash >= 0 ? rawPath.slice(0, lastSlash + 1) : '';
        const namePart = lastSlash >= 0 ? rawPath.slice(lastSlash + 1) : rawPath;
        const st = String(f?.status || 'M').toUpperCase();
        const stCls = st === '?' ? 'Q' : st;
        return `<div class="tui-docs-file" title="${escHtml(rawPath)}"><span class="tui-docs-fstat ${escHtml(stCls)}">${escHtml(st)}</span><span class="tui-docs-fpath">${dirPart ? `<span class="tui-docs-fdir">${escHtml(dirPart)}</span>` : ''}<span class="tui-docs-fname">${escHtml(namePart)}</span></span></div>`;
    }

    function renderDocsPendingPreviewHtml(details, mode) {
        const commits = Array.isArray(details?.pending_commits) ? details.pending_commits : [];
        const uncomm = Array.isArray(details?.uncommitted_files) ? details.uncommitted_files : [];
        const uniqFiles = Number(details?.unique_file_count) || 0;
        const blocks = [];

        if (uncomm.length) {
            const openAttr = (mode === 'uncommitted' || !commits.length) ? 'open' : '';
            blocks.push(`
                <details class="tui-docs-commit" ${openAttr}>
                    <summary>
                        <span class="tui-docs-sha uncomm">WIP</span>
                        <span class="tui-docs-subj">Uncommitted code changes</span>
                        <span class="tui-docs-fcnt">${uncomm.length} file${uncomm.length === 1 ? '' : 's'}</span>
                    </summary>
                    <div class="tui-docs-files">${uncomm.map(renderDocsFileRowHtml).join('')}</div>
                </details>`);
        }

        if (commits.length) {
            const autoOpenLimit = commits.length <= 3 ? commits.length : 1;
            commits.forEach((c, idx) => {
                const files = Array.isArray(c.files) ? c.files : [];
                const totalCnt = Number(c.file_count) || files.length;
                const extra = Math.max(0, totalCnt - files.length);
                const filesHtml = files.length
                    ? files.map(renderDocsFileRowHtml).join('') + (extra > 0 ? `<div class="tui-docs-fmore">…and ${extra} more file${extra === 1 ? '' : 's'}</div>` : '')
                    : `<div class="tui-docs-fmore">No files in workspace path</div>`;
                blocks.push(`
                    <details class="tui-docs-commit" ${idx < autoOpenLimit ? 'open' : ''}>
                        <summary title="${escHtml(`${c.short} — ${c.subject || ''}`)}">
                            <span class="tui-docs-sha">${escHtml(c.short || '')}</span>
                            <span class="tui-docs-subj">${escHtml(c.subject || '(no message)')}</span>
                            <span class="tui-docs-fcnt">${totalCnt}f</span>
                        </summary>
                        <div class="tui-docs-files">${filesHtml}</div>
                    </details>`);
            });
        }

        if (!blocks.length) {
            if (mode === 'init') {
                return `<div class="tui-docs-preview-empty">No commits found yet — MD init will inspect workspace folders &amp; files.</div>`;
            }
            return `<div class="tui-docs-preview-empty">No pending commits to include.</div>`;
        }

        const pillParts = [];
        if (commits.length) pillParts.push(`${commits.length} commit${commits.length === 1 ? '' : 's'}`);
        if (uniqFiles) pillParts.push(`${uniqFiles} file${uniqFiles === 1 ? '' : 's'}`);
        if (uncomm.length) pillParts.push(`${uncomm.length} WIP`);
        return `
            <div class="tui-docs-preview-head">
                <span>Included in chat</span>
                ${pillParts.length ? `<span class="tui-docs-preview-pill">${escHtml(pillParts.join(' · '))}</span>` : ''}
            </div>
            <div class="tui-docs-preview-list">${blocks.join('')}</div>`;
    }

    function renderDocsExtChipsHtml(exts) {
        const list = Array.isArray(exts) ? exts : [];
        return list.map(ext =>
            `<span class="tui-docs-ext-chip"><span>${escHtml(ext)}</span><button type="button" class="tui-docs-ext-rm" data-docs-rm-ext="${escHtml(ext)}" title="Stop ignoring ${escHtml(ext)}" aria-label="Remove ${escHtml(ext)}">×</button></span>`
        ).join('');
    }

    function openDocsDriftCtxMenu(ev, badgeEl) {
        if (!ev || !_docsStatus || !_docsStatus.is_repo || !_docsStatus.has_head) return;
        ev.preventDefault();
        ev.stopPropagation();
        closeDropdown();
        closeThreadContextMenu();
        let menu = $('tui-docs-ctx-menu');
        if (!menu) {
            menu = document.createElement('div');
            menu.id = 'tui-docs-ctx-menu';
            menu.className = 'tchat-ctx-menu tui-docs-ctx-menu';
            menu.setAttribute('role', 'menu');
            document.body.appendChild(menu);
        }
        let status = _docsStatus;
        const proj = _docsStatusProject || activeProjectName();
        let mode = badgeEl?.dataset.docsMode || 'since_last_doc';
        const headShort = status.head_short || 'HEAD';
        const anchorX = ev.clientX;
        const anchorY = ev.clientY;
        const seq = ++_docsCtxSeq;

        const renderDocsModeSwitchHtml = () => {
            const pref = getDocsBadgeMode();
            return `
                <div class="tui-docs-mode-switch" role="group" aria-label="MD badge click mode">
                    <button type="button" class="tui-docs-mode-btn ${pref === 'committed' ? 'active' : ''}" data-docs-set-mode="committed" title="Clicking MD updates docs from commits since last .md update">Committed</button>
                    <button type="button" class="tui-docs-mode-btn ${pref === 'uncommitted' ? 'active' : ''}" data-docs-set-mode="uncommitted" title="Clicking MD updates docs from current uncommitted files only">Uncommitted</button>
                </div>`;
        };

        const effectivePreviewMode = () => (getDocsBadgeMode() === 'uncommitted' ? 'uncommitted' : mode);

        const renderDocsCtxActionsHtml = (curStatus, curMode) => {
            const curHeadShort = curStatus.head_short || 'HEAD';
            const curBehind = Number(curStatus.commits_behind) || 0;
            const curUncommCode = Number(curStatus.uncommitted_code_count) || 0;
            const curIgnShort = curStatus.ignored_short || '';
            const curCanIgnore = (!curStatus.has_md_files && !curStatus.ignore_active) || curBehind > 0;
            const items = [];
            if (curCanIgnore) {
                items.push(`
                    <button type="button" class="tchat-ctx-item accent" data-docs-ctx="ignore" style="color:#fde68a;">
                        ${CHECK_ICON_SVG}<span>Ignore for current commit (${escHtml(curHeadShort)})</span>
                    </button>`);
            }
            if (curStatus.ignore_active) {
                items.push(`
                    <button type="button" class="tchat-ctx-item" data-docs-ctx="clear">
                        ${RESTORE_ICON_SVG}<span>Reset ignored commits (${escHtml(curIgnShort)})</span>
                    </button>`);
            }
            if (curMode === 'init') {
                items.push(`
                    <button type="button" class="tchat-ctx-item" data-docs-ctx="init">
                        ${RETRY_ICON_SVG}<span>Initialize .md docs</span>
                    </button>`);
            } else if (curBehind > 0) {
                items.push(`
                    <button type="button" class="tchat-ctx-item" data-docs-ctx="since_last_doc">
                        ${RETRY_ICON_SVG}<span>Update .md docs (${curBehind} commit${curBehind === 1 ? '' : 's'})</span>
                    </button>`);
            }
            if (curUncommCode > 0) {
                items.push(`
                    <button type="button" class="tchat-ctx-item" data-docs-ctx="uncommitted" style="color:#7dd3fc;">
                        ${RETRY_ICON_SVG}<span>Update .md docs (uncommitted only · ${curUncommCode}f)</span>
                    </button>`);
            } else if (curMode !== 'init' && curBehind <= 0) {
                items.push(`
                    <button type="button" class="tchat-ctx-item" data-docs-ctx="update">
                        ${RETRY_ICON_SVG}<span>Update .md docs now</span>
                    </button>`);
            }
            return items.join('');
        };

        const wireCtxActionBtns = () => {
            menu.querySelectorAll('[data-docs-ctx]').forEach(btn => {
                btn.onclick = async (clickEv) => {
                    clickEv.stopPropagation();
                    const act = btn.dataset.docsCtx;
                    closeDocsCtxMenu();
                    if (act === 'ignore') {
                        await setDocsDriftIgnore('ignore', proj, { commit: status.head_commit || 'HEAD' });
                    } else if (act === 'clear') {
                        await setDocsDriftIgnore('clear', proj);
                    } else if (act === 'init' || act === 'since_last_doc' || act === 'uncommitted') {
                        runCatchUpDocs(act, proj);
                    } else if (act === 'update') {
                        runCatchUpDocs(mode === 'ok' ? 'since_last_doc' : mode, proj);
                    }
                };
            });
        };

        const wireExtChips = () => {
            menu.querySelectorAll('[data-docs-rm-ext]').forEach(btn => {
                btn.onclick = (clickEv) => {
                    clickEv.stopPropagation();
                    updateIgnoredExts('remove', btn.dataset.docsRmExt);
                };
            });
        };

        const wireModeSwitch = () => {
            menu.querySelectorAll('[data-docs-set-mode]').forEach(btn => {
                btn.onclick = (clickEv) => {
                    clickEv.stopPropagation();
                    const nextPref = setDocsBadgeMode(btn.dataset.docsSetMode);
                    mode = badgeEl?.dataset.docsMode || (nextPref === 'uncommitted' ? 'uncommitted' : 'since_last_doc');
                    const swEl = menu.querySelector('#tui-docs-mode-switch-wrap');
                    if (swEl) {
                        swEl.innerHTML = renderDocsModeSwitchHtml();
                        wireModeSwitch();
                    }
                    const actionsEl = menu.querySelector('#tui-docs-ctx-actions');
                    if (actionsEl) {
                        actionsEl.innerHTML = renderDocsCtxActionsHtml(status, mode);
                        wireCtxActionBtns();
                    }
                    const previewEl = menu.querySelector('#tui-docs-preview');
                    if (previewEl) previewEl.innerHTML = renderDocsPendingPreviewHtml(status, effectivePreviewMode());
                    positionDocsCtxMenu(menu, anchorX, anchorY);
                    showChatToast(nextPref === 'uncommitted' ? 'MD click mode: Uncommitted only' : 'MD click mode: Committed changes');
                };
            });
        };

        const applyUpdatedDetails = (details) => {
            if (!details || typeof details !== 'object') return;
            status = details;
            _docsStatus = details;
            _docsStatusProject = proj;
            renderDocsDriftBadges();
            mode = badgeEl?.dataset.docsMode || mode;
            const actionsEl = menu.querySelector('#tui-docs-ctx-actions');
            if (actionsEl) {
                actionsEl.innerHTML = renderDocsCtxActionsHtml(details, mode);
                wireCtxActionBtns();
            }
            const chipsEl = menu.querySelector('#tui-docs-ext-chips');
            if (chipsEl) {
                chipsEl.innerHTML = renderDocsExtChipsHtml(details.ignored_extensions);
                wireExtChips();
            }
            const previewEl = menu.querySelector('#tui-docs-preview');
            if (previewEl) previewEl.innerHTML = renderDocsPendingPreviewHtml(details, effectivePreviewMode());
            positionDocsCtxMenu(menu, anchorX, anchorY);
        };

        const updateIgnoredExts = async (action, rawExt) => {
            if (!proj) return;
            const addBtn = menu.querySelector('#tui-docs-ext-add');
            const inp = menu.querySelector('#tui-docs-ext-input');
            if (addBtn) addBtn.disabled = true;
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(proj)}/git/docs-ignore-extensions`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        action,
                        extension: rawExt,
                        details: true,
                    }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
                if (inp && action === 'add') inp.value = '';
                if (seq === _docsCtxSeq && menu.classList.contains('show') && data.status) {
                    applyUpdatedDetails(data.status);
                } else if (data.status) {
                    _docsStatus = data.status;
                    renderDocsDriftBadges();
                }
                showChatToast(
                    action === 'remove'
                        ? `Removed ${rawExt} from MD ignore list`
                        : `Updated MD ignored extensions`
                );
            } catch (err) {
                showChatToast(err.message || 'Could not update ignored extensions');
            } finally {
                if (addBtn) addBtn.disabled = false;
            }
        };

        menu.innerHTML = `
            <div class="tchat-ctx-head">Docs drift · ${escHtml(headShort)}</div>
            <div id="tui-docs-mode-switch-wrap">${renderDocsModeSwitchHtml()}</div>
            <label class="tui-docs-toggle-row" id="tui-docs-auto-commit-row" title="After updating .md docs finishes cleanly, automatically trigger the AI Suggest &amp; Commit button">
                <input type="checkbox" id="tui-docs-auto-commit-chk" ${getDocsAutoCommit() ? 'checked' : ''} />
                <span>Auto-commit after MD update</span>
            </label>
            <div id="tui-docs-ctx-actions">${renderDocsCtxActionsHtml(status, mode)}</div>
            <div class="tui-docs-exts">
                <div class="tui-docs-exts-head">Ignored extensions (global)</div>
                <div class="tui-docs-ext-chips" id="tui-docs-ext-chips">${renderDocsExtChipsHtml(status.ignored_extensions)}</div>
                <form class="tui-docs-ext-form" id="tui-docs-ext-form">
                    <input type="text" class="tui-docs-ext-input" id="tui-docs-ext-input" placeholder=".json, .svg, .css" autocomplete="off" />
                    <button type="submit" class="tui-docs-ext-add" id="tui-docs-ext-add">Add</button>
                </form>
            </div>
            <div class="tui-docs-preview" id="tui-docs-preview">
                <div class="tui-docs-preview-empty">Loading commits &amp; files…</div>
            </div>`;

        wireModeSwitch();
        wireCtxActionBtns();
        menu.querySelector('#tui-docs-auto-commit-row')?.addEventListener('click', (clickEv) => {
            clickEv.stopPropagation();
        });
        menu.querySelector('#tui-docs-auto-commit-chk')?.addEventListener('change', (chgEv) => {
            const on = setDocsAutoCommit(chgEv.target.checked);
            showChatToast(on ? 'Auto-commit after MD update: ON' : 'Auto-commit after MD update: OFF');
        });

        wireExtChips();
        const extForm = menu.querySelector('#tui-docs-ext-form');
        extForm?.addEventListener('submit', (subEv) => {
            subEv.preventDefault();
            subEv.stopPropagation();
            const val = menu.querySelector('#tui-docs-ext-input')?.value?.trim() || '';
            if (!val) return;
            updateIgnoredExts('add', val);
        });
        menu.querySelector('#tui-docs-ext-input')?.addEventListener('click', (clickEv) => {
            clickEv.stopPropagation();
        });

        menu.classList.add('show');
        positionDocsCtxMenu(menu, anchorX, anchorY);

        if (proj) {
            fetch(`/api/project/${encodeURIComponent(proj)}/git/docs-status?details=1`, { cache: 'no-store' })
                .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
                .then(details => {
                    if (seq !== _docsCtxSeq || !menu.classList.contains('show')) return;
                    applyUpdatedDetails(details);
                })
                .catch(() => {
                    if (seq !== _docsCtxSeq || !menu.classList.contains('show')) return;
                    const previewEl = menu.querySelector('#tui-docs-preview');
                    if (previewEl) previewEl.innerHTML = `<div class="tui-docs-preview-empty">Could not load commit files.</div>`;
                });
        }
    }

    function applyDocsBadgeAppearance(el, status, { modal = false } = {}) {
        if (!el) return;
        if (_docsBusy) {
            el.hidden = false;
            el.disabled = true;
            el.className = 'tui-docs-badge busy';
            el.removeAttribute('aria-label');
            el.textContent = 'MD…';
            el.title = 'Updating .md documentation with AI…';
            return;
        }
        el.disabled = false;
        if (!status || !status.is_repo || !status.has_head) {
            el.hidden = true;
            return;
        }
        const behind = Number(status.commits_behind) || 0;
        const uncommCode = Number(status.uncommitted_code_count) || 0;
        const uncommMd = Number(status.uncommitted_md_count) || 0;
        const prefMode = getDocsBadgeMode();
        const showCheckBadge = (titleText, ariaText = 'MD docs up to date') => {
            el.hidden = false;
            el.className = 'tui-docs-badge ok';
            el.dataset.docsMode = 'ok';
            el.setAttribute('aria-label', ariaText);
            el.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
            el.title = titleText;
        };

        if (!status.has_md_files && !status.ignore_active) {
            el.hidden = false;
            el.className = 'tui-docs-badge hint';
            el.removeAttribute('aria-label');
            el.textContent = modal ? 'MD · Init docs' : 'MD init';
            el.dataset.docsMode = 'init';
            el.title = 'No .md docs found yet. Click to initialize Terminal_TUI docs layout. Right-click for mode or ignore options.';
        } else if (prefMode === 'uncommitted') {
            if (uncommCode > 0) {
                el.hidden = false;
                el.className = 'tui-docs-badge uncommitted';
                el.removeAttribute('aria-label');
                el.textContent = modal ? `MD · ${uncommCode} WIP` : `MD* · ${uncommCode}`;
                el.dataset.docsMode = 'uncommitted';
                const mdNote = uncommMd > 0 ? ` (${uncommMd} .md already changed)` : '';
                el.title = `Mode: Uncommitted only · ${uncommCode} uncommitted code file${uncommCode === 1 ? '' : 's'}${mdNote}. Click to update .md docs · Right-click to switch mode or configure.`;
            } else {
                const behindNote = behind > 0 ? ` (${behind} commit${behind === 1 ? '' : 's'} behind)` : '';
                showCheckBadge(
                    `Mode: Uncommitted only · No uncommitted code changes${behindNote}. Click or right-click to switch mode or configure.`,
                    'MD docs up to date (uncommitted mode)'
                );
            }
        } else if (behind > 0) {
            const cls = behind >= 6 ? 'stale' : (behind >= 3 ? 'warn' : '');
            el.hidden = false;
            el.className = `tui-docs-badge${cls ? ' ' + cls : ''}`;
            el.removeAttribute('aria-label');
            el.textContent = modal ? `MD · ${behind} behind` : `MD · ${behind}`;
            el.dataset.docsMode = 'since_last_doc';
            const baseShort = status.baseline_short || status.last_doc_short || '';
            const baseSubj = status.baseline_subject || status.last_doc_subject || '';
            const baseLabel = status.ignore_active ? 'last skipped' : 'last';
            const lastInfo = baseShort
                ? ` (${baseLabel}: ${baseShort}${baseSubj ? ` — ${baseSubj}` : ''})`
                : ' (no .md commit yet)';
            const uncommHint = uncommCode > 0 ? ` · ${uncommCode} uncommitted code file${uncommCode === 1 ? '' : 's'}` : '';
            el.title = `Mode: Committed · ${behind} commit${behind === 1 ? '' : 's'} since ${status.ignore_active ? 'skipped commit' : 'last .md update'}${lastInfo}${uncommHint}. Click to update .md docs · Right-click to switch mode or configure.`;
        } else if (uncommCode > 0 && uncommMd === 0) {
            el.hidden = false;
            el.className = 'tui-docs-badge hint';
            el.removeAttribute('aria-label');
            el.textContent = 'MD?';
            el.dataset.docsMode = 'uncommitted';
            el.title = `Mode: Committed · ${uncommCode} uncommitted code file${uncommCode === 1 ? '' : 's'} without .md updates. Click to update docs from uncommitted changes · Right-click to switch mode or configure.`;
        } else if (modal && status.ignore_active) {
            el.hidden = false;
            el.className = 'tui-docs-badge ignored';
            el.removeAttribute('aria-label');
            el.textContent = 'MD · skipped';
            el.dataset.docsMode = 'since_last_doc';
            el.title = `Docs drift ignored through ${status.ignored_short || 'HEAD'}. Right-click to switch mode or reset ignored commits.`;
        } else {
            const lastShort = status.last_doc_short || '';
            const lastInfo = lastShort ? ` (last: ${lastShort})` : '';
            if (status.ignore_active) {
                showCheckBadge(
                    `Mode: Committed · Docs drift ignored through ${status.ignored_short || 'HEAD'}. Click or right-click to switch mode, configure, or reset.`,
                    'MD docs skipped'
                );
            } else if (uncommCode > 0 && uncommMd > 0) {
                showCheckBadge(
                    `Mode: Committed · MD docs up to date (${uncommCode} uncommitted code file${uncommCode === 1 ? '' : 's'}, .md updated). Click or right-click to switch mode or configure.`
                );
            } else {
                showCheckBadge(
                    `Mode: Committed · MD docs up to date${lastInfo}. Click or right-click to switch mode or configure.`
                );
            }
        }
    }

    function ensureDocsDriftBadges() {
        const monitorBtn = $('monitor-git-ai-commit-btn');
        if (monitorBtn && !$('tui-docs-drift-badge')) {
            const badge = document.createElement('button');
            badge.type = 'button';
            badge.id = 'tui-docs-drift-badge';
            badge.className = 'tui-docs-badge';
            badge.hidden = true;
            badge.addEventListener('click', (e) => {
                e.stopPropagation();
                const m = badge.dataset.docsMode || 'since_last_doc';
                if (m === 'ok') {
                    openDocsDriftCtxMenu(e, badge);
                    return;
                }
                runCatchUpDocs(m);
            });
            badge.addEventListener('contextmenu', (e) => openDocsDriftCtxMenu(e, badge));
            monitorBtn.insertAdjacentElement('afterend', badge);
        }
        const comboBtn = $('git-modal-ai-suggest-commit-btn') || $('git-modal-ai-suggest-btn');
        if (comboBtn && !$('git-modal-docs-badge')) {
            const badge = document.createElement('button');
            badge.type = 'button';
            badge.id = 'git-modal-docs-badge';
            badge.className = 'tui-docs-badge';
            badge.hidden = true;
            badge.addEventListener('click', (e) => {
                e.stopPropagation();
                const m = badge.dataset.docsMode || 'since_last_doc';
                if (m === 'ok') {
                    openDocsDriftCtxMenu(e, badge);
                    return;
                }
                runCatchUpDocs(m);
            });
            badge.addEventListener('contextmenu', (e) => openDocsDriftCtxMenu(e, badge));
            comboBtn.insertAdjacentElement('afterend', badge);
        }
    }

    function renderDocsDriftBadges() {
        ensureDocsDriftBadges();
        applyDocsBadgeAppearance($('tui-docs-drift-badge'), _docsStatus, { modal: false });
        applyDocsBadgeAppearance($('git-modal-docs-badge'), _docsStatus, { modal: true });
    }

    async function refreshDocsStatus(projName) {
        const target = String(projName || activeProjectName() || '').trim();
        if (!target) {
            _docsStatus = null;
            _docsStatusProject = '';
            renderDocsDriftBadges();
            return null;
        }
        const seq = ++_docsFetchSeq;
        try {
            const res = await fetch(`/api/project/${encodeURIComponent(target)}/git/docs-status`, { cache: 'no-store' });
            if (seq !== _docsFetchSeq) return null;
            if (!res.ok) return null;
            const data = await res.json();
            if (seq !== _docsFetchSeq) return null;
            _docsStatus = data;
            _docsStatusProject = target;
            renderDocsDriftBadges();
            return data;
        } catch (_) {
            return null;
        }
    }

    async function runCatchUpDocs(mode = 'since_last_doc', projName, customPrompt = '') {
        const target = String(projName || activeProjectName() || '').trim();
        if (!target || _docsBusy) return;
        _docsBusy = true;
        let shouldAutoCommit = false;
        renderDocsDriftBadges();
        try {
            const cleanCustom = String(customPrompt || '').trim();
            const res = cleanCustom
                ? await fetch(`/api/project/${encodeURIComponent(target)}/git/docs-context`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ mode, custom_prompt: cleanCustom }),
                    cache: 'no-store',
                })
                : await fetch(`/api/project/${encodeURIComponent(target)}/git/docs-context?mode=${encodeURIComponent(mode)}`, {
                    cache: 'no-store',
                });
            const ctx = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(ctx.error || `HTTP ${res.status}`);
            if (!ctx.prompt) throw new Error('Could not build documentation update prompt.');

            hideDocsToast();
            $('git-commit-window-modal')?.classList.remove('show');
            $('git-modal')?.classList.remove('show');

            await ensureBootstrapLoaded();
            const curActive = activeProjectName();
            if (!state.open && curActive && curActive.toLowerCase() === target.toLowerCase()) {
                await window.toggleTUIChatView(true);
            } else {
                if (!state.open) {
                    state.open = true;
                    try { localStorage.setItem('tui-chat-open', '1'); } catch (_) {}
                    applyViewVisibility();
                }
                if (!state.project || state.project.toLowerCase() !== target.toLowerCase()) {
                    await syncChatProject(target);
                }
            }

            let model = resolveDocsAIModel();
            const modelProv = providerForModelId(model);
            if (state.enabledProviders && state.enabledProviders[modelProv] === false) {
                model = state.selectedModel || state.models[0]?.val || model;
            }

            const behind = Number(ctx.commits_behind) || 0;
            const threadTitle = mode === 'init'
                ? 'Initialize project docs'
                : (mode === 'organize'
                    ? 'Organize project docs'
                    : (mode === 'since_last_doc'
                        ? (behind > 0 ? `Docs catch-up (${behind} commit${behind === 1 ? '' : 's'})` : 'Update .md docs')
                        : (mode === 'uncommitted' ? 'Update .md docs (uncommitted)' : (mode === 'last_commit' ? 'Update .md docs (HEAD)' : 'Update .md docs'))));

            await createNewChat({ model, title: threadTitle, clearDraft: true });
            if (!state.activeChat) throw new Error('Could not create a new chat thread.');
            const docsChatId = state.activeChat.id;
            if (state.activeChat.access_mode === 'read') {
                await patchActiveChat({ access_mode: 'full' });
            }

            await sendMessage({
                queuedSend: true,
                orchestrate: false,
                text: ctx.prompt,
                segments: [],
                attachments: [],
                referencedFiles: [],
                skills: [],
                referencedThreads: [],
                referencedElements: [],
            });
            const lastMsg = (state.activeChat?.id === docsChatId && Array.isArray(state.activeChat.messages))
                ? [...state.activeChat.messages].reverse().find(m => m && m.role === 'assistant')
                : null;
            shouldAutoCommit = Boolean(
                getDocsAutoCommit()
                && (!lastMsg || (!lastMsg.error && !lastMsg.stopped))
            );
        } catch (err) {
            showDocsToast(err.message || 'Could not update .md docs.', '', null, 'err', 7000);
        } finally {
            _docsBusy = false;
            const updatedStatus = await refreshDocsStatus(target);
            if (shouldAutoCommit) {
                const hasUncommitted = Boolean(
                    (Number(updatedStatus?.uncommitted_md_count) || 0) > 0
                    || (Number(updatedStatus?.uncommitted_code_count) || 0) > 0
                );
                const curActive = activeProjectName();
                const commitBtn = $('monitor-git-ai-commit-btn');
                if (hasUncommitted && commitBtn && (!curActive || curActive.toLowerCase() === target.toLowerCase())) {
                    showChatToast('MD update finished — triggering AI commit…');
                    setTimeout(() => {
                        if (!commitBtn.disabled) commitBtn.click();
                    }, 180);
                } else if (!hasUncommitted) {
                    showChatToast('MD update finished — no uncommitted changes to commit.');
                }
            }
        }
    }

    async function onAfterGitCommit(projName, touchedMdInCommit) {
        const status = await refreshDocsStatus(projName);
        if (!status || !status.is_repo || !status.has_head) return;
        if (state.chatNotify?.docsToast === false) return;
        if (touchedMdInCommit === true) return;
        const behind = Number(status.commits_behind) || 0;
        if (behind <= 0) return;
        showDocsToast(
            `Committed · ${behind} commit${behind === 1 ? '' : 's'} without .md update`,
            'Update .md docs',
            () => runCatchUpDocs('since_last_doc', projName),
            'info',
            12000
        );
    }

    function initDocsDriftHelper() {
        ensureDocsDriftBadges();
        if (!window._tuiDocsFetchWrapped) {
            window._tuiDocsFetchWrapped = true;
            const origFetch = window.fetch;
            window.fetch = function (resource, init) {
                const url = typeof resource === 'string' ? resource : (resource?.url || '');
                const p = origFetch.apply(this, arguments);
                if (String(url).includes('/git/commit') && String(init?.method || 'GET').toUpperCase() === 'POST') {
                    let reqFiles = null;
                    try {
                        if (typeof init?.body === 'string') {
                            const bodyObj = JSON.parse(init.body);
                            if (Array.isArray(bodyObj?.files)) reqFiles = bodyObj.files;
                        }
                    } catch (_) {}
                    p.then(async (res) => {
                        if (!res.ok) return;
                        const data = await res.clone().json().catch(() => null);
                        if (!data?.committed) return;
                        const m = String(url).match(/\/api\/project\/([^/]+)\/git\/commit/);
                        const proj = m ? decodeURIComponent(m[1]) : activeProjectName();
                        if (!proj) return;
                        const touchedMdInCommit = Array.isArray(reqFiles) && reqFiles.length > 0
                            ? reqFiles.some(f => String(f || '').toLowerCase().endsWith('.md'))
                            : null;
                        setTimeout(() => onAfterGitCommit(proj, touchedMdInCommit), 250);
                    }).catch(() => {});
                }
                return p;
            };
        }
        const proj = activeProjectName();
        if (proj) refreshDocsStatus(proj);
    }

    function initGitSuggestAndCommitBtn() {
        ensureGitSuggestAndCommitBtn();
        ensureDocsDriftBadges();
        const modal = $('git-commit-window-modal') || $('git-modal');
        if (modal && !modal.dataset.gscBound && typeof MutationObserver === 'function') {
            modal.dataset.gscBound = '1';
            const mo = new MutationObserver(() => {
                ensureGitSuggestAndCommitBtn();
                ensureDocsDriftBadges();
                const isOpen = modal.classList.contains('show');
                if (isOpen && modal.dataset.docsWasOpen !== '1') {
                    modal.dataset.docsWasOpen = '1';
                    const proj = activeProjectName();
                    if (proj) refreshDocsStatus(proj);
                } else if (!isOpen && modal.dataset.docsWasOpen === '1') {
                    modal.dataset.docsWasOpen = '0';
                }
            });
            mo.observe(modal, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
        }
    }

    const KIRO_LAST_CLICKED_KEY = 'tui-kiro-last-clicked';
    const AISTUDIO_LAST_CLICKED_KEY = 'tui-aistudio-last-clicked';

    function buttonActionSignature(btn) {
        if (!btn) return '';
        return [
            btn.id,
            btn.className,
            btn.dataset?.tuiOrigTitle || btn.getAttribute('title') || btn.dataset?.tuiTip,
            btn.getAttribute('aria-label'),
            btn.getAttribute('onclick'),
            btn.dataset?.action,
            btn.dataset?.provider,
            btn.dataset?.kind,
            btn.textContent?.trim(),
            btn.querySelector('svg title')?.textContent,
            btn.querySelector('img')?.getAttribute('alt'),
            btn.querySelector('img')?.getAttribute('src'),
        ].filter(Boolean).join(' ').toLowerCase();
    }

    function findModalActionButtons(root, kind) {
        if (!root) return [];
        return [...root.querySelectorAll('button')].filter((btn) => {
            if (btn.closest('.modal-header')) return false;
            const sig = buttonActionSignature(btn);
            if (/\b(add|create|save|remove|delete|close|cancel|refresh)\b/.test(sig)) return false;
            if (/\b(extra\s*accounts|manage\s*extra|saved\s*accounts|kiro\s*&\s*google)\b/.test(sig)) return false;
            // Exclude the footer button that opens the "Kiro & Google AI Studio accounts" modal.
            if (sig.includes('kiro') && sig.includes('studio')) return false;
            if (kind === 'kiro') {
                return sig.includes('kiro') || btn.innerHTML.toLowerCase().includes('#9046ff');
            }
            if (kind === 'aistudio') {
                return /(ai[\s_-]*studio|aistudio|\bstudio\b)/.test(sig);
            }
            return false;
        });
    }

    function findAccountRowForButton(btn, modal, kind) {
        let cur = btn.parentElement;
        for (let i = 0; i < 6 && cur && cur !== modal; i++) {
            if (findModalActionButtons(cur, kind).length > 1) break;
            if (cur.dataset?.accountId || cur.dataset?.id || cur.dataset?.email) return cur;
            if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(cur.textContent || '')) return cur;
            cur = cur.parentElement;
        }
        return btn.parentElement?.parentElement || btn.parentElement;
    }

    function extractAccountRowLabel(row) {
        if (!row) return '';
        const clone = row.cloneNode(true);
        clone.querySelectorAll('button, svg').forEach((n) => n.remove());
        const raw = String(clone.textContent || '').replace(/\s+/g, ' ').trim();
        if (!raw) return '';
        const firstPart = raw.split(/[·•|]/)[0].trim();
        const match = firstPart.match(/^([^\s@]+)/);
        return (match ? match[1] : '').trim().toLowerCase();
    }

    function getAccountButtonIdentity(btn, modal, allButtons, kind) {
        const row = findAccountRowForButton(btn, modal, kind);
        const ds = btn.dataset || {};
        const rds = row?.dataset || {};
        const onclick = String(btn.getAttribute('onclick') || '').trim();
        const origTitle = String(ds.tuiOrigTitle || btn.getAttribute('title') || '');
        const rowText = String(row?.textContent || '');
        const email = String(
            ds.email || rds.email ||
            onclick.match(/[^\s'"@]+@[^\s'"@]+\.[^\s'"@]+/)?.[0] ||
            origTitle.match(/[^\s'"@]+@[^\s'"@]+\.[^\s'"@]+/)?.[0] ||
            rowText.match(/[^\s@]+@[^\s@]+\.[^\s@]+/)?.[0] ||
            ''
        ).trim().toLowerCase();
        const accountId = String(ds.accountId || rds.accountId || ds.id || rds.id || '').trim();
        const rowLabel = extractAccountRowLabel(row);
        const index = Array.isArray(allButtons) ? allButtons.indexOf(btn) : -1;
        return {
            modalId: modal?.id || '',
            email,
            accountId,
            rowLabel,
            onclick,
            index,
        };
    }

    let _syncingAccountButtons = false;

    function syncButtonMemoryInModal(modal, kind, storageKey, activeCls, fallbackLabel) {
        if (!modal) return;
        const buttons = findModalActionButtons(modal, kind);
        if (!buttons.length) return;

        let saved = null;
        try {
            const raw = localStorage.getItem(storageKey);
            if (raw) saved = JSON.parse(raw);
        } catch (_) {}

        const identities = buttons.map((btn) => getAccountButtonIdentity(btn, modal, buttons, kind));
        let matchedBtn = null;
        if (saved && typeof saved === 'object') {
            // 1. Cross-modal exact email match (so only ONE account per agent stays lit across both modals)
            if (saved.email) {
                const idx = identities.findIndex((id) => id.email && id.email === saved.email);
                if (idx >= 0) matchedBtn = buttons[idx];
            }
            // 2. Fallback within the originating modal so highlights show immediately while Codex quotas load
            if (!matchedBtn && (!saved.modalId || saved.modalId === modal.id)) {
                if (saved.accountId) {
                    const idx = identities.findIndex((id) => id.accountId && id.accountId === saved.accountId);
                    if (idx >= 0) matchedBtn = buttons[idx];
                }
                if (!matchedBtn && saved.rowLabel) {
                    const idx = identities.findIndex((id) => id.rowLabel && id.rowLabel === saved.rowLabel);
                    if (idx >= 0) matchedBtn = buttons[idx];
                }
                if (!matchedBtn && saved.onclick) {
                    const idx = identities.findIndex((id) => id.onclick && id.onclick === saved.onclick);
                    if (idx >= 0) matchedBtn = buttons[idx];
                }
                if (!matchedBtn && typeof saved.index === 'number' && saved.index >= 0 && saved.index < buttons.length) {
                    matchedBtn = buttons[saved.index];
                }
            }
        }

        buttons.forEach((btn) => {
            if (btn.dataset.tuiOrigTitle === undefined) {
                btn.dataset.tuiOrigTitle = btn.getAttribute('title') || btn.dataset?.tuiTip || '';
            }
            const isMatch = btn === matchedBtn;
            btn.classList.toggle(activeCls, isMatch);
            // Suppress the comparison modal's built-in AI Studio border when our unified tracker points elsewhere.
            if (kind === 'aistudio' && modal.id === 'codex-usage-comparison-modal') {
                if (saved && !isMatch) btn.setAttribute('data-tui-suppress-last', '1');
                else btn.removeAttribute('data-tui-suppress-last');
            }
            const baseTitle = btn.dataset.tuiOrigTitle;
            const nextTitle = isMatch
                ? (baseTitle ? `${baseTitle} (Last opened)` : `${fallbackLabel} (Last opened)`)
                : baseTitle;
            if (nextTitle) {
                if (btn.getAttribute('title') !== nextTitle) btn.title = nextTitle;
            } else if (btn.hasAttribute('title')) {
                btn.removeAttribute('title');
            }
        });
    }

    function syncAllModalAccountHighlights() {
        if (_syncingAccountButtons) return;
        _syncingAccountButtons = true;
        try {
            const codexModal = $('codex-usage-comparison-modal');
            const extraModal = $('kiro-studio-accounts-modal');
            syncButtonMemoryInModal(codexModal, 'kiro', KIRO_LAST_CLICKED_KEY, 'tui-kiro-last-clicked', 'Kiro login');
            syncButtonMemoryInModal(extraModal, 'kiro', KIRO_LAST_CLICKED_KEY, 'tui-kiro-last-clicked', 'Kiro login');
            syncButtonMemoryInModal(codexModal, 'aistudio', AISTUDIO_LAST_CLICKED_KEY, 'tui-aistudio-last-clicked', 'AI Studio');
            syncButtonMemoryInModal(extraModal, 'aistudio', AISTUDIO_LAST_CLICKED_KEY, 'tui-aistudio-last-clicked', 'AI Studio');
        } finally {
            _syncingAccountButtons = false;
        }
    }

    function observeAccountModal(modalId) {
        const modal = $(modalId);
        if (!modal || modal.dataset.tuiAcctObs) return;
        modal.dataset.tuiAcctObs = '1';
        if (typeof MutationObserver === 'function') {
            const mo = new MutationObserver(() => {
                if (!_syncingAccountButtons) syncAllModalAccountHighlights();
            });
            mo.observe(modal, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
        }
    }

    function initAccountModalHighlights() {
        observeAccountModal('codex-usage-comparison-modal');
        observeAccountModal('kiro-studio-accounts-modal');

        if (!document.body.dataset.tuiAcctClickBound) {
            document.body.dataset.tuiAcctClickBound = '1';
            document.addEventListener('click', (e) => {
                observeAccountModal('codex-usage-comparison-modal');
                observeAccountModal('kiro-studio-accounts-modal');
                const modal = e.target.closest('#codex-usage-comparison-modal, #kiro-studio-accounts-modal');
                if (!modal) return;
                const btn = e.target.closest('button');
                if (!btn) return;

                const kiroButtons = findModalActionButtons(modal, 'kiro');
                if (kiroButtons.includes(btn)) {
                    const identity = getAccountButtonIdentity(btn, modal, kiroButtons, 'kiro');
                    try {
                        localStorage.setItem(KIRO_LAST_CLICKED_KEY, JSON.stringify({ ...identity, ts: Date.now() }));
                    } catch (_) {}
                    syncAllModalAccountHighlights();
                    return;
                }

                const aiButtons = findModalActionButtons(modal, 'aistudio');
                if (aiButtons.includes(btn)) {
                    const identity = getAccountButtonIdentity(btn, modal, aiButtons, 'aistudio');
                    try {
                        localStorage.setItem(AISTUDIO_LAST_CLICKED_KEY, JSON.stringify({ ...identity, ts: Date.now() }));
                    } catch (_) {}
                    syncAllModalAccountHighlights();
                }
            }, true);
        }
        syncAllModalAccountHighlights();
    }

    let _wsIconMap = new Map();
    let _wsIconMapFetchedAt = 0;
    let _wsIconFetchPromise = null;
    let _wsIconSyncing = false;
    let _wsIconObservedBtn = null;

    function loadWorkspaceIconMap(force = false) {
        if (!force && _wsIconMap.size && (Date.now() - _wsIconMapFetchedAt) < 15000) {
            return Promise.resolve(_wsIconMap);
        }
        if (_wsIconFetchPromise) return _wsIconFetchPromise;
        _wsIconFetchPromise = fetch('/api/projects', { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .then((list) => {
                if (Array.isArray(list)) {
                    const next = new Map();
                    for (const p of list) {
                        if (p && p.name) {
                            next.set(String(p.name).toLowerCase(), {
                                name: String(p.name),
                                iconPath: String(p.iconPath || '').trim(),
                            });
                        }
                    }
                    _wsIconMap = next;
                    _wsIconMapFetchedAt = Date.now();
                }
                return _wsIconMap;
            })
            .catch(() => _wsIconMap)
            .finally(() => { _wsIconFetchPromise = null; });
        return _wsIconFetchPromise;
    }

    function findWorkspaceSelectorBtn(projName) {
        const explicitIds = [
            'workspace-dropdown-btn',
            'project-dropdown-btn',
            'workspace-selector-btn',
            'project-selector-btn',
            'active-project-btn',
            'workspace-picker-btn',
        ];
        for (const id of explicitIds) {
            const el = $(id);
            if (el) return el;
        }
        const robotBtn = $('agent-session-picker-btn');
        if (!robotBtn) return null;

        const target = String(projName || '').trim().toLowerCase();
        let sib = robotBtn.previousElementSibling;
        while (sib) {
            const btn = sib.tagName === 'BUTTON' ? sib : sib.querySelector('button');
            if (btn && !btn.closest('.dropdown-menu')) {
                const txt = String(btn.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
                if (txt && (!target || txt === target || txt.includes(target))) {
                    return btn;
                }
            }
            sib = sib.previousElementSibling;
        }
        if (target && robotBtn.parentElement) {
            return [...robotBtn.parentElement.querySelectorAll('button')].find((b) => {
                if (b.id === 'agent-session-picker-btn' || b.id === 'tui-chat-toggle-btn') return false;
                return String(b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase() === target;
            }) || null;
        }
        return null;
    }

    function findLeadingWorkspaceIcon(btn) {
        if (!btn) return null;
        const candidates = [...btn.querySelectorAll('svg, img')].filter((el) => !el.classList.contains('tui-ws-active-icon'));
        if (!candidates.length) return null;
        if (candidates.length === 1) {
            const firstText = [...btn.childNodes].find((n) => (n.textContent || '').trim().length > 0);
            if (firstText && (candidates[0].compareDocumentPosition(firstText) & Node.DOCUMENT_POSITION_PRECEDING)) {
                return null;
            }
        }
        return candidates[0];
    }

    function applyWorkspaceSelectorIcon(projName) {
        if (_wsIconSyncing) return;
        const activeName = String(projName || activeProjectName() || '').trim();
        const btn = findWorkspaceSelectorBtn(activeName);
        if (!btn) return;

        if (btn !== _wsIconObservedBtn && typeof MutationObserver === 'function') {
            _wsIconObservedBtn = btn;
            const mo = new MutationObserver(() => {
                if (!_wsIconSyncing) applyWorkspaceSelectorIcon();
            });
            mo.observe(btn, { childList: true, subtree: true, characterData: true });
            btn.addEventListener('click', () => syncWorkspaceSelectorIcon(undefined, true));
        }

        _wsIconSyncing = true;
        try {
            const entry = activeName ? _wsIconMap.get(activeName.toLowerCase()) : null;
            const origIcon = findLeadingWorkspaceIcon(btn);
            let customImg = btn.querySelector('img.tui-ws-active-icon');

            if (entry && entry.iconPath) {
                const iconUrl = `/api/project/${encodeURIComponent(entry.name)}/icon?path=${encodeURIComponent(entry.iconPath)}`;
                if (!customImg) {
                    customImg = document.createElement('img');
                    customImg.className = 'tui-ws-active-icon';
                    customImg.alt = entry.name;
                    customImg.onerror = () => {
                        customImg.remove();
                        if (origIcon) origIcon.classList.remove('tui-ws-orig-icon-hidden');
                    };
                    if (origIcon && origIcon.parentNode) {
                        origIcon.parentNode.insertBefore(customImg, origIcon);
                    } else {
                        btn.prepend(customImg);
                    }
                }
                if (customImg.getAttribute('src') !== iconUrl) {
                    customImg.src = iconUrl;
                }
                customImg.alt = entry.name;
                if (origIcon) {
                    const rect = origIcon.getBoundingClientRect();
                    const size = rect.width >= 12 && rect.width <= 24 ? Math.round(rect.width) : 16;
                    customImg.style.width = size + 'px';
                    customImg.style.height = size + 'px';
                    origIcon.classList.add('tui-ws-orig-icon-hidden');
                }
            } else {
                if (customImg) customImg.remove();
                if (origIcon) origIcon.classList.remove('tui-ws-orig-icon-hidden');
            }
        } finally {
            _wsIconSyncing = false;
        }
    }

    async function syncWorkspaceSelectorIcon(projName, forceRefresh = false) {
        await loadWorkspaceIconMap(forceRefresh);
        applyWorkspaceSelectorIcon(projName);
    }

    function initWorkspaceSelectorIconSync() {
        syncWorkspaceSelectorIcon(undefined, true);
        let tries = 0;
        const t = setInterval(() => {
            tries += 1;
            const name = activeProjectName();
            if (name) {
                applyWorkspaceSelectorIcon(name);
                if (_wsIconObservedBtn) clearInterval(t);
            }
            if (tries >= 30) clearInterval(t);
        }, 250);
    }

    const CATEGORY_FILTER_IDS = ['dropdown-project-filter', 'sidebar-project-filter'];
    const CATEGORY_FALLBACK_COLORS = [
        '#1e3a5f', '#3b2459', '#14443c', '#5c2b29', '#4c3a14',
        '#1c3d5a', '#4a2146', '#1b4332', '#3f3f46', '#2a3466',
    ];
    const catState = {
        icons: {},
        iconsLower: {},
        categories: [],
        projects: [],
        projectByKey: new Map(),
        activeByInput: {},
        loaded: false,
        loading: null,
        resizeObserver: null,
        domRaf: null,
        applyingFilter: false,
    };

    let catSvgUid = 0;

    function sanitizeCategorySvg(rawSvg) {
        const raw = String(rawSvg || '').trim();
        if (!raw || !raw.toLowerCase().includes('<svg')) return '';
        try {
            const doc = new DOMParser().parseFromString(raw, 'image/svg+xml');
            if (doc.querySelector('parsererror')) return '';
            const svg = doc.documentElement;
            if (!svg || svg.tagName.toLowerCase() !== 'svg') return '';
            svg.querySelectorAll('script, foreignObject, iframe, object, embed, title').forEach((n) => n.remove());
            const nodes = [svg, ...svg.querySelectorAll('*')];
            for (const el of nodes) {
                for (const attr of [...el.attributes]) {
                    const name = attr.name.toLowerCase();
                    const val = String(attr.value || '').trim().toLowerCase();
                    if (name.startsWith('on') || ((name === 'href' || name === 'xlink:href') && val.startsWith('javascript:'))) {
                        el.removeAttribute(attr.name);
                    }
                }
            }
            // Scope internal SVG IDs so shared names like id="a" / id="b" never collide
            // with gradients/filters in other inline SVGs on the page.
            const idMap = new Map();
            const uidPrefix = `tuicatsvg_${++catSvgUid}_`;
            svg.querySelectorAll('[id]').forEach((node) => {
                const oldId = node.getAttribute('id');
                if (!oldId) return;
                const newId = uidPrefix + oldId;
                idMap.set(oldId, newId);
                node.setAttribute('id', newId);
            });
            if (idMap.size > 0) {
                const rewriteUrlRefs = (val) => String(val || '').replace(
                    /url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g,
                    (m, q, refId) => (idMap.has(refId) ? `url(${q}#${idMap.get(refId)}${q})` : m)
                );
                for (const el of [svg, ...svg.querySelectorAll('*')]) {
                    for (const attr of [...el.attributes]) {
                        const name = attr.name.toLowerCase();
                        const val = attr.value;
                        if ((name === 'href' || name === 'xlink:href') && val.startsWith('#')) {
                            const refId = val.slice(1);
                            if (idMap.has(refId)) el.setAttribute(attr.name, '#' + idMap.get(refId));
                        } else if (val.includes('url(')) {
                            const next = rewriteUrlRefs(val);
                            if (next !== val) el.setAttribute(attr.name, next);
                        }
                    }
                }
                svg.querySelectorAll('style').forEach((styleNode) => {
                    if (styleNode.textContent && styleNode.textContent.includes('url(')) {
                        styleNode.textContent = rewriteUrlRefs(styleNode.textContent);
                    }
                });
            }
            if (!svg.getAttribute('viewBox')) {
                const w = parseFloat(svg.getAttribute('width'));
                const h = parseFloat(svg.getAttribute('height'));
                if (w > 0 && h > 0) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
            }
            svg.removeAttribute('width');
            svg.removeAttribute('height');
            return svg.outerHTML;
        } catch (_) {
            return '';
        }
    }

    function categoryMonogram(name) {
        const words = String(name || '').trim().split(/[\s+\-_]+/).filter(Boolean);
        if (!words.length) return '?';
        if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
        return words[0].slice(0, 2).toUpperCase();
    }

    function categoryColor(name) {
        const s = String(name || '').toLowerCase();
        let h = 0;
        for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
        return CATEGORY_FALLBACK_COLORS[Math.abs(h) % CATEGORY_FALLBACK_COLORS.length];
    }

    function rebuildCategoryIconsLower() {
        const map = {};
        for (const [k, v] of Object.entries(catState.icons || {})) {
            if (k && v) map[String(k).trim().toLowerCase()] = String(v).trim();
        }
        catState.iconsLower = map;
    }

    async function loadCategoryData(force = false) {
        if (!force && catState.loaded) return catState;
        if (catState.loading) return catState.loading;
        catState.loading = Promise.all([
            fetch('/api/projects', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : [])).catch(() => []),
            fetch('/api/category-icons', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
        ]).then(([projects, icons]) => {
            catState.icons = (icons && typeof icons === 'object' && !Array.isArray(icons)) ? icons : {};
            rebuildCategoryIconsLower();

            const byKey = new Map();
            const projList = [];
            const projByKey = new Map();
            if (Array.isArray(projects)) {
                for (const p of projects) {
                    const pName = String(p?.name || '').trim();
                    const rawCat = String(p?.category || '').trim();
                    const catKey = rawCat.toLowerCase();
                    if (pName) {
                        const rec = { name: pName, nameKey: pName.toLowerCase(), category: rawCat, catKey };
                        projList.push(rec);
                        projByKey.set(rec.nameKey, rec);
                    }
                    if (!rawCat) continue;
                    const cur = byKey.get(catKey);
                    if (cur) cur.count += 1;
                    else byKey.set(catKey, { name: rawCat, key: catKey, count: 1 });
                }
            }
            for (const rawKey of Object.keys(catState.icons)) {
                const name = String(rawKey || '').trim();
                if (!name) continue;
                const key = name.toLowerCase();
                if (!byKey.has(key)) byKey.set(key, { name, key, count: 0 });
            }
            catState.projects = projList;
            catState.projectByKey = projByKey;
            catState.categories = [...byKey.values()].sort((a, b) => {
                if (b.count !== a.count) return b.count - a.count;
                return a.name.localeCompare(b.name);
            });
            catState.loaded = true;
            return catState;
        }).finally(() => {
            catState.loading = null;
        });
        return catState.loading;
    }

    function findCategoryStripAnchor(inputEl) {
        const parent = inputEl?.parentElement;
        if (parent) {
            const cs = getComputedStyle(parent);
            if ((cs.display === 'flex' || cs.display === 'inline-flex') && cs.flexDirection === 'row') {
                return parent;
            }
        }
        return inputEl;
    }

    function updateCategoryRowOverlap(rowEl) {
        if (!rowEl) return;
        const buttons = rowEl.querySelectorAll('.tui-cat-avatar');
        const count = buttons.length;
        if (count <= 1) {
            rowEl.style.setProperty('--cat-overlap', '0px');
            return;
        }
        const avail = rowEl.clientWidth - 8;
        const size = 26;
        if (avail <= 0) {
            rowEl.style.setProperty('--cat-overlap', '-8px');
            return;
        }
        const naturalGap = 3;
        const naturalW = count * size + (count - 1) * naturalGap;
        if (naturalW <= avail) {
            rowEl.style.setProperty('--cat-overlap', `${naturalGap}px`);
            return;
        }
        const neededMargin = (avail - size) / (count - 1) - size;
        const clamped = Math.max(-(size - 11), Math.min(-2, neededMargin));
        rowEl.style.setProperty('--cat-overlap', `${clamped.toFixed(1)}px`);
    }

    function leafTextLower(el) {
        let text = '';
        for (const node of el.childNodes) {
            if (node.nodeType === Node.TEXT_NODE) text += node.nodeValue || '';
        }
        return text.replace(/\s+/g, ' ').trim().toLowerCase();
    }

    function matchElementByAttrOrOnclick(el) {
        const ds = el.dataset || {};
        for (const raw of [ds.project, ds.projectName, ds.name]) {
            const key = String(raw || '').trim().toLowerCase();
            if (key && catState.projectByKey.has(key)) return catState.projectByKey.get(key);
        }
        const onclick = el.getAttribute('onclick') || '';
        if (onclick) {
            const m = onclick.match(/selectProject\(\s*['"]([^'"]+)['"]/i);
            if (m) {
                const key = m[1].trim().toLowerCase();
                if (catState.projectByKey.has(key)) return catState.projectByKey.get(key);
            }
        }
        return null;
    }

    function findFilterScope(stripEl) {
        if (!stripEl || !catState.projectByKey.size) return null;
        let cur = stripEl.parentElement;
        for (let depth = 0; depth < 6 && cur && cur !== document.body && cur.id !== 'tui-chat-panel'; depth++) {
            const distinct = new Set();
            cur.querySelectorAll('[data-project], [data-project-name], [data-name], [onclick], div, li, button, a, span').forEach((el) => {
                if (el === cur || el.closest('.tui-cat-icon-strip, #tui-cat-icons-modal, #dropdown-project-filter, #sidebar-project-filter, svg')) return;
                const byAttr = matchElementByAttrOrOnclick(el);
                if (byAttr) { distinct.add(byAttr.nameKey); return; }
                const txt = leafTextLower(el);
                if (txt && catState.projectByKey.has(txt)) distinct.add(txt);
            });
            if (distinct.size >= 2 || (distinct.size === 1 && catState.projects.length === 1)) {
                return cur;
            }
            cur = cur.parentElement;
        }
        return null;
    }

    function collectProjectRows(scope) {
        const rows = new Map();
        if (!scope) return rows;
        const isExcluded = (el) => (
            !el ||
            el.closest('.tui-cat-icon-strip, #tui-cat-icons-modal, #dropdown-project-filter, #sidebar-project-filter, svg')
        );

        const attrMatches = [];
        scope.querySelectorAll('[data-project], [data-project-name], [data-name], [onclick]').forEach((el) => {
            if (el === scope || isExcluded(el)) return;
            const proj = matchElementByAttrOrOnclick(el);
            if (proj) attrMatches.push({ el, proj });
        });
        if (attrMatches.length > 0) {
            const matchedSet = new Set(attrMatches.map((m) => m.el));
            for (const { el, proj } of attrMatches) {
                let p = el.parentElement;
                let hasMatchedAncestor = false;
                while (p && p !== scope) {
                    if (matchedSet.has(p)) { hasMatchedAncestor = true; break; }
                    p = p.parentElement;
                }
                if (!hasMatchedAncestor) rows.set(el, proj);
            }
            return rows;
        }

        const candidates = [];
        const seenNodes = new Set();
        scope.querySelectorAll('div, li, button, a, span, strong, p, h3, h4').forEach((el) => {
            if (el === scope || isExcluded(el)) return;
            const txt = leafTextLower(el);
            if (!txt || !catState.projectByKey.has(txt)) return;
            if (seenNodes.has(el.parentElement)) return;
            seenNodes.add(el);
            candidates.push({ el, proj: catState.projectByKey.get(txt) });
        });
        if (!candidates.length) return rows;

        const countDescendants = (container) => {
            let count = 0;
            for (const cand of candidates) {
                if (container.contains(cand.el)) count += 1;
                if (count > 1) return count;
            }
            return count;
        };

        for (const { el, proj } of candidates) {
            let cur = el;
            while (cur.parentElement && cur.parentElement !== scope) {
                const parent = cur.parentElement;
                if (parent.querySelector('.tui-cat-icon-strip, #dropdown-project-filter, #sidebar-project-filter')) break;
                if (countDescendants(parent) > 1) break;
                cur = parent;
            }
            if (!rows.has(cur)) rows.set(cur, proj);
        }
        return rows;
    }

    function applyCategoryDomFilter(inputId) {
        const strip = $(`tui-cat-strip-${inputId}`);
        if (!strip) return;
        const activeKey = catState.activeByInput[inputId] || '';
        const scope = findFilterScope(strip);
        if (!scope) return;

        catState.applyingFilter = true;
        try {
            scope.querySelectorAll('.tui-cat-filtered-out').forEach((el) => {
                el.classList.remove('tui-cat-filtered-out');
            });
            if (!activeKey) return;
            const rows = collectProjectRows(scope);
            for (const [el, proj] of rows.entries()) {
                if (proj.catKey !== activeKey) {
                    el.classList.add('tui-cat-filtered-out');
                }
            }
        } finally {
            catState.applyingFilter = false;
        }
    }

    function renderCategoryStrip(stripEl, inputId) {
        const inputEl = $(inputId);
        if (!stripEl || !inputEl) return;
        const activeKey = catState.activeByInput[inputId] || '';

        const iconCats = catState.categories
            .map((cat) => ({ cat, safeSvg: sanitizeCategorySvg(catState.iconsLower[cat.key] || '') }))
            .filter((item) => Boolean(item.safeSvg));

        const rowHtml = iconCats.map(({ cat, safeSvg }) => {
            const isActive = activeKey === cat.key;
            const title = `${cat.name} (${cat.count})`;
            return `<button type="button" class="tui-cat-avatar has-svg${isActive ? ' active' : ''}" data-cat-key="${escHtml(cat.key)}" data-cat-name="${escHtml(cat.name)}" title="${escHtml(title)}" aria-label="${escHtml(cat.name)}" aria-pressed="${isActive ? 'true' : 'false'}">${safeSvg}</button>`;
        }).join('');

        stripEl.innerHTML = `
            <div class="tui-cat-icon-row" role="group" aria-label="Category filters">${rowHtml}</div>
            <button type="button" class="tui-cat-manage-btn" title="Set category SVG icons" aria-label="Set category SVG icons">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
            </button>`;

        const rowEl = stripEl.querySelector('.tui-cat-icon-row');
        updateCategoryRowOverlap(rowEl);

        if (typeof ResizeObserver === 'function' && rowEl) {
            if (!catState.resizeObserver) {
                catState.resizeObserver = new ResizeObserver((entries) => {
                    for (const entry of entries) updateCategoryRowOverlap(entry.target);
                });
            }
            catState.resizeObserver.observe(rowEl);
        }

        stripEl.querySelectorAll('.tui-cat-avatar').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const key = btn.dataset.catKey || '';
                const prevKey = catState.activeByInput[inputId] || '';
                const nextKey = prevKey === key ? '' : key;
                catState.activeByInput[inputId] = nextKey;
                const liveInput = $(inputId);
                if (liveInput) {
                    const curVal = String(liveInput.value || '').trim().toLowerCase();
                    if (curVal && (curVal === prevKey || curVal === key)) {
                        liveInput.value = '';
                        liveInput.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                }
                renderCategoryStrip(stripEl, inputId);
                applyCategoryDomFilter(inputId);
                requestAnimationFrame(() => applyCategoryDomFilter(inputId));
            });
            btn.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                openCategoryIconsModal(btn.dataset.catKey || '');
            });
        });

        stripEl.querySelector('.tui-cat-manage-btn')?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openCategoryIconsModal('');
        });
    }

    function ensureCategoryStrips() {
        for (const inputId of CATEGORY_FILTER_IDS) {
            const inputEl = $(inputId);
            if (!inputEl) continue;
            if (!inputEl.dataset.tuiCatBound) {
                inputEl.dataset.tuiCatBound = '1';
                inputEl.addEventListener('input', () => {
                    if (catState.activeByInput[inputId]) {
                        requestAnimationFrame(() => applyCategoryDomFilter(inputId));
                    }
                });
            }
            const stripId = `tui-cat-strip-${inputId}`;
            let strip = $(stripId);
            const anchor = findCategoryStripAnchor(inputEl);
            if (!strip) {
                strip = document.createElement('div');
                strip.id = stripId;
                strip.className = 'tui-cat-icon-strip';
                strip.dataset.for = inputId;
                anchor.insertAdjacentElement('afterend', strip);
                renderCategoryStrip(strip, inputId);
            } else if (strip.previousElementSibling !== anchor) {
                anchor.insertAdjacentElement('afterend', strip);
            }
            updateCategoryRowOverlap(strip.querySelector('.tui-cat-icon-row'));
            if (catState.activeByInput[inputId]) {
                applyCategoryDomFilter(inputId);
            }
        }
    }

    function refreshAllCategoryStrips() {
        for (const inputId of CATEGORY_FILTER_IDS) {
            const strip = $(`tui-cat-strip-${inputId}`);
            if (strip) renderCategoryStrip(strip, inputId);
        }
    }

    function notifyHostProjectsChanged() {
        try {
            if (typeof window.fetchProjects === 'function') window.fetchProjects();
            else if (typeof window.loadProjects === 'function') window.loadProjects();
        } catch (_) {}
    }

    async function openCategoryIconsModal(focusKey = '') {
        await loadCategoryData(true);
        let modal = $('tui-cat-icons-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'tui-cat-icons-modal';
            modal.className = 'tui-cat-modal';
            modal.addEventListener('click', (e) => {
                if (e.target === modal) modal.classList.remove('show');
            });
            document.body.appendChild(modal);
        }

        const draft = {};
        const syncDraftFromState = () => {
            const validNames = new Set(catState.categories.map((c) => c.name));
            for (const k of Object.keys(draft)) {
                if (!validNames.has(k)) delete draft[k];
            }
            for (const cat of catState.categories) {
                if (!(cat.name in draft)) {
                    draft[cat.name] = catState.iconsLower[cat.key] || '';
                }
            }
        };
        syncDraftFromState();

        let searchFilter = '';
        let editMode = false;
        let editingCatKey = '';
        const selectedMergeKeys = new Set();
        let mergeTargetName = '';
        let mergeTargetCustom = false;
        let busyAction = false;

        const pickDefaultMergeTarget = () => {
            const picked = catState.categories.filter((c) => selectedMergeKeys.has(c.key));
            if (!picked.length) return '';
            const withIcon = picked.find((c) => Boolean(sanitizeCategorySvg(draft[c.name] ?? catState.iconsLower[c.key] ?? '')));
            return (withIcon || picked[0]).name;
        };

        const updateRowPreview = (row, name, rawSvg) => {
            const avatar = row?.querySelector('.tui-cat-avatar');
            if (!avatar) return;
            const safeSvg = sanitizeCategorySvg(rawSvg);
            avatar.classList.toggle('has-svg', Boolean(safeSvg));
            if (safeSvg) {
                avatar.removeAttribute('style');
                avatar.innerHTML = safeSvg;
            } else {
                avatar.style.background = categoryColor(name);
                avatar.textContent = categoryMonogram(name);
            }
        };

        const renderModal = () => {
            syncDraftFromState();
            const q = searchFilter.trim().toLowerCase();
            const visibleCats = q
                ? catState.categories.filter((c) => c.name.toLowerCase().includes(q))
                : catState.categories;

            const pickedCats = catState.categories.filter((c) => selectedMergeKeys.has(c.key));
            if (!mergeTargetCustom) mergeTargetName = pickDefaultMergeTarget();

            const mergeBarHtml = (editMode && pickedCats.length >= 2) ? `
                <div class="tui-cat-merge-bar">
                    <span class="tui-cat-merge-lbl">Merge <strong>${pickedCats.length}</strong> selected into:</span>
                    <div class="tui-cat-merge-picks">
                        ${pickedCats.map((c) => `<button type="button" class="tui-cat-merge-pick${mergeTargetName === c.name ? ' active' : ''}" data-merge-pick="${escHtml(c.name)}">${escHtml(c.name)}</button>`).join('')}
                    </div>
                    <input type="text" class="tui-cat-merge-target" id="tui-cat-merge-target" value="${escHtml(mergeTargetName)}" placeholder="Target category name…" />
                    <button type="button" class="tchat-edit-btn primary" id="tui-cat-merge-go" ${busyAction ? 'disabled' : ''}>Merge</button>
                    <button type="button" class="tui-cat-modal-clear" id="tui-cat-merge-clear">Clear</button>
                </div>` : '';

            const rowsHtml = visibleCats.length
                ? visibleCats.map((cat) => {
                    const rawSvg = draft[cat.name] || '';
                    const safeSvg = sanitizeCategorySvg(rawSvg);
                    const bgStyle = safeSvg ? '' : ` style="background:${categoryColor(cat.name)};"`;
                    const isChecked = editMode && selectedMergeKeys.has(cat.key);
                    const isRenaming = editMode && editingCatKey === cat.key;
                    const nameBlock = isRenaming
                        ? `<div class="tui-cat-rename-wrap">
                               <input type="text" class="tui-cat-rename-input" data-rename-input="${escHtml(cat.name)}" value="${escHtml(cat.name)}" />
                               <button type="button" class="tui-cat-rename-ok" data-rename-save="${escHtml(cat.name)}" title="Save rename" ${busyAction ? 'disabled' : ''}>✓</button>
                               <button type="button" class="tui-cat-rename-cancel" data-rename-cancel title="Cancel">✕</button>
                           </div>`
                        : `<div class="tui-cat-name-line">
                               <strong title="${escHtml(cat.name)}">${escHtml(cat.name)}</strong>
                               ${editMode ? `<button type="button" class="tui-cat-rename-btn" data-rename-start="${escHtml(cat.key)}" title="Rename category across all workspaces" aria-label="Rename ${escHtml(cat.name)}">✎</button>` : ''}
                           </div>`;
                    const checkboxHtml = editMode
                        ? `<input type="checkbox" class="tui-cat-merge-chk" data-merge-chk="${escHtml(cat.key)}" ${isChecked ? 'checked' : ''} title="Select to merge similar categories" />`
                        : '';
                    return `
                        <div class="tui-cat-modal-row${editMode ? ' is-edit' : ''}${isChecked ? ' merge-selected' : ''}" data-cat-row="${escHtml(cat.key)}">
                            ${checkboxHtml}
                            <div class="tui-cat-modal-preview">
                                <span class="tui-cat-avatar${safeSvg ? ' has-svg' : ''}"${bgStyle}>${safeSvg || escHtml(categoryMonogram(cat.name))}</span>
                                <div class="tui-cat-modal-name">
                                    ${nameBlock}
                                    <span>${cat.count} project${cat.count === 1 ? '' : 's'}</span>
                                </div>
                            </div>
                            <textarea class="tui-cat-modal-input" data-cat-svg-for="${escHtml(cat.name)}" placeholder="Paste <svg>...</svg> markup…">${escHtml(rawSvg)}</textarea>
                            <button type="button" class="tui-cat-modal-clear" data-cat-clear-for="${escHtml(cat.name)}" title="Remove icon">Clear</button>
                        </div>`;
                }).join('')
                : `<div class="tui-cat-modal-empty">${catState.categories.length ? 'No matching categories.' : 'No project categories found yet. Assign a category to any workspace first.'}</div>`;

            const footerHint = editMode
                ? 'Tick 2+ boxes to merge · click ✎ to rename across all workspaces'
                : 'Right-click any circle to jump straight to it · click edit icon to rename or merge';

            modal.innerHTML = `
                <div class="tui-cat-modal-dialog" role="dialog" aria-label="Categories & SVG Icons">
                    <div class="tui-cat-modal-head">
                        <h4>Categories &amp; SVG Icons</h4>
                        <button type="button" class="tbr-icon-btn" id="tui-cat-modal-close" aria-label="Close">×</button>
                    </div>
                    <div class="tui-cat-modal-tools">
                        <div class="tui-cat-modal-search-row">
                            <input type="text" class="tui-cat-modal-search" id="tui-cat-modal-search" value="${escHtml(searchFilter)}" placeholder="Filter categories…" autocomplete="off" />
                            <button type="button" class="tui-cat-edit-mode-btn${editMode ? ' active' : ''}" id="tui-cat-edit-mode-btn" title="${editMode ? 'Exit edit mode' : 'Edit categories (rename & merge)'}" aria-label="${editMode ? 'Exit edit mode' : 'Edit categories (rename & merge)'}" aria-pressed="${editMode ? 'true' : 'false'}">
                                ${EDIT_ICON_SVG}
                            </button>
                        </div>
                        ${mergeBarHtml}
                    </div>
                    <div class="tui-cat-modal-body">${rowsHtml}</div>
                    <div class="tui-cat-modal-foot">
                        <span class="tui-cat-modal-hint">${footerHint}</span>
                        <div class="tui-cat-modal-actions">
                            <button type="button" class="tchat-edit-btn" id="tui-cat-modal-cancel">Cancel</button>
                            <button type="button" class="tchat-edit-btn primary" id="tui-cat-modal-save" ${busyAction ? 'disabled' : ''}>Save Icons</button>
                        </div>
                    </div>
                </div>`;

            modal.querySelector('#tui-cat-modal-close')?.addEventListener('click', () => modal.classList.remove('show'));
            modal.querySelector('#tui-cat-modal-cancel')?.addEventListener('click', () => modal.classList.remove('show'));
            modal.querySelector('#tui-cat-edit-mode-btn')?.addEventListener('click', () => {
                editMode = !editMode;
                if (!editMode) {
                    editingCatKey = '';
                    selectedMergeKeys.clear();
                    mergeTargetCustom = false;
                    mergeTargetName = '';
                }
                renderModal();
            });

            const searchEl = modal.querySelector('#tui-cat-modal-search');
            searchEl?.addEventListener('input', () => {
                searchFilter = searchEl.value;
                const pos = searchEl.selectionStart || 0;
                renderModal();
                const nextSearch = modal.querySelector('#tui-cat-modal-search');
                if (nextSearch) {
                    nextSearch.focus();
                    try { nextSearch.setSelectionRange(pos, pos); } catch (_) {}
                }
            });

            modal.querySelectorAll('[data-merge-chk]').forEach((cb) => {
                cb.addEventListener('change', () => {
                    const k = cb.dataset.mergeChk || '';
                    if (cb.checked) selectedMergeKeys.add(k);
                    else selectedMergeKeys.delete(k);
                    if (selectedMergeKeys.size < 2) mergeTargetCustom = false;
                    renderModal();
                });
            });

            modal.querySelectorAll('[data-merge-pick]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    mergeTargetName = btn.dataset.mergePick || '';
                    mergeTargetCustom = true;
                    const inp = modal.querySelector('#tui-cat-merge-target');
                    if (inp) inp.value = mergeTargetName;
                    modal.querySelectorAll('[data-merge-pick]').forEach((b) => b.classList.toggle('active', b === btn));
                });
            });

            modal.querySelector('#tui-cat-merge-target')?.addEventListener('input', (e) => {
                mergeTargetName = e.target.value;
                mergeTargetCustom = true;
            });

            modal.querySelector('#tui-cat-merge-clear')?.addEventListener('click', () => {
                selectedMergeKeys.clear();
                mergeTargetCustom = false;
                mergeTargetName = '';
                renderModal();
            });

            modal.querySelector('#tui-cat-merge-go')?.addEventListener('click', async () => {
                const sources = catState.categories
                    .filter((c) => selectedMergeKeys.has(c.key))
                    .map((c) => c.name);
                const target = String(modal.querySelector('#tui-cat-merge-target')?.value || mergeTargetName || '').trim();
                if (sources.length < 2 || !target) return;
                busyAction = true;
                renderModal();
                try {
                    const res = await fetch('/api/categories/merge', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ sources, target }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(data.error || 'Could not merge categories');
                    const srcKeys = new Set(sources.map((s) => s.toLowerCase()));
                    const targetKey = target.toLowerCase();
                    for (const inputId of CATEGORY_FILTER_IDS) {
                        if (srcKeys.has(catState.activeByInput[inputId])) {
                            catState.activeByInput[inputId] = targetKey;
                        }
                    }
                    let carriedSvg = draft[target] || '';
                    if (!carriedSvg) {
                        for (const s of sources) {
                            if (draft[s]) { carriedSvg = draft[s]; break; }
                        }
                    }
                    for (const s of sources) delete draft[s];
                    if (carriedSvg) draft[target] = carriedSvg;
                    selectedMergeKeys.clear();
                    mergeTargetCustom = false;
                    mergeTargetName = '';
                    await loadCategoryData(true);
                    refreshAllCategoryStrips();
                    for (const inputId of CATEGORY_FILTER_IDS) applyCategoryDomFilter(inputId);
                    notifyHostProjectsChanged();
                    showChatToast(`Merged ${sources.length} categories into "${target}" (${data.updated_projects || 0} updated)`);
                } catch (err) {
                    showChatToast(err.message || 'Could not merge categories');
                } finally {
                    busyAction = false;
                    renderModal();
                }
            });

            const submitRename = async (oldName, newNameRaw) => {
                const newName = String(newNameRaw || '').trim();
                if (!newName || newName === oldName) {
                    editingCatKey = '';
                    renderModal();
                    return;
                }
                busyAction = true;
                renderModal();
                try {
                    const res = await fetch('/api/categories/rename', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ from: oldName, to: newName }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(data.error || 'Could not rename category');
                    const oldKey = oldName.toLowerCase();
                    const newKey = newName.toLowerCase();
                    if (oldName in draft) {
                        const prevSvg = draft[oldName];
                        delete draft[oldName];
                        draft[newName] = prevSvg;
                    }
                    if (selectedMergeKeys.has(oldKey)) {
                        selectedMergeKeys.delete(oldKey);
                        selectedMergeKeys.add(newKey);
                    }
                    for (const inputId of CATEGORY_FILTER_IDS) {
                        if (catState.activeByInput[inputId] === oldKey) {
                            catState.activeByInput[inputId] = newKey;
                        }
                    }
                    editingCatKey = '';
                    await loadCategoryData(true);
                    refreshAllCategoryStrips();
                    for (const inputId of CATEGORY_FILTER_IDS) applyCategoryDomFilter(inputId);
                    notifyHostProjectsChanged();
                    showChatToast(`Renamed "${oldName}" → "${newName}" (${data.updated_projects || 0} workspace${data.updated_projects === 1 ? '' : 's'})`);
                } catch (err) {
                    showChatToast(err.message || 'Could not rename category');
                } finally {
                    busyAction = false;
                    renderModal();
                }
            };

            modal.querySelectorAll('[data-rename-start]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    editingCatKey = btn.dataset.renameStart || '';
                    renderModal();
                    const inp = modal.querySelector('.tui-cat-rename-input');
                    if (inp) {
                        inp.focus();
                        inp.select();
                    }
                });
            });

            modal.querySelectorAll('[data-rename-cancel]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    editingCatKey = '';
                    renderModal();
                });
            });

            modal.querySelectorAll('[data-rename-save]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const oldName = btn.dataset.renameSave || '';
                    const inp = btn.closest('.tui-cat-rename-wrap')?.querySelector('.tui-cat-rename-input');
                    submitRename(oldName, inp?.value || '');
                });
            });

            modal.querySelectorAll('.tui-cat-rename-input').forEach((inp) => {
                inp.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        submitRename(inp.dataset.renameInput || '', inp.value);
                    } else if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        editingCatKey = '';
                        renderModal();
                    }
                });
            });

            modal.querySelectorAll('.tui-cat-modal-input').forEach((ta) => {
                ta.addEventListener('input', () => {
                    const name = ta.dataset.catSvgFor || '';
                    draft[name] = ta.value;
                    updateRowPreview(ta.closest('.tui-cat-modal-row'), name, ta.value);
                });
            });

            modal.querySelectorAll('.tui-cat-modal-clear').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const name = btn.dataset.catClearFor || '';
                    const row = btn.closest('.tui-cat-modal-row');
                    const ta = row?.querySelector('.tui-cat-modal-input');
                    draft[name] = '';
                    if (ta) ta.value = '';
                    updateRowPreview(row, name, '');
                });
            });

            modal.querySelector('#tui-cat-modal-save')?.addEventListener('click', async () => {
                const saveBtn = modal.querySelector('#tui-cat-modal-save');
                if (saveBtn) saveBtn.disabled = true;
                try {
                    const payload = {};
                    for (const [k, v] of Object.entries(draft)) {
                        const clean = String(v || '').trim();
                        if (clean) payload[k] = clean;
                    }
                    const res = await fetch('/api/category-icons', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(data.error || 'Could not save category icons');
                    catState.icons = data.icons || payload;
                    rebuildCategoryIconsLower();
                    for (const inputId of CATEGORY_FILTER_IDS) {
                        const activeKey = catState.activeByInput[inputId];
                        if (activeKey && !sanitizeCategorySvg(catState.iconsLower[activeKey] || '')) {
                            catState.activeByInput[inputId] = '';
                        }
                    }
                    refreshAllCategoryStrips();
                    for (const inputId of CATEGORY_FILTER_IDS) applyCategoryDomFilter(inputId);
                    modal.classList.remove('show');
                    showChatToast('Saved category SVG icons');
                } catch (err) {
                    showChatToast(err.message || 'Could not save category icons');
                } finally {
                    if (saveBtn) saveBtn.disabled = false;
                }
            });
        };

        renderModal();
        modal.classList.add('show');
        if (focusKey) {
            const targetRow = modal.querySelector(`.tui-cat-modal-row[data-cat-row="${CSS.escape(focusKey)}"]`);
            if (targetRow) {
                targetRow.scrollIntoView({ block: 'center' });
                targetRow.classList.add('highlight');
                const ta = targetRow.querySelector('.tui-cat-modal-input');
                if (ta) setTimeout(() => ta.focus(), 40);
                setTimeout(() => targetRow.classList.remove('highlight'), 1400);
            }
        }
    }

    function initCategoryIconStrips() {
        ensureCategoryStrips();
        loadCategoryData(false).then(() => {
            ensureCategoryStrips();
            refreshAllCategoryStrips();
        });
        if (!document.body.dataset.tuiCatObs && typeof MutationObserver === 'function') {
            document.body.dataset.tuiCatObs = '1';
            const mo = new MutationObserver((mutations) => {
                if (catState.applyingFilter) return;
                const relevant = mutations.some((m) => {
                    const t = m.target;
                    if (t?.closest?.('.tui-cat-icon-strip, #tui-cat-icons-modal')) return false;
                    return m.type === 'childList' || m.attributeName === 'class' || m.attributeName === 'style';
                });
                if (!relevant || catState.domRaf) return;
                catState.domRaf = requestAnimationFrame(() => {
                    catState.domRaf = null;
                    ensureCategoryStrips();
                });
            });
            mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
        }
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && $('tui-cat-icons-modal')?.classList.contains('show')) {
                $('tui-cat-icons-modal').classList.remove('show');
            }
        });
    }

    function initCustomTooltips() {
        if (document.body.dataset.tuiTooltipBound) return;
        document.body.dataset.tuiTooltipBound = '1';

        const tipEl = document.createElement('div');
        tipEl.id = 'tui-custom-tooltip';
        tipEl.className = 'tui-tooltip';
        tipEl.setAttribute('role', 'tooltip');
        tipEl.setAttribute('aria-hidden', 'true');
        document.body.appendChild(tipEl);

        let activeEl = null;
        let showTimer = null;
        let lastClosedAt = 0;
        let gitFilesCache = { key: '', fetchedAt: 0, text: null };
        let gitFilesSeq = 0;

        const hideTooltip = () => {
            clearTimeout(showTimer);
            showTimer = null;
            if (tipEl.classList.contains('show')) {
                lastClosedAt = Date.now();
                tipEl.classList.remove('show', 'wide', 'git-html');
                tipEl.setAttribute('aria-hidden', 'true');
            }
            activeEl = null;
        };

        const positionAndShow = (el, text, isHtml = false) => {
            if (!el || !el.isConnected || !text) {
                hideTooltip();
                return;
            }
            const r = el.getBoundingClientRect();
            if (r.width <= 0 && r.height <= 0) {
                hideTooltip();
                return;
            }
            tipEl.classList.toggle('wide', el.id === 'monitor-git-info');
            tipEl.classList.toggle('git-html', Boolean(isHtml));
            if (isHtml) tipEl.innerHTML = text;
            else tipEl.textContent = text;
            tipEl.classList.add('show');
            tipEl.setAttribute('aria-hidden', 'false');

            const tw = tipEl.offsetWidth || 120;
            const th = tipEl.offsetHeight || 28;
            let left = r.left + (r.width - tw) / 2;
            left = Math.max(8, Math.min(window.innerWidth - tw - 8, left));
            let top = r.top - th - 8;
            let placement = 'top';
            if (top < 8) {
                top = Math.min(window.innerHeight - th - 8, r.bottom + 8);
                placement = 'bottom';
            }
            tipEl.dataset.pos = placement;
            tipEl.style.left = `${Math.round(left)}px`;
            tipEl.style.top = `${Math.round(top)}px`;
        };

        const consumeTitle = (el) => {
            if (!el || el.tagName?.toLowerCase() === 'title') return '';
            const raw = el.getAttribute('title');
            if (raw !== null) {
                if (raw.trim()) el.dataset.tuiTip = raw;
                else delete el.dataset.tuiTip;
                el.removeAttribute('title');
            }
            return String(el.dataset.tuiTip || '').trim();
        };

        const formatGitFilesHtml = (data) => {
            const files = Array.isArray(data?.files) ? data.files : [];
            if (!files.length) {
                return `<div class="tui-gtip-clean"><span class="tui-gtip-dot"></span><span>Working tree clean</span></div>`;
            }
            const wsPrefix = data?.workspaceRelativePath
                ? String(data.workspaceRelativePath).replace(/\\/g, '/').replace(/\/+$/, '') + '/'
                : '';
            let totalIns = 0;
            let totalDel = 0;
            for (const f of files) {
                if (!f.binary) {
                    totalIns += Number(f.insertions) || 0;
                    totalDel += Number(f.deletions) || 0;
                }
            }
            const totalParts = [];
            if (totalIns) totalParts.push(`<span class="tui-gtip-add">+${totalIns}</span>`);
            if (totalDel) totalParts.push(`<span class="tui-gtip-del">-${totalDel}</span>`);
            const headHtml = `<div class="tui-gtip-head"><span class="tui-gtip-title">Changed files <span class="tui-gtip-count">${files.length}</span></span>${totalParts.length ? `<span class="tui-gtip-totals">${totalParts.join('')}</span>` : ''}</div>`;

            const maxShown = 20;
            const rowsHtml = files.slice(0, maxShown).map((f) => {
                let fpath = String(f.path || '').replace(/\\/g, '/');
                if (wsPrefix && fpath.startsWith(wsPrefix)) fpath = fpath.slice(wsPrefix.length);
                const lastSlash = fpath.lastIndexOf('/');
                const dirPart = lastSlash >= 0 ? fpath.slice(0, lastSlash + 1) : '';
                const namePart = lastSlash >= 0 ? fpath.slice(lastSlash + 1) : fpath;

                let code = 'M';
                let statusCls = 'mod';
                if (f.label === 'untracked') {
                    code = '?';
                    statusCls = 'new';
                } else if (f.label === 'staged') {
                    code = 'S';
                    statusCls = 'staged';
                } else if (f.label === 'modified+staged') {
                    code = 'M+S';
                    statusCls = 'both';
                }

                let statHtml = '';
                if (f.binary) {
                    statHtml = `<span class="tui-gtip-bin">bin</span>`;
                } else {
                    const ins = Number(f.insertions) || 0;
                    const del = Number(f.deletions) || 0;
                    const parts = [];
                    if (ins) parts.push(`<span class="tui-gtip-add">+${ins}</span>`);
                    if (del) parts.push(`<span class="tui-gtip-del">-${del}</span>`);
                    statHtml = parts.join('');
                }

                return `<div class="tui-gtip-row"><span class="tui-gtip-badge ${statusCls}">${code}</span><span class="tui-gtip-path">${dirPart ? `<span class="tui-gtip-dir">${escHtml(dirPart)}</span>` : ''}<span class="tui-gtip-file">${escHtml(namePart)}</span></span><span class="tui-gtip-stats">${statHtml}</span></div>`;
            }).join('');

            const moreHtml = files.length > maxShown
                ? `<div class="tui-gtip-more">…and ${files.length - maxShown} more</div>`
                : '';

            return `<div class="tui-gtip">${headHtml}<div class="tui-gtip-list">${rowsHtml}</div>${moreHtml}</div>`;
        };

        const loadMonitorGitTooltip = async (el) => {
            const proj = activeProjectName();
            if (!proj) return { ok: false, html: '' };
            const cacheKey = `${proj}::${el.textContent?.trim() || ''}`;
            if (gitFilesCache.key === cacheKey && (Date.now() - gitFilesCache.fetchedAt) < 4000 && gitFilesCache.text !== null) {
                return { ok: true, html: gitFilesCache.text };
            }
            const seq = ++gitFilesSeq;
            try {
                const res = await fetch(`/api/project/${encodeURIComponent(proj)}/git/files`, { cache: 'no-store' });
                if (!res.ok) {
                    if (seq === gitFilesSeq && activeEl === el && tipEl.classList.contains('show')) {
                        hideTooltip();
                    }
                    return { ok: false, html: '' };
                }
                const data = await res.json();
                const listHtml = formatGitFilesHtml(data);
                gitFilesCache = { key: cacheKey, fetchedAt: Date.now(), text: listHtml };
                if (seq === gitFilesSeq && activeEl === el && tipEl.classList.contains('show')) {
                    positionAndShow(el, listHtml, true);
                }
                return { ok: true, html: listHtml };
            } catch (_) {
                if (seq === gitFilesSeq && activeEl === el && tipEl.classList.contains('show')) {
                    hideTooltip();
                }
                return { ok: false, html: '' };
            }
        };

        document.addEventListener('mouseover', (e) => {
            const rawTarget = e.target;
            if (!rawTarget || typeof rawTarget.closest !== 'function') return;
            if (rawTarget.closest('#tui-custom-tooltip')) return;
            let el = rawTarget.closest('[title], [data-tui-tip], #monitor-git-info');
            if (el && el.tagName?.toLowerCase() === 'title') {
                el = el.parentElement?.closest?.('[title], [data-tui-tip], #monitor-git-info') || null;
            }
            if (!el) {
                if (activeEl) hideTooltip();
                return;
            }
            const isGitInfo = el.id === 'monitor-git-info';
            const text = consumeTitle(el);
            if (!text && !isGitInfo) {
                if (activeEl) hideTooltip();
                return;
            }
            if (el === activeEl && (showTimer || tipEl.classList.contains('show'))) {
                if (!isGitInfo && tipEl.classList.contains('show') && tipEl.textContent !== text) {
                    positionAndShow(el, text);
                }
                return;
            }
            clearTimeout(showTimer);
            activeEl = el;
            const fastScrub = (Date.now() - lastClosedAt) < 280;
            let gitResult = null;
            const gitPromise = isGitInfo
                ? loadMonitorGitTooltip(el).then((r) => { gitResult = r; return r; })
                : null;
            showTimer = setTimeout(() => {
                showTimer = null;
                if (activeEl !== el) return;
                if (isGitInfo) {
                    consumeTitle(el);
                    if (gitResult) {
                        if (gitResult.html) positionAndShow(el, gitResult.html, true);
                        else hideTooltip();
                        return;
                    }
                    const cacheKey = `${activeProjectName() || ''}::${el.textContent?.trim() || ''}`;
                    if (gitFilesCache.key === cacheKey && (Date.now() - gitFilesCache.fetchedAt) < 4000 && gitFilesCache.text !== null) {
                        positionAndShow(el, gitFilesCache.text, true);
                    } else {
                        positionAndShow(el, 'Loading changed files…');
                        void gitPromise;
                    }
                } else {
                    positionAndShow(el, consumeTitle(el) || text);
                }
            }, fastScrub ? 70 : 220);
        });

        document.addEventListener('mouseout', (e) => {
            if (!activeEl) return;
            const rel = e.relatedTarget;
            if (!rel || !activeEl.contains(rel)) {
                hideTooltip();
            }
        });

        document.addEventListener('pointerdown', hideTooltip, true);
        document.addEventListener('keydown', hideTooltip, true);
        document.addEventListener('scroll', hideTooltip, true);
        window.addEventListener('blur', hideTooltip);
    }

    function bindEvents() {
        initCustomTooltips();
        initGitSuggestAndCommitBtn();
        initCategoryIconStrips();
        initDocsDriftHelper();
        initAccountModalHighlights();
        initWorkspaceSelectorIconSync();
        syncFavModelsToBackend(state.favModels);
        ensureOllamaProviderCheckbox();
        ensureLiveProviderCheckbox();
        ensureDocsToastNotifyCheckbox();
        loadProviderSettings();
        ['gemini', 'codex', 'pi', 'kiro', 'ollama', 'live'].forEach(provider => {
            $(`chat-provider-${provider}`)?.addEventListener('change', () => saveProviderSettings(provider));
        });
        $('chat-inherit-model')?.addEventListener('change', () => saveInheritModelSetting());
        $('chat-default-provider')?.addEventListener('change', () => {
            renderDefaultProviderOptions($('chat-default-provider')?.value || '', '');
            saveDefaultProviderSetting();
        });
        $('chat-default-model')?.addEventListener('change', () => saveDefaultProviderSetting());
        $('chat-title-provider')?.addEventListener('change', () => renderTitleModelOptions());
        $('chat-title-model')?.addEventListener('change', () => saveTitleModelSetting());
        $('chat-summary-provider')?.addEventListener('change', () => renderSummaryModelOptions());
        $('chat-summary-model')?.addEventListener('change', () => saveSummaryModelSetting());
        ['truncated', 'overload'].forEach(kind => {
            $(`chat-pi-auto-continue-${kind}`)?.addEventListener('change', () => savePiRecoverySettings());
        });
        ['enabled', 'approval', 'inapp', 'browser', 'docs-toast'].forEach(kind => {
            $(`chat-notify-${kind}`)?.addEventListener('change', () => saveChatNotifySettings(kind));
        });
        $('chat-notify-test-btn')?.addEventListener('click', () => testChatNotification());
        initBrowserPanel();
        initRunningAgentsUI();
        initComparePanel();
        initSavedItemsUI();
        initTerminalChatBridge();
        $('tchat-new-btn')?.addEventListener('click', createNewChat);
        const threadSearchInput = $('tchat-thread-search');
        if (threadSearchInput) {
            threadSearchInput.addEventListener('input', () => {
                state.threadSearch = threadSearchInput.value;
                const clearBtn = $('tchat-thread-search-clear');
                if (clearBtn) clearBtn.hidden = !state.threadSearch;
                clearTimeout(state.threadSearchTimer);
                state.threadSearchTimer = setTimeout(() => { refreshThreadListOnly(); }, 150);
            });
            threadSearchInput.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && threadSearchInput.value) {
                    e.stopPropagation();
                    threadSearchInput.value = '';
                    state.threadSearch = '';
                    clearTimeout(state.threadSearchTimer);
                    refreshThreadListOnly();
                }
            });
        }
        $('tchat-thread-search-clear')?.addEventListener('click', () => {
            const input = $('tchat-thread-search');
            if (input) {
                input.value = '';
                input.focus();
            }
            state.threadSearch = '';
            clearTimeout(state.threadSearchTimer);
            refreshThreadListOnly();
        });
        $('tchat-toggle-threads-btn')?.addEventListener('click', () => {
            state.threadsVisible = !state.threadsVisible;
            br.autoCollapsedThreads = false;
            $('tchat-threads')?.classList.toggle('collapsed', !state.threadsVisible);
            brClampWidth();
        });
        $('tchat-back-terminal-btn')?.addEventListener('click', () => window.toggleTUIChatView(false));
        $('tchat-active-title')?.addEventListener('click', () => {
            if (state.activeChat) renameChatThread(state.activeChat.id);
        });
        $('tchat-fork-origin')?.addEventListener('click', () => {
            const sourceId = $('tchat-fork-origin')?.dataset.chatId;
            if (sourceId) openChatThread(sourceId);
        });
        $('tchat-copy-chat-btn')?.addEventListener('click', copyConversation);
        $('monitor-git-ai-commit-btn')?.addEventListener('click', async (e) => {
            e.stopPropagation();
            const btn = $('monitor-git-ai-commit-btn');
            if (!btn || btn.disabled) return;
            btn.disabled = true;
            btn.classList.add('busy');
            try {
                if (typeof openGitCommitModal === 'function') {
                    await openGitCommitModal(true);
                }
                const modal = $('git-commit-window-modal');
                const deadline = Date.now() + 2500;
                while (Date.now() < deadline) {
                    const suggestBtn = $('git-modal-ai-suggest-btn');
                    const modelSel = $('git-ai-model-select');
                    if (modal && modal.classList.contains('show') && suggestBtn && !suggestBtn.disabled && (!modelSel || modelSel.options.length > 0)) break;
                    await new Promise((r) => setTimeout(r, 60));
                }
                if (typeof populateGitAIModelDropdown === 'function') {
                    populateGitAIModelDropdown();
                }
                const savedModel = (() => {
                    try { return localStorage.getItem('git-ai-commit-model') || ''; } catch (_) { return ''; }
                })();
                const modelSel = $('git-ai-model-select');
                if (savedModel && modelSel && Array.from(modelSel.options).some(o => o.value === savedModel)) {
                    modelSel.value = savedModel;
                }
                ensureGitSuggestAndCommitBtn();
                if ($('git-modal-ai-suggest-commit-btn')) {
                    await triggerGitSuggestAndCommit();
                }
            } finally {
                btn.disabled = false;
                btn.classList.remove('busy');
            }
        });
        $('tchat-summ-btn')?.addEventListener('click', summarizeActiveChat);
        $('tchat-refresh-models-btn')?.addEventListener('click', () => loadModels(true));
        $('tchat-tools-btn')?.addEventListener('click', openToolsModal);
        $('tchat-usage-pill')?.addEventListener('click', openUsageModal);
        $('tchat-ctx-pill')?.addEventListener('click', openContextDetailsModal);
        $('tchat-other-changes-review-btn')?.addEventListener('click', openSyncChangesModal);
        $('tchat-other-changes-attach-btn')?.addEventListener('click', () => {
            const newer = (_otherChangesData?.threads || []).filter(t => t.is_newer);
            if (newer.length && insertOtherChangesIntoComposer(newer)) {
                const bar = $('tchat-other-changes-bar');
                if (bar) {
                    _otherChangesDismissedKey = bar.dataset.sigKey || '';
                    bar.hidden = true;
                }
            } else {
                openSyncChangesModal();
            }
        });
        $('tchat-other-changes-dismiss-btn')?.addEventListener('click', () => {
            const bar = $('tchat-other-changes-bar');
            if (bar) {
                _otherChangesDismissedKey = bar.dataset.sigKey || '';
                bar.hidden = true;
            }
        });
        $('tchat-sync-close-btn')?.addEventListener('click', closeSyncChangesModal);
        $('tchat-sync-cancel-btn')?.addEventListener('click', closeSyncChangesModal);
        $('tchat-sync-show-all')?.addEventListener('change', (e) => loadSyncModalData(!!e.target.checked));
        $('tchat-sync-include-btn')?.addEventListener('click', () => {
            const listEl = $('tchat-sync-list');
            const threads = listEl?._threads || [];
            const selected = [];
            listEl?.querySelectorAll('.tchat-sync-check:checked').forEach(cb => {
                const idx = Number(cb.dataset.syncIdx);
                if (!Number.isNaN(idx) && threads[idx]) selected.push(threads[idx]);
            });
            if (!selected.length) { closeSyncChangesModal(); return; }
            insertOtherChangesIntoComposer(selected);
            const bar = $('tchat-other-changes-bar');
            if (bar) {
                _otherChangesDismissedKey = bar.dataset.sigKey || '';
                bar.hidden = true;
            }
            closeSyncChangesModal();
        });
        $('tchat-sync-modal')?.addEventListener('click', (e) => {
            if (e.target.id === 'tchat-sync-modal') closeSyncChangesModal();
        });
        $('tchat-agents-close-btn')?.addEventListener('click', closeAgentsModal);
        $('tchat-agents-cancel-btn')?.addEventListener('click', closeAgentsModal);
        $('tchat-agent-reset-btn')?.addEventListener('click', resetAgentForm);
        $('tchat-agents-modal')?.addEventListener('click', (e) => {
            if (e.target.id === 'tchat-agents-modal') closeAgentsModal();
            else {
                if (!e.target.closest?.('#tchat-agent-provider-wrap')) _closeAgentProviderMenu();
                if (!e.target.closest?.('#tchat-agent-model-wrap')) _closeAgentModelMenu();
            }
        });
        $('tchat-switcher-close-btn')?.addEventListener('click', closeConversationSwitcher);
        $('tchat-switcher-modal')?.addEventListener('click', (e) => {
            if (e.target.id === 'tchat-switcher-modal') closeConversationSwitcher();
        });
        $('tchat-switcher-search')?.addEventListener('input', (e) => {
            const q = String(e.target.value || '').trim();
            clearTimeout(_switcherTimer);
            _switcherTimer = setTimeout(() => _loadSwitcherThreads(q), 120);
        });
        $('tchat-switcher-search')?.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (_switcherItems.length) {
                    _switcherActiveIdx = (_switcherActiveIdx + 1) % _switcherItems.length;
                    _renderSwitcherList();
                }
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (_switcherItems.length) {
                    _switcherActiveIdx = (_switcherActiveIdx - 1 + _switcherItems.length) % _switcherItems.length;
                    _renderSwitcherList();
                }
            } else if (e.key === 'Enter') {
                e.preventDefault();
                _activateSwitcherIndex(_switcherActiveIdx);
            } else if (e.key === 'Escape') {
                e.preventDefault();
                closeConversationSwitcher();
            }
        });
        $('tchat-agent-provider-btn')?.addEventListener('click', async (e) => {
            e.stopPropagation();
            const menu = $('tchat-agent-provider-menu');
            const btn = $('tchat-agent-provider-btn');
            if (!menu || !btn) return;
            _closeAgentModelMenu();
            if (!_availableAgentProviders().length) {
                await loadModels(false);
            }
            _renderAgentProviderPills();
            const opening = menu.hidden;
            menu.hidden = !opening;
            btn.setAttribute('aria-expanded', opening ? 'true' : 'false');
        });
        $('tchat-agent-model-btn')?.addEventListener('click', async (e) => {
            e.stopPropagation();
            const menu = $('tchat-agent-model-menu');
            const btn = $('tchat-agent-model-btn');
            if (!menu || !btn) return;
            _closeAgentProviderMenu();
            if (!_getAllAgentModels().length) {
                await loadModels(false);
            }
            _renderAgentModelMenu();
            const opening = menu.hidden;
            menu.hidden = !opening;
            btn.setAttribute('aria-expanded', opening ? 'true' : 'false');
        });
        $('tchat-agent-effort-pills')?.addEventListener('click', (e) => {
            const pill = e.target.closest('[data-agent-effort]');
            if (pill) _setAgentEffortPill(pill.dataset.agentEffort);
        });
        $('tchat-agent-thread-mode-pills')?.addEventListener('click', (e) => {
            const pill = e.target.closest('[data-agent-thread-mode]');
            if (pill) _setAgentThreadModePill(pill.dataset.agentThreadMode);
        });
        $('tchat-agent-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const editId = ($('tchat-agent-edit-id')?.value || '').trim();
            const payload = {
                name: ($('tchat-agent-name')?.value || '').trim(),
                description: ($('tchat-agent-desc')?.value || '').trim(),
                instructions: ($('tchat-agent-instructions')?.value || '').trim(),
                model: ($('tchat-agent-model')?.value || '').trim(),
                effort: ($('tchat-agent-effort')?.value || '').trim(),
                thread_mode: ($('tchat-agent-thread-mode')?.value || 'current').trim(),
            };
            if (!payload.name || !payload.instructions) return;
            try {
                const url = editId ? `/api/chat/agents/${encodeURIComponent(editId)}` : '/api/chat/agents';
                const method = editId ? 'PATCH' : 'POST';
                const res = await fetch(url, {
                    method,
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                });
                if (!res.ok) return;
                const data = await res.json();
                state.customAgents = Array.isArray(data.agents) ? data.agents : [];
                resetAgentForm();
                renderAgentsModalList();
            } catch (_) {}
        });
        $('tchat-send-btn')?.addEventListener('click', () => sendMessage());
        $('tchat-live-mic-btn')?.addEventListener('click', toggleLiveDictation);
        $('tchat-cancel-queued-send')?.addEventListener('click', () => {
            const allQueue = Array.isArray(state.queuedSend) ? state.queuedSend : (state.queuedSend ? [state.queuedSend] : []);
            state.queuedSend = allQueue.filter(item => !(item.project === state.project && item.chatId === state.activeChat?.id));
            syncQueuedSendIndicator();
        });
        $('tchat-queue-list')?.addEventListener('click', (e) => {
            const button = e.target.closest('[data-queue-remove]');
            if (!button) return;
            const index = Number(button.dataset.queueRemove);
            const allQueue = Array.isArray(state.queuedSend) ? state.queuedSend : (state.queuedSend ? [state.queuedSend] : []);
            let seen = 0;
            state.queuedSend = allQueue.filter(item => {
                if (item.project === state.project && item.chatId === state.activeChat?.id) {
                    const keep = seen !== index;
                    seen += 1;
                    return keep;
                }
                return true;
            });
            syncQueuedSendIndicator();
        });
        $('tchat-attach-btn')?.addEventListener('click', () => $('tchat-file-input')?.click());
        initChatFolderButton();
        initComposerFooterFit();
        $('tchat-file-input')?.addEventListener('change', (e) => {
            for (const f of e.target.files || []) uploadFileObj(f);
            e.target.value = '';
        });

        $('tchat-model-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openModelDropdown(e.currentTarget); });
        $('tchat-effort-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openEffortDropdown(e.currentTarget); });
        $('tchat-mode-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openAccessDropdown(e.currentTarget); });
        $('tchat-orchestrate-btn')?.addEventListener('click', () => {
            setActiveChatOrchestrate(!state.orchestrateEnabled);
        });
        $('tchat-orchestrate-btn')?.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openOrchestrateSettingsPopover(e.currentTarget);
        });
        loadOrchestrateConfig();
        $('tchat-tools-search')?.addEventListener('input', (e) => renderToolsModal(e.target.value));

        $('tchat-lightbox')?.addEventListener('click', () => $('tchat-lightbox')?.classList.remove('show'));

        // Delegated actions inside messages (copy code, preview image, edit/save/retry/delete message)
        $('tchat-messages')?.addEventListener('click', async (e) => {
            const chromeLink = e.target.closest('a[data-open-in-chrome="true"]');
            if (chromeLink) {
                e.preventDefault();
                try {
                    const response = await fetch(chromeLink.href, { method: 'POST' });
                    if (!response.ok) {
                        const result = await response.json().catch(() => ({}));
                        throw new Error(result.error || 'Could not open this file in Chrome.');
                    }
                } catch (error) {
                    alert(error.message || 'Could not open this file in Chrome.');
                }
                return;
            }
            const externalLink = e.target.closest('a[data-open-external="true"]');
            if (externalLink) {
                e.preventDefault();
                const targetUrl = externalLink.href;
                try {
                    const response = await fetch('/api/chat/open-url', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ url: targetUrl }),
                    });
                    const result = await response.json().catch(() => ({}));
                    if (!response.ok || result.openClient) {
                        window.open(targetUrl, '_blank', 'noopener,noreferrer');
                    }
                } catch (_) {
                    window.open(targetUrl, '_blank', 'noopener,noreferrer');
                }
                return;
            }
            const threadRefBtn = e.target.closest('[data-open-thread-id]');
            if (threadRefBtn) {
                e.preventDefault();
                openReferencedThread(threadRefBtn.dataset.openThreadProject, threadRefBtn.dataset.openThreadId);
                return;
            }
            const msgAttPreviewBtn = e.target.closest('[data-msg-att-preview]');
            if (msgAttPreviewBtn && state.activeChat) {
                const msgId = msgAttPreviewBtn.closest('.tchat-msg')?.dataset.msgId;
                const msg = (state.activeChat.messages || []).find(m => m.id === msgId);
                const att = msg?.attachments?.[Number(msgAttPreviewBtn.dataset.msgAttPreview)];
                if (att) previewChatAttachment(att);
                return;
            }
            const msgSkillPreviewBtn = e.target.closest('[data-msg-skill-preview]');
            if (msgSkillPreviewBtn) {
                previewReferencedSkill(msgSkillPreviewBtn.dataset.msgSkillPreview);
                return;
            }
            const editPreviewAtt = e.target.closest('[data-edit-preview-att]');
            if (editPreviewAtt && state.editingDraft && !e.target.closest('button')) {
                const att = state.editingDraft.attachments?.[Number(editPreviewAtt.dataset.editPreviewAtt)];
                if (att) previewChatAttachment(att);
                return;
            }
            const editPreviewSkill = e.target.closest('[data-edit-preview-skill]');
            if (editPreviewSkill && state.editingDraft && !e.target.closest('button')) {
                const skillName = state.editingDraft.skills?.[Number(editPreviewSkill.dataset.editPreviewSkill)];
                if (skillName) previewReferencedSkill(skillName);
                return;
            }
            const img = e.target.closest('[data-preview-src]');
            if (img) {
                openLightbox(img.dataset.previewSrc, img.alt);
                return;
            }
            const runCodeBtn = e.target.closest('.tchat-code-run');
            if (runCodeBtn) {
                const wrap = runCodeBtn.closest('.tchat-code-wrap');
                const pre = wrap?.querySelector('pre');
                const code = pre?.querySelector('code');
                const text = code ? code.textContent : (pre?.textContent || '');
                runCodeInTerminal(text, { execute: !e.shiftKey, btn: runCodeBtn });
                return;
            }
            const pinCodeBtn = e.target.closest('.tchat-code-pin');
            if (pinCodeBtn) {
                const wrap = pinCodeBtn.closest('.tchat-code-wrap');
                const pre = wrap?.querySelector('pre');
                const code = pre?.querySelector('code');
                const text = code ? code.textContent : (pre?.textContent || '');
                const lang = wrap?.querySelector('.tchat-code-head > span')?.textContent?.trim() || 'code';
                const msgId = pinCodeBtn.closest('.tchat-msg')?.dataset.msgId || '';
                saveCodeSnippetItem(text, lang, msgId, pinCodeBtn);
                return;
            }
            const copyBtn = e.target.closest('.tchat-code-copy');
            if (copyBtn) {
                const pre = copyBtn.closest('.tchat-code-wrap')?.querySelector('pre');
                const code = pre?.querySelector('code');
                const text = code ? code.textContent : (pre?.textContent || '');
                navigator.clipboard?.writeText(text).then(() => {
                    const orig = copyBtn.title;
                    copyBtn.title = 'Copied!';
                    copyBtn.style.color = '#34d399';
                    setTimeout(() => { copyBtn.title = orig; copyBtn.style.color = ''; }, 1400);
                }).catch(() => {});
                return;
            }
            const copyMsgBtn = e.target.closest('[data-msg-copy]');
            if (copyMsgBtn && state.activeChat) {
                const msg = (state.activeChat.messages || []).find(m => m.id === copyMsgBtn.dataset.msgCopy);
                if (msg) copyMessageWithAttachments(msg, copyMsgBtn);
                return;
            }
            const pinMsgBtn = e.target.closest('[data-msg-pin]');
            if (pinMsgBtn && state.activeChat) {
                const msg = (state.activeChat.messages || []).find(m => m.id === pinMsgBtn.dataset.msgPin);
                if (msg) await togglePinMessage(msg);
                return;
            }
            const editRmAttBtn = e.target.closest('[data-edit-rm-att]');
            if (editRmAttBtn && state.editingDraft) {
                e.stopPropagation();
                const rmIdx = Number(editRmAttBtn.dataset.editRmAtt);
                if (Number.isFinite(rmIdx) && rmIdx >= 0 && rmIdx < state.editingDraft.attachments.length) {
                    state.editingDraft.attachments.splice(rmIdx, 1);
                    if (Array.isArray(state.editingDraft.segments) && state.editingDraft.segments.length) {
                        const remapped = [];
                        for (const seg of state.editingDraft.segments) {
                            if (!seg) continue;
                            if (seg.type === 'image') {
                                if (seg.index === rmIdx) continue;
                                remapped.push({ ...seg, index: seg.index > rmIdx ? seg.index - 1 : seg.index });
                            } else {
                                remapped.push(seg);
                            }
                        }
                        state.editingDraft.segments = remapped.some(s => s.type === 'image') ? remapped : [];
                    }
                    state.editingDraft.attsChanged = true;
                    refreshEditAttachmentsDom();
                }
                return;
            }
            const editRmSkillBtn = e.target.closest('[data-edit-rm-skill]');
            if (editRmSkillBtn && state.editingDraft) {
                e.stopPropagation();
                const rmIdx = Number(editRmSkillBtn.dataset.editRmSkill);
                if (Number.isFinite(rmIdx) && rmIdx >= 0 && rmIdx < state.editingDraft.skills.length) {
                    state.editingDraft.skills.splice(rmIdx, 1);
                    state.editingDraft.attsChanged = true;
                    refreshEditAttachmentsDom();
                }
                return;
            }
            const editAttachBtn = e.target.closest('[data-edit-attach-btn]');
            if (editAttachBtn) {
                const fileInput = document.querySelector(`[data-edit-file-input="${CSS.escape(editAttachBtn.dataset.editAttachBtn)}"]`);
                fileInput?.click();
                return;
            }
            const histBtn = e.target.closest('[data-msg-history]');
            if (histBtn && state.activeChat) {
                openMessageHistoryModal(histBtn.dataset.msgHistory);
                return;
            }
            const editBtn = e.target.closest('[data-msg-edit]');
            if (editBtn && state.activeChat) {
                const msg = (state.activeChat.messages || []).find(m => m.id === editBtn.dataset.msgEdit);
                if (msg) beginEditMessage(msg);
                return;
            }
            if (e.target.closest('[data-edit-cancel]')) {
                state.editingMsgId = null;
                state.editingDraft = null;
                renderActiveChat(false);
                return;
            }
            const saveOnlyBtn = e.target.closest('[data-edit-save]');
            if (saveOnlyBtn && state.activeChat) {
                const id = saveOnlyBtn.dataset.editSave;
                const ta = document.querySelector(`[data-edit-ta="${CSS.escape(id)}"]`);
                const newText = ta ? ta.value : '';
                const msg = (state.activeChat.messages || []).find(m => m.id === id);
                const draft = (state.editingDraft?.id === id) ? state.editingDraft : null;
                const patchPayload = { id, content: newText };
                if (msg) {
                    msg.content = newText;
                    if (draft) {
                        const fin = finalizeEditPayload(draft, newText);
                        msg.attachments = fin.attachments;
                        msg.skills = fin.skills;
                        if (fin.segments.length) msg.segments = fin.segments;
                        else delete msg.segments;
                        patchPayload.attachments = fin.attachments;
                        patchPayload.skills = fin.skills;
                        patchPayload.segments = fin.segments;
                    }
                    msg.edited_at = new Date().toISOString();
                }
                state.editingMsgId = null;
                state.editingDraft = null;
                renderActiveChat(false);
                if (state.project && state.activeChat) {
                    try {
                        const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/threads/${encodeURIComponent(state.activeChat.id)}`, {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ edit_message: patchPayload }),
                        });
                        if (res.ok) {
                            const data = await res.json().catch(() => null);
                            if (data?.chat) {
                                state.activeChat = data.chat;
                                renderActiveChat(false);
                            }
                        }
                    } catch (_) {}
                }
                return;
            }
            const resendBtn = e.target.closest('[data-edit-resend]');
            if (resendBtn && state.activeChat) {
                const id = resendBtn.dataset.editResend;
                const ta = document.querySelector(`[data-edit-ta="${CSS.escape(id)}"]`);
                const newText = ta ? ta.value : '';
                const msg = (state.activeChat.messages || []).find(m => m.id === id);
                if (!msg) return;
                const draft = (state.editingDraft?.id === id) ? state.editingDraft : null;
                const fin = draft
                    ? finalizeEditPayload(draft, newText)
                    : { attachments: msg.attachments || [], skills: msg.skills || [], segments: [] };
                if (!newText.trim() && !fin.attachments.length) {
                    showChatToast('Add text or an attachment before resending');
                    return;
                }
                await sendMessage({
                    replaceFromId: id,
                    replaceAttachments: true,
                    text: newText,
                    attachments: fin.attachments,
                    skills: fin.skills,
                    segments: fin.segments,
                });
                return;
            }
            const retryUserBtn = e.target.closest('[data-msg-retry]');
            if (retryUserBtn && state.activeChat) {
                const id = retryUserBtn.dataset.msgRetry;
                const msg = (state.activeChat.messages || []).find(m => m.id === id);
                if (!msg) return;
                await sendMessage({
                    replaceFromId: id,
                    text: msg.content || '',
                    attachments: msg.attachments || [],
                    skills: msg.skills || [],
                });
                return;
            }
            const regenBtn = e.target.closest('[data-msg-regen]');
            if (regenBtn && state.activeChat) {
                const id = regenBtn.dataset.msgRegen;
                const msgs = state.activeChat.messages || [];
                const idx = msgs.findIndex(m => m.id === id);
                let prevUser = null;
                for (let i = idx - 1; i >= 0; i--) {
                    if (msgs[i].role === 'user') { prevUser = msgs[i]; break; }
                }
                if (!prevUser) return;
                await sendMessage({
                    replaceFromId: prevUser.id,
                    text: prevUser.content || '',
                    attachments: prevUser.attachments || [],
                    skills: prevUser.skills || [],
                });
                return;
            }
            const cpReviewBtn = e.target.closest('[data-cp-review]');
            if (cpReviewBtn) {
                await openTurnDiffModal(cpReviewBtn.dataset.cpReview);
                return;
            }
            const cpUndoBtn = e.target.closest('[data-cp-undo]');
            if (cpUndoBtn) {
                await mutateTurnCheckpoint(cpUndoBtn.dataset.cpUndo, 'undo');
                return;
            }
            const cpRedoBtn = e.target.closest('[data-cp-redo]');
            if (cpRedoBtn) {
                await mutateTurnCheckpoint(cpRedoBtn.dataset.cpRedo, 'redo');
                return;
            }
            const orchToggleBtn = e.target.closest('[data-orch-toggle-step]');
            if (orchToggleBtn) {
                const sid = orchToggleBtn.dataset.orchToggleStep;
                const mid = orchToggleBtn.dataset.orchMsg;
                const sec = document.querySelector(`details.tchat-orch-step-sec[data-orch-msg="${CSS.escape(mid)}"][data-orch-step-id="${CSS.escape(sid)}"]`);
                if (sec) {
                    const rect = sec.getBoundingClientRect();
                    const isOutOfView = rect.top < 40 || rect.bottom > window.innerHeight - 40;
                    if (sec.open && isOutOfView) {
                        sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    } else {
                        sec.open = !sec.open;
                        const k = `${mid}:${sid}`;
                        if (sec.open) state.collapsedOrchSteps.delete(k);
                        else state.collapsedOrchSteps.add(k);
                        if (sec.open) sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }
                }
                return;
            }
            const orchFixBtn = e.target.closest('[data-orch-fix-msg]');
            if (orchFixBtn && state.activeChat && !isActiveChatStreaming()) {
                const targetMsg = (state.activeChat.messages || []).find(x => x.id === orchFixBtn.dataset.orchFixMsg);
                const reviewText = String(targetMsg?.last_review_feedback || '').trim();
                if (!reviewText) return;
                await sendMessage({
                    orchestrate: true,
                    orchestrate_skip_scout: true,
                    orchestrate_auto_review: true,
                    orchestrate_approve_plan: false,
                    text: `Fix the issues reported in the code review:\n\n${reviewText}`,
                });
                return;
            }
            const ctxRetryBtn = e.target.closest('[data-ctx-retry-reseed]');
            if (ctxRetryBtn && state.activeChat && !isActiveChatStreaming()) {
                const msgId = ctxRetryBtn.dataset.ctxRetryReseed;
                const msgs = state.activeChat.messages || [];
                const idx = msgs.findIndex(m => m.id === msgId);
                let prevUser = null;
                for (let i = idx - 1; i >= 0; i--) {
                    if (msgs[i].role === 'user') { prevUser = msgs[i]; break; }
                }
                if (prevUser) {
                    await sendMessage({
                        replaceFromId: prevUser.id,
                        forceReseed: true,
                        text: prevUser.content || '',
                        attachments: prevUser.attachments || [],
                        skills: prevUser.skills || [],
                    });
                }
                return;
            }
            const ctxSummBtn = e.target.closest('[data-ctx-summ]');
            if (ctxSummBtn && state.activeChat && !isActiveChatStreaming()) {
                await summarizeActiveChat();
                return;
            }
            const forkBtn = e.target.closest('[data-msg-fork]');
            if (forkBtn && state.activeChat) {
                await forkChatThread(state.activeChat.id, forkBtn.dataset.msgFork, e);
                return;
            }
            const planOptBtn = e.target.closest('[data-plan-opt]');
            if (planOptBtn) {
                const key = planOptBtn.dataset.planKey;
                const qid = planOptBtn.dataset.planQid;
                const optKey = planOptBtn.dataset.planOpt;
                const sel = getPlanSelectionState(key);
                if (sel.answers[qid] === optKey) {
                    delete sel.answers[qid];
                    refreshPlanOptionsDom(key);
                } else {
                    sel.answers[qid] = optKey;
                    const meta = state.parsedPlanCache.get(key);
                    const qObj = meta?.questions?.find(q => q.id === qid);
                    const optObj = qObj?.options?.find(o => o.key === optKey);
                    refreshPlanOptionsDom(key, optObj?.isOther ? qid : '');
                }
                return;
            }
            const planClearBtn = e.target.closest('[data-plan-clear]');
            if (planClearBtn) {
                const key = planClearBtn.dataset.planClear;
                state.planOptionSelections.set(key, { answers: {}, otherText: {}, extraNote: '' });
                refreshPlanOptionsDom(key);
                return;
            }
            const planSubmitBtn = e.target.closest('[data-plan-submit]');
            if (planSubmitBtn) {
                const key = planSubmitBtn.dataset.planKey;
                const action = planSubmitBtn.dataset.planSubmit;
                const approvalId = planSubmitBtn.dataset.approvalId || '';
                const meta = state.parsedPlanCache.get(key);
                if (!meta) return;
                const text = buildPlanAnswersText(key, meta.questions);
                if (!text) return;
                state.planOptionSelections.delete(key);
                if ((action === 'replan' || action === 'comment') && approvalId) {
                    await window._tuiChatDecide(approvalId, action, text);
                } else if (action === 'send' && !isActiveChatStreaming()) {
                    await sendMessage({
                        queuedSend: true,
                        text,
                        segments: [],
                        attachments: [],
                        referencedFiles: [],
                        skills: [],
                        referencedThreads: [],
                        referencedElements: [],
                    });
                }
                return;
            }
            const delBtn = e.target.closest('[data-msg-del]');
            if (delBtn && state.activeChat) {
                const id = delBtn.dataset.msgDel;
                if (!confirm('Delete this message?')) return;
                state.activeChat.messages = (state.activeChat.messages || []).filter(m => m.id !== id);
                renderActiveChat(false);
                await patchActiveChat({ delete_message_id: id });
            }
        });

        $('tchat-messages')?.addEventListener('input', (e) => {
            const otherInp = e.target.closest('[data-plan-other]');
            if (otherInp) {
                const key = otherInp.dataset.planOther;
                const qid = otherInp.dataset.planQid;
                const sel = getPlanSelectionState(key);
                sel.otherText[qid] = otherInp.value;
                syncPlanOptionsFooterState(key);
                return;
            }
            const extraInp = e.target.closest('[data-plan-extra]');
            if (extraInp) {
                const key = extraInp.dataset.planExtra;
                const sel = getPlanSelectionState(key);
                sel.extraNote = extraInp.value;
                syncPlanOptionsFooterState(key);
            }
        });

        // Persist manual expand/collapse state on orchestrated step sections
        $('tchat-messages')?.addEventListener('toggle', (e) => {
            const sec = e.target;
            if (!(sec instanceof HTMLDetailsElement) || !sec.classList.contains('tchat-orch-step-sec')) return;
            const mid = sec.dataset.orchMsg || '';
            const sid = sec.dataset.orchStepId || '';
            if (!mid || !sid) return;
            const k = `${mid}:${sid}`;
            if (sec.open) state.collapsedOrchSteps.delete(k);
            else state.collapsedOrchSteps.add(k);
        }, true);

        // Support attach, paste, and drag-and-drop inside inline message editor
        $('tchat-messages')?.addEventListener('change', (e) => {
            const fileInput = e.target.closest('[data-edit-file-input]');
            if (!fileInput || !state.editingDraft) return;
            for (const f of fileInput.files || []) uploadEditFileObj(f);
            fileInput.value = '';
        });
        $('tchat-messages')?.addEventListener('paste', (e) => {
            const ta = e.target.closest('[data-edit-ta]');
            if (!ta || !state.editingDraft) return;
            const items = e.clipboardData?.items || [];
            let handled = false;
            for (const it of items) {
                if (it.kind === 'file') {
                    const f = it.getAsFile();
                    if (f) {
                        handled = true;
                        uploadEditFileObj(f);
                    }
                }
            }
            if (handled) e.preventDefault();
        });
        $('tchat-messages')?.addEventListener('dragover', (e) => {
            const box = e.target.closest('[data-edit-box]');
            if (!box || !state.editingDraft) return;
            if (!e.dataTransfer?.types?.includes('Files')) return;
            e.preventDefault();
            box.classList.add('drag-over');
        });
        $('tchat-messages')?.addEventListener('dragleave', (e) => {
            const box = e.target.closest('[data-edit-box]');
            if (!box || box.contains(e.relatedTarget)) return;
            box.classList.remove('drag-over');
        });
        $('tchat-messages')?.addEventListener('drop', (e) => {
            const box = e.target.closest('[data-edit-box]');
            if (!box || !state.editingDraft) return;
            box.classList.remove('drag-over');
            const files = e.dataTransfer?.files;
            if (!files || !files.length) return;
            e.preventDefault();
            for (const f of files) uploadEditFileObj(f);
        });

        // Close ChatBOX-style dropdowns & thread context menu on outside click / Escape
        document.addEventListener('click', (e) => {
            const ctxMenu = $('tchat-thread-ctx-menu');
            if (ctxMenu?.classList.contains('show') && !ctxMenu.contains(e.target)) {
                closeThreadContextMenu();
            }
            const docsCtxMenu = $('tui-docs-ctx-menu');
            if (docsCtxMenu?.classList.contains('show') && !docsCtxMenu.contains(e.target)) {
                closeDocsCtxMenu();
            }
            const runPop = $('tchat-running-popover');
            if (state.runningPopoverOpen && runPop && !runPop.contains(e.target) && !e.target.closest('#tchat-running-btn, #tchat-running-float-btn')) {
                closeRunningAgentsPopover();
            }
            const snpPop = $('tchat-snippets-popover');
            if (state.snippetsOpen && snpPop && !snpPop.contains(e.target) && !e.target.closest('#tchat-snippets-btn')) {
                closeSnippetsPopover();
            }
            const qPop = $('tchat-quota-popover');
            if (state.quota.popoverOpen && qPop && !qPop.contains(e.target) && !e.target.closest('#tchat-quota-btn')) {
                closeQuotaPopover();
            }
            const tgPop = $('tchat-term-grab-popover');
            if (tgPop?.classList.contains('show') && !tgPop.contains(e.target) && !e.target.closest('#tchat-term-grab-btn')) {
                closeTerminalGrabPopover();
            }
            const tbMenu = $('tterm-bridge-menu');
            if (tbMenu?.classList.contains('show') && !tbMenu.contains(e.target) && !e.target.closest('#tterm-bridge-menu-btn')) {
                tbMenu.classList.remove('show');
            }
            const arenaMenu = $('tchat-arena-menu');
            if (arenaMenu?.classList.contains('show') && !e.target.closest('#tchat-arena-split')) {
                arenaMenu.classList.remove('show');
                $('tchat-arena-menu-btn')?.setAttribute('aria-expanded', 'false');
            }
            if (state.settledOpen || state.trashOpen) {
                const dock = $('tchat-settled-dock');
                const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
                const insideDock = dock && (dock.contains(e.target) || path.includes(dock));
                const inOverlay = e.target?.closest?.('#tchat-thread-ctx-menu, #confirm-dialog');
                if (dock && e.target?.isConnected && !insideDock && !inOverlay) {
                    closeSettledAndTrashDrawers();
                }
            }
            if (!state.openDropdown) return;
            const dm = $('tchat-dropdown-menu');
            const mp = $('tchat-model-picker-menu');
            if (dm?.contains(e.target) || mp?.contains(e.target)) return;
            if (e.target.closest('#tchat-model-btn, #tchat-effort-btn, #tchat-mode-btn, #tcmp-model-a-btn, #tcmp-model-b-btn, #tdlg-model-a-btn, #tdlg-model-b-btn, #tgame-model-a-btn, #tgame-model-b-btn')) return;
            closeDropdown();
        });
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) pollRunningAgents();
        });
        window.addEventListener('resize', () => {
            closeThreadContextMenu();
            closeDocsCtxMenu();
            if (state.runningPopoverOpen && _runningPopoverAnchor) {
                positionRunningAgentsPopover(_runningPopoverAnchor);
            }
        });
        window.addEventListener('blur', () => {
            closeThreadContextMenu();
            closeDocsCtxMenu();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'F2' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                toggleConversationSwitcher();
                return;
            }
            if (e.key === 'Escape' && $('tchat-switcher-modal')?.classList.contains('show')) {
                closeConversationSwitcher();
                return;
            }
            if (e.key === 'Escape' && state.runningPopoverOpen) {
                closeRunningAgentsPopover();
                return;
            }
            if (e.key === 'Escape' && state.snippetsOpen) {
                closeSnippetsPopover();
                return;
            }
            if (e.key === 'Escape' && state.quota.popoverOpen) {
                closeQuotaPopover();
                return;
            }
            if (e.key === 'Escape' && $('tchat-term-grab-popover')?.classList.contains('show')) {
                closeTerminalGrabPopover();
                return;
            }
            if (e.key === 'Escape' && $('tterm-bridge-menu')?.classList.contains('show')) {
                $('tterm-bridge-menu').classList.remove('show');
                return;
            }
            if (e.key === 'Escape' && $('tchat-arena-menu')?.classList.contains('show')) {
                $('tchat-arena-menu').classList.remove('show');
                $('tchat-arena-menu-btn')?.setAttribute('aria-expanded', 'false');
                return;
            }
            if (e.key === 'Escape' && $('tchat-saved-modal')?.classList.contains('show')) {
                $('tchat-saved-modal').classList.remove('show');
                return;
            }
            if (e.key === 'Escape' && $('tchat-history-modal')?.classList.contains('show')) {
                $('tchat-history-modal').classList.remove('show');
                return;
            }
            if (e.key === 'Escape' && $('tchat-cp-diff-modal')?.classList.contains('show')) {
                $('tchat-cp-diff-modal').classList.remove('show');
                return;
            }
            if (e.key === 'Escape' && $('tchat-el-preview-modal')?.classList.contains('show')) {
                $('tchat-el-preview-modal').classList.remove('show');
                return;
            }
            if (e.key === 'Escape' && $('tchat-att-preview-modal')?.classList.contains('show')) {
                $('tchat-att-preview-modal').classList.remove('show');
                return;
            }
            if (e.key === 'Escape' && $('tchat-thread-ctx-menu')?.classList.contains('show')) {
                closeThreadContextMenu();
                return;
            }
            if (e.key === 'Escape' && $('tui-docs-ctx-menu')?.classList.contains('show')) {
                closeDocsCtxMenu();
                return;
            }
            if (e.key === 'Escape' && $('tchat-lightbox')?.classList.contains('show')) {
                $('tchat-lightbox').classList.remove('show');
                return;
            }
            if (e.key === 'Escape' && state.openDropdown) {
                closeDropdown();
                return;
            }
            if (e.key === 'Escape' && (state.settledOpen || state.trashOpen)) {
                closeSettledAndTrashDrawers();
                return;
            }
            if ((e.ctrlKey || e.metaKey) && state.openDropdown === 'model' && e.key >= '1' && e.key <= '9') {
                const idx = Number(e.key) - 1;
                if (state.mpVisibleItems[idx]) {
                    e.preventDefault();
                    selectModelById(state.mpVisibleItems[idx].val);
                    closeDropdown();
                }
            }
        });

        const input = $('tchat-input');
        if (input) {
            cleanupEditorIfEmpty(true);
            input.addEventListener('input', () => {
                resetPromptHistory();
                if (syncInlineAttMapWithDom()) renderAttachmentChips();
                cleanupEditorIfEmpty();
                autoResizeInput();
                persistComposerDraft();
                updateAC();
            });
            input.addEventListener('blur', () => {
                if (cleanupEditorIfEmpty(true)) {
                    persistComposerDraft();
                }
            });
            input.addEventListener('mousedown', () => {
                state.historyFastBrowse = false;
            });
            input.addEventListener('keydown', (e) => {
                if (state.acMode && state.acItems.length) {
                    if (e.key === 'ArrowDown') { e.preventDefault(); state.acIndex = (state.acIndex + 1) % state.acItems.length; renderAC(); return; }
                    if (e.key === 'ArrowUp') { e.preventDefault(); state.acIndex = (state.acIndex - 1 + state.acItems.length) % state.acItems.length; renderAC(); return; }
                    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyAC(state.acIndex); return; }
                    if (e.key === 'Escape') { e.preventDefault(); hideAC(); return; }
                }
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
                    state.historyFastBrowse = false;
                }
                if (!e.isComposing && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
                    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                        e.preventDefault();
                        stepGlobalPromptHistory(e.key === 'ArrowUp' ? 1 : -1);
                        return;
                    }
                }
                if (!e.isComposing && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
                    if (e.key === 'ArrowUp' && ((state.historyFastBrowse && state.historyIndex >= 0) || isCaretOnEdgeLine(input, 'start'))) {
                        const history = getSentPromptHistory();
                        if (history.length) {
                            e.preventDefault();
                            if (state.historyIndex < 0) {
                                state.historyDraft = getComposerDraftRaw();
                                state.historyFastBrowse = !state.historyDraft;
                                state.historyIndex = history.length - 1;
                            } else if (state.historyIndex > 0) {
                                state.historyIndex -= 1;
                            }
                            setComposerTextOnly(history[state.historyIndex]);
                            autoResizeInput();
                            placeCaretAtEnd(input);
                            hideAC();
                            return;
                        }
                    } else if (e.key === 'ArrowDown' && state.historyIndex >= 0 && (state.historyFastBrowse || isCaretOnEdgeLine(input, 'end'))) {
                        const history = getSentPromptHistory();
                        e.preventDefault();
                        if (state.historyIndex < history.length - 1) {
                            state.historyIndex += 1;
                            setComposerTextOnly(history[state.historyIndex]);
                        } else {
                            const saved = state.historyDraft || '';
                            resetPromptHistory();
                            applyComposerDraftRaw(saved);
                            persistComposerDraft();
                        }
                        autoResizeInput();
                        placeCaretAtEnd(input);
                        hideAC();
                        return;
                    }
                }
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                    e.preventDefault();
                    const composed = getComposerPayload();
                    const hasContent = Boolean(
                        composed.text.trim() ||
                        composed.attachments.length ||
                        state.referencedFiles.length ||
                        state.referencedSkills.length ||
                        state.referencedThreads.length ||
                        state.referencedElements.length
                    );
                    if (!hasContent) {
                        if (isActiveChatStreaming() || !state.activeChat) return;
                        sendMessage({
                            queuedSend: true,
                            text: 'continue',
                            segments: [],
                            attachments: [],
                            referencedFiles: [],
                            skills: [],
                            referencedThreads: [],
                            referencedElements: [],
                        });
                        return;
                    }
                    if (isActiveChatStreaming()) {
                        if (!Array.isArray(state.queuedSend)) state.queuedSend = state.queuedSend ? [state.queuedSend] : [];
                        state.queuedSend.push({
                            project: state.project,
                            chatId: state.activeChat?.id || null,
                            text: composed.text,
                            segments: composed.segments,
                            attachments: [...composed.attachments],
                            referencedFiles: [...state.referencedFiles],
                            skills: [...state.referencedSkills],
                            referencedThreads: [...state.referencedThreads],
                            referencedElements: [...state.referencedElements],
                        });
                        clearComposerEditor();
                        state.referencedThreads = [];
                        state.referencedElements = [];
                        renderAttachmentChips();
                        autoResizeInput();
                        persistComposerDraft();
                        syncQueuedSendIndicator();
                        return;
                    }
                    sendMessage();
                }
            });
            input.addEventListener('paste', (e) => {
                const pastedText = e.clipboardData?.getData('text/plain') || '';
                const sel = window.getSelection();
                const savedRange = (sel && sel.rangeCount && input.contains(sel.getRangeAt(0).startContainer))
                    ? sel.getRangeAt(0).cloneRange()
                    : null;
                if (
                    _copiedMsgCache &&
                    _copiedMsgCache.attachments?.length &&
                    pastedText === _copiedMsgCache.text &&
                    (Date.now() - _copiedMsgCache.copiedAt) < 30 * 60 * 1000
                ) {
                    e.preventDefault();
                    const nodes = [];
                    if (_copiedMsgCache.segments?.length) {
                        for (const seg of _copiedMsgCache.segments) {
                            if (seg.type === 'text' && seg.text) {
                                nodes.push(document.createTextNode(seg.text));
                            } else if (seg.type === 'image') {
                                const att = _copiedMsgCache.attachments[seg.index];
                                if (att) nodes.push(createInlineImgChip(att));
                            }
                        }
                    } else {
                        if (pastedText) nodes.push(document.createTextNode(pastedText));
                        for (const a of _copiedMsgCache.attachments) {
                            nodes.push(createInlineImgChip(a));
                        }
                    }
                    insertNodesAtRange(nodes, savedRange);
                    return;
                }
                const items = e.clipboardData?.items || [];
                let handledFile = false;
                for (const it of items) {
                    if (it.kind === 'file') {
                        const f = it.getAsFile();
                        if (f) {
                            handledFile = true;
                            uploadFileObj(f, savedRange);
                        }
                    }
                }
                if (handledFile) {
                    e.preventDefault();
                    return;
                }
                // Detect pasted thread reference links (from right-click -> Copy thread ref).
                if (pastedText) {
                    THREAD_REF_PATTERN.lastIndex = 0;
                    if (THREAD_REF_PATTERN.test(pastedText)) {
                        THREAD_REF_PATTERN.lastIndex = 0;
                        e.preventDefault();
                        let match;
                        let attached = 0;
                        while ((match = THREAD_REF_PATTERN.exec(pastedText)) !== null) {
                            let refProj = match[1];
                            try { refProj = decodeURIComponent(match[1]); } catch (_) {}
                            if (attachThreadReference({ project: refProj, chat_id: match[2] })) {
                                attached += 1;
                            }
                        }
                        const leftover = pastedText.replace(THREAD_REF_PATTERN, '').trim();
                        if (leftover) {
                            insertNodesAtRange([document.createTextNode(leftover)], savedRange);
                        }
                        if (attached > 0) showChatToast(`Attached ${attached} thread${attached === 1 ? '' : 's'} for AI context`);
                        updateAC();
                        return;
                    }
                }
                // Paste plain text only (avoid bringing in external HTML styles).
                if (pastedText) {
                    e.preventDefault();
                    insertNodesAtRange([document.createTextNode(pastedText)], savedRange);
                    updateAC();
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
                // restoreTerminalLayout reveals the terminal synchronously before its
                // first await. Keep chat mode selected before entering that function.
                const chatWasOpen = state.open;
                if (chatWasOpen) applyViewVisibility();
                const res = await origRestore.call(this, projectName, ...args);
                try {
                    if (projectName) {
                        reportActiveProjectToBridge(projectName);
                        syncWorkspaceSelectorIcon(projectName, true);
                        refreshDocsStatus(projectName);
                    }
                    if (state.open) {
                        await window.onTUIChatProjectChanged(projectName);
                    } else {
                        state.project = projectName;
                    }
                } catch (_) {}
                return res;
            };
        }
        const origGoHome = window.goHome;
        if (typeof origGoHome === 'function') {
            window.goHome = function (...args) {
                state.open = false;
                try { localStorage.setItem('tui-chat-open', '0'); } catch (_) {}
                applyViewVisibility();
                return origGoHome.apply(this, args);
            };
        }

        // Restore Chat view across page refresh if it was open before reload
        let wantsChatOpen = false;
        try { wantsChatOpen = localStorage.getItem('tui-chat-open') === '1'; } catch (_) {}
        if (wantsChatOpen) {
            state.open = true;
            let attempts = 0;
            const poll = setInterval(async () => {
                attempts += 1;
                if (!state.open || state.project) { clearInterval(poll); return; }
                const proj = activeProjectName();
                if (proj) {
                    clearInterval(poll);
                    applyViewVisibility();
                    ensureBootstrapLoaded();
                    await syncChatProject(proj);
                } else if (attempts >= 60) {
                    clearInterval(poll);
                    state.open = false;
                    applyViewVisibility();
                }
            }, 50);
        }
    }

    async function loadProviderSettings() {
        try {
            ensureOllamaProviderCheckbox();
            ensureLiveProviderCheckbox();
            ensureDocsToastNotifyCheckbox();
            const res = await fetch('/api/chat/config', { cache: 'no-store' });
            const data = await res.json();
            const enabled = data.config?.enabled_providers || {};
            ['gemini', 'codex', 'pi', 'kiro', 'ollama', 'live'].forEach(provider => {
                const input = $(`chat-provider-${provider}`);
                if (input) input.checked = enabled[provider] !== false;
            });
            if ($('chat-pi-auto-continue-truncated')) $('chat-pi-auto-continue-truncated').checked = data.config?.pi_auto_continue_truncated === true;
            if ($('chat-pi-auto-continue-overload')) $('chat-pi-auto-continue-overload').checked = data.config?.pi_auto_continue_overload === true;
            
            // Load inherit model setting
            state.inheritModelFromActiveChat = data.config?.inherit_model_from_active_chat === true;
            if ($('chat-inherit-model')) $('chat-inherit-model').checked = state.inheritModelFromActiveChat;
            
            state.chatNotify = {
                enabled: data.config?.chat_notify_enabled === true,
                approval: data.config?.chat_notify_approval !== false,
                inapp: data.config?.chat_notify_inapp !== false,
                browser: data.config?.chat_notify_browser === true,
                docsToast: data.config?.chat_notify_docs_toast !== false,
            };
            if ($('chat-notify-enabled')) $('chat-notify-enabled').checked = state.chatNotify.enabled;
            if ($('chat-notify-approval')) $('chat-notify-approval').checked = state.chatNotify.approval;
            if ($('chat-notify-inapp')) $('chat-notify-inapp').checked = state.chatNotify.inapp;
            if ($('chat-notify-browser')) $('chat-notify-browser').checked = state.chatNotify.browser;
            if ($('chat-notify-docs-toast')) $('chat-notify-docs-toast').checked = state.chatNotify.docsToast;
            state.titleModel = String(data.config?.title_model || '');
            state.summaryModel = String(data.config?.summary_model || '');
            state.defaultProvider = String(data.config?.default_provider || 'gemini');
            state.defaultModel = String(data.config?.default_model || '');
            state.providerSettingsLoaded = true;
            if (state.models && state.models.length) {
                state.titleModels = state.models;
                renderTitleModelOptions(state.titleModel);
                renderSummaryModelOptions(state.summaryModel);
                renderDefaultProviderOptions(state.defaultProvider, state.defaultModel);
                updateDefaultProviderUIState();
            } else {
                // Lazy-load model lists for Settings dropdowns only when interacted with (or via ensureBootstrapLoaded in Chat).
                const lazyFillSettingsModels = () => {
                    if (!state.models.length && !state.modelsLoading) loadModels(false);
                };
                ['chat-default-provider', 'chat-default-model', 'chat-title-provider', 'chat-title-model', 'chat-summary-provider', 'chat-summary-model'].forEach(id => {
                    const el = $(id);
                    if (el && !el.dataset.lazyModelsBound) {
                        el.dataset.lazyModelsBound = 'true';
                        el.addEventListener('pointerdown', lazyFillSettingsModels, { once: true });
                        el.addEventListener('focus', lazyFillSettingsModels, { once: true });
                    }
                });
            }
        } catch (_) {}
    }

    function renderTitleModelOptions(preferredModel = '') {
        const providerSelect = $('chat-title-provider');
        const modelSelect = $('chat-title-model');
        if (!providerSelect || !modelSelect) return;
        const models = state.titleModels || [];
        const providerNames = { gemini: 'Gemini', codex: 'Codex', pi: 'Pi', kiro: 'Kiro', ollama: 'Ollama', live: 'Gemini Live' };
        const providers = [...new Set(models.map(model => String(model.provider || providerForModelId(model.val))))];
        const selectedModel = preferredModel || state.titleModel || models[0]?.val || '';
        let selectedProvider = providerSelect.value || providerForModelId(selectedModel);
        if (!providers.includes(selectedProvider)) selectedProvider = providers[0] || 'gemini';
        providerSelect.innerHTML = providers.map(provider => `<option value="${escHtml(provider)}">${escHtml(providerNames[provider] || cap(provider))}</option>`).join('');
        providerSelect.value = selectedProvider;
        const options = models.filter(model => String(model.provider || providerForModelId(model.val)) === selectedProvider);
        modelSelect.innerHTML = options.map(model => `<option value="${escHtml(model.val)}">${escHtml(cleanModelDisplayName(model))}</option>`).join('');
        if (options.some(model => model.val === selectedModel)) modelSelect.value = selectedModel;
        else if (options.length) modelSelect.value = options[0].val;
        modelSelect.disabled = !options.length;
        if (modelSelect.value && modelSelect.value !== state.titleModel) saveTitleModelSetting();
    }

    function renderSummaryModelOptions(preferredModel = '') {
        const providerSelect = $('chat-summary-provider');
        const modelSelect = $('chat-summary-model');
        if (!providerSelect || !modelSelect) return;
        const models = state.titleModels || [];
        const providerNames = { gemini: 'Gemini', codex: 'Codex', pi: 'Pi', kiro: 'Kiro', ollama: 'Ollama', live: 'Gemini Live' };
        const providers = [...new Set(models.map(model => String(model.provider || providerForModelId(model.val))))];
        const selectedModel = preferredModel || state.summaryModel || state.titleModel || models[0]?.val || '';
        let selectedProvider = providerSelect.value || providerForModelId(selectedModel);
        if (!providers.includes(selectedProvider)) selectedProvider = providers[0] || 'gemini';
        providerSelect.innerHTML = providers.map(provider => `<option value="${escHtml(provider)}">${escHtml(providerNames[provider] || cap(provider))}</option>`).join('');
        providerSelect.value = selectedProvider;
        const options = models.filter(model => String(model.provider || providerForModelId(model.val)) === selectedProvider);
        modelSelect.innerHTML = options.map(model => `<option value="${escHtml(model.val)}">${escHtml(cleanModelDisplayName(model))}</option>`).join('');
        if (options.some(model => model.val === selectedModel)) modelSelect.value = selectedModel;
        else if (options.length) modelSelect.value = options[0].val;
        modelSelect.disabled = !options.length;
        if (modelSelect.value && modelSelect.value !== state.summaryModel) saveSummaryModelSetting();
    }

    function renderDefaultProviderOptions(preferredProvider = '', preferredModel = '') {
        const providerSelect = $('chat-default-provider');
        const modelSelect = $('chat-default-model');
        if (!providerSelect || !modelSelect) return;
        const models = state.titleModels || [];
        const providerNames = { gemini: 'Gemini', codex: 'Codex', pi: 'Pi', kiro: 'Kiro', ollama: 'Ollama', live: 'Gemini Live' };
        const providers = [...new Set(models.map(model => String(model.provider || providerForModelId(model.val))))];
        
        // Rebuild and set provider dropdown so dynamic providers like Ollama appear
        providerSelect.innerHTML = providers.map(provider => `<option value="${escHtml(provider)}">${escHtml(providerNames[provider] || cap(provider))}</option>`).join('');
        let selectedProvider = preferredProvider || state.defaultProvider || 'gemini';
        if (!providers.includes(selectedProvider) && providers.length) selectedProvider = providers[0];
        providerSelect.value = selectedProvider;
        
        // Filter models by selected provider
        const options = models.filter(model => String(model.provider || providerForModelId(model.val)) === selectedProvider);
        modelSelect.innerHTML = options.map(model => `<option value="${escHtml(model.val)}">${escHtml(cleanModelDisplayName(model))}</option>`).join('');
        
        // Set model dropdown
        const selectedModel = preferredModel || state.defaultModel || options[0]?.val || '';
        if (options.some(model => model.val === selectedModel)) modelSelect.value = selectedModel;
        else if (options.length) modelSelect.value = options[0].val;
        modelSelect.disabled = !options.length;
    }

    async function saveDefaultProviderSetting() {
        const selectedProvider = $('chat-default-provider')?.value || '';
        const selectedModel = $('chat-default-model')?.value || '';
        if (!selectedProvider) return;
        
        state.defaultProvider = selectedProvider;
        state.defaultModel = selectedModel;
        
        const status = $('chat-provider-settings-status');
        try {
            const res = await fetch('/api/chat/config', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ default_provider: selectedProvider, default_model: selectedModel }),
            });
            if (!res.ok) throw new Error('Could not save default provider settings.');
            if (status) status.textContent = 'Default provider and model saved.';
        } catch (err) {
            if (status) status.textContent = err.message || 'Could not save default provider settings.';
        }
    }

    function updateDefaultProviderUIState() {
        const wrapper = $('chat-default-provider-wrapper');
        const inheritCheckbox = $('chat-inherit-model');
        if (!wrapper || !inheritCheckbox) return;
        
        const disabled = inheritCheckbox.checked;
        wrapper.style.opacity = disabled ? '0.5' : '1';
        wrapper.style.pointerEvents = disabled ? 'none' : 'auto';
        
        const providerSelect = $('chat-default-provider');
        const modelSelect = $('chat-default-model');
        if (providerSelect) providerSelect.disabled = disabled;
        if (modelSelect) modelSelect.disabled = disabled;
    }

    async function saveInheritModelSetting() {
        const checked = $('chat-inherit-model')?.checked || false;
        state.inheritModelFromActiveChat = checked;
        updateDefaultProviderUIState();
        
        const status = $('chat-provider-settings-status');
        try {
            const res = await fetch('/api/chat/config', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ inherit_model_from_active_chat: checked }),
            });
            if (!res.ok) throw new Error('Could not save inherit model setting.');
            if (status) status.textContent = checked ? 'New chats will inherit model from active chat.' : 'New chats will use default provider.';
        } catch (err) {
            if (status) status.textContent = err.message || 'Could not save inherit model setting.';
        }
    }

    async function saveSummaryModelSetting() {
        const selected = $('chat-summary-model')?.value || '';
        if (!selected || selected === state.summaryModel) return;
        state.summaryModel = selected;
        const status = $('chat-provider-settings-status');
        try {
            const res = await fetch('/api/chat/config', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ summary_model: selected }),
            });
            if (!res.ok) throw new Error('Could not save summary model.');
            if (status) status.textContent = 'Summary model saved.';
        } catch (err) {
            if (status) status.textContent = err.message || 'Could not save summary model.';
        }
    }

    async function saveTitleModelSetting() {
        const selected = $('chat-title-model')?.value || '';
        if (!selected || selected === state.titleModel) return;
        state.titleModel = selected;
        const status = $('chat-provider-settings-status');
        try {
            const res = await fetch('/api/chat/config', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ title_model: selected }),
            });
            if (!res.ok) throw new Error('Could not save title generation model.');
            if (status) status.textContent = 'Title generation model saved.';
        } catch (err) {
            if (status) status.textContent = err.message || 'Could not save title generation model.';
        }
    }

    function notifyChatResponseFinished(chatObj, projectName, chatId, assistantMsg, startedAtMs) {
        const cfg = state.chatNotify || { enabled: false, inapp: true, browser: false };
        if (!cfg.enabled) return;
        if (!cfg.inapp && !cfg.browser) return;
        if (assistantMsg?.stopped) return;
        const durationMs = startedAtMs ? Math.max(0, Date.now() - startedAtMs) : 0;
        const chatTitle = chatObj?.title || 'AI Chat';
        const title = `${projectName || 'Chat'} · ${chatTitle}`;
        const model = assistantMsg?.model || chatObj?.model || '';
        const modelShort = model ? String(model).replace(/^(codex|pi|kiro):/i, '') : '';
        const statusText = assistantMsg?.error ? 'Response ended with an error' : 'Response finished';
        const parts = [statusText];
        if (modelShort) parts.push(modelShort);
        if (durationMs > 0) parts.push(formatLiveElapsed(durationMs));
        const message = parts.join(' · ');

        const focusChat = () => {
            window.focus();
            if (typeof switchMainView === 'function') switchMainView('chat');
            else if (!state.open && typeof window.toggleTUIChatView === 'function') window.toggleTUIChatView(true);
            if (projectName && projectName !== state.project) {
                if (typeof selectProject === 'function') selectProject(projectName);
            } else if (chatId && chatId !== state.activeChat?.id) {
                openChatThread(chatId);
            }
        };

        if (cfg.inapp) {
            if (typeof playTerminalNotificationSound === 'function') {
                try { playTerminalNotificationSound(); } catch (_) {}
            }
            if (typeof showTerminalCommandToast === 'function') {
                showTerminalCommandToast(title, message, null, focusChat);
            }
        }
        if (cfg.browser && 'Notification' in window && Notification.permission === 'granted') {
            try {
                const n = new Notification(title, {
                    body: message,
                    tag: `chat-response-${projectName}-${chatId}`,
                    renotify: true,
                });
                n.onclick = () => { focusChat(); n.close(); };
            } catch (err) {
                console.warn('Could not show chat desktop notification:', err);
            }
        }
    }

    function notifyChatApprovalRequired(chatObj, projectName, chatId, toolCall) {
        const cfg = state.chatNotify || { enabled: false, approval: true, inapp: true, browser: false };
        if (!cfg.approval) return;
        if (!cfg.inapp && !cfg.browser) return;
        const chatTitle = chatObj?.title || 'AI Chat';
        const title = `Approval required · ${projectName || 'Chat'}`;
        const toolName = toolCall?.name || 'Tool';
        const cmdPreview = toolCall?.args?.command || toolCall?.args?.cmd || toolCall?.args?.path || '';
        const detail = cmdPreview ? `${toolName}: ${String(cmdPreview).slice(0, 80)}` : toolName;
        const message = `${chatTitle} — ${detail}`;

        const focusChat = () => {
            window.focus();
            if (typeof switchMainView === 'function') switchMainView('chat');
            else if (!state.open && typeof window.toggleTUIChatView === 'function') window.toggleTUIChatView(true);
            if (projectName && projectName !== state.project) {
                if (typeof selectProject === 'function') selectProject(projectName);
            } else if (chatId && chatId !== state.activeChat?.id) {
                openChatThread(chatId);
            }
        };

        if (cfg.inapp) {
            if (typeof playTerminalNotificationSound === 'function') {
                try { playTerminalNotificationSound(); } catch (_) {}
            }
            if (typeof showTerminalCommandToast === 'function') {
                showTerminalCommandToast(title, message, null, focusChat);
            }
        }
        if (cfg.browser && 'Notification' in window && Notification.permission === 'granted') {
            try {
                const n = new Notification(title, {
                    body: message,
                    tag: `chat-approval-${projectName}-${chatId}-${toolCall?.approval_id || toolCall?.id || ''}`,
                    renotify: true,
                    requireInteraction: true,
                });
                n.onclick = () => { focusChat(); n.close(); };
            } catch (err) {
                console.warn('Could not show approval desktop notification:', err);
            }
        }
    }

    async function saveChatNotifySettings(changedKind) {
        const enabled = Boolean($('chat-notify-enabled')?.checked);
        const approval = Boolean($('chat-notify-approval')?.checked);
        const inapp = Boolean($('chat-notify-inapp')?.checked);
        let browser = Boolean($('chat-notify-browser')?.checked);
        const docsToast = $('chat-notify-docs-toast')
            ? Boolean($('chat-notify-docs-toast').checked)
            : (state.chatNotify?.docsToast !== false);
        if (changedKind === 'browser' && browser && 'Notification' in window && Notification.permission === 'default') {
            try {
                const perm = await Notification.requestPermission();
                if (perm !== 'granted') {
                    browser = false;
                    if ($('chat-notify-browser')) $('chat-notify-browser').checked = false;
                }
            } catch (_) {
                browser = false;
                if ($('chat-notify-browser')) $('chat-notify-browser').checked = false;
            }
        }
        state.chatNotify = { enabled, approval, inapp, browser, docsToast };
        if (!docsToast) hideDocsToast();
        const status = $('chat-provider-settings-status');
        try {
            const res = await fetch('/api/chat/config', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    chat_notify_enabled: enabled,
                    chat_notify_approval: approval,
                    chat_notify_inapp: inapp,
                    chat_notify_browser: browser,
                    chat_notify_docs_toast: docsToast,
                }),
            });
            if (!res.ok) throw new Error('Could not save notification settings.');
            if (status) status.textContent = 'Notification settings saved.';
        } catch (err) {
            await loadProviderSettings();
            if (status) status.textContent = err.message || 'Could not save notification settings.';
        }
    }

    function testChatNotification() {
        const cfg = state.chatNotify || { enabled: false, inapp: true, browser: false };
        if (cfg.inapp) {
            if (typeof playTerminalNotificationSound === 'function') {
                try { playTerminalNotificationSound(); } catch (_) {}
            }
            if (typeof showTerminalCommandToast === 'function') {
                showTerminalCommandToast('AI Chat notification test', 'In-app response notifications are ready.');
            }
        }
        if (cfg.browser && 'Notification' in window && Notification.permission === 'granted') {
            try {
                new Notification('AI Chat notification test', { body: 'Desktop response notifications are ready.' });
            } catch (_) {}
        }
    }

    async function savePiRecoverySettings() {
        const status = $('chat-provider-settings-status');
        try {
            const res = await fetch('/api/chat/config', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    pi_auto_continue_truncated: Boolean($('chat-pi-auto-continue-truncated')?.checked),
                    pi_auto_continue_overload: Boolean($('chat-pi-auto-continue-overload')?.checked),
                }),
            });
            if (!res.ok) throw new Error('Could not save Pi recovery settings.');
            if (status) status.textContent = 'Pi recovery settings saved.';
        } catch (err) {
            await loadProviderSettings();
            if (status) status.textContent = err.message || 'Could not save Pi recovery settings.';
        }
    }

    async function saveProviderSettings(changedProvider) {
        const providers = {};
        ['gemini', 'codex', 'pi', 'kiro', 'ollama', 'live'].forEach(provider => {
            const el = $(`chat-provider-${provider}`);
            if (el) providers[provider] = Boolean(el.checked);
        });
        const status = $('chat-provider-settings-status');
        if (!Object.values(providers).some(Boolean)) {
            const changed = $(`chat-provider-${changedProvider}`);
            if (changed) changed.checked = true;
            if (status) status.textContent = 'Keep at least one provider enabled.';
            return;
        }
        try {
            const res = await fetch('/api/chat/config', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enabled_providers: providers }),
            });
            if (!res.ok) throw new Error('Could not save provider settings.');
            if (status) status.textContent = 'Provider settings saved.';
            await loadModels(false);
        } catch (err) {
            await loadProviderSettings();
            if (status) status.textContent = err.message || 'Could not save provider settings.';
        }
    }

    // ------------------------------------------------------------------
    // Integrated Live Browser Split Pane (T3 Code-style, shared CDP)
    // ------------------------------------------------------------------

    const br = {
        open: false,
        autoCollapsedThreads: false,
        running: false,
        headless: true,
        mobile: false,
        inspectMode: false,
        errorsOpen: false,
        preferIframe: false, // auto-true for localhost if user switches to it
        tabs: [],
        activeTab: null,
        viewport: { width: 1280, height: 820, mobile: false },
        streamAbort: null,
        frameImg: new Image(),
        width: (() => {
            try { return Math.max(280, Math.min(960, Number(localStorage.getItem('tui-browser-width')) || 440)); }
            catch (_) { return 440; }
        })(),
        devPorts: [],
        aiStudio: {
            open: false,
            autoWatch: false,
            accessMode: 'ask',
            allowAllSession: false,
            pollTimer: null,
            pollInFlight: false,
            executing: false,
            pendingApproval: null,
            processedTurns: new Set(),
            logs: [],
        },
    };

    const BR_ICONS = {
        globe: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a15 15 0 0 1 0 18"/><path d="M12 3a15 15 0 0 0 0 18"/></svg>`,
        back: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>`,
        fwd: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`,
        reload: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>`,
        plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
        inspect: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>`,
        shot: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`,
        mobile: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>`,
        ext: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`,
        bridge: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v4"/><path d="M7 6h10l1 5a6 6 0 0 1-12 0l1-5z"/><path d="M12 17v5"/><path d="M8 22h8"/></svg>`,
        close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`,
    };

    function isLocalUrl(url) {
        return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(String(url || ''));
    }

    function initBrowserPanel() {
        const panel = $('tui-chat-panel');
        const topActions = document.querySelector('.tchat-topbar-actions');
        if (!panel || !topActions || $('tchat-browser-pane')) return;

        // Add Globe toggle button to the Chat topbar
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.id = 'tchat-browser-toggle-btn';
        toggleBtn.className = 'tchat-icon-btn icon-only';
        toggleBtn.title = 'Toggle live browser panel';
        toggleBtn.setAttribute('aria-label', 'Toggle live browser panel');
        toggleBtn.innerHTML = BR_ICONS.globe;
        toggleBtn.addEventListener('click', () => toggleBrowserPane());
        topActions.insertBefore(toggleBtn, topActions.lastElementChild || null);

        // Build resizer + browser pane
        const resizer = document.createElement('div');
        resizer.id = 'tchat-browser-resizer';
        resizer.className = 'tchat-browser-resizer';

        const pane = document.createElement('aside');
        pane.id = 'tchat-browser-pane';
        pane.style.flexBasis = br.width + 'px';
        pane.innerHTML = `
            <div class="tbr-tabs-bar">
                <div class="tbr-tabs-scroll" id="tbr-tabs"></div>
                <button type="button" class="tbr-icon-btn" id="tbr-new-tab-btn" title="New tab">${BR_ICONS.plus}</button>
                <button type="button" class="tbr-icon-btn" id="tbr-mobile-btn" title="Toggle mobile viewport (390×844)">${BR_ICONS.mobile}</button>
                <button type="button" class="tbr-icon-btn" id="tbr-popout-btn" title="Open profile in visible Chrome window">${BR_ICONS.ext}</button>
                <button type="button" class="tbr-icon-btn" id="tbr-close-btn" title="Close browser panel">${BR_ICONS.close}</button>
            </div>
            <div class="tbr-nav-bar">
                <button type="button" class="tbr-icon-btn" id="tbr-back-btn" title="Back">${BR_ICONS.back}</button>
                <button type="button" class="tbr-icon-btn" id="tbr-fwd-btn" title="Forward">${BR_ICONS.fwd}</button>
                <button type="button" class="tbr-icon-btn" id="tbr-reload-btn" title="Reload">${BR_ICONS.reload}</button>
                <div class="tbr-url-wrap">
                    <input type="text" class="tbr-url-input" id="tbr-url-input" placeholder="Enter URL or localhost:port…" autocomplete="off" spellcheck="false" />
                    <button type="button" class="tbr-mode-pill" id="tbr-mode-pill" title="Switch between Live CDP stream and local iframe" hidden>LIVE</button>
                </div>
                <button type="button" class="tbr-icon-btn" id="tbr-inspect-btn" title="Pick element &amp; send to chat">${BR_ICONS.inspect}</button>
                <button type="button" class="tbr-icon-btn" id="tbr-shot-btn" title="Capture screenshot &amp; attach to chat">${BR_ICONS.shot}</button>
                <button type="button" class="tbr-icon-btn" id="tbr-aistudio-btn" title="Google AI Studio Workspace Bridge">${BR_ICONS.bridge}</button>
                <button type="button" class="tbr-err-badge" id="tbr-err-badge" title="Console &amp; network errors" hidden>0</button>
            </div>
            <div class="tbr-viewport" id="tbr-viewport">
                <div class="tbr-inspect-banner" id="tbr-inspect-banner" hidden>Click any element to send to chat · Esc to cancel</div>
                <div class="tbr-inspect-box" id="tbr-inspect-box" hidden><span class="tbr-inspect-tag" id="tbr-inspect-tag"></span></div>
                <div class="tbr-start" id="tbr-start">
                    <h4>Shared Live Browser</h4>
                    <p>Same Chromium session for you and Gemini, Codex, Pi &amp; Kiro. Full CDP control with zero iframe restrictions.</p>
                    <div class="tbr-start-actions">
                        <button type="button" class="tbr-btn" id="tbr-launch-btn">Start Live Browser</button>
                        <button type="button" class="tbr-btn secondary" id="tbr-launch-visible-btn">Visible Window</button>
                    </div>
                    <div class="tbr-ports-wrap" id="tbr-ports-wrap" hidden>
                        <div class="tbr-ports-label">Running local servers</div>
                        <div class="tbr-ports" id="tbr-ports"></div>
                    </div>
                </div>
                <canvas class="tbr-canvas" id="tbr-canvas" tabindex="0" hidden></canvas>
                <iframe class="tbr-iframe" id="tbr-iframe" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals" hidden></iframe>
            </div>
            <div class="tbr-errors-drawer" id="tbr-errors-drawer">
                <div class="tbr-errors-head">
                    <span>Console &amp; Network Errors</span>
                    <div class="tbr-errors-actions">
                        <button type="button" id="tbr-send-errs-btn">Send to chat</button>
                        <button type="button" id="tbr-clear-errs-btn">Clear</button>
                    </div>
                </div>
                <div class="tbr-errors-list" id="tbr-errors-list"></div>
            </div>
            <div class="tbr-aistudio-drawer" id="tbr-aistudio-drawer"></div>
        `;

        panel.appendChild(resizer);
        panel.appendChild(pane);

        // Resizer drag logic (always keep enough width for .tchat-main)
        resizer.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            resizer.classList.add('dragging');
            const startX = e.clientX;
            const startW = pane.getBoundingClientRect().width || br.width;
            const onMove = (mv) => {
                const panelW = panel.getBoundingClientRect().width || window.innerWidth;
                const threadsEl = $('tchat-threads');
                const threadsW = (threadsEl && !threadsEl.classList.contains('collapsed'))
                    ? threadsEl.getBoundingClientRect().width
                    : 0;
                const minChatW = 340;
                const maxW = Math.max(280, panelW - threadsW - minChatW);
                const nextW = Math.max(280, Math.min(maxW, startW + (startX - mv.clientX)));
                br.width = Math.round(nextW);
                pane.style.flexBasis = br.width + 'px';
                brSyncCompactLayout();
            };
            const onUp = () => {
                resizer.classList.remove('dragging');
                try { localStorage.setItem('tui-browser-width', String(br.width)); } catch (_) {}
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
        });

        window.addEventListener('resize', () => {
            if (br.open) brClampWidth();
            else brSyncCompactLayout();
        });

        // Wire controls
        $('tbr-close-btn').onclick = () => toggleBrowserPane(false);
        $('tbr-launch-btn').onclick = () => brLaunch(true);
        $('tbr-launch-visible-btn').onclick = () => brLaunch(false);
        $('tbr-popout-btn').onclick = () => brLaunch(false, br.activeTab?.url || 'about:blank');
        $('tbr-new-tab-btn').onclick = () => brNewTab('about:blank');
        $('tbr-back-btn').onclick = () => brHistory('back');
        $('tbr-fwd-btn').onclick = () => brHistory('forward');
        $('tbr-reload-btn').onclick = () => brHistory('reload');
        $('tbr-mobile-btn').onclick = () => brToggleMobile();
        $('tbr-inspect-btn').onclick = () => brSetInspectMode(!br.inspectMode);
        $('tbr-shot-btn').onclick = () => brAttachScreenshot();
        $('tbr-aistudio-btn').onclick = () => brToggleAiStudioDrawer();
        $('tbr-err-badge').onclick = () => brToggleErrors();
        $('tbr-clear-errs-btn').onclick = () => brClearErrors();
        $('tbr-send-errs-btn').onclick = () => brSendErrorsToChat();
        $('tbr-mode-pill').onclick = () => {
            br.preferIframe = !br.preferIframe;
            brRenderView();
        };

        const urlInput = $('tbr-url-input');
        urlInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                brNavigate(urlInput.value);
                urlInput.blur();
            }
        });
        urlInput.addEventListener('focus', () => urlInput.select());

        brBindCanvasInput();

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && br.inspectMode) brSetInspectMode(false);
        });

        try {
            if (localStorage.getItem('tui-browser-open') === '1') {
                toggleBrowserPane(true);
            }
        } catch (_) {}
    }

    function brSyncCompactLayout() {
        const mainEl = document.querySelector('.tchat-main');
        if (!mainEl) return;
        const mainW = mainEl.getBoundingClientRect().width || 0;
        mainEl.classList.toggle('compact', Boolean(br.open && mainW > 0 && mainW < 500));
        mainEl.classList.toggle('compact-compare', Boolean(br.open && mainW > 0 && mainW < 580));
    }

    function brClampWidth() {
        const panel = $('tui-chat-panel');
        const pane = $('tchat-browser-pane');
        if (!panel || !pane) return;
        if (!br.open) {
            brSyncCompactLayout();
            return;
        }
        const panelW = panel.getBoundingClientRect().width || window.innerWidth;
        const threadsEl = $('tchat-threads');
        const threadsW = (threadsEl && !threadsEl.classList.contains('collapsed'))
            ? threadsEl.getBoundingClientRect().width
            : 0;
        const minChatW = 340;
        const maxW = Math.max(280, panelW - threadsW - minChatW);
        const applied = Math.max(280, Math.min(maxW, br.width));
        pane.style.flexBasis = Math.round(applied) + 'px';
        requestAnimationFrame(brSyncCompactLayout);
    }

    async function toggleBrowserPane(force) {
        const next = typeof force === 'boolean' ? force : !br.open;
        br.open = next;
        try { localStorage.setItem('tui-browser-open', next ? '1' : '0'); } catch (_) {}

        const panel = $('tui-chat-panel');
        const threadsEl = $('tchat-threads');
        if (next && panel && threadsEl && !threadsEl.classList.contains('collapsed')) {
            const panelW = panel.getBoundingClientRect().width || window.innerWidth;
            const threadsW = threadsEl.getBoundingClientRect().width || 248;
            // Auto-collapse thread sidebar on narrower viewports so chat + browser split cleanly.
            if (panelW - threadsW < 720) {
                state.threadsVisible = false;
                br.autoCollapsedThreads = true;
                threadsEl.classList.add('collapsed');
            }
        } else if (!next && br.autoCollapsedThreads && threadsEl) {
            br.autoCollapsedThreads = false;
            state.threadsVisible = true;
            threadsEl.classList.remove('collapsed');
        }

        $('tchat-browser-pane')?.classList.toggle('open', next);
        $('tchat-browser-resizer')?.classList.toggle('open', next);
        $('tchat-browser-toggle-btn')?.classList.toggle('active', next);
        brClampWidth();
        if (next) {
            await brLoadDevPorts();
            await brRefreshStatus();
            if (br.running) brConnectStream();
            brRenderView();
        } else {
            brDisconnectStream();
            brSetInspectMode(false);
            brStopAiStudioWatch();
        }
    }

    async function brLoadDevPorts() {
        try {
            const res = await fetch('/api/browser/dev-ports', { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            br.devPorts = data.ports || [];
            const wrap = $('tbr-ports-wrap');
            const list = $('tbr-ports');
            if (!wrap || !list) return;
            if (!br.devPorts.length) { wrap.hidden = true; return; }
            wrap.hidden = false;
            list.innerHTML = br.devPorts.map(p =>
                `<button type="button" class="tbr-port-chip" data-port-url="${escHtml(p.url)}" title="${escHtml(p.label)}">:${p.port} ${escHtml(p.label)}</button>`
            ).join('');
            list.querySelectorAll('[data-port-url]').forEach(btn => {
                btn.onclick = () => brNavigate(btn.dataset.portUrl);
            });
        } catch (_) {}
    }

    async function brRefreshStatus() {
        try {
            const res = await fetch('/api/browser/status', { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            brApplyState(data.status, data.tabs);
        } catch (_) {}
    }

    function brApplyState(status, tabs) {
        if (status) {
            br.running = Boolean(status.running);
            br.headless = Boolean(status.headless);
            if (status.viewport) br.viewport = status.viewport;
            br.mobile = Boolean(br.viewport.mobile);
            br.activeTab = status.active_tab || null;
            $('tbr-mobile-btn')?.classList.toggle('active', br.mobile);
            const badge = $('tbr-err-badge');
            const errCount = Number(status.error_count || 0);
            if (badge) {
                badge.hidden = errCount <= 0;
                badge.textContent = String(errCount);
            }
        }
        if (Array.isArray(tabs)) {
            br.tabs = tabs;
            brRenderTabs();
        }
        const urlInput = $('tbr-url-input');
        if (urlInput && document.activeElement !== urlInput && br.activeTab) {
            urlInput.value = br.activeTab.url === 'about:blank' ? '' : (br.activeTab.url || '');
        }
        brRenderView();
    }

    function brRenderTabs() {
        const el = $('tbr-tabs');
        if (!el) return;
        el.innerHTML = br.tabs.map(t => `
            <div class="tbr-tab ${t.active ? 'active' : ''}" data-tid="${escHtml(t.id)}" title="${escHtml(t.url || '')}">
                <span class="tbr-tab-dot" style="background:${t.error_count > 0 ? '#f87171' : '#38bdf8'};"></span>
                <span class="tbr-tab-title">${escHtml((t.title || 'New Tab').slice(0, 28))}</span>
                <button type="button" class="tbr-tab-close" data-close-tid="${escHtml(t.id)}" aria-label="Close tab">×</button>
            </div>`).join('');
        el.querySelectorAll('.tbr-tab').forEach(node => {
            node.onclick = (e) => {
                if (e.target.closest('.tbr-tab-close')) return;
                brActivateTab(node.dataset.tid);
            };
        });
        el.querySelectorAll('[data-close-tid]').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                brCloseTab(btn.dataset.closeTid);
            };
        });
    }

    function brRenderView() {
        const startEl = $('tbr-start');
        const canvas = $('tbr-canvas');
        const iframe = $('tbr-iframe');
        const modePill = $('tbr-mode-pill');
        if (!startEl || !canvas || !iframe) return;

        const curUrl = br.activeTab?.url || '';
        const isBlank = !curUrl || curUrl === 'about:blank';
        const local = isLocalUrl(curUrl);
        if (modePill) {
            modePill.hidden = !local || !br.running;
            modePill.textContent = br.preferIframe ? 'IFRAME' : 'LIVE';
            modePill.classList.toggle('iframe', br.preferIframe);
        }

        if (!br.running || isBlank) {
            startEl.hidden = false;
            canvas.hidden = true;
            iframe.hidden = true;
            return;
        }
        startEl.hidden = true;
        if (local && br.preferIframe) {
            canvas.hidden = true;
            iframe.hidden = false;
            if (iframe.src !== curUrl) iframe.src = curUrl;
        } else {
            iframe.hidden = true;
            canvas.hidden = false;
        }
    }

    async function brLaunch(headless, url) {
        const btn = headless ? $('tbr-launch-btn') : $('tbr-launch-visible-btn');
        if (btn) btn.disabled = true;
        try {
            const res = await fetch('/api/browser/launch', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ headless, url: url || 'about:blank' }),
            });
            const rawText = await res.text();
            let data = {};
            try { data = rawText ? JSON.parse(rawText) : {}; }
            catch (_) { throw new Error(`Browser API returned non-JSON (HTTP ${res.status}). Restart Terminal TUI and check app.log.`); }
            if (!res.ok) throw new Error(data.error || 'Could not start browser');
            brApplyState(data.status, data.tabs);
            brConnectStream();
            if (!headless) showChatToast('Opened persistent Chrome window');
        } catch (err) {
            alert(err.message || 'Could not start browser');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async function brNavigate(rawUrl) {
        const target = String(rawUrl || '').trim();
        if (!target) return;
        try {
            if (!br.running) {
                await brLaunch(true, target);
                return;
            }
            const res = await fetch('/api/browser/navigate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: target }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Navigation failed');
            brApplyState(data.status, data.tabs);
            if (!br.streamAbort) brConnectStream();
            if (br.preferIframe && isLocalUrl(data.url)) {
                const iframe = $('tbr-iframe');
                if (iframe) iframe.src = data.url;
            }
        } catch (err) {
            showChatToast(err.message || 'Navigation failed');
        }
    }

    async function brNewTab(url) {
        try {
            const res = await fetch('/api/browser/tabs/new', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: url || 'about:blank' }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not open tab');
            brApplyState(data.status, data.tabs);
            brLoadDevPorts();
            if (!br.streamAbort) brConnectStream();
        } catch (err) {
            showChatToast(err.message || 'Could not open tab');
        }
    }

    async function brActivateTab(tid) {
        if (!tid) return;
        try {
            const res = await fetch(`/api/browser/tabs/${encodeURIComponent(tid)}/activate`, { method: 'POST' });
            const data = await res.json();
            if (res.ok) {
                brApplyState(data.status, data.tabs);
                if (br.errorsOpen) brLoadErrors();
            }
        } catch (_) {}
    }

    async function brCloseTab(tid) {
        if (!tid) return;
        try {
            const res = await fetch(`/api/browser/tabs/${encodeURIComponent(tid)}`, { method: 'DELETE' });
            const data = await res.json();
            if (res.ok) brApplyState(data.status, data.tabs);
        } catch (_) {}
    }

    async function brHistory(action) {
        if (br.preferIframe && isLocalUrl(br.activeTab?.url)) {
            const iframe = $('tbr-iframe');
            if (action === 'reload' && iframe) { iframe.src = iframe.src; return; }
        }
        try {
            await fetch('/api/browser/history', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action }),
            });
        } catch (_) {}
    }

    async function brToggleMobile() {
        const nextMobile = !br.mobile;
        try {
            const res = await fetch('/api/browser/viewport', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(nextMobile
                    ? { width: 390, height: 844, mobile: true }
                    : { width: 1280, height: 820, mobile: false }),
            });
            const data = await res.json();
            if (res.ok) {
                br.mobile = nextMobile;
                br.viewport = { width: data.width, height: data.height, mobile: data.mobile };
                $('tbr-mobile-btn')?.classList.toggle('active', nextMobile);
                showChatToast(nextMobile ? 'Mobile viewport (390×844)' : 'Desktop viewport (1280×820)');
            }
        } catch (_) {}
    }

    function brSetInspectMode(on) {
        br.inspectMode = Boolean(on);
        $('tbr-inspect-btn')?.classList.toggle('active', br.inspectMode);
        $('tbr-canvas')?.classList.toggle('inspect-mode', br.inspectMode);
        const banner = $('tbr-inspect-banner');
        if (banner) banner.hidden = !br.inspectMode;
        const box = $('tbr-inspect-box');
        if (box && !br.inspectMode) box.hidden = true;
    }

    async function brAttachScreenshot() {
        if (!br.running) { showChatToast('Start the live browser first'); return; }
        try {
            const res = await fetch('/api/browser/screenshot', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ save: true, label: 'browser_shot' }),
            });
            const data = await res.json();
            if (!res.ok || !data.attachment) throw new Error(data.error || 'Screenshot failed');
            const chip = createInlineImgChip(data.attachment);
            insertNodesAtRange([chip, document.createTextNode(' ')]);
            $('tchat-input')?.focus();
            showChatToast('Screenshot attached to chat');
        } catch (err) {
            showChatToast(err.message || 'Screenshot failed');
        }
    }

    async function brToggleErrors() {
        br.errorsOpen = !br.errorsOpen;
        $('tbr-errors-drawer')?.classList.toggle('open', br.errorsOpen);
        if (br.errorsOpen) await brLoadErrors();
    }

    async function brLoadErrors() {
        const list = $('tbr-errors-list');
        if (!list) return;
        try {
            const [cRes, nRes] = await Promise.all([
                fetch('/api/browser/console', { cache: 'no-store' }),
                fetch('/api/browser/network', { cache: 'no-store' }),
            ]);
            const logs = cRes.ok ? ((await cRes.json()).logs || []).filter(l => l.level === 'error' || l.level === 'warning') : [];
            const net = nRes.ok ? ((await nRes.json()).errors || []) : [];
            const rows = [
                ...logs.map(l => `<div class="tbr-error-item">[${escHtml(l.level)}] ${escHtml(l.text)}</div>`),
                ...net.map(n => `<div class="tbr-error-item net">[HTTP ${n.status || 'ERR'}] ${escHtml(n.statusText || '')} ${escHtml(n.url || '')}</div>`),
            ];
            list.innerHTML = rows.join('') || '<div style="color:var(--text-muted);padding:6px;">No console or network errors captured.</div>';
        } catch (_) {}
    }

    async function brClearErrors() {
        await Promise.all([
            fetch('/api/browser/console?clear=1').catch(() => {}),
            fetch('/api/browser/network?clear=1').catch(() => {}),
        ]);
        await brLoadErrors();
        brRefreshStatus();
    }

    async function brSendErrorsToChat() {
        try {
            const [cRes, nRes] = await Promise.all([
                fetch('/api/browser/console', { cache: 'no-store' }),
                fetch('/api/browser/network', { cache: 'no-store' }),
            ]);
            const logs = cRes.ok ? ((await cRes.json()).logs || []).filter(l => l.level === 'error' || l.level === 'warning') : [];
            const net = nRes.ok ? ((await nRes.json()).errors || []) : [];
            if (!logs.length && !net.length) { showChatToast('No errors to send'); return; }
            const lines = [`Browser errors on ${br.activeTab?.url || 'active tab'}:`];
            logs.slice(-12).forEach(l => lines.push(`- [${l.level}] ${l.text}`));
            net.slice(-10).forEach(n => lines.push(`- [HTTP ${n.status || 'ERR'}] ${n.statusText || ''} ${n.url || ''}`.trim()));
            insertNodesAtRange([document.createTextNode(lines.join('\n') + '\n')]);
            $('tchat-input')?.focus();
            showChatToast('Sent errors to chat composer');
        } catch (_) {}
    }

    function brToggleAiStudioDrawer(force) {
        const next = typeof force === 'boolean' ? force : !br.aiStudio.open;
        br.aiStudio.open = next;
        $('tbr-aistudio-btn')?.classList.toggle('active', next);
        $('tbr-aistudio-drawer')?.classList.toggle('open', next);
        if (next) brRenderAiStudioDrawer();
    }

    function brRenderAiStudioDrawer() {
        const drawer = $('tbr-aistudio-drawer');
        if (!drawer) return;
        const ais = br.aiStudio;
        const proj = state.project || 'Terminal TUI';
        const onAiStudio = String(br.activeTab?.url || '').toLowerCase().includes('aistudio.google.com');

        let approvalHtml = '';
        if (ais.pendingApproval) {
            const calls = ais.pendingApproval.calls || [];
            const preview = calls.map(c => `${c.name}(${JSON.stringify(c.args || {})})`).join('\n');
            approvalHtml = `
                <div class="tbr-ais-approval">
                    <div class="tbr-ais-approval-title">AI Studio wants to run ${calls.length} workspace tool${calls.length === 1 ? '' : 's'}:</div>
                    <div class="tbr-ais-approval-preview">${escHtml(preview)}</div>
                    <div class="tbr-ais-approval-actions">
                        <button type="button" class="tchat-approve-allow" id="tbr-ais-allow">Allow</button>
                        <button type="button" class="tchat-approve-all" id="tbr-ais-allow-all">Allow all (session)</button>
                        <button type="button" class="tchat-approve-deny" id="tbr-ais-deny">Deny</button>
                    </div>
                </div>`;
        }

        const logsHtml = ais.logs.length
            ? ais.logs.slice(0, 15).map(item => `
                <div class="tbr-ais-log-row ${escHtml(item.status || 'done')}" title="${escHtml(item.result || '')}">
                    <span class="tbr-ais-log-name">${escHtml(item.name)}</span>
                    <span class="tbr-ais-log-args">${escHtml(JSON.stringify(item.args || {}))}</span>
                    <span class="tbr-ais-log-dur">${item.status === 'done' ? `${item.elapsed_ms || 0}ms` : escHtml(item.status)}</span>
                </div>`).join('')
            : `<div style="color:var(--text-muted);font-size:0.68rem;padding:4px 0;">Open AI Studio, click <b>Inject Prompt</b>, and turn <b>Auto-Watch</b> ON to let AI Studio read &amp; edit <b>${escHtml(proj)}</b>.</div>`;

        drawer.innerHTML = `
            <div class="tbr-ais-head">
                <span class="tbr-ais-title">AI Studio Bridge</span>
                <span class="tbr-ais-proj" title="${escHtml(proj)}">${escHtml(proj)}</span>
                <div class="tbr-ais-head-right">
                    <select class="tbr-ais-select" id="tbr-ais-mode" title="Workspace access mode for AI Studio">
                        <option value="ask" ${ais.accessMode === 'ask' ? 'selected' : ''}>Ask</option>
                        <option value="full" ${ais.accessMode === 'full' ? 'selected' : ''}>Full</option>
                        <option value="read" ${ais.accessMode === 'read' ? 'selected' : ''}>Read</option>
                    </select>
                    <button type="button" class="tbr-ais-watch-btn ${ais.autoWatch ? 'on' : ''}" id="tbr-ais-watch-btn" title="Automatically watch AI Studio responses &amp; run workspace tools">
                        ${ais.autoWatch ? 'Auto: ON' : 'Auto: OFF'}
                    </button>
                    <button type="button" class="tbr-icon-btn" id="tbr-ais-close" title="Close AI Studio Bridge" style="width:20px;height:20px;">×</button>
                </div>
            </div>
            <div class="tbr-ais-toolbar">
                ${!onAiStudio ? `<button type="button" class="tbr-ais-btn primary" id="tbr-ais-open-btn">Open AI Studio</button>` : ''}
                <button type="button" class="tbr-ais-btn primary" id="tbr-ais-inject-btn" title="Insert workspace tools protocol into AI Studio">Inject Prompt</button>
                <button type="button" class="tbr-ais-btn" id="tbr-ais-copy-btn" title="Copy workspace tools prompt to clipboard">Copy Prompt</button>
                <button type="button" class="tbr-ais-btn" id="tbr-ais-schemas-btn" title="Copy JSON function declarations for AI Studio's Function Calling dialog">Copy Schemas</button>
                <button type="button" class="tbr-ais-btn" id="tbr-ais-poll-now-btn" title="Check latest AI Studio response for tool calls now">Run Pending</button>
            </div>
            ${approvalHtml}
            <div class="tbr-ais-logs">${logsHtml}</div>`;

        drawer.querySelector('#tbr-ais-close')?.addEventListener('click', () => brToggleAiStudioDrawer(false));
        drawer.querySelector('#tbr-ais-mode')?.addEventListener('change', (e) => {
            ais.accessMode = e.target.value;
            if (ais.accessMode !== 'full') ais.allowAllSession = false;
        });
        drawer.querySelector('#tbr-ais-watch-btn')?.addEventListener('click', () => {
            if (ais.autoWatch) brStopAiStudioWatch();
            else brStartAiStudioWatch();
        });
        drawer.querySelector('#tbr-ais-open-btn')?.addEventListener('click', () => brNavigate('https://aistudio.google.com/prompts/new_chat'));
        drawer.querySelector('#tbr-ais-inject-btn')?.addEventListener('click', () => brInjectAiStudioProtocol());
        drawer.querySelector('#tbr-ais-copy-btn')?.addEventListener('click', () => brCopyAiStudioProtocol());
        drawer.querySelector('#tbr-ais-schemas-btn')?.addEventListener('click', () => brCopyAiStudioSchemas());
        drawer.querySelector('#tbr-ais-poll-now-btn')?.addEventListener('click', () => brPollAiStudioOnce(true));
        drawer.querySelector('#tbr-ais-allow')?.addEventListener('click', () => brDecideAiStudioApproval('allow'));
        drawer.querySelector('#tbr-ais-allow-all')?.addEventListener('click', () => brDecideAiStudioApproval('allow_all'));
        drawer.querySelector('#tbr-ais-deny')?.addEventListener('click', () => brDecideAiStudioApproval('deny'));
    }

    function brStartAiStudioWatch() {
        br.aiStudio.autoWatch = true;
        $('tbr-aistudio-btn')?.classList.add('watching');
        brRenderAiStudioDrawer();
        brScheduleAiStudioPoll(250);
    }

    function brStopAiStudioWatch() {
        br.aiStudio.autoWatch = false;
        clearTimeout(br.aiStudio.pollTimer);
        br.aiStudio.pollTimer = null;
        $('tbr-aistudio-btn')?.classList.remove('watching');
        if (br.aiStudio.open) brRenderAiStudioDrawer();
    }

    function brScheduleAiStudioPoll(delay = 1200) {
        clearTimeout(br.aiStudio.pollTimer);
        if (!br.aiStudio.autoWatch || !br.open) return;
        br.aiStudio.pollTimer = setTimeout(() => brPollAiStudioOnce(false), delay);
    }

    async function brInjectAiStudioProtocol() {
        try {
            const res = await fetch('/api/browser/aistudio/inject', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    project: state.project || '',
                    access_mode: br.aiStudio.accessMode,
                    target: 'system',
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not inject prompt into AI Studio');
            showChatToast(`Injected workspace protocol into AI Studio (${data.target || 'prompt'})`);
        } catch (err) {
            showChatToast(err.message || 'Could not inject prompt');
        }
    }

    async function brCopyAiStudioProtocol() {
        try {
            const qs = new URLSearchParams({ project: state.project || '', access_mode: br.aiStudio.accessMode });
            const res = await fetch('/api/browser/aistudio/protocol?' + qs.toString(), { cache: 'no-store' });
            const data = await res.json();
            if (!res.ok || !data.prompt) throw new Error(data.error || 'Could not build prompt');
            await writeTextToClipboard(data.prompt);
            showChatToast('Copied workspace bridge prompt to clipboard');
        } catch (err) {
            showChatToast(err.message || 'Copy failed');
        }
    }

    async function brCopyAiStudioSchemas() {
        try {
            const qs = new URLSearchParams({ project: state.project || '', access_mode: br.aiStudio.accessMode });
            const res = await fetch('/api/browser/aistudio/protocol?' + qs.toString(), { cache: 'no-store' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not load schemas');
            await writeTextToClipboard(JSON.stringify(data.function_declarations || [], null, 2));
            showChatToast(`Copied ${(data.function_declarations || []).length} tool schemas`);
        } catch (err) {
            showChatToast(err.message || 'Copy failed');
        }
    }

    async function brPollAiStudioOnce(manual = false) {
        const ais = br.aiStudio;
        if (ais.pollInFlight || ais.executing || ais.pendingApproval) {
            if (!manual) brScheduleAiStudioPoll(1200);
            return;
        }
        if (!br.running) {
            if (manual) showChatToast('Start the live browser first');
            return;
        }
        ais.pollInFlight = true;
        try {
            const res = await fetch('/api/browser/aistudio/poll', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ project: state.project || '', access_mode: ais.accessMode }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.is_ai_studio || data.is_generating || !data.calls?.length) {
                if (manual && data.is_ai_studio && !data.calls?.length) {
                    showChatToast(data.is_generating ? 'AI Studio is still generating…' : 'No [[TUI_TOOL]] calls found in latest response');
                }
                return;
            }
            const turnKey = `${data.tab_id || ''}:${data.turn_hash || ''}`;
            if (!manual && ais.processedTurns.has(turnKey)) return;
            ais.processedTurns.add(turnKey);

            const needsApproval = ais.accessMode === 'ask' && !ais.allowAllSession && data.calls.some(c => c.mutating);
            if (needsApproval) {
                ais.pendingApproval = { calls: data.calls, tabId: data.tab_id };
                brToggleAiStudioDrawer(true);
                return;
            }
            await brExecuteAiStudioCalls(data.calls, data.tab_id, false);
        } catch (err) {
            if (manual) showChatToast(err.message || 'Bridge poll failed');
        } finally {
            ais.pollInFlight = false;
            if (!ais.pendingApproval) brScheduleAiStudioPoll(1200);
        }
    }

    async function brDecideAiStudioApproval(decision) {
        const pending = br.aiStudio.pendingApproval;
        if (!pending) return;
        br.aiStudio.pendingApproval = null;
        if (decision === 'allow_all') br.aiStudio.allowAllSession = true;
        brRenderAiStudioDrawer();
        await brExecuteAiStudioCalls(pending.calls, pending.tabId, decision === 'deny');
        brScheduleAiStudioPoll(1200);
    }

    async function brExecuteAiStudioCalls(calls, tabId, denied = false) {
        const ais = br.aiStudio;
        ais.executing = true;
        try {
            const res = await fetch('/api/browser/aistudio/execute', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    project: state.project || '',
                    access_mode: ais.accessMode,
                    calls,
                    denied,
                    send_to_page: true,
                    target_id: tabId || null,
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (Array.isArray(data.results)) {
                ais.logs = [...data.results.reverse(), ...ais.logs].slice(0, 30);
            }
            if (!res.ok) throw new Error(data.error || 'Tool execution failed');
            if (ais.open) brRenderAiStudioDrawer();
            showChatToast(`Sent ${calls.length} tool result${calls.length === 1 ? '' : 's'} to AI Studio`);
        } catch (err) {
            showChatToast(err.message || 'AI Studio bridge error');
        } finally {
            ais.executing = false;
        }
    }

    function brDisconnectStream() {
        if (br.streamAbort) {
            try { br.streamAbort.abort(); } catch (_) {}
            br.streamAbort = null;
        }
    }

    function brConnectStream() {
        brDisconnectStream();
        if (!br.open) return;
        const ac = new AbortController();
        br.streamAbort = ac;
        const canvas = $('tbr-canvas');
        const ctx = canvas ? canvas.getContext('2d') : null;

        br.frameImg.onload = () => {
            if (!canvas || !ctx) return;
            const w = br.frameImg.naturalWidth || br.viewport.width;
            const h = br.frameImg.naturalHeight || br.viewport.height;
            if (canvas.width !== w || canvas.height !== h) {
                canvas.width = w;
                canvas.height = h;
            }
            ctx.drawImage(br.frameImg, 0, 0);
        };

        (async () => {
            try {
                const resp = await fetch('/api/browser/stream', { signal: ac.signal, cache: 'no-store' });
                if (!resp.ok || !resp.body) return;
                const reader = resp.body.getReader();
                const decoder = new TextDecoder();
                let buf = '';
                while (!ac.signal.aborted) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    buf += decoder.decode(value, { stream: true });
                    const blocks = buf.split('\n\n');
                    buf = blocks.pop() || '';
                    for (const block of blocks) {
                        let evt = 'message';
                        let dataStr = '';
                        for (const ln of block.split('\n')) {
                            if (ln.startsWith('event:')) evt = ln.slice(6).trim();
                            else if (ln.startsWith('data:')) dataStr += ln.slice(5).trim();
                        }
                        if (!dataStr) continue;
                        let payload;
                        try { payload = JSON.parse(dataStr); } catch (_) { continue; }
                        if (evt === 'frame' && payload.data) {
                            if (payload.width && payload.height) {
                                br.viewport.width = payload.width;
                                br.viewport.height = payload.height;
                            }
                            br.frameImg.src = 'data:image/jpeg;base64,' + payload.data;
                        } else if (evt === 'state') {
                            brApplyState(payload.status, payload.tabs);
                        }
                    }
                }
            } catch (_) {
            } finally {
                if (br.streamAbort === ac) br.streamAbort = null;
            }
        })();
    }

    function brCanvasCoords(canvas, ev) {
        const rect = canvas.getBoundingClientRect();
        const vw = canvas.width || br.viewport.width || 1280;
        const vh = canvas.height || br.viewport.height || 820;
        // Account for object-fit: contain letterboxing
        const scale = Math.min(rect.width / vw, rect.height / vh);
        const drawW = vw * scale;
        const drawH = vh * scale;
        const offX = (rect.width - drawW) / 2;
        const offY = (rect.height - drawH) / 2;
        const x = ((ev.clientX - rect.left - offX) / drawW) * vw;
        const y = ((ev.clientY - rect.top - offY) / drawH) * vh;
        return {
            x: Math.max(0, Math.min(vw, Math.round(x))),
            y: Math.max(0, Math.min(vh, Math.round(y))),
        };
    }

    function brBindCanvasInput() {
        const canvas = $('tbr-canvas');
        if (!canvas) return;
        const sendMouse = (payload) => {
            fetch('/api/browser/input/mouse', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            }).catch(() => {});
        };
        const sendKey = (payload) => {
            fetch('/api/browser/input/key', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            }).catch(() => {});
        };

        let hoverBusy = false;
        let lastHoverAt = 0;
        const paintHoverBox = (info) => {
            const box = $('tbr-inspect-box');
            const tagEl = $('tbr-inspect-tag');
            const vp = $('tbr-viewport');
            if (!box || !tagEl || !vp || !info || !info.rect || !br.inspectMode) {
                if (box) box.hidden = true;
                return;
            }
            const cRect = canvas.getBoundingClientRect();
            const vpRect = vp.getBoundingClientRect();
            const vw = canvas.width || br.viewport.width || 1280;
            const vh = canvas.height || br.viewport.height || 820;
            const scale = Math.min(cRect.width / vw, cRect.height / vh);
            const drawW = vw * scale;
            const drawH = vh * scale;
            const offX = (cRect.left - vpRect.left) + (cRect.width - drawW) / 2;
            const offY = (cRect.top - vpRect.top) + (cRect.height - drawH) / 2;
            const r = info.rect;
            box.style.left = (offX + r.x * scale) + 'px';
            box.style.top = (offY + r.y * scale) + 'px';
            box.style.width = Math.max(2, r.width * scale) + 'px';
            box.style.height = Math.max(2, r.height * scale) + 'px';
            tagEl.textContent = `${info.label || 'element'} · ${r.width}×${r.height}`;
            box.hidden = false;
        };

        canvas.addEventListener('mousemove', async (e) => {
            if (!br.inspectMode || hoverBusy) return;
            const now = Date.now();
            if (now - lastHoverAt < 65) return;
            lastHoverAt = now;
            hoverBusy = true;
            try {
                const pt = brCanvasCoords(canvas, e);
                const res = await fetch('/api/browser/inspect-hover', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(pt),
                });
                if (res.ok) {
                    const data = await res.json();
                    paintHoverBox(data.element);
                }
            } catch (_) {
            } finally {
                hoverBusy = false;
            }
        });

        canvas.addEventListener('mouseleave', () => {
            const box = $('tbr-inspect-box');
            if (box) box.hidden = true;
        });

        canvas.addEventListener('mousedown', async (e) => {
            canvas.focus();
            const pt = brCanvasCoords(canvas, e);
            if (br.inspectMode) {
                e.preventDefault();
                brSetInspectMode(false);
                try {
                    const res = await fetch('/api/browser/inspect-point', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(pt),
                    });
                    const data = await res.json();
                    if (!res.ok || !data.element) throw new Error(data.error || 'Could not inspect element');
                    const el = data.element;
                    state.referencedElements.push({
                        type: 'element',
                        id: 'el_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
                        tag: el.tag || 'element',
                        role: el.role || '',
                        selector: el.selector || el.tag || 'element',
                        url: el.url || '',
                        title: el.title || '',
                        text: el.text || '',
                        outerHTML: el.outerHTML || '',
                        rect: el.rect || {},
                        styles: el.styles || {},
                        recent_errors: data.recent_errors || [],
                        image: data.attachment ? {
                            name: data.attachment.name,
                            url: data.attachment.url,
                            path: data.attachment.path,
                            mime: data.attachment.mime,
                            size: data.attachment.size,
                        } : null,
                    });
                    renderAttachmentChips();
                    $('tchat-input')?.focus();
                    showChatToast(`Attached <${el.tag}> — type your question`);
                } catch (err) {
                    showChatToast(err.message || 'Inspect failed');
                }
                return;
            }
            sendMouse({ type: 'mousePressed', x: pt.x, y: pt.y, button: e.button === 2 ? 'right' : 'left', clickCount: e.detail || 1 });
        });
        canvas.addEventListener('mouseup', (e) => {
            if (br.inspectMode) return;
            const pt = brCanvasCoords(canvas, e);
            sendMouse({ type: 'mouseReleased', x: pt.x, y: pt.y, button: e.button === 2 ? 'right' : 'left', clickCount: 1 });
        });
        canvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            const pt = brCanvasCoords(canvas, e);
            sendMouse({ type: 'mouseWheel', x: pt.x, y: pt.y, deltaX: e.deltaX, deltaY: e.deltaY });
        }, { passive: false });
        canvas.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && br.inspectMode) { brSetInspectMode(false); return; }
            if (e.ctrlKey && e.key.toLowerCase() === 'v') return; // let paste event send text
            e.preventDefault();
            const mods = (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
            if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
                sendKey({ insertText: e.key });
                return;
            }
            sendKey({ type: 'keyDown', key: e.key, code: e.code, keyCode: e.keyCode, modifiers: mods });
            sendKey({ type: 'keyUp', key: e.key, code: e.code, keyCode: e.keyCode, modifiers: mods });
        });
        canvas.addEventListener('paste', (e) => {
            const text = e.clipboardData?.getData('text/plain');
            if (text) {
                e.preventDefault();
                sendKey({ insertText: text });
            }
        });
        canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    }


    // ------------------------------------------------------------------
    // Side-by-Side Model Compare / Arena Mode
    // ------------------------------------------------------------------

    const cmp = {
        compareId: '',
        mode: 'read', // 'read' | 'sandbox'
        effort: 'medium',
        modelA: (() => {
            try { return localStorage.getItem('tui-chat-cmp-a') || ''; }
            catch (_) { return ''; }
        })(),
        modelB: (() => {
            try { return localStorage.getItem('tui-chat-cmp-b') || ''; }
            catch (_) { return ''; }
        })(),
        running: false,
        runId: null,
        abortController: null,
        winner: '', // 'a' | 'b' | ''
        wins: (() => {
            try { return JSON.parse(localStorage.getItem('tui-chat-cmp-wins') || '{"a":0,"b":0}'); }
            catch (_) { return { a: 0, b: 0 }; }
        })(),
        appliedSlot: '',
        canUndoApply: false,
        referencedFiles: [],
        attachments: [],
        acItems: [],
        acIndex: 0,
        slots: {
            a: { status: 'idle', statusText: '', elapsedMs: 0, startedAtMs: 0, messages: [], diff: null },
            b: { status: 'idle', statusText: '', elapsedMs: 0, startedAtMs: 0, messages: [], diff: null },
        },
        timerId: null,
        rafBySlot: { a: null, b: null },
    };

    const COMPARE_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="7.5" height="16" rx="1.8"/><rect x="13.5" y="4" width="7.5" height="16" rx="1.8"/></svg>`;
    const SWAP_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 4l4 4-4 4"/><path d="M3 8h18"/><path d="M7 20l-4-4 4-4"/><path d="M21 16H3"/></svg>`;
    const STAR_WIN_SVG = `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.4l2.9 6.03 6.64.91-4.84 4.65 1.18 6.6L12 17.42l-5.88 3.17 1.18-6.6-4.84-4.65 6.64-.91L12 2.4z"/></svg>`;
    const DIALOGUE_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`;
    const GAME_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="4"/><line x1="6" y1="12" x2="10" y2="12"/><line x1="8" y1="10" x2="8" y2="14"/><circle cx="15.5" cy="11" r="1" fill="currentColor"/><circle cx="18" cy="13.5" r="1" fill="currentColor"/></svg>`;

    const DIALOGUE_PRESETS = {
        Architect: 'Think like a pragmatic senior software architect. Focus on clean abstractions, trade-offs, scalability, and concrete design choices.',
        Skeptic: 'Be sharply skeptical and stress-test every assumption. Look for edge cases, hidden costs, failure modes, and weak reasoning.',
        Debater: 'Take a clear, persuasive stance and defend it with strong logic and examples. Push back directly on weak counterarguments.',
        Optimist: 'Be constructive, creative, and solution-oriented. Spot opportunities and build ambitiously on ideas while keeping them practical.',
        Comedian: 'Be witty, playful, and sharp while still actually engaging with the topic. Keep jokes clever and concise.',
        Mentor: 'Speak clearly and patiently like an experienced teacher. Clarify concepts, summarize takeaways, and ask guiding questions.',
    };

    const GAME_PRESETS = {
        Grandmaster: 'Play like a ruthless, calculating grandmaster. Think several moves ahead, block threats first, and exploit mistakes.',
        'Trash Talker': 'Play seriously to win AND drop a short, cheeky, funny taunt in the comment field after every move.',
        Defensive: 'Prioritize defense, denial, and forcing traps. Never give your opponent an easy win.',
        Chaotic: 'Play unpredictably and creatively to throw your opponent off balance while keeping moves legal.',
        Friendly: 'Play a fair, sharp game and compliment clever moves in the comment field.',
    };

    const CLI_ADAPTER_EXAMPLE = `#!/usr/bin/env python3
# Read one JSON line from stdin, write one JSON line to stdout.
# Input:  {"action":"init","first_player":"a"}
#    or:  {"action":"move","player":"a","move":"..."}
# Output: {"valid":true,"state":"...","turn":"b","legal_moves":[...],"done":false,"winner":"","draw":false}`;

    const dlg = {
        modelA: (() => { try { return localStorage.getItem('tui-chat-dlg-a') || ''; } catch (_) { return ''; } })(),
        modelB: (() => { try { return localStorage.getItem('tui-chat-dlg-b') || ''; } catch (_) { return ''; } })(),
        nameA: 'Agent A',
        nameB: 'Agent B',
        personaA: (() => { try { return localStorage.getItem('tui-chat-dlg-pa') || ''; } catch (_) { return ''; } })(),
        personaB: (() => { try { return localStorage.getItem('tui-chat-dlg-pb') || ''; } catch (_) { return ''; } })(),
        topic: '',
        firstSpeaker: 'a',
        mode: 'turns', // 'turns' | 'continuous'
        maxTurns: 8,
        targetGoal: '',
        effort: 'medium',
        accessMode: (() => {
            try {
                const m = localStorage.getItem('tui-chat-dlg-access');
                return ['off', 'read', 'ask', 'full'].includes(m) ? m : 'off';
            } catch (_) { return 'off'; }
        })(),
        allowTools: false,
        delayMs: 600,
        setupOpen: true,
        running: false,
        paused: false,
        runId: '',
        abortController: null,
        messages: [],
        activeTurn: null,
        targetMet: false,
    };

    const game = {
        modelA: (() => { try { return localStorage.getItem('tui-chat-game-a') || ''; } catch (_) { return ''; } })(),
        modelB: (() => { try { return localStorage.getItem('tui-chat-game-b') || ''; } catch (_) { return ''; } })(),
        nameA: 'Player A',
        nameB: 'Player B',
        personaA: (() => { try { return localStorage.getItem('tui-chat-game-pa') || ''; } catch (_) { return ''; } })(),
        personaB: (() => { try { return localStorage.getItem('tui-chat-game-pb') || ''; } catch (_) { return ''; } })(),
        gameId: 'tictactoe',
        firstPlayer: 'a',
        effort: 'low',
        delayMs: 450,
        maxTurns: 30,
        rpsTarget: 3,
        customRules: '',
        customInitState: '',
        customCliCmd: '',
        setupOpen: true,
        running: false,
        paused: false,
        runId: '',
        abortController: null,
        scores: { a: 0, b: 0, draw: 0 },
        boardState: null,
        activePlayer: '',
        streamPreview: '',
        moves: [],
        winner: '',
        draw: false,
        reason: '',
    };

    function ensureDualModelDefaults(obj, keyA, keyB) {
        const list = state.models || [];
        if (!list.length) return;
        const has = (id) => id && list.some(m => m.val === id);
        if (!has(obj.modelA)) {
            const favs = getFavModelList();
            obj.modelA = (has(cmp.modelA) ? cmp.modelA : (favs[0] || list[0])?.val) || '';
        }
        if (!has(obj.modelB) || obj.modelB === obj.modelA) {
            const provA = providerForModelId(obj.modelA);
            const diffProv = list.find(m => m.val !== obj.modelA && providerForModelId(m.val) !== provA);
            const diffAny = list.find(m => m.val !== obj.modelA);
            obj.modelB = (has(cmp.modelB) && cmp.modelB !== obj.modelA ? cmp.modelB : (diffProv || diffAny || list[0])?.val) || obj.modelA;
        }
    }

    // ------------------------------------------------------------------
    // Agent Chat (A <-> B Discussion)
    // ------------------------------------------------------------------

    function initDialoguePanel(mainCol, msgEl) {
        if ($('tchat-dialogue-view')) return;
        const view = document.createElement('div');
        view.id = 'tchat-dialogue-view';
        view.className = 'tdlg-view';
        view.innerHTML = `
            <div class="tcmp-toolbar" id="tdlg-toolbar"></div>
            <div class="tdlg-setup" id="tdlg-setup"></div>
            <div class="tdlg-feed" id="tdlg-feed"></div>
            <div class="tdlg-composer-wrap">
                <div class="tdlg-composer">
                    <input type="text" id="tdlg-mod-input" placeholder="Moderator nudge (type during or before chat to steer them)…" autocomplete="off" />
                    <button type="button" class="tcmp-new-btn" id="tdlg-pause-btn" hidden>Pause</button>
                    <button type="button" class="tcmp-new-btn" id="tdlg-send-mod-btn" title="Send moderator note into the conversation">Nudge</button>
                    <button type="button" class="tchat-send-btn" id="tdlg-start-btn" title="Start Agent Chat">
                        ${PLAY_ICON_SVG}
                    </button>
                </div>
            </div>
        `;
        mainCol.insertBefore(view, msgEl);

        $('tdlg-start-btn')?.addEventListener('click', () => {
            if (dlg.running) stopDialogueRun();
            else startDialogueRun(false);
        });
        $('tdlg-pause-btn')?.addEventListener('click', toggleDialoguePause);
        $('tdlg-send-mod-btn')?.addEventListener('click', sendDialogueModeratorNote);
        $('tdlg-mod-input')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendDialogueModeratorNote();
            }
        });
        view.addEventListener('click', (e) => {
            const copyBtn = e.target.closest('.tchat-code-copy');
            if (copyBtn) {
                const pre = copyBtn.closest('.tchat-code-wrap')?.querySelector('pre');
                const code = pre?.querySelector('code');
                writeTextToClipboard(code ? code.textContent : (pre?.textContent || '')).then(() => {
                    copyBtn.style.color = '#34d399';
                    setTimeout(() => { copyBtn.style.color = ''; }, 1200);
                });
            }
        });
    }

    async function toggleDialogueMode(force) {
        const next = typeof force === 'boolean' ? force : !state.dialogueOpen;
        state.dialogueOpen = next;
        if (next) {
            state.compareOpen = false;
            state.gameOpen = false;
            state.arenaMode = 'dialogue';
        }
        const mainCol = document.querySelector('.tchat-main');
        mainCol?.classList.toggle('dialogue-mode', next);
        mainCol?.classList.toggle('compare-mode', false);
        mainCol?.classList.toggle('game-mode', false);
        syncArenaSplitUI();
        if (next) {
            await ensureBootstrapLoaded();
            ensureDualModelDefaults(dlg, 'tui-chat-dlg-a', 'tui-chat-dlg-b');
            renderDialogueAll();
            setTimeout(() => $('tdlg-topic-input')?.focus(), 40);
        }
    }

    function renderDialogueToolbar() {
        const tb = $('tdlg-toolbar');
        if (!tb) return;
        ensureDualModelDefaults(dlg, 'tui-chat-dlg-a', 'tui-chat-dlg-b');
        const provA = providerForModelId(dlg.modelA);
        const provB = providerForModelId(dlg.modelB);
        tb.innerHTML = `
            <div class="tcmp-pickers">
                <button type="button" class="tcmp-model-btn" id="tdlg-model-a-btn" ${dlg.running ? 'disabled' : ''} title="${escHtml(dlg.modelA)}">
                    <span class="tcmp-slot-tag a">A</span>
                    <span class="tcmp-model-ico">${providerIconHtml(provA)}</span>
                    <span class="tcmp-model-lbl">${escHtml(shortModelName(dlg.modelA))}</span>
                </button>
                <button type="button" class="tcmp-swap-btn" id="tdlg-swap-btn" ${dlg.running ? 'disabled' : ''} title="Swap Agent A & B">${SWAP_ICON_SVG}</button>
                <button type="button" class="tcmp-model-btn" id="tdlg-model-b-btn" ${dlg.running ? 'disabled' : ''} title="${escHtml(dlg.modelB)}">
                    <span class="tcmp-slot-tag b">B</span>
                    <span class="tcmp-model-ico">${providerIconHtml(provB)}</span>
                    <span class="tcmp-model-lbl">${escHtml(shortModelName(dlg.modelB))}</span>
                </button>
            </div>
            <div class="tcmp-controls">
                <select class="tcmp-effort-sel tdlg-access-sel access-${escHtml(dlg.accessMode)}" id="tdlg-access-sel" title="Workspace tool access for both agents (Off / Read-only / Ask approval / Full access)">
                    <option value="off" ${dlg.accessMode === 'off' ? 'selected' : ''}>Tools: Off</option>
                    <option value="read" ${dlg.accessMode === 'read' ? 'selected' : ''}>Tools: Read-only</option>
                    <option value="ask" ${dlg.accessMode === 'ask' ? 'selected' : ''}>Tools: Ask approval</option>
                    <option value="full" ${dlg.accessMode === 'full' ? 'selected' : ''}>Tools: Full access</option>
                </select>
                <button type="button" class="tcmp-new-btn ${dlg.setupOpen ? 'active' : ''}" id="tdlg-setup-toggle">${dlg.setupOpen ? 'Hide Setup' : 'Setup & Personas'}</button>
                ${dlg.messages.length ? `<button type="button" class="tcmp-new-btn" id="tdlg-save-btn" title="Save this discussion as a Chat thread">Save Thread</button>` : ''}
                ${(dlg.messages.length && !dlg.running) ? `<button type="button" class="tcmp-new-btn" id="tdlg-cont-btn" title="Continue this discussion">Continue</button>` : ''}
                <button type="button" class="tcmp-new-btn" id="tdlg-clear-btn">Clear</button>
            </div>
        `;
        tb.querySelector('#tdlg-model-a-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openModelDropdown(e.currentTarget, 'dialogueA'); });
        tb.querySelector('#tdlg-model-b-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openModelDropdown(e.currentTarget, 'dialogueB'); });
        tb.querySelector('#tdlg-swap-btn')?.addEventListener('click', () => {
            [dlg.modelA, dlg.modelB] = [dlg.modelB, dlg.modelA];
            [dlg.personaA, dlg.personaB] = [dlg.personaB, dlg.personaA];
            try {
                localStorage.setItem('tui-chat-dlg-a', dlg.modelA);
                localStorage.setItem('tui-chat-dlg-b', dlg.modelB);
                localStorage.setItem('tui-chat-dlg-pa', dlg.personaA);
                localStorage.setItem('tui-chat-dlg-pb', dlg.personaB);
            } catch (_) {}
            renderDialogueAll();
        });
        tb.querySelector('#tdlg-access-sel')?.addEventListener('change', e => {
            dlg.accessMode = e.target.value;
            dlg.allowTools = dlg.accessMode !== 'off';
            try { localStorage.setItem('tui-chat-dlg-access', dlg.accessMode); } catch (_) {}
            e.target.className = `tcmp-effort-sel tdlg-access-sel access-${dlg.accessMode}`;
        });
        tb.querySelector('#tdlg-setup-toggle')?.addEventListener('click', () => {
            dlg.setupOpen = !dlg.setupOpen;
            renderDialogueSetup();
            renderDialogueToolbar();
        });
        tb.querySelector('#tdlg-save-btn')?.addEventListener('click', saveDialogueToThread);
        tb.querySelector('#tdlg-cont-btn')?.addEventListener('click', () => startDialogueRun(true));
        tb.querySelector('#tdlg-clear-btn')?.addEventListener('click', async () => {
            if (dlg.running) await stopDialogueRun();
            dlg.messages = [];
            dlg.activeTurn = null;
            dlg.targetMet = false;
            dlg.setupOpen = true;
            renderDialogueAll();
        });
    }

    function renderDialogueSetup() {
        const el = $('tdlg-setup');
        if (!el) return;
        el.hidden = !dlg.setupOpen;
        if (!dlg.setupOpen) return;
        const presetChips = (side) => Object.keys(DIALOGUE_PRESETS).map(k =>
            `<button type="button" class="tdlg-preset-chip" data-dlg-preset="${escHtml(k)}" data-side="${side}">${escHtml(k)}</button>`
        ).join('');
        el.innerHTML = `
            <div class="tdlg-topic-row">
                <input type="text" id="tdlg-topic-input" class="tdlg-input" value="${escHtml(dlg.topic)}" placeholder="Topic to discuss (e.g. Should we rewrite the backend in Rust or keep Python?)" />
                <div class="tcmp-seg" title="Which model speaks first">
                    <button type="button" class="tcmp-seg-btn ${dlg.firstSpeaker === 'a' ? 'active' : ''}" data-dlg-first="a">A first</button>
                    <button type="button" class="tcmp-seg-btn ${dlg.firstSpeaker === 'b' ? 'active' : ''}" data-dlg-first="b">B first</button>
                </div>
            </div>
            <div class="tdlg-opts-row">
                <div class="tcmp-seg">
                    <button type="button" class="tcmp-seg-btn ${dlg.mode === 'turns' ? 'active' : ''}" data-dlg-mode="turns">Stop at target / turns</button>
                    <button type="button" class="tcmp-seg-btn ${dlg.mode === 'continuous' ? 'active' : ''}" data-dlg-mode="continuous">Continuous ∞</button>
                </div>
                ${dlg.mode === 'turns' ? `
                <label class="tdlg-inline-lbl">
                    <span>Turns</span>
                    <input type="number" id="tdlg-max-turns" min="1" max="100" value="${escHtml(dlg.maxTurns)}" />
                </label>` : ''}
                <input type="text" id="tdlg-goal-input" class="tdlg-input goal" value="${escHtml(dlg.targetGoal)}" placeholder="Optional stop target (e.g. Reach agreement on architecture)" />
                <select class="tcmp-effort-sel" id="tdlg-effort-sel" title="Reasoning effort">
                    <option value="low" ${dlg.effort === 'low' ? 'selected' : ''}>Low</option>
                    <option value="medium" ${dlg.effort === 'medium' ? 'selected' : ''}>Medium</option>
                    <option value="high" ${dlg.effort === 'high' ? 'selected' : ''}>High</option>
                </select>
                <select class="tcmp-effort-sel" id="tdlg-delay-sel" title="Pause between turns">
                    <option value="0" ${dlg.delayMs === 0 ? 'selected' : ''}>Instant</option>
                    <option value="600" ${dlg.delayMs === 600 ? 'selected' : ''}>0.6s</option>
                    <option value="1500" ${dlg.delayMs === 1500 ? 'selected' : ''}>1.5s</option>
                    <option value="3000" ${dlg.delayMs === 3000 ? 'selected' : ''}>3s</option>
                </select>
            </div>
            <div class="tdlg-personas">
                <div class="tdlg-persona-card a">
                    <div class="tdlg-persona-head">
                        <span class="tcmp-slot-tag a">A</span>
                        <input type="text" class="tdlg-name-inp" id="tdlg-name-a" value="${escHtml(dlg.nameA)}" maxlength="40" />
                        <div class="tdlg-presets">${presetChips('a')}</div>
                    </div>
                    <textarea id="tdlg-persona-a" rows="2" placeholder="Agent A character / behavior (optional)…">${escHtml(dlg.personaA)}</textarea>
                </div>
                <div class="tdlg-persona-card b">
                    <div class="tdlg-persona-head">
                        <span class="tcmp-slot-tag b">B</span>
                        <input type="text" class="tdlg-name-inp" id="tdlg-name-b" value="${escHtml(dlg.nameB)}" maxlength="40" />
                        <div class="tdlg-presets">${presetChips('b')}</div>
                    </div>
                    <textarea id="tdlg-persona-b" rows="2" placeholder="Agent B character / behavior (optional)…">${escHtml(dlg.personaB)}</textarea>
                </div>
            </div>
        `;
        el.querySelector('#tdlg-topic-input')?.addEventListener('input', e => { dlg.topic = e.target.value; });
        el.querySelector('#tdlg-topic-input')?.addEventListener('keydown', e => {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!dlg.running) startDialogueRun(false); }
        });
        el.querySelector('#tdlg-goal-input')?.addEventListener('input', e => { dlg.targetGoal = e.target.value; });
        el.querySelector('#tdlg-max-turns')?.addEventListener('input', e => { dlg.maxTurns = Math.max(1, Math.min(100, Number(e.target.value) || 6)); });
        el.querySelector('#tdlg-effort-sel')?.addEventListener('change', e => { dlg.effort = e.target.value; });
        el.querySelector('#tdlg-delay-sel')?.addEventListener('change', e => { dlg.delayMs = Number(e.target.value) || 0; });
        el.querySelector('#tdlg-name-a')?.addEventListener('input', e => { dlg.nameA = e.target.value || 'Agent A'; });
        el.querySelector('#tdlg-name-b')?.addEventListener('input', e => { dlg.nameB = e.target.value || 'Agent B'; });
        el.querySelector('#tdlg-persona-a')?.addEventListener('input', e => {
            dlg.personaA = e.target.value;
            try { localStorage.setItem('tui-chat-dlg-pa', dlg.personaA); } catch (_) {}
        });
        el.querySelector('#tdlg-persona-b')?.addEventListener('input', e => {
            dlg.personaB = e.target.value;
            try { localStorage.setItem('tui-chat-dlg-pb', dlg.personaB); } catch (_) {}
        });
        el.querySelectorAll('[data-dlg-first]').forEach(btn => {
            btn.addEventListener('click', () => { dlg.firstSpeaker = btn.dataset.dlgFirst; renderDialogueSetup(); });
        });
        el.querySelectorAll('[data-dlg-mode]').forEach(btn => {
            btn.addEventListener('click', () => { dlg.mode = btn.dataset.dlgMode; renderDialogueSetup(); });
        });
        el.querySelectorAll('[data-dlg-preset]').forEach(btn => {
            btn.addEventListener('click', () => {
                const name = btn.dataset.dlgPreset;
                const side = btn.dataset.side;
                const txt = DIALOGUE_PRESETS[name] || '';
                if (side === 'a') {
                    dlg.personaA = txt;
                    try { localStorage.setItem('tui-chat-dlg-pa', txt); } catch (_) {}
                    const ta = el.querySelector('#tdlg-persona-a');
                    if (ta) ta.value = txt;
                } else {
                    dlg.personaB = txt;
                    try { localStorage.setItem('tui-chat-dlg-pb', txt); } catch (_) {}
                    const ta = el.querySelector('#tdlg-persona-b');
                    if (ta) ta.value = txt;
                }
            });
        });
    }

    function renderDialogueFeed() {
        const feed = $('tdlg-feed');
        if (!feed) return;
        const nearBottom = (feed.scrollHeight - feed.scrollTop - feed.clientHeight) < 140;
        const all = dlg.activeTurn ? [...dlg.messages, dlg.activeTurn] : dlg.messages;
        if (!all.length) {
            feed.innerHTML = `
                <div class="tcmp-empty">
                    <div class="tcmp-empty-badge">Agent Chat (A ↔ B)</div>
                    <p>Set a topic above, pick who speaks first, customize each model's character, and choose a turn limit, target goal, or continuous mode.</p>
                </div>`;
            return;
        }
        const openToolIds = new Set();
        feed.querySelectorAll('details.tchat-tool-card[open][data-tc-id]').forEach(d => {
            if (d.dataset.tcId) openToolIds.add(d.dataset.tcId);
        });
        const rows = all.map(m => {
            if (m.speaker === 'mod') {
                return `<div class="tdlg-msg mod"><span class="tdlg-mod-tag">Moderator</span><span>${escHtml(m.text)}</span></div>`;
            }
            const prov = m.provider || providerForModelId(m.model);
            const dur = m.elapsedMs > 0 ? formatLiveElapsed(m.elapsedMs) : (m.streaming ? 'Speaking…' : '');
            const toolsHtml = (Array.isArray(m.toolCalls) && m.toolCalls.length)
                ? `<div class="tchat-tools-list tdlg-tools-list">${m.toolCalls.map(tc => renderToolCard(tc).replace(/window\._tuiChatDecide\(/g, 'window._tuiDlgDecide(')).join('')}</div>`
                : '';
            return `
                <article class="tdlg-msg ${escHtml(m.speaker)} ${m.streaming ? 'streaming' : ''}">
                    <header class="tdlg-msg-head">
                        <span class="tcmp-slot-tag ${escHtml(m.speaker)}">${escHtml(m.speaker.toUpperCase())}</span>
                        <span class="tcmp-col-ico">${providerIconHtml(prov)}</span>
                        <strong>${escHtml(m.name || (m.speaker === 'a' ? dlg.nameA : dlg.nameB))}</strong>
                        <span class="tdlg-msg-model">${escHtml(shortModelName(m.model || ''))}</span>
                        ${m.turn ? `<span class="tdlg-msg-turn">#${m.turn}</span>` : ''}
                        ${dur ? `<span class="tdlg-msg-dur">${escHtml(dur)}</span>` : ''}
                        ${m.targetMet ? `<span class="tdlg-target-pill">Target Met ✓</span>` : ''}
                    </header>
                    ${toolsHtml}
                    <div class="tdlg-msg-body tchat-md">${m.text ? renderMarkdown(m.text) : (m.status ? `<em class="tdlg-status">${escHtml(m.status)}</em>` : '')}</div>
                    ${m.error ? `<div class="tchat-error-box">${escHtml(m.error)}</div>` : ''}
                </article>`;
        });
        feed.innerHTML = rows.join('');
        if (openToolIds.size) {
            feed.querySelectorAll('details.tchat-tool-card[data-tc-id]').forEach(d => {
                if (openToolIds.has(d.dataset.tcId)) d.open = true;
            });
        }
        if (nearBottom) feed.scrollTop = feed.scrollHeight;
    }

    function syncDialogueControls() {
        const startBtn = $('tdlg-start-btn');
        const pauseBtn = $('tdlg-pause-btn');
        if (startBtn) {
            startBtn.classList.toggle('stop', dlg.running);
            startBtn.title = dlg.running ? 'Stop discussion' : 'Start Agent Chat';
            startBtn.innerHTML = dlg.running
                ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>'
                : PLAY_ICON_SVG;
        }
        if (pauseBtn) {
            pauseBtn.hidden = !dlg.running;
            pauseBtn.textContent = dlg.paused ? 'Resume' : 'Pause';
        }
    }

    function renderDialogueAll() {
        renderDialogueToolbar();
        renderDialogueSetup();
        renderDialogueFeed();
        syncDialogueControls();
    }

    async function startDialogueRun(isContinue = false) {
        if (!state.project || dlg.running) return;
        ensureDualModelDefaults(dlg, 'tui-chat-dlg-a', 'tui-chat-dlg-b');
        const topic = dlg.topic.trim();
        if (!topic && !dlg.messages.length) {
            showChatToast('Enter a topic for the agents to discuss');
            $('tdlg-topic-input')?.focus();
            return;
        }
        if (!isContinue) {
            dlg.messages = [];
            dlg.targetMet = false;
        }
        dlg.setupOpen = false;
        dlg.running = true;
        dlg.paused = false;
        dlg.activeTurn = null;
        dlg.abortController = new AbortController();
        renderDialogueAll();

        try {
            const resp = await fetch('/api/chat/dialogue/stream', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: dlg.abortController.signal,
                body: JSON.stringify({
                    project: state.project,
                    topic,
                    model_a: dlg.modelA,
                    model_b: dlg.modelB,
                    name_a: dlg.nameA,
                    name_b: dlg.nameB,
                    persona_a: dlg.personaA,
                    persona_b: dlg.personaB,
                    first_speaker: dlg.firstSpeaker,
                    mode: dlg.mode,
                    max_turns: dlg.maxTurns,
                    target_goal: dlg.targetGoal,
                    effort: dlg.effort,
                    access_mode: dlg.accessMode,
                    allow_tools: dlg.accessMode !== 'off',
                    delay_ms: dlg.delayMs,
                    codexAccountId: getSelectedCodexAccount(),
                    kiroAccountId: getSelectedKiroAccount(),
                    history: isContinue ? dlg.messages.map(m => ({ speaker: m.speaker, name: m.name, text: m.text, tool_calls: m.toolCalls || [] })) : [],
                }),
            });
            if (!resp.ok || !resp.body) {
                const err = await resp.json().catch(() => ({}));
                throw new Error(err.error || `HTTP ${resp.status}`);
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
                    let evt = 'message';
                    let dataStr = '';
                    for (const ln of block.split('\n')) {
                        if (ln.startsWith('event:')) evt = ln.slice(6).trim();
                        else if (ln.startsWith('data:')) dataStr += ln.slice(5).trim();
                    }
                    if (!dataStr) continue;
                    let data;
                    try { data = JSON.parse(dataStr); } catch (_) { continue; }
                    if (evt === 'dialogue_meta') {
                        dlg.runId = data.run_id || '';
                    } else if (evt === 'moderator_message') {
                        dlg.messages.push({ speaker: 'mod', name: 'Moderator', text: data.text || '' });
                        renderDialogueFeed();
                    } else if (evt === 'dialogue_paused') {
                        dlg.paused = Boolean(data.paused);
                        syncDialogueControls();
                    } else if (evt === 'turn_start') {
                        dlg.activeTurn = {
                            id: data.turn_id,
                            turn: data.turn,
                            speaker: data.speaker,
                            name: data.name,
                            model: data.model,
                            provider: data.provider,
                            text: '',
                            toolCalls: [],
                            status: 'Thinking…',
                            streaming: true,
                            elapsedMs: 0,
                        };
                        renderDialogueFeed();
                    } else if (evt === 'turn_status' && dlg.activeTurn) {
                        dlg.activeTurn.status = data.text || '';
                        renderDialogueFeed();
                    } else if (evt === 'turn_token' && dlg.activeTurn) {
                        dlg.activeTurn.status = '';
                        dlg.activeTurn.text += data.text || '';
                        renderDialogueFeed();
                    } else if ((evt === 'turn_tool_start' || evt === 'turn_tool_result') && dlg.activeTurn) {
                        const tc = data.tool_call;
                        if (tc && tc.id) {
                            dlg.activeTurn.toolCalls = dlg.activeTurn.toolCalls || [];
                            const idx = dlg.activeTurn.toolCalls.findIndex(t => t.id === tc.id);
                            if (idx >= 0) dlg.activeTurn.toolCalls[idx] = tc;
                            else dlg.activeTurn.toolCalls.push(tc);
                            renderDialogueFeed();
                        }
                    } else if (evt === 'turn_approval_required' && dlg.activeTurn) {
                        const tc = data.tool_call;
                        if (tc && tc.id) {
                            dlg.activeTurn.toolCalls = dlg.activeTurn.toolCalls || [];
                            const idx = dlg.activeTurn.toolCalls.findIndex(t => t.id === tc.id);
                            if (idx >= 0) dlg.activeTurn.toolCalls[idx] = tc;
                            else dlg.activeTurn.toolCalls.push(tc);
                            renderDialogueFeed();
                            showChatToast(`Approval required in Agent Chat (${tc.name || 'tool'})`);
                        }
                    } else if (evt === 'turn_error' && dlg.activeTurn) {
                        dlg.activeTurn.streaming = false;
                        dlg.activeTurn.error = data.message || 'Model error';
                        dlg.activeTurn.elapsedMs = Number(data.elapsed_ms) || 0;
                        if (Array.isArray(data.tool_calls)) dlg.activeTurn.toolCalls = data.tool_calls;
                        dlg.messages.push(dlg.activeTurn);
                        dlg.activeTurn = null;
                        renderDialogueFeed();
                    } else if (evt === 'turn_done' && dlg.activeTurn) {
                        dlg.activeTurn.streaming = false;
                        dlg.activeTurn.text = data.text ?? dlg.activeTurn.text;
                        dlg.activeTurn.elapsedMs = Number(data.elapsed_ms) || 0;
                        dlg.activeTurn.targetMet = Boolean(data.target_met);
                        if (Array.isArray(data.tool_calls)) dlg.activeTurn.toolCalls = data.tool_calls;
                        if (dlg.activeTurn.text.trim() || (dlg.activeTurn.toolCalls && dlg.activeTurn.toolCalls.length)) {
                            dlg.messages.push(dlg.activeTurn);
                        }
                        dlg.activeTurn = null;
                        renderDialogueFeed();
                    } else if (evt === 'dialogue_done') {
                        if (data.target_met) {
                            dlg.targetMet = true;
                            showChatToast('Target reached — agents wrapped up!');
                        }
                    }
                }
            }
        } catch (err) {
            if (err.name !== 'AbortError') showChatToast(err.message || 'Agent Chat failed');
        } finally {
            dlg.running = false;
            dlg.paused = false;
            dlg.activeTurn = null;
            renderDialogueAll();
        }
    }

    window._tuiDlgDecide = async function (approvalId, decision, comment) {
        if (!dlg.runId) return;
        try {
            const body = { run_id: dlg.runId, approval_id: approvalId, decision };
            if (comment) body.comment = comment;
            await fetch('/api/chat/approve', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
        } catch (_) {}
    };

    async function stopDialogueRun() {
        if (dlg.runId) {
            fetch('/api/chat/dialogue/stop', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ run_id: dlg.runId }),
            }).catch(() => {});
        }
        try { dlg.abortController?.abort(); } catch (_) {}
    }

    async function toggleDialoguePause() {
        if (!dlg.running || !dlg.runId) return;
        const next = !dlg.paused;
        try {
            await fetch('/api/chat/dialogue/pause', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ run_id: dlg.runId, paused: next }),
            });
            dlg.paused = next;
            syncDialogueControls();
        } catch (_) {}
    }

    async function sendDialogueModeratorNote() {
        const inp = $('tdlg-mod-input');
        const text = (inp?.value || '').trim();
        if (!text) return;
        if (inp) inp.value = '';
        if (dlg.running && dlg.runId) {
            await fetch('/api/chat/dialogue/inject', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ run_id: dlg.runId, text }),
            }).catch(() => {});
            showChatToast('Moderator note queued for next turn');
        } else {
            dlg.messages.push({ speaker: 'mod', name: 'Moderator', text });
            renderDialogueFeed();
            if (dlg.messages.some(m => m.speaker === 'a' || m.speaker === 'b')) {
                startDialogueRun(true);
            } else {
                dlg.topic = text;
                renderDialogueSetup();
                startDialogueRun(false);
            }
        }
    }

    async function saveDialogueToThread() {
        if (!state.project || !dlg.messages.length) return;
        try {
            const res = await fetch('/api/chat/dialogue/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    project: state.project,
                    topic: dlg.topic || 'Agent Discussion',
                    model_a: dlg.modelA,
                    model_b: dlg.modelB,
                    name_a: dlg.nameA,
                    name_b: dlg.nameB,
                    messages: dlg.messages.map(m => ({ ...m, tool_calls: m.toolCalls || [] })),
                }),
            });
            const data = await res.json();
            if (!res.ok || !data.chat) throw new Error(data.error || 'Could not save thread');
            await refreshThreadListOnly();
            showChatToast(`Saved "${data.chat.title.slice(0, 32)}"`, {
                actionLabel: 'Open',
                onAction: async () => {
                    state.dialogueOpen = false;
                    document.querySelector('.tchat-main')?.classList.remove('dialogue-mode');
                    syncArenaSplitUI();
                    await openChatThread(data.chat.id);
                },
            });
        } catch (err) {
            showChatToast(err.message || 'Could not save thread');
        }
    }

    // ------------------------------------------------------------------
    // Game Arena (A vs B Built-in & Custom Games)
    // ------------------------------------------------------------------

    function initGameArenaPanel(mainCol, msgEl) {
        if ($('tchat-game-view')) return;
        const view = document.createElement('div');
        view.id = 'tchat-game-view';
        view.className = 'tgame-view';
        view.innerHTML = `
            <div class="tcmp-toolbar" id="tgame-toolbar"></div>
            <div class="tgame-setup" id="tgame-setup"></div>
            <div class="tgame-stage">
                <div class="tgame-board-col">
                    <div class="tgame-scoreboard" id="tgame-scoreboard"></div>
                    <div class="tgame-banner" id="tgame-banner" hidden></div>
                    <div class="tgame-board-wrap" id="tgame-board-wrap"></div>
                </div>
                <aside class="tgame-log-col">
                    <div class="tgame-log-head">Move Log &amp; Trash Talk</div>
                    <div class="tgame-log-list" id="tgame-log-list"></div>
                </aside>
            </div>
            <div class="tgame-footer">
                <span class="tgame-live-status" id="tgame-live-status">Ready to play</span>
                <div class="tgame-footer-acts">
                    <button type="button" class="tcmp-new-btn" id="tgame-pause-btn" hidden>Pause</button>
                    <button type="button" class="tcmp-new-btn" id="tgame-rematch-btn" hidden>Rematch (Swap First)</button>
                    <button type="button" class="tcmp-new-btn primary" id="tgame-start-btn">Start Match</button>
                </div>
            </div>
        `;
        mainCol.insertBefore(view, msgEl);

        $('tgame-start-btn')?.addEventListener('click', () => {
            if (game.running) stopGameRun();
            else startGameRun(false);
        });
        $('tgame-pause-btn')?.addEventListener('click', toggleGamePause);
        $('tgame-rematch-btn')?.addEventListener('click', () => {
            game.firstPlayer = game.firstPlayer === 'a' ? 'b' : 'a';
            startGameRun(true);
        });
    }

    async function toggleGameMode(force) {
        const next = typeof force === 'boolean' ? force : !state.gameOpen;
        state.gameOpen = next;
        if (next) {
            state.compareOpen = false;
            state.dialogueOpen = false;
            state.arenaMode = 'game';
        }
        const mainCol = document.querySelector('.tchat-main');
        mainCol?.classList.toggle('game-mode', next);
        mainCol?.classList.toggle('compare-mode', false);
        mainCol?.classList.toggle('dialogue-mode', false);
        syncArenaSplitUI();
        if (next) {
            await ensureBootstrapLoaded();
            ensureDualModelDefaults(game, 'tui-chat-game-a', 'tui-chat-game-b');
            renderGameAll();
        }
    }

    function renderGameToolbar() {
        const tb = $('tgame-toolbar');
        if (!tb) return;
        ensureDualModelDefaults(game, 'tui-chat-game-a', 'tui-chat-game-b');
        const provA = providerForModelId(game.modelA);
        const provB = providerForModelId(game.modelB);
        tb.innerHTML = `
            <div class="tcmp-pickers">
                <button type="button" class="tcmp-model-btn" id="tgame-model-a-btn" ${game.running ? 'disabled' : ''}>
                    <span class="tcmp-slot-tag a">A</span>
                    <span class="tcmp-model-ico">${providerIconHtml(provA)}</span>
                    <span class="tcmp-model-lbl">${escHtml(shortModelName(game.modelA))}</span>
                </button>
                <button type="button" class="tcmp-swap-btn" id="tgame-swap-btn" ${game.running ? 'disabled' : ''} title="Swap Players">${SWAP_ICON_SVG}</button>
                <button type="button" class="tcmp-model-btn" id="tgame-model-b-btn" ${game.running ? 'disabled' : ''}>
                    <span class="tcmp-slot-tag b">B</span>
                    <span class="tcmp-model-ico">${providerIconHtml(provB)}</span>
                    <span class="tcmp-model-lbl">${escHtml(shortModelName(game.modelB))}</span>
                </button>
            </div>
            <div class="tcmp-controls">
                <select class="tcmp-effort-sel" id="tgame-select" ${game.running ? 'disabled' : ''} title="Select game">
                    <option value="tictactoe" ${game.gameId === 'tictactoe' ? 'selected' : ''}>Tic-Tac-Toe</option>
                    <option value="connect4" ${game.gameId === 'connect4' ? 'selected' : ''}>Connect 4</option>
                    <option value="gomoku" ${game.gameId === 'gomoku' ? 'selected' : ''}>Gomoku 9×9</option>
                    <option value="rps" ${game.gameId === 'rps' ? 'selected' : ''}>RPS (First to 3)</option>
                    <option value="custom_rules" ${game.gameId === 'custom_rules' ? 'selected' : ''}>Custom Rules (AI Ref)</option>
                    <option value="custom_cli" ${game.gameId === 'custom_cli' ? 'selected' : ''}>Custom CLI Game</option>
                </select>
                <select class="tcmp-effort-sel" id="tgame-first-sel" ${game.running ? 'disabled' : ''} title="First player">
                    <option value="a" ${game.firstPlayer === 'a' ? 'selected' : ''}>A first</option>
                    <option value="b" ${game.firstPlayer === 'b' ? 'selected' : ''}>B first</option>
                    <option value="random" ${game.firstPlayer === 'random' ? 'selected' : ''}>Random</option>
                </select>
                <button type="button" class="tcmp-new-btn" id="tgame-setup-toggle">${game.setupOpen ? 'Hide Setup' : 'Setup'}</button>
                <button type="button" class="tcmp-new-btn" id="tgame-reset-score" title="Reset scoreboard">Reset Scores</button>
            </div>
        `;
        tb.querySelector('#tgame-model-a-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openModelDropdown(e.currentTarget, 'gameA'); });
        tb.querySelector('#tgame-model-b-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openModelDropdown(e.currentTarget, 'gameB'); });
        tb.querySelector('#tgame-swap-btn')?.addEventListener('click', () => {
            [game.modelA, game.modelB] = [game.modelB, game.modelA];
            [game.personaA, game.personaB] = [game.personaB, game.personaA];
            renderGameAll();
        });
        tb.querySelector('#tgame-select')?.addEventListener('change', (e) => {
            game.gameId = e.target.value;
            game.boardState = null;
            game.moves = [];
            game.winner = '';
            game.draw = false;
            game.setupOpen = true;
            renderGameAll();
        });
        tb.querySelector('#tgame-first-sel')?.addEventListener('change', (e) => { game.firstPlayer = e.target.value; });
        tb.querySelector('#tgame-setup-toggle')?.addEventListener('click', () => {
            game.setupOpen = !game.setupOpen;
            renderGameSetup();
            renderGameToolbar();
        });
        tb.querySelector('#tgame-reset-score')?.addEventListener('click', () => {
            game.scores = { a: 0, b: 0, draw: 0 };
            renderGameBoard();
        });
    }

    function renderGameSetup() {
        const el = $('tgame-setup');
        if (!el) return;
        el.hidden = !game.setupOpen;
        if (!game.setupOpen) return;
        const presetChips = (side) => Object.keys(GAME_PRESETS).map(k =>
            `<button type="button" class="tdlg-preset-chip" data-game-preset="${escHtml(k)}" data-side="${side}">${escHtml(k)}</button>`
        ).join('');
        const customHtml = game.gameId === 'custom_rules' ? `
            <div class="tgame-custom-box">
                <textarea id="tgame-custom-rules" rows="3" placeholder="Describe your game rules &amp; win condition (e.g. Nim with 15 stones, take 1-3 per turn, last stone wins)…">${escHtml(game.customRules)}</textarea>
                <div class="tgame-custom-row">
                    <input type="text" id="tgame-custom-init" class="tdlg-input" value="${escHtml(game.customInitState)}" placeholder="Initial state (optional, e.g. Stones left: 15)" />
                    <label class="tdlg-inline-lbl"><span>Max turns</span><input type="number" id="tgame-max-turns" min="2" max="100" value="${escHtml(game.maxTurns)}" /></label>
                </div>
            </div>` : (game.gameId === 'custom_cli' ? `
            <div class="tgame-custom-box">
                <div class="tgame-custom-row">
                    <input type="text" id="tgame-cli-cmd" class="tdlg-input" value="${escHtml(game.customCliCmd)}" placeholder='Workspace game command (e.g. python my_game.py --arena)' />
                    <button type="button" class="tcmp-new-btn" id="tgame-copy-proto" title="Copy JSON stdin/stdout adapter protocol">Copy Protocol</button>
                </div>
                <div class="tgame-proto-hint">Protocol: reads 1 JSON line on stdin (<code>init</code> / <code>move</code>) and writes 1 JSON line on stdout (<code>state, turn, legal_moves, done, winner</code>).</div>
            </div>` : '');

        el.innerHTML = `
            ${customHtml}
            <div class="tdlg-personas">
                <div class="tdlg-persona-card a">
                    <div class="tdlg-persona-head">
                        <span class="tcmp-slot-tag a">A</span>
                        <input type="text" class="tdlg-name-inp" id="tgame-name-a" value="${escHtml(game.nameA)}" maxlength="40" />
                        <div class="tdlg-presets">${presetChips('a')}</div>
                    </div>
                    <textarea id="tgame-persona-a" rows="2" placeholder="Player A playstyle / personality…">${escHtml(game.personaA)}</textarea>
                </div>
                <div class="tdlg-persona-card b">
                    <div class="tdlg-persona-head">
                        <span class="tcmp-slot-tag b">B</span>
                        <input type="text" class="tdlg-name-inp" id="tgame-name-b" value="${escHtml(game.nameB)}" maxlength="40" />
                        <div class="tdlg-presets">${presetChips('b')}</div>
                    </div>
                    <textarea id="tgame-persona-b" rows="2" placeholder="Player B playstyle / personality…">${escHtml(game.personaB)}</textarea>
                </div>
            </div>
            <div class="tgame-opts-line">
                <select class="tcmp-effort-sel" id="tgame-effort-sel" title="Thinking effort">
                    <option value="low" ${game.effort === 'low' ? 'selected' : ''}>Effort: Low</option>
                    <option value="medium" ${game.effort === 'medium' ? 'selected' : ''}>Effort: Medium</option>
                    <option value="high" ${game.effort === 'high' ? 'selected' : ''}>Effort: High</option>
                </select>
                <select class="tcmp-effort-sel" id="tgame-delay-sel" title="Delay between moves">
                    <option value="0" ${game.delayMs === 0 ? 'selected' : ''}>Speed: Instant</option>
                    <option value="450" ${game.delayMs === 450 ? 'selected' : ''}>Speed: 0.45s</option>
                    <option value="1200" ${game.delayMs === 1200 ? 'selected' : ''}>Speed: 1.2s</option>
                </select>
            </div>
        `;
        el.querySelector('#tgame-custom-rules')?.addEventListener('input', e => { game.customRules = e.target.value; });
        el.querySelector('#tgame-custom-init')?.addEventListener('input', e => { game.customInitState = e.target.value; });
        el.querySelector('#tgame-max-turns')?.addEventListener('input', e => { game.maxTurns = Math.max(2, Math.min(100, Number(e.target.value) || 30)); });
        el.querySelector('#tgame-cli-cmd')?.addEventListener('input', e => { game.customCliCmd = e.target.value; });
        el.querySelector('#tgame-copy-proto')?.addEventListener('click', () => {
            writeTextToClipboard(CLI_ADAPTER_EXAMPLE).then(() => showChatToast('Copied CLI game protocol'));
        });
        el.querySelector('#tgame-name-a')?.addEventListener('input', e => { game.nameA = e.target.value || 'Player A'; });
        el.querySelector('#tgame-name-b')?.addEventListener('input', e => { game.nameB = e.target.value || 'Player B'; });
        el.querySelector('#tgame-persona-a')?.addEventListener('input', e => {
            game.personaA = e.target.value;
            try { localStorage.setItem('tui-chat-game-pa', game.personaA); } catch (_) {}
        });
        el.querySelector('#tgame-persona-b')?.addEventListener('input', e => {
            game.personaB = e.target.value;
            try { localStorage.setItem('tui-chat-game-pb', game.personaB); } catch (_) {}
        });
        el.querySelector('#tgame-effort-sel')?.addEventListener('change', e => { game.effort = e.target.value; });
        el.querySelector('#tgame-delay-sel')?.addEventListener('change', e => { game.delayMs = Number(e.target.value) || 0; });
        el.querySelectorAll('[data-game-preset]').forEach(btn => {
            btn.addEventListener('click', () => {
                const txt = GAME_PRESETS[btn.dataset.gamePreset] || '';
                if (btn.dataset.side === 'a') {
                    game.personaA = txt;
                    try { localStorage.setItem('tui-chat-game-pa', txt); } catch (_) {}
                    const ta = el.querySelector('#tgame-persona-a');
                    if (ta) ta.value = txt;
                } else {
                    game.personaB = txt;
                    try { localStorage.setItem('tui-chat-game-pb', txt); } catch (_) {}
                    const ta = el.querySelector('#tgame-persona-b');
                    if (ta) ta.value = txt;
                }
            });
        });
    }

    function renderGameBoard() {
        const sb = $('tgame-scoreboard');
        const banner = $('tgame-banner');
        const wrap = $('tgame-board-wrap');
        if (sb) {
            sb.innerHTML = `
                <div class="tgame-score a ${game.activePlayer === 'a' ? 'turn' : ''}">
                    <span class="tcmp-slot-tag a">X</span>
                    <span class="tgame-score-name">${escHtml(shortModelName(game.modelA))}</span>
                    <strong class="tgame-score-num">${game.scores.a}</strong>
                </div>
                <div class="tgame-score draw"><span>Draws</span><strong>${game.scores.draw}</strong></div>
                <div class="tgame-score b ${game.activePlayer === 'b' ? 'turn' : ''}">
                    <strong class="tgame-score-num">${game.scores.b}</strong>
                    <span class="tgame-score-name">${escHtml(shortModelName(game.modelB))}</span>
                    <span class="tcmp-slot-tag b">O</span>
                </div>
            `;
        }
        if (banner) {
            if (game.winner) {
                const wName = game.winner === 'a' ? shortModelName(game.modelA) : shortModelName(game.modelB);
                banner.hidden = false;
                banner.className = `tgame-banner ${game.winner}`;
                banner.textContent = `🏆 Winner: Player ${game.winner.toUpperCase()} (${wName})${game.reason === 'forfeit_invalid_move' ? ' — opponent forfeited' : ''}`;
            } else if (game.draw) {
                banner.hidden = false;
                banner.className = 'tgame-banner draw';
                banner.textContent = '🤝 Match ended in a Draw!';
            } else {
                banner.hidden = true;
            }
        }
        if (!wrap) return;
        const st = game.boardState;
        if (!st) {
            const labelMap = {
                tictactoe: 'Tic-Tac-Toe (3×3)',
                connect4: 'Connect 4 (7×6)',
                gomoku: 'Gomoku (9×9)',
                rps: 'Rock-Paper-Scissors (Bo5)',
                custom_rules: 'Custom Rules (AI Referee)',
                custom_cli: 'Custom Workspace CLI Game',
            };
            wrap.innerHTML = `<div class="tgame-placeholder"><span>${escHtml(labelMap[game.gameId] || game.gameId)}</span><small>Click <b>Start Match</b> below to begin</small></div>`;
            return;
        }
        if (st.game === 'tictactoe') {
            const winSet = new Set(st.win_line || []);
            const labels = ['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3'];
            wrap.innerHTML = `<div class="tgame-ttt">${(st.board || []).map((v, i) => `
                <div class="tgame-ttt-cell ${v === 'X' ? 'x' : (v === 'O' ? 'o' : '')} ${winSet.has(i) ? 'win' : ''} ${st.last_move === i ? 'last' : ''}" title="${labels[i]}">
                    ${v ? `<span>${escHtml(v)}</span>` : `<small>${labels[i]}</small>`}
                </div>`).join('')}</div>`;
        } else if (st.game === 'connect4') {
            const winKeys = new Set((st.win_line || []).map(([r, c]) => `${r},${c}`));
            const lastKey = st.last_move ? `${st.last_move[0]},${st.last_move[1]}` : '';
            const cells = [];
            for (let r = 0; r < 6; r++) {
                for (let c = 0; c < 7; c++) {
                    const v = st.board[r][c];
                    const key = `${r},${c}`;
                    cells.push(`<div class="tgame-c4-cell ${v === 'X' ? 'x' : (v === 'O' ? 'o' : '')} ${winKeys.has(key) ? 'win' : ''} ${key === lastKey ? 'last' : ''}"><i></i></div>`);
                }
            }
            wrap.innerHTML = `<div class="tgame-c4-wrap"><div class="tgame-c4-cols">${[1,2,3,4,5,6,7].map(n => `<span>${n}</span>`).join('')}</div><div class="tgame-c4">${cells.join('')}</div></div>`;
        } else if (st.game === 'gomoku') {
            const n = st.size || 9;
            const winKeys = new Set((st.win_line || []).map(([r, c]) => `${r},${c}`));
            const lastKey = st.last_move ? `${st.last_move[0]},${st.last_move[1]}` : '';
            const cells = [];
            for (let r = 0; r < n; r++) {
                for (let c = 0; c < n; c++) {
                    const v = st.board[r][c];
                    const key = `${r},${c}`;
                    cells.push(`<div class="tgame-gmk-cell ${v === 'X' ? 'x' : (v === 'O' ? 'o' : '')} ${winKeys.has(key) ? 'win' : ''} ${key === lastKey ? 'last' : ''}" title="${String.fromCharCode(65+r)}${c+1}">${v ? '<i></i>' : ''}</div>`);
                }
            }
            wrap.innerHTML = `<div class="tgame-gmk" style="grid-template-columns:repeat(${n}, 1fr);">${cells.join('')}</div>`;
        } else if (st.game === 'rps') {
            const icon = (m) => m === 'rock' ? '🪨' : (m === 'paper' ? '📄' : (m === 'scissors' ? '✂️' : '❔'));
            const last = (st.rounds || [])[st.rounds.length - 1];
            wrap.innerHTML = `
                <div class="tgame-rps-card">
                    <div class="tgame-rps-side a"><strong>${st.score_a}</strong><div class="tgame-rps-hand">${icon(last?.move_a)}</div><small>${escHtml(shortModelName(game.modelA))}</small></div>
                    <div class="tgame-rps-vs">VS<small>First to ${st.target}</small></div>
                    <div class="tgame-rps-side b"><strong>${st.score_b}</strong><div class="tgame-rps-hand">${icon(last?.move_b)}</div><small>${escHtml(shortModelName(game.modelB))}</small></div>
                </div>`;
        } else {
            wrap.innerHTML = `<pre class="tgame-custom-state">${escHtml(st.board_text || '(Waiting for game state…)')}</pre>`;
        }
    }

    function renderGameLog() {
        const list = $('tgame-log-list');
        if (!list) return;
        if (!game.moves.length) {
            list.innerHTML = `<div class="tchat-settled-empty">Moves &amp; trash talk appear here</div>`;
            return;
        }
        list.innerHTML = game.moves.map(m => {
            if (m.invalid) {
                return `<div class="tgame-log-item invalid"><strong>${escHtml(m.player.toUpperCase())}</strong> invalid: <code>${escHtml(m.move)}</code> — ${escHtml(m.error)}</div>`;
            }
            if (m.roundDetail) {
                const r = m.roundDetail;
                return `<div class="tgame-log-item rps"><div class="tgame-log-top"><strong>Round ${r.round}</strong><span>${escHtml(r.move_a)} vs ${escHtml(r.move_b)}</span><span class="tgame-rres ${escHtml(r.result)}">${r.result === 'draw' ? 'Draw' : `${r.result.toUpperCase()} wins`}</span></div>${r.comment_a ? `<div class="tgame-taunt a">A: "${escHtml(r.comment_a)}"</div>` : ''}${r.comment_b ? `<div class="tgame-taunt b">B: "${escHtml(r.comment_b)}"</div>` : ''}</div>`;
            }
            return `
                <div class="tgame-log-item ${escHtml(m.player)}">
                    <div class="tgame-log-top">
                        <span class="tcmp-slot-tag ${escHtml(m.player)}">${escHtml(m.player.toUpperCase())}</span>
                        <strong>${escHtml(m.move)}</strong>
                        <span class="tgame-log-turn">#${m.turn}</span>
                    </div>
                    ${m.comment ? `<div class="tgame-taunt">"${escHtml(m.comment)}"</div>` : ''}
                    ${m.refNote ? `<div class="tgame-ref-note">Ref: ${escHtml(m.refNote)}</div>` : ''}
                </div>`;
        }).join('');
        list.scrollTop = list.scrollHeight;
    }

    function syncGameControls() {
        const startBtn = $('tgame-start-btn');
        const pauseBtn = $('tgame-pause-btn');
        const rematchBtn = $('tgame-rematch-btn');
        const statusEl = $('tgame-live-status');
        if (startBtn) {
            startBtn.textContent = game.running ? 'Stop Match' : 'Start Match';
            startBtn.classList.toggle('danger', game.running);
        }
        if (pauseBtn) {
            pauseBtn.hidden = !game.running;
            pauseBtn.textContent = game.paused ? 'Resume' : 'Pause';
        }
        if (rematchBtn) {
            rematchBtn.hidden = game.running || (!game.winner && !game.draw && !game.moves.length);
        }
        if (statusEl) {
            if (game.running) {
                statusEl.textContent = game.paused
                    ? 'Paused'
                    : `Thinking: Player ${game.activePlayer.toUpperCase() || '…'} (${shortModelName(game.activePlayer === 'b' ? game.modelB : game.modelA)})`;
            } else if (game.winner) {
                statusEl.textContent = `Finished · Player ${game.winner.toUpperCase()} won`;
            } else if (game.draw) {
                statusEl.textContent = 'Finished · Draw';
            } else {
                statusEl.textContent = 'Ready to play';
            }
        }
    }

    function renderGameAll() {
        renderGameToolbar();
        renderGameSetup();
        renderGameBoard();
        renderGameLog();
        syncGameControls();
    }

    async function startGameRun(isRematch = false) {
        if (!state.project || game.running) return;
        ensureDualModelDefaults(game, 'tui-chat-game-a', 'tui-chat-game-b');
        if (game.gameId === 'custom_rules' && !game.customRules.trim()) {
            showChatToast('Enter rules for your Custom Rules game first');
            return;
        }
        if (game.gameId === 'custom_cli' && !game.customCliCmd.trim()) {
            showChatToast('Enter the workspace game CLI command first');
            return;
        }
        game.setupOpen = false;
        game.running = true;
        game.paused = false;
        game.moves = [];
        game.winner = '';
        game.draw = false;
        game.reason = '';
        game.boardState = null;
        game.activePlayer = '';
        game.abortController = new AbortController();
        renderGameAll();

        try {
            const resp = await fetch('/api/chat/game/stream', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: game.abortController.signal,
                body: JSON.stringify({
                    project: state.project,
                    game_id: game.gameId,
                    model_a: game.modelA,
                    model_b: game.modelB,
                    name_a: game.nameA,
                    name_b: game.nameB,
                    persona_a: game.personaA,
                    persona_b: game.personaB,
                    first_player: game.firstPlayer,
                    effort: game.effort,
                    delay_ms: game.delayMs,
                    max_turns: game.maxTurns,
                    rps_target: game.rpsTarget,
                    custom_rules: game.customRules,
                    custom_initial_state: game.customInitState,
                    custom_cli_cmd: game.customCliCmd,
                    codexAccountId: getSelectedCodexAccount(),
                    kiroAccountId: getSelectedKiroAccount(),
                }),
            });
            if (!resp.ok || !resp.body) {
                const err = await resp.json().catch(() => ({}));
                throw new Error(err.error || `HTTP ${resp.status}`);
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
                    let evt = 'message';
                    let dataStr = '';
                    for (const ln of block.split('\n')) {
                        if (ln.startsWith('event:')) evt = ln.slice(6).trim();
                        else if (ln.startsWith('data:')) dataStr += ln.slice(5).trim();
                    }
                    if (!dataStr) continue;
                    let data;
                    try { data = JSON.parse(dataStr); } catch (_) { continue; }
                    if (evt === 'game_meta') {
                        game.runId = data.run_id || '';
                    } else if (evt === 'game_state') {
                        game.boardState = data.state;
                        renderGameBoard();
                    } else if (evt === 'game_paused') {
                        game.paused = Boolean(data.paused);
                        syncGameControls();
                    } else if (evt === 'turn_start') {
                        game.activePlayer = data.player || '';
                        renderGameBoard();
                        syncGameControls();
                    } else if (evt === 'move_invalid') {
                        game.moves.push({ invalid: true, player: data.player, move: data.move, error: data.error });
                        renderGameLog();
                    } else if (evt === 'move_made') {
                        if (data.state) game.boardState = data.state;
                        game.moves.push({
                            turn: data.turn,
                            player: data.player,
                            move: data.move,
                            comment: data.comment,
                            refNote: data.ref_note,
                            roundDetail: data.round_detail,
                        });
                        renderGameBoard();
                        renderGameLog();
                    } else if (evt === 'game_error') {
                        showChatToast(data.message || 'Game error');
                    } else if (evt === 'game_done') {
                        game.winner = data.winner || '';
                        game.draw = Boolean(data.draw);
                        game.reason = data.reason || '';
                        if (game.winner === 'a') game.scores.a += 1;
                        else if (game.winner === 'b') game.scores.b += 1;
                        else if (game.draw) game.scores.draw += 1;
                        renderGameBoard();
                    }
                }
            }
        } catch (err) {
            if (err.name !== 'AbortError') showChatToast(err.message || 'Game match failed');
        } finally {
            game.running = false;
            game.paused = false;
            game.activePlayer = '';
            renderGameAll();
        }
    }

    async function stopGameRun() {
        if (game.runId) {
            fetch('/api/chat/game/stop', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ run_id: game.runId }),
            }).catch(() => {});
        }
        try { game.abortController?.abort(); } catch (_) {}
    }

    async function toggleGamePause() {
        if (!game.running || !game.runId) return;
        const next = !game.paused;
        try {
            await fetch('/api/chat/game/pause', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ run_id: game.runId, paused: next }),
            });
            game.paused = next;
            syncGameControls();
        } catch (_) {}
    }

    function ensureCompareDefaultModels() {
        const list = state.models || [];
        if (!list.length) return;
        const has = (id) => id && list.some(m => m.val === id);
        if (!has(cmp.modelA)) {
            const favs = getFavModelList();
            cmp.modelA = (favs[0] || list[0])?.val || '';
        }
        if (!has(cmp.modelB) || cmp.modelB === cmp.modelA) {
            const provA = providerForModelId(cmp.modelA);
            const diffProvider = list.find(m => m.val !== cmp.modelA && providerForModelId(m.val) !== provA);
            const diffModel = list.find(m => m.val !== cmp.modelA);
            cmp.modelB = (diffProvider || diffModel || list[0])?.val || cmp.modelA;
        }
    }

    function initComparePanel() {
        const topActions = document.querySelector('.tchat-topbar-actions');
        const mainCol = document.querySelector('.tchat-main');
        const msgEl = $('tchat-messages');
        if (!topActions || !mainCol || !msgEl || $('tchat-compare-view')) return;

        const split = document.createElement('div');
        split.id = 'tchat-arena-split';
        split.className = 'tchat-arena-split';
        split.innerHTML = `
            <button type="button" id="tchat-compare-toggle-btn" class="tchat-icon-btn tchat-arena-main-btn" title="Compare 2 models side-by-side">
                ${COMPARE_ICON_SVG}<span>Compare</span>
            </button>
            <button type="button" id="tchat-arena-menu-btn" class="tchat-icon-btn tchat-arena-chev-btn" title="Choose multi-agent mode" aria-label="Choose multi-agent mode" aria-expanded="false">▾</button>
            <div id="tchat-arena-menu" class="tchat-arena-menu" role="menu">
                <button type="button" class="tchat-arena-opt" data-arena-opt="compare" role="menuitem">
                    <span class="tchat-arena-opt-ico">${COMPARE_ICON_SVG}</span>
                    <span class="tchat-arena-opt-text"><strong>Compare</strong><small>Side-by-side answers &amp; sandbox diff</small></span>
                    <span class="tchat-arena-opt-chk">✓</span>
                </button>
                <button type="button" class="tchat-arena-opt" data-arena-opt="dialogue" role="menuitem">
                    <span class="tchat-arena-opt-ico">${DIALOGUE_ICON_SVG}</span>
                    <span class="tchat-arena-opt-text"><strong>Agent Chat</strong><small>A ↔ B discuss a topic w/ personas</small></span>
                    <span class="tchat-arena-opt-chk">✓</span>
                </button>
                <button type="button" class="tchat-arena-opt" data-arena-opt="game" role="menuitem">
                    <span class="tchat-arena-opt-ico">${GAME_ICON_SVG}</span>
                    <span class="tchat-arena-opt-text"><strong>Game Arena</strong><small>Built-in &amp; custom games A vs B</small></span>
                    <span class="tchat-arena-opt-chk">✓</span>
                </button>
            </div>
        `;
        const browserBtn = $('tchat-browser-toggle-btn');
        const refNode = (browserBtn && browserBtn.parentNode === topActions) ? browserBtn : (topActions.lastElementChild || null);
        topActions.insertBefore(split, refNode);

        $('tchat-compare-toggle-btn')?.addEventListener('click', () => {
            const m = state.arenaMode || 'compare';
            if (m === 'dialogue') toggleDialogueMode();
            else if (m === 'game') toggleGameMode();
            else toggleCompareMode();
        });
        $('tchat-arena-menu-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            closeDropdown();
            const menu = $('tchat-arena-menu');
            if (!menu) return;
            const willOpen = !menu.classList.contains('show');
            menu.classList.toggle('show', willOpen);
            e.currentTarget.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
            syncArenaSplitUI();
        });
        split.querySelectorAll('[data-arena-opt]').forEach(opt => {
            opt.addEventListener('click', (e) => {
                e.stopPropagation();
                $('tchat-arena-menu')?.classList.remove('show');
                $('tchat-arena-menu-btn')?.setAttribute('aria-expanded', 'false');
                const mode = opt.dataset.arenaOpt;
                setArenaMode(mode, true);
            });
        });
        syncArenaSplitUI();

        const view = document.createElement('div');
        view.id = 'tchat-compare-view';
        view.className = 'tcmp-view';
        view.innerHTML = `
            <div class="tcmp-toolbar" id="tcmp-toolbar"></div>
            <div class="tcmp-grid">
                <section class="tcmp-col" id="tcmp-col-a" data-slot="a">
                    <div class="tcmp-col-head" id="tcmp-head-a"></div>
                    <div class="tcmp-col-body" id="tcmp-body-a"></div>
                </section>
                <section class="tcmp-col" id="tcmp-col-b" data-slot="b">
                    <div class="tcmp-col-head" id="tcmp-head-b"></div>
                    <div class="tcmp-col-body" id="tcmp-body-b"></div>
                </section>
            </div>
            <div class="tcmp-composer-wrap">
                <div class="tcmp-composer">
                    <div class="tchat-ac" id="tcmp-ac"></div>
                    <div class="tchat-chips" id="tcmp-chips"></div>
                    <textarea id="tcmp-input" rows="2" placeholder="Give a task to both models side-by-side… (Enter to send to both · @ to attach files)"></textarea>
                    <div class="tcmp-composer-foot">
                        <div class="tcmp-foot-left">
                            <button type="button" class="tchat-icon-ctrl" id="tcmp-attach-btn" title="Attach image or file">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
                            </button>
                            <input type="file" id="tcmp-file-input" multiple hidden />
                            <span class="tcmp-mode-hint" id="tcmp-mode-hint">Read-Only · Both inspect simultaneously</span>
                        </div>
                        <div class="tcmp-foot-right">
                            <button type="button" class="tcmp-undo-apply-btn" id="tcmp-undo-apply-btn" hidden>Undo Apply</button>
                            <button type="button" class="tchat-send-btn" id="tcmp-send-btn" title="Send to both models (Enter)">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        `;
        mainCol.insertBefore(view, msgEl);
        initDialoguePanel(mainCol, msgEl);
        initGameArenaPanel(mainCol, msgEl);

        $('tcmp-send-btn')?.addEventListener('click', () => {
            if (cmp.running) stopCompareRun();
            else sendComparePrompt();
        });
        $('tcmp-undo-apply-btn')?.addEventListener('click', undoCompareApply);
        $('tcmp-attach-btn')?.addEventListener('click', () => $('tcmp-file-input')?.click());
        $('tcmp-file-input')?.addEventListener('change', async (e) => {
            for (const f of e.target.files || []) await uploadCompareFile(f);
            e.target.value = '';
        });

        const input = $('tcmp-input');
        if (input) {
            input.addEventListener('input', () => {
                input.style.height = 'auto';
                input.style.height = Math.min(180, Math.max(42, input.scrollHeight)) + 'px';
                updateCompareAC();
            });
            input.addEventListener('keydown', (e) => {
                if (cmp.acItems.length && $('tcmp-ac')?.classList.contains('show')) {
                    if (e.key === 'ArrowDown') { e.preventDefault(); cmp.acIndex = (cmp.acIndex + 1) % cmp.acItems.length; renderCompareAC(); return; }
                    if (e.key === 'ArrowUp') { e.preventDefault(); cmp.acIndex = (cmp.acIndex - 1 + cmp.acItems.length) % cmp.acItems.length; renderCompareAC(); return; }
                    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyCompareAC(cmp.acIndex); return; }
                    if (e.key === 'Escape') { e.preventDefault(); $('tcmp-ac')?.classList.remove('show'); return; }
                }
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                    e.preventDefault();
                    if (!cmp.running) sendComparePrompt();
                }
            });
            input.addEventListener('paste', async (e) => {
                const items = e.clipboardData?.items || [];
                for (const it of items) {
                    if (it.kind === 'file') {
                        const f = it.getAsFile();
                        if (f) {
                            e.preventDefault();
                            await uploadCompareFile(f);
                        }
                    }
                }
            });
        }

        // Code copy & image preview delegation inside both compare panes
        view.addEventListener('click', (e) => {
            const copyBtn = e.target.closest('.tchat-code-copy');
            if (copyBtn) {
                const pre = copyBtn.closest('.tchat-code-wrap')?.querySelector('pre');
                const code = pre?.querySelector('code');
                const text = code ? code.textContent : (pre?.textContent || '');
                navigator.clipboard?.writeText(text).then(() => {
                    copyBtn.style.color = '#34d399';
                    setTimeout(() => { copyBtn.style.color = ''; }, 1300);
                }).catch(() => {});
                return;
            }
            const img = e.target.closest('[data-preview-src]');
            if (img) { openLightbox(img.dataset.previewSrc, img.alt); return; }
            const chipBtn = e.target.closest('[data-cmp-prompt]');
            if (chipBtn && input) {
                input.value = chipBtn.dataset.cmpPrompt;
                input.dispatchEvent(new Event('input'));
                input.focus();
            }
        });
    }

    function syncArenaSplitUI() {
        const mode = state.arenaMode || 'compare';
        const isAnyOpen = Boolean(state.compareOpen || state.dialogueOpen || state.gameOpen);
        const btn = $('tchat-compare-toggle-btn');
        const split = $('tchat-arena-split');
        if (btn) {
            const labelMap = { compare: 'Compare', dialogue: 'Agent Chat', game: 'Game Arena' };
            const iconMap = { compare: COMPARE_ICON_SVG, dialogue: DIALOGUE_ICON_SVG, game: GAME_ICON_SVG };
            const titleMap = {
                compare: 'Compare 2 models side-by-side',
                dialogue: 'Agent Chat: two models discuss a topic',
                game: 'Game Arena: models play against each other',
            };
            btn.innerHTML = `${iconMap[mode] || COMPARE_ICON_SVG}<span>${labelMap[mode] || 'Compare'}</span>`;
            btn.title = titleMap[mode] || 'Compare';
            btn.classList.toggle('active', isAnyOpen);
        }
        if (split) {
            split.classList.toggle('active', isAnyOpen);
            split.dataset.mode = mode;
            split.querySelectorAll('[data-arena-opt]').forEach(opt => {
                opt.classList.toggle('selected', opt.dataset.arenaOpt === mode);
            });
        }
    }

    async function setArenaMode(mode, forceOpen = true) {
        if (!['compare', 'dialogue', 'game'].includes(mode)) return;
        state.arenaMode = mode;
        try { localStorage.setItem('tui-chat-arena-mode', mode); } catch (_) {}
        if (mode === 'compare') {
            await toggleCompareMode(forceOpen ? true : undefined);
        } else if (mode === 'dialogue') {
            await toggleDialogueMode(forceOpen ? true : undefined);
        } else {
            await toggleGameMode(forceOpen ? true : undefined);
        }
    }

    async function toggleCompareMode(force) {
        const next = typeof force === 'boolean' ? force : !state.compareOpen;
        state.compareOpen = next;
        if (next) {
            state.dialogueOpen = false;
            state.gameOpen = false;
            state.arenaMode = 'compare';
        }
        const mainCol = document.querySelector('.tchat-main');
        mainCol?.classList.toggle('compare-mode', next);
        mainCol?.classList.toggle('dialogue-mode', false);
        mainCol?.classList.toggle('game-mode', false);
        syncArenaSplitUI();
        if (next) {
            await ensureBootstrapLoaded();
            ensureCompareDefaultModels();
            renderCompareAll();
            setTimeout(() => $('tcmp-input')?.focus(), 40);
        }
    }

    function onCompareProjectChanged(newProj) {
        if (cmp.running) stopCompareRun();
        if (dlg.running) stopDialogueRun();
        if (game.running) stopGameRun();
        cleanupCompareBackendSession();
        cmp.compareId = '';
        cmp.winner = '';
        cmp.appliedSlot = '';
        cmp.canUndoApply = false;
        cmp.referencedFiles = [];
        cmp.attachments = [];
        cmp.slots.a = { status: 'idle', statusText: '', elapsedMs: 0, startedAtMs: 0, messages: [], diff: null };
        cmp.slots.b = { status: 'idle', statusText: '', elapsedMs: 0, startedAtMs: 0, messages: [], diff: null };
        if (state.compareOpen) renderCompareAll();
    }

    function cleanupCompareBackendSession() {
        if (!cmp.compareId || !state.project) return;
        const oldId = cmp.compareId;
        const oldProj = state.project;
        fetch(`/api/chat/compare/${encodeURIComponent(oldId)}/cleanup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ project: oldProj }),
        }).catch(() => {});
    }

    async function resetCompareRound() {
        if (cmp.running) await stopCompareRun();
        cleanupCompareBackendSession();
        cmp.compareId = '';
        cmp.winner = '';
        cmp.appliedSlot = '';
        cmp.canUndoApply = false;
        cmp.slots.a = { status: 'idle', statusText: '', elapsedMs: 0, startedAtMs: 0, messages: [], diff: null };
        cmp.slots.b = { status: 'idle', statusText: '', elapsedMs: 0, startedAtMs: 0, messages: [], diff: null };
        renderCompareAll();
    }

    function renderCompareHeader() {
        const tb = $('tcmp-toolbar');
        if (!tb) return;
        ensureCompareDefaultModels();
        const hasTurns = cmp.slots.a.messages.length > 0 || cmp.slots.b.messages.length > 0;
        const provA = providerForModelId(cmp.modelA);
        const provB = providerForModelId(cmp.modelB);
        tb.innerHTML = `
            <div class="tcmp-pickers">
                <button type="button" class="tcmp-model-btn" id="tcmp-model-a-btn" ${cmp.running ? 'disabled' : ''} title="${escHtml(cmp.modelA || 'Pick Model A')}">
                    <span class="tcmp-slot-tag a">A</span>
                    <span class="tcmp-model-ico">${providerIconHtml(provA)}</span>
                    <span class="tcmp-model-lbl">${escHtml(shortModelName(cmp.modelA))}</span>
                </button>
                <button type="button" class="tcmp-swap-btn" id="tcmp-swap-btn" ${cmp.running ? 'disabled' : ''} title="Swap Model A & Model B">${SWAP_ICON_SVG}</button>
                <button type="button" class="tcmp-model-btn" id="tcmp-model-b-btn" ${cmp.running ? 'disabled' : ''} title="${escHtml(cmp.modelB || 'Pick Model B')}">
                    <span class="tcmp-slot-tag b">B</span>
                    <span class="tcmp-model-ico">${providerIconHtml(provB)}</span>
                    <span class="tcmp-model-lbl">${escHtml(shortModelName(cmp.modelB))}</span>
                </button>
            </div>
            <div class="tcmp-controls">
                <div class="tcmp-seg" title="${hasTurns ? 'Start a New Round to switch modes' : 'Compare mode'}">
                    <button type="button" class="tcmp-seg-btn ${cmp.mode === 'read' ? 'active' : ''}" data-cmp-mode="read" ${hasTurns || cmp.running ? 'disabled' : ''}>Read-Only</button>
                    <button type="button" class="tcmp-seg-btn ${cmp.mode === 'sandbox' ? 'active' : ''}" data-cmp-mode="sandbox" ${hasTurns || cmp.running ? 'disabled' : ''}>Sandbox</button>
                </div>
                <select class="tcmp-effort-sel" id="tcmp-effort-sel" ${cmp.running ? 'disabled' : ''} title="Reasoning effort">
                    <option value="low" ${cmp.effort === 'low' ? 'selected' : ''}>Low</option>
                    <option value="medium" ${cmp.effort === 'medium' ? 'selected' : ''}>Medium</option>
                    <option value="high" ${cmp.effort === 'high' ? 'selected' : ''}>High</option>
                    <option value="xhigh" ${cmp.effort === 'xhigh' ? 'selected' : ''}>XHigh</option>
                </select>
                <button type="button" class="tcmp-new-btn" id="tcmp-reset-btn" title="Clear turns and start a fresh comparison">New Round</button>
            </div>
        `;
        tb.querySelector('#tcmp-model-a-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            openModelDropdown(e.currentTarget, 'compareA');
        });
        tb.querySelector('#tcmp-model-b-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            openModelDropdown(e.currentTarget, 'compareB');
        });
        tb.querySelector('#tcmp-swap-btn')?.addEventListener('click', () => {
            const tmp = cmp.modelA;
            cmp.modelA = cmp.modelB;
            cmp.modelB = tmp;
            try {
                localStorage.setItem('tui-chat-cmp-a', cmp.modelA);
                localStorage.setItem('tui-chat-cmp-b', cmp.modelB);
            } catch (_) {}
            renderCompareHeader();
            renderCompareSlotHead('a');
            renderCompareSlotHead('b');
        });
        tb.querySelectorAll('[data-cmp-mode]').forEach(btn => {
            btn.addEventListener('click', () => {
                if (hasTurns || cmp.running) return;
                cmp.mode = btn.dataset.cmpMode;
                renderCompareHeader();
                syncCompareFooter();
            });
        });
        tb.querySelector('#tcmp-effort-sel')?.addEventListener('change', (e) => {
            cmp.effort = e.target.value;
        });
        tb.querySelector('#tcmp-reset-btn')?.addEventListener('click', resetCompareRound);
        renderCompareSlotHead('a');
        renderCompareSlotHead('b');
    }

    function renderCompareSlotHead(slot) {
        const head = $(`tcmp-head-${slot}`);
        const col = $(`tcmp-col-${slot}`);
        if (!head || !col) return;
        const slotState = cmp.slots[slot];
        const model = slot === 'a' ? cmp.modelA : cmp.modelB;
        const prov = providerForModelId(model);
        const isWinner = cmp.winner === slot;
        col.classList.toggle('winner', isWinner);
        col.classList.toggle('running', slotState.status === 'running');

        const elapsedTxt = slotState.status === 'running' && slotState.startedAtMs
            ? formatLiveElapsed(Math.max(0, Date.now() - slotState.startedAtMs))
            : (slotState.elapsedMs > 0 ? formatLiveElapsed(slotState.elapsedMs) : '');
        const lastAssistant = [...slotState.messages].reverse().find(m => m.role === 'assistant');
        const toolCount = (lastAssistant?.tool_calls || []).length;
        const diff = slotState.diff;
        const hasDiff = Boolean(cmp.mode === 'sandbox' && diff && Number(diff.file_count) > 0);
        const stLabel = slotState.status === 'running'
            ? 'Running…'
            : (slotState.status === 'done'
                ? 'Done'
                : (slotState.status === 'error' ? 'Error' : (slotState.status === 'stopped' ? 'Stopped' : 'Ready')));

        head.innerHTML = `
            <span class="tcmp-slot-tag ${slot}">${slot.toUpperCase()}</span>
            <span class="tcmp-col-ico">${providerIconHtml(prov)}</span>
            <span class="tcmp-col-name" title="${escHtml(model)}">${escHtml(shortModelName(model))}</span>
            <span class="tcmp-col-status ${escHtml(slotState.status)}">${escHtml(stLabel)}</span>
            <span class="tcmp-col-elapsed" id="tcmp-elapsed-${slot}">${escHtml(elapsedTxt)}</span>
            ${toolCount ? `<span class="tcmp-col-tools">${toolCount} tool${toolCount === 1 ? '' : 's'}</span>` : ''}
            ${hasDiff ? `
                <button type="button" class="tcmp-diff-pill" data-cmp-diff="${slot}" title="Inspect unified diff from ${slot.toUpperCase()}">
                    ${diff.file_count}f <span class="tchat-cp-ins">+${diff.total_insertions}</span> <span class="tchat-cp-del">−${diff.total_deletions}</span>
                </button>
                <button type="button" class="tcmp-apply-btn ${cmp.appliedSlot === slot ? 'applied' : ''}" data-cmp-apply="${slot}" title="Apply ${slot.toUpperCase()}'s sandbox edits to workspace">
                    ${cmp.appliedSlot === slot ? 'Applied ✓' : `Apply ${slot.toUpperCase()}`}
                </button>` : ''}
            ${slotState.status === 'running' ? `
                <button type="button" class="tcmp-stop-slot-btn" data-cmp-stop="${slot}" title="Stop Model ${slot.toUpperCase()}">■</button>` : ''}
            ${slotState.messages.length ? `
                <button type="button" class="tcmp-win-btn ${isWinner ? 'active' : ''}" data-cmp-win="${slot}" title="Pick Model ${slot.toUpperCase()} as winner (${Number(cmp.wins[slot]) || 0} wins)">
                    ${STAR_WIN_SVG}<span>${Number(cmp.wins[slot]) || 0}</span>
                </button>` : ''}
        `;
        head.querySelector('[data-cmp-diff]')?.addEventListener('click', () => openCompareDiffModal(slot));
        head.querySelector('[data-cmp-apply]')?.addEventListener('click', () => applyCompareWinner(slot));
        head.querySelector('[data-cmp-stop]')?.addEventListener('click', () => stopCompareRun(slot));
        head.querySelector('[data-cmp-win]')?.addEventListener('click', () => pickCompareWinner(slot));
    }

    function pickCompareWinner(slot) {
        if (cmp.winner === slot) {
            cmp.wins[slot] = Math.max(0, (Number(cmp.wins[slot]) || 1) - 1);
            cmp.winner = '';
        } else {
            if (cmp.winner) cmp.wins[cmp.winner] = Math.max(0, (Number(cmp.wins[cmp.winner]) || 1) - 1);
            cmp.winner = slot;
            cmp.wins[slot] = (Number(cmp.wins[slot]) || 0) + 1;
            showChatToast(`Picked Model ${slot.toUpperCase()} (${shortModelName(slot === 'a' ? cmp.modelA : cmp.modelB)}) as winner!`);
        }
        try { localStorage.setItem('tui-chat-cmp-wins', JSON.stringify(cmp.wins)); } catch (_) {}
        const roundNum = Math.max(1, cmp.slots.a.messages.filter(m => m.role === 'user').length);
        const roundKey = `${cmp.compareId || 'cmp'}:r${roundNum}`;
        fetch('/api/chat/compare/winner', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                project: state.project || '',
                compare_id: cmp.compareId || '',
                round_key: roundKey,
                model_a: cmp.modelA,
                model_b: cmp.modelB,
                winner_slot: cmp.winner,
            }),
        }).catch(() => {});
        renderCompareSlotHead('a');
        renderCompareSlotHead('b');
    }

    function renderCompareSlotBody(slot, scrollBottom = true) {
        const body = $(`tcmp-body-${slot}`);
        if (!body) return;
        const slotState = cmp.slots[slot];
        const msgs = slotState.messages || [];
        if (!msgs.length) {
            const starters = slot === 'a'
                ? ['Explain the architecture and key entry points of this project', 'Review recent files for potential bugs or edge cases', 'Suggest 3 high-impact performance or UX improvements']
                : ['Write a quick summary of what the main modules do', 'Find any error-handling gaps or race conditions', 'Propose a clean refactor for the most complex file'];
            body.innerHTML = `
                <div class="tcmp-empty">
                    <div class="tcmp-empty-badge">Model ${slot.toUpperCase()}</div>
                    <p>Send any prompt below to run both models simultaneously and compare speed, tool usage, and output quality.</p>
                    <div class="tcmp-starters">
                        ${starters.map(s => `<button type="button" class="tcmp-starter-chip" data-cmp-prompt="${escHtml(s)}">${escHtml(s)}</button>`).join('')}
                    </div>
                </div>`;
            return;
        }

        const openToolIds = new Set();
        body.querySelectorAll('details.tchat-tool-card[open][data-tc-id]').forEach(d => {
            if (d.dataset.tcId) openToolIds.add(d.dataset.tcId);
        });
        const nearBottom = (body.scrollHeight - body.scrollTop - body.clientHeight) < 120;

        body.innerHTML = msgs.map(m => {
            if (m.role === 'user') {
                const chipParts = [];
                (m.attachments || []).forEach(a => {
                    if (a.type === 'image' && imageSrcFromAtt(a)) {
                        const src = imageSrcFromAtt(a);
                        chipParts.push(`<img class="tchat-msg-img" src="${escHtml(src)}" alt="${escHtml(a.name || 'image')}" data-preview-src="${escHtml(src)}" />`);
                    } else {
                        chipParts.push(`<span class="tchat-chip file">${escHtml(a.name || 'file')}</span>`);
                    }
                });
                return `
                    <div class="tcmp-turn-user">
                        ${chipParts.length ? `<div class="tchat-chips" style="justify-content:flex-end;">${chipParts.join('')}</div>` : ''}
                        ${m.content ? `<div class="tcmp-user-bubble">${escHtml(m.content)}</div>` : ''}
                    </div>`;
            }
            const isMsgRunning = Boolean(slotState.status === 'running' && m.in_progress);
            const innerHtml = renderAssistantBodyHtml(m, isMsgRunning);
            const statusHtml = isMsgRunning && m.status_text ? `<div class="tchat-status-line">${escHtml(m.status_text)}</div>` : '';
            const errHtml = m.error ? `<div class="tchat-error-box">${escHtml(m.error)}</div>` : '';
            return `
                <div class="tcmp-turn-assistant">
                    <div class="tchat-msg-bubble tchat-timeline">${innerHtml}${statusHtml}${errHtml}</div>
                </div>`;
        }).join('');

        if (openToolIds.size) {
            body.querySelectorAll('details.tchat-tool-card[data-tc-id]').forEach(d => {
                if (openToolIds.has(d.dataset.tcId)) d.open = true;
            });
        }
        if (scrollBottom && nearBottom) {
            body.scrollTop = body.scrollHeight;
        }
    }

    function scheduleCompareSlotRender(slot) {
        if (cmp.rafBySlot[slot]) return;
        cmp.rafBySlot[slot] = requestAnimationFrame(() => {
            cmp.rafBySlot[slot] = null;
            renderCompareSlotBody(slot, true);
            renderCompareSlotHead(slot);
        });
    }

    function syncCompareFooter() {
        const hint = $('tcmp-mode-hint');
        if (hint) {
            hint.textContent = cmp.mode === 'sandbox'
                ? 'Sandbox · Isolated copies for A & B (real edits + diff)'
                : 'Read-Only · Both inspect live workspace simultaneously';
        }
        const sendBtn = $('tcmp-send-btn');
        if (sendBtn) {
            sendBtn.classList.toggle('stop', cmp.running);
            sendBtn.title = cmp.running ? 'Stop both models' : 'Send to both models (Enter)';
            sendBtn.innerHTML = cmp.running
                ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>'
                : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
        }
        const undoBtn = $('tcmp-undo-apply-btn');
        if (undoBtn) undoBtn.hidden = !cmp.canUndoApply;
    }

    function renderCompareChips() {
        const el = $('tcmp-chips');
        if (!el) return;
        const parts = [];
        cmp.referencedFiles.forEach((f, i) => {
            parts.push(`<span class="tchat-chip file">@${escHtml(f)} <button type="button" data-cmp-rm-f="${i}">×</button></span>`);
        });
        cmp.attachments.forEach((a, i) => {
            parts.push(`<span class="tchat-chip">${escHtml(a.name || 'file')} <button type="button" data-cmp-rm-a="${i}">×</button></span>`);
        });
        el.innerHTML = parts.join('');
        el.querySelectorAll('[data-cmp-rm-f]').forEach(b => b.onclick = () => { cmp.referencedFiles.splice(Number(b.dataset.cmpRmF), 1); renderCompareChips(); });
        el.querySelectorAll('[data-cmp-rm-a]').forEach(b => b.onclick = () => { cmp.attachments.splice(Number(b.dataset.cmpRmA), 1); renderCompareChips(); });
    }

    function renderCompareAll() {
        renderCompareHeader();
        renderCompareSlotBody('a', true);
        renderCompareSlotBody('b', true);
        renderCompareChips();
        syncCompareFooter();
    }

    function ensureCompareTimer() {
        if (cmp.timerId) return;
        cmp.timerId = setInterval(() => {
            if (!cmp.running) {
                clearInterval(cmp.timerId);
                cmp.timerId = null;
                return;
            }
            for (const s of ['a', 'b']) {
                const slotState = cmp.slots[s];
                if (slotState.status === 'running' && slotState.startedAtMs) {
                    const el = $(`tcmp-elapsed-${s}`);
                    if (el) el.textContent = formatLiveElapsed(Math.max(0, Date.now() - slotState.startedAtMs));
                }
            }
        }, 100);
    }

    async function uploadCompareFile(file) {
        const fd = new FormData();
        fd.append('file', file);
        try {
            const res = await fetch('/api/chat/uploads', { method: 'POST', body: fd });
            const data = await res.json();
            if (!res.ok || !data.attachment) throw new Error(data.error || 'Upload failed');
            cmp.attachments.push(data.attachment);
            renderCompareChips();
        } catch (err) {
            showChatToast(err.message || 'Upload failed');
        }
    }

    let cmpAcTimer = null;
    function updateCompareAC() {
        const input = $('tcmp-input');
        const ac = $('tcmp-ac');
        if (!input || !ac || !state.project) return;
        const pos = input.selectionStart || 0;
        const before = input.value.slice(0, pos);
        const match = before.match(/(?:^|\s)@([^\s]*)$/);
        if (!match) { ac.classList.remove('show'); cmp.acItems = []; return; }
        const query = match[1] || '';
        const start = pos - 1 - query.length;
        clearTimeout(cmpAcTimer);
        cmpAcTimer = setTimeout(async () => {
            try {
                const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/files?q=${encodeURIComponent(query)}`);
                if (!res.ok) return;
                const data = await res.json();
                cmp.acItems = (data.files || []).slice(0, 14).map(f => ({ label: f.path, value: f.path, start, end: pos }));
                cmp.acIndex = 0;
                renderCompareAC();
            } catch (_) {}
        }, 90);
    }

    function renderCompareAC() {
        const ac = $('tcmp-ac');
        if (!ac) return;
        if (!cmp.acItems.length) { ac.classList.remove('show'); return; }
        ac.innerHTML = cmp.acItems.map((it, i) => `
            <div class="tchat-ac-item ${i === cmp.acIndex ? 'active' : ''}" data-cmp-ac-idx="${i}">
                <span>${escHtml(it.label)}</span>
            </div>`).join('');
        ac.classList.add('show');
        ac.querySelectorAll('[data-cmp-ac-idx]').forEach(el => {
            el.onmousedown = (e) => { e.preventDefault(); applyCompareAC(Number(el.dataset.cmpAcIdx)); };
        });
    }

    function applyCompareAC(idx) {
        const item = cmp.acItems[idx];
        const input = $('tcmp-input');
        const ac = $('tcmp-ac');
        if (!item || !input) return;
        if (!cmp.referencedFiles.includes(item.value)) cmp.referencedFiles.push(item.value);
        input.value = input.value.slice(0, item.start) + input.value.slice(item.end);
        input.selectionStart = input.selectionEnd = item.start;
        ac?.classList.remove('show');
        cmp.acItems = [];
        renderCompareChips();
        input.focus();
    }

    async function sendComparePrompt() {
        if (!state.project || cmp.running) return;
        ensureCompareDefaultModels();
        const input = $('tcmp-input');
        const text = (input?.value || '').trim();
        if (!text && !cmp.attachments.length && !cmp.referencedFiles.length) return;
        if (!cmp.modelA || !cmp.modelB) {
            showChatToast('Select both Model A and Model B first');
            return;
        }

        if (!cmp.compareId) cmp.compareId = `cmp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        cmp.winner = '';

        const attsToSend = [...cmp.attachments];
        const filesToSend = [...cmp.referencedFiles];
        const userChips = [
            ...attsToSend.map(a => ({ name: a.name, type: a.type, url: a.url })),
            ...filesToSend.map(f => ({ name: `@${f}`, type: 'text' })),
        ];

        const nowMs = Date.now();
        for (const s of ['a', 'b']) {
            const slotState = cmp.slots[s];
            slotState.status = 'running';
            slotState.statusText = cmp.mode === 'sandbox' ? 'Preparing sandbox…' : 'Starting…';
            slotState.startedAtMs = nowMs;
            slotState.elapsedMs = 0;
            slotState.messages.push({ id: `cu_${s}_${nowMs}`, role: 'user', content: text, attachments: userChips });
            slotState.messages.push({
                id: `ca_${s}_${nowMs}`,
                role: 'assistant',
                content: '',
                tool_calls: [],
                segments: [],
                in_progress: true,
                status_text: slotState.statusText,
            });
        }

        if (input) {
            input.value = '';
            input.style.height = 'auto';
        }
        cmp.attachments = [];
        cmp.referencedFiles = [];
        cmp.running = true;
        cmp.abortController = new AbortController();
        ensureCompareTimer();
        renderCompareAll();

        try {
            const resp = await fetch('/api/chat/compare/stream', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: cmp.abortController.signal,
                body: JSON.stringify({
                    project: state.project,
                    compare_id: cmp.compareId,
                    message: text,
                    model_a: cmp.modelA,
                    model_b: cmp.modelB,
                    mode: cmp.mode,
                    effort: cmp.effort,
                    codexAccountId: getSelectedCodexAccount(),
                    attachments: attsToSend,
                    referenced_files: filesToSend,
                }),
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
                    handleCompareStreamEvent(evt, data);
                }
            }
        } catch (err) {
            if (err.name !== 'AbortError') {
                for (const s of ['a', 'b']) {
                    const slotState = cmp.slots[s];
                    if (slotState.status === 'running') {
                        slotState.status = 'error';
                        const msg = slotState.messages[slotState.messages.length - 1];
                        if (msg && msg.role === 'assistant') {
                            msg.in_progress = false;
                            msg.error = err.message || String(err);
                        }
                    }
                }
                showChatToast(err.message || 'Compare failed');
            }
        } finally {
            cmp.running = false;
            for (const s of ['a', 'b']) {
                const slotState = cmp.slots[s];
                if (slotState.status === 'running') slotState.status = 'stopped';
                const last = slotState.messages[slotState.messages.length - 1];
                if (last && last.role === 'assistant' && last.in_progress) last.in_progress = false;
            }
            renderCompareAll();
        }
    }

    function handleCompareStreamEvent(evt, data) {
        if (evt === 'compare_meta') {
            cmp.runId = data.run_id || cmp.runId;
            cmp.compareId = data.compare_id || cmp.compareId;
            return;
        }
        const slot = data?.slot;
        if (slot !== 'a' && slot !== 'b') return;
        const slotState = cmp.slots[slot];
        const live = slotState.messages[slotState.messages.length - 1];
        if (!live || live.role !== 'assistant') return;

        if (evt === 'slot_status') {
            live.status_text = data.text || '';
            slotState.statusText = live.status_text;
            scheduleCompareSlotRender(slot);
        } else if (evt === 'slot_token') {
            const txt = data.text || '';
            live.status_text = '';
            live.content += txt;
            ensureSegText(live, txt);
            scheduleCompareSlotRender(slot);
        } else if (evt === 'slot_tool_start' || evt === 'slot_tool_result') {
            const tc = data.tool_call;
            if (tc) {
                const idx = live.tool_calls.findIndex(t => t.id === tc.id);
                if (idx >= 0) live.tool_calls[idx] = tc;
                else live.tool_calls.push(tc);
                ensureSegTool(live, tc.id);
            }
            scheduleCompareSlotRender(slot);
        } else if (evt === 'slot_done') {
            live.in_progress = false;
            if (data.assistant) Object.assign(live, data.assistant);
            slotState.elapsedMs = Number(data.elapsed_ms) || (slotState.startedAtMs ? Date.now() - slotState.startedAtMs : 0);
            slotState.status = data.stopped ? 'stopped' : 'done';
            if (data.diff) slotState.diff = data.diff;
            renderCompareSlotBody(slot, true);
            renderCompareSlotHead(slot);
        } else if (evt === 'slot_error') {
            live.in_progress = false;
            live.error = data.message || 'Model error';
            slotState.elapsedMs = Number(data.elapsed_ms) || (slotState.startedAtMs ? Date.now() - slotState.startedAtMs : 0);
            slotState.status = 'error';
            renderCompareSlotBody(slot, true);
            renderCompareSlotHead(slot);
        }
    }

    async function stopCompareRun(onlySlot = '') {
        if (!cmp.runId) {
            try { cmp.abortController?.abort(); } catch (_) {}
            return;
        }
        try {
            await fetch('/api/chat/compare/stop', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ run_id: cmp.runId, slot: onlySlot }),
            });
        } catch (_) {}
        if (!onlySlot) {
            try { cmp.abortController?.abort(); } catch (_) {}
        }
    }

    async function openCompareDiffModal(slot) {
        if (!cmp.compareId || !state.project) return;
        let modal = $('tchat-cp-diff-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'tchat-cp-diff-modal';
            modal.className = 'tchat-cp-modal';
            modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.remove('show'); });
            document.body.appendChild(modal);
        }
        modal.innerHTML = `<div class="tchat-cp-dialog"><div class="tchat-cp-modal-head"><div class="tchat-cp-modal-title">Loading Model ${slot.toUpperCase()} diff…</div><button type="button" class="tbr-icon-btn" id="tchat-cp-close">×</button></div></div>`;
        modal.querySelector('#tchat-cp-close').onclick = () => modal.classList.remove('show');
        modal.classList.add('show');

        try {
            const res = await fetch(
                `/api/chat/compare/${encodeURIComponent(cmp.compareId)}/diff?project=${encodeURIComponent(state.project)}&slot=${encodeURIComponent(slot)}`,
                { cache: 'no-store' }
            );
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not load compare diff');

            let selectedIdx = 0;
            const paint = () => {
                const files = data.files || [];
                const active = files[selectedIdx] || null;
                const modelLabel = shortModelName(slot === 'a' ? cmp.modelA : cmp.modelB);
                modal.innerHTML = `
                    <div class="tchat-cp-dialog">
                        <div class="tchat-cp-modal-head">
                            <div class="tchat-cp-modal-title">
                                <span>Model ${slot.toUpperCase()} (${escHtml(modelLabel)}) · ${files.length} file${files.length === 1 ? '' : 's'}</span>
                                <span class="tchat-cp-ins">+${Number(data.total_insertions) || 0}</span>
                                <span class="tchat-cp-del">−${Number(data.total_deletions) || 0}</span>
                            </div>
                            <div class="tchat-cp-actions">
                                <button type="button" class="tchat-cp-btn redo" id="tcmp-modal-apply-btn">Apply ${slot.toUpperCase()} to Workspace</button>
                                <button type="button" class="tbr-icon-btn" id="tchat-cp-close" aria-label="Close">×</button>
                            </div>
                        </div>
                        <div class="tchat-cp-modal-body">
                            <div class="tchat-cp-filelist">
                                ${files.map((f, i) => {
                                    const badge = f.status === 'added' ? 'A' : (f.status === 'deleted' ? 'D' : 'M');
                                    return `
                                        <button type="button" class="tchat-cp-file ${i === selectedIdx ? 'active' : ''}" data-cp-fidx="${i}" title="${escHtml(f.path)}">
                                            <span class="tchat-cp-status ${escHtml(f.status)}">${badge}</span>
                                            <span class="tchat-cp-fpath">${escHtml(f.path)}</span>
                                            <span class="tchat-cp-fstats">
                                                ${f.insertions ? `<span class="tchat-cp-ins">+${f.insertions}</span>` : ''}
                                                ${f.deletions ? `<span class="tchat-cp-del">−${f.deletions}</span>` : ''}
                                            </span>
                                        </button>`;
                                }).join('')}
                            </div>
                            <div class="tchat-cp-diffview">
                                ${active ? `
                                    <div class="tchat-cp-diffhead"><span>${escHtml(active.path)}</span></div>
                                    <div class="tchat-cp-diffcode">${renderUnifiedDiffLines(active.diff, active.binary, active.status)}</div>
                                ` : '<div class="tchat-dline meta" style="padding:16px;">No files changed.</div>'}
                            </div>
                        </div>
                    </div>`;
                modal.querySelector('#tchat-cp-close').onclick = () => modal.classList.remove('show');
                modal.querySelectorAll('[data-cp-fidx]').forEach(btn => {
                    btn.onclick = () => { selectedIdx = Number(btn.dataset.cpFidx); paint(); };
                });
                modal.querySelector('#tcmp-modal-apply-btn')?.addEventListener('click', async () => {
                    modal.classList.remove('show');
                    await applyCompareWinner(slot);
                });
            };
            paint();
        } catch (err) {
            modal.innerHTML = `<div class="tchat-cp-dialog" style="height:auto;max-width:440px;padding:18px;"><div style="color:#fca5a5;margin-bottom:12px;">${escHtml(err.message || 'Could not load diff')}</div><button type="button" class="tchat-cp-btn" id="tchat-cp-close">Close</button></div>`;
            modal.querySelector('#tchat-cp-close').onclick = () => modal.classList.remove('show');
        }
    }

    async function applyCompareWinner(slot) {
        if (!cmp.compareId || !state.project) return;
        const diff = cmp.slots[slot]?.diff;
        const count = Number(diff?.file_count || 0);
        const modelName = shortModelName(slot === 'a' ? cmp.modelA : cmp.modelB);
        const ok = await showConfirmDialog(
            `Apply Model ${slot.toUpperCase()} Changes`,
            `Apply ${count} file change${count === 1 ? '' : 's'} from Model ${slot.toUpperCase()} (${modelName}) into your live "${state.project}" workspace? You can undo this afterward.`,
            `Apply ${slot.toUpperCase()}`,
            'Cancel'
        );
        if (!ok) return;
        try {
            const res = await fetch(`/api/chat/compare/${encodeURIComponent(cmp.compareId)}/apply`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ project: state.project, slot }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not apply changes');
            cmp.appliedSlot = slot;
            cmp.canUndoApply = Boolean(data.can_undo);
            renderCompareSlotHead('a');
            renderCompareSlotHead('b');
            syncCompareFooter();
            showChatToast(`Applied ${(data.applied || 0) + (data.removed || 0)} file(s) from Model ${slot.toUpperCase()}`);
        } catch (err) {
            showChatToast(err.message || 'Could not apply changes');
        }
    }

    async function undoCompareApply() {
        if (!cmp.compareId || !state.project) return;
        try {
            const res = await fetch(`/api/chat/compare/${encodeURIComponent(cmp.compareId)}/undo-apply`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ project: state.project }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not undo apply');
            cmp.appliedSlot = '';
            cmp.canUndoApply = false;
            renderCompareSlotHead('a');
            renderCompareSlotHead('b');
            syncCompareFooter();
            showChatToast(`Reverted applied changes (${data.restored || 0} restored, ${data.removed || 0} removed)`);
        } catch (err) {
            showChatToast(err.message || 'Could not undo apply');
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindEvents);
    } else {
        bindEvents();
    }

    // ------------------------------------------------------------------
    // Pinned / Saved Messages & Code Snippets ("Snippets from AI")
    // ------------------------------------------------------------------

    function findSavedCodeItem(codeText, lang) {
        const cleanLang = (lang && lang !== 'code') ? String(lang) : '';
        const body = String(codeText || '');
        return (state.savedItemsCache || []).find(
            it => it && it.kind === 'code' && String(it.lang || '') === cleanLang && String(it.content || '') === body
        ) || null;
    }

    function syncPinnedCodeBlocksDom() {
        const msgEl = $('tchat-messages');
        if (!msgEl) return;
        msgEl.querySelectorAll('.tchat-code-wrap').forEach(wrap => {
            const pre = wrap.querySelector('pre');
            const code = pre?.querySelector('code');
            const text = code ? code.textContent : (pre?.textContent || '');
            const lang = wrap.querySelector('.tchat-code-head > span')?.textContent?.trim() || 'code';
            const pinned = Boolean(findSavedCodeItem(text, lang));
            wrap.classList.toggle('is-pinned', pinned);
            const btn = wrap.querySelector('.tchat-code-pin');
            if (btn) {
                btn.classList.toggle('pinned', pinned);
                btn.innerHTML = pinned ? PIN_FILLED_SVG : PIN_ICON_SVG;
                btn.title = pinned ? 'Remove code snippet from Saved Items' : 'Save code snippet';
                btn.setAttribute('aria-label', btn.title);
            }
        });
    }

    function renderContextNoticeHtml(m, chatIsRunning) {
        const cn = m?.context_notice;
        if (!cn || typeof cn !== 'object') return '';
        const isInterrupted = cn.status === 'recovered_interrupted';
        const cls = isInterrupted ? 'info' : 'warn';
        const label = String(cn.label || 'Session context was re-seeded');
        const detail = String(cn.detail || label);
        const actions = !chatIsRunning && !m.in_progress && m.id ? `
            <span class="tchat-ctx-notice-acts">
                <button type="button" class="tchat-ctx-notice-btn" data-ctx-retry-reseed="${escHtml(m.id)}" title="Reset session and regenerate this reply with full conversation history">Retry w/ Full History</button>
                <button type="button" class="tchat-ctx-notice-btn" data-ctx-summ="${escHtml(m.id)}" title="Summarize conversation into a compact briefing">Summarize</button>
            </span>` : '';
        return `
            <div class="tchat-ctx-notice ${cls}" title="${escHtml(detail)}">
                <span class="tchat-ctx-notice-dot" aria-hidden="true"></span>
                <span class="tchat-ctx-notice-txt">${escHtml(label)}</span>
                ${actions}
            </div>`;
    }

    function syncSavedButtonBadge() {
        const badge = $('tchat-saved-count');
        const n = Number(state.savedItemsCount) || 0;
        if (!badge) return;
        badge.hidden = n <= 0;
        badge.textContent = String(n);
    }

    async function refreshSavedItemsCount(projName = state.project) {
        if (!projName) {
            state.savedItemsCount = 0;
            state.savedItemsCache = [];
            syncSavedButtonBadge();
            syncPinnedCodeBlocksDom();
            return;
        }
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(projName)}/saved?scope=project`, { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            if (state.project !== projName) return;
            state.savedItemsCache = Array.isArray(data.items) ? data.items : [];
            state.savedItemsCount = Number(data.project_count ?? state.savedItemsCache.length) || 0;
            syncSavedButtonBadge();
            syncPinnedCodeBlocksDom();
        } catch (_) {}
    }

    async function togglePinMessage(msg) {
        if (!state.project || !state.activeChat || !msg || !msg.id) return;
        const proj = state.project;
        const chatId = state.activeChat.id;
        if (msg.pinned) {
            try {
                if (!state.savedItemsCache.length) await refreshSavedItemsCount(proj);
                const match = state.savedItemsCache.find(
                    it => it.kind === 'message' && it.chat_id === chatId && it.message_id === msg.id
                );
                if (match) {
                    const res = await fetch(
                        `/api/chat/projects/${encodeURIComponent(proj)}/saved/${encodeURIComponent(match.id)}`,
                        { method: 'DELETE' }
                    );
                    if (res.ok) {
                        const data = await res.json().catch(() => ({}));
                        state.savedItemsCount = Number(data.project_count ?? Math.max(0, state.savedItemsCount - 1));
                        state.savedItemsCache = state.savedItemsCache.filter(it => it.id !== match.id);
                    }
                } else {
                    await fetch(`/api/chat/projects/${encodeURIComponent(proj)}/threads/${encodeURIComponent(chatId)}`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ edit_message: { id: msg.id, content: msg.content || '' } }),
                    }).catch(() => {});
                }
                msg.pinned = false;
                syncSavedButtonBadge();
                renderActiveChat(false);
                showChatToast('Removed from Saved Items');
            } catch (err) {
                showChatToast(err.message || 'Could not unpin message');
            }
            return;
        }

        const content = String(msg.content || '').trim();
        if (!content) {
            showChatToast('Message has no text to save');
            return;
        }
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(proj)}/saved`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    kind: 'message',
                    chat_id: chatId,
                    chat_title: state.activeChat.title || 'New chat',
                    message_id: msg.id,
                    role: msg.role || 'assistant',
                    model: msg.model || state.activeChat.model || '',
                    provider: msg.provider || providerForModelId(msg.model || state.activeChat.model || ''),
                    content,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not save message');
            msg.pinned = true;
            if (data.item && !state.savedItemsCache.some(it => it.id === data.item.id)) {
                state.savedItemsCache.unshift(data.item);
            }
            state.savedItemsCount = Number(data.project_count ?? state.savedItemsCache.length) || 0;
            syncSavedButtonBadge();
            renderActiveChat(false);
            showChatToast(data.already_saved ? 'Already in Saved Items' : 'Pinned message to Saved Items');
        } catch (err) {
            showChatToast(err.message || 'Could not save message');
        }
    }

    async function saveCodeSnippetItem(codeText, lang, msgId, btn) {
        if (!state.project || !String(codeText || '').trim()) return;
        const existing = findSavedCodeItem(codeText, lang);
        if (existing) {
            try {
                const res = await fetch(
                    `/api/chat/projects/${encodeURIComponent(state.project)}/saved/${encodeURIComponent(existing.id)}`,
                    { method: 'DELETE' }
                );
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || 'Could not remove code snippet');
                state.savedItemsCache = state.savedItemsCache.filter(it => it.id !== existing.id);
                state.savedItemsCount = Number(data.project_count ?? state.savedItemsCache.length) || 0;
                syncSavedButtonBadge();
                syncPinnedCodeBlocksDom();
                showChatToast('Removed code snippet from Saved Items');
            } catch (err) {
                showChatToast(err.message || 'Could not remove code snippet');
            }
            return;
        }
        const msg = msgId && state.activeChat
            ? (state.activeChat.messages || []).find(m => m.id === msgId)
            : null;
        try {
            const res = await fetch(`/api/chat/projects/${encodeURIComponent(state.project)}/saved`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    kind: 'code',
                    lang: lang === 'code' ? '' : lang,
                    chat_id: state.activeChat?.id || '',
                    chat_title: state.activeChat?.title || 'Code snippet',
                    message_id: msgId || '',
                    role: msg?.role || 'assistant',
                    model: msg?.model || state.activeChat?.model || '',
                    provider: msg?.provider || providerForModelId(msg?.model || state.activeChat?.model || ''),
                    content: codeText,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not save code snippet');
            if (data.item && !state.savedItemsCache.some(it => it.id === data.item.id)) {
                state.savedItemsCache.unshift(data.item);
            }
            state.savedItemsCount = Number(data.project_count ?? state.savedItemsCache.length) || 0;
            syncSavedButtonBadge();
            syncPinnedCodeBlocksDom();
            showChatToast(data.already_saved ? 'Code snippet already saved' : 'Saved code snippet');
        } catch (err) {
            showChatToast(err.message || 'Could not save code snippet');
        }
    }

    async function jumpToSavedSource(item) {
        if (!item?.project || !item?.chat_id) return;
        $('tchat-saved-modal')?.classList.remove('show');
        await jumpToRunningChat(item.project, item.chat_id);
        if (!item.message_id) return;
        const deadline = Date.now() + 2600;
        const tryScroll = () => {
            if (state.activeChat?.id === item.chat_id) {
                const target = document.querySelector(`.tchat-msg[data-msg-id="${CSS.escape(item.message_id)}"]`);
                if (target) {
                    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    target.classList.remove('tchat-msg-highlight');
                    void target.offsetWidth;
                    target.classList.add('tchat-msg-highlight');
                    setTimeout(() => target.classList.remove('tchat-msg-highlight'), 1900);
                    return;
                }
            }
            if (Date.now() < deadline) {
                setTimeout(tryScroll, 80);
            } else if (state.activeChat?.id !== item.chat_id) {
                showChatToast('Original chat thread could not be opened');
            }
        };
        setTimeout(tryScroll, 60);
    }

    async function openSavedItemsModal() {
        if (!state.project) {
            showChatToast('Select a workspace first');
            return;
        }
        let modal = $('tchat-saved-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'tchat-saved-modal';
            modal.className = 'tchat-cp-modal';
            modal.addEventListener('click', (e) => {
                if (e.target === modal) modal.classList.remove('show');
            });
            document.body.appendChild(modal);
        }

        let scope = 'project'; // 'project' | 'all'
        let kindFilter = 'all'; // 'all' | 'message' | 'code'
        let search = '';
        let items = [];
        let selectedId = '';
        let editingMeta = false;
        let loading = true;

        const fetchItems = async () => {
            loading = true;
            paint();
            try {
                const qs = new URLSearchParams({ scope, kind: kindFilter });
                if (search.trim()) qs.set('q', search.trim());
                const res = await fetch(
                    `/api/chat/projects/${encodeURIComponent(state.project)}/saved?${qs.toString()}`,
                    { cache: 'no-store' }
                );
                const data = await res.json();
                items = Array.isArray(data.items) ? data.items : [];
                if (typeof data.project_count === 'number') {
                    state.savedItemsCount = data.project_count;
                    syncSavedButtonBadge();
                }
                if (items.length && !items.some(it => it.id === selectedId)) {
                    selectedId = items[0].id;
                    editingMeta = false;
                } else if (!items.length) {
                    selectedId = '';
                }
            } catch (_) {
                items = [];
            } finally {
                loading = false;
                paint();
            }
        };

        const paint = () => {
            const active = items.find(it => it.id === selectedId) || null;
            const listHtml = loading
                ? `<div class="tchat-saved-empty">Loading saved items…</div>`
                : (items.length
                    ? items.map(it => {
                        const isCode = it.kind === 'code';
                        const badge = isCode ? (it.lang || 'code').toUpperCase() : 'REPLY';
                        const tagsHtml = (it.tags || []).slice(0, 3).map(t => `<span class="tchat-saved-tag">#${escHtml(t)}</span>`).join('');
                        return `
                            <button type="button" class="tchat-saved-item ${it.id === selectedId ? 'active' : ''}" data-sav-id="${escHtml(it.id)}">
                                <div class="tchat-saved-item-top">
                                    <span class="tchat-saved-kind ${isCode ? 'code' : 'msg'}">${escHtml(badge)}</span>
                                    <span class="tchat-saved-item-title">${escHtml(it.title || 'Saved item')}</span>
                                </div>
                                <div class="tchat-saved-item-meta">
                                    ${scope === 'all' ? `<span class="tchat-saved-ws">${escHtml(it.project)}</span>` : ''}
                                    <span>${escHtml(it.chat_title || 'Chat')}</span>
                                    <span class="tchat-saved-time">${escHtml(formatTime(it.created_at))}</span>
                                </div>
                                ${tagsHtml ? `<div class="tchat-saved-tags">${tagsHtml}</div>` : ''}
                            </button>`;
                    }).join('')
                    : `<div class="tchat-saved-empty">${search.trim() ? 'No matching saved items.' : 'No saved messages or code snippets yet.<br/>Click the bookmark icon on any AI reply or code block.'}</div>`);

            const previewBodyHtml = active
                ? (active.kind === 'code'
                    ? renderMarkdown('```' + (active.lang || '') + '\n' + (active.content || '') + '\n```')
                    : renderMarkdown(active.content || ''))
                : '';

            const editFormHtml = (active && editingMeta) ? `
                <form class="tchat-saved-edit-form" id="tchat-saved-edit-form">
                    <input type="text" class="tchat-saved-edit-inp" id="tchat-saved-edit-title" value="${escHtml(active.title || '')}" placeholder="Title…" maxlength="90" required />
                    <input type="text" class="tchat-saved-edit-inp" id="tchat-saved-edit-tags" value="${escHtml((active.tags || []).join(', '))}" placeholder="Tags (comma separated, e.g. sql, auth, fix)" />
                    <div class="tchat-saved-edit-btns">
                        <button type="button" class="tchat-edit-btn" id="tchat-saved-edit-cancel">Cancel</button>
                        <button type="submit" class="tchat-edit-btn primary">Save</button>
                    </div>
                </form>` : '';

            modal.innerHTML = `
                <div class="tchat-cp-dialog tchat-saved-dialog" role="dialog" aria-label="Saved Messages &amp; Code Snippets">
                    <div class="tchat-cp-modal-head">
                        <div class="tchat-cp-modal-title">
                            <span class="tchat-saved-head-ico">${PIN_FILLED_SVG}</span>
                            <span>Saved from AI</span>
                            <div class="tcmp-seg" style="margin-left:8px;">
                                <button type="button" class="tcmp-seg-btn ${scope === 'project' ? 'active' : ''}" data-sav-scope="project">This Workspace</button>
                                <button type="button" class="tcmp-seg-btn ${scope === 'all' ? 'active' : ''}" data-sav-scope="all">All</button>
                            </div>
                        </div>
                        <button type="button" class="tbr-icon-btn" id="tchat-saved-close" aria-label="Close">×</button>
                    </div>
                    <div class="tchat-cp-modal-body">
                        <div class="tchat-cp-filelist tchat-saved-sidebar">
                            <div class="tchat-saved-controls">
                                <input type="text" class="tchat-saved-search" id="tchat-saved-search" value="${escHtml(search)}" placeholder="Search saved replies, code, #tags…" autocomplete="off" />
                                <div class="tchat-saved-kind-pills">
                                    <button type="button" class="tchat-saved-kpill ${kindFilter === 'all' ? 'active' : ''}" data-sav-kind="all">All</button>
                                    <button type="button" class="tchat-saved-kpill ${kindFilter === 'message' ? 'active' : ''}" data-sav-kind="message">Replies</button>
                                    <button type="button" class="tchat-saved-kpill ${kindFilter === 'code' ? 'active' : ''}" data-sav-kind="code">Code</button>
                                </div>
                            </div>
                            <div class="tchat-saved-list">${listHtml}</div>
                        </div>
                        <div class="tchat-cp-diffview tchat-saved-preview">
                            ${active ? `
                                <div class="tchat-cp-diffhead tchat-saved-phead">
                                    <div class="tchat-saved-phead-info">
                                        <strong title="${escHtml(active.title || '')}">${escHtml(active.title || 'Saved item')}</strong>
                                        <span>${escHtml(active.project)} · ${escHtml(active.chat_title || 'Chat')}${active.model ? ` · ${escHtml(shortModelName(active.model))}` : ''}</span>
                                    </div>
                                    <div class="tchat-cp-actions">
                                        <button type="button" class="tchat-cp-btn" id="tchat-saved-edit-btn" title="Rename or add tags">${EDIT_ICON_SVG}</button>
                                        ${active.chat_id ? `<button type="button" class="tchat-cp-btn" id="tchat-saved-jump-btn" title="Open source chat &amp; scroll to message">Jump</button>` : ''}
                                        <button type="button" class="tchat-cp-btn redo" id="tchat-saved-insert-btn" title="Insert into chat composer">Insert</button>
                                        <button type="button" class="tchat-cp-btn" id="tchat-saved-copy-btn" title="Copy to clipboard">Copy</button>
                                        <button type="button" class="tchat-cp-btn undo" id="tchat-saved-del-btn" title="Remove from Saved Items">Delete</button>
                                    </div>
                                </div>
                                ${editFormHtml}
                                <div class="tchat-saved-body tchat-md">${previewBodyHtml}</div>
                            ` : `<div class="tchat-saved-empty" style="margin:auto;">Select an item to preview, copy, or insert into chat.</div>`}
                        </div>
                    </div>
                </div>`;

            modal.querySelector('#tchat-saved-close')?.addEventListener('click', () => modal.classList.remove('show'));
            modal.querySelectorAll('[data-sav-scope]').forEach(btn => {
                btn.addEventListener('click', () => {
                    if (scope === btn.dataset.savScope) return;
                    scope = btn.dataset.savScope;
                    fetchItems();
                });
            });
            modal.querySelectorAll('[data-sav-kind]').forEach(btn => {
                btn.addEventListener('click', () => {
                    if (kindFilter === btn.dataset.savKind) return;
                    kindFilter = btn.dataset.savKind;
                    fetchItems();
                });
            });
            const searchInp = modal.querySelector('#tchat-saved-search');
            if (searchInp) {
                let timer = null;
                searchInp.addEventListener('input', () => {
                    search = searchInp.value;
                    clearTimeout(timer);
                    timer = setTimeout(() => {
                        const pos = searchInp.selectionStart || 0;
                        fetchItems().then(() => {
                            const nextInp = modal.querySelector('#tchat-saved-search');
                            if (nextInp) {
                                nextInp.focus();
                                try { nextInp.setSelectionRange(pos, pos); } catch (_) {}
                            }
                        });
                    }, 140);
                });
            }
            modal.querySelectorAll('[data-sav-id]').forEach(row => {
                row.addEventListener('click', () => {
                    selectedId = row.dataset.savId || '';
                    editingMeta = false;
                    paint();
                });
            });
            modal.querySelector('#tchat-saved-edit-btn')?.addEventListener('click', () => {
                editingMeta = !editingMeta;
                paint();
                if (editingMeta) modal.querySelector('#tchat-saved-edit-title')?.focus();
            });
            modal.querySelector('#tchat-saved-edit-cancel')?.addEventListener('click', () => {
                editingMeta = false;
                paint();
            });
            modal.querySelector('#tchat-saved-edit-form')?.addEventListener('submit', async (e) => {
                e.preventDefault();
                if (!active) return;
                const nextTitle = modal.querySelector('#tchat-saved-edit-title')?.value?.trim() || active.title;
                const rawTags = modal.querySelector('#tchat-saved-edit-tags')?.value || '';
                const tags = rawTags.split(',').map(s => s.trim()).filter(Boolean);
                try {
                    const res = await fetch(
                        `/api/chat/projects/${encodeURIComponent(active.project)}/saved/${encodeURIComponent(active.id)}`,
                        {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ title: nextTitle, tags }),
                        }
                    );
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'Could not update saved item');
                    const idx = items.findIndex(x => x.id === active.id);
                    if (idx >= 0 && data.item) items[idx] = data.item;
                    editingMeta = false;
                    paint();
                    showChatToast('Updated saved item');
                } catch (err) {
                    showChatToast(err.message || 'Update failed');
                }
            });
            modal.querySelector('#tchat-saved-jump-btn')?.addEventListener('click', () => {
                if (active) jumpToSavedSource(active);
            });
            modal.querySelector('#tchat-saved-insert-btn')?.addEventListener('click', () => {
                if (!active) return;
                const text = active.kind === 'code'
                    ? '```' + (active.lang || '') + '\n' + active.content + '\n```'
                    : active.content;
                const existing = getComposerText();
                const sep = (existing && !/\s$/.test(existing)) ? '\n\n' : '';
                insertNodesAtRange([document.createTextNode(sep + text)]);
                modal.classList.remove('show');
                $('tchat-input')?.focus();
                showChatToast('Inserted into composer');
            });
            modal.querySelector('#tchat-saved-copy-btn')?.addEventListener('click', async () => {
                if (!active) return;
                if (await writeTextToClipboard(active.content || '')) {
                    showChatToast('Copied to clipboard');
                }
            });
            modal.querySelector('#tchat-saved-del-btn')?.addEventListener('click', async () => {
                if (!active) return;
                try {
                    const res = await fetch(
                        `/api/chat/projects/${encodeURIComponent(active.project)}/saved/${encodeURIComponent(active.id)}`,
                        { method: 'DELETE' }
                    );
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'Could not delete');
                    if (
                        active.kind === 'message'
                        && active.project === state.project
                        && active.chat_id === state.activeChat?.id
                    ) {
                        const targetMsg = (state.activeChat.messages || []).find(m => m.id === active.message_id);
                        if (targetMsg) {
                            targetMsg.pinned = false;
                            renderActiveChat(false);
                        }
                    }
                    if (active.project === state.project && typeof data.project_count === 'number') {
                        state.savedItemsCount = data.project_count;
                        state.savedItemsCache = state.savedItemsCache.filter(it => it.id !== active.id);
                        syncSavedButtonBadge();
                        if (active.kind === 'code') syncPinnedCodeBlocksDom();
                    }
                    items = items.filter(it => it.id !== active.id);
                    selectedId = items[0]?.id || '';
                    editingMeta = false;
                    paint();
                    showChatToast('Deleted saved item');
                } catch (err) {
                    showChatToast(err.message || 'Could not delete saved item');
                }
            });
            modal.querySelectorAll('.tchat-code-copy').forEach(btn => {
                btn.addEventListener('click', () => {
                    const pre = btn.closest('.tchat-code-wrap')?.querySelector('pre');
                    const code = pre?.querySelector('code');
                    writeTextToClipboard(code ? code.textContent : (pre?.textContent || '')).then(ok => {
                        if (ok) showChatToast('Copied code');
                    });
                });
            });
        };

        modal.classList.add('show');
        await fetchItems();
        setTimeout(() => modal.querySelector('#tchat-saved-search')?.focus(), 20);
    }

    function initSavedItemsUI() {
        const topActions = document.querySelector('.tchat-topbar-actions');
        if (!topActions || $('tchat-saved-btn')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'tchat-saved-btn';
        btn.className = 'tchat-icon-btn';
        btn.title = 'Saved AI answers & code snippets';
        btn.setAttribute('aria-label', 'Saved AI answers and code snippets');
        btn.innerHTML = `${PIN_ICON_SVG}<span class="tchat-saved-label">Saved</span><span class="tchat-saved-count" id="tchat-saved-count" hidden>0</span>`;
        btn.addEventListener('click', () => openSavedItemsModal());
        const anchor = $('tchat-arena-split') || $('tchat-compare-toggle-btn') || $('tchat-browser-toggle-btn');
        const refNode = (anchor && anchor.parentNode === topActions) ? anchor : (topActions.lastElementChild || null);
        topActions.insertBefore(btn, refNode);
        if (state.project) refreshSavedItemsCount(state.project);
    }

    // ------------------------------------------------------------------
    // Terminal <-> Chat Bridge
    // ------------------------------------------------------------------

    const TERM_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>`;

    function getActiveTerminalPaneId() {
        try {
            const activeDom = document.querySelector('#terminal-wrapper .terminal-pane.active, #terminal-wrapper [data-pane-id].active');
            if (activeDom?.dataset?.paneId) return activeDom.dataset.paneId;
            if (typeof terminalPanes !== 'undefined' && terminalPanes) {
                let firstId = '';
                terminalPanes.forEach((p, k) => {
                    if (p?.active || p?.isActive) firstId = p.paneId || p.id || (typeof k === 'string' ? k : '');
                    if (!firstId) firstId = p?.paneId || p?.id || (typeof k === 'string' ? k : '');
                });
                if (firstId) return firstId;
            }
        } catch (_) {}
        return 'main';
    }

    function getTerminalSelectionFromPanes() {
        try {
            if (typeof terminalPanes === 'undefined' || !terminalPanes) return null;
            let found = null;
            terminalPanes.forEach((p, key) => {
                if (found) return;
                const sel = typeof p?.term?.getSelection === 'function' ? p.term.getSelection() : '';
                if (sel && sel.trim()) {
                    found = {
                        paneId: p.paneId || p.id || (typeof key === 'string' ? key : 'main'),
                        text: sel.trim(),
                    };
                }
            });
            return found;
        } catch (_) {
            return null;
        }
    }

    async function runCodeInTerminal(rawCode, { execute = true, btn = null } = {}) {
        const command = String(rawCode || '').trim();
        if (!command) return;
        const proj = state.project || activeProjectName();
        if (!proj) {
            showChatToast('Select a workspace first');
            return;
        }
        if (execute) {
            const isMultiline = command.includes('\n');
            const isRisky = /\b(?:rm\s+-rf|del\s+\/[sq]|remove-item\b[^\n]*-recurse|git\s+reset\s+--hard|git\s+push\b[^\n]*--force|format\s+[a-z]:)/i.test(command);
            if (isMultiline || isRisky) {
                const ok = await showConfirmDialog(
                    'Run in Terminal',
                    `Execute ${isMultiline ? 'multiline commands' : 'this command'} in your active terminal pane?\n\n${command.slice(0, 420)}${command.length > 420 ? '\n…' : ''}`,
                    'Run',
                    'Cancel'
                );
                if (!ok) return;
            }
        }

        const paneId = getActiveTerminalPaneId();
        try {
            const res = await fetch(`/api/session/${encodeURIComponent(proj)}/run-in-pane`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ command, paneId, execute }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not send command to terminal');

            if (btn) {
                btn.innerHTML = CHECK_ICON_SVG;
                btn.style.color = '#34d399';
                setTimeout(() => { btn.innerHTML = PLAY_ICON_SVG; btn.style.color = ''; }, 1400);
            }
            const verb = execute ? 'Running' : 'Pasted';
            showChatToast(`${verb} in Terminal (${data.paneId || paneId})`, {
                actionLabel: 'View Terminal',
                onAction: () => window.toggleTUIChatView(false),
            });
        } catch (err) {
            showChatToast(err.message || 'Could not send command to terminal');
        }
    }

    function attachTerminalSnippetToComposer({ text, label, promptPrefix = '' }) {
        const clean = String(text || '').trim();
        if (!clean) {
            showChatToast('No terminal output to attach');
            return false;
        }
        const safeName = String(label || 'Terminal output').slice(0, 64);
        const dup = state.attachments.findIndex(a => a && a.source === 'terminal' && a.name === safeName);
        if (dup >= 0) state.attachments.splice(dup, 1);
        state.attachments.push({
            type: 'text',
            source: 'terminal',
            name: safeName,
            size: clean.length,
            content: clean,
        });
        renderAttachmentChips();
        if (promptPrefix && !getComposerText().trim()) {
            setComposerTextOnly(promptPrefix);
            persistComposerDraft();
            autoResizeInput();
        }
        $('tchat-input')?.focus();
        return true;
    }

    async function sendTerminalOutputToChat({ mode = 'last_command', lines = 60, paneId = '', fixPrompt = false, openChat = false } = {}) {
        const proj = state.project || activeProjectName();
        if (!proj) {
            showChatToast('Select a workspace first');
            return;
        }
        let snippetText = '';
        let snippetLabel = '';

        if (mode === 'selection') {
            const sel = getTerminalSelectionFromPanes();
            if (!sel) {
                showChatToast('Select text in a terminal pane first');
                return;
            }
            snippetText = sel.text;
            snippetLabel = `Terminal selection (${sel.paneId})`;
        } else {
            const targetPane = paneId || getActiveTerminalPaneId();
            try {
                const qs = new URLSearchParams({
                    paneId: targetPane,
                    mode: mode === 'last_command' ? 'last_command' : 'tail',
                    lines: String(lines || 60),
                });
                const res = await fetch(`/api/session/${encodeURIComponent(proj)}/output?${qs.toString()}`, { cache: 'no-store' });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || 'Could not read terminal output');
                snippetText = String(data.text || '').trim();
                snippetLabel = data.mode === 'last_command'
                    ? `Terminal last cmd (${data.paneId})`
                    : `Terminal last ${data.lineCount || lines} lines (${data.paneId})`;
            } catch (err) {
                showChatToast(err.message || 'Could not read terminal output');
                return;
            }
        }

        if (!snippetText) {
            showChatToast('Terminal output is empty');
            return;
        }
        if (openChat && !state.open) {
            await window.toggleTUIChatView(true);
        }
        attachTerminalSnippetToComposer({
            text: snippetText,
            label: snippetLabel,
            promptPrefix: fixPrompt ? 'Explain and fix this terminal error:\n' : '',
        });
        showChatToast(`Attached ${snippetLabel}`);
    }

    function closeTerminalGrabPopover() {
        const pop = $('tchat-term-grab-popover');
        if (pop) {
            pop.classList.remove('show');
            pop.innerHTML = '';
        }
        $('tchat-term-grab-btn')?.classList.remove('active');
    }

    async function toggleTerminalGrabPopover(anchor) {
        let pop = $('tchat-term-grab-popover');
        if (pop?.classList.contains('show')) {
            closeTerminalGrabPopover();
            return;
        }
        closeDropdown();
        closeThreadContextMenu();
        closeRunningAgentsPopover();
        closeSnippetsPopover();
        closeQuotaPopover();

        if (!state.project) {
            showChatToast('Select a workspace first');
            return;
        }
        if (!pop) {
            pop = document.createElement('div');
            pop.id = 'tchat-term-grab-popover';
            pop.className = 'tchat-term-grab-popover';
            pop.setAttribute('role', 'dialog');
            pop.setAttribute('aria-label', 'Grab Terminal Output');
            document.body.appendChild(pop);
        }
        anchor.classList.add('active');

        let panes = [];
        try {
            const res = await fetch(`/api/session/${encodeURIComponent(state.project)}/panes`, { cache: 'no-store' });
            if (res.ok) {
                const data = await res.json();
                panes = Array.isArray(data.panes) ? data.panes : [];
            }
        } catch (_) {}

        let selectedPane = panes[0]?.paneId || getActiveTerminalPaneId();
        const selObj = getTerminalSelectionFromPanes();

        const paint = () => {
            const panesHtml = panes.length > 1 ? `
                <div class="tchat-tgrab-panes">
                    ${panes.map(p => `<button type="button" class="tchat-tgrab-pane ${p.paneId === selectedPane ? 'active' : ''}" data-tgrab-pane="${escHtml(p.paneId)}">${escHtml(p.paneId)}</button>`).join('')}
                </div>` : '';

            pop.innerHTML = `
                <div class="tchat-tgrab-head">
                    <span class="tchat-tgrab-title">${TERM_ICON_SVG}<span>Terminal → Chat</span></span>
                    ${panes.length ? `<span class="tchat-tgrab-status">${panes.length} active</span>` : `<span class="tchat-tgrab-status off">No shell</span>`}
                </div>
                ${panesHtml}
                ${panes.length ? `
                <div class="tchat-tgrab-list">
                    ${selObj ? `<button type="button" class="tchat-tgrab-item" data-tgrab-act="selection"><span>Attach selected text</span><span class="tchat-tgrab-sub">${selObj.text.length} chars</span></button>` : ''}
                    <button type="button" class="tchat-tgrab-item" data-tgrab-act="last_command"><span>Attach last command &amp; output</span><span class="tchat-tgrab-sub">smart</span></button>
                    <button type="button" class="tchat-tgrab-item" data-tgrab-act="tail50"><span>Attach last 50 lines</span><span class="tchat-tgrab-sub">${escHtml(selectedPane)}</span></button>
                    <button type="button" class="tchat-tgrab-item" data-tgrab-act="tail120"><span>Attach last 120 lines</span><span class="tchat-tgrab-sub">${escHtml(selectedPane)}</span></button>
                    <button type="button" class="tchat-tgrab-item accent" data-tgrab-act="fix_last"><span>Fix last terminal error</span><span class="tchat-tgrab-sub">attach + prompt</span></button>
                </div>` : `<div class="tchat-tgrab-empty">Open the Terminal view first to start a PowerShell session.</div>`}`;

            const r = anchor.getBoundingClientRect();
            pop.classList.add('show');
            const pw = pop.offsetWidth || 275;
            const ph = pop.offsetHeight || 190;
            const left = Math.min(window.innerWidth - pw - 10, Math.max(10, r.left));
            let top = r.top - ph - 8;
            if (top < 10) top = Math.min(window.innerHeight - ph - 10, r.bottom + 8);
            pop.style.left = `${Math.round(left)}px`;
            pop.style.top = `${Math.round(top)}px`;

            pop.querySelectorAll('[data-tgrab-pane]').forEach(b => {
                b.addEventListener('click', (e) => {
                    e.stopPropagation();
                    selectedPane = b.dataset.tgrabPane || 'main';
                    paint();
                });
            });
            pop.querySelectorAll('[data-tgrab-act]').forEach(b => {
                b.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    const act = b.dataset.tgrabAct;
                    closeTerminalGrabPopover();
                    if (act === 'selection') await sendTerminalOutputToChat({ mode: 'selection' });
                    else if (act === 'last_command') await sendTerminalOutputToChat({ mode: 'last_command', paneId: selectedPane });
                    else if (act === 'tail50') await sendTerminalOutputToChat({ mode: 'tail', lines: 50, paneId: selectedPane });
                    else if (act === 'tail120') await sendTerminalOutputToChat({ mode: 'tail', lines: 120, paneId: selectedPane });
                    else if (act === 'fix_last') await sendTerminalOutputToChat({ mode: 'last_command', paneId: selectedPane, fixPrompt: true });
                });
            });
        };
        paint();
    }

    function initTerminalGrabButton() {
        const footerLeft = document.querySelector('.tchat-footer-left');
        if (!footerLeft || $('tchat-term-grab-btn')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'tchat-term-grab-btn';
        btn.className = 'tchat-icon-ctrl';
        btn.title = 'Grab output from active terminal pane';
        btn.setAttribute('aria-label', 'Grab output from active terminal pane');
        btn.innerHTML = TERM_ICON_SVG;
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleTerminalGrabPopover(btn);
        });
        const snpBtn = $('tchat-snippets-btn');
        if (snpBtn && snpBtn.parentNode === footerLeft) {
            footerLeft.insertBefore(btn, snpBtn);
        } else {
            footerLeft.appendChild(btn);
        }
        fitComposerFooterSingleLine(true);
    }

    function initTerminalChatBridge() {
        const termWrap = $('terminal-wrapper');
        if (!termWrap || $('tterm-chat-bridge')) return;
        if (getComputedStyle(termWrap).position === 'static') {
            termWrap.style.position = 'relative';
        }
        const bar = document.createElement('div');
        bar.id = 'tterm-chat-bridge';
        bar.className = 'tterm-chat-bridge';
        bar.innerHTML = `
            <button type="button" class="tterm-bridge-btn" id="tterm-send-chat-btn" title="Send selected terminal text (or last command output) to Chat">
                ${TERM_ICON_SVG}<span>→ Chat</span>
            </button>
            <button type="button" class="tterm-bridge-chev" id="tterm-bridge-menu-btn" title="More Terminal → Chat options" aria-label="More Terminal to Chat options">▾</button>
            <div class="tterm-bridge-menu" id="tterm-bridge-menu">
                <button type="button" data-tb-act="selection">Send selection to Chat</button>
                <button type="button" data-tb-act="last_command">Send last command &amp; output</button>
                <button type="button" data-tb-act="tail50">Send last 50 lines</button>
                <button type="button" data-tb-act="tail120">Send last 120 lines</button>
                <button type="button" class="accent" data-tb-act="fix_last">Fix last error in Chat</button>
            </div>`;
        termWrap.appendChild(bar);

        bar.querySelector('#tterm-send-chat-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            const sel = getTerminalSelectionFromPanes();
            if (sel) sendTerminalOutputToChat({ mode: 'selection', openChat: true });
            else sendTerminalOutputToChat({ mode: 'last_command', openChat: true });
        });
        bar.querySelector('#tterm-bridge-menu-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            const menu = $('tterm-bridge-menu');
            if (!menu) return;
            const selBtn = menu.querySelector('[data-tb-act="selection"]');
            const hasSel = Boolean(getTerminalSelectionFromPanes());
            if (selBtn) selBtn.disabled = !hasSel;
            menu.classList.toggle('show');
        });
        bar.querySelectorAll('[data-tb-act]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                $('tterm-bridge-menu')?.classList.remove('show');
                const act = btn.dataset.tbAct;
                if (act === 'selection') sendTerminalOutputToChat({ mode: 'selection', openChat: true });
                else if (act === 'last_command') sendTerminalOutputToChat({ mode: 'last_command', openChat: true });
                else if (act === 'tail50') sendTerminalOutputToChat({ mode: 'tail', lines: 50, openChat: true });
                else if (act === 'tail120') sendTerminalOutputToChat({ mode: 'tail', lines: 120, openChat: true });
                else if (act === 'fix_last') sendTerminalOutputToChat({ mode: 'last_command', fixPrompt: true, openChat: true });
            });
        });
    }
})();
