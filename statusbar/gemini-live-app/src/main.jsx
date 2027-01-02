import React, { useEffect, useRef, useState, memo, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import Markdown from './Markdown.jsx';

const CONV_KEY = 'gemini-conversations';
const ACTIVE_CONV_KEY = 'gemini-active-conversation-id';
const HISTORY_KEY = 'gemini-chat-history';
const PERSONA_KEY = 'gemini-persona-id';
const CUSTOM_PROMPT_KEY = 'gemini-custom-system-prompt';
const PERSONA_PRESETS = [
  { id: 'default', label: 'Default', prompt: 'Be a concise helpful assistant. Understand English and Bangla and reply naturally in the language the user uses.' },
  { id: 'concise', label: 'Concise', prompt: 'Be ultra-concise and direct. Answer in 1-3 short sentences or brief bullets with zero filler. Understand English and Bangla and reply in the user\'s language.' },
  { id: 'coder', label: 'Coder', prompt: 'You are an expert software engineer. Give accurate, idiomatic, production-ready code with concise explanations and key edge cases. Understand English and Bangla.' },
  { id: 'translator', label: 'EN↔BN', prompt: 'You are a precise English-Bangla translator. Translate English input to natural Bangla and Bangla input to natural English. Preserve tone and formatting. Return only the translation unless asked to explain.' },
  { id: 'custom', label: 'Custom', prompt: '' },
];

function resolvePersonaPrompt(personaId, customText) {
  if (personaId === 'custom') {
    const trimmed = (customText || '').trim();
    return trimmed || PERSONA_PRESETS[0].prompt;
  }
  return (PERSONA_PRESETS.find(p => p.id === personaId) || PERSONA_PRESETS[0]).prompt;
}
const MAX_ATTACHMENTS = 10;
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_TEXT_CHARS = 200000;
const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'json', 'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx',
  'py', 'pyw', 'css', 'scss', 'html', 'htm', 'xml', 'svg', 'yaml', 'yml',
  'toml', 'ini', 'cfg', 'conf', 'log', 'csv', 'tsv', 'sql', 'sh', 'bash',
  'ps1', 'psm1', 'bat', 'cmd', 'c', 'h', 'cpp', 'hpp', 'cs', 'java', 'kt',
  'rs', 'go', 'rb', 'php', 'env', 'gitignore', 'dockerfile',
]);

function makeId() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
}

function cleanAttachmentsForStorage(atts) {
  if (!Array.isArray(atts) || !atts.length) return undefined;
  return atts.map(({ id, name, mimeType, kind, size }) => ({
    id,
    name: typeof name === 'string' ? name : 'file',
    mimeType: typeof mimeType === 'string' ? mimeType : 'application/octet-stream',
    kind: kind === 'image' || kind === 'text' ? kind : 'binary',
    size: typeof size === 'number' ? size : 0,
  }));
}
function extractWireAttachments(atts) {
  if (!Array.isArray(atts) || !atts.length) return [];
  const out = [];
  for (const att of atts) {
    if (att?.kind === 'image' && typeof att.dataUrl === 'string' && att.dataUrl) {
      const comma = att.dataUrl.indexOf(',');
      const data = comma >= 0 ? att.dataUrl.slice(comma + 1) : '';
      if (data) {
        out.push({
          id: att.id,
          name: att.name,
          mimeType: att.mimeType || 'image/jpeg',
          size: att.size,
          kind: 'image',
          data,
        });
      }
    }
  }
  return out;
}

function cleanMessages(arr, { stripDataUrls = false } = {}) {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter(x => x && typeof x.role === 'string' && typeof x.text === 'string')
    .slice(-100)
    .map(x => {
      const cleaned = { ...x, streaming: false };
      if (stripDataUrls && cleaned.attachments) {
        cleaned.attachments = cleanAttachmentsForStorage(cleaned.attachments);
      }
      return cleaned;
    });
}

function deriveTitle(msgs) {
  const first = msgs.find(x => x.role === 'user') || msgs[0];
  if (!first) return 'New conversation';
  const raw = (first.text || '').replace(/\s+/g, ' ').trim();
  if (raw) return raw.length > 44 ? raw.slice(0, 44) + '…' : raw;
  if (first.attachments?.length) return first.attachments[0].name || 'Attachment';
  return 'New conversation';
}

function formatRelativeTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60000) return 'Just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  if (diff < 604800000) return `${Math.floor(diff / 86400000)}d ago`;
  try {
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isTextFile(file) {
  const mime = (file.type || '').toLowerCase();
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript' ||
    mime === 'application/x-javascript' ||
    mime === 'application/typescript'
  ) {
    return true;
  }
  const name = (file.name || '').toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1) : '';
  return TEXT_EXTENSIONS.has(ext);
}

function readFileAsAttachment(file) {
  return new Promise((resolve, reject) => {
    if (file.size > MAX_FILE_BYTES) {
      reject(new Error(`"${file.name}" exceeds the ${MAX_FILE_BYTES / (1024 * 1024)} MB limit.`));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read "${file.name}".`));
    if ((file.type || '').startsWith('image/')) {
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const comma = dataUrl.indexOf(',');
        const data = comma >= 0 ? dataUrl.slice(comma + 1) : '';
        resolve({
          id: makeId(),
          name: file.name || `image-${Date.now()}.png`,
          mimeType: file.type || 'image/png',
          size: file.size,
          kind: 'image',
          data,
          dataUrl,
        });
      };
      reader.readAsDataURL(file);
    } else if (isTextFile(file)) {
      reader.onload = () => {
        let text = String(reader.result || '');
        if (text.length > MAX_TEXT_CHARS) {
          text = text.slice(0, MAX_TEXT_CHARS) + '\n…[truncated]';
        }
        resolve({
          id: makeId(),
          name: file.name || 'file.txt',
          mimeType: file.type || 'text/plain',
          size: file.size,
          kind: 'text',
          data: text,
        });
      };
      reader.readAsText(file);
    } else {
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const comma = dataUrl.indexOf(',');
        const data = comma >= 0 ? dataUrl.slice(comma + 1) : '';
        resolve({
          id: makeId(),
          name: file.name || 'file',
          mimeType: file.type || 'application/octet-stream',
          size: file.size,
          kind: 'binary',
          data,
        });
      };
      reader.readAsDataURL(file);
    }
  });
}

function loadConversations() {
  try {
    const raw = localStorage.getItem(CONV_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed
          .filter(c => c && typeof c.id === 'string')
          .map(c => {
            const msgs = cleanMessages(c.messages, { stripDataUrls: true });
            return {
              id: c.id,
              title: typeof c.title === 'string' && c.title.trim() ? c.title : deriveTitle(msgs),
              updatedAt: typeof c.updatedAt === 'number' ? c.updatedAt : Date.now(),
              messages: msgs,
            };
          });
      }
    }
  } catch {}
  try {
    const legacy = cleanMessages(JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'), { stripDataUrls: true });
    if (legacy.length) return [{ id: makeId(), title: deriveTitle(legacy), updatedAt: Date.now(), messages: legacy }];
  } catch {}
  return [];
}

function loadHistory() {
  try {
    return cleanMessages(JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'), { stripDataUrls: true });
  } catch {
    return [];
  }
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || !isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.round(s % 60)}s`;
}

const MessageItem = memo(function MessageItem({
  index,
  role,
  text,
  attachments,
  model,
  streaming,
  error,
  durationMs,
  copied,
  isEditing,
  onCopy,
  onRetry,
  onRegenerate,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  onPreviewImage,
}) {
  const editRef = useRef(null);
  const editValRef = useRef(text);

  useEffect(() => {
    if (!isEditing) return;
    editValRef.current = text;
    const el = editRef.current;
    if (!el) return;
    el.value = text;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 240) + 'px';
    el.style.overflowY = el.scrollHeight > 240 ? 'auto' : 'hidden';
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, [isEditing, text]);

  const submitEdit = () => {
    const val = (editValRef.current || '').trim();
    if (!val && !(Array.isArray(attachments) && attachments.length > 0)) return;
    onSaveEdit(index, val);
  };

  return (
    <article
      className={'message ' + (role === 'user' ? 'user' : 'assistant') + (error ? ' has-error' : '') + (isEditing ? ' is-editing' : '')}
      data-testid={role === 'user' ? 'user-message' : 'assistant-message'}
    >
      <div className="message-meta">
        <label
          className={role === 'assistant' && streaming ? 'streaming-label' : undefined}
          aria-label={role === 'assistant' && streaming ? `${model || 'Gemini'} is generating…` : undefined}
        >
          {role === 'user' ? 'You' : (model || 'Gemini')}
        </label>
      </div>
      <div className="bubble">
        {Array.isArray(attachments) && attachments.length > 0 && (
          <div className="msg-attachments">
            {attachments.map((att, ai) =>
              att.kind === 'image' && att.dataUrl ? (
                <img
                  key={att.id || ai}
                  className="msg-att-img"
                  src={att.dataUrl}
                  alt={att.name || 'Attached image'}
                  title={`${att.name || 'Image'} (click to enlarge)`}
                  onClick={() => onPreviewImage(att.dataUrl, att.name)}
                />
              ) : (
                <div key={att.id || ai} className="msg-att-file" title={att.name || 'File'}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    {att.kind === 'image' ? (
                      <>
                        <rect x="3" y="4" width="18" height="16" rx="2" />
                        <circle cx="8.5" cy="9.5" r="1.5" />
                        <path d="m21 15-5-5L5 20" />
                      </>
                    ) : (
                      <>
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <path d="M14 2v6h6" />
                      </>
                    )}
                  </svg>
                  <span>{att.name || 'file'}</span>
                </div>
              )
            )}
          </div>
        )}
        {isEditing && role === 'user' ? (
          <div className="msg-edit-box">
            <textarea
              ref={editRef}
              className="msg-edit-textarea"
              defaultValue={text}
              rows={1}
              onInput={e => {
                editValRef.current = e.target.value;
                const el = e.currentTarget;
                el.style.height = 'auto';
                el.style.height = Math.min(el.scrollHeight, 240) + 'px';
                el.style.overflowY = el.scrollHeight > 240 ? 'auto' : 'hidden';
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submitEdit();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  onCancelEdit();
                }
              }}
            />
            <div className="msg-edit-actions">
              <button type="button" className="msg-edit-cancel" onClick={onCancelEdit}>
                Cancel
              </button>
              <button type="button" className="msg-edit-save" data-testid="save-edit-message" onClick={submitEdit}>
                Save &amp; Send
              </button>
            </div>
          </div>
        ) : (
          text && <Markdown text={text} />
        )}
      </div>
      {role === 'user' && !isEditing && (
        <div className="message-footer">
          {text && (
            <button
              type="button"
              className={'msg-icon-btn copy-message-btn' + (copied ? ' copied' : '')}
              data-testid="copy-message"
              onClick={() => onCopy(index, text)}
              aria-label={copied ? 'Message copied' : 'Copy message'}
              title={copied ? 'Copied' : 'Copy message'}
            >
              {copied ? (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="9" y="9" width="13" height="13" rx="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
              )}
            </button>
          )}
          <button
            type="button"
            className="msg-icon-btn edit-message-btn"
            data-testid="edit-message"
            onClick={() => onStartEdit(index)}
            aria-label="Edit and resend message"
            title="Edit & resend"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
          </button>
        </div>
      )}
      {role === 'assistant' && !streaming && (
        <div className="message-footer">
          <button
            type="button"
            className={'msg-icon-btn copy-message-btn' + (copied ? ' copied' : '')}
            data-testid="copy-message"
            onClick={() => onCopy(index, text)}
            aria-label={copied ? 'Message copied' : 'Copy message'}
            title={copied ? 'Copied' : 'Copy message'}
          >
            {copied ? (
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M20 6 9 17l-5-5" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="9" y="9" width="13" height="13" rx="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
            )}
          </button>
          {error ? (
            <button
              type="button"
              className="msg-action-btn retry-message-btn"
              data-testid="retry-message"
              onClick={() => onRetry(index)}
              aria-label="Retry message"
              title="Retry"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
              </svg>
              Retry
            </button>
          ) : (
            <button
              type="button"
              className="msg-icon-btn regenerate-message-btn"
              data-testid="regenerate-message"
              onClick={() => onRegenerate(index)}
              aria-label="Regenerate response"
              title="Regenerate"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
              </svg>
            </button>
          )}
          {typeof durationMs === 'number' && (
            <span className="response-duration" data-testid="response-duration" title="Response generation time">
              {formatDuration(durationMs)}
            </span>
          )}
        </div>
      )}
    </article>
  );
});

function App() {
  const initConvs = useRef(null);
  if (initConvs.current === null) {
    const list = loadConversations();
    const savedId = localStorage.getItem(ACTIVE_CONV_KEY);
    const active = list.find(c => c.id === savedId) || list[0] || null;
    initConvs.current = {
      list,
      activeId: active?.id || null,
      messages: active ? active.messages : loadHistory(),
    };
  }

  const [conversations, setConversations] = useState(initConvs.current.list);
  const [activeConvId, setActiveConvId] = useState(initConvs.current.activeId);
  const [convMenuOpen, setConvMenuOpen] = useState(false);
  const [editingConvId, setEditingConvId] = useState(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [messages, setMessages] = useState(initConvs.current.messages);
  const [attachments, setAttachments] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  const [copiedIdx, setCopiedIdx] = useState(-1);
  const [editingMsgIdx, setEditingMsgIdx] = useState(-1);
  const [status, setStatus] = useState('Connecting…');
  const [mode, setMode] = useState(() =>
    ['voice', 'text', 'cli'].includes(localStorage.getItem('gemini-conversation-mode'))
      ? localStorage.getItem('gemini-conversation-mode')
      : 'voice'
  );
  const [liveModel, setLiveModel] = useState(localStorage.getItem('gemini-live-model') || 'gemini-4-live');
  const [textModel, setTextModel] = useState(localStorage.getItem('gemini-text-model') || 'gemini-3.5-flash-lite');
  const [cliModels, setCliModels] = useState([]);
  const [cliModel, setCliModel] = useState(localStorage.getItem('gemini-cli-model') || '');
  const [persona, setPersona] = useState(() => {
    const saved = localStorage.getItem(PERSONA_KEY);
    return PERSONA_PRESETS.some(p => p.id === saved) ? saved : 'default';
  });
  const [customPrompt, setCustomPrompt] = useState(() => localStorage.getItem(CUSTOM_PROMPT_KEY) || '');
  const [toolStatus, setToolStatus] = useState('');
  const [micMode, setMicMode] = useState(
    localStorage.getItem('gemini-mic-mode') || (localStorage.getItem('gemini-auto-pause') === 'true' ? 'pause' : 'continuous')
  );
  const [wakeWord, setWakeWord] = useState(localStorage.getItem('gemini-wake-word') || 'Gemini');
  const [endWakeWord, setEndWakeWord] = useState(localStorage.getItem('gemini-end-wake-word') || '');
  const [wakeBufferSeconds, setWakeBufferSeconds] = useState(() => {
    const n = Number(localStorage.getItem('gemini-wake-buffer-seconds'));
    return Number.isFinite(n) && n >= 5 ? Math.min(300, Math.round(n)) : 60;
  });
  const [endWakeToInput, setEndWakeToInput] = useState(localStorage.getItem('gemini-end-wake-to-input') === 'true');
  const [alwaysOnTop, setAlwaysOnTop] = useState(localStorage.getItem('gemini-always-on-top') === 'true');
  const [miniMode, setMiniMode] = useState(false);
  const [cliProjectRoot, setCliProjectRoot] = useState('C:/Users/nahid/delta/ms1/Terminal_TUI/gemini_terminal_cli');
  const [cliNoNotify, setCliNoNotify] = useState(false);
  const [cliNoMemory, setCliNoMemory] = useState(false);
  const [cliLiveTextOnly, setCliLiveTextOnly] = useState(false);
  const [fontDialog, setFontDialog] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [fontQuery, setFontQuery] = useState('');
  const [fontsOpen, setFontsOpen] = useState(false);
  const [fontFamily, setFontFamily] = useState(localStorage.getItem('gemini-font-family') || 'Segoe UI');
  const [fontList, setFontList] = useState([]);
  const [mic, setMic] = useState(false);
  const [requestPending, setRequestPending] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(() => localStorage.getItem('gemini-speaker-muted') === 'true');
  const [freqBands, setFreqBands] = useState(Array(11).fill(0));

  const ws = useRef(null);
  const audio = useRef(null);
  const stream = useRef(null);
  const proc = useRef(null);
  const analyserRef = useRef(null);
  const playAt = useRef(0);
  const activeSourcesRef = useRef([]);
  const speakerMutedRef = useRef(speakerMuted);
  const requestPendingRef = useRef(requestPending);
  const activeReqConvRef = useRef(null);
  const list = useRef(null);
  const shellRef = useRef(null);
  const inputRef = useRef(null);
  const fileInputRef = useRef(null);
  const dragCounterRef = useRef(0);
  const attachmentsRef = useRef(attachments);
  const shouldAutoScrollRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const messagesRef = useRef(messages);
  const activeConvIdRef = useRef(activeConvId);
  const promptHistIdxRef = useRef(-1);
  const promptDraftRef = useRef('');
  const requestStartRef = useRef(0);
  const autoMicStarted = useRef(false);
  const modeRef = useRef(mode);
  const miniModeRef = useRef(miniMode);
  const liveModelRef = useRef(liveModel);
  const textModelRef = useRef(textModel);
  const cliModelRef = useRef(cliModel);
  const cliModelsRef = useRef(cliModels);
  const personaRef = useRef(persona);
  const customPromptRef = useRef(customPrompt);
  const micModeRef = useRef(micMode);
  const wakeWordRef = useRef(wakeWord);
  const endWakeWordRef = useRef(endWakeWord);
  const wakeBufferSecondsRef = useRef(wakeBufferSeconds);
  const endWakeToInputRef = useRef(endWakeToInput);
  const pendingTranscriptRef = useRef([]);
  const wakeArmedRef = useRef(micMode !== 'wake');
  const inputDraftRef = useRef('');

  const syncMiniHeight = useCallback(() => {
    if (!miniModeRef.current) return;
    const el = shellRef.current;
    if (!el) return;
    let total = 0;
    for (const child of el.children) total += child.offsetHeight;
    window.electronAPI?.setMiniHeight?.(total);
  }, []);
  const ensureActiveConvId = useCallback(() => {
    if (activeConvIdRef.current) return activeConvIdRef.current;
    const id = makeId();
    activeConvIdRef.current = id;
    setActiveConvId(id);
    return id;
  }, []);
  const stopAudioPlayback = useCallback(() => {
    const sources = activeSourcesRef.current;
    activeSourcesRef.current = [];
    for (const src of sources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {}
    }
    if (audio.current) playAt.current = audio.current.currentTime;
    else playAt.current = 0;
    setIsSpeaking(false);
  }, []);

  const cancelActiveRequest = useCallback(
    (silent = false) => {
      if (ws.current?.readyState === 1) {
        if (modeRef.current === 'cli') {
          ws.current.send(JSON.stringify({ type: 'cancelCli' }));
        } else if (modeRef.current === 'text') {
          ws.current.send(JSON.stringify({ type: 'cancelText' }));
        } else {
          ws.current.send(JSON.stringify({ type: 'cancelCli' }));
          ws.current.send(JSON.stringify({ type: 'cancelText' }));
        }
      }
      activeReqConvRef.current = null;
      requestStartRef.current = 0;
      requestPendingRef.current = false;
      setRequestPending(false);
      if (!silent) {
        setToolStatus('Cancelled');
        setTimeout(() => setToolStatus(cur => (cur === 'Cancelled' ? '' : cur)), 1500);
      }
    },
    []
  );

  const handleSpeakerButton = useCallback(() => {
    if (isSpeaking) {
      stopAudioPlayback();
      return;
    }
    setSpeakerMuted(prev => {
      const next = !prev;
      speakerMutedRef.current = next;
      localStorage.setItem('gemini-speaker-muted', next ? 'true' : 'false');
      if (next) stopAudioPlayback();
      return next;
    });
  }, [isSpeaking, stopAudioPlayback]);

  const resizeComposer = useCallback(
    el => {
      if (!el) return;
      el.style.height = 'auto';
      const cap = miniModeRef.current ? 80 : 160;
      el.style.height = Math.min(el.scrollHeight, cap) + 'px';
      el.style.overflowY = el.scrollHeight > cap ? 'auto' : 'hidden';
      syncMiniHeight();
    },
    [syncMiniHeight]
  );

  const applyDraft = useCallback(
    val => {
      inputDraftRef.current = val;
      if (inputRef.current) {
        inputRef.current.value = val;
        resizeComposer(inputRef.current);
      }
    },
    [resizeComposer]
  );

  const addFiles = useCallback(async fileList => {
    const incoming = Array.from(fileList || []).filter(Boolean);
    if (!incoming.length) return;
    const room = MAX_ATTACHMENTS - attachmentsRef.current.length;
    if (room <= 0) {
      setToolStatus(`Maximum ${MAX_ATTACHMENTS} attachments reached`);
      setTimeout(() => setToolStatus(''), 2200);
      return;
    }
    const batch = incoming.slice(0, room);
    const loaded = [];
    for (const file of batch) {
      try {
        loaded.push(await readFileAsAttachment(file));
      } catch (err) {
        setToolStatus(err.message || `Failed to attach "${file.name}"`);
        setTimeout(() => setToolStatus(''), 2800);
      }
    }
    if (loaded.length) {
      setAttachments(prev => [...prev, ...loaded].slice(0, MAX_ATTACHMENTS));
      inputRef.current?.focus();
    }
  }, []);

  const removeAttachment = useCallback(id => {
    setAttachments(prev => prev.filter(a => a.id !== id));
  }, []);

  const handleCaptureScreen = useCallback(async () => {
    if (!window.electronAPI?.captureScreen || capturing) return;
    if (attachmentsRef.current.length >= MAX_ATTACHMENTS) {
      setToolStatus(`Maximum ${MAX_ATTACHMENTS} attachments reached`);
      setTimeout(() => setToolStatus(''), 2200);
      return;
    }
    setCapturing(true);
    try {
      const shot = await window.electronAPI.captureScreen();
      if (shot) {
        setAttachments(prev => [...prev, { id: makeId(), ...shot }].slice(0, MAX_ATTACHMENTS));
        inputRef.current?.focus();
      } else {
        setToolStatus('Screenshot capture failed');
        setTimeout(() => setToolStatus(''), 2200);
      }
    } catch (err) {
      setToolStatus(err.message || 'Screenshot capture failed');
      setTimeout(() => setToolStatus(''), 2400);
    } finally {
      setCapturing(false);
    }
  }, [capturing]);

  const handlePaste = useCallback(
    e => {
      const items = Array.from(e.clipboardData?.items || []);
      const files = [];
      for (const item of items) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (!files.length && e.clipboardData?.files?.length) {
        files.push(...Array.from(e.clipboardData.files));
      }
      if (files.length) {
        e.preventDefault();
        addFiles(files);
      }
    },
    [addFiles]
  );

  const handleDragEnter = useCallback(e => {
    if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setIsDragging(true);
  }, []);

  const handleDragOver = useCallback(e => {
    if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  const handleDragLeave = useCallback(e => {
    if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setIsDragging(false);
  }, []);

  const handleDrop = useCallback(
    e => {
      if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
      e.preventDefault();
      dragCounterRef.current = 0;
      setIsDragging(false);
      if (e.dataTransfer?.files?.length) {
        addFiles(e.dataTransfer.files);
      }
    },
    [addFiles]
  );

  const openLightbox = useCallback((src, name) => {
    setLightbox({ src, name: name || 'Image' });
  }, []);

  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = e => {
      if (e.key === 'Escape') setLightbox(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox]);

  useEffect(() => {
    modeRef.current = mode;
    localStorage.setItem('gemini-conversation-mode', mode);
    micModeRef.current = micMode;
    if (mode !== 'voice') stopAudioPlayback();
    if (micMode === 'wake') {
      wakeArmedRef.current = false;
      pendingTranscriptRef.current = [];
    }
    if (mode === 'voice' && status.includes('Connected') && !mic) start();
  }, [mode, micMode, stopAudioPlayback]);

  useEffect(() => {
    speakerMutedRef.current = speakerMuted;
  }, [speakerMuted]);

  useEffect(() => {
    requestPendingRef.current = requestPending;
  }, [requestPending]);

  useEffect(() => {
    miniModeRef.current = miniMode;
    resizeComposer(inputRef.current);
  }, [miniMode, resizeComposer]);

  useEffect(() => {
    wakeWordRef.current = wakeWord;
    localStorage.setItem('gemini-wake-word', wakeWord);
  }, [wakeWord]);

  useEffect(() => {
    endWakeWordRef.current = endWakeWord;
    localStorage.setItem('gemini-end-wake-word', endWakeWord);
  }, [endWakeWord]);

  useEffect(() => {
    const clamped = Number.isFinite(Number(wakeBufferSeconds))
      ? Math.max(5, Math.min(300, Math.round(Number(wakeBufferSeconds))))
      : 60;
    wakeBufferSecondsRef.current = clamped;
    localStorage.setItem('gemini-wake-buffer-seconds', String(clamped));
  }, [wakeBufferSeconds]);

  useEffect(() => {
    endWakeToInputRef.current = endWakeToInput;
    localStorage.setItem('gemini-end-wake-to-input', endWakeToInput ? 'true' : 'false');
  }, [endWakeToInput]);

  useEffect(() => {
    localStorage.setItem('gemini-always-on-top', alwaysOnTop ? 'true' : 'false');
    window.electronAPI?.setAlwaysOnTop?.(alwaysOnTop);
  }, [alwaysOnTop]);

  useEffect(() => {
    localStorage.setItem('gemini-text-model', textModel);
    textModelRef.current = textModel;
  }, [textModel]);

  useEffect(() => {
    localStorage.setItem('gemini-cli-model', cliModel);
    cliModelRef.current = cliModel;
  }, [cliModel]);

  useEffect(() => {
    liveModelRef.current = liveModel;
  }, [liveModel]);

  useEffect(() => {
    cliModelsRef.current = cliModels;
  }, [cliModels]);
  useEffect(() => {
    personaRef.current = persona;
    localStorage.setItem(PERSONA_KEY, persona);
  }, [persona]);

  useEffect(() => {
    customPromptRef.current = customPrompt;
    localStorage.setItem(CUSTOM_PROMPT_KEY, customPrompt);
  }, [customPrompt]);

  useEffect(() => {
    document.documentElement.style.setProperty('--app-font', `"${fontFamily}", sans-serif`);
    localStorage.setItem('gemini-font-family', fontFamily);
  }, [fontFamily]);

  useEffect(() => {
    if (!miniMode) return;
    const r = requestAnimationFrame(syncMiniHeight);
    const t = setTimeout(syncMiniHeight, 40);
    return () => {
      cancelAnimationFrame(r);
      clearTimeout(t);
    };
  }, [miniMode, toolStatus, attachments, syncMiniHeight]);

  function openFontSettings() {
    setFontQuery('');
    setFontsOpen(false);
    setModelMenuOpen(false);
    setFontDialog(true);
  }

  function toggleMiniMode() {
    setConvMenuOpen(false);
    setFontDialog(false);
    setMiniMode(prev => {
      const next = !prev;
      miniModeRef.current = next;
      window.electronAPI?.setMiniMode?.(next);
      if (!next) {
        shouldAutoScrollRef.current = true;
        requestAnimationFrame(() => scrollToBottom());
      }
      return next;
    });
  }

  function saveCliOptions(noNotify, noMemory, liveTextOnly = cliLiveTextOnly) {
    setCliNoNotify(noNotify);
    setCliNoMemory(noMemory);
    setCliLiveTextOnly(liveTextOnly);
    ws.current?.send(JSON.stringify({ type: 'setCliOptions', noNotify, noMemory, liveTextOnly }));
  }
  function selectPersona(id) {
    setPersona(id);
    personaRef.current = id;
    localStorage.setItem(PERSONA_KEY, id);
    if (ws.current?.readyState === 1) {
      ws.current.send(
        JSON.stringify({
          type: 'setPersona',
          persona: id,
          systemInstruction: resolvePersonaPrompt(id, customPromptRef.current),
          reconnectVoice: modeRef.current === 'voice',
        })
      );
    }
  }

  function applyCustomPrompt() {
    const trimmed = (customPromptRef.current || '').trim();
    if (ws.current?.readyState === 1) {
      ws.current.send(
        JSON.stringify({
          type: 'setPersona',
          persona: 'custom',
          systemInstruction: trimmed,
          reconnectVoice: modeRef.current === 'voice',
        })
      );
    }
    setToolStatus('Custom prompt applied');
    setTimeout(() => setToolStatus(''), 1500);
  }

  async function chooseCliFolder() {
    try {
      const folder = await window.electronAPI.pickDirectory();
      if (folder && ws.current?.readyState === 1) {
        ws.current.send(JSON.stringify({ type: 'setCliProjectRoot', path: folder }));
      }
    } catch (e) {
      add('assistant', e.message);
    }
  }

  async function openFonts() {
    setFontsOpen(v => !v);
    if (!fontList.length) {
      try {
        setFontList(await window.electronAPI.listFonts());
      } catch {
        setFontList(['Segoe UI', 'Arial', 'Consolas']);
      }
    }
  }

  function currentModelName() {
    const m = modeRef.current;
    if (m === 'voice') return liveModelRef.current || localStorage.getItem('gemini-live-model') || 'gemini-4-live';
    if (m === 'cli') {
      const id = cliModelRef.current || localStorage.getItem('gemini-cli-model') || '';
      const found = cliModelsRef.current.find(x => x.id === id);
      return found?.name || id || 'Gemini';
    }
    return textModelRef.current || localStorage.getItem('gemini-text-model') || 'gemini-3.5-flash-lite';
  }

  function modelDisplayName(id) {
    const names = {
      'gemini-4-live': 'Gemini 4 Live',
      'gemini-3.8-live': 'Gemini 3.8 Live',
      'gemini-2.5-flash-native-audio-latest': 'Gemini 2.5 Flash Native Audio',
      'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite',
      'gemini-3.5-flash': 'Gemini 3.5 Flash',
      'gemini-3.1-flash-lite': 'Gemini 3.1 Flash Lite',
      'gemini-3.8-flash': 'Gemini 3.8 Flash',
    };
    return names[id] || id;
  }

  const add = useCallback((role, text, opts = {}) => {
    setMessages(v => {
      const last = v[v.length - 1];
      if (last?.role === role && role === 'assistant' && last.streaming && !opts.error) {
        return [...v.slice(0, -1), { ...last, text: last.text + text }];
      }
      if (role === 'assistant' && !opts.error && !requestStartRef.current) requestStartRef.current = performance.now();
      const model = role === 'assistant' ? (opts.model || currentModelName()) : undefined;
      return [
        ...v,
        {
          role,
          text,
          attachments: opts.attachments,
          model,
          streaming: role === 'assistant' && !opts.error,
          error: !!opts.error,
          durationMs: opts.durationMs,
        },
      ];
    });
  }, []);

  function finishTurn(overrideMs) {
    const elapsed =
      typeof overrideMs === 'number'
        ? overrideMs
        : requestStartRef.current
        ? Math.max(0, performance.now() - requestStartRef.current)
        : undefined;
    requestStartRef.current = 0;
    setMessages(v =>
      v.map((x, i) => {
        if (x.streaming) {
          const isLast = i === v.length - 1;
          return { ...x, streaming: false, durationMs: isLast && elapsed != null ? elapsed : x.durationMs };
        }
        return x;
      })
    );
  }

  function clearChat() {
    if (requestPendingRef.current) cancelActiveRequest(true);
    stopAudioPlayback();
    setMessages([]);
    setAttachments([]);
    setEditingMsgIdx(-1);
    setToolStatus('');
    setCopiedIdx(-1);
    requestStartRef.current = 0;
    shouldAutoScrollRef.current = true;
    activeConvIdRef.current = null;
    setActiveConvId(null);
    setConvMenuOpen(false);
    try {
      localStorage.removeItem(HISTORY_KEY);
      localStorage.removeItem(ACTIVE_CONV_KEY);
    } catch {}
  }

  function selectConversation(id) {
    const found = conversations.find(c => c.id === id);
    if (!found) return;
    if (requestPendingRef.current) cancelActiveRequest(true);
    stopAudioPlayback();
    activeConvIdRef.current = id;
    setActiveConvId(id);
    setMessages(cleanMessages(found.messages, { stripDataUrls: true }));
    setAttachments([]);
    setEditingMsgIdx(-1);
    setToolStatus('');
    setCopiedIdx(-1);
    requestStartRef.current = 0;
    shouldAutoScrollRef.current = true;
    setConvMenuOpen(false);
  }

  function deleteConversation(id, e) {
    e.stopPropagation();
    if (editingConvId === id) {
      setEditingConvId(null);
      setEditingTitle('');
    }
    if (ws.current?.readyState === 1) {
      ws.current.send(JSON.stringify({ type: 'deleteCliSession', sessionId: id }));
    }
    setConversations(prev => prev.filter(c => c.id !== id));
    if (activeConvId === id) {
      if (requestPendingRef.current) cancelActiveRequest(true);
      stopAudioPlayback();
      activeConvIdRef.current = null;
      setActiveConvId(null);
      setMessages([]);
      setAttachments([]);
      setEditingMsgIdx(-1);
      setToolStatus('');
      setCopiedIdx(-1);
      requestStartRef.current = 0;
      shouldAutoScrollRef.current = true;
      try {
        localStorage.removeItem(HISTORY_KEY);
        localStorage.removeItem(ACTIVE_CONV_KEY);
      } catch {}
    }
  }

  function startRenameConversation(c, e) {
    e.stopPropagation();
    setEditingConvId(c.id);
    setEditingTitle(c.title || '');
  }

  function saveRenameConversation() {
    const id = editingConvId;
    if (!id) return;
    const trimmed = editingTitle.trim();
    setEditingConvId(null);
    setEditingTitle('');
    if (!trimmed) return;
    setConversations(prev => prev.map(c => (c.id === id ? { ...c, title: trimmed } : c)));
  }

  function cancelRenameConversation() {
    setEditingConvId(null);
    setEditingTitle('');
  }

  const copyMessage = useCallback((idx, text) => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopiedIdx(idx);
        setTimeout(() => setCopiedIdx(cur => (cur === idx ? -1 : cur)), 1400);
      })
      .catch(() => {});
  }, []);

  function scrollToBottom() {
    const el = list.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
  }

  function handleChatScroll() {
    const el = list.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (gap < 120) shouldAutoScrollRef.current = true;
    else if (el.scrollTop < lastScrollTopRef.current - 2) shouldAutoScrollRef.current = false;
    lastScrollTopRef.current = el.scrollTop;
  }

  const dispatchPrompt = useCallback(
    (text, history, wireAttachments = [], opts = {}) => {
      requestStartRef.current = performance.now();
      const currentMode = modeRef.current;
      if (currentMode === 'text' || currentMode === 'cli') {
        if (ws.current?.readyState === 1) {
          const convId = ensureActiveConvId();
          activeReqConvRef.current = convId;
          requestPendingRef.current = true;
          setRequestPending(true);
          const payload = {
            type: currentMode === 'cli' ? 'cliModel' : 'textModel',
            model: currentMode === 'cli' ? cliModelRef.current : textModelRef.current,
            persona: personaRef.current,
            systemInstruction: resolvePersonaPrompt(personaRef.current, customPromptRef.current),
            messages: history.slice(-24).map(({ role, text: msgText }) => ({ role, text: msgText })),
            attachments: wireAttachments,
          };
          if (currentMode === 'cli') {
            payload.sessionId = convId;
            if (opts.resetSession) payload.resetSession = true;
          }
          ws.current.send(JSON.stringify(payload));
        } else {
          requestPendingRef.current = false;
          setRequestPending(false);
          const elapsed = Math.max(0, performance.now() - requestStartRef.current);
          requestStartRef.current = 0;
          add(
            'assistant',
            currentMode === 'cli'
              ? 'Gemini CLI proxy is reconnecting. Please try again.'
              : 'Text service is reconnecting. Please try again.',
            { error: true, durationMs: elapsed }
          );
        }
        return;
      }
      if (ws.current?.readyState !== 1) {
        setStatus('Connecting… try sending again shortly');
        const elapsed = Math.max(0, performance.now() - requestStartRef.current);
        requestStartRef.current = 0;
        add('assistant', 'Connection unavailable. Please try again shortly.', { error: true, durationMs: elapsed });
        return;
      }
      stopAudioPlayback();
      wakeArmedRef.current = true;
      pendingTranscriptRef.current = [];
      ws.current.send(JSON.stringify({ type: 'text', text, attachments: wireAttachments }));
    },
    [add, ensureActiveConvId]
  );

  const retryMessage = useCallback(
    idx => {
      const listNow = messagesRef.current;
      let userIdx = -1;
      for (let i = idx - 1; i >= 0; i--) {
        if (listNow[i]?.role === 'user') {
          userIdx = i;
          break;
        }
      }
      if (userIdx < 0) return;
      const userMsg = listNow[userIdx];
      const history = listNow.slice(0, userIdx + 1);
      const wireAttachments = extractWireAttachments(userMsg.attachments);
      setEditingMsgIdx(-1);
      shouldAutoScrollRef.current = true;
      setMessages(history);
      dispatchPrompt(userMsg.text, history, wireAttachments, { resetSession: true });
    },
    [dispatchPrompt]
  );

  const startEditMessage = useCallback(idx => {
    setEditingMsgIdx(idx);
  }, []);

  const cancelEditMessage = useCallback(() => {
    setEditingMsgIdx(-1);
  }, []);

  const saveEditMessage = useCallback(
    (idx, newText) => {
      const listNow = messagesRef.current;
      const orig = listNow[idx];
      if (!orig || orig.role !== 'user') return;
      const trimmed = (newText || '').trim();
      if (!trimmed && !orig.attachments?.length) return;
      const updatedMsg = { ...orig, text: trimmed };
      const history = [...listNow.slice(0, idx), updatedMsg];
      const wireAttachments = extractWireAttachments(orig.attachments);
      setEditingMsgIdx(-1);
      shouldAutoScrollRef.current = true;
      setMessages(history);
      dispatchPrompt(trimmed, history, wireAttachments, { resetSession: true });
    },
    [dispatchPrompt]
  );

  useEffect(() => {
    let disposed = false;
    let timer;
    const connect = () => {
      if (disposed) return;
      setStatus('Connecting…');
      const s = new WebSocket(
        `ws://127.0.0.1:18765/live?model=${encodeURIComponent(localStorage.getItem('gemini-live-model') || 'gemini-4-live')}&persona=${encodeURIComponent(personaRef.current)}`
      );
      ws.current = s;
      s.onopen = () => {
        setStatus('Connected · Ready');
        if (personaRef.current === 'custom' && customPromptRef.current.trim()) {
          s.send(
            JSON.stringify({
              type: 'setPersona',
              persona: 'custom',
              systemInstruction: customPromptRef.current.trim(),
              reconnectVoice: true,
            })
          );
        }
      };
      s.onerror = () => setStatus('Bridge unavailable · retrying');
      s.onclose = () => {
        requestPendingRef.current = false;
        setRequestPending(false);
        activeReqConvRef.current = null;
        if (!disposed) {
          setStatus('Bridge unavailable · retrying');
          timer = setTimeout(connect, 1200);
        }
      };
      s.onmessage = async e => {
        const m = JSON.parse(e.data);
        if (m.type === 'cliProjectRoot') setCliProjectRoot(m.path);
        if (m.type === 'cliOptions') {
          setCliNoNotify(m.noNotify);
          setCliNoMemory(m.noMemory);
          if (typeof m.liveTextOnly === 'boolean') setCliLiveTextOnly(m.liveTextOnly);
        }
        if (m.type === 'cliModels') {
          setCliModels(m.models || []);
          if (!cliModelRef.current && m.models?.length) setCliModel(m.models[0].id);
        }
        if (m.type === 'toolStatus') {
          setToolStatus(m.name || '');
          if (m.status === 'done') setTimeout(() => setToolStatus(''), 1800);
        }
        if (m.type === 'cliCancelled' || m.type === 'textCancelled') {
          requestPendingRef.current = false;
          setRequestPending(false);
          activeReqConvRef.current = null;
          requestStartRef.current = 0;
          finishTurn();
          return;
        }
        if (m.type === 'interrupted') {
          stopAudioPlayback();
          return;
        }
        if (m.type === 'cliFailed') {
          if (activeReqConvRef.current && activeReqConvRef.current !== activeConvIdRef.current) return;
          activeReqConvRef.current = null;
          requestPendingRef.current = false;
          setRequestPending(false);
          const elapsed = requestStartRef.current ? Math.max(0, performance.now() - requestStartRef.current) : undefined;
          requestStartRef.current = 0;
          setToolStatus('Gemini CLI failed');
          add('assistant', m.message, { error: true, durationMs: elapsed });
        }
        if (m.type === 'status') {
          setStatus(m.status);
          if (m.status.includes('Connected')) {
            setMessages(v => v.map(x => ({ ...x, streaming: false })));
            if (!autoMicStarted.current) {
              autoMicStarted.current = true;
              start();
            }
          }
        }
        if (m.type === 'error') {
          activeReqConvRef.current = null;
          requestPendingRef.current = false;
          setRequestPending(false);
          const elapsed = requestStartRef.current ? Math.max(0, performance.now() - requestStartRef.current) : undefined;
          requestStartRef.current = 0;
          setStatus('Connection error');
          add('assistant', m.message, { error: true, durationMs: elapsed });
          setToolStatus('');
        }
        if (m.type === 'transcript') {
          if (m.role === 'user') {
            let spoken = m.text;
            let flushedFromEndWake = false;
            if (micModeRef.current === 'wake' && !wakeArmedRef.current) {
              const now = Date.now();
              const maxAgeMs = Math.max(5, wakeBufferSecondsRef.current || 60) * 1000;
              pendingTranscriptRef.current = pendingTranscriptRef.current.filter(item => now - item.ts <= maxAgeMs);
              const endTarget = (endWakeWordRef.current || '').trim();
              if (endTarget) {
                const endEscaped = endTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const endRe = new RegExp('(?:^|[^\\p{L}\\p{N}])' + endEscaped + '(?:$|[^\\p{L}\\p{N}])', 'iu');
                const endMatch = spoken.match(endRe);
                if (endMatch) {
                  const before = spoken.slice(0, endMatch.index).trim();
                  const after = spoken.slice(endMatch.index + endMatch[0].length).trim();
                  const parts = pendingTranscriptRef.current
                    .map(x => x.text)
                    .concat(before ? [before] : [], after ? [after] : []);
                  const combined = parts.join(' ').replace(/\s+/g, ' ').trim();
                  pendingTranscriptRef.current = [];
                  if (!combined) return;
                  if (endWakeToInputRef.current) {
                    const nextDraft = inputDraftRef.current.trim()
                      ? inputDraftRef.current.trim() + ' ' + combined
                      : combined;
                    applyDraft(nextDraft);
                    return;
                  }
                  wakeArmedRef.current = true;
                  spoken = combined;
                  flushedFromEndWake = true;
                }
              }
              if (!flushedFromEndWake) {
                const target = (wakeWordRef.current || '').trim() || 'Gemini';
                const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const wake = spoken.match(
                  new RegExp('(?:^|[^\\p{L}\\p{N}])' + escaped + '(?:$|[^\\p{L}\\p{N}])[\\s,:-]*(.*)', 'iu')
                );
                if (!wake) {
                  const trimmed = spoken.trim();
                  if (trimmed) pendingTranscriptRef.current.push({ text: trimmed, ts: now });
                  return;
                }
                wakeArmedRef.current = true;
                pendingTranscriptRef.current = [];
                spoken = wake[1].trim();
                if (!spoken) return;
              }
            }
            shouldAutoScrollRef.current = true;
            const convId = ensureActiveConvId();
            add('user', spoken);
            requestStartRef.current = performance.now();
            if ((modeRef.current === 'text' || modeRef.current === 'cli') && ws.current?.readyState === 1) {
              activeReqConvRef.current = convId;
              requestPendingRef.current = true;
              setRequestPending(true);
              const payload = {
                type: modeRef.current === 'cli' ? 'cliModel' : 'textModel',
                model: modeRef.current === 'cli' ? cliModelRef.current : textModelRef.current,
                persona: personaRef.current,
                systemInstruction: resolvePersonaPrompt(personaRef.current, customPromptRef.current),
                messages: [...messagesRef.current, { role: 'user', text: spoken }]
                  .slice(-24)
                  .map(({ role, text: msgText }) => ({ role, text: msgText })),
              };
              if (modeRef.current === 'cli') payload.sessionId = convId;
              ws.current.send(JSON.stringify(payload));
            } else if (flushedFromEndWake && modeRef.current === 'voice' && ws.current?.readyState === 1) {
              ws.current.send(JSON.stringify({ type: 'text', text: spoken }));
            }
          } else if (modeRef.current === 'voice' && (micModeRef.current !== 'wake' || wakeArmedRef.current)) {
            add('assistant', m.text);
          }
        }
        if (m.type === 'turnComplete') {
          finishTurn();
          if (micModeRef.current === 'pause') stop();
          if (micModeRef.current === 'wake') wakeArmedRef.current = false;
        }
        if (m.type === 'audio' && modeRef.current === 'voice' && (micModeRef.current !== 'wake' || wakeArmedRef.current)) {
          await play(m);
        }
        if (m.type === 'textReply') {
          if (activeReqConvRef.current && activeReqConvRef.current !== activeConvIdRef.current) return;
          activeReqConvRef.current = null;
          requestPendingRef.current = false;
          setRequestPending(false);
          const elapsed = requestStartRef.current ? Math.max(0, performance.now() - requestStartRef.current) : undefined;
          add('assistant', m.text);
          finishTurn(elapsed);
          if (micModeRef.current === 'pause') stop();
          if (micModeRef.current === 'wake') wakeArmedRef.current = false;
        }
      };
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(timer);
      ws.current?.close();
      stopAudioPlayback();
      stop();
    };
  }, [add, applyDraft, ensureActiveConvId, stopAudioPlayback]);

  useEffect(() => {
    messagesRef.current = messages;
    const cleaned = cleanMessages(messages, { stripDataUrls: true });
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(cleaned));
    } catch {}
    if (cleaned.length === 0) return;
    const convId = activeConvIdRef.current || makeId();
    if (!activeConvIdRef.current) {
      activeConvIdRef.current = convId;
      setActiveConvId(convId);
    }
    setConversations(prev => {
      const now = Date.now();
      const idx = prev.findIndex(c => c.id === convId);
      if (idx >= 0) {
        const cur = prev[idx];
        const nextTitle = cur.title && cur.title !== 'New conversation' ? cur.title : deriveTitle(cleaned);
        const updated = { ...cur, title: nextTitle, updatedAt: now, messages: cleaned };
        const copy = prev.slice();
        copy[idx] = updated;
        return copy;
      }
      return [{ id: convId, title: deriveTitle(cleaned), updatedAt: now, messages: cleaned }, ...prev];
    });
  }, [messages]);

  useEffect(() => {
    try {
      localStorage.setItem(CONV_KEY, JSON.stringify(conversations));
    } catch {}
  }, [conversations]);

  useEffect(() => {
    activeConvIdRef.current = activeConvId;
    try {
      if (activeConvId) localStorage.setItem(ACTIVE_CONV_KEY, activeConvId);
      else localStorage.removeItem(ACTIVE_CONV_KEY);
    } catch {}
  }, [activeConvId]);

  useEffect(() => {
    if (!shouldAutoScrollRef.current) return;
    scrollToBottom();
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      if (!shouldAutoScrollRef.current) return;
      scrollToBottom();
      r2 = requestAnimationFrame(() => {
        if (shouldAutoScrollRef.current) scrollToBottom();
      });
    });
    const t = setTimeout(() => {
      if (shouldAutoScrollRef.current) scrollToBottom();
    }, 120);
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
      clearTimeout(t);
    };
  }, [messages, toolStatus]);

  useEffect(() => {
    if (!mic || !analyserRef.current) return;
    const analyser = analyserRef.current;
    const data = new Uint8Array(analyser.frequencyBinCount);
    const timer = setInterval(() => {
      analyser.getByteFrequencyData(data);
      const bands = Array.from({ length: 11 }, (_, i) => {
        const first = 2 + i * 3;
        return Math.min(1, Array.from(data.slice(first, first + 3)).reduce((a, b) => a + b, 0) / 3 / 115);
      });
      setFreqBands(bands);
    }, 55);
    return () => clearInterval(timer);
  }, [mic]);

  async function play(m) {
    if (speakerMutedRef.current) return;
    const rate = Number((m.mimeType.match(/rate=(\d+)/) || [])[1] || 24000);
    const b = Uint8Array.from(atob(m.data), c => c.charCodeAt(0));
    const pcm = new Int16Array(b.buffer, b.byteOffset, b.byteLength / 2);
    const ctx = audio.current || new AudioContext();
    audio.current = ctx;
    if (ctx.state === 'suspended') await ctx.resume();
    if (speakerMutedRef.current) return;
    const buf = ctx.createBuffer(1, pcm.length, rate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    activeSourcesRef.current.push(src);
    setIsSpeaking(true);
    src.onended = () => {
      const idx = activeSourcesRef.current.indexOf(src);
      if (idx >= 0) activeSourcesRef.current.splice(idx, 1);
      if (activeSourcesRef.current.length === 0) setIsSpeaking(false);
    };
    playAt.current = Math.max(playAt.current, ctx.currentTime);
    src.start(playAt.current);
    playAt.current += buf.duration;
  }

  async function start() {
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      stream.current = media;
      const ctx = new AudioContext({ sampleRate: 16000 });
      audio.current = ctx;
      await ctx.resume();
      const src = ctx.createMediaStreamSource(media);
      const p = ctx.createScriptProcessor(4096, 1, 1);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyserRef.current = analyser;
      src.connect(analyser);
      proc.current = p;
      p.onaudioprocess = e => {
        if (ws.current?.readyState !== 1) return;
        const f = e.inputBuffer.getChannelData(0);
        const pcm = new Int16Array(f.length);
        for (let i = 0; i < f.length; i++) pcm[i] = Math.max(-1, Math.min(1, f[i])) * 32767;
        const bytes = new Uint8Array(pcm.buffer);
        let raw = '';
        for (let i = 0; i < bytes.length; i++) raw += String.fromCharCode(bytes[i]);
        ws.current.send(JSON.stringify({ type: 'audio', data: btoa(raw) }));
      };
      src.connect(p);
      const mute = ctx.createGain();
      mute.gain.value = 0;
      p.connect(mute);
      mute.connect(ctx.destination);
      setMic(true);
      setStatus('Connected · Listening');
    } catch (e) {
      setStatus('Microphone unavailable');
      add('assistant', e.message);
    }
  }

  function stop() {
    proc.current?.disconnect();
    stream.current?.getTracks().forEach(t => t.stop());
    proc.current = null;
    stream.current = null;
    analyserRef.current = null;
    setFreqBands(Array(11).fill(0));
    setMic(false);
  }

  function send(e) {
    e.preventDefault();
    if (requestPendingRef.current && (mode === 'text' || mode === 'cli')) return;
    const t = (inputDraftRef.current || '').trim();
    const pending = attachmentsRef.current;
    if (!t && !pending.length) return;
    if (mode === 'voice' && ws.current?.readyState !== 1) {
      setStatus('Connecting… try sending again shortly');
      return;
    }
    promptHistIdxRef.current = -1;
    promptDraftRef.current = '';
    shouldAutoScrollRef.current = true;
    ensureActiveConvId();
    const msgAttachments = pending.length ? pending.map(({ data, ...meta }) => meta) : undefined;
    const wireAttachments = pending.map(({ dataUrl, ...rest }) => rest);
    setAttachments([]);
    applyDraft('');
    if (mode === 'text' || mode === 'cli') {
      add('user', t, { attachments: msgAttachments });
      const history = [...messagesRef.current, { role: 'user', text: t }].slice(-24);
      dispatchPrompt(t, history, wireAttachments);
      return;
    }
    stopAudioPlayback();
    requestStartRef.current = performance.now();
    wakeArmedRef.current = true;
    pendingTranscriptRef.current = [];
    add('user', t, { attachments: msgAttachments });
    ws.current.send(JSON.stringify({ type: 'text', text: t, attachments: wireAttachments }));
  }

  return (
    <main
      id="gemini-live-app"
      ref={shellRef}
      className={'shell' + (miniMode ? ' mini' : '')}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onPaste={handlePaste}
    >
      <header>
        <div id="conversation-mode-switch" className="mode-switch" role="group" aria-label="Conversation mode">
          <button id="mode-voice" type="button" className={mode === 'voice' ? 'selected' : ''} onClick={() => setMode('voice')}>Voice</button>
          <button id="mode-text" type="button" className={mode === 'text' ? 'selected' : ''} onClick={() => setMode('text')}>Text</button>
          <button id="mode-cli" type="button" className={mode === 'cli' ? 'selected' : ''} onClick={() => setMode('cli')}>CLI</button>
        </div>
        {persona !== 'default' && (
          <button
            type="button"
            className="persona-pill"
            title="Active persona — click to change"
            onClick={() => {
              setConvMenuOpen(false);
              openFontSettings();
            }}
          >
            {(PERSONA_PRESETS.find(p => p.id === persona) || {}).label || persona}
          </button>
        )}
        <div className="window-actions">
          <button
            id="conversations-button"
            className="window-action conv-menu-btn"
            type="button"
            aria-label="Conversations"
            title="Conversations"
            aria-expanded={convMenuOpen}
            onClick={() => {
              setFontDialog(false);
              setConvMenuOpen(v => !v);
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="5.5" r="1.6" />
              <circle cx="12" cy="12" r="1.6" />
              <circle cx="12" cy="18.5" r="1.6" />
            </svg>
          </button>
          <button
            id="speaker-control-button"
            className={'window-action speaker-btn' + (isSpeaking ? ' speaking' : speakerMuted ? ' muted' : '')}
            type="button"
            aria-label={isSpeaking ? 'Stop speaking' : speakerMuted ? 'Unmute speaker' : 'Mute speaker'}
            title={isSpeaking ? 'Stop speaking' : speakerMuted ? 'Speaker muted (click to unmute)' : 'Mute speaker'}
            aria-pressed={speakerMuted}
            onClick={handleSpeakerButton}
          >
            {isSpeaking ? (
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="6.5" y="6.5" width="11" height="11" rx="2" />
              </svg>
            ) : speakerMuted ? (
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M11 5 6 9H2v6h4l5 4V5Z" />
                <path d="m22 9-6 6M16 9l6 6" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M11 5 6 9H2v6h4l5 4V5Z" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14" />
              </svg>
            )}
          </button>
          <button
            id="always-on-top-button"
            className={'window-action pin-btn' + (alwaysOnTop ? ' active' : '')}
            type="button"
            aria-label={alwaysOnTop ? 'Disable always on top' : 'Enable always on top'}
            title={alwaysOnTop ? 'Always on top: On' : 'Always on top: Off'}
            aria-pressed={alwaysOnTop}
            onClick={() => setAlwaysOnTop(v => !v)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1z" />
            </svg>
          </button>
          <button
            id="font-settings-button"
            className="window-action"
            type="button"
            aria-label="Font settings"
            title="Font settings"
            onClick={() => {
              setConvMenuOpen(false);
              openFontSettings();
            }}
          >
            &#xE690;
          </button>
          <button
            id="mini-mode-toggle"
            className="window-action mini-mode-btn"
            type="button"
            aria-label={miniMode ? 'Return to full window' : 'Switch to mini mode'}
            title={miniMode ? 'Full window' : 'Mini mode'}
            onClick={toggleMiniMode}
          >
            {miniMode ? (
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7" />
              </svg>
            )}
          </button>
          <button
            id="close-window"
            className="close-window"
            type="button"
            aria-label="Close Gemini Live"
            title="Close"
            onClick={() => window.electronAPI?.close()}
          >
            &#xF00D;
          </button>
        </div>
      </header>

      {!miniMode && (
        <section id="conversation-view" className="chat" ref={list} onScroll={handleChatScroll}>
          {messages.length === 0 && (
            <div className="empty">
              <strong>Start a conversation</strong>Type a message, paste/drop an image or file, or tap the microphone.
            </div>
          )}
          {messages.map((m, i) => (
            <MessageItem
              key={i}
              index={i}
              role={m.role}
              text={m.text}
              attachments={m.attachments}
              model={m.model}
              streaming={m.streaming}
              error={m.error}
              durationMs={m.durationMs}
              copied={copiedIdx === i}
              isEditing={editingMsgIdx === i}
              onCopy={copyMessage}
              onRetry={retryMessage}
              onRegenerate={retryMessage}
              onStartEdit={startEditMessage}
              onSaveEdit={saveEditMessage}
              onCancelEdit={cancelEditMessage}
              onPreviewImage={openLightbox}
            />
          ))}
        </section>
      )}

      {toolStatus && (
        <div id="tool-loading-status" className="tool-status" role="status" aria-live="polite">
          <span className="tool-spinner" /> {toolStatus}
        </div>
      )}

      <footer>
        {attachments.length > 0 && (
          <div id="attachment-tray" className="attachment-tray" aria-label="Attached files">
            {attachments.map(att => (
              <div
                key={att.id}
                className={att.kind === 'image' && att.dataUrl ? 'attachment-thumb-wrap' : 'attachment-chip'}
                title={`${att.name}${att.size ? ` (${formatBytes(att.size)})` : ''}`}
              >
                {att.kind === 'image' && att.dataUrl ? (
                  <img
                    src={att.dataUrl}
                    alt={att.name}
                    onClick={() => openLightbox(att.dataUrl, att.name)}
                  />
                ) : (
                  <>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <path d="M14 2v6h6" />
                    </svg>
                    <span>{att.name}</span>
                  </>
                )}
                <button
                  type="button"
                  className="attachment-remove"
                  onClick={() => removeAttachment(att.id)}
                  aria-label={`Remove ${att.name}`}
                  title="Remove"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <form id="message-composer" onSubmit={send}>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={e => {
              if (e.target.files?.length) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            id="attach-file-button"
            type="button"
            className="composer-icon-btn attach-btn"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Attach image or file"
            title="Attach image or file (or paste / drag & drop)"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </button>
          {window.electronAPI?.captureScreen && (
            <button
              id="screenshot-button"
              type="button"
              className={'composer-icon-btn screenshot-btn' + (capturing ? ' busy' : '')}
              onClick={handleCaptureScreen}
              disabled={capturing}
              aria-label="Capture screenshot"
              title="Capture screenshot"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
            </button>
          )}
          <textarea
            id="message-input"
            ref={inputRef}
            rows={1}
            defaultValue=""
            onInput={e => {
              inputDraftRef.current = e.target.value;
              if (promptHistIdxRef.current !== -1) promptHistIdxRef.current = -1;
              resizeComposer(e.currentTarget);
            }}
            onKeyDown={e => {
              if (e.key === 'Escape' && requestPendingRef.current && (mode === 'cli' || mode === 'text')) {
                e.preventDefault();
                cancelActiveRequest();
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send(e);
                return;
              }
              const el = e.currentTarget;
              if (e.key === 'ArrowUp' && el.selectionStart === 0 && el.selectionEnd === 0) {
                const hist = messagesRef.current.filter(x => x.role === 'user' && x.text).map(x => x.text);
                if (!hist.length) return;
                e.preventDefault();
                if (promptHistIdxRef.current === -1) {
                  promptDraftRef.current = inputDraftRef.current;
                  promptHistIdxRef.current = hist.length - 1;
                } else if (promptHistIdxRef.current > 0) {
                  promptHistIdxRef.current -= 1;
                }
                applyDraft(hist[promptHistIdxRef.current]);
              } else if (
                e.key === 'ArrowDown' &&
                promptHistIdxRef.current !== -1 &&
                el.selectionStart === el.value.length &&
                el.selectionEnd === el.value.length
              ) {
                const hist = messagesRef.current.filter(x => x.role === 'user' && x.text).map(x => x.text);
                e.preventDefault();
                if (promptHistIdxRef.current < hist.length - 1) {
                  promptHistIdxRef.current += 1;
                  applyDraft(hist[promptHistIdxRef.current]);
                } else {
                  promptHistIdxRef.current = -1;
                  applyDraft(promptDraftRef.current);
                }
              }
            }}
            placeholder={miniMode ? `Ask ${modelDisplayName(currentModelName()).replace(/\s*\(Tools\)\s*$/i, '')}…` : `Message ${modelDisplayName(currentModelName())}…`}
          />
          {requestPending && (mode === 'cli' || mode === 'text') ? (
            <button
              id="stop-request"
              className="send stop-btn"
              type="button"
              onClick={() => cancelActiveRequest()}
              aria-label="Stop request"
              title="Stop request (Esc)"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none" />
              </svg>
            </button>
          ) : (
            <button id="send-message" className="send" type="submit" aria-label="Send message" title="Send message">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M21 3 10.8 13.2M21 3l-6.5 18-3.7-7.8L3 9.5 21 3Z" />
              </svg>
            </button>
          )}
          <button
            id="microphone-control"
            type="button"
            className={'mic ' + (mic ? 'active' : '')}
            onClick={() => (mic ? stop() : start())}
            aria-label={mic ? 'Pause microphone' : 'Start microphone'}
            title={mic ? 'Pause microphone' : 'Start microphone'}
          >
            {mic ? (
              <span className="spectrum-bars" aria-label="Live audio level">
                {freqBands.map((level, i) => (
                  <i key={i} style={{ transform: `scaleY(${0.18 + level * 0.82})` }} />
                ))}
              </span>
            ) : (
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="9" y="2" width="6" height="13" rx="3" />
                <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8" />
              </svg>
            )}
          </button>
        </form>
      </footer>

      {isDragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-overlay-box">
            <svg viewBox="0 0 24 24">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
            </svg>
            <span>Drop images or files to attach</span>
          </div>
        </div>
      )}

      {lightbox && (
        <div className="lightbox-backdrop" role="dialog" aria-label={lightbox.name} onClick={() => setLightbox(null)}>
          <img className="lightbox-img" src={lightbox.src} alt={lightbox.name} onClick={e => e.stopPropagation()} />
        </div>
      )}

      {convMenuOpen && (
        <div
          id="conversations-dialog"
          className="font-picker-backdrop"
          onClick={() => {
            setEditingConvId(null);
            setConvMenuOpen(false);
          }}
        >
          <section className="font-picker conv-menu" onClick={e => e.stopPropagation()}>
            <div className="conv-menu-header">
              <div className="font-picker-title">Conversations</div>
              <button id="new-conversation-button" className="new-conv-btn" type="button" onClick={clearChat}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                New
              </button>
            </div>
            <div className="conv-list">
              {conversations.length === 0 ? (
                <div className="font-empty">No past conversations yet</div>
              ) : (
                [...conversations]
                  .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
                  .map(c => (
                    <div
                      key={c.id}
                      className={'conv-item ' + (c.id === activeConvId ? 'selected' : '')}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        if (editingConvId !== c.id) selectConversation(c.id);
                      }}
                      onKeyDown={e => {
                        if (editingConvId === c.id) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          selectConversation(c.id);
                        }
                      }}
                    >
                      <div className="conv-item-body">
                        {editingConvId === c.id ? (
                          <input
                            className="conv-rename-input"
                            type="text"
                            value={editingTitle}
                            onChange={e => setEditingTitle(e.target.value)}
                            onClick={e => e.stopPropagation()}
                            onKeyDown={e => {
                              e.stopPropagation();
                              if (e.key === 'Enter') saveRenameConversation();
                              else if (e.key === 'Escape') cancelRenameConversation();
                            }}
                            onBlur={saveRenameConversation}
                            autoFocus
                          />
                        ) : (
                          <span className="conv-item-title">{c.title || 'New conversation'}</span>
                        )}
                        <span className="conv-item-meta">
                          {c.messages.length} {c.messages.length === 1 ? 'msg' : 'msgs'}
                          {c.updatedAt ? ` · ${formatRelativeTime(c.updatedAt)}` : ''}
                        </span>
                      </div>
                      {editingConvId !== c.id && (
                        <div className="conv-item-actions">
                          <button
                            type="button"
                            className="conv-action-btn conv-rename-btn"
                            aria-label="Rename conversation"
                            title="Rename"
                            onClick={e => startRenameConversation(c, e)}
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="conv-action-btn conv-delete-btn"
                            aria-label="Delete conversation"
                            title="Delete"
                            onClick={e => deleteConversation(c.id, e)}
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
                            </svg>
                          </button>
                        </div>
                      )}
                    </div>
                  ))
              )}
            </div>
          </section>
        </div>
      )}

      {fontDialog && (
        <div id="font-settings-dialog" className="font-picker-backdrop" onClick={() => setFontDialog(false)}>
          <section className="font-picker" onClick={e => e.stopPropagation()}>
            <div className="font-picker-title">Settings</div>
            <div id="build-app-setting" className="model-setting">
              <span>Build desktop app</span>
              <button
                id="build-app-button"
                type="button"
                className="build-app-button"
                onClick={() => window.electronAPI?.buildApp()}
              >
                Build Gemini Live
              </button>
            </div>
            <div id="response-model-setting" className="model-setting">
              <span>{mode === 'voice' ? 'Live voice model' : mode === 'cli' ? 'CLI response model' : 'Text response model'}</span>
              {(() => {
                const opts =
                  mode === 'voice'
                    ? [
                        { id: 'gemini-4-live', name: 'Gemini 4 Live' },
                        { id: 'gemini-3.8-live', name: 'Gemini 3.8 Live' },
                        { id: 'gemini-2.5-flash-native-audio-latest', name: 'Gemini 2.5 Flash Native Audio' },
                      ]
                    : mode === 'cli' && cliModels.length
                    ? cliModels
                    : [
                        { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite' },
                        { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash' },
                        { id: 'gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash Lite' },
                        { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
                      ];
                const curVal = mode === 'voice' ? liveModel : mode === 'cli' ? cliModel : textModel;
                const curLabel = opts.find(o => o.id === curVal)?.name || curVal || 'Select model';
                const pick = id => {
                  setModelMenuOpen(false);
                  if (mode === 'voice') {
                    setLiveModel(id);
                    localStorage.setItem('gemini-live-model', id);
                    window.location.reload();
                  } else if (mode === 'cli') {
                    setCliModel(id);
                  } else {
                    setTextModel(id);
                  }
                };
                return (
                  <div className="custom-select">
                    <button
                      id={mode === 'voice' ? 'live-model-select' : mode === 'cli' ? 'cli-model-select' : 'text-model-select'}
                      type="button"
                      className={'custom-select-btn' + (modelMenuOpen ? ' open' : '')}
                      aria-haspopup="listbox"
                      aria-expanded={modelMenuOpen}
                      onClick={() => setModelMenuOpen(v => !v)}
                    >
                      <span>{curLabel}</span>
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </button>
                    {modelMenuOpen && (
                      <div className="custom-select-menu" role="listbox">
                        {opts.map(o => (
                          <button
                            key={o.id}
                            type="button"
                            role="option"
                            aria-selected={o.id === curVal}
                            className={'custom-select-option' + (o.id === curVal ? ' selected' : '')}
                            onClick={() => pick(o.id)}
                          >
                            <span>{o.name}</span>
                            {o.id === curVal && <span className="check">✓</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
            <div id="persona-setting" className="persona-setting">
              <span>Persona / system prompt</span>
              <div className="persona-options" role="group" aria-label="Persona presets">
                {PERSONA_PRESETS.map(p => (
                  <button
                    key={p.id}
                    type="button"
                    className={persona === p.id ? 'selected' : ''}
                    onClick={() => selectPersona(p.id)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {persona === 'custom' ? (
                <div className="persona-custom-wrap">
                  <textarea
                    id="custom-persona-input"
                    className="persona-custom-input"
                    rows={3}
                    value={customPrompt}
                    onChange={e => setCustomPrompt(e.target.value)}
                    placeholder="Write custom system instructions…"
                  />
                  <button type="button" className="persona-apply-btn" onClick={applyCustomPrompt}>
                    Apply prompt
                  </button>
                </div>
              ) : (
                <div className="persona-preview">
                  {(PERSONA_PRESETS.find(p => p.id === persona) || PERSONA_PRESETS[0]).prompt}
                </div>
              )}
            </div>

            {mode === 'cli' && (
              <div id="cli-project-folder-setting" className="model-setting">
                <span>CLI project folder</span>
                <div className="project-folder-row">
                  <code>{cliProjectRoot}</code>
                  <button
                    id="choose-cli-project-folder"
                    className="choose-folder-icon"
                    type="button"
                    onClick={chooseCliFolder}
                    aria-label="Choose CLI project folder"
                    title="Choose folder"
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H10l2 2h7.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />
                      <path d="M3.5 9h17" />
                    </svg>
                  </button>
                </div>
              </div>
            )}

            <div id="mic-mode-setting" className="mic-mode-setting">
              <span>Microphone mode</span>
              <div className="mic-mode-options">
                <button
                  type="button"
                  className={micMode === 'continuous' ? 'selected' : ''}
                  onClick={() => {
                    setMicMode('continuous');
                    localStorage.setItem('gemini-mic-mode', 'continuous');
                  }}
                >
                  Continuous
                </button>
                <button
                  type="button"
                  className={micMode === 'pause' ? 'selected' : ''}
                  onClick={() => {
                    setMicMode('pause');
                    localStorage.setItem('gemini-mic-mode', 'pause');
                  }}
                >
                  Pause after reply
                </button>
                <button
                  type="button"
                  className={micMode === 'wake' ? 'selected' : ''}
                  onClick={() => {
                    setMicMode('wake');
                    wakeArmedRef.current = false;
                    localStorage.setItem('gemini-mic-mode', 'wake');
                  }}
                >
                  Wake with “{wakeWord.trim() || 'Gemini'}”
                </button>
              </div>
            </div>

            {micMode === 'wake' && (
              <>
                <label id="wake-word-setting" className="wake-word-setting">
                  Wake word
                  <input
                    id="wake-word-input"
                    type="text"
                    value={wakeWord}
                    onChange={e => setWakeWord(e.target.value)}
                    placeholder="Gemini"
                  />
                </label>
                <label id="end-wake-word-setting" className="wake-word-setting">
                  End wake word (optional)
                  <input
                    id="end-wake-word-input"
                    type="text"
                    value={endWakeWord}
                    onChange={e => setEndWakeWord(e.target.value)}
                    placeholder="e.g. send it"
                  />
                </label>
                <label id="wake-buffer-seconds-setting" className="wake-word-setting">
                  Pre-wake buffer (seconds)
                  <input
                    id="wake-buffer-seconds-input"
                    type="number"
                    min="5"
                    max="300"
                    step="5"
                    value={wakeBufferSeconds}
                    onChange={e => setWakeBufferSeconds(e.target.value)}
                  />
                </label>
              </>
            )}

            <div id="settings-toggles" className="settings-toggles">
              {micMode === 'wake' && (
                <label id="end-wake-to-input-setting" className="auto-pause-setting">
                  <input
                    id="end-wake-to-input-toggle"
                    type="checkbox"
                    checked={endWakeToInput}
                    onChange={e => setEndWakeToInput(e.target.checked)}
                  />
                  Send end wake word to input field
                </label>
              )}
              {mode === 'cli' && (
                <>
                  <label className="auto-pause-setting">
                    <input
                      id="cli-no-notify-checkbox"
                      type="checkbox"
                      checked={cliNoNotify}
                      onChange={e => saveCliOptions(e.target.checked, cliNoMemory, cliLiveTextOnly)}
                    />
                    Disable CLI notifications
                  </label>
                  <label className="auto-pause-setting">
                    <input
                      id="cli-no-memory-checkbox"
                      type="checkbox"
                      checked={cliNoMemory}
                      onChange={e => saveCliOptions(cliNoNotify, e.target.checked, cliLiveTextOnly)}
                    />
                    Disable CLI memory
                  </label>
                  <label className="auto-pause-setting">
                    <input
                      id="cli-live-text-only-checkbox"
                      type="checkbox"
                      checked={cliLiveTextOnly}
                      onChange={e => saveCliOptions(cliNoNotify, cliNoMemory, e.target.checked)}
                    />
                    Live models: text-only mode
                  </label>
                </>
              )}
            </div>

            <button type="button" className="font-section-title" onClick={openFonts}>
              Conversation font <span>{fontsOpen ? '−' : '+'}</span>
            </button>
            {fontsOpen && (
              <>
                <div className="font-search-wrap">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="10.8" cy="10.8" r="6.5" />
                    <path d="m16 16 4.5 4.5" />
                  </svg>
                  <input
                    id="system-font-search"
                    className="font-search"
                    type="text"
                    placeholder="Search installed fonts"
                    value={fontQuery}
                    onChange={e => setFontQuery(e.target.value)}
                    autoFocus
                  />
                </div>
                <div id="system-font-list" className="font-list">
                  {fontList
                    .filter(f => f.toLowerCase().includes(fontQuery.trim().toLowerCase()))
                    .map(f => (
                      <button
                        type="button"
                        className={'font-option ' + (fontFamily === f ? 'selected' : '')}
                        key={f}
                        style={{ fontFamily: `"${f}",sans-serif` }}
                        onClick={() => {
                          setFontFamily(f);
                          setFontDialog(false);
                        }}
                      >
                        {f}
                        {fontFamily === f && <span>✓</span>}
                      </button>
                    ))}
                  {fontList.filter(f => f.toLowerCase().includes(fontQuery.trim().toLowerCase())).length === 0 && (
                    <div className="font-empty">No matching fonts</div>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
