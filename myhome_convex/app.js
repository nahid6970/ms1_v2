import { ConvexHttpClient } from "https://esm.sh/convex@1.16.0/browser";
import { api } from "./convex/_generated/api.js";

window.APP_VERSION = "20260515-2154";

const client = new ConvexHttpClient("https://lovable-wildcat-595.convex.cloud");

window.convexClient = client;
window.api = api;
window.editMode = false;

const PROJECT_FILE_ROOTS = [
  "C:/@delta/db/@Convex/myhome-convex/",
];

function normalizeWindowsPath(path) {
  return (path || "")
    .replace(/\\/g, "/")
    .replace(/^\/([A-Za-z]:)/, "$1")
    .replace(/\/{2,}/g, "/");
}

function decodeFileUrlPath(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "file:") return null;
    return normalizeWindowsPath(decodeURIComponent(parsed.pathname));
  } catch {
    return null;
  }
}

function getHostedProjectUrl(url) {
  if (!url || !url.startsWith("file:///") || window.location.protocol === "file:") {
    return null;
  }

  const filePath = decodeFileUrlPath(url);
  if (!filePath) return null;

  const normalizedFilePath = normalizeWindowsPath(filePath).toLowerCase();
  for (const root of PROJECT_FILE_ROOTS) {
    const normalizedRoot = normalizeWindowsPath(root).toLowerCase();
    if (!normalizedFilePath.startsWith(normalizedRoot)) continue;

    const relativePath = filePath.slice(root.length).replace(/^\/+/, "");
    if (!relativePath) return new URL("./", window.location.href).href;
    return new URL(relativePath, window.location.href).href;
  }

  return null;
}

window.getHostedProjectUrl = getHostedProjectUrl;
window.resolveRuntimeUrl = (url) => getHostedProjectUrl(url) || url;
window.openLocalFileViaExtension = (url) => {
  if (!url || !url.startsWith("file:///") || window.location.protocol === "file:") {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    const requestId = `local-file-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let settled = false;

    const cleanup = () => {
      window.removeEventListener("message", handleMessage);
      clearTimeout(timeoutId);
    };

    const finish = (opened) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(opened);
    };

    const handleMessage = (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== "myhome-extension-bridge" || data.type !== "OPEN_LOCAL_FILE_RESULT") {
        return;
      }
      if (data.requestId !== requestId) return;
      finish(Boolean(data.ok));
    };

    const timeoutId = window.setTimeout(() => finish(false), 1500);
    window.addEventListener("message", handleMessage);
    window.postMessage({
      source: "myhome-convex",
      type: "OPEN_LOCAL_FILE",
      url,
      requestId,
    }, "*");
  });
};

// Helper functions for queries and mutations
window.convexQuery = async (functionPath) => {
  const [module, funcName] = functionPath.split(':');
  return await client.query(api[module][funcName]);
};

window.convexMutation = async (functionPath, args) => {
  const [module, funcName] = functionPath.split(':');
  return await client.mutation(api[module][funcName], args);
};

window.convexAction = async (functionPath, args) => {
  const [module, funcName] = functionPath.split(':');
  return await client.action(api[module][funcName], args);
};

// Notify that Convex is ready
console.log('✓ Convex client initialized');
window.convexReady = true;
window.dispatchEvent(new CustomEvent('convexReady'));

// F1 key toggle edit mode
document.addEventListener('keydown', (e) => {
  if (e.key === 'F1') {
    e.preventDefault();
    toggleEditMode();
  }
});

// Toggle edit mode function
function toggleEditMode() {
  window.editMode = !window.editMode;
  document.querySelector('.flex-container2').classList.toggle('edit-mode', window.editMode);
  const toggleBtn = document.getElementById('edit-mode-toggle');
  if (toggleBtn) {
    toggleBtn.textContent = window.editMode ? '✓ Edit' : '✏️ Edit';
    toggleBtn.classList.toggle('active', window.editMode);
  }
  document.dispatchEvent(new CustomEvent('editModeChanged', { detail: { isEditMode: window.editMode } }));
}

// Show notification
window.showNotification = (message, type = 'success') => {
  const notif = document.getElementById('copy-notification');
  notif.textContent = message;
  notif.className = `copy-notification ${type} show`;
  setTimeout(() => notif.classList.remove('show'), 2000);
};

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
  console.log('🚀 Initializing Convex app...');
  console.log('Convex client:', window.convexClient);
  console.log('API:', window.api);

  // Add color picker controls before any async data loading can delay the UI setup.
  setupColorPreview();
  
  // Setup edit mode toggle button
  const toggleBtn = document.getElementById('edit-mode-toggle');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', toggleEditMode);
    console.log('✅ Edit mode toggle button set up');
  }
  
  // Setup close button handlers with logging
  console.log('🔧 Setting up close button handlers...');
  const closeButtons = document.querySelectorAll('.close-button');
  console.log('Found', closeButtons.length, 'close buttons');
  
  closeButtons.forEach((btn, index) => {
    btn.addEventListener('click', (e) => {
      console.log('❌ Close button', index, 'clicked');
      e.stopPropagation();
      const popup = btn.closest('.popup-container');
      if (popup) {
        popup.classList.add('hidden');
        console.log('✅ Popup closed');
      }
    });
  });
  
  // Close popup when clicking outside (on the backdrop)
  document.querySelectorAll('.popup-container').forEach((popup, index) => {
    popup.addEventListener('click', (e) => {
      if (e.target === popup) {
        console.log('🖱️ Clicked outside popup', index, ', closing');
        popup.classList.add('hidden');
      }
    });
  });
  
  console.log('✅ Close handlers set up');
  
  // Load data
  try {
    if (typeof loadLinks === 'function') {
      console.log('📦 Loading links...');
      await loadLinks();
    }
    if (typeof loadSidebarButtons === 'function') {
      console.log('📦 Loading sidebar buttons...');
      await loadSidebarButtons();
    }
  } catch (error) {
    console.error('❌ Error during initialization:', error);
  }
  
});

// Color preview system
function setupColorPreview() {
  // Use event delegation for dynamically added inputs
  document.addEventListener('input', (e) => {
    if (e.target.classList.contains('color-input') || 
        e.target.placeholder?.toLowerCase().includes('color') ||
        e.target.placeholder?.toLowerCase().includes('bg') ||
        e.target.placeholder?.toLowerCase().includes('hover')) {
      applyColorPreview(e.target);
    }
  });
  
  // Apply to existing inputs on page load
  const applyToExisting = () => {
    document.querySelectorAll('.color-input, input[placeholder*="olor"], input[placeholder*="Color"], input[placeholder*="BG"], input[placeholder*="Hover"]').forEach(input => {
      if (input.value) {
        applyColorPreview(input);
      }
    });
  };
  
  applyToExisting();

  // Re-apply when popups are opened
  const observer = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      if (mutation.type === 'attributes' && mutation.attributeName === 'class') {
        const target = mutation.target;
        if (target.classList.contains('popup-container') && !target.classList.contains('hidden')) {
          setTimeout(applyToExisting, 100);
        }
      }
    });
  });
  
  document.querySelectorAll('.popup-container').forEach(popup => {
    observer.observe(popup, { attributes: true });
  });
}

let sharedColorPicker = null;
let activeColorField = null;

function setupInlineColorPickers(container) {
  if (!sharedColorPicker) {
    sharedColorPicker = document.createElement('input');
    sharedColorPicker.type = 'color';
    sharedColorPicker.tabIndex = -1;
    sharedColorPicker.setAttribute('aria-hidden', 'true');
    Object.assign(sharedColorPicker.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: '1px',
      height: '1px',
      padding: '0',
      border: '0',
      opacity: '0',
      pointerEvents: 'none',
      zIndex: '-1'
    });
    sharedColorPicker.addEventListener('input', () => {
      if (!activeColorField?.isConnected) return;
      activeColorField.value = sharedColorPicker.value;
      activeColorField.dispatchEvent(new Event('input', { bubbles: true }));
    });
    sharedColorPicker.addEventListener('change', () => {
      if (activeColorField?.isConnected) activeColorField.focus({ preventScroll: true });
    });
    document.body.appendChild(sharedColorPicker);
  }
  const picker = sharedColorPicker;

  function isColorField(input) {
    if (!(input instanceof HTMLInputElement) || input.type !== 'text') return false;
    return input.classList.contains('color-input')
      || /color|bg|hover/i.test(`${input.id} ${input.placeholder} ${input.name || ''}`);
  }

  function getPickerColor(value) {
    if (!value || value.trim().toLowerCase() === 'transparent') return '#000000';

    const probe = document.createElement('span');
    probe.style.color = value.trim();
    document.body.appendChild(probe);
    const rgb = getComputedStyle(probe).color;
    probe.remove();

    const channels = rgb.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
    if (!channels) return '#000000';
    return `#${channels.slice(1, 4).map(channel => Number(channel).toString(16).padStart(2, '0')).join('')}`;
  }

  function openPickerFor(input) {
    activeColorField = input;
    picker.value = getPickerColor(input.value);
    input.focus({ preventScroll: true });
    try {
      if (typeof picker.showPicker === 'function') picker.showPicker();
      else picker.click();
    } catch (error) {
      picker.click();
    }
  }

  const fields = [];
  if (container.matches?.('input[type="text"]')) fields.push(container);
  fields.push(...container.querySelectorAll('input[type="text"]'));
  fields.forEach(input => {
    if (!isColorField(input) || input.closest('.color-picker-field')) return;

    const wrapper = document.createElement('span');
    wrapper.className = 'color-picker-field';
    wrapper.style.flex = input.style.flex || '1 1 auto';
    wrapper.style.width = '100%';
    input.parentNode.insertBefore(wrapper, input);
    wrapper.appendChild(input);

    input.style.flex = '1 1 auto';
    input.style.width = '100%';
    input.style.minWidth = '0';
    input.style.paddingRight = '30px';

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'color-picker-trigger';
    button.title = 'Choose a color';
    button.setAttribute('aria-label', `Choose a color for ${input.getAttribute('aria-label') || input.placeholder || input.name || 'this field'}`);
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18h1.5a2.5 2.5 0 0 0 1.8-4.2 1 1 0 0 1 .7-1.8H18a3 3 0 0 0 3-3 9 9 0 0 0-9-9ZM7.5 13a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm2-4.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm3 4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z" fill="currentColor"/></svg>';
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      openPickerFor(input);
    });
    wrapper.appendChild(button);
  });
}

function applyColorPreview(input) {
  const value = input.value.trim();
  if (!value) {
    input.style.setProperty('background-color', '', 'important');
    input.style.setProperty('color', '', 'important');
    input.classList.remove('color-preview');
    return;
  }
  
  // Test if valid color
  const test = document.createElement('div');
  test.style.color = value;
  if (test.style.color || value.match(/^#[0-9A-Fa-f]{3,6}$/)) {
    input.style.setProperty('background-color', value, 'important');
    input.style.setProperty('color', getContrastColor(value), 'important');
    input.classList.add('color-preview');
  } else {
    input.style.setProperty('background-color', '', 'important');
    input.style.setProperty('color', '', 'important');
    input.classList.remove('color-preview');
  }
}

function getContrastColor(color) {
  let r, g, b;
  
  if (color.startsWith('#')) {
    const hex = color.slice(1);
    if (hex.length === 3) {
      r = parseInt(hex[0] + hex[0], 16);
      g = parseInt(hex[1] + hex[1], 16);
      b = parseInt(hex[2] + hex[2], 16);
    } else {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
    }
  } else {
    const test = document.createElement('div');
    test.style.color = color;
    document.body.appendChild(test);
    const computed = window.getComputedStyle(test).color;
    document.body.removeChild(test);
    
    const match = computed.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
    if (match) {
      r = parseInt(match[1]);
      g = parseInt(match[2]);
      b = parseInt(match[3]);
    } else {
      return '#fff';
    }
  }
  
  const brightness = (r * 299 + g * 587 + b * 114) / 1000;
  return brightness > 128 ? '#000' : '#fff';
}
