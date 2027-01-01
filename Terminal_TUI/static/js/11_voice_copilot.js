        // ── Shared popover helper ─────────────────────────────────────────────

        function closeAllStatusPopovers() {
            closeSchedPopover();
            closeQToolsPopover();
            closeSnippetsPopover();
            closeMobileInputTray();
            closeAICopilotPopover();
            closeCodeMergerPopover();
            closeRclonePopover();
        }

        function _popoverOutside(popId, btnId, closeFn) {
            const handler = (e) => {
                const pop = document.getElementById(popId);
                const btn = document.getElementById(btnId);
                if (pop && !pop.contains(e.target) && btn && !btn.contains(e.target)) {
                    closeFn();
                } else if (pop && pop.classList.contains('show')) {
                    window.addEventListener('pointerdown', handler, { once: true, capture: true });
                }
            };
            setTimeout(() => window.addEventListener('pointerdown', handler, { once: true, capture: true }), 0);
        }

        // Also close popovers on Escape
        // xterm.js can consume function keys before a normal bubbling listener sees them.
        // Capture F1/F5 at the document level so they work while a terminal has focus.
        document.addEventListener('keydown', (e) => {
            if (e.key === 'F5') {
                e.preventDefault();
                e.stopPropagation();
                refreshPage();
            } else if (e.key === 'F1') {
                e.preventDefault();
                e.stopPropagation();
                openManagerModal();
            }
        }, true);

        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                const workspacePositionModal = document.getElementById('workspace-position-modal');
                if (workspacePositionModal && workspacePositionModal.classList.contains('show')) { closeWorkspacePositionModal(); return; }
                const workspaceIconPicker = document.getElementById('workspace-icon-picker-modal');
                if (workspaceIconPicker && workspaceIconPicker.classList.contains('show')) { closeWorkspaceIconPicker(); return; }
                const bookmarkParameters = document.getElementById('bookmark-parameters-modal');
                if (bookmarkParameters && bookmarkParameters.classList.contains('show')) { closeBookmarkParametersModal(); return; }
                const aiUsageTimingHelp = document.getElementById('ai-usage-timing-help-modal');
                if (aiUsageTimingHelp && aiUsageTimingHelp.classList.contains('show')) { closeAIUsageTimingHelp(); return; }
                const kiroContinueModal = document.getElementById('kiro-account-continue-modal');
                if (kiroContinueModal && kiroContinueModal.classList.contains('show')) { closeKiroAccountContinueModal(); return; }
                const codexContinueModal = document.getElementById('codex-account-continue-modal');
                if (codexContinueModal && codexContinueModal.classList.contains('show')) { closeCodexAccountContinueModal(); return; }
                const codexAccountMenu = document.getElementById('codex-usage-account-menu');
                if (codexAccountMenu && codexAccountMenu.getAttribute('aria-hidden') === 'false') { closeCodexUsageAccountMenu(); return; }
                const codexAccountHelp = document.getElementById('codex-account-help-modal');
                if (codexAccountHelp && codexAccountHelp.classList.contains('show')) { closeCodexAccountHelp(); return; }
                const kiroAccountHelp = document.getElementById('kiro-account-help-modal');
                if (kiroAccountHelp && kiroAccountHelp.classList.contains('show')) { closeKiroAccountHelp(); return; }
                const gitIgnorePreview = document.getElementById('gitignore-ai-preview-modal');
                if (gitIgnorePreview && gitIgnorePreview.classList.contains('show')) { closeGitIgnorePreview(); return; }
                const rcloneDestinationPicker = document.getElementById('rclone-dst-picker-modal');
                if (rcloneDestinationPicker && rcloneDestinationPicker.classList.contains('show')) { closeRcloneDestinationPicker(); return; }
                const rcloneModal = document.getElementById('rclone-popover');
                if (rcloneModal && rcloneModal.classList.contains('show')) { closeRclonePopover(); return; }
                const localDirPicker = document.getElementById('local-dir-picker-modal');
                if (localDirPicker && localDirPicker.classList.contains('show')) { closeLocalDirectoryPicker(); return; }
                const pop1 = document.getElementById('sched-popover');
                const pop2 = document.getElementById('qtools-popover');
                const pop3 = document.getElementById('snippets-popover');
                const pop4 = document.getElementById('mobile-input-popover');
                const pop5 = document.getElementById('ai-copilot-popover');
                if (pop1 && pop1.classList.contains('show')) { closeSchedPopover(); return; }
                if (pop2 && pop2.classList.contains('show')) { closeQToolsPopover(); return; }
                if (pop3 && pop3.classList.contains('show')) { closeSnippetsPopover(); return; }
                if (pop4 && pop4.classList.contains('show')) { closeMobileInputTray(); return; }
                if (pop5 && pop5.classList.contains('show')) { closeAICopilotPopover(); return; }
                const diffModal = document.getElementById('git-diff-modal');
                if (diffModal && diffModal.classList.contains('show')) { closeGitDiffModal(); return; }
                const browserModal = document.getElementById('commit-browser-modal');
                if (browserModal && browserModal.classList.contains('show')) { closeCommitBrowser(); return; }
                const debugModal = document.getElementById('debug-script-modal');
                if (debugModal && debugModal.classList.contains('show')) { closeDebugScriptModal(); return; }
            }
        });

        // ── Speech-to-Text (Voice Helper) using Web Speech API ────────────────
        let aiRecognition = null;
        let aiRecording = false;
        let mobileRecognition = null;
        let mobileRecording = false;

        function initVoiceRecognition(inputId, btnId, stopCallback) {
            const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
            if (!SpeechRecognition) {
                console.warn('Web Speech API is not supported in this browser.');
                const btn = document.getElementById(btnId);
                if (btn) btn.style.display = 'none';
                return null;
            }
            
            const rec = new SpeechRecognition();
            const continuous = localStorage.getItem('voice-continuous') === 'true';
            rec.continuous = continuous;
            rec.lang = 'en-US';
            rec.interimResults = false;
            
            rec.onstart = () => {
                const btn = document.getElementById(btnId);
                if (btn) {
                    btn.innerHTML = '🛑';
                    btn.style.background = '#ef4444';
                    btn.style.borderColor = '#ef4444';
                    btn.style.color = '#fff';
                }
            };
            
            rec.onresult = (event) => {
                let text = '';
                if (continuous) {
                    for (let i = event.resultIndex; i < event.results.length; ++i) {
                        if (event.results[i].isFinal) {
                            text += event.results[i][0].transcript + ' ';
                        }
                    }
                } else {
                    text = event.results[0][0].transcript;
                }
                
                const input = document.getElementById(inputId);
                if (input && text) {
                    const startText = input.value.trim();
                    input.value = startText ? startText + ' ' + text.trim() : text.trim();
                }
            };
            
            rec.onerror = (e) => {
                console.error('Speech recognition error', e);
            };
            
            rec.onend = () => {
                const btn = document.getElementById(btnId);
                if (btn) {
                    btn.innerHTML = '🎤';
                    btn.style.background = 'none';
                    btn.style.borderColor = 'var(--border-color)';
                    btn.style.color = inputId === 'ai-prompt-input' ? 'var(--text-secondary)' : 'var(--text-muted)';
                }
                stopCallback();
            };
            
            return rec;
        }

        let pythonRecordingActive = {};
        let pythonOriginalStyles = {};

        async function recordVoiceWithPython(inputId, btnId, insertCallback) {
            const btn = document.getElementById(btnId);
            if (!btn) return;
            
            const manualStop = localStorage.getItem('voice-manual-stop') === 'true';

            if (manualStop) {
                // If already recording, stop it
                if (pythonRecordingActive[btnId]) {
                    const orig = pythonOriginalStyles[btnId];
                    btn.innerHTML = '⏳';
                    btn.style.background = '#64748b';
                    btn.style.borderColor = '#64748b';
                    btn.title = 'Processing...';
                    try {
                        const res = await fetch('/api/voice-record/stop', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({})
                        });
                        const data = await res.json();
                        if (data.error) throw new Error(data.error);
                        if (data.text) {
                            insertCallback(data.text);
                        }
                    } catch (err) {
                        console.error("Python Voice Stop Error:", err);
                    } finally {
                        if (orig) {
                            btn.innerHTML = orig.html;
                            btn.style.background = orig.bg;
                            btn.style.borderColor = orig.border;
                            btn.style.color = orig.color;
                            btn.title = orig.title;
                        }
                        pythonRecordingActive[btnId] = false;
                    }
                    return;
                }

                // Otherwise, start recording
                pythonOriginalStyles[btnId] = {
                    bg: btn.style.background,
                    border: btn.style.borderColor,
                    color: btn.style.color,
                    title: btn.title,
                    html: btn.innerHTML
                };

                btn.style.background = '#ef4444';
                btn.style.borderColor = '#ef4444';
                btn.style.color = '#fff';
                btn.title = 'Recording (Click to Stop)...';

                try {
                    const res = await fetch('/api/voice-record/start', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({})
                    });
                    const data = await res.json();
                    if (data.error) throw new Error(data.error);
                    pythonRecordingActive[btnId] = true;
                } catch (err) {
                    console.error("Python Voice Start Error:", err);
                    const orig = pythonOriginalStyles[btnId];
                    if (orig) {
                        btn.style.background = orig.bg;
                        btn.style.borderColor = orig.border;
                        btn.style.color = orig.color;
                        btn.title = orig.title;
                    }
                }
            } else {
                // Auto stop/One-phrase mode (legacy behavior)
                const originalBg = btn.style.background;
                const originalBorder = btn.style.borderColor;
                const originalColor = btn.style.color;
                const originalTitle = btn.title;
                const originalHtml = btn.innerHTML;

                btn.style.background = '#ef4444';
                btn.style.borderColor = '#ef4444';
                btn.style.color = '#fff';
                btn.title = 'Recording voice (Python)...';

                try {
                    const res = await fetch('/api/voice-record', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({})
                    });
                    
                    // Show processing style as soon as recording stop/silence is detected and processing begins
                    btn.innerHTML = '⏳';
                    btn.style.background = '#64748b';
                    btn.style.borderColor = '#64748b';
                    btn.title = 'Processing...';

                    const data = await res.json();
                    if (data.error) {
                        throw new Error(data.error);
                    }
                    if (data.text) {
                        insertCallback(data.text);
                    }
                } catch (err) {
                    console.error("Python Voice Error:", err);
                } finally {
                    btn.innerHTML = originalHtml;
                    btn.style.background = originalBg;
                    btn.style.borderColor = originalBorder;
                    btn.style.color = originalColor;
                    btn.title = originalTitle;
                }
            }
        }

        function toggleAIMic() {
            if (localStorage.getItem('voice-use-python') === 'true') {
                recordVoiceWithPython('ai-prompt-input', 'ai-mic-btn', (text) => {
                    const input = document.getElementById('ai-prompt-input');
                    if (input && text) {
                        const startText = input.value.trim();
                        input.value = startText ? startText + ' ' + text : text;
                    }
                });
                return;
            }

            if (aiRecording) {
                if (aiRecognition) aiRecognition.stop();
                aiRecording = false;
            } else {
                aiRecognition = initVoiceRecognition('ai-prompt-input', 'ai-mic-btn', () => { aiRecording = false; });
                if (aiRecognition) {
                    aiRecognition.start();
                    aiRecording = true;
                }
            }
        }

        function toggleMobileMic() {
            if (localStorage.getItem('voice-use-python') === 'true') {
                recordVoiceWithPython('mobile-input-textarea', 'mobile-mic-btn', (text) => {
                    const input = document.getElementById('mobile-input-textarea');
                    if (input && text) {
                        const startText = input.value.trim();
                        input.value = startText ? startText + ' ' + text : text;
                    }
                });
                return;
            }

            if (mobileRecording) {
                if (mobileRecognition) mobileRecognition.stop();
                mobileRecording = false;
            } else {
                mobileRecognition = initVoiceRecognition('mobile-input-textarea', 'mobile-mic-btn', () => { mobileRecording = false; });
                if (mobileRecognition) {
                    mobileRecognition.start();
                    mobileRecording = true;
                }
            }
        }

        let globalVoiceRecognition = null;
        let globalVoiceRecording = false;

        function toggleVoiceInput(e) {
            if (e) e.stopPropagation();

            if (localStorage.getItem('voice-use-python') === 'true') {
                recordVoiceWithPython(null, 'voice-input-btn', (text) => {
                    if (text && activeProject) {
                        const activePaneEl = document.querySelector('.terminal-pane.active-pane');
                        const paneId = activePaneEl ? activePaneEl.dataset.paneId : 'main';
                        
                        if (socket && socket.connected) {
                            socket.emit('pty-input', { project: activeProject, paneId, data: text });
                        } else {
                            fetch(`/input/${activeProject}`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ data: text })
                            }).catch(err => console.error('Voice send error:', err));
                        }
                    }
                });
                return;
            }
            
            const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
            if (!SpeechRecognition) {
                alert('Web Speech API is not supported in this browser.');
                return;
            }
            
            if (globalVoiceRecording) {
                if (globalVoiceRecognition) globalVoiceRecognition.stop();
                globalVoiceRecording = false;
            } else {
                globalVoiceRecognition = new SpeechRecognition();
                const continuous = localStorage.getItem('voice-continuous') === 'true';
                globalVoiceRecognition.continuous = continuous;
                globalVoiceRecognition.lang = 'en-US';
                globalVoiceRecognition.interimResults = false;
                
                globalVoiceRecognition.onstart = () => {
                    const btn = document.getElementById('voice-input-btn');
                    if (btn) {
                        btn.style.background = '#ef4444';
                        btn.style.borderColor = '#ef4444';
                        btn.style.color = '#fff';
                        btn.title = 'Recording Voice (Click to stop)';
                    }
                };
                
                globalVoiceRecognition.onresult = (event) => {
                    let text = '';
                    if (continuous) {
                        for (let i = event.resultIndex; i < event.results.length; ++i) {
                            if (event.results[i].isFinal) {
                                text += event.results[i][0].transcript + ' ';
                            }
                        }
                    } else {
                        text = event.results[0][0].transcript;
                    }
                    
                    if (text && activeProject) {
                        const activePaneEl = document.querySelector('.terminal-pane.active-pane');
                        const paneId = activePaneEl ? activePaneEl.dataset.paneId : 'main';
                        
                        if (socket && socket.connected) {
                            socket.emit('pty-input', { project: activeProject, paneId, data: text.trim() });
                        } else {
                            fetch(`/input/${activeProject}`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ data: text.trim() })
                            }).catch(err => console.error('Voice send error:', err));
                        }
                    }
                };
                
                globalVoiceRecognition.onerror = (err) => {
                    console.error('Global voice recognition error', err);
                };
                
                globalVoiceRecognition.onend = () => {
                    const btn = document.getElementById('voice-input-btn');
                    if (btn) {
                        btn.style.background = 'none';
                        btn.style.borderColor = 'rgba(16, 185, 129, 0.4)';
                        btn.style.color = '#10b981';
                        btn.title = 'Voice Input (English)';
                    }
                    globalVoiceRecording = false;
                };
                
                globalVoiceRecognition.start();
                globalVoiceRecording = true;
            }
        }

        // ── AI Command Assistant (Shell Copilot) Helpers ────────────────────
        function toggleAICopilotPopover(e) {
            if (e) e.stopPropagation();
            const pop = document.getElementById('ai-copilot-popover');
            if (pop.classList.contains('show')) {
                closeAICopilotPopover();
            } else {
                closeAllStatusPopovers();
                pop.classList.add('show');
                document.getElementById('ai-copilot-btn').classList.add('active');
                
                const savedProvider = localStorage.getItem('ai-provider') || 'gemini';
                const providerSelect = document.getElementById('ai-provider-select');
                if (providerSelect) providerSelect.value = savedProvider;
                
                handleAIProviderChange();
                refreshAIProviderLabels();
                updateRateLimitsUI();
                syncAIUsageFromServer();

                migrateOldSystemPrompt();
                populateSystemPromptsDropdown();
                
                renderAIChatHistory();

                const promptIn = document.getElementById('ai-prompt-input');
                if (promptIn) {
                    promptIn.value = '';
                    setTimeout(() => promptIn.focus(), 100);
                }
                
                _popoverOutside('ai-copilot-popover', 'ai-copilot-btn', closeAICopilotPopover);
            }
        }

        let aiChatHistory = [];
        let aiAbortController = null;
        try {
            const storedHistory = localStorage.getItem('ai-chat-history');
            if (storedHistory) {
                aiChatHistory = JSON.parse(storedHistory);
            }
        } catch (e) {
            console.error("Failed to load AI chat history from localStorage:", e);
        }

        function saveAIChatHistory() {
            try {
                // Keep only the last 100 messages (50 turns) to prevent infinite growth and performance/context overhead
                if (aiChatHistory.length > 100) {
                    aiChatHistory = aiChatHistory.slice(aiChatHistory.length - 100);
                }
                localStorage.setItem('ai-chat-history', JSON.stringify(aiChatHistory));
            } catch (e) {
                console.error("Failed to save AI chat history to localStorage:", e);
            }
        }

        function renderAIChatHistory() {
            const chatBox = document.getElementById('ai-chat-history');
            if (!chatBox) return;

            if (aiChatHistory.length === 0) {
                chatBox.style.display = 'none';
                document.getElementById('ai-continue-btn').style.display = 'none';
                return;
            }

            chatBox.style.display = 'flex';
            document.getElementById('ai-continue-btn').style.display = 'inline-block';
            chatBox.innerHTML = '';

            aiChatHistory.forEach((msg, idx) => {
                const msgDiv = document.createElement('div');
                msgDiv.style.fontSize = 'inherit';
                msgDiv.style.lineHeight = '1.4';
                
                if (msg.role === 'user') {
                    msgDiv.innerHTML = `
                        <div class="user-msg-container" style="display:flex; justify-content:flex-end; align-items:flex-start; gap:6px; position:relative; width:100%;">
                            <button onclick="editUserChatMessage(${idx})" class="edit-msg-btn" style="background:none; border:none; color:var(--text-muted); cursor:pointer; display:none; align-items:center; justify-content:center; padding:4px; border-radius:4px; margin-top:2px;" title="Edit message">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                            </button>
                            <div style="max-width:80%; background:var(--accent-color); color:white; padding:6px 10px; border-radius:12px 12px 2px 12px; word-break:break-word;">
                                ${escapeHtml(msg.content)}
                            </div>
                        </div>
                    `;
                } else {
                    const TOOL_ICONS = {
                        read_file: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`,
                        write_file: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`,
                        delete_file: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`,
                        list_directory: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#a855f7" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`,
                        get_system_info: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#22d3ee" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>`,
                        web_search: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fb7185" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`,
                        run_shell_command: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fbbf24" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>`,
                        request_follow_up: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`
                    };
                    
                    const renderActivityLog = (logs) => {
                        if (!logs || !logs.length) return '';
                        let stepsHtml = logs.map(l => {
                            let detail = '';
                            if (l.name === 'run_shell_command') detail = `: ${l.args.command}`;
                            else if (l.name === 'read_file' || l.name === 'write_file') detail = `: ${l.args.filepath || l.args.path}`;
                            
                            return `<div class="ai-step">
                                <span class="ai-step-icon">${TOOL_ICONS[l.name] || '⚙️'}</span>
                                <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${l.name}${detail}</span>
                            </div>`;
                        }).join('');

                        return `
                            <div class="ai-activity-section">
                                <div class="ai-activity-header" onclick="this.nextElementSibling.style.display = this.nextElementSibling.style.display === 'none' ? 'flex' : 'none'">
                                    <span>⚙️ Activity Log (${logs.length} steps)</span>
                                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M6 9l6 6 6-6"/></svg>
                                </div>
                                <div class="ai-activity-list" style="display:none;">${stepsHtml}</div>
                            </div>
                        `;
                    };

                    const renderToolsUsed = (tools, logs) => {
                        if (!tools || !tools.length) return '';
                        let html = `<span style="display:inline-flex; align-items:center; gap:4px; margin-left:6px; padding-left:6px; border-left:1px solid rgba(255,255,255,0.08);">`;
                        tools.forEach(tName => {
                            if (TOOL_ICONS[tName]) {
                                const matchedLogs = logs ? logs.filter(l => l.name === tName) : [];
                                const logDataAttr = matchedLogs.length ? `data-tool-logs='${JSON.stringify(matchedLogs).replace(/'/g, "&apos;")}'` : '';
                                html += `<span onmouseover="showToolLogTooltip(event)" onmouseout="hideToolLogTooltip()" onclick="togglePinToolLog(event)" ${logDataAttr} style="display:inline-flex; align-items:center; justify-content:center; width:17px; height:17px; background:rgba(255,255,255,0.03); border:1px solid var(--border-color); border-radius:4px; cursor:pointer;">${TOOL_ICONS[tName]}</span>`;
                            }
                        });
                        html += `</span>`;
                        return html;
                    };

                    msgDiv.innerHTML = `
                        <div style="display:flex; justify-content:flex-start; align-items:flex-start; gap:6px;">
                            <div style="flex:1; max-width:85%; background:var(--bg-sidebar); border:1px solid var(--border-color); padding:8px 10px; border-radius:12px 12px 12px 2px; position:relative; word-break:break-word;">
                                ${renderActivityLog(msg.tool_logs)}
                                <div class="ai-md" style="font-family:inherit; font-size:inherit; color:var(--text-primary); line-height:1.5;">${renderMarkdown(msg.content)}</div>
                                <div style="display:flex; gap:6px; justify-content:flex-end; margin-top:6px; border-top:1px solid rgba(255,255,255,0.05); padding-top:4px; align-items:center;">
                                    ${msg.model ? `<span style="color:#22d3ee; font-size:0.65rem; margin-right:auto; font-weight:600; display:inline-flex; align-items:center;">🤖 ${msg.model}${renderToolsUsed(msg.tools_used, msg.tool_logs)}</span>` : ''}
                                    ${msg.metadata && !msg.content.startsWith('Error: ') ? `
                                        <button style="background:none; border:none; color:var(--text-muted); cursor:pointer; display:inline-flex; align-items:center; justify-content:center; padding:4px; border-radius:4px; transition:all 0.15s ease;" title="Show Payload Info" onmouseover="this.style.color='var(--text-primary)'; this.style.background='rgba(255,255,255,0.05)'; showAIGlobalTooltip(event, ${idx});" onmouseout="this.style.color='var(--text-muted)'; this.style.background='none'; hideAIGlobalTooltip();">
                                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
                                        </button>
                                    ` : ''}
                                    ${msg.metadata ? `
                                        <div class="ai-limit-dropdown-container" style="position:relative; display:inline-block;">
                                            <button onclick="toggleAILimitDropdown(event, ${idx})" style="background:none; border:none; color:var(--text-muted); cursor:pointer; display:inline-flex; align-items:center; justify-content:center; padding:4px; border-radius:4px; transition:all 0.15s ease;" title="Set Rate Limit State (Simulation)" onmouseover="this.style.color='var(--text-primary)'; this.style.background='rgba(255,255,255,0.05)';" onmouseout="this.style.color='var(--text-muted)'; this.style.background='none';">
                                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                                            </button>
                                            <div id="ai-limit-menu-${idx}" class="ai-limit-dropdown-menu" style="display:none; position:absolute; bottom:100%; right:0; background:var(--bg-sidebar); border:1px solid var(--border-color); border-radius:6px; box-shadow:0 8px 16px rgba(0,0,0,0.6); z-index:4500; min-width:130px; padding:4px; flex-direction:column; gap:2px;">
                                                <button onclick="triggerMockLimit(${idx}, 'RPM')" style="background:none; border:none; color:var(--text-primary); text-align:left; width:100%; padding:6px 8px; font-size:0.65rem; cursor:pointer; border-radius:4px; font-weight:500;" onmouseover="this.style.background='rgba(255,255,255,0.05)';" onmouseout="this.style.background='none';">Mock RPM Limit</button>
                                                <button onclick="triggerMockLimit(${idx}, 'RPD')" style="background:none; border:none; color:var(--text-primary); text-align:left; width:100%; padding:6px 8px; font-size:0.65rem; cursor:pointer; border-radius:4px; font-weight:500;" onmouseover="this.style.background='rgba(255,255,255,0.05)';" onmouseout="this.style.background='none';">Mock RPD Limit</button>
                                                <button onclick="clearMockLimits(${idx})" style="background:none; border:none; color:#f43f5e; text-align:left; width:100%; padding:6px 8px; font-size:0.65rem; cursor:pointer; border-radius:4px; font-weight:600; border-top:1px solid rgba(255,255,255,0.05);" onmouseover="this.style.background='rgba(244,63,94,0.1)';" onmouseout="this.style.background='none';">Clear Limits</button>
                                            </div>
                                        </div>
                                    ` : ''}
                                    <button onclick="regenerateAIChatCommand(${idx})" style="background:none; border:none; color:var(--text-muted); cursor:pointer; display:inline-flex; align-items:center; justify-content:center; padding:4px; border-radius:4px; transition:all 0.15s ease;" title="Regenerate/Retry" onmouseover="this.style.color='var(--text-primary)'; this.style.background='rgba(255,255,255,0.05)';" onmouseout="this.style.color='var(--text-muted)'; this.style.background='none';">
                                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>
                                    </button>
                                    <button onclick="copyAIChatCommand(this, ${idx})" style="background:none; border:none; color:var(--text-muted); cursor:pointer; display:inline-flex; align-items:center; justify-content:center; padding:4px; border-radius:4px; transition:all 0.15s ease;" title="Copy to Clipboard" onmouseover="this.style.color='var(--text-primary)'; this.style.background='rgba(255,255,255,0.05)';" onmouseout="this.style.color='var(--text-muted)'; this.style.background='none';">
                                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                                    </button>
                                    <button onclick="runAIChatCommand(${idx})" style="background:none; border:none; color:#10b981; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; padding:4px; border-radius:4px; transition:all 0.15s ease;" title="Execute in Terminal PTY" onmouseover="this.style.background='rgba(16, 185, 129, 0.1)';" onmouseout="this.style.background='none';">
                                        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="5,3 19,12 5,21"/></svg>
                                    </button>
                                </div>
                            </div>
                        </div>
                    `;
                }
                chatBox.appendChild(msgDiv);
            });

            setTimeout(() => {
                chatBox.scrollTop = chatBox.scrollHeight;
            }, 50);
        }

        function editUserChatMessage(idx) {
            const chatBox = document.getElementById('ai-chat-history');
            if (!chatBox) return;

            const msgDivs = chatBox.children;
            if (idx >= msgDivs.length) return;
            const targetDiv = msgDivs[idx];
            
            const currentContent = aiChatHistory[idx].content;

            targetDiv.innerHTML = `
                <div style="display:flex; flex-direction:column; gap:6px; width:100%; padding:4px 0;">
                    <textarea id="edit-chat-textarea-${idx}" style="width:100%; min-height:60px; background:var(--bg-sidebar); border:1px solid var(--accent-color); border-radius:6px; color:var(--text-primary); padding:6px 10px; font-size:0.8rem; font-family:inherit; outline:none; resize:vertical; box-sizing:border-box;">${escapeHtml(currentContent)}</textarea>
                    <div style="display:flex; justify-content:flex-end; gap:6px; align-items:center;">
                        <button onclick="renderAIChatHistory()" style="padding:4px 10px; background:none; border:1px solid var(--border-color); border-radius:4px; color:var(--text-muted); font-size:0.72rem; cursor:pointer; font-weight:500;" onmouseover="this.style.color='var(--text-primary)'" onmouseout="this.style.color='var(--text-muted)'">Cancel</button>
                        <button onclick="submitEditedUserChatMessage(${idx})" style="padding:4px 12px; background:var(--accent-color); border:none; border-radius:4px; color:white; font-size:0.72rem; cursor:pointer; font-weight:500;">Save & Submit</button>
                    </div>
                </div>
            `;
            
            const txt = document.getElementById(`edit-chat-textarea-${idx}`);
            if (txt) {
                txt.focus();
                txt.setSelectionRange(txt.value.length, txt.value.length);
                txt.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        submitEditedUserChatMessage(idx);
                    }
                });
            }
        }

        function submitEditedUserChatMessage(idx) {
            const txt = document.getElementById(`edit-chat-textarea-${idx}`);
            if (!txt) return;
            const newContent = txt.value.trim();
            if (!newContent) return;

            aiChatHistory[idx].content = newContent;
            aiChatHistory = aiChatHistory.slice(0, idx + 1);
            saveAIChatHistory();
            renderAIChatHistory();
            generateAICommand(idx);
        }

        function escapeHtml(text) {
            return text
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;")
                .replace(/"/g, "&quot;")
                .replace(/'/g, "&#039;");
        }

        // Configure marked.js once after page load
        (function initMarked() {
            if (typeof window.marked === 'undefined') return;
            try {
                window.marked.use({
                    gfm: true,
                    breaks: true,
                    pedantic: false
                });
            } catch(e) {
                console.warn('[AI Copilot] marked.use() failed:', e);
            }
        })();

        function renderMarkdown(text) {
            const richEnabled = localStorage.getItem('ai-rich-markdown') !== 'false';

            if (richEnabled) {
                try {
                    const m = window.marked;
                    if (m) {
                        // marked v5+ / v15: direct .parse()
                        if (typeof m.parse === 'function') {
                            return m.parse(text);
                        }
                        // Some UMD builds expose m.marked.parse()
                        if (m.marked && typeof m.marked.parse === 'function') {
                            return m.marked.parse(text);
                        }
                        // marked v0-v4: callable directly
                        if (typeof m === 'function') {
                            return m(text, { breaks: true, gfm: true });
                        }
                        console.warn('[AI Copilot] marked loaded but no parse function found. Keys:', Object.keys(m));
                    } else {
                        console.warn('[AI Copilot] marked.js not loaded (window.marked is undefined)');
                    }
                } catch (e) {
                    console.error('[AI Copilot] marked.js error:', e);
                }
            }

            // ── Fallback parser (when marked.js unavailable or rich-md disabled) ──
            let lines = text.split('\n');
            let htmlLines = [];
            let inCodeBlock = false;
            let codeLang = '';
            let codeContent = [];
            let inTable = false;
            let tableRows = [];

            const flushTable = () => {
                if (!tableRows.length) return;
                let tableHtml = '<table style="width:100%;border-collapse:collapse;margin:8px 0;font-size:0.72rem;">';
                tableRows.forEach((row, ri) => {
                    const cells = row.split('|').map(c => c.trim()).filter(c => c !== '');
                    const tag = ri === 0 ? 'th' : 'td';
                    const style = ri === 0
                        ? 'border:1px solid var(--border-color);padding:5px 8px;background:rgba(255,255,255,0.06);font-weight:600;'
                        : 'border:1px solid var(--border-color);padding:5px 8px;';
                    tableHtml += '<tr>' + cells.map(c => `<${tag} style="${style}">${formatInlineMarkdown(c)}</${tag}>`).join('') + '</tr>';
                });
                tableHtml += '</table>';
                htmlLines.push(tableHtml);
                tableRows = [];
                inTable = false;
            };

            for (let line of lines) {
                // Fenced code block toggle
                const fenceMatch = line.match(/^```(\w*)$/);
                if (fenceMatch) {
                    if (inCodeBlock) {
                        inCodeBlock = false;
                        htmlLines.push(`<pre style="background:rgba(0,0,0,0.3);border:1px solid var(--border-color);border-radius:4px;padding:6px 8px;margin:6px 0;overflow-x:auto;"><code style="font-family:Consolas,monospace;font-size:0.72rem;color:#e2c08d;white-space:pre-wrap;display:block;">${escapeHtml(codeContent.join('\n'))}</code></pre>`);
                        codeContent = [];
                        codeLang = '';
                    } else {
                        inCodeBlock = true;
                        codeLang = fenceMatch[1] || '';
                        if (inTable) flushTable();
                    }
                    continue;
                }
                if (inCodeBlock) { codeContent.push(line); continue; }

                // Table detection (lines with | pipes)
                if (line.includes('|')) {
                    // Skip separator rows like |---|---|
                    if (/^\s*\|?[\s\-:]+\|/.test(line)) { inTable = true; continue; }
                    inTable = true;
                    tableRows.push(line.replace(/^\||\|$/g, ''));
                    continue;
                } else if (inTable) {
                    flushTable();
                }

                let escapedLine = escapeHtml(line);

                // Horizontal Rule
                if (/^(\-\-\-|\*\*\*|___)/.test(line.trim())) {
                    htmlLines.push('<hr style="border:none;border-top:1px solid rgba(255,255,255,0.1);margin:10px 0;">');
                    continue;
                }

                // Headers h1-h6
                let headerMatch = line.match(/^(#{1,6})\s+(.+)$/);
                if (headerMatch) {
                    let level = headerMatch[1].length;
                    let content = formatInlineMarkdown(escapeHtml(headerMatch[2]));
                    const sizes = ['1rem','0.92rem','0.86rem','0.8rem','0.76rem','0.74rem'];
                    htmlLines.push(`<h${level} style="margin:8px 0 4px;font-size:${sizes[level-1]};font-weight:${level<=2?700:600};color:${level<=2?'var(--text-primary)':'var(--text-secondary)'};">${content}</h${level}>`);
                    continue;
                }

                // GFM Task list items  - [ ] or - [x]
                let taskMatch = line.match(/^(\s*)[-*]\s+\[([ xX])\]\s+(.*)$/);
                if (taskMatch) {
                    const checked = taskMatch[2].toLowerCase() === 'x' ? 'checked' : '';
                    const content = formatInlineMarkdown(escapeHtml(taskMatch[3]));
                    htmlLines.push(`<div style="display:flex;align-items:baseline;gap:6px;margin:2px 0;font-size:0.75rem;"><input type="checkbox" ${checked} disabled style="flex-shrink:0;accent-color:var(--accent-color);margin-top:2px;">${content}</div>`);
                    continue;
                }

                // Bullet list items
                let listMatch = line.match(/^(\s*)[-*]\s+(.*)$/);
                if (listMatch) {
                    let content = formatInlineMarkdown(escapeHtml(listMatch[2]));
                    htmlLines.push(`<li style="margin-left:${12 + listMatch[1].length * 8}px;list-style-type:disc;font-size:0.75rem;">${content}</li>`);
                    continue;
                }

                // Numbered list items
                let numMatch = line.match(/^(\s*)(\d+)\.\s+(.*)$/);
                if (numMatch) {
                    let content = formatInlineMarkdown(escapeHtml(numMatch[3]));
                    htmlLines.push(`<li style="margin-left:${16 + numMatch[1].length * 8}px;list-style-type:decimal;font-size:0.75rem;">${content}</li>`);
                    continue;
                }

                // Blockquote
                let bqMatch = line.match(/^>\s?(.*)$/);
                if (bqMatch) {
                    let content = formatInlineMarkdown(escapeHtml(bqMatch[1]));
                    htmlLines.push(`<blockquote style="border-left:3px solid var(--accent-color);margin:6px 0;padding:4px 10px;background:rgba(37,99,235,0.06);border-radius:0 4px 4px 0;color:var(--text-secondary);">${content}</blockquote>`);
                    continue;
                }

                // Empty line paragraph break
                if (line.trim() === '') {
                    htmlLines.push('<div style="height:4px;"></div>');
                    continue;
                }

                // Normal line
                htmlLines.push(`<p style="margin:2px 0;">${formatInlineMarkdown(escapedLine)}</p>`);
            }

            if (inTable) flushTable();
            return htmlLines.join('\n');
        }

        function formatInlineMarkdown(text) {
            // Bold + italic: ***text***
            let out = text.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
            // Bold: **text** or __text__
            out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
            out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
            // Italic: *text* or _text_
            out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
            out = out.replace(/_([^_]+)_/g, '<em>$1</em>');
            // Strikethrough: ~~text~~
            out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
            // Images: ![alt](url)
            out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1" style="max-width:100%;border-radius:4px;margin:2px 0;display:inline-block;">');
            // Links: [text](url)
            out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" style="color:var(--accent-color);text-decoration:underline;" target="_blank" rel="noopener">$1</a>');
            // Inline code: `code`
            out = out.replace(/`([^`]+)`/g, '<code style="font-family:Consolas,monospace;font-size:0.72rem;color:#f43f5e;padding:1px 4px;background:rgba(0,0,0,0.2);border-radius:3px;">$1</code>');
            return out;
        }

        function clearAIChat() {
            aiChatHistory = [];
            saveAIChatHistory();
            renderAIChatHistory();
        }
        function continueAIChat() {
            const promptIn = document.getElementById('ai-prompt-input');
            if (promptIn) {
                promptIn.value = "Continue";
                generateAICommand();
            }
        }


        function regenerateAIChatCommand(idx) {
            if (idx <= 0) return;
            const prompt = aiChatHistory[idx - 1].content;
            // Remove the assistant response and user prompt from history
            aiChatHistory = aiChatHistory.slice(0, idx - 1);
            saveAIChatHistory();
            document.getElementById('ai-prompt-input').value = prompt;
            generateAICommand();
        }

        function copyAIChatCommand(btn, idx) {
            const cmd = aiChatHistory[idx].content;
            navigator.clipboard.writeText(cmd).then(() => {
                const originalColor = btn.style.color;
                const originalTitle = btn.title;
                btn.style.color = '#10b981';
                btn.title = 'Copied!';
                setTimeout(() => {
                    btn.style.color = originalColor;
                    btn.title = originalTitle;
                }, 1500);
            });
        }

        function runAIChatCommand(idx) {
            const command = aiChatHistory[idx].content;
            const activePaneEl = document.querySelector('.terminal-pane.active-pane');
            const paneId = activePaneEl ? activePaneEl.dataset.paneId : 'main';
            
            if (activeProject) {
                if (socket && socket.connected) {
                    socket.emit('pty-input', { project: activeProject, paneId, data: command + '\r' });
                } else {
                    fetch(`/input/${activeProject}`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ data: command + '\n' })
                    }).catch(err => console.error('AI Copilot send error:', err));
                }
            } else {
                alert('Generated command: ' + command + '\n\n(Select a workspace project first)');
            }
        }

        const GROQ_MODEL_SPECS = {
            'llama-3.3-70b-versatile': { rpm: 30, rpd: '1K', tpm: '12K', tpd: '100K' },
            'llama-3.1-8b-instant': { rpm: 30, rpd: '14.4K', tpm: '6K', tpd: '500K' },
            'meta-llama/llama-4-scout-17b-16e-instruct': { rpm: 30, rpd: '1K', tpm: '30K', tpd: '500K' },
            'qwen/qwen3.6-27b': { rpm: 30, rpd: '1K', tpm: '8K', tpd: '200K' },
            'qwen/qwen3-32b': { rpm: 60, rpd: '1K', tpm: '6K', tpd: '500K' },
            'openai/gpt-oss-120b': { rpm: 30, rpd: '1K', tpm: '8K', tpd: '200K' },
            'openai/gpt-oss-20b': { rpm: 30, rpd: '1K', tpm: '8K', tpd: '200K' },
            'openai/gpt-oss-safeguard-20b': { rpm: 30, rpd: '1K', tpm: '8K', tpd: '200K' },
            'groq/compound': { rpm: 30, rpd: '250', tpm: '70K', tpd: '-' },
            'groq/compound-mini': { rpm: 30, rpd: '250', tpm: '70K', tpd: '-' },
            'allam-2-7b': { rpm: 30, rpd: '7K', tpm: '6K', tpd: '500K' }
        };

        const GEMINI_MODEL_SPECS = {
            'gemini-2.5-flash': { rpm: 5, rpd: 20, tpm: '250K' },
            'gemini-3.5-flash': { rpm: 5, rpd: 20, tpm: '250K' },
            'gemini-3.1-flash-lite': { rpm: 15, rpd: 500, tpm: '250K' },
            'antigravity': { rpm: 60, rpd: 100, tpm: '100K' },
            'deep-research-pro-preview': { rpm: 0, rpd: 0, tpm: '0' },
            'gemini-2-flash': { rpm: 0, rpd: 0, tpm: '0' },
            'gemini-2-flash-lite': { rpm: 0, rpd: 0, tpm: '0' },
            'computer-use-preview': { rpm: 0, rpd: 0, tpm: '0' },
            'nano-banana': { rpm: 0, rpd: 0, tpm: '0' },
            'gemini-2.5-flash-lite': { rpm: 10, rpd: 20, tpm: '250K' },
            'gemini-2.5-flash-tts': { rpm: 3, rpd: 10, tpm: '10K' },
            'gemini-2.5-pro': { rpm: 2, rpd: 50, tpm: '32K' },
            'gemini-2.5-pro-tts': { rpm: 0, rpd: 0, tpm: '0' },
            'gemini-3-flash': { rpm: 5, rpd: 20, tpm: '250K' },
            'nano-banana-pro': { rpm: 0, rpd: 0, tpm: '0' },
            'gemini-3.1-pro': { rpm: 2, rpd: 50, tpm: '32K' },
            'nano-banana-2': { rpm: 0, rpd: 0, tpm: '0' },
            'gemini-3.1-flash-lite-image': { rpm: 0, rpd: 0, tpm: '0' },
            'gemini-3.1-flash-tts': { rpm: 3, rpd: 10, tpm: '10K' },
            'gemini-embedding-1': { rpm: 100, rpd: '1K', tpm: '30K' },
            'gemini-embedding-2': { rpm: 100, rpd: '1K', tpm: '30K' },
            'gemini-omni-flash': { rpm: 0, rpd: 0, tpm: '0' },
            'gemini-robotics-er-1.5-preview': { rpm: 10, rpd: 20, tpm: '250K' },
            'gemini-robotics-er-1.6-preview': { rpm: 5, rpd: 20, tpm: '250K' },
            'gemma-4-26b': { rpm: 15, rpd: '1.5K', tpm: 'Unlimited' },
            'gemma-4-31b': { rpm: 15, rpd: '1.5K', tpm: 'Unlimited' },
            'imagen-4-fast-generate': { rpm: '-', rpd: 25, tpm: '-' },
            'imagen-4-generate': { rpm: '-', rpd: 25, tpm: '-' },
            'imagen-4-ultra-generate': { rpm: '-', rpd: 25, tpm: '-' },
            'lyria-3-clip': { rpm: 0, rpd: 0, tpm: '0' },
            'lyria-3-pro': { rpm: 0, rpd: 0, tpm: '0' },
            'veo-3-fast-generate': { rpm: 0, rpd: 0, tpm: '-' },
            'veo-3-generate': { rpm: 0, rpd: 0, tpm: '-' },
            'veo-3-lite-generate': { rpm: 0, rpd: 0, tpm: '-' },
            'gemini-2.5-flash-native-audio-dialog': { rpm: 'Unlimited', rpd: 'Unlimited', tpm: '1M' },
            'gemini-3-flash-live': { rpm: 'Unlimited', rpd: 'Unlimited', tpm: '65K' },
            'gemini-3.5-live-translate': { rpm: 'Unlimited', rpd: 'Unlimited', tpm: '20K' },
            'gemini-3.5-pro': { rpm: 2, rpd: 50, tpm: '32K' },
            'gemini-3.1-flash': { rpm: 15, rpd: 1500, tpm: '1M' },
            'gemini-2.0-flash': { rpm: 15, rpd: 1500, tpm: '1M' },
            'gemini-1.5-flash': { rpm: 15, rpd: 1500, tpm: '1M' },
            'gemini-1.5-pro': { rpm: 2, rpd: 50, tpm: '32K' }
        };

        function toggleAIUsagePanel() {
            const container = document.getElementById('ai-usage-container');
            const btn = document.getElementById('ai-usage-toggle-btn');
            if (!container) return;
            const isVisible = container.style.display === 'flex';
            container.style.display = isVisible ? 'none' : 'flex';
            if (btn) btn.style.color = isVisible ? 'var(--text-muted)' : 'var(--accent-color)';
        }

        setInterval(() => {
            if (document.hidden) return;
            const container = document.getElementById('ai-usage-container');
            if (container && container.style.display === 'flex') {
                updateRateLimitsUI();
            }
        }, 1000);

        function parseResetTimeToSeconds(str) {
            if (!str) return 0;
            let totalSec = 0;
            const hMatch = str.match(/(\d+)h/);
            const mMatch = str.match(/(\d+)m/);
            const sMatch = str.match(/([\d\.]+)s/);
            
            if (hMatch) totalSec += parseInt(hMatch[1]) * 3600;
            if (mMatch) totalSec += parseInt(mMatch[1]) * 60;
            if (sMatch) totalSec += parseFloat(sMatch[1]);
            
            if (!hMatch && !mMatch && !sMatch) {
                totalSec = parseFloat(str) || 0;
            }
            return totalSec;
        }

        function formatSecondsToResetTime(sec) {
            if (sec <= 0) return '0s';
            if (sec >= 3600) {
                const h = Math.floor(sec / 3600);
                const m = Math.round((sec % 3600) / 60);
                return `${h}h${m}m`;
            }
            if (sec >= 60) {
                const m = Math.floor(sec / 60);
                const s = Math.round(sec % 60);
                return `${m}m${s}s`;
            }
            return `${Math.round(sec)}s`;
        }

        function recordRequestUsage(provider, model, tokenCount) {
            const activeLabel = getActiveAccountLabel(provider) || 'default';
            const historyKey = `ai-usage-history-${provider}-${activeLabel}-${model}`;
            let history = [];
            try {
                history = JSON.parse(localStorage.getItem(historyKey)) || [];
            } catch(e) {
                history = [];
            }

            history.push({
                timestamp: Date.now(),
                tokens: tokenCount || 0
            });

            // Clean up history older than 24 hours (86,400,000 ms)
            const now = Date.now();
            history = history.filter(item => now - item.timestamp < 86400000);
            localStorage.setItem(historyKey, JSON.stringify(history));
        }

        function getCalculatedUsage(provider, model) {
            const activeLabel = getActiveAccountLabel(provider) || 'default';
            const historyKey = `ai-usage-history-${provider}-${activeLabel}-${model}`;
            let history = [];
            try {
                history = JSON.parse(localStorage.getItem(historyKey)) || [];
            } catch(e) {
                history = [];
            }

            const now = Date.now();
            const oneMinAgo = now - 60000;
            const oneDayAgo = now - 86400000;

            const requestsLastMin = history.filter(item => item.timestamp > oneMinAgo).length;
            const tokensLastMin = history.filter(item => item.timestamp > oneMinAgo).reduce((sum, item) => sum + item.tokens, 0);
            const requestsLastDay = history.filter(item => item.timestamp > oneDayAgo).length;

            return {
                requestsLastMin,
                tokensLastMin,
                requestsLastDay
            };
        }

        async function syncAIUsageFromServer() {
            try {
                const res = await fetch('/api/ai-usage');
                if (res.ok) {
                    const data = await res.json();
                    const grouped = {};
                    data.forEach(item => {
                        const accLabel = getActiveAccountLabel(item.provider) || 'default';
                        const key = `ai-usage-history-${item.provider}-${accLabel}-${item.model}`;
                        if (!grouped[key]) grouped[key] = [];
                        const ts = new Date(item.timestamp).getTime();
                        grouped[key].push({
                            timestamp: ts,
                            tokens: item.total_tokens || 0
                        });
                    });

                    Object.keys(grouped).forEach(key => {
                        localStorage.setItem(key, JSON.stringify(grouped[key]));
                    });

                    updateRateLimitsUI();
                }
            } catch (err) {
                console.error("Failed to sync AI usage from server", err);
            }
        }

        const _laClockFmt = new Intl.DateTimeFormat('en-US', {
            timeZone: 'America/Los_Angeles',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
        });

        function _setHtmlIfChanged(el, html) {
            if (el && el.dataset._lastHtml !== html) {
                el.dataset._lastHtml = html;
                el.innerHTML = html;
            }
        }

        function _setTextIfChanged(el, text) {
            if (el && el.dataset._lastHtml !== text) {
                el.dataset._lastHtml = text;
                el.innerText = text;
            }
        }

        function updateRateLimitsUI() {
            const provider = document.getElementById('ai-provider-select').value;
            const container = document.getElementById('ai-usage-container');
            const toggleBtn = document.getElementById('ai-usage-toggle-btn');

            if (provider !== 'groq' && provider !== 'gemini' && provider !== 'openrouter') {
                if (container) container.style.display = 'none';
                if (toggleBtn) toggleBtn.style.display = 'none';
                return;
            }

            const modelSelect = document.getElementById('ai-model-select');
            const model = modelSelect ? modelSelect.value : '';
            if (!model) {
                if (container) container.style.display = 'none';
                if (toggleBtn) toggleBtn.style.display = 'none';
                return;
            }

            // Show the toggle button
            if (toggleBtn) toggleBtn.style.display = 'flex';

            // Populate Specs dynamically from constant JSON specs
            let spec = getModelSpec(provider, model);
            
            const specEl = document.getElementById('ai-usage-specs');
            if (specEl && spec) {
                if (spec.rpd) {
                    _setHtmlIfChanged(specEl, `RPM: <span style="color: #3b82f6;">${spec.rpm}</span> | TPM: <span style="color: #10b981;">${spec.tpm}</span> | RPD: <span style="color: #f59e0b;">${spec.rpd}</span>`);
                } else {
                    _setHtmlIfChanged(specEl, `RPM: <span style="color: #3b82f6;">${spec.rpm}</span> | TPM: <span style="color: #10b981;">${spec.tpm}</span>`);
                }
            } else if (specEl) {
                _setTextIfChanged(specEl, '-');
            }

            // Load model-specific rate limits from storage
            const cached = localStorage.getItem(`ai-rate-limits-${provider}-${model}`);
            const reqEl = document.getElementById('ai-usage-requests');
            const tokEl = document.getElementById('ai-usage-tokens');
            const timeEl = document.getElementById('ai-usage-time');
            const timeContainer = document.getElementById('ai-usage-time-container');

            // Parse specs limits
            const limitRPM = spec ? (typeof spec.rpm === 'number' ? spec.rpm : parseInt(spec.rpm) || 0) : 0;
            const limitTPM = spec && spec.tpm ? (spec.tpm === 'Unlimited' ? Infinity : (parseInt(spec.tpm) * (String(spec.tpm).includes('K') ? 1000 : String(spec.tpm).includes('M') ? 1000000 : 1)) || 0) : 0;
            const limitRPD = spec ? (typeof spec.rpd === 'number' ? spec.rpd : parseInt(spec.rpd) || 0) : 0;
            const usage = getCalculatedUsage(provider, model);

            const activeLabel = getActiveAccountLabel(provider) || 'default';
            const historyKey = `ai-usage-history-${provider}-${activeLabel}-${model}`;
            let history = [];
            try {
                history = JSON.parse(localStorage.getItem(historyKey)) || [];
            } catch(e) {
                history = [];
            }
            const oneMinAgo = Date.now() - 60000;
            const activeLogs = history.filter(item => item.timestamp > oneMinAgo);
            const oldestLogTime = activeLogs.length > 0 ? activeLogs[0].timestamp : null;
            const clientResetSec = oldestLogTime ? Math.max(0, (oldestLogTime + 60000 - Date.now()) / 1000) : 0;

            if (cached) {
                const data = JSON.parse(cached);
                const elapsedMs = data.timestamp ? (Date.now() - data.timestamp) : 0;
                const elapsedSec = elapsedMs / 1000;

                if (reqEl && data.remaining_requests && data.limit_requests) {
                    const originalResetSec = parseResetTimeToSeconds(data.reset_requests);
                    let remainingResetSec = Math.max(0, originalResetSec - elapsedSec);
                    if (parseInt(data.limit_requests) > 100) {
                        const nowTime = new Date();
                        if (provider === 'gemini') {
                            const parts = _laClockFmt.format(nowTime).split(':');
                            const h = parseInt(parts[0]) % 24;
                            remainingResetSec = Math.max(0, (23 - h) * 3600 + (59 - parseInt(parts[1])) * 60 + (60 - parseInt(parts[2])));
                        } else {
                            const utcMidnight = new Date(Date.UTC(nowTime.getUTCFullYear(), nowTime.getUTCMonth(), nowTime.getUTCDate() + 1, 0, 0, 0));
                            remainingResetSec = Math.max(0, (utcMidnight - nowTime) / 1000);
                        }
                    }
                    _setHtmlIfChanged(reqEl, `<span style="color: #3b82f6;">${data.remaining_requests}</span> / ${data.limit_requests} (reset: <span style="color: #f59e0b;">${formatSecondsToResetTime(remainingResetSec)}</span>)`);
                } else if (reqEl && limitRPM > 0) {
                    const left = Math.max(0, limitRPM - usage.requestsLastMin);
                    _setHtmlIfChanged(reqEl, `<span style="color: #3b82f6;">${left}</span> / ${limitRPM} (reset: <span style="color: #f59e0b;">${formatSecondsToResetTime(clientResetSec)}</span> client-tracked)`);
                } else if (reqEl) {
                    _setTextIfChanged(reqEl, '-');
                }
                
                if (tokEl && data.remaining_tokens && data.limit_tokens) {
                    const originalResetSec = parseResetTimeToSeconds(data.reset_tokens);
                    let remainingResetSec = Math.max(0, originalResetSec - elapsedSec);
                    if (parseInt(data.limit_tokens) > 50000) {
                        const nowTime = new Date();
                        if (provider === 'gemini') {
                            const parts = _laClockFmt.format(nowTime).split(':');
                            const h = parseInt(parts[0]) % 24;
                            remainingResetSec = Math.max(0, (23 - h) * 3600 + (59 - parseInt(parts[1])) * 60 + (60 - parseInt(parts[2])));
                        } else {
                            const utcMidnight = new Date(Date.UTC(nowTime.getUTCFullYear(), nowTime.getUTCMonth(), nowTime.getUTCDate() + 1, 0, 0, 0));
                            remainingResetSec = Math.max(0, (utcMidnight - nowTime) / 1000);
                        }
                    }
                    _setHtmlIfChanged(tokEl, `<span style="color: #10b981;">${data.remaining_tokens}</span> / ${data.limit_tokens} (reset: <span style="color: #f59e0b;">${formatSecondsToResetTime(remainingResetSec)}</span>)`);
                } else if (tokEl && limitTPM > 0 && limitTPM !== Infinity) {
                    const left = Math.max(0, limitTPM - usage.tokensLastMin);
                    const leftStr = left >= 1000 ? (left / 1000).toFixed(1) + 'K' : left;
                    const limitStr = limitTPM >= 1000 ? (limitTPM / 1000).toFixed(0) + 'K' : limitTPM;
                    _setHtmlIfChanged(tokEl, `<span style="color: #10b981;">${leftStr}</span> / ${limitStr} (reset: <span style="color: #f59e0b;">${formatSecondsToResetTime(clientResetSec)}</span> client-tracked)`);
                } else if (tokEl) {
                    _setTextIfChanged(tokEl, '-');
                }

                if (timeEl && timeContainer && data.timestamp) {
                    const displayTime = isNaN(data.timestamp) ? data.timestamp : new Date(data.timestamp).toLocaleTimeString();
                    _setHtmlIfChanged(timeEl, `<span style="color: #f59e0b;">${displayTime}</span>`);
                    timeContainer.style.display = 'flex';
                } else if (timeContainer) {
                    timeContainer.style.display = 'none';
                }
            } else {
                if (reqEl && limitRPM > 0) {
                    const left = Math.max(0, limitRPM - usage.requestsLastMin);
                    reqEl.innerHTML = `<span style="color: #3b82f6;">${left}</span> / ${limitRPM} (reset: <span style="color: #f59e0b;">${formatSecondsToResetTime(clientResetSec)}</span> client-tracked)`;
                } else if (reqEl) {
                    reqEl.innerText = 'Not queried yet';
                }
                
                if (tokEl && limitTPM > 0 && limitTPM !== Infinity) {
                    const left = Math.max(0, limitTPM - usage.tokensLastMin);
                    const leftStr = left >= 1000 ? (left / 1000).toFixed(1) + 'K' : left;
                    const limitStr = limitTPM >= 1000 ? (limitTPM / 1000).toFixed(0) + 'K' : limitTPM;
                    tokEl.innerHTML = `<span style="color: #10b981;">${leftStr}</span> / ${limitStr} (reset: <span style="color: #f59e0b;">${formatSecondsToResetTime(clientResetSec)}</span> client-tracked)`;
                } else if (tokEl) {
                    tokEl.innerText = 'Not queried yet';
                }
                
                if (timeContainer) timeContainer.style.display = 'none';
            }
        }

        // ── AI provider / model custom dropdowns ──────────────────────────────
        const AI_PROVIDER_LABELS = { gemini: 'Google Gemini', groq: 'Groq Console', morph: 'Morph LLM', openrouter: 'OpenRouter' };
        const AI_PROVIDER_ICONS  = {
            gemini: `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" style="vertical-align:middle; margin-right:4px; color:#3b82f6;"><path d="M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2L12 2Z"/></svg>`,
            groq: `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" style="vertical-align:middle; margin-right:4px; color:#eab308;"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
            morph: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle; margin-right:4px; color:#a855f7;"><path d="M12 2L2 12l10 10 10-10L12 2z"/></svg>`,
            openrouter: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle; margin-right:4px; color:#14b8a6;"><circle cx="12" cy="12" r="10"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/><path d="M2 12h20"/></svg>`
        };

        const ALL_AI_MODELS = {
            gemini: [],
            morph: [],
            groq: [],
            openrouter: []
        };

        let _HIDDEN_MODELS_CACHE = (() => {
            try {
                const parsed = JSON.parse(localStorage.getItem('ai-hidden-models'));
                if (parsed && typeof parsed === 'object') {
                    return { gemini: [], groq: [], morph: [], openrouter: [], ...parsed };
                }
            } catch(e) {}
            return { gemini: [], groq: [], morph: [], openrouter: [] };
        })();

        function getHiddenModels() {
            return _HIDDEN_MODELS_CACHE;
        }

        function saveHiddenModels(hidden) {
            const normalized = { gemini: [], groq: [], morph: [], openrouter: [], ...(hidden || {}) };
            _HIDDEN_MODELS_CACHE = normalized;
            try { localStorage.setItem('ai-hidden-models', JSON.stringify(normalized)); } catch(e) {}
            fetch('/api/ai/hidden-models', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ hidden: normalized }),
            }).catch(() => {});
        }

        // Load shared hidden models from server-side hidden_models.json (shared across localhost / LAN IP)
        (async function loadServerHiddenModels() {
            try {
                const res = await fetch('/api/ai/hidden-models', { cache: 'no-store' });
                if (!res.ok) return;
                const data = await res.json();
                const serverHidden = data && data.hidden && typeof data.hidden === 'object' ? data.hidden : null;
                if (!serverHidden) return;
                const serverHasAny = Object.values(serverHidden).some(arr => Array.isArray(arr) && arr.length > 0);
                const localHasAny = Object.values(_HIDDEN_MODELS_CACHE).some(arr => Array.isArray(arr) && arr.length > 0);
                if (!data.exists && !serverHasAny && localHasAny) {
                    // One-time migration from browser localStorage to hidden_models.json
                    saveHiddenModels(_HIDDEN_MODELS_CACHE);
                    return;
                }
                _HIDDEN_MODELS_CACHE = { gemini: [], groq: [], morph: [], openrouter: [], ...serverHidden };
                try { localStorage.setItem('ai-hidden-models', JSON.stringify(_HIDDEN_MODELS_CACHE)); } catch(e) {}
                if (typeof handleAIProviderChange === 'function') handleAIProviderChange();
                const filterModal = document.getElementById('ai-model-filter-modal');
                if (filterModal && filterModal.classList.contains('show') && typeof renderFilterModelsList === 'function') {
                    renderFilterModelsList();
                }
            } catch(e) {}
        })();

        let DYNAMIC_AI_MODELS = {};
        try {
            DYNAMIC_AI_MODELS = JSON.parse(localStorage.getItem('ai-dynamic-models')) || {};
        } catch(e) {
            DYNAMIC_AI_MODELS = {};
        }

        function getMergedAIModels(provider) {
            const dynamicList = DYNAMIC_AI_MODELS[provider];
            if (dynamicList && dynamicList.length > 0) {
                return dynamicList;
            }
            return [];
        }

        async function fetchDynamicModels(provider) {
            const geminiKey = localStorage.getItem('gemini-api-key') || '';
            const groqKey = localStorage.getItem('groq-api-key') || '';
            const morphKey = localStorage.getItem('morph-api-key') || '';

            try {
                let fetched = [];
                if (provider === 'gemini') {
                    const res = await fetch('/api/ai/models');
                    if (res.ok) {
                        const data = await res.json();
                        if (data && Array.isArray(data.models) && data.models.length > 0) {
                            fetched = data.models;
                        }
                    }
                    if (fetched.length === 0 && geminiKey) {
                        const gRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${geminiKey}`);
                        if (gRes.ok) {
                            const data = await gRes.json();
                            if (data && data.models) {
                                fetched = data.models
                                    .filter(m => m.supportedGenerationMethods && m.supportedGenerationMethods.includes('generateContent'))
                                    .map(m => {
                                        const val = m.name.replace(/^models\//, '');
                                        return { val: val, label: m.displayName || val };
                                    });
                            }
                        }
                    }
                } else if (provider === 'groq' && groqKey) {
                    const res = await fetch('https://api.groq.com/openai/v1/models', {
                        headers: { 'Authorization': `Bearer ${groqKey}` }
                    });
                    if (res.ok) {
                        const data = await res.json();
                        if (data && data.data) {
                            fetched = data.data.map(m => ({ val: m.id, label: m.id }));
                        }
                    }
                } else if (provider === 'morph') {
                    const res = await fetch('https://www.morphllm.com/api/models/json');
                    if (res.ok) {
                        const data = await res.json();
                        if (data && data.data) {
                            fetched = data.data.map(m => ({ val: m.id, label: m.name || m.id }));
                        }
                    }
                } else if (provider === 'openrouter') {
                    const res = await fetch('https://openrouter.ai/api/v1/models');
                    if (res.ok) {
                        const data = await res.json();
                        if (data && data.data) {
                            fetched = data.data
                                .filter(m => parseFloat(m.pricing?.prompt || "1") === 0 && parseFloat(m.pricing?.completion || "1") === 0)
                                .map(m => ({ val: m.id, label: m.name || m.id }));
                        }
                    }
                }

                if (fetched.length > 0) {
                    DYNAMIC_AI_MODELS[provider] = fetched;
                    localStorage.setItem('ai-dynamic-models', JSON.stringify(DYNAMIC_AI_MODELS));
                    // Re-render the dropdowns & filter list if we are currently looking at this provider
                    if (document.getElementById('ai-provider-select').value === provider) {
                        handleAIProviderChange();
                    }
                    if (document.getElementById('ai-model-filter-modal').classList.contains('show') && activeFilterTab === provider) {
                        renderFilterModelsList();
                    }
                    // Refresh git modal model dropdown if it's open and we just got gemini models
                    if (provider === 'gemini' && typeof populateGitAIModelDropdown === 'function') {
                        const gitModal = document.getElementById('git-modal');
                        if (gitModal && gitModal.classList.contains('show')) {
                            populateGitAIModelDropdown();
                        }
                    }
                }
            } catch (err) {
                console.error('Failed to fetch dynamic models for ' + provider, err);
            }
        }

        let activeFilterTab = 'gemini';

        function openAIModelSettingsModal() {
            closeAICopilotPopover();
            activeFilterTab = document.getElementById('ai-provider-select').value || 'gemini';
            document.getElementById('ai-model-filter-modal').classList.add('show');
            const searchInput = document.getElementById('ai-model-filter-search');
            if (searchInput) searchInput.value = '';
            switchAIFilterTab(activeFilterTab);
        }

        function closeAIModelFilterModal() {
            document.getElementById('ai-model-filter-modal').classList.remove('show');
            // Re-render model select / dropdown in popover in case settings changed
            handleAIProviderChange();
        }

        function switchAIFilterTab(provider) {
            activeFilterTab = provider;
            const searchInput = document.getElementById('ai-model-filter-search');
            if (searchInput) searchInput.value = '';
            
            // Update tab button styles
            ['gemini', 'groq', 'morph', 'openrouter'].forEach(p => {
                const btn = document.getElementById('ai-filter-tab-' + p);
                if (btn) {
                    if (p === provider) {
                        btn.style.backgroundColor = 'var(--accent-color)';
                        btn.style.color = '#ffffff';
                        btn.style.borderColor = 'var(--accent-color)';
                    } else {
                        btn.style.backgroundColor = 'var(--bg-sidebar)';
                        btn.style.color = 'var(--text-primary)';
                        btn.style.borderColor = 'var(--border-color)';
                    }
                }
            });

            // Update documentation link
            const linkEl = document.getElementById('ai-provider-docs-link');
            if (linkEl) {
                if (provider === 'gemini') {
                    linkEl.href = 'https://aistudio.google.com/rate-limit';
                    linkEl.textContent = 'Google AI Studio Rate Limits';
                } else if (provider === 'groq') {
                    linkEl.href = 'https://console.groq.com/docs/rate-limits';
                    linkEl.textContent = 'Groq Console Rate Limits';
                } else if (provider === 'morph') {
                    linkEl.href = 'https://www.morphllm.com/dashboard/playground/fast-code';
                    linkEl.textContent = 'Morph Fast Code Playground';
                } else if (provider === 'openrouter') {
                    linkEl.href = 'https://openrouter.ai/models?max_price=0';
                    linkEl.textContent = 'OpenRouter Free Models';
                }
            }

            renderFilterModelsList();
            fetchDynamicModels(provider);

            // Hide legacy API Settings / Test All Models / account selector for Gemini (managed by Gemini_CLI proxy + /test)
            const isGemini = provider === 'gemini';
            const apiKeysContainer = document.getElementById('ai-modal-api-keys-container');
            if (apiKeysContainer) apiKeysContainer.style.display = isGemini ? 'none' : '';
            const testAllBtn = document.getElementById('ai-test-all-models-btn');
            if (testAllBtn) testAllBtn.style.display = isGemini ? 'none' : 'flex';
            const proxyBadge = document.getElementById('ai-gemini-cli-proxy-badge');
            if (proxyBadge) proxyBadge.style.display = isGemini ? 'inline-flex' : 'none';

            // Populate account label selector for non-Gemini providers
            if (isGemini) {
                const selectorContainer = document.getElementById('ai-modal-label-selector');
                if (selectorContainer) selectorContainer.style.display = 'none';
            } else {
                populateModalLabelSelector(provider);
            }
        }

        function populateModalLabelSelector(provider) {
            const selectorContainer = document.getElementById('ai-modal-label-selector');
            const selectEl = document.getElementById('ai-modal-label-select');
            if (!selectorContainer || !selectEl) return;

            const accounts = JSON.parse(localStorage.getItem('ai-accounts-list') || '[]');
            const providerAccounts = accounts.filter(a => a.provider === provider);

            if (providerAccounts.length === 0) {
                selectorContainer.style.display = 'none';
                return;
            }

            selectorContainer.style.display = 'flex';
            const currentKey = localStorage.getItem(`${provider}-api-key`) || '';
            selectEl.innerHTML = '';

            providerAccounts.forEach(acc => {
                const opt = document.createElement('option');
                opt.value = acc.api_key;
                opt.textContent = acc.name || 'Unnamed';
                if (acc.api_key === currentKey) opt.selected = true;
                selectEl.appendChild(opt);
            });
        }

        function switchModalAccountLabel(apiKey) {
            if (!activeFilterTab || !apiKey) return;
            const provider = activeFilterTab;
            localStorage.setItem(`${provider}-api-key`, apiKey);

            // Refresh the model list table to show usage for the new account
            renderFilterModelsList();
            // Refresh the usage stats panel and the bottom-bar label dropdown
            updateRateLimitsUI();
            refreshAIProviderLabels();
            populateAIAccountLabelDropdown();
        }

        function getBookmarkedModels() {
            try {
                return JSON.parse(localStorage.getItem('ai-bookmarked-models') || '[]');
            } catch(e) {
                return [];
            }
        }
        function syncBookmarkedModelsToBackend(list) {
            const payload = Array.isArray(list) ? list : getBookmarkedModels();
            fetch('/api/browser/aistudio/bookmarked-models', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ copilot: payload }),
            }).catch(() => {});
        }
        function saveBookmarkedModels(list) {
            localStorage.setItem('ai-bookmarked-models', JSON.stringify(list));
            syncBookmarkedModelsToBackend(list);
        }
        setTimeout(() => syncBookmarkedModelsToBackend(), 800);

        function makeSpecCellEditable(td, provider, modelVal, specName, currentValue) {
            td.style.cursor = 'pointer';
            td.title = 'Click to edit';
            td.onclick = function(e) {
                if (td.querySelector('input')) return;
                
                const input = document.createElement('input');
                input.type = 'text';
                input.value = currentValue === '-' ? '' : currentValue;
                input.style.cssText = 'width: 100%; box-sizing: border-box; text-align: center; font-size: 0.72rem; padding: 2px; background: var(--bg-sidebar); border: 1px solid var(--accent-color); border-radius: 4px; color: var(--text-primary); outline: none;';
                
                td.textContent = '';
                td.appendChild(input);
                input.focus();
                
                function saveValue() {
                    const newVal = input.value.trim() || '-';
                    td.innerHTML = '';
                    td.textContent = newVal;
                    
                    let overrides = {};
                    try {
                        overrides = JSON.parse(localStorage.getItem('ai-model-spec-overrides') || '{}');
                    } catch(err) {}
                    
                    if (!overrides[provider]) overrides[provider] = {};
                    if (!overrides[provider][modelVal]) overrides[provider][modelVal] = {};
                    
                    overrides[provider][modelVal][specName] = newVal;
                    localStorage.setItem('ai-model-spec-overrides', JSON.stringify(overrides));
                    
                    makeSpecCellEditable(td, provider, modelVal, specName, newVal);
                    updateRateLimitsUI();
                }
                
                input.onkeydown = function(evt) {
                    if (evt.key === 'Enter') {
                        saveValue();
                    } else if (evt.key === 'Escape') {
                        td.innerHTML = '';
                        td.textContent = currentValue;
                        makeSpecCellEditable(td, provider, modelVal, specName, currentValue);
                    }
                };
                
                input.onblur = saveValue;
            };
        }
        function makeUsedRequestsCellEditable(td, provider, modelVal, currentValue) {
            td.style.cursor = 'pointer';
            td.title = 'Click to edit used requests count';
            td.onclick = function(e) {
                if (td.querySelector('input')) return;
                
                const input = document.createElement('input');
                input.type = 'number';
                input.min = '0';
                input.value = currentValue;
                input.style.cssText = 'width: 100%; box-sizing: border-box; text-align: center; font-size: 0.72rem; padding: 2px; background: var(--bg-sidebar); border: 1px solid var(--accent-color); border-radius: 4px; color: var(--text-primary); outline: none;';
                
                td.textContent = '';
                td.appendChild(input);
                input.focus();
                
                async function saveValue() {
                    const newVal = parseInt(input.value) || 0;
                    td.innerHTML = '';
                    td.textContent = newVal;
                    
                    try {
                        const res = await fetch('/api/ai-usage/set-requests', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                provider: provider,
                                model: modelVal,
                                count: newVal
                            })
                        });
                        if (res.ok) {
                            const accLabel = getActiveAccountLabel(provider) || 'default';
                            const historyKey = `ai-usage-history-${provider}-${accLabel}-${modelVal}`;
                            let history = [];
                            if (newVal > 0) {
                                const now = Date.now();
                                for (let i = 0; i < newVal; i++) {
                                    history.push({ timestamp: now - i * 1000, tokens: 0 });
                                }
                            }
                            localStorage.setItem(historyKey, JSON.stringify(history));
                        }
                    } catch(err) {
                        console.error("Failed to sync used requests to server", err);
                    }
                    
                    updateRateLimitsUI();
                    syncAIModelDropdown();
                    renderFilterModelsList();
                }
                
                input.onkeydown = function(evt) {
                    if (evt.key === 'Enter') {
                        saveValue();
                    } else if (evt.key === 'Escape') {
                        td.innerHTML = '';
                        td.textContent = currentValue;
                        makeUsedRequestsCellEditable(td, provider, modelVal, currentValue);
                    }
                };
                
                input.onblur = saveValue;
            };
        }

        function getModelSpec(provider, modelVal) {
            let spec = null;
            if (provider === 'groq') {
                spec = GROQ_MODEL_SPECS[modelVal];
            } else if (provider === 'gemini') {
                spec = GEMINI_MODEL_SPECS[modelVal];
            } else if (provider === 'openrouter') {
                spec = { rpm: 'Unlimited', rpd: 50, tpm: 'Unlimited', tpd: 'Unlimited' };
            }
            spec = spec ? {...spec} : { rpm: '-', rpd: '-', tpm: '-', tpd: '-' };

            try {
                const overrides = JSON.parse(localStorage.getItem('ai-model-spec-overrides') || '{}');
                if (overrides[provider] && overrides[provider][modelVal]) {
                    Object.assign(spec, overrides[provider][modelVal]);
                }
            } catch(e) {}
            return spec;
        }

        let activeSortCol = 'name';
        let activeSortDir = 'asc';

        function handleSort(colName) {
            if (activeSortCol === colName) {
                activeSortDir = activeSortDir === 'asc' ? 'desc' : 'asc';
            } else {
                activeSortCol = colName;
                activeSortDir = 'asc';
            }
            renderFilterModelsList();
        }

        function getModelSpeeds() {
            try {
                return JSON.parse(localStorage.getItem('ai-model-speeds') || '{}');
            } catch(e) {
                return {};
            }
        }

        function saveModelSpeeds(speeds) {
            localStorage.setItem('ai-model-speeds', JSON.stringify(speeds));
        }

        function handleSpeedHeaderRightClick(e) {
            e.preventDefault();
            const val = prompt("Enter speed to set for all models of this provider (Fast, Medium, Slow):");
            if (!val) return;
            const cleanVal = val.trim().toLowerCase();
            let finalVal = '';
            if (cleanVal === 'fast') finalVal = 'Fast';
            else if (cleanVal === 'medium') finalVal = 'Medium';
            else if (cleanVal === 'slow') finalVal = 'Slow';
            else if (cleanVal === 'none') finalVal = 'None';
            else {
                alert("Invalid speed value. Please use Fast, Medium, Slow, or None.");
                return;
            }

            const provider = activeFilterTab || 'gemini';
            const models = getMergedAIModels(provider);
            const speeds = getModelSpeeds();
            if (!speeds[provider]) speeds[provider] = {};
            
            models.forEach(m => {
                speeds[provider][m.val] = finalVal;
            });
            saveModelSpeeds(speeds);
            renderFilterModelsList();
        }

        function handleSpecHeaderRightClick(e, specName) {
            e.preventDefault();
            const val = prompt(`Enter value to set for all models' ${specName.toUpperCase()}:`);
            if (val === null) return;
            const newVal = val.trim() || '-';

            const provider = activeFilterTab || 'gemini';
            const models = getMergedAIModels(provider);
            
            let overrides = {};
            try {
                overrides = JSON.parse(localStorage.getItem('ai-model-spec-overrides') || '{}');
            } catch(err) {}
            
            if (!overrides[provider]) overrides[provider] = {};

            models.forEach(m => {
                if (!overrides[provider][m.val]) overrides[provider][m.val] = {};
                overrides[provider][m.val][specName] = newVal;
            });

            localStorage.setItem('ai-model-spec-overrides', JSON.stringify(overrides));
            renderFilterModelsList();
            updateRateLimitsUI();
        }

        function renderFilterModelsList() {
            const container = document.getElementById('ai-filter-models-list');
            if (!container) return;
            container.innerHTML = '';
            
            const models = getMergedAIModels(activeFilterTab);
            const searchInput = document.getElementById('ai-model-filter-search');
            const searchQuery = (searchInput ? searchInput.value : '').toLowerCase().trim();
            let filteredModels = models.filter(m => 
                !searchQuery || 
                m.label.toLowerCase().includes(searchQuery) || 
                m.val.toLowerCase().includes(searchQuery)
            );

            const hiddenObj = getHiddenModels();
            const hiddenList = hiddenObj[activeFilterTab] || [];

            const parseLimitVal = (val) => {
                if (!val) return 0;
                if (typeof val === 'number') return val;
                const clean = String(val).toUpperCase().trim();
                if (clean === 'UNLIMITED' || clean === '-') return Infinity;
                const num = parseFloat(clean);
                if (isNaN(num)) return 0;
                if (clean.includes('K')) return num * 1000;
                if (clean.includes('M')) return num * 1000000;
                return num;
            };

            // Sort filtered models
            filteredModels.sort((a, b) => {
                const bookmarks = getBookmarkedModels();
                const isBookmarkedA = bookmarks.includes(a.val);
                const isBookmarkedB = bookmarks.includes(b.val);
                
                // If sorting by columns other than 'bookmark', bookmarked models ALWAYS float to the top
                if (activeSortCol !== 'bookmark') {
                    if (isBookmarkedA !== isBookmarkedB) {
                        return isBookmarkedA ? -1 : 1;
                    }
                }

                let valA, valB;
                if (activeSortCol === 'bookmark') {
                    valA = isBookmarkedA ? 1 : 0;
                    valB = isBookmarkedB ? 1 : 0;
                } else if (activeSortCol === 'pct') {
                    const specA = getModelSpec(activeFilterTab, a.val) || {};
                    const usageA = getCalculatedUsage(activeFilterTab, a.val);
                    const specB = getModelSpec(activeFilterTab, b.val) || {};
                    const usageB = getCalculatedUsage(activeFilterTab, b.val);
                    
                    const getPctVal = (spec, usage) => {
                        const limitRPD = parseLimitVal(spec.rpd);
                        if (limitRPD && limitRPD !== Infinity && limitRPD > 0) {
                            const used = usage.requestsLastDay || 0;
                            return Math.max(0, Math.min(100, Math.round(((limitRPD - used) / limitRPD) * 100)));
                        }
                        return -1;
                    };
                    valA = getPctVal(specA, usageA);
                    valB = getPctVal(specB, usageB);
                } else if (activeSortCol === 'used_rpd') {
                    const usageA = getCalculatedUsage(activeFilterTab, a.val);
                    const usageB = getCalculatedUsage(activeFilterTab, b.val);
                    valA = usageA.requestsLastDay || 0;
                    valB = usageB.requestsLastDay || 0;
                } else if (activeSortCol === 'visible') {
                    valA = !hiddenList.includes(a.val) ? 1 : 0;
                    valB = !hiddenList.includes(b.val) ? 1 : 0;
                } else if (activeSortCol === 'speed') {
                    const speeds = getModelSpeeds();
                    const providerSpeeds = speeds[activeFilterTab] || {};
                    valA = (providerSpeeds[a.val] || 'Medium').toLowerCase();
                    valB = (providerSpeeds[b.val] || 'Medium').toLowerCase();
                } else if (activeSortCol === 'name') {
                    valA = a.label.toLowerCase();
                    valB = b.label.toLowerCase();
                } else {
                    const specA = getModelSpec(activeFilterTab, a.val)[activeSortCol];
                    const specB = getModelSpec(activeFilterTab, b.val)[activeSortCol];
                    
                    const getNumericValue = (val) => {
                        if (!val || val === '-') return -1;
                        if (val === 'Unlimited') return Infinity;
                        let num = parseFloat(val);
                        if (isNaN(num)) return -1;
                        if (String(val).toUpperCase().includes('M')) return num * 1000000;
                        if (String(val).toUpperCase().includes('K')) return num * 1000;
                        return num;
                    };
                    valA = getNumericValue(specA);
                    valB = getNumericValue(specB);
                }

                if (valA === valB) return 0;
                let comparison = valA > valB ? 1 : -1;
                return activeSortDir === 'asc' ? comparison : -comparison;
            });

            if (filteredModels.length === 0) {
                container.innerHTML = '<div style="text-align:center; font-size:0.8rem; color:var(--text-muted); padding:16px;">No matching models found</div>';
                return;
            }

            const table = document.createElement('table');
            table.style.cssText = 'width:100%; border-collapse:collapse; font-size:0.75rem; color:var(--text-primary); position:relative;';

            const thead = document.createElement('thead');
            thead.style.cssText = 'position: sticky; top: 0; z-index: 100; background: var(--bg-sidebar);';

            const thStyleBase = 'padding:8px; font-weight:600; color:var(--text-secondary); cursor:pointer; user-select:none; transition: color 0.15s; position: sticky; top: 0; background: var(--bg-sidebar); border-bottom: 1px solid var(--border-color);';
            const getHeaderIndicator = (colId) => {
                if (activeSortCol !== colId) return '';
                return activeSortDir === 'asc' ? ' ▲' : ' ▼';
            };

            const eyeSvg = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align: middle;"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
            const starSvg = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align: middle;"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;

            thead.innerHTML = `
                <tr style="background: var(--bg-sidebar);">
                    <th onclick="handleSort('visible')" style="${thStyleBase} text-align:center; width:50px;" title="Sort by visibility">${eyeSvg}${getHeaderIndicator('visible')}</th>
                    <th onclick="handleSort('bookmark')" style="${thStyleBase} text-align:center; width:50px;" title="Sort by bookmarked status">${starSvg}${getHeaderIndicator('bookmark')}</th>
                    <th onclick="handleSort('name')" style="${thStyleBase} text-align:left;">Model Name${getHeaderIndicator('name')}</th>
                    <th oncontextmenu="handleSpeedHeaderRightClick(event)" onclick="handleSort('speed')" style="${thStyleBase} text-align:center; width:95px;" title="Right-click to bulk set Speed">Speed${getHeaderIndicator('speed')}</th>
                    <th onclick="handleSort('pct')" style="${thStyleBase} text-align:center; width:45px;" title="Remaining Requests %">%${getHeaderIndicator('pct')}</th>
                    <th oncontextmenu="handleSpecHeaderRightClick(event, 'rpd')" onclick="handleSort('rpd')" style="${thStyleBase} text-align:center; width:55px;" title="Right-click to bulk set RPD">RPD${getHeaderIndicator('rpd')}</th>
                    <th onclick="handleSort('used_rpd')" style="${thStyleBase} text-align:center; width:55px;" title="Used daily requests. Click to edit">Used${getHeaderIndicator('used_rpd')}</th>
                    <th oncontextmenu="handleSpecHeaderRightClick(event, 'rpm')" onclick="handleSort('rpm')" style="${thStyleBase} text-align:center; width:50px;" title="Right-click to bulk set RPM">RPM${getHeaderIndicator('rpm')}</th>
                    <th oncontextmenu="handleSpecHeaderRightClick(event, 'tpd')" onclick="handleSort('tpd')" style="${thStyleBase} text-align:center; width:60px;" title="Right-click to bulk set TPD">TPD${getHeaderIndicator('tpd')}</th>
                    <th oncontextmenu="handleSpecHeaderRightClick(event, 'tpm')" onclick="handleSort('tpm')" style="${thStyleBase} text-align:center; width:60px;" title="Right-click to bulk set TPM">TPM${getHeaderIndicator('tpm')}</th>
                </tr>
            `;
            table.appendChild(thead);

            const tbody = document.createElement('tbody');
            filteredModels.forEach(m => {
                const spec = getModelSpec(activeFilterTab, m.val);
                
                const tr = document.createElement('tr');
                tr.style.cssText = 'border-bottom:1px solid rgba(255,255,255,0.04); transition: background-color 0.15s;';
                tr.onmouseenter = () => tr.style.backgroundColor = 'rgba(255,255,255,0.02)';
                tr.onmouseleave = () => tr.style.backgroundColor = 'transparent';

                const isVisible = !hiddenList.includes(m.val);
                const tdVisible = document.createElement('td');
                tdVisible.style.cssText = 'padding:6px 8px; text-align:center; cursor:pointer;';
                tdVisible.innerHTML = isVisible ? `
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" title="Visible (Click to hide)"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                ` : `
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" title="Hidden (Click to show)"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                `;
                tdVisible.onclick = () => {
                    const hidden = getHiddenModels();
                    if (!hidden[activeFilterTab]) hidden[activeFilterTab] = [];
                    const isCurrentlyVisible = !hidden[activeFilterTab].includes(m.val);
                    if (isCurrentlyVisible) {
                        hidden[activeFilterTab].push(m.val);
                    } else {
                        hidden[activeFilterTab] = hidden[activeFilterTab].filter(v => v !== m.val);
                    }
                    saveHiddenModels(hidden);
                    
                    const isNowVisible = !hidden[activeFilterTab].includes(m.val);
                    tdVisible.innerHTML = isNowVisible ? `
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" title="Visible (Click to hide)"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                    ` : `
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" title="Hidden (Click to show)"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                    `;
                    handleAIProviderChange();
                };
                tr.appendChild(tdVisible);

                const bookmarks = getBookmarkedModels();
                const isBookmarked = bookmarks.includes(m.val);
                const tdBookmark = document.createElement('td');
                tdBookmark.style.cssText = 'padding:6px 8px; text-align:center; cursor:pointer;';
                tdBookmark.innerHTML = isBookmarked ? `
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="#f59e0b" stroke="#f59e0b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" title="Unbookmark model"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                ` : `
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" title="Bookmark model"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                `;
                tdBookmark.onclick = () => {
                    let bList = getBookmarkedModels();
                    const isCurrentlyBookmarked = bList.includes(m.val);
                    if (isCurrentlyBookmarked) {
                        bList = bList.filter(v => v !== m.val);
                    } else {
                        if (!bList.includes(m.val)) bList.push(m.val);
                    }
                    saveBookmarkedModels(bList);
                    
                    const isNowBookmarked = bList.includes(m.val);
                    tdBookmark.innerHTML = isNowBookmarked ? `
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="#f59e0b" stroke="#f59e0b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" title="Unbookmark model"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                    ` : `
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" title="Bookmark model"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                    `;
                    updateAIModelDropdown(activeFilterTab);
                };
                tr.appendChild(tdBookmark);

                const tdName = document.createElement('td');
                tdName.style.cssText = 'padding:6px 8px; font-weight:500; font-family:monospace; max-width:200px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
                tdName.textContent = m.label;
                tdName.title = m.val;
                tr.appendChild(tdName);

                // Speed dropdown column
                const speeds = getModelSpeeds();
                const providerSpeeds = speeds[activeFilterTab] || {};
                const currentSpeed = providerSpeeds[m.val] || 'Medium';

                const tdSpeed = document.createElement('td');
                tdSpeed.style.cssText = 'padding:4px 4px; text-align:center;';
                
                const select = document.createElement('select');
                const updateSelectColor = (val) => {
                    if (val === 'Fast') {
                        select.style.color = '#60a5fa';
                    } else if (val === 'Medium') {
                        select.style.color = '#f59e0b';
                    } else if (val === 'Slow') {
                        select.style.color = '#f87171';
                    } else if (val === 'None') {
                        select.style.color = 'var(--text-secondary)';
                    } else {
                        select.style.color = 'var(--text-primary)';
                    }
                };

                select.style.cssText = 'background:var(--bg-main) url("data:image/svg+xml;utf8,<svg fill=\'%23a1a1aa\' height=\'10\' viewBox=\'0 0 24 24\' width=\'10\' xmlns=\'http://www.w3.org/2000/svg\'><path d=\'M7 10l5 5 5-5z\'/></svg>") no-repeat right 4px center; border:1px solid var(--border-color); border-radius:6px; font-size:0.7rem; padding:2px 14px 2px 4px; outline:none; cursor:pointer; width:100%; appearance:none; -webkit-appearance:none; font-weight:600; text-align-last: center;';
                updateSelectColor(currentSpeed);
                
                ['Fast', 'Medium', 'Slow', 'None'].forEach(optVal => {
                    const opt = document.createElement('option');
                    opt.value = optVal;
                    opt.textContent = optVal;
                    opt.style.background = 'var(--bg-sidebar)';
                    opt.style.color = optVal === 'Fast' ? '#60a5fa' : optVal === 'Medium' ? '#f59e0b' : optVal === 'Slow' ? '#f87171' : 'var(--text-secondary)';
                    if (optVal === currentSpeed) {
                        opt.selected = true;
                    }
                    select.appendChild(opt);
                });
                
                select.onchange = () => {
                    const updatedSpeeds = getModelSpeeds();
                    if (!updatedSpeeds[activeFilterTab]) updatedSpeeds[activeFilterTab] = {};
                    updatedSpeeds[activeFilterTab][m.val] = select.value;
                    saveModelSpeeds(updatedSpeeds);
                    updateSelectColor(select.value);
                };
                
                tdSpeed.appendChild(select);
                tr.appendChild(tdSpeed);
                
                // Add % usage tag cell
                const tdPct = document.createElement('td');
                tdPct.style.cssText = 'padding:6px 8px; text-align:center; font-weight:700; font-size:0.68rem;';
                const limitRPD = parseLimitVal(spec.rpd);
                const usage = getCalculatedUsage(activeFilterTab, m.val);
                const customSignToggle = localStorage.getItem('ai-custom-fallback-sign-toggle') === 'true';
                const customSignText = localStorage.getItem('ai-custom-fallback-sign-text') || '∞';
                const defaultSign = customSignToggle ? customSignText : '∞';
                
                if (limitRPD && limitRPD !== Infinity && limitRPD > 0) {
                    const used = usage.requestsLastDay || 0;
                    const pct = Math.max(0, Math.min(100, Math.round(((limitRPD - used) / limitRPD) * 100)));
                    tdPct.textContent = `${pct}%`;
                    if (pct > 50) {
                        tdPct.style.color = '#10b981';
                    } else if (pct >= 10) {
                        tdPct.style.color = '#f59e0b';
                    } else {
                        tdPct.style.color = '#f87171';
                    }
                } else {
                    tdPct.textContent = defaultSign;
                    tdPct.style.color = 'var(--text-muted)';
                }
                tr.appendChild(tdPct);

                const tdRPD = document.createElement('td');
                tdRPD.style.cssText = 'padding:6px 8px; text-align:center; color: #f59e0b; font-weight: 500;';
                const valRPD = spec.rpd || '-';
                tdRPD.textContent = valRPD;
                makeSpecCellEditable(tdRPD, activeFilterTab, m.val, 'rpd', valRPD);
                tr.appendChild(tdRPD);

                const tdUsedRPD = document.createElement('td');
                tdUsedRPD.style.cssText = 'padding:6px 8px; text-align:center; color: var(--text-secondary); font-weight: 500;';
                const valUsedRPD = usage.requestsLastDay || 0;
                tdUsedRPD.textContent = valUsedRPD;
                makeUsedRequestsCellEditable(tdUsedRPD, activeFilterTab, m.val, valUsedRPD);
                tr.appendChild(tdUsedRPD);

                const tdRPM = document.createElement('td');
                tdRPM.style.cssText = 'padding:6px 8px; text-align:center; color: #3b82f6; font-weight: 500;';
                const valRPM = spec.rpm || '-';
                tdRPM.textContent = valRPM;
                makeSpecCellEditable(tdRPM, activeFilterTab, m.val, 'rpm', valRPM);
                tr.appendChild(tdRPM);

                const tdTPD = document.createElement('td');
                tdTPD.style.cssText = 'padding:6px 8px; text-align:center; color: #ef4444; font-weight: 500;';
                const valTPD = spec.tpd || '-';
                tdTPD.textContent = valTPD;
                makeSpecCellEditable(tdTPD, activeFilterTab, m.val, 'tpd', valTPD);
                tr.appendChild(tdTPD);

                const tdTPM = document.createElement('td');
                tdTPM.style.cssText = 'padding:6px 8px; text-align:center; color: #10b981; font-weight: 500;';
                const valTPM = spec.tpm || '-';
                tdTPM.textContent = valTPM;
                makeSpecCellEditable(tdTPM, activeFilterTab, m.val, 'tpm', valTPM);
                tr.appendChild(tdTPM);

                tbody.appendChild(tr);
            });
            table.appendChild(tbody);
            container.appendChild(table);
        }

        function toggleAllModelsFilter(showAll) {
            const hidden = getHiddenModels();
            const models = getMergedAIModels(activeFilterTab);
            
            if (showAll) {
                hidden[activeFilterTab] = [];
            } else {
                hidden[activeFilterTab] = models.map(m => m.val);
            }
            saveHiddenModels(hidden);
            renderFilterModelsList();
        }

        function toggleAIProviderDropdown() {
            const menu = document.getElementById('ai-provider-dd-menu');
            const isOpen = menu.style.display === 'block';
            closeAIDropdowns();
            if (!isOpen) {
                menu.style.display = 'block';
                setTimeout(() => document.addEventListener('click', _aiProviderOutside), 0);
            }
        }
        function _aiProviderOutside(e) {
            if (!document.getElementById('ai-provider-dd-container').contains(e.target)) {
                document.getElementById('ai-provider-dd-menu').style.display = 'none';
                document.removeEventListener('click', _aiProviderOutside);
            }
        }

        let globalSystemPrompts = [];
        let globalActiveSystemPromptId = "";
        let globalSystemPromptBtnStyle = {};

        function getActiveSystemPromptId() {
            return globalActiveSystemPromptId;
        }

        async function saveActiveSystemPromptId(id) {
            globalActiveSystemPromptId = id;
            try {
                await fetch('/api/active-system-prompt-id', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ active_id: id })
                });
            } catch(e) {
                console.error("Failed to save active system prompt ID on server:", e);
            }
        }

        async function uploadPromptButtonsStyle(style) {
            try {
                await fetch('/api/system-prompt-btn-style', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(style)
                });
            } catch(e) {
                console.error("Failed to save system prompt button style on server:", e);
            }
        }

        async function fetchSystemPromptsConfig() {
            try {
                migrateOldSystemPrompt();
                
                let res = await fetch('/api/system-prompts');
                if (res.ok) {
                    let data = await res.json();
                    globalSystemPrompts = data.prompts || [];
                }
                
                // Force active system prompt to None ("") on startup/refresh
                globalActiveSystemPromptId = "";
                localStorage.setItem('ai-active-system-prompt-id', '');
                try {
                    await fetch('/api/active-system-prompt-id', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ active_id: '' })
                    });
                } catch(e) {}
                
                res = await fetch('/api/system-prompt-btn-style');
                if (res.ok) {
                    globalSystemPromptBtnStyle = await res.json();
                }
                
                const localPrompts = JSON.parse(localStorage.getItem('ai-system-prompts') || '[]');
                const localStyle = JSON.parse(localStorage.getItem('ai-system-prompt-btn-style') || '{}');
                
                let needsUpload = false;
                if (globalSystemPrompts.length === 0 && localPrompts.length > 0) {
                    globalSystemPrompts = localPrompts;
                    needsUpload = true;
                }
                if (Object.keys(globalSystemPromptBtnStyle).length === 0 && Object.keys(localStyle).length > 0) {
                    globalSystemPromptBtnStyle = localStyle;
                    needsUpload = true;
                }
                
                if (needsUpload) {
                    await saveCustomSystemPrompts(globalSystemPrompts);
                    await uploadPromptButtonsStyle(globalSystemPromptBtnStyle);
                }
            } catch(e) {
                console.error("Error fetching system prompts config:", e);
            }
        }

        function getCustomSystemPrompts() {
            return globalSystemPrompts;
        }

        async function saveCustomSystemPrompts(list) {
            globalSystemPrompts = list;
            try {
                await fetch('/api/system-prompts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ prompts: list })
                });
            } catch(e) {
                console.error("Failed to save system prompts on server:", e);
            }
        }

        function migrateOldSystemPrompt() {
            const oldPrompt = localStorage.getItem('ai-system-prompt') || '';
            const promptsList = localStorage.getItem('ai-system-prompts');
            if (oldPrompt.trim() && !promptsList) {
                const newId = 'sp-migrated';
                const list = [{ id: newId, name: 'Saved Prompt', text: oldPrompt }];
                localStorage.setItem('ai-system-prompts', JSON.stringify(list));
                localStorage.setItem('ai-active-system-prompt-id', newId);
                localStorage.removeItem('ai-system-prompt');
            }
        }

        function getPromptButtonsStyle() {
            return globalSystemPromptBtnStyle;
        }

        async function savePromptButtonsStyle() {
            const style = {
                bg: document.getElementById('prompt-style-bg').value,
                fg: document.getElementById('prompt-style-fg').value,
                borderColor: document.getElementById('prompt-style-border-color').value,
                inactiveBg: document.getElementById('prompt-style-inactive-bg').value,
                inactiveFg: document.getElementById('prompt-style-inactive-fg').value,
                inactiveBorderColor: document.getElementById('prompt-style-inactive-border-color').value,
                borderWidth: document.getElementById('prompt-style-border-width').value,
                borderRadius: document.getElementById('prompt-style-border-radius').value || '6px',
                fontFamily: document.getElementById('prompt-style-font-family').value
            };
            globalSystemPromptBtnStyle = style;
            await uploadPromptButtonsStyle(style);
            populateSystemPromptsDropdown();
        }

        function initPromptButtonsStyleInputs() {
            const style = getPromptButtonsStyle();
            document.getElementById('prompt-style-bg').value = style.bg || '#3b82f6';
            document.getElementById('prompt-style-fg').value = style.fg || '#ffffff';
            document.getElementById('prompt-style-border-color').value = style.borderColor || '#3b82f6';
            document.getElementById('prompt-style-inactive-bg').value = style.inactiveBg || '#0f131a';
            document.getElementById('prompt-style-inactive-fg').value = style.inactiveFg || '#64748b';
            document.getElementById('prompt-style-inactive-border-color').value = style.inactiveBorderColor || '#232c3d';
            document.getElementById('prompt-style-border-width').value = style.borderWidth || '1px';
            document.getElementById('prompt-style-border-radius').value = style.borderRadius || '6px';
            
            selectedPromptFontValue = style.fontFamily || 'sans-serif';
            document.getElementById('prompt-style-font-family').value = selectedPromptFontValue;
            let cleanLabel = selectedPromptFontValue.replace(/'/g, "").replace(/"/g, "").split(",")[0].trim();
            document.getElementById('prompt-selected-font-label').textContent = cleanLabel;
        }

        let selectedPromptFontValue = 'sans-serif';

        function togglePromptFontDropdown() {
            const container = document.getElementById('prompt-font-select-container');
            const dropdown = document.getElementById('prompt-font-dropdown-list');
            const searchInput = document.getElementById('prompt-font-search-input');
            
            const isOpen = container.classList.contains('open');
            if (isOpen) {
                closePromptFontDropdown();
            } else {
                container.classList.add('open');
                dropdown.style.display = 'flex';
                searchInput.value = '';
                renderPromptFontOptions();
                searchInput.focus();
                
                setTimeout(() => {
                    document.addEventListener('click', handlePromptFontOutsideClick);
                }, 0);
            }
        }

        function closePromptFontDropdown() {
            const container = document.getElementById('prompt-font-select-container');
            const dropdown = document.getElementById('prompt-font-dropdown-list');
            if (container) container.classList.remove('open');
            if (dropdown) dropdown.style.display = 'none';
            document.removeEventListener('click', handlePromptFontOutsideClick);
        }

        function handlePromptFontOutsideClick(e) {
            const container = document.getElementById('prompt-font-select-container');
            if (container && !container.contains(e.target)) {
                closePromptFontDropdown();
            }
        }

        function filterPromptFontOptions() {
            const searchInput = document.getElementById('prompt-font-search-input');
            renderPromptFontOptions(searchInput.value);
        }

        function renderPromptFontOptions(filterText = '') {
            const listContainer = document.getElementById('prompt-font-options-list');
            if (!listContainer) return;
            
            listContainer.innerHTML = '';
            
            const lowerFilter = filterText.toLowerCase();
            const baseFonts = ['sans-serif', 'monospace', 'serif', 'cursive', 'fantasy'];
            const allFonts = Array.from(new Set([...baseFonts, ...(typeof systemFonts !== 'undefined' ? systemFonts : [])]));
            
            const filteredFonts = allFonts.filter(font => font.toLowerCase().includes(lowerFilter));
            
            filteredFonts.forEach(font => {
                let fontVal = font;
                if (font.includes(' ') && !font.startsWith("'") && !font.startsWith('"')) {
                    fontVal = `'${font}'`;
                }
                
                const isSelected = (fontVal === selectedPromptFontValue);
                
                const optionDiv = document.createElement('div');
                optionDiv.style.cssText = 'padding: 6px 10px; font-size: 0.72rem; cursor: pointer; display: flex; align-items: center; justify-content: space-between; border-radius: 4px; color: var(--text-primary); transition: all 0.15s; margin: 2px 4px;';
                optionDiv.onclick = () => selectPromptFont(fontVal);
                
                optionDiv.innerHTML = `
                    <span style="font-family: ${fontVal};">${font}</span>
                    ${isSelected ? '<span style="font-size: 0.7rem; color: var(--accent-color);">✓</span>' : ''}
                `;
                
                optionDiv.onmouseenter = () => optionDiv.style.backgroundColor = 'rgba(255,255,255,0.06)';
                optionDiv.onmouseleave = () => optionDiv.style.backgroundColor = isSelected ? 'rgba(37, 99, 235, 0.12)' : 'transparent';
                if (isSelected) {
                    optionDiv.style.backgroundColor = 'rgba(37, 99, 235, 0.12)';
                }
                
                listContainer.appendChild(optionDiv);
            });
            
            if (filteredFonts.length === 0) {
                const noResult = document.createElement('div');
                noResult.style.padding = '8px 10px';
                noResult.style.fontSize = '0.7rem';
                noResult.style.color = 'var(--text-secondary)';
                noResult.style.textAlign = 'center';
                noResult.textContent = 'No matching fonts';
                listContainer.appendChild(noResult);
            }
        }

        function selectPromptFont(fontVal) {
            selectedPromptFontValue = fontVal;
            document.getElementById('prompt-style-font-family').value = fontVal;
            
            let cleanLabel = fontVal.replace(/'/g, "").replace(/"/g, "").split(",")[0].trim();
            document.getElementById('prompt-selected-font-label').textContent = cleanLabel;
            
            closePromptFontDropdown();
            savePromptButtonsStyle();
        }

        function populateSystemPromptsDropdown() {
            const container = document.getElementById('ai-system-prompt-buttons-container');
            if (!container) return;
            container.innerHTML = '';
            
            const list = getCustomSystemPrompts();
            const activeId = getActiveSystemPromptId();
            const btnStyle = getPromptButtonsStyle();
            
            const customBg = btnStyle.bg || '#3b82f6';
            const customFg = btnStyle.fg || '#ffffff';
            const customBorderColor = btnStyle.borderColor || '#3b82f6';
            const customBorderWidth = btnStyle.borderWidth || '1px';
            const customBorderRadius = btnStyle.borderRadius || '6px';
            
            const inactiveBg = btnStyle.inactiveBg || '#0f131a';
            const inactiveFg = btnStyle.inactiveFg || '#64748b';
            const inactiveBorderColor = btnStyle.inactiveBorderColor || '#232c3d';
            
            const fontFamily = btnStyle.fontFamily || 'sans-serif';
            
            const applyCustomStyle = (btn, isActive) => {
                btn.style.fontFamily = fontFamily;
                btn.style.borderRadius = customBorderRadius;
                btn.style.borderWidth = customBorderWidth;
                btn.style.borderStyle = customBorderWidth === '0px' ? 'none' : 'solid';
                if (isActive) {
                    btn.style.backgroundColor = customBg;
                    btn.style.color = customFg;
                    btn.style.borderColor = customBorderColor;
                } else {
                    btn.style.backgroundColor = inactiveBg;
                    btn.style.color = inactiveFg;
                    btn.style.borderColor = inactiveBorderColor;
                }
            };
            
            // Standard "(No Prompt)" button
            const noneBtn = document.createElement('button');
            noneBtn.textContent = 'None';
            noneBtn.title = 'No System Prompt';
            noneBtn.style.cssText = 'padding: 4px 10px; font-size: 0.72rem; cursor: pointer; transition: all 0.15s; outline: none; flex-shrink: 0;';
            applyCustomStyle(noneBtn, activeId === '');
            
            noneBtn.onclick = async () => {
                await saveActiveSystemPromptId('');
                populateSystemPromptsDropdown();
            };
            container.appendChild(noneBtn);
            
            list.forEach(p => {
                const btn = document.createElement('button');
                btn.textContent = p.name;
                btn.title = p.text;
                btn.style.cssText = 'padding: 4px 10px; font-size: 0.72rem; cursor: pointer; transition: all 0.15s; outline: none; flex-shrink: 0;';
                applyCustomStyle(btn, activeId === p.id);
                
                btn.onclick = async () => {
                    await saveActiveSystemPromptId(p.id);
                    populateSystemPromptsDropdown();
                };
                container.appendChild(btn);
            });
        }

        function openAISystemPromptModal(focusNew = false) {
            closeAICopilotPopover();
            document.getElementById('ai-system-prompt-modal').classList.add('show');
            resetPromptForm();
            renderSavedPromptsList();
            initPromptButtonsStyleInputs();
            if (focusNew) {
                setTimeout(() => {
                    const input = document.getElementById('prompt-name-input');
                    if (input) input.focus();
                }, 100);
            }
        }

        function closeAISystemPromptModal() {
            document.getElementById('ai-system-prompt-modal').classList.remove('show');
        }

        function renderSavedPromptsList() {
            const container = document.getElementById('saved-prompts-list');
            if (!container) return;
            container.innerHTML = '';
            
            const list = getCustomSystemPrompts();
            if (list.length === 0) {
                container.innerHTML = '<div style="text-align:center; font-size:0.75rem; color:var(--text-muted); padding:16px;">No saved system prompts</div>';
                return;
            }
            
            list.forEach(p => {
                const item = document.createElement('div');
                item.style.cssText = 'background:var(--bg-main); border:1px solid var(--border-color); border-radius:6px; padding:8px; display:flex; flex-direction:column; gap:4px; margin-bottom: 4px;';
                
                const header = document.createElement('div');
                header.style.cssText = 'display:flex; justify-content:space-between; align-items:center;';
                
                const nameEl = document.createElement('span');
                nameEl.style.cssText = 'font-weight:600; font-size:0.75rem; color:var(--text-primary);';
                nameEl.textContent = p.name;
                header.appendChild(nameEl);
                
                const actions = document.createElement('div');
                actions.style.cssText = 'display:flex; gap:6px;';
                
                // Edit button
                const editBtn = document.createElement('button');
                editBtn.innerHTML = '✏️';
                editBtn.title = 'Edit prompt';
                editBtn.style.cssText = 'background:none; border:none; cursor:pointer; font-size:0.72rem; padding:2px;';
                editBtn.onclick = () => loadPromptForEdit(p.id, p.name, p.text);
                actions.appendChild(editBtn);
                
                // Delete button
                const delBtn = document.createElement('button');
                delBtn.innerHTML = '🗑️';
                delBtn.title = 'Delete prompt';
                delBtn.style.cssText = 'background:none; border:none; cursor:pointer; font-size:0.72rem; padding:2px;';
                delBtn.onclick = () => deleteCustomPrompt(p.id);
                actions.appendChild(delBtn);
                
                header.appendChild(actions);
                item.appendChild(header);
                
                const textEl = document.createElement('div');
                textEl.style.cssText = 'font-size:0.7rem; color:var(--text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:420px;';
                textEl.textContent = p.text;
                item.appendChild(textEl);
                
                container.appendChild(item);
            });
        }

        function loadPromptForEdit(id, name, text) {
            document.getElementById('edit-prompt-id').value = id;
            document.getElementById('prompt-name-input').value = name;
            document.getElementById('prompt-text-input').value = text;
            document.getElementById('prompt-form-title').textContent = 'Edit Prompt';
            document.getElementById('cancel-prompt-edit-btn').style.display = 'inline-block';
            document.getElementById('prompt-name-input').focus();
        }

        function resetPromptForm() {
            document.getElementById('edit-prompt-id').value = '';
            document.getElementById('prompt-name-input').value = '';
            document.getElementById('prompt-text-input').value = '';
            document.getElementById('prompt-form-title').textContent = 'Create New Prompt';
            document.getElementById('cancel-prompt-edit-btn').style.display = 'none';
        }

        async function saveCustomPrompt() {
            const idVal = document.getElementById('edit-prompt-id').value;
            const nameVal = document.getElementById('prompt-name-input').value.trim();
            const textVal = document.getElementById('prompt-text-input').value.trim();
            
            if (!nameVal || !textVal) {
                alert('Please enter both prompt name and text.');
                return;
            }
            
            let list = getCustomSystemPrompts();
            if (idVal) {
                list = list.map(p => p.id === idVal ? { id: idVal, name: nameVal, text: textVal } : p);
            } else {
                const newId = 'sp-' + Date.now();
                list.push({ id: newId, name: nameVal, text: textVal });
                if (list.length === 1) {
                    await saveActiveSystemPromptId(newId);
                }
            }
            
            await saveCustomSystemPrompts(list);
            resetPromptForm();
            renderSavedPromptsList();
            populateSystemPromptsDropdown();
        }

        async function deleteCustomPrompt(id) {
            if (!confirm('Are you sure you want to delete this prompt?')) return;
            
            let list = getCustomSystemPrompts();
            list = list.filter(p => p.id !== id);
            await saveCustomSystemPrompts(list);
            
            const activeId = getActiveSystemPromptId();
            if (activeId === id) {
                await saveActiveSystemPromptId('');
            }
            
            resetPromptForm();
            renderSavedPromptsList();
            populateSystemPromptsDropdown();
        }

        function getActiveAccountLabel(provider) {
            const currentKey = localStorage.getItem(`${provider}-api-key`);
            if (!currentKey) return '';
            const accounts = JSON.parse(localStorage.getItem('ai-accounts-list')) || [];
            const acc = accounts.find(a => a.provider === provider && a.api_key === currentKey);
            return acc ? acc.name : '';
        }

        function refreshAIProviderLabels() {
            const baseLabels = {
                gemini: 'Google',
                groq: 'Groq',
                morph: 'Morph LLM',
                openrouter: 'OpenRouter'
            };
            
            const providerNames = ['gemini', 'groq', 'morph', 'openrouter'];
            const displayLabels = {};
            providerNames.forEach(p => {
                const base = baseLabels[p];
                const activeLabel = getActiveAccountLabel(p);
                displayLabels[p] = base;
            });
            
            const activeProvider = localStorage.getItem('ai-provider') || 'gemini';
            const labelEl = document.getElementById('ai-provider-dd-label');
            if (labelEl) {
                labelEl.innerHTML = (AI_PROVIDER_ICONS[activeProvider] || '') + '  ' + (displayLabels[activeProvider] || activeProvider);
            }
            
            document.querySelectorAll('#ai-provider-dd-menu .ai-dd-opt').forEach(opt => {
                const p = opt.getAttribute('data-val');
                if (p && displayLabels[p]) {
                    const svg = opt.querySelector('svg');
                    opt.innerHTML = '';
                    if (svg) opt.appendChild(svg);
                    opt.appendChild(document.createTextNode(' ' + displayLabels[p]));
                    
                    opt.style.color = p === activeProvider ? 'var(--accent-color)' : 'var(--text-primary)';
                    opt.style.fontWeight = p === activeProvider ? '600' : '400';
                }
            });

            populateAIAccountLabelDropdown();
        }

        function populateAIAccountLabelDropdown() {
            const provider = document.getElementById('ai-provider-select').value;
            const containerWrap = document.getElementById('ai-acc-label-dd-container');
            if (containerWrap) containerWrap.style.display = provider === 'gemini' ? 'none' : '';
            const container = document.getElementById('ai-acc-label-dd-menu');
            const triggerLabel = document.getElementById('ai-acc-label-dd-label');
            if (!container || !triggerLabel) return;
            
            let accounts = JSON.parse(localStorage.getItem('ai-accounts-list')) || [];
            const filtered = accounts.filter(a => a.provider === provider);
            
            const currentKey = localStorage.getItem(`${provider}-api-key`);
            const activeAcc = filtered.find(a => a.api_key === currentKey);
            
            if (activeAcc) {
                triggerLabel.textContent = activeAcc.name;
                triggerLabel.style.color = 'var(--text-primary)';
            } else {
                triggerLabel.textContent = currentKey ? 'Pasted Key' : 'No Key';
                triggerLabel.style.color = 'var(--text-muted)';
            }
            
            let html = '';
            if (filtered.length === 0) {
                html += `<div style="padding:6px 10px; font-size:0.68rem; color:var(--text-muted); text-align:center;">No profiles</div>`;
            } else {
                filtered.forEach(acc => {
                    const isActive = activeAcc && activeAcc.id === acc.id;
                    html += `
                        <div onclick="selectAIAccountFromDropdown('${acc.id}')" class="ai-dd-opt" style="padding:7px 10px; font-size:0.74rem; color:${isActive ? 'var(--accent-color)' : 'var(--text-primary)'}; font-weight:${isActive ? '600' : '400'}; cursor:pointer; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" onmouseenter="this.style.background='rgba(255,255,255,0.06)'" onmouseleave="this.style.background='transparent'">
                            ${escapeHtml(acc.name)}
                        </div>
                    `;
                });
            }
            container.innerHTML = html;
        }

        function selectAIAccountFromDropdown(id) {
            useAIAccount(id);
            const menu = document.getElementById('ai-acc-label-dd-menu');
            if (menu) menu.style.display = 'none';
            document.removeEventListener('click', _aiAccountLabelOutside);
        }

        function toggleAIAccountLabelDropdown() {
            const menu = document.getElementById('ai-acc-label-dd-menu');
            const isOpen = menu.style.display === 'block';
            closeAIDropdowns();
            if (!isOpen) {
                populateAIAccountLabelDropdown();
                menu.style.display = 'block';
                setTimeout(() => document.addEventListener('click', _aiAccountLabelOutside), 0);
            }
        }

        function _aiAccountLabelOutside(e) {
            if (!document.getElementById('ai-acc-label-dd-container').contains(e.target)) {
                const menu = document.getElementById('ai-acc-label-dd-menu');
                if (menu) menu.style.display = 'none';
                document.removeEventListener('click', _aiAccountLabelOutside);
            }
        }

        // Derived key function using PBKDF2
        async function deriveAESKey(password, salt) {
            const encoder = new TextEncoder();
            const passwordKey = await window.crypto.subtle.importKey(
                "raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]
            );
            return await window.crypto.subtle.deriveKey(
                { name: "PBKDF2", salt: salt, iterations: 100000, hash: "SHA-256" },
                passwordKey,
                { name: "AES-GCM", length: 256 },
                false,
                ["encrypt", "decrypt"]
            );
        }

        // Encrypt plain string
        async function encryptData(plaintext, password) {
            if (!window.crypto || !window.crypto.subtle) {
                // Fallback for non-secure contexts
                const textBytes = new TextEncoder().encode(plaintext);
                const passBytes = new TextEncoder().encode(password);
                const result = new Uint8Array(textBytes.length);
                for (let i = 0; i < textBytes.length; i++) {
                    const keyByte = passBytes[i % passBytes.length] ^ (i & 0xFF);
                    result[i] = textBytes[i] ^ keyByte;
                }
                const base64 = btoa(String.fromCharCode.apply(null, result));
                return "fallback:" + base64;
            }

            const encoder = new TextEncoder();
            const salt = window.crypto.getRandomValues(new Uint8Array(16));
            const iv = window.crypto.getRandomValues(new Uint8Array(12));
            const aesKey = await deriveAESKey(password, salt);
            
            const ciphertext = await window.crypto.subtle.encrypt(
                { name: "AES-GCM", iv: iv },
                aesKey,
                encoder.encode(plaintext)
            );
            
            const encryptedBytes = new Uint8Array(ciphertext);
            const packageBytes = new Uint8Array(salt.length + iv.length + encryptedBytes.length);
            packageBytes.set(salt, 0);
            packageBytes.set(iv, salt.length);
            packageBytes.set(encryptedBytes, salt.length + iv.length);
            
            return btoa(String.fromCharCode.apply(null, packageBytes));
        }

        // Decrypt package string
        async function decryptData(base64Package, password) {
            if (base64Package.startsWith("fallback:")) {
                const actualBase64 = base64Package.substring("fallback:".length);
                const binary = atob(actualBase64);
                const packageBytes = new Uint8Array(binary.length);
                for (let i = 0; i < binary.length; i++) {
                    packageBytes[i] = binary.charCodeAt(i);
                }
                const passBytes = new TextEncoder().encode(password);
                const result = new Uint8Array(packageBytes.length);
                for (let i = 0; i < packageBytes.length; i++) {
                    const keyByte = passBytes[i % passBytes.length] ^ (i & 0xFF);
                    result[i] = packageBytes[i] ^ keyByte;
                }
                return new TextDecoder().decode(result);
            }

            if (!window.crypto || !window.crypto.subtle) {
                throw new Error("Secure context required (HTTPS/localhost) to decrypt AES-GCM data.");
            }

            const decoder = new TextDecoder();
            const packageBytes = new Uint8Array(
                atob(base64Package).split("").map(c => c.charCodeAt(0))
            );
            
            const salt = packageBytes.slice(0, 16);
            const iv = packageBytes.slice(16, 28);
            const ciphertext = packageBytes.slice(28);
            
            const aesKey = await deriveAESKey(password, salt);
            const decrypted = await window.crypto.subtle.decrypt(
                { name: "AES-GCM", iv: iv },
                aesKey,
                ciphertext
            );
            
            return decoder.decode(decrypted);
        }

        async function exportAIAccounts() {
            const password = prompt("Enter a password to lock and encrypt your API keys export file:");
            if (!password) return;
            
            const accounts = JSON.parse(localStorage.getItem('ai-accounts-list')) || [];
            if (accounts.length === 0) {
                const geminiKey = localStorage.getItem('gemini-api-key') || '';
                const groqKey = localStorage.getItem('groq-api-key') || '';
                const openrouterKey = localStorage.getItem('openrouter-api-key') || '';
                const morphKey = localStorage.getItem('morph-api-key') || '';
                
                if (geminiKey) accounts.push({ id: 'active-gemini', name: 'Gemini Active', provider: 'gemini', api_key: geminiKey });
                if (groqKey) accounts.push({ id: 'active-groq', name: 'Groq Active', provider: 'groq', api_key: groqKey });
                if (openrouterKey) accounts.push({ id: 'active-openrouter', name: 'OpenRouter Active', provider: 'openrouter', api_key: openrouterKey });
                if (morphKey) accounts.push({ id: 'active-morph', name: 'Morph Active', provider: 'morph', api_key: morphKey });
            }
            
            if (accounts.length === 0) {
                alert("No accounts or keys found to export.");
                return;
            }

            try {
                const exportPayload = {
                    accounts: accounts,
                    tavilyApiKey: localStorage.getItem('tavily-api-key') || ''
                };
                const plaintext = JSON.stringify(exportPayload);
                const encryptedBase64 = await encryptData(plaintext, password);
                
                const res = await fetch('/api/save-backup', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        project: activeProject,
                        filename: "ai_accounts_backup.enc",
                        content: encryptedBase64
                    })
                });
                
                const data = await res.json();
                if (!res.ok) {
                    throw new Error(data.error || "Failed to save file.");
                }
                
                alert(`Successfully exported API keys to main TUI app project directory:\n${data.path}`);
            } catch (e) {
                console.error("Encryption export failed:", e);
                alert("Failed to export: " + e.message);
            }
        }

        async function triggerImportAIAccounts() {
            const fileInput = document.getElementById('ai-acc-import-file');
            if (!fileInput) {
                alert('The backup file input is unavailable. Refresh the page and try again.');
                return;
            }
            // Use the browser's file picker so import works on Android/Termux
            // as well as desktop browsers without a server-side native dialog.
            fileInput.click();
        }

        async function importAIAccounts(e) {
            const file = e.target.files[0];
            if (!file) return;
            
            const reader = new FileReader();
            reader.onload = async function(evt) {
                await importAIAccountsText(evt.target.result);
            };
            reader.onerror = () => alert('Could not read the selected backup file.');
            reader.readAsText(file);
            e.target.value = '';
        }

        async function importAIAccountsText(fileContents) {
                const encryptedBase64 = fileContents.trim();
                const password = prompt("Enter the password to decrypt and import the accounts:");
                if (!password) return;
                
                try {
                    const decrypted = await decryptData(encryptedBase64, password);
                    const parsed = JSON.parse(decrypted);
                    
                    // Support both old format (plain array) and new format (object with accounts + tavilyApiKey)
                    let importedAccounts;
                    let tavilyKey = '';
                    if (Array.isArray(parsed)) {
                        importedAccounts = parsed;
                    } else if (parsed && Array.isArray(parsed.accounts)) {
                        importedAccounts = parsed.accounts;
                        tavilyKey = parsed.tavilyApiKey || '';
                    } else {
                        throw new Error("Invalid backup file structure.");
                    }
                    
                    let accounts = JSON.parse(localStorage.getItem('ai-accounts-list')) || [];
                    
                    importedAccounts.forEach(imp => {
                        const idx = accounts.findIndex(a => a.id === imp.id);
                        if (idx !== -1) {
                            accounts[idx] = imp;
                        } else {
                            accounts.push(imp);
                        }
                    });
                    
                    localStorage.setItem('ai-accounts-list', JSON.stringify(accounts));
                    
                    // Restore Tavily API key if present in the backup
                    if (tavilyKey) {
                        localStorage.setItem('tavily-api-key', tavilyKey);
                        const keyInput = document.getElementById('tavily-api-key-input');
                        if (keyInput) keyInput.value = tavilyKey;
                        if (typeof updateTavilyKeyUI === 'function') updateTavilyKeyUI(true);
                    }
                    
                    alert(`Successfully imported and merged ${importedAccounts.length} accounts!` + (tavilyKey ? '\nTavily API key restored.' : ''));
                    
                    renderAIAccountsList();
                    initAIToolsConfig();
                    
                } catch (err) {
                    console.error("Decryption failed:", err);
                    alert("Import failed: Incorrect password or corrupted backup file.");
                }
        }

