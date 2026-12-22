let contextMenu = null;

const CONTEXT_MENU_ICONS = {
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1.003 1.003 0 000-1.42l-2.34-2.34a1.003 1.003 0 00-1.42 0l-1.83 1.83 3.75 3.75 1.84-1.82z" fill="currentColor"/></svg>',
  copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 1H4a2 2 0 00-2 2v14h2V3h12V1zm3 4H8a2 2 0 00-2 2v14a2 2 0 002 2h11a2 2 0 002-2V7a2 2 0 00-2-2zm0 16H8V7h11v14z" fill="currentColor"/></svg>',
  delete: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 19a2 2 0 002 2h8a2 2 0 002-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" fill="currentColor"/></svg>',
  folder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4H4a2 2 0 00-2 2v12a2 2 0 002 2h16a2 2 0 002-2V8a2 2 0 00-2-2h-8l-2-2z" fill="currentColor"/></svg>',
  file: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6zm4 18H6V4h7v5h5v11z" fill="currentColor"/></svg>',
  link: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z" fill="currentColor"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" fill="currentColor"/></svg>'
};

function getAnchorRect(trigger, options) {
  const anchor = options.anchorElement
    || (trigger && trigger.nodeType === 1 && typeof trigger.getBoundingClientRect === 'function' ? trigger : null);

  return anchor ? anchor.getBoundingClientRect() : null;
}

function showContextMenu(trigger, items, options = {}) {
  if (trigger && typeof trigger.preventDefault === 'function') {
    trigger.preventDefault();
  }
  if (trigger && typeof trigger.stopPropagation === 'function') {
    trigger.stopPropagation();
  }
  
  if (!contextMenu) {
    contextMenu = document.getElementById('context-menu');
  }
  
  contextMenu.innerHTML = '';
  const layout = options.layout === 'list' ? 'list-layout' : 'strip-layout';
  contextMenu.classList.remove('list-layout', 'strip-layout');
  contextMenu.classList.add(layout);
  items.forEach(item => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'context-menu-item' + (item.className ? ' ' + item.className : '');
    const label = item.label || item.title || '';
    const icon = CONTEXT_MENU_ICONS[item.icon] || item.icon || '•';
    const tooltip = item.title || label;
    button.setAttribute('aria-label', label);
    if (item.disabled) {
      button.disabled = true;
    }
    if (layout === 'strip-layout') {
      button.setAttribute('data-tooltip', tooltip);
      button.innerHTML = `
        <span class="context-menu-icon" aria-hidden="true">${icon}</span>
        <span class="sr-only">${label}</span>
      `;
    } else {
      button.title = tooltip;
      button.textContent = label;
    }
    if (!item.disabled) {
      button.onclick = () => {
        item.action();
        hideContextMenu();
      };
    }
    contextMenu.appendChild(button);
  });
  
  contextMenu.style.visibility = 'hidden';
  contextMenu.classList.remove('hidden');
  contextMenu.classList.add('visible');

  const anchorRect = getAnchorRect(trigger, options);
  if (anchorRect) {
    const menuWidth = contextMenu.offsetWidth;
    const menuHeight = contextMenu.offsetHeight;
    const left = Math.min(anchorRect.left, window.innerWidth - menuWidth - 6);
    const belowTop = anchorRect.bottom + 4;
    const aboveTop = anchorRect.top - menuHeight - 4;
    const top = belowTop + menuHeight <= window.innerHeight - 6
      ? belowTop
      : Math.max(6, aboveTop);
    contextMenu.style.left = Math.max(6, left) + 'px';
    contextMenu.style.top = Math.max(6, top) + 'px';
  } else {
    const clientX = typeof trigger?.clientX === 'number' ? trigger.clientX : 6;
    const clientY = typeof trigger?.clientY === 'number' ? trigger.clientY : 6;
    const x = Math.min(clientX, window.innerWidth - contextMenu.offsetWidth - 6);
    const y = Math.min(clientY, window.innerHeight - contextMenu.offsetHeight - 6);
    contextMenu.style.left = Math.max(6, x) + 'px';
    contextMenu.style.top = Math.max(6, y) + 'px';
  }
  contextMenu.style.visibility = '';
}

function hideContextMenu() {
  if (contextMenu) {
    contextMenu.classList.remove('visible');
    contextMenu.classList.add('hidden');
  }
}

document.addEventListener('click', (event) => {
  const target = event.target;
  if (!target) {
    hideContextMenu();
    return;
  }

  if (contextMenu && contextMenu.contains(target)) {
    return;
  }

  if (typeof target.closest === 'function' && target.closest('.group-input-container')) {
    return;
  }

  hideContextMenu();
});
window.showContextMenu = showContextMenu;
