        function openAIAccountsManager(provider = 'gemini') {
            const modal = document.getElementById('ai-accounts-modal');
            if (modal) {
                modal.classList.add('show');
                const select = document.getElementById('ai-acc-provider-select');
                if (select) {
                    select.value = provider;
                }
                renderAIAccountsList();
            }
        }

        function closeAIAccountsManager() {
            const modal = document.getElementById('ai-accounts-modal');
            if (modal) modal.classList.remove('show');
        }

        function renderAIAccountsList() {
            const provider = document.getElementById('ai-acc-provider-select').value;
            const container = document.getElementById('ai-accounts-list-container');
            if (!container) return;
            
            let accounts = JSON.parse(localStorage.getItem('ai-accounts-list')) || [];
            const filtered = accounts.filter(a => a.provider === provider);
            
            const activeId = localStorage.getItem(`ai-active-account-id-${provider}`);
            
            if (filtered.length === 0) {
                container.innerHTML = `<div style="text-align:center; font-size:0.7rem; color:var(--text-muted); padding:16px;">No saved accounts for this provider. Add one below!</div>`;
                return;
            }
            
            container.innerHTML = filtered.map(acc => {
                const isActive = activeId === acc.id || localStorage.getItem(`${provider}-api-key`) === acc.api_key;
                const maskedKey = acc.api_key ? acc.api_key.substring(0, 6) + '...' + acc.api_key.substring(acc.api_key.length - 4) : '';
                return `
                    <div style="display:flex; justify-content:space-between; align-items:center; padding:6px 8px; background:rgba(255,255,255,0.02); border:1px solid ${isActive ? 'var(--accent-color)' : 'var(--border-color)'}; border-radius:6px; gap:8px;">
                        <div style="flex:1; display:flex; flex-direction:column; min-width:0;">
                            <span style="font-size:0.75rem; font-weight:600; color:var(--text-primary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                                ${escapeHtml(acc.name)} ${isActive ? '<span style="color:var(--accent-color); font-size:0.62rem; margin-left:4px;">(Active)</span>' : ''}
                            </span>
                            <span style="font-size:0.62rem; color:var(--text-muted); font-family:monospace;">${maskedKey}</span>
                        </div>
                        <div style="display:flex; gap:4px;">
                            ${!isActive ? `
                                <button onclick="useAIAccount('${acc.id}')" style="padding:3px 8px; background:var(--accent-color); border:none; border-radius:4px; color:white; font-size:0.65rem; cursor:pointer; font-weight:500;">Activate</button>
                            ` : ''}
                            <button onclick="deleteAIAccount('${acc.id}')" style="padding:3px 6px; background:rgba(239, 68, 68, 0.15); border:1px solid #ef4444; color:#ef4444; border-radius:4px; font-size:0.65rem; cursor:pointer;" title="Delete account">✕</button>
                        </div>
                    </div>
                `;
            }).join('');
        }

        function addAIAccount() {
            const provider = document.getElementById('ai-acc-provider-select').value;
            const labelInput = document.getElementById('ai-acc-label-input');
            const keyInput = document.getElementById('ai-acc-key-input');
            
            const label = labelInput.value.trim();
            const key = keyInput.value.trim();
            
            if (!label || !key) {
                alert("Please enter both an account label and API key.");
                return;
            }
            
            let accounts = JSON.parse(localStorage.getItem('ai-accounts-list')) || [];
            const newAcc = {
                id: 'acc-' + Date.now(),
                name: label,
                provider: provider,
                api_key: key
            };
            
            accounts.push(newAcc);
            localStorage.setItem('ai-accounts-list', JSON.stringify(accounts));
            
            labelInput.value = '';
            keyInput.value = '';
            
            const filtered = accounts.filter(a => a.provider === provider);
            if (filtered.length === 1) {
                useAIAccount(newAcc.id);
            } else {
                renderAIAccountsList();
            }
        }

        function deleteAIAccount(id) {
            if (!confirm("Are you sure you want to delete this account?")) return;
            
            let accounts = JSON.parse(localStorage.getItem('ai-accounts-list')) || [];
            const acc = accounts.find(a => a.id === id);
            if (!acc) return;
            
            accounts = accounts.filter(a => a.id !== id);
            localStorage.setItem('ai-accounts-list', JSON.stringify(accounts));
            
            const activeId = localStorage.getItem(`ai-active-account-id-${acc.provider}`);
            if (activeId === id) {
                localStorage.removeItem(`ai-active-account-id-${acc.provider}`);
                localStorage.removeItem(`${acc.provider}-api-key`);
                
                const savedMsg = document.getElementById(`${acc.provider === 'gemini' ? 'ai' : acc.provider}-api-key-saved-msg`);
                const container = document.getElementById(`${acc.provider === 'gemini' ? 'ai' : acc.provider}-api-key-container`);
                if (savedMsg) savedMsg.style.display = 'none';
                if (container) {
                    container.style.display = 'block';
                    const keyInput = document.getElementById(`${acc.provider === 'gemini' ? 'ai' : acc.provider}-api-key-input`);
                    if (keyInput) keyInput.value = '';
                }
            }
            
            renderAIAccountsList();
        }

        function useAIAccount(id) {
            let accounts = JSON.parse(localStorage.getItem('ai-accounts-list')) || [];
            const acc = accounts.find(a => a.id === id);
            if (!acc) return;
            
            localStorage.setItem(`${acc.provider}-api-key`, acc.api_key);
            localStorage.setItem(`ai-active-account-id-${acc.provider}`, id);
            
            const providerKeyInput = document.getElementById(`${acc.provider === 'gemini' ? 'ai' : acc.provider}-api-key-input`);
            if (providerKeyInput) providerKeyInput.value = acc.api_key;
            
            fetchDynamicModels(acc.provider);
            
            const savedMsg = document.getElementById(`${acc.provider === 'gemini' ? 'ai' : acc.provider}-api-key-saved-msg`);
            const container = document.getElementById(`${acc.provider === 'gemini' ? 'ai' : acc.provider}-api-key-container`);
            if (savedMsg) savedMsg.style.display = 'flex';
            if (container) container.style.display = 'none';
            
            renderAIAccountsList();
            refreshAIProviderLabels();
            alert(`Switched active account to: ${acc.name}`);
        }

        // ── AI Model Batch Tester ──────────────────────────────────────────
        let _modelTesterAbort = false;
        let _modelTesterRunning = false;

        function openAIModelTesterModal() {
            const provider = activeFilterTab || 'gemini';
            document.getElementById('model-tester-subtitle').textContent =
                `Testing models for: ${AI_PROVIDER_LABELS[provider] || provider}`;
            document.getElementById('ai-model-tester-modal').classList.add('show');
            const promptInput = document.getElementById('model-tester-prompt');
            if (promptInput && !promptInput.value.trim()) {
                promptInput.value = 'Reply with exactly: TEST_OK';
            }
            setTimeout(() => promptInput.focus(), 100);
        }

        function closeAIModelTesterModal() {
            _modelTesterAbort = true;
            document.getElementById('ai-model-tester-modal').classList.remove('show');
        }

        function stopModelBatchTest() {
            _modelTesterAbort = true;
        }

        function getTesterIgnoredModels() {
            try {
                return JSON.parse(localStorage.getItem('ai-tester-ignored-models')) || { gemini: [], groq: [], morph: [], openrouter: [] };
            } catch(e) {
                return { gemini: [], groq: [], morph: [], openrouter: [] };
            }
        }

        function saveTesterIgnoredModels(ignored) {
            localStorage.setItem('ai-tester-ignored-models', JSON.stringify(ignored));
        }

        function _isModelTesterIgnored(modelVal) {
            const provider = activeFilterTab || 'gemini';
            const ignored = getTesterIgnoredModels();
            return (ignored[provider] || []).includes(modelVal);
        }

        function _toggleTesterModelIgnore(modelVal) {
            const provider = activeFilterTab || 'gemini';
            const ignored = getTesterIgnoredModels();
            if (!ignored[provider]) ignored[provider] = [];
            const idx = ignored[provider].indexOf(modelVal);
            if (idx >= 0) {
                ignored[provider].splice(idx, 1);
            } else {
                ignored[provider].push(modelVal);
            }
            saveTesterIgnoredModels(ignored);
            const card = document.querySelector(`#model-tester-results [data-model="${modelVal}"]`);
            if (card) {
                const ignoreBtn = card.querySelector('.tester-ignore-btn');
                if (ignoreBtn) {
                    const isNowIgnored = ignored[provider].includes(modelVal);
                    const svgPlay = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>';
                    const svgPause = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';
                    ignoreBtn.innerHTML = isNowIgnored ? svgPause : svgPlay;
                    ignoreBtn.title = isNowIgnored ? 'Model skipped in tests — click to include' : 'Model included in tests — click to skip';
                    ignoreBtn.style.opacity = isNowIgnored ? '0.5' : '1';
                }
            }
        }

        function _isModelHidden(modelVal) {
            const provider = activeFilterTab || 'gemini';
            const hidden = getHiddenModels();
            return (hidden[provider] || []).includes(modelVal);
        }

        function _toggleTesterModelVisibility(modelVal) {
            const provider = activeFilterTab || 'gemini';
            const hidden = getHiddenModels();
            if (!hidden[provider]) hidden[provider] = [];
            const idx = hidden[provider].indexOf(modelVal);
            if (idx >= 0) {
                hidden[provider].splice(idx, 1);
            } else {
                hidden[provider].push(modelVal);
            }
            saveHiddenModels(hidden);
            // Update the eye icon in-place
            const card = document.querySelector(`#model-tester-results [data-model="${modelVal}"]`);
            if (card) {
                const eyeBtn = card.querySelector('.tester-eye-btn');
                if (eyeBtn) {
                    const isNowHidden = hidden[provider].includes(modelVal);
                    eyeBtn.innerHTML = isNowHidden ? '🚫' : '👁️';
                    eyeBtn.title = isNowHidden ? 'Model hidden — click to show' : 'Model visible — click to hide';
                    eyeBtn.style.opacity = isNowHidden ? '0.5' : '1';
                }
            }
            // Sync filter modal list if open
            if (typeof renderFilterModelsList === 'function') renderFilterModelsList();
        }

        function _renderTesterCard(model, status, detail, timeMs) {
            const isHidden = _isModelHidden(model.val);
            
            // Define standard color base
            const statusColors = {
                pending: { bg: 'rgba(100,116,139,0.12)', border: '#475569', icon: '⏳', color: '#94a3b8' },
                running: { bg: 'rgba(59,130,246,0.12)', border: '#3b82f6', icon: '⏳', color: '#60a5fa' },
                success: { bg: 'rgba(16,185,129,0.1)', border: '#10b981', icon: '✅', color: '#34d399' },
                error:   { bg: 'rgba(239,68,68,0.1)', border: '#ef4444', icon: '❌', color: '#f87171' },
                skipped: { bg: 'rgba(100,116,139,0.05)', border: '#334155', icon: '⏭️', color: '#64748b' }
            };

            let s = statusColors[status] || statusColors.pending;

            // Apply Conflict Logic for visibility mismatches
            if (status === 'success' && isHidden) {
                // Works but is Hidden -> Cyan/Blue (Informational)
                s = { bg: 'rgba(6,182,212,0.15)', border: '#0891b2', icon: '✅', color: '#22d3ee' };
            } else if (status === 'error' && !isHidden) {
                // Fails but is Visible -> Orange/Gold (Warning)
                s = { bg: 'rgba(245,158,11,0.15)', border: '#d97706', icon: '⚠️', color: '#fbbf24' };
            }

            const timeStr = timeMs != null ? `${(timeMs / 1000).toFixed(2)}s` : '';
            const detailEscaped = (detail || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            const truncatedDetail = detailEscaped.length > 200 ? detailEscaped.substring(0, 200) + '…' : detailEscaped;

            const eyeIcon = isHidden ? '🚫' : '👁️';
            const eyeTitle = isHidden ? 'Model hidden globally — click to show' : 'Model visible globally — click to hide';
            const eyeOpacity = isHidden ? '0.5' : '1';

            const svgPlay = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" style="display:block;"><polygon points="5 3 19 12 5 21 5 3"/></svg>';
            const svgPause = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" style="display:block;"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';

            const isIgnored = _isModelTesterIgnored(model.val);
            const ignoreIcon = isIgnored ? svgPause : svgPlay;
            const ignoreTitle = isIgnored ? 'Model skipped in tests — click to include' : 'Model included in tests — click to skip';
            const ignoreOpacity = isIgnored ? '0.5' : '1';

            const speeds = getModelSpeeds();
            const provider = activeFilterTab || 'gemini';
            const providerSpeeds = speeds[provider] || {};
            const currentSpeed = providerSpeeds[model.val] || 'Medium';

            const speedColors = { Fast: '#60a5fa', Medium: '#f59e0b', Slow: '#f87171', None: 'var(--text-secondary)' };
            const speedColor = speedColors[currentSpeed] || 'var(--text-primary)';

            const speedSelectHtml = `
                <select onchange="
                    const val = this.value;
                    const updatedSpeeds = getModelSpeeds();
                    if (!updatedSpeeds['${provider}']) updatedSpeeds['${provider}'] = {};
                    updatedSpeeds['${provider}']['${model.val}'] = val;
                    saveModelSpeeds(updatedSpeeds);
                    const colors = { Fast: '#60a5fa', Medium: '#f59e0b', Slow: '#f87171', None: 'var(--text-secondary)' };
                    this.style.color = colors[val] || 'var(--text-primary)';
                    if (typeof renderFilterModelsList === 'function') renderFilterModelsList();
                " style="background:var(--bg-main) url(&quot;data:image/svg+xml;utf8,<svg fill='%23a1a1aa' height='8' viewBox='0 0 24 24' width='8' xmlns='http://www.w3.org/2000/svg'><path d='M7 10l5 5 5-5z'/></svg>&quot;) no-repeat right 3px center; border:1px solid var(--border-color); border-radius:4px; font-size:0.64rem; padding:1px 11px 1px 3px; outline:none; cursor:pointer; width:58px; appearance:none; -webkit-appearance:none; font-weight:600; text-align-last: center; color:${speedColor}; margin-right:4px;">
                    <option value="Fast" style="background:var(--bg-sidebar); color:#60a5fa;" ${currentSpeed === 'Fast' ? 'selected' : ''}>Fast</option>
                    <option value="Medium" style="background:var(--bg-sidebar); color:#f59e0b;" ${currentSpeed === 'Medium' ? 'selected' : ''}>Med</option>
                    <option value="Slow" style="background:var(--bg-sidebar); color:#f87171;" ${currentSpeed === 'Slow' ? 'selected' : ''}>Slow</option>
                    <option value="None" style="background:var(--bg-sidebar); color:var(--text-secondary);" ${currentSpeed === 'None' ? 'selected' : ''}>None</option>
                </select>
            `;

            return `<div data-model="${model.val}" style="background:${s.bg}; border:1px solid ${s.border}; border-radius:6px; padding:8px 10px; display:flex; flex-direction:column; gap:3px;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span style="font-weight:600; font-size:0.75rem; color:var(--text-primary);">${s.icon} ${model.label}</span>
                    <div style="display:flex; align-items:center; gap:8px;">
                        <span style="font-size:0.68rem; color:${s.color}; font-weight:500;">${status === 'running' ? 'Testing...' : status === 'pending' ? 'Waiting' : status === 'skipped' ? 'Skipped' : timeStr}</span>
                        ${speedSelectHtml}
                        <div style="display:flex; gap:4px;">
                            <button class="tester-ignore-btn" onclick="_toggleTesterModelIgnore('${model.val}')" title="${ignoreTitle}" style="background:none; border:none; cursor:pointer; font-size:0.72rem; padding:0 2px; opacity:${ignoreOpacity}; color:#fff;">${ignoreIcon}</button>
                            <button class="tester-eye-btn" onclick="_toggleTesterModelVisibility('${model.val}')" title="${eyeTitle}" style="background:none; border:none; cursor:pointer; font-size:0.72rem; padding:0 2px; opacity:${eyeOpacity};">${eyeIcon}</button>
                        </div>
                    </div>
                </div>
                ${truncatedDetail ? `<div style="font-size:0.7rem; color:var(--text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:100%;">${truncatedDetail}</div>` : ''}
            </div>`;
        }

        async function runModelBatchTest() {
            if (_modelTesterRunning) return;

            const provider = activeFilterTab || 'gemini';
            const prompt = document.getElementById('model-tester-prompt').value.trim();
            if (!prompt) {
                alert('Please enter a test prompt.');
                return;
            }

            const apiKey = provider === 'gemini'
                ? (localStorage.getItem('gemini-api-key') || '')
                : provider === 'morph'
                ? (localStorage.getItem('morph-api-key') || '')
                : provider === 'openrouter'
                ? (localStorage.getItem('openrouter-api-key') || '')
                : (localStorage.getItem('groq-api-key') || '');

            if (!apiKey) {
                alert(`No API key configured for ${AI_PROVIDER_LABELS[provider]}. Please set it in the AI Copilot settings.`);
                return;
            }

            const models = getMergedAIModels(provider);
            if (!models || models.length === 0) {
                alert('No models found for this provider.');
                return;
            }

            _modelTesterAbort = false;
            _modelTesterRunning = true;

            const runBtn = document.getElementById('model-tester-run-btn');
            const stopBtn = document.getElementById('model-tester-stop-btn');
            const statusEl = document.getElementById('model-tester-status');
            const counterEl = document.getElementById('model-tester-counter');
            const resultsEl = document.getElementById('model-tester-results');

            runBtn.style.display = 'none';
            stopBtn.style.display = 'inline-flex';

            // Render all cards as pending
            resultsEl.innerHTML = models.map(m => _renderTesterCard(m, 'pending', '', null)).join('');

            let passed = 0, failed = 0, autoHidden = 0;

            for (let i = 0; i < models.length; i++) {
                if (_modelTesterAbort) break;

                const model = models[i];

                if (_isModelTesterIgnored(model.val)) {
                    const cardEl = resultsEl.querySelector(`[data-model="${model.val}"]`);
                    if (cardEl) {
                        cardEl.outerHTML = _renderTesterCard(model, 'skipped', 'Skipped by user', null);
                    }
                    continue;
                }

                statusEl.textContent = `Testing ${i + 1} of ${models.length}: ${model.label}...`;
                counterEl.textContent = `${passed} ✅  ${failed} ❌  (${i}/${models.length})`;

                // Update this card to "running"
                const cardEl = resultsEl.querySelector(`[data-model="${model.val}"]`);
                if (cardEl) {
                    cardEl.outerHTML = _renderTesterCard(model, 'running', '', null);
                }

                const startTime = performance.now();
                try {
                    const res = await fetch('/api/ai-command', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            prompt: prompt,
                            api_key: apiKey,
                            provider: provider,
                            model: model.val,
                            system_instruction: '',
                            history: []
                        })
                    });
                    const elapsed = performance.now() - startTime;
                    const data = await res.json();

                    const updatedCard = resultsEl.querySelector(`[data-model="${model.val}"]`);
                    if (!res.ok) {
                        failed++;
                        if (updatedCard) updatedCard.outerHTML = _renderTesterCard(model, 'error', data.error || `HTTP ${res.status}`, elapsed);
                        // Auto-hide failed model from dropdown
                        if (!_isModelHidden(model.val)) {
                            _toggleTesterModelVisibility(model.val);
                            autoHidden++;
                        }
                    } else {
                        passed++;
                        const reply = data.command || data.text || '(empty response)';
                        // Auto-classify and save speed based on elapsed time
                        const autoSpeed = elapsed < 3000 ? 'Fast' : elapsed < 8000 ? 'Medium' : 'Slow';
                        const speeds = getModelSpeeds();
                        if (!speeds[provider]) speeds[provider] = {};
                        speeds[provider][model.val] = autoSpeed;
                        saveModelSpeeds(speeds);
                        // Model passed — remove from ignore list (include in future tests) and unhide from dropdown
                        if (_isModelTesterIgnored(model.val)) {
                            _toggleTesterModelIgnore(model.val);
                        }
                        if (_isModelHidden(model.val)) {
                            // Remove from hidden list so it reappears in the copilot dropdown
                            const hidden = getHiddenModels();
                            if (!hidden[provider]) hidden[provider] = [];
                            const hidIdx = hidden[provider].indexOf(model.val);
                            if (hidIdx >= 0) hidden[provider].splice(hidIdx, 1);
                            saveHiddenModels(hidden);
                        }
                        if (updatedCard) updatedCard.outerHTML = _renderTesterCard(model, 'success', reply, elapsed);
                    }
                } catch (err) {
                    const elapsed = performance.now() - startTime;
                    failed++;
                    const updatedCard = resultsEl.querySelector(`[data-model="${model.val}"]`);
                    if (updatedCard) updatedCard.outerHTML = _renderTesterCard(model, 'error', err.message, elapsed);
                    // Auto-hide failed model from dropdown
                    if (!_isModelHidden(model.val)) {
                        _toggleTesterModelVisibility(model.val);
                        autoHidden++;
                    }
                }
            }

            const totalTested = passed + failed;
            counterEl.textContent = `${passed} ✅  ${failed} ❌  (${totalTested}/${models.length})`;
            const hiddenNote = autoHidden > 0 ? `  ·  ${autoHidden} failed model${autoHidden > 1 ? 's' : ''} auto-hidden` : '';
            statusEl.textContent = (_modelTesterAbort ? 'Stopped by user' : 'Complete') + hiddenNote;
            runBtn.style.display = 'inline-flex';
            stopBtn.style.display = 'none';
            _modelTesterRunning = false;
            // Sync speed tags in the AI copilot model dropdown
            if (typeof syncAIModelDropdown === 'function') syncAIModelDropdown();
            // Rebuild copilot dropdown once (picks up any manual eye-toggles done during the test)
            if (typeof handleAIProviderChange === 'function') handleAIProviderChange();
            // Refresh git modal model dropdown if open
            if (typeof populateGitAIModelDropdown === 'function') {
                const gitModal = document.getElementById('git-modal');
                if (gitModal && gitModal.classList.contains('show')) populateGitAIModelDropdown();
            }
        }

        function selectAIProvider(val) {
            document.getElementById('ai-provider-select').value = val;
            document.getElementById('ai-provider-dd-menu').style.display = 'none';
            document.removeEventListener('click', _aiProviderOutside);
            
            handleAIProviderChange();
            refreshAIProviderLabels();
            fetchDynamicModels(val);
        }

        function toggleAIModelDropdown() {
            const menu = document.getElementById('ai-model-dd-menu');
            const isOpen = menu.style.display === 'block';
            closeAIDropdowns();
            if (!isOpen) {
                menu.style.display = 'block';
                setTimeout(() => document.addEventListener('click', _aiModelOutside), 0);
            }
        }
        function _aiModelOutside(e) {
            if (!document.getElementById('ai-model-dd-container').contains(e.target)) {
                document.getElementById('ai-model-dd-menu').style.display = 'none';
                document.removeEventListener('click', _aiModelOutside);
            }
        }

        function selectAIModel(val, label) {
            document.getElementById('ai-model-select').value = val;
            const bookmarks = getBookmarkedModels();
            const isBookmarked = bookmarks.includes(val);
            document.getElementById('ai-model-dd-label').textContent = (isBookmarked ? '★ ' : '') + label;
            updateAIModelSelectedTags(val);
            
            document.getElementById('ai-model-dd-menu').style.display = 'none';
            document.removeEventListener('click', _aiModelOutside);
            document.querySelectorAll('#ai-model-dd-menu .ai-dd-opt').forEach(o => {
                o.style.color = o.dataset.val === val ? 'var(--accent-color)' : 'var(--text-primary)';
                o.style.fontWeight = o.dataset.val === val ? '600' : '400';
            });
            handleAIModelChange();
        }

        function showAIGlobalTooltip(e, idx) {
            const tooltip = document.getElementById('ai-global-tooltip');
            if (!tooltip) return;
            
            const msg = aiChatHistory[idx];
            if (!msg || !msg.metadata) return;
            
            const meta = msg.metadata;
            const usage = meta.usage || {};
            const usageHtml = usage.totalTokenCount ? `
                <div style="margin-top:4px; border-top:1px solid rgba(255,255,255,0.08); padding-top:4px;"><span style="color:#e2e8f0; font-weight:600;">Tokens:</span> <span style="color:#eab308; font-weight:600;">${usage.promptTokenCount || 0}</span> <span style="color:var(--text-muted);">+</span> <span style="color:#10b981; font-weight:600;">${usage.candidatesTokenCount || 0}</span> <span style="color:var(--text-muted);">=</span> <span style="color:#38bdf8; font-weight:600;">${usage.totalTokenCount}</span></div>
            ` : '';

            const tooltipHtml = `
                <div style="margin-bottom:6px; border-bottom:1px solid rgba(255,255,255,0.08); padding-bottom:4px; font-weight:600; color:var(--text-primary); font-size:0.68rem; text-transform:uppercase; letter-spacing:0.5px;">Payload Info</div>
                <div style="margin-bottom:4px; max-height:80px; overflow-y:auto; word-break:break-all;"><span style="color:#e2e8f0; font-weight:600;">Prompt:</span> <span style="color:var(--text-muted); font-style:italic;">"${escapeHtml(meta.prompt || '')}"</span></div>
                <div style="margin-bottom:4px;"><span style="color:#3b82f6; font-weight:600;">Provider:</span> <span style="color:var(--text-primary);">${escapeHtml(meta.provider)}</span></div>
                <div style="margin-bottom:4px;"><span style="color:#22d3ee; font-weight:600;">Model:</span> <span style="color:var(--text-primary); font-family:monospace; font-size:0.58rem;">${escapeHtml(meta.model)}</span></div>
                <div style="margin-bottom:4px;"><span style="color:#eab308; font-weight:600;">History:</span> <span style="color:var(--text-primary);">${meta.history_len || 0} messages</span></div>
                <div style="margin-bottom:4px; max-height:80px; overflow-y:auto;"><span style="color:#a855f7; font-weight:600;">System:</span> <span style="color:var(--text-secondary); white-space:pre-wrap;">${meta.system_prompt ? escapeHtml(meta.system_prompt) : '(None)'}</span></div>
                <div style="margin-bottom:4px;"><span style="color:#10b981; font-weight:600;">Tools:</span> <span style="color:var(--text-secondary);">${meta.tools && meta.tools.length ? escapeHtml(meta.tools.join(', ')) : '(None)'}</span></div>
                ${usageHtml}
            `;
            
            tooltip.innerHTML = tooltipHtml;
            tooltip.style.display = 'block';
            
            const popover = document.getElementById('ai-copilot-popover');
            const popoverRect = popover.getBoundingClientRect();
            const triggerRect = e.currentTarget.getBoundingClientRect();
            const tooltipRect = tooltip.getBoundingClientRect();
            
            let left = triggerRect.left - popoverRect.left - (tooltipRect.width + 6);
            let top = triggerRect.top - popoverRect.top - 40;
            
            // Prevent going above header
            if (top < 45) top = 45;
            
            // Prevent going below popover bottom
            const maxTop = popoverRect.height - tooltipRect.height - 10;
            if (top > maxTop) top = maxTop;
            
            // Prevent going off left edge
            if (triggerRect.left - tooltipRect.width - 6 < 0) {
                left = triggerRect.right - popoverRect.left + 6;
            }
            
            tooltip.style.left = `${left}px`;
            tooltip.style.top = `${top}px`;
        }
        function hideAIGlobalTooltip() {
            const tooltip = document.getElementById('ai-global-tooltip');
            if (tooltip) tooltip.style.display = 'none';
        }
        let toolLogPinned = false;

        function showToolLogTooltip(e) {
            if (toolLogPinned) return;
            const tooltip = document.getElementById('ai-tool-log-tooltip');
            const logsJson = e.currentTarget.getAttribute('data-tool-logs');
            if (!tooltip || !logsJson) return;

            const logs = JSON.parse(logsJson);
            
            let html = `
                <div class="tool-log-header">
                    <span style="font-weight:800; font-size:0.65rem; text-transform:uppercase; color:var(--text-muted);">Tool Execution Log (${logs.length})</span>
                    <button onclick="unpinToolLog()" style="background:none; border:none; color:var(--text-muted); cursor:pointer; font-size:1rem; line-height:1;">&times;</button>
                </div>
                <div class="tool-log-body">
            `;
            
            logs.forEach((log, i) => {
                html += `<div style="margin-bottom:${i < logs.length - 1 ? '16px' : '0'};">
                    <div style="font-weight:700; color:var(--accent-color); margin-bottom:4px; display:flex; align-items:center; gap:5px;">
                        <span style="width:4px; height:4px; border-radius:50%; background:var(--accent-color);"></span>
                        ${log.name}
                    </div>
                    <div style="background:rgba(0,0,0,0.3); padding:6px; border-radius:4px; margin-bottom:6px;">
                        <div style="font-size:0.65rem; color:var(--text-muted); margin-bottom:2px;">Arguments:</div>
                        <div class="tool-log-arg" style="white-space:pre-wrap; font-size:0.7rem;">${JSON.stringify(log.args, null, 2)}</div>
                    </div>
                    <div style="font-size:0.65rem; color:var(--text-muted); margin-bottom:2px;">Result:</div>
                    <div class="tool-log-res">${escapeHtml(log.result)}</div>
                </div>`;
            });
            html += `</div>`;

            tooltip.innerHTML = html;
            tooltip.style.display = 'flex';

            // Position near cursor
            const x = e.clientX + 15;
            const y = e.clientY + 15;
            const tw = 350;
            const th = tooltip.offsetHeight;
            const rightEdge = x + tw;
            const bottomEdge = y + th;

            tooltip.style.left = (rightEdge > window.innerWidth ? e.clientX - tw - 15 : x) + 'px';
            tooltip.style.top = (bottomEdge > window.innerHeight ? e.clientY - th - 15 : y) + 'px';
        }

        function hideToolLogTooltip() {
            if (toolLogPinned) return;
            const tooltip = document.getElementById('ai-tool-log-tooltip');
            if (tooltip) tooltip.style.display = 'none';
        }

        function togglePinToolLog(e) {
            e.stopPropagation();
            if (toolLogPinned) {
                unpinToolLog();
            } else {
                toolLogPinned = true;
                const tooltip = document.getElementById('ai-tool-log-tooltip');
                tooltip.classList.add('pinned');
                // Ensure it's showing the right data if they clicked without hovering first
                showToolLogTooltip(e);
            }
        }

        function unpinToolLog() {
            toolLogPinned = false;
            const tooltip = document.getElementById('ai-tool-log-tooltip');
            tooltip.classList.remove('pinned');
            tooltip.style.display = 'none';
        }

        
        function toggleAILimitDropdown(e, idx) {
            e.stopPropagation();
            const openMenu = document.getElementById(`ai-limit-menu-${idx}`);
            if (!openMenu) return;
            const isShowing = openMenu.style.display === 'flex';
            
            document.querySelectorAll('.ai-limit-dropdown-menu').forEach(m => m.style.display = 'none');
            
            if (!isShowing) {
                openMenu.style.display = 'flex';
                const closeHandler = (event) => {
                    if (!openMenu.contains(event.target)) {
                        openMenu.style.display = 'none';
                        document.removeEventListener('click', closeHandler);
                    }
                };
                setTimeout(() => document.addEventListener('click', closeHandler), 0);
            }
        }
        
        function triggerMockLimit(idx, type) {
            const msg = aiChatHistory[idx];
            if (!msg) return;
            
            const provider = msg.metadata ? msg.metadata.provider : 'gemini';
            const model = msg.model || 'gemini-2.5-flash';
            
            const cachedLimits = {
                timestamp: Date.now(),
                limit_requests: type === 'RPD' ? "Max" : "15",
                remaining_requests: "0",
                reset_requests: type === 'RPD' ? "Tomorrow" : "60s"
            };
            localStorage.setItem(`ai-rate-limits-${provider}-${model}`, JSON.stringify(cachedLimits));
            syncAIUsageFromServer();
            
            const menu = document.getElementById(`ai-limit-menu-${idx}`);
            if (menu) menu.style.display = 'none';
        }
        
        function clearMockLimits(idx) {
            const msg = aiChatHistory[idx];
            if (!msg) return;
            const provider = msg.metadata ? msg.metadata.provider : 'gemini';
            const model = msg.model || 'gemini-2.5-flash';
            localStorage.removeItem(`ai-rate-limits-${provider}-${model}`);
            
            syncAIUsageFromServer();
            
            const menu = document.getElementById(`ai-limit-menu-${idx}`);
            if (menu) menu.style.display = 'none';
        }

        function updateAIToolsButtonVisuals() {
            const btn = document.getElementById('ai-tools-dropdown-btn');
            if (!btn) return;
            
            const masterCb = document.getElementById('ai-tool-master');
            let anyEnabled = false;
            if (masterCb && masterCb.checked) {
                document.querySelectorAll('.ai-tool-sub').forEach(cb => {
                    if (cb.checked) anyEnabled = true;
                });
            }
            
            if (anyEnabled) {
                btn.style.background = 'rgba(16, 185, 129, 0.15)';
                btn.style.borderColor = '#10b981';
                btn.style.color = '#10b981';
                btn.onmouseenter = () => {
                    btn.style.background = 'rgba(16, 185, 129, 0.25)';
                    btn.style.borderColor = '#10b981';
                    btn.style.color = '#10b981';
                };
                btn.onmouseleave = () => {
                    btn.style.background = 'rgba(16, 185, 129, 0.15)';
                    btn.style.borderColor = '#10b981';
                    btn.style.color = '#10b981';
                };
            } else {
                btn.style.background = 'none';
                btn.style.borderColor = 'var(--border-color)';
                btn.style.color = 'var(--text-secondary)';
                btn.onmouseenter = () => {
                    btn.style.borderColor = 'var(--accent-color)';
                    btn.style.color = 'var(--accent-color)';
                };
                btn.onmouseleave = () => {
                    btn.style.borderColor = 'var(--border-color)';
                    btn.style.color = 'var(--text-secondary)';
                };
            }
        }

        function toggleAIToolsDropdown() {
            const menu = document.getElementById('ai-tools-dd-menu');
            const isOpen = menu.style.display === 'flex';
            closeAIDropdowns();
            if (!isOpen) {
                menu.style.display = 'flex';
                setTimeout(() => document.addEventListener('click', _aiToolsOutside), 0);
            }
        }
        function _aiToolsOutside(e) {
            const container = document.getElementById('ai-tools-settings-container');
            if (container && !container.contains(e.target)) {
                document.getElementById('ai-tools-dd-menu').style.display = 'none';
                document.removeEventListener('click', _aiToolsOutside);
            }
        }
        function toggleMasterToolCheckbox(checked) {
            document.querySelectorAll('.ai-tool-sub').forEach(cb => {
                cb.checked = checked;
            });
            const input = document.getElementById('tavily-api-key-input');
            if (input) input.disabled = !checked;
            
            const webSearchCb = document.getElementById('ai-tool-websearch');
            if (webSearchCb) toggleWebSearchField(webSearchCb.checked && checked);
            
            saveAIToolsConfig();
        }
        function toggleWebSearchField(checked) {
            const container = document.getElementById('tavily-key-container');
            const savedMsg = document.getElementById('tavily-api-key-saved-msg');
            const input = document.getElementById('tavily-api-key-input');
            const masterCb = document.getElementById('ai-tool-master');
            const isMaster = masterCb ? masterCb.checked : true;
            
            const hasKey = !!(localStorage.getItem('tavily-api-key'));
            
            if (container) {
                container.style.display = (checked && isMaster && !hasKey) ? 'flex' : 'none';
            }
            if (savedMsg) {
                savedMsg.style.display = (checked && isMaster && hasKey) ? 'flex' : 'none';
            }
            if (input) {
                input.disabled = !checked || !isMaster;
            }
        }
        function saveTavilyAPIKey() {
            const key = document.getElementById('tavily-api-key-input').value.trim();
            if (key) {
                localStorage.setItem('tavily-api-key', key);
                updateTavilyKeyUI(true);
            }
        }
        function clearTavilyAPIKey() {
            const existingKey = localStorage.getItem('tavily-api-key') || '';
            document.getElementById('tavily-api-key-input').value = existingKey;
            updateTavilyKeyUI(false);
        }
        function updateTavilyKeyUI(hasKey) {
            const container = document.getElementById('tavily-key-container');
            const savedMsg = document.getElementById('tavily-api-key-saved-msg');
            const webSearchCb = document.getElementById('ai-tool-websearch');
            const isWebSearch = webSearchCb ? webSearchCb.checked : false;
            
            const masterCb = document.getElementById('ai-tool-master');
            const isMaster = masterCb ? masterCb.checked : true;
            
            if (hasKey) {
                if (container) container.style.display = 'none';
                if (savedMsg) savedMsg.style.display = (isWebSearch && isMaster) ? 'flex' : 'none';
            } else {
                if (container) container.style.display = (isWebSearch && isMaster) ? 'flex' : 'none';
                if (savedMsg) savedMsg.style.display = 'none';
            }
        }
        function updateToolState() {
            const masterCb = document.getElementById('ai-tool-master');
            let anyChecked = false;
            document.querySelectorAll('.ai-tool-sub').forEach(cb => {
                if (cb.checked) anyChecked = true;
            });
            if (masterCb) {
                masterCb.checked = anyChecked;
            }
            
            const webSearchCb = document.getElementById('ai-tool-websearch');
            const masterChecked = masterCb ? masterCb.checked : false;
            if (webSearchCb) {
                toggleWebSearchField(webSearchCb.checked && masterChecked);
            }
            
            saveAIToolsConfig();
        }
        function saveAIToolsConfig() {
            const config = {
                master: document.getElementById('ai-tool-master').checked,
                tools: {}
            };
            document.querySelectorAll('.ai-tool-sub').forEach(cb => {
                config.tools[cb.getAttribute('data-tool')] = cb.checked;
            });
            localStorage.setItem('ai-tools-config', JSON.stringify(config));
            updateAIToolsButtonVisuals();
        }
        function initAIToolsConfig() {
            try {
                const saved = localStorage.getItem('ai-tools-config');
                const tavilyKey = localStorage.getItem('tavily-api-key') || '';
                const keyInput = document.getElementById('tavily-api-key-input');
                if (keyInput) keyInput.value = tavilyKey;
                updateTavilyKeyUI(!!tavilyKey);

                if (saved) {
                    const config = JSON.parse(saved);
                    const masterCb = document.getElementById('ai-tool-master');
                    if (masterCb) {
                        masterCb.checked = config.master;
                        document.querySelectorAll('.ai-tool-sub').forEach(cb => {
                            const toolName = cb.getAttribute('data-tool');
                            if (config.tools && config.tools[toolName] !== undefined) {
                                cb.checked = config.tools[toolName];
                            }
                        });
                        
                        const webSearchCb = document.getElementById('ai-tool-websearch');
                        if (webSearchCb) {
                            toggleWebSearchField(webSearchCb.checked);
                        }
                    }
                }
                updateAIToolsButtonVisuals();
                refreshAIProviderLabels();
            } catch (e) {
                console.error("Error loading tool config:", e);
            }
        }

        function closeAIDropdowns() {
            document.getElementById('ai-provider-dd-menu').style.display = 'none';
            document.getElementById('ai-model-dd-menu').style.display = 'none';
            const accMenu = document.getElementById('ai-acc-label-dd-menu');
            if (accMenu) accMenu.style.display = 'none';
            const toolsMenu = document.getElementById('ai-tools-dd-menu');
            if (toolsMenu) toolsMenu.style.display = 'none';
        }

        function updateAIModelSelectedTags(val) {
            const container = document.getElementById('ai-model-dd-tags-container');
            if (!container) return;
            container.innerHTML = '';
            
            if (!val) return;
            
            const provider = document.getElementById('ai-provider-select').value;
            const speeds = getModelSpeeds();
            const providerSpeeds = speeds[provider] || {};
            const speed = providerSpeeds[val] || 'Medium';
            
            const spec = getModelSpec(provider, val) || {};
            const usage = getCalculatedUsage(provider, val);
            
            const parseLimitVal = (v) => {
                if (!v) return 0;
                if (typeof v === 'number') return v;
                const clean = String(v).toUpperCase().trim();
                if (clean === 'UNLIMITED' || clean === '-') return Infinity;
                const num = parseFloat(clean);
                if (isNaN(num)) return 0;
                if (clean.includes('K')) return num * 1000;
                if (clean.includes('M')) return num * 1000000;
                return num;
            };
            
            const customSignToggle = localStorage.getItem('ai-custom-fallback-sign-toggle') === 'true';
            const customSignText = localStorage.getItem('ai-custom-fallback-sign-text') || '∞';
            const defaultSign = customSignToggle ? customSignText : '∞';
            
            const limitRPD = parseLimitVal(spec.rpd);
            
            let pctText = defaultSign;
            let pctColor = 'var(--text-muted)';
            let pctBg = 'rgba(255,255,255,0.05)';
            
            if (limitRPD && limitRPD !== Infinity && limitRPD > 0) {
                const used = usage.requestsLastDay || 0;
                const pct = Math.max(0, Math.min(100, Math.round(((limitRPD - used) / limitRPD) * 100)));
                pctText = `${pct}%`;
                if (pct > 50) {
                    pctColor = '#10b981';
                    pctBg = 'rgba(16, 185, 129, 0.15)';
                } else if (pct >= 10) {
                    pctColor = '#f59e0b';
                    pctBg = 'rgba(245, 158, 11, 0.15)';
                } else {
                    pctColor = '#f87171';
                    pctBg = 'rgba(248, 113, 113, 0.15)';
                }
            }
            
            const useTag = document.createElement('span');
            useTag.style.cssText = `font-size:0.58rem; padding:0.5px 4px; border-radius:3px; font-weight:700; background:${pctBg}; color:${pctColor}; text-transform:uppercase; flex-shrink:0; display:inline-flex; align-items:center; justify-content:center;`;
            if (pctText === '∞') {
                useTag.style.padding = '2px 4px';
                useTag.innerHTML = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="display:block;"><path d="M12 12c-2-2.67-4-4-6-4a4 4 0 1 0 0 8c2 0 4-1.33 6-4Zm0 0c2 2.67 4 4 6 4a4 4 0 1 0 0-8c-2 0-4 1.33-6 4Z"/></svg>`;
            } else {
                useTag.textContent = pctText;
            }
            container.appendChild(useTag);
            
            if (speed !== 'None') {
                const sTag = document.createElement('span');
                sTag.textContent = speed;
                sTag.style.cssText = `font-size:0.58rem; padding:0.5px 4px; border-radius:3px; font-weight:700; text-transform:uppercase; flex-shrink:0;`;
                
                if (speed === 'Fast') {
                    sTag.style.background = 'rgba(96, 165, 250, 0.15)';
                    sTag.style.color = '#60a5fa';
                } else if (speed === 'Medium') {
                    sTag.style.background = 'rgba(245, 158, 11, 0.15)';
                    sTag.style.color = '#f59e0b';
                } else if (speed === 'Slow') {
                    sTag.style.background = 'rgba(248, 113, 113, 0.15)';
                    sTag.style.color = '#f87171';
                }
                container.appendChild(sTag);
            }
        }

        function syncAIModelDropdown() {
            const sel = document.getElementById('ai-model-select');
            const menu = document.getElementById('ai-model-dd-menu');
            menu.innerHTML = '';
            
            const provider = document.getElementById('ai-provider-select').value;
            const speeds = getModelSpeeds();
            const providerSpeeds = speeds[provider] || {};
            
            const customSignToggle = localStorage.getItem('ai-custom-fallback-sign-toggle') === 'true';
            const customSignText = localStorage.getItem('ai-custom-fallback-sign-text') || '∞';
            const defaultSign = customSignToggle ? customSignText : '∞';
            
            const bookmarks = getBookmarkedModels();
            const isCodexOption = (opt) => String(opt?.value || '').toLowerCase().startsWith('codex:');
            const allOptions = Array.from(sel.options);
            const geminiOptions = allOptions.filter(opt => !isCodexOption(opt));
            const codexOptions = allOptions.filter(opt => isCodexOption(opt));
            const useGroups = provider === 'gemini' && geminiOptions.length > 0 && codexOptions.length > 0;

            const appendGroupHeader = (title, isCodex) => {
                const hdr = document.createElement('div');
                hdr.className = 'ai-suggest-dd-group' + (isCodex ? ' codex' : '');
                hdr.style.padding = '7px 12px 4px';
                hdr.textContent = title;
                menu.appendChild(hdr);
            };

            const appendOptionItem = (opt) => {
                const div = document.createElement('div');
                div.className = 'ai-dd-opt';
                div.dataset.val = opt.value;
                div.style.cssText = 'padding:8px 12px; font-size:0.78rem; color:var(--text-primary); cursor:pointer; display:flex; justify-content:space-between; align-items:center; border-bottom: 1px solid rgba(255,255,255,0.03);';
                
                const isBookmarked = bookmarks.includes(opt.value);
                const labelSpan = document.createElement('span');
                labelSpan.textContent = (isBookmarked ? '★ ' : '') + opt.text;
                div.appendChild(labelSpan);
                
                const rightContainer = document.createElement('div');
                rightContainer.style.cssText = 'display:flex; align-items:center; gap:6px;';
                
                const spec = getModelSpec(provider, opt.value) || {};
                const usage = getCalculatedUsage(provider, opt.value);
                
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
                
                const limitRPD = parseLimitVal(spec.rpd);
                
                let pctText = defaultSign;
                let pctColor = 'var(--text-muted)';
                let pctBg = 'rgba(255,255,255,0.05)';
                
                if (limitRPD && limitRPD !== Infinity && limitRPD > 0) {
                    const used = usage.requestsLastDay || 0;
                    const pct = Math.max(0, Math.min(100, Math.round(((limitRPD - used) / limitRPD) * 100)));
                    pctText = `${pct}%`;
                    if (pct > 50) {
                        pctColor = '#10b981';
                        pctBg = 'rgba(16, 185, 129, 0.15)';
                    } else if (pct >= 10) {
                        pctColor = '#f59e0b';
                        pctBg = 'rgba(245, 158, 11, 0.15)';
                    } else {
                        pctColor = '#f87171';
                        pctBg = 'rgba(248, 113, 113, 0.15)';
                    }
                }
                
                const useTag = document.createElement('span');
                useTag.style.cssText = `font-size:0.62rem; padding:1px 5px; border-radius:3px; font-weight:700; background:${pctBg}; color:${pctColor}; text-transform:uppercase; flex-shrink:0; display:inline-flex; align-items:center; justify-content:center;`;
                if (pctText === '∞') {
                    useTag.style.padding = '3px 5px';
                    useTag.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="display:block;"><path d="M12 12c-2-2.67-4-4-6-4a4 4 0 1 0 0 8c2 0 4-1.33 6-4Zm0 0c2 2.67 4 4 6 4a4 4 0 1 0 0-8c-2 0-4 1.33-6 4Z"/></svg>`;
                } else {
                    useTag.textContent = pctText;
                }
                rightContainer.appendChild(useTag);
                
                const speed = providerSpeeds[opt.value] || 'Medium';
                if (speed !== 'None') {
                    const tag = document.createElement('span');
                    tag.textContent = speed;
                    tag.style.fontSize = '0.62rem';
                    tag.style.padding = '1px 5px';
                    tag.style.borderRadius = '3px';
                    tag.style.fontWeight = '700';
                    tag.style.textTransform = 'uppercase';
                    tag.style.flexShrink = '0';
                    
                    if (speed === 'Fast') {
                        tag.style.background = 'rgba(96, 165, 250, 0.15)';
                        tag.style.color = '#60a5fa';
                    } else if (speed === 'Medium') {
                        tag.style.background = 'rgba(245, 158, 11, 0.15)';
                        tag.style.color = '#f59e0b';
                    } else if (speed === 'Slow') {
                        tag.style.background = 'rgba(248, 113, 113, 0.15)';
                        tag.style.color = '#f87171';
                    }
                    rightContainer.appendChild(tag);
                }
                
                div.appendChild(rightContainer);
                
                const isSelected = opt.value === sel.value;
                if (isSelected) { div.style.color = 'var(--accent-color)'; div.style.fontWeight = '600'; }
                div.onmouseenter = () => { div.style.background = 'rgba(255,255,255,0.06)'; };
                div.onmouseleave = () => { div.style.background = 'transparent'; };
                div.onclick = () => selectAIModel(opt.value, opt.text);
                menu.appendChild(div);
            };

            if (useGroups) {
                appendGroupHeader('Gemini (Failover)', false);
                geminiOptions.forEach(appendOptionItem);
                appendGroupHeader('Codex CLI', true);
                codexOptions.forEach(appendOptionItem);
            } else {
                allOptions.forEach(appendOptionItem);
            }
            const activeOpt = sel.options[sel.selectedIndex];
            const activeIsBookmarked = activeOpt ? bookmarks.includes(activeOpt.value) : false;
            document.getElementById('ai-model-dd-label').textContent = (activeIsBookmarked ? '★ ' : '') + (activeOpt?.text || '');
            updateAIModelSelectedTags(activeOpt ? activeOpt.value : '');
        }
        // ─────────────────────────────────────────────────────────────────────

        function handleAIProviderChange() {
            const provider = document.getElementById('ai-provider-select').value;
            localStorage.setItem('ai-provider', provider);
            
            const geminiKey = localStorage.getItem('gemini-api-key') || '';
            const groqKey = localStorage.getItem('groq-api-key') || '';
            const morphKey = localStorage.getItem('morph-api-key') || '';
            const openrouterKey = localStorage.getItem('openrouter-api-key') || '';

            updateRateLimitsUI();

            const modelSelect = document.getElementById('ai-model-select');
            modelSelect.innerHTML = '';
            
            const hiddenObj = getHiddenModels();
            const hiddenList = hiddenObj[provider] || [];
            
            // Filter models: exclude those that are in hiddenList
            const availableModels = getMergedAIModels(provider).filter(m => !hiddenList.includes(m.val));
            
            // If all models are hidden, we fall back to showing all to avoid an empty dropdown
            const finalModels = availableModels.length > 0 ? availableModels : getMergedAIModels(provider);

            const bookmarks = getBookmarkedModels();
            // Sort bookmarked models to the top
            finalModels.sort((a, b) => {
                const isBookmarkedA = bookmarks.includes(a.val);
                const isBookmarkedB = bookmarks.includes(b.val);
                if (isBookmarkedA === isBookmarkedB) return 0;
                return isBookmarkedA ? -1 : 1;
            });

            finalModels.forEach(m => {
                const opt = document.createElement('option');
                opt.value = m.val;
                opt.textContent = m.label;
                modelSelect.appendChild(opt);
            });

            // Find the saved model or fallback
            let defaultModel = 'gemini-2.5-flash';
            if (provider === 'morph') defaultModel = 'morph-qwen35-397b';
            else if (provider === 'groq') defaultModel = 'llama-3.3-70b-versatile';

            const savedModel = localStorage.getItem('ai-model-' + provider) || defaultModel;
            // If the saved model is hidden, set select value to the first available non-hidden model, and also update localStorage
            if (finalModels.some(m => m.val === savedModel)) {
                modelSelect.value = savedModel;
            } else {
                const fallbackModel = finalModels[0]?.val || defaultModel;
                modelSelect.value = fallbackModel;
                localStorage.setItem('ai-model-' + provider, fallbackModel);
            }

            syncAIModelDropdown();
        }

        function handleAIModelChange() {
            const provider = document.getElementById('ai-provider-select').value;
            const model = document.getElementById('ai-model-select').value;
            if (provider === 'gemini') {
                localStorage.setItem('ai-model-gemini', model);
            } else if (provider === 'morph') {
                localStorage.setItem('ai-model-morph', model);
            } else {
                localStorage.setItem('ai-model-groq', model);
            }
            updateRateLimitsUI();
        }


        function closeAICopilotPopover() {
            const pop = document.getElementById('ai-copilot-popover');
            const btn = document.getElementById('ai-copilot-btn');
            if (pop) pop.classList.remove('show');
            if (btn) btn.classList.remove('active');
        }


        function handleAIPromptKeydown(e) {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (!aiAbortController) {
                    generateAICommand();
                }
            }
        }

        async function generateAICommand(rePromptIdx = null) {
            if (aiAbortController) {
                aiAbortController.abort();
                aiAbortController = null;
                return;
            }

            let prompt = '';
            const promptInput = document.getElementById('ai-prompt-input');
            if (rePromptIdx !== null) {
                prompt = aiChatHistory[rePromptIdx].content;
            } else {
                prompt = promptInput.value.trim();
                if (!prompt) return;
            }
            
            const provider = document.getElementById('ai-provider-select').value;
            const apiKey = provider === 'gemini' 
                ? (localStorage.getItem('gemini-api-key') || '')
                : provider === 'morph'
                ? (localStorage.getItem('morph-api-key') || '')
                : provider === 'openrouter'
                ? (localStorage.getItem('openrouter-api-key') || '')
                : (localStorage.getItem('groq-api-key') || '');
            const model = document.getElementById('ai-model-select').value;
            
            // Get active system prompt instruction text dynamically
            let system_instruction = '';
            const activePromptId = getActiveSystemPromptId();
            if (activePromptId) {
                try {
                    const prompts = getCustomSystemPrompts();
                    const found = prompts.find(p => p.id === activePromptId);
                    if (found) system_instruction = found.text;
                } catch(e) {}
            }
            
            // Build tools_enabled array based on checkboxes
            const toolsEnabled = [];
            const masterCb = document.getElementById('ai-tool-master');
            if (masterCb && masterCb.checked) {
                document.querySelectorAll('.ai-tool-sub').forEach(cb => {
                    if (cb.checked) {
                        toolsEnabled.push(cb.getAttribute('data-tool'));
                    }
                });
            }

            const submitBtn = document.getElementById('ai-copilot-submit');
            
            const originalHtml = submitBtn.innerHTML;
            const originalTitle = submitBtn.title;

            // Change submit button to a Cancel button style
            submitBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" style="display:block;"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>`;
            submitBtn.classList.add('generating');
            submitBtn.title = 'Cancel Generation';
            submitBtn.disabled = false;
            
            // Show loading icon in browser tab
            if (typeof FaviconManager !== 'undefined') FaviconManager.setLoading();

            const priorHistory = rePromptIdx !== null 
                ? aiChatHistory.slice(0, rePromptIdx) 
                : aiChatHistory.slice(0, -1);

            if (rePromptIdx === null) {
                // Push user message to history, render, and clear prompt
                aiChatHistory.push({ role: 'user', content: prompt });
                saveAIChatHistory();
                renderAIChatHistory();
                promptInput.value = '';
            }
            aiAbortController = new AbortController();

            try {
                const res = await fetch('/api/ai-command', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    signal: aiAbortController.signal,
                    body: JSON.stringify({
                        prompt: prompt,
                        api_key: apiKey,
                        provider: provider,
                        model: model,
                        system_instruction: system_instruction,
                        history: priorHistory,
                        tools_enabled: toolsEnabled,
                        tavily_api_key: localStorage.getItem('tavily-api-key') || '',
                        project: activeProject
                    })
                });
                
                let data;
                try {
                    data = await res.json();
                } catch (e) {
                    throw new Error(`Server returned invalid response (Status: ${res.status}).`);
                }
                if (!res.ok) {
                    if (res.status === 429 && data.rate_limit_info) {
                        const info = data.rate_limit_info;
                        const cachedLimits = {
                            timestamp: Date.now(),
                            limit_requests: info.limit_type === 'RPD' ? "Max" : "15",
                            remaining_requests: "0",
                            reset_requests: info.limit_type === 'RPD' ? "Tomorrow" : "60s"
                        };
                        localStorage.setItem(`ai-rate-limits-${provider}-${model}`, JSON.stringify(cachedLimits));
                        syncAIUsageFromServer();
                    }
                    throw new Error(data.error || 'Failed to generate command');
                }
                
                // Update user message metadata with actual token usage
                const userMsgIdx = rePromptIdx !== null ? rePromptIdx : (aiChatHistory.length - 1);
                if (aiChatHistory[userMsgIdx] && aiChatHistory[userMsgIdx].metadata) {
                    aiChatHistory[userMsgIdx].metadata.usage = data.usage_metadata;
                }
                
                if (data.rate_limits) {
                    const limitsWithTime = {
                        ...data.rate_limits,
                        timestamp: Date.now()
                    };
                    localStorage.setItem(`ai-rate-limits-${provider}-${model}`, JSON.stringify(limitsWithTime));
                }

                // Track client side usage metadata fallback
                const tokensUsed = data.usage_metadata ? (data.usage_metadata.totalTokenCount || 0) : 0;
                recordRequestUsage(provider, model, tokensUsed);
                syncAIUsageFromServer();
                
                const command = data.command;
                aiChatHistory.push({ 
                    role: 'assistant', 
                    content: command, 
                    model: model, 
                    tools_used: data.tools_used || [],
                    tool_logs: data.tool_logs || [],
                    metadata: {
                        prompt: prompt,
                        system_prompt: system_instruction,
                        tools: toolsEnabled,
                        provider: provider,
                        model: model,
                        history_len: priorHistory.length,
                        usage: data.usage_metadata
                    }
                });
                saveAIChatHistory();
                renderAIChatHistory();
            } catch (err) {
                if (err.name === 'AbortError') {
                    console.log("AI generation was aborted by user.");
                    aiChatHistory.push({ 
                        role: 'assistant', 
                        content: `*Generation cancelled by user.*`,
                        model: model,
                        metadata: {
                            prompt: prompt,
                            system_prompt: system_instruction,
                            tools: toolsEnabled,
                            provider: provider,
                            model: model,
                            history_len: priorHistory.length
                        }
                    });
                    saveAIChatHistory();
                    renderAIChatHistory();
                } else {
                    console.error("AI Copilot Error:", err);
                    aiChatHistory.push({ 
                        role: 'assistant', 
                        content: `Error: ${err.message}`,
                        model: model,
                        metadata: {
                            prompt: prompt,
                            system_prompt: system_instruction,
                            tools: toolsEnabled,
                            provider: provider,
                            model: model,
                            history_len: priorHistory.length
                        }
                    });
                    saveAIChatHistory();
                    renderAIChatHistory();
                }
            } finally {
                aiAbortController = null;
                submitBtn.innerHTML = originalHtml;
                submitBtn.classList.remove('generating');
                submitBtn.title = originalTitle;
                submitBtn.disabled = false;

                
                // Revert to original icon in browser tab
                if (typeof FaviconManager !== 'undefined') FaviconManager.reset();

                if (rePromptIdx === null) {
                    promptInput.focus();
                }
            }
        }

        // Add keyboard shortcut Ctrl+I
        window.addEventListener('keydown', (e) => {
            if (e.ctrlKey && e.key.toLowerCase() === 'i') {
                e.preventDefault();
                toggleAICopilotPopover();
            }
        });

        // ── Mobile Keyboard Input Popover Helpers ───────────────────────────
        function toggleMobileInputTray(e) {
            if (e) e.stopPropagation();
            const pop = document.getElementById('mobile-input-popover');
            if (pop.classList.contains('show')) {
                closeMobileInputTray();
            } else {
                closeAllStatusPopovers();
                pop.classList.add('show');
                document.getElementById('mobile-keyboard-btn').classList.add('active');
                
                const txt = document.getElementById('mobile-input-textarea');
                if (txt) {
                    txt.focus();
                }
                
                _popoverOutside('mobile-input-popover', 'mobile-keyboard-btn', closeMobileInputTray);
            }
        }

        function closeMobileInputTray() {
            const pop = document.getElementById('mobile-input-popover');
            const btn = document.getElementById('mobile-keyboard-btn');
            if (pop) pop.classList.remove('show');
            if (btn) btn.classList.remove('active');
        }

        function clearMobileInput() {
            const txt = document.getElementById('mobile-input-textarea');
            if (txt) txt.value = '';
        }

        function sendMobileInput() {
            if (!activeProject) {
                alert("Please select a workspace project first.");
                return;
            }
            const txt = document.getElementById('mobile-input-textarea');
            if (!txt) return;
            const command = txt.value;
            if (!command) return;

            if (socket && socket.connected) {
                const activePane = terminalPanes && terminalPanes.find(p => p.socket === socket);
                const paneId = activePane ? activePane.paneId : 'main';
                socket.emit('pty-input', { project: activeProject, paneId, data: command });
            } else {
                fetch(`/input/${activeProject}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ data: command })
                }).catch(err => console.error('Mobile Input Tray send error:', err));
            }
            
            txt.value = '';
            closeMobileInputTray();
        }

        function handleMobileInputKeydown(e) {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendMobileInput();
            }
        }

        // ─── Custom Terminal Button Modal ─────────────────────────────────────────
        let customBtnSelectedFont = '';

        // Convert any CSS color string to a #rrggbb hex value for use in <input type="color">
        function toHexColor(color) {
            if (!color) return null;
            if (/^#[0-9a-fA-F]{6}$/.test(color)) return color;
            if (/^#[0-9a-fA-F]{3}$/.test(color)) {
                const [, r, g, b] = color.match(/^#(.)(.)(.)$/);
                return '#' + r+r + g+g + b+b;
            }
            // Use canvas to resolve named colors / rgb()
            try {
                const ctx = document.createElement('canvas').getContext('2d');
                ctx.fillStyle = color;
                const c = ctx.fillStyle; // browser normalizes to #rrggbb
                if (/^#[0-9a-fA-F]{6}$/.test(c)) return c;
            } catch(e) {}
            return null;
        }

        function resetCustomBtnColors() {
            document.getElementById('custom-btn-bg-color').value = '#0f172a';
            document.getElementById('custom-btn-fg-color').value = '#94a3b8';
        }

        function toggleCustomBtnFontDropdown() {
            const dropdown = document.getElementById('custom-btn-font-dropdown');
            const search = document.getElementById('custom-btn-font-search');
            const isOpen = dropdown.style.display === 'flex';
            if (isOpen) {
                dropdown.style.display = 'none';
            } else {
                dropdown.style.display = 'flex';
                search.value = '';
                renderCustomBtnFontOptions('');
                search.focus();
                setTimeout(() => document.addEventListener('click', handleCustomBtnFontOutsideClick), 0);
            }
        }

        function handleCustomBtnFontOutsideClick(e) {
            const container = document.getElementById('custom-btn-font-container');
            if (container && !container.contains(e.target)) {
                document.getElementById('custom-btn-font-dropdown').style.display = 'none';
                document.removeEventListener('click', handleCustomBtnFontOutsideClick);
            }
        }

        function filterCustomBtnFontOptions() {
            renderCustomBtnFontOptions(document.getElementById('custom-btn-font-search').value);
        }

        function renderCustomBtnFontOptions(filterText = '') {
            const list = document.getElementById('custom-btn-font-list');
            if (!list) return;
            list.innerHTML = '';
            const lower = filterText.toLowerCase();
            // Include "Default" option at top
            const fonts = ['Default', ...systemFonts].filter(f => f.toLowerCase().includes(lower));
            fonts.forEach(font => {
                const fontVal = font === 'Default' ? '' :
                    (font.includes(' ') ? `'${font}', monospace` : `${font}, monospace`);
                const isSelected = customBtnSelectedFont === fontVal;
                const div = document.createElement('div');
                div.className = `custom-option${isSelected ? ' selected' : ''}`;
                div.setAttribute('data-value', fontVal);
                div.style.fontFamily = fontVal || 'inherit';
                div.onclick = () => {
                    customBtnSelectedFont = fontVal;
                    document.getElementById('custom-btn-font-label').textContent = font;
                    document.getElementById('custom-btn-font-dropdown').style.display = 'none';
                    document.removeEventListener('click', handleCustomBtnFontOutsideClick);
                };
                div.innerHTML = `<span>${font}</span>${isSelected ? '<span style="font-size:0.8rem;">✓</span>' : ''}`;
                list.appendChild(div);
            });
            if (fonts.length === 0) {
                const noResult = document.createElement('div');
                noResult.style.cssText = 'padding:10px 14px; font-size:0.82rem; color:var(--text-secondary); text-align:center;';
                noResult.textContent = 'No matching fonts';
                list.appendChild(noResult);
            }
        }

        function setCustomBtnBold(active) {
            const btn = document.getElementById('custom-btn-bold-btn');
            if (!btn) return;
            btn.dataset.active = String(active);
            btn.style.background = active ? 'var(--accent-color)' : 'var(--bg-main)';
            btn.style.color = active ? '#fff' : 'var(--text-secondary)';
            btn.style.borderColor = active ? 'var(--accent-color)' : 'var(--border-color)';
        }

        function setCustomBtnItalic(active) {
            const btn = document.getElementById('custom-btn-italic-btn');
            if (!btn) return;
            btn.dataset.active = String(active);
            btn.style.background = active ? 'var(--accent-color)' : 'var(--bg-main)';
            btn.style.color = active ? '#fff' : 'var(--text-secondary)';
            btn.style.borderColor = active ? 'var(--accent-color)' : 'var(--border-color)';
        }

        function toggleCustomBtnBold() {
            const btn = document.getElementById('custom-btn-bold-btn');
            setCustomBtnBold(btn.dataset.active !== 'true');
        }

        function toggleCustomBtnItalic() {
            const btn = document.getElementById('custom-btn-italic-btn');
            setCustomBtnItalic(btn.dataset.active !== 'true');
        }

        let customBtnTargetPaneId = null;
        let customBtnEditIndex = null;

        function openCustomButtonModal(paneId, editIndex = null) {
            customBtnTargetPaneId = paneId;
            customBtnEditIndex = editIndex;
            
            let initialLabel = '';
            let initialData = '';
            
            if (editIndex !== null) {
                const existing = allCustomBtns || [];
                if (existing[editIndex]) {
                    initialLabel = existing[editIndex].label || existing[editIndex].rawLabel || '';
                    initialData = existing[editIndex].raw_data || existing[editIndex].data;
                }
            }
            
            document.getElementById('custom-btn-label').value = initialLabel;
            document.getElementById('custom-btn-keycode').value = initialData;
            
            // Populate color pickers
            let initialBg = '#0f172a';
            let initialFg = '#94a3b8';
            // Populate font + border fields
            let initialFontFamily = '';
            let initialFontSize = '';
            let initialBold = false;
            let initialItalic = false;
            let initialBorderColor = '#334155';
            let initialBorderWidth = '';
            let initialBorderRadius = '';
            if (editIndex !== null) {
                const existing = allCustomBtns || [];
                if (existing[editIndex]) {
                    if (existing[editIndex].bg) initialBg = toHexColor(existing[editIndex].bg) || initialBg;
                    if (existing[editIndex].fg) initialFg = toHexColor(existing[editIndex].fg) || initialFg;
                    initialFontFamily = existing[editIndex].fontFamily || '';
                    initialFontSize = existing[editIndex].fontSize || '';
                    initialBold = existing[editIndex].bold || false;
                    initialItalic = existing[editIndex].italic || false;
                    initialBorderColor = existing[editIndex].borderColor || '#334155';
                    initialBorderWidth = existing[editIndex].borderWidth || '';
                    initialBorderRadius = existing[editIndex].borderRadius || '';
                }
            }
            document.getElementById('custom-btn-bg-color').value = initialBg;
            document.getElementById('custom-btn-fg-color').value = initialFg;
            customBtnSelectedFont = initialFontFamily;
            document.getElementById('custom-btn-font-label').textContent = initialFontFamily
                ? initialFontFamily.replace(/'/g, '').split(',')[0].trim()
                : 'Default';
            document.getElementById('custom-btn-font-size').value = initialFontSize;
            setCustomBtnBold(initialBold);
            setCustomBtnItalic(initialItalic);
            document.getElementById('custom-btn-border-color').value = initialBorderColor;
            document.getElementById('custom-btn-border-width').value = initialBorderWidth;
            document.getElementById('custom-btn-border-radius').value = initialBorderRadius;

            const isEditing = editIndex !== null;
            document.getElementById('custom-btn-modal-title').innerText = isEditing ? 'Edit Custom Button' : 'Add Custom Button';
            document.getElementById('custom-btn-save').innerText = isEditing ? 'Save Changes' : 'Add Button';
            
            const delBtn = document.getElementById('custom-btn-delete');
            if (delBtn) delBtn.style.display = isEditing ? 'inline-block' : 'none';

            document.getElementById('custom-btn-modal').classList.add('show');
            setTimeout(() => document.getElementById('custom-btn-label').focus(), 100);
        }

        function closeCustomButtonModal() {
            document.getElementById('custom-btn-modal').classList.remove('show');
            customBtnTargetPaneId = null;
            customBtnEditIndex = null;
        }


        async function deleteCustomButton() {
            if (customBtnEditIndex === null) return;
            allCustomBtns.splice(customBtnEditIndex, 1);
            await saveCustomBtnsToServer();
            
            closeCustomButtonModal();
            refreshAllPaneCustomButtons();
        }

        async function saveCustomButton() {
            const label = document.getElementById('custom-btn-label').value.trim();
            const keycode = document.getElementById('custom-btn-keycode').value;
            if (!label || !keycode) return;

            const bg = document.getElementById('custom-btn-bg-color').value || '';
            const fg = document.getElementById('custom-btn-fg-color').value || '';

            // Parse escape sequences in keycode string
            const parseEscapes = (s) => s
                .replace(/\\t/g, '\t')
                .replace(/\\r/g, '\r')
                .replace(/\\n/g, '\n')
                .replace(/\\x1b/gi, '\x1b')
                .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
                .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

            const data = parseEscapes(keycode);

            let existing = allCustomBtns || [];
            
            const fontFamily = customBtnSelectedFont || '';
            const fontSize = document.getElementById('custom-btn-font-size').value.trim();
            const bold = document.getElementById('custom-btn-bold-btn').dataset.active === 'true';
            const italic = document.getElementById('custom-btn-italic-btn').dataset.active === 'true';
            const borderColor = document.getElementById('custom-btn-border-color').value || '';
            const borderWidth = document.getElementById('custom-btn-border-width').value.trim();
            const borderRadius = document.getElementById('custom-btn-border-radius').value.trim();

            const btnConfig = { label, data, raw_data: keycode, bg, fg, fontFamily, fontSize, bold, italic, borderColor, borderWidth, borderRadius };
            if (customBtnEditIndex !== null) {
                existing[customBtnEditIndex] = btnConfig;
            } else {
                existing.push(btnConfig);
            }
            
            allCustomBtns = existing;
            await saveCustomBtnsToServer();

            closeCustomButtonModal();
            refreshAllPaneCustomButtons();
        }

        function addCustomButtonToPane(paneId, btnConfig, index) {
            const paneDiv = document.querySelector(`.terminal-pane[data-pane-id="${paneId}"]`);
            if (!paneDiv) return;
            if (isTerminalCustomButtonHidden(btnConfig)) return;

            // Compute top offset: after the + button (36px) + 30px per custom button
            const existingCustom = paneDiv.querySelectorAll('.terminal-pane-custom-btn').length;
            const top = 36 + existingCustom * 30;

            const bgStr = btnConfig.bg ? `background:${btnConfig.bg};` : 'background:rgba(15,23,42,0.9);';
            const fgStr = btnConfig.fg ? `color:${btnConfig.fg} !important;` : 'color:var(--text-secondary);';
            const fontFamilyStr = btnConfig.fontFamily ? `font-family:${btnConfig.fontFamily};` : '';
            const fontSizeStr = btnConfig.fontSize ? `font-size:${btnConfig.fontSize}px;` : 'font-size:0.6rem;';
            const fontWeightStr = btnConfig.bold ? 'font-weight:700;' : 'font-weight:600;';
            const fontStyleStr = btnConfig.italic ? 'font-style:italic;' : '';
            // Border: custom values take priority, then bg-derived fallback
            const bColor = btnConfig.borderColor || (btnConfig.bg ? btnConfig.bg : 'rgba(255,255,255,0.12)');
            const bWidth = btnConfig.borderWidth ? `${btnConfig.borderWidth}px` : '1px';
            const bRadius = btnConfig.borderRadius !== undefined && btnConfig.borderRadius !== '' ? `${btnConfig.borderRadius}px` : '6px';
            const borderStr = `border:${bWidth} solid ${bColor}; border-radius:${bRadius};`;

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'terminal-pane-custom-btn';
            btn.title = btnConfig.label + ' (Right-click to Edit/Delete)';
            btn.innerText = btnConfig.label;
            btn.style.cssText = `position:absolute; right:6px; top:${top}px; width:auto; min-width:24px; padding:0 8px; height:24px; display:flex; align-items:center; justify-content:center; ${borderStr} ${bgStr} ${fgStr} cursor:pointer; z-index:5; ${fontSizeStr} ${fontWeightStr} ${fontStyleStr} ${fontFamilyStr} line-height:1; transition:all 0.15s ease; user-select:none; touch-action:none; white-space:nowrap;`;
            
            if (!btnConfig.bg && !btnConfig.borderColor) {
                btn.onmouseenter = () => { btn.style.borderColor = 'var(--accent-color)'; btn.style.color = 'var(--text-primary)'; };
                btn.onmouseleave = () => { btn.style.borderColor = bColor; btn.style.color = 'var(--text-secondary)'; };
            } else {
                btn.onmouseenter = () => { btn.style.filter = 'brightness(1.2)'; };
                btn.onmouseleave = () => { btn.style.filter = 'none'; };
            }

            const send = () => { if (socket && socket.connected) socket.emit('pty-input', { project: activeProject, paneId, data: btnConfig.data }); };
            btn.addEventListener('click', (e) => { e.stopPropagation(); send(); });
            btn.addEventListener('touchend', (e) => { e.preventDefault(); e.stopPropagation(); send(); });
            
            // Add right-click listener for editing/deleting
            btn.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                openCustomButtonModal(paneId, index);
            });

            // Make draggable vertically to reorder
            let isDragging = false;
            let startY = 0;
            let startTop = top;

            btn.addEventListener('mousedown', (e) => {
                if (e.button !== 0) return; // left click only for drag
                isDragging = true;
                startY = e.clientY;
                startTop = parseInt(btn.style.top) || top;
                btn.style.zIndex = '10';
                e.stopPropagation();
            });

            window.addEventListener('mousemove', (e) => {
                if (!isDragging) return;
                const dy = e.clientY - startY;
                let newTop = startTop + dy;
                // Clamp within bounds
                const minTop = 36;
                const maxTop = paneDiv.clientHeight - 40;
                if (newTop < minTop) newTop = minTop;
                if (newTop > maxTop) newTop = maxTop;
                btn.style.top = `${newTop}px`;
                e.preventDefault();
            });

            window.addEventListener('mouseup', async () => {
                if (!isDragging) return;
                isDragging = false;
                btn.style.zIndex = '5';

                // Determine new index based on top position
                const currentTop = parseInt(btn.style.top) || top;
                const newIndex = Math.round((currentTop - 36) / 30);
                
                if (newIndex !== index && allCustomBtns && allCustomBtns[index]) {
                    const movedItem = allCustomBtns.splice(index, 1)[0];
                    let targetIndex = Math.max(0, Math.min(newIndex, allCustomBtns.length));
                    allCustomBtns.splice(targetIndex, 0, movedItem);
                    await saveCustomBtnsToServer();
                    // Instead of a global refresh, just re-render specifically for this pane
                    paneDiv.querySelectorAll('.terminal-pane-custom-btn').forEach(b => b.remove());
                    restoreCustomButtonsForPane(paneId);
                } else {
                    // Reset position
                    btn.style.top = `${top}px`;
                }
            });
            
            paneDiv.appendChild(btn);

            // Also push the + button down
            const addBtn = paneDiv.querySelector('.terminal-pane-add-btn');
            if (addBtn) addBtn.style.top = `${36 + (existingCustom + 1) * 30}px`;
        }

