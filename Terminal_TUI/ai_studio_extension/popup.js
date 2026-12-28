(() => {
  const pill = document.getElementById('state-pill');
  const toggleBtn = document.getElementById('toggle-btn');
  const resetBtn = document.getElementById('reset-pos-btn');
  let enabled = true;

  function render() {
    pill.textContent = enabled ? 'ON' : 'OFF';
    pill.className = `state${enabled ? ' on' : ''}`;
    toggleBtn.textContent = enabled ? 'Turn Off' : 'Turn On';
    toggleBtn.className = `btn ${enabled ? 'danger' : 'primary'}`;
  }

  chrome.storage.local.get(['tui_ais_enabled'], (res) => {
    enabled = res?.tui_ais_enabled !== false;
    render();
  });

  toggleBtn.addEventListener('click', () => {
    enabled = !enabled;
    chrome.storage.local.set({ tui_ais_enabled: enabled }, render);
  });

  resetBtn.addEventListener('click', () => {
    chrome.storage.local.remove('tui_ais_pos', () => {
      resetBtn.textContent = 'Position Reset ✓';
      setTimeout(() => { resetBtn.textContent = 'Reset Position'; }, 1200);
    });
  });
})();