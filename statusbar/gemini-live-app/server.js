import http from 'node:http';

import fs from 'node:fs';

import path from 'node:path';

import { fileURLToPath } from 'node:url';

import { WebSocketServer, WebSocket } from 'ws';

import { GoogleGenAI } from '@google/genai';

import { spawn } from 'node:child_process';

import os from 'node:os';



const here = path.dirname(fileURLToPath(import.meta.url));

const cfgPath = process.env.GEMINI_LIVE_CONFIG_PATH || path.resolve(process.cwd(), '..', 'gemini_live_config.json');

const cliModelsPath = process.env.GEMINI_CLI_MODELS_PATH || 'C:/Users/nahid/delta/ms1/Gemini_CLI/pi/models.json';
function saveAttachmentTemp(att) {
  const dir = path.join(os.tmpdir(), 'gemini-live-attachments');
  fs.mkdirSync(dir, { recursive: true });
  const safeName = path.basename(String(att?.name || 'file')).replace(/[^\w.\-]/g, '_') || 'file';
  const filePath = path.join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${safeName}`);
  if (att?.kind === 'text') {
    fs.writeFileSync(filePath, String(att.data || ''), 'utf8');
  } else {
    fs.writeFileSync(filePath, Buffer.from(String(att.data || ''), 'base64'));
  }
  return filePath;
}
const cliSessionsDir = path.join(process.env.APPDATA || os.homedir(), 'Gemini Live', 'cli-sessions');

function sanitizeSessionId(id) {
  const clean = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return clean.slice(0, 64) || 'default';
}

function cliSessionPathFor(id) {
  return path.join(cliSessionsDir, `${sanitizeSessionId(id)}.json`);
}
function killProcessTree(child) {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      return;
    } catch {}
  }
  try { child.kill('SIGTERM'); } catch {}
}
const PERSONA_PROMPTS = {
  default: 'Be a concise helpful assistant. Understand English and Bangla and reply naturally in the language the user uses.',
  concise: 'Be ultra-concise and direct. Answer in 1-3 short sentences or brief bullets with zero filler. Understand English and Bangla and reply in the user\'s language.',
  coder: 'You are an expert software engineer. Give accurate, idiomatic, production-ready code with concise explanations and key edge cases. Understand English and Bangla.',
  translator: 'You are a precise English-Bangla translator. Translate English input to natural Bangla and Bangla input to natural English. Preserve tone and formatting. Return only the translation unless asked to explain.',
};

const cliSessionPersonas = new Map();

function resolveSystemInstruction(personaId, customPrompt) {
  const cleanCustom = typeof customPrompt === 'string' ? customPrompt.trim() : '';
  if (personaId === 'custom' && cleanCustom) return cleanCustom;
  if (personaId && PERSONA_PROMPTS[personaId]) return PERSONA_PROMPTS[personaId];
  return PERSONA_PROMPTS.default;
}
const cliWorkingModelsPath = process.env.GEMINI_CLI_WORKING_MODELS_PATH || 'C:/Users/nahid/delta/ms1/Gemini_CLI/working_models.json';
const cliModelPrefsPath = process.env.GEMINI_CLI_MODEL_PREFS_PATH || 'C:/Users/nahid/delta/ms1/Gemini_CLI/model_prefs.json';
const LIVE_CLI_MODELS = [
  { id: 'live:gemini-4-live', name: 'Gemini 4 Live (Tools)' },
  { id: 'live:gemini-3.8-live', name: 'Gemini 3.8 Live (Tools)' },
  { id: 'live:gemini-3.1-flash-live-preview', name: 'Gemini 3.1 Flash Live (Tools)' },
];
function withLiveCliModels(models) {
  const seen = new Set(models.map(m => m.id));
  return [...models, ...LIVE_CLI_MODELS.filter(m => !seen.has(m.id))];
}
function loadCliModels() {
  try {
    const raw = JSON.parse(fs.readFileSync(cliWorkingModelsPath, 'utf8'));
    const items = Array.isArray(raw) ? raw : (Array.isArray(raw.models) ? raw.models : []);
    const models = items
      .filter(m => m && typeof (m.id || m.name) === 'string' && String(m.id || m.name).trim())
      .map(m => {
        const id = String(m.id || m.name).trim().replace(/^models\//, '');
        return { id, name: m.displayName || id };
      });
    if (models.length) return withLiveCliModels(models);
  } catch {}
  try {
    const prefs = JSON.parse(fs.readFileSync(cliModelPrefsPath, 'utf8'));
    const usage = prefs.model_usage_counts || {};
    const ids = Object.keys(usage).filter(id => typeof id === 'string' && id.trim());
    if (ids.length) {
      ids.sort((a, b) => (Number(usage[b]) || 0) - (Number(usage[a]) || 0));
      return withLiveCliModels(ids.map(id => ({ id, name: id })));
    }
  } catch {}
  try {
    const catalog = JSON.parse(fs.readFileSync(cliModelsPath, 'utf8'));
    const models = catalog.providers?.['google-failover']?.models || [];
    return withLiveCliModels(models.filter(model => typeof model.id === 'string').map(({ id, name }) => ({ id, name: name || id })));
  } catch { return [...LIVE_CLI_MODELS]; }
}

const server = http.createServer((req, res) => {

  if (req.url === '/health') {

    res.writeHead(200, { 'Content-Type': 'application/json' });

    res.end('{"service":"gemini-live-bridge"}');

    return;

  }

  res.writeHead(404);

  res.end();

});

const wss = new WebSocketServer({ server, path: '/live' });

wss.on('connection', async (client, request) => {

  let session;

  let ai;

  const reqUrl = new URL(request.url, 'http://127.0.0.1');

  const requestedModel = reqUrl.searchParams.get('model');

  const requestedPersona = reqUrl.searchParams.get('persona') || 'default';

  const liveModel = ['gemini-4-live', 'gemini-3.8-live', 'gemini-2.5-flash-native-audio-latest'].includes(requestedModel) ? requestedModel : null;

  const send = value => client.readyState === WebSocket.OPEN && client.send(JSON.stringify(value));

  let activePersona = PERSONA_PROMPTS[requestedPersona] ? requestedPersona : 'default';

  let activeSystemInstruction = resolveSystemInstruction(activePersona, '');

  let sessionGen = 0;
  let activeCliChild = null;
  let cliRequestSeq = 0;
  let textRequestSeq = 0;

  async function openLiveSession(instruction) {
    const myGen = ++sessionGen;
    const prev = session;
    session = null;
    const next = await ai.live.connect({
      model: liveModel || (JSON.parse(fs.readFileSync(cfgPath, 'utf8')).model) || 'gemini-4-live',
      config: {
        responseModalities: ['AUDIO'],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        systemInstruction: instruction,
      },
      callbacks: {
        onmessage: message => {
          if (myGen !== sessionGen) return;
          const content = message.serverContent;
          if (content?.inputTranscription?.text) send({ type: 'transcript', role: 'user', text: content.inputTranscription.text });
          if (content?.outputTranscription?.text) send({ type: 'transcript', role: 'assistant', text: content.outputTranscription.text });
          for (const part of content?.modelTurn?.parts || []) if (part.inlineData?.data) send({ type: 'audio', data: part.inlineData.data, mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000' });
          if (content?.interrupted) send({ type: 'interrupted' });
          if (content?.turnComplete) send({ type: 'turnComplete' });
        },
        onerror: error => {
          if (myGen !== sessionGen) return;
          send({ type: 'error', message: error.message || String(error) });
        },
      },
    });
    if (myGen !== sessionGen) {
      try { next?.close(); } catch {}
      return;
    }
    session = next;
    try { prev?.close(); } catch {}
    send({ type: 'status', status: 'Connected · Ready' });
  }

  try {

    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

    if (!cfg.api_key) throw new Error('API key missing in Gemini Live settings.');

    ai = new GoogleGenAI({ apiKey: cfg.api_key, httpOptions: { apiVersion: 'v1beta' } });

    await openLiveSession(activeSystemInstruction);

    const settings = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

    send({ type: 'cliProjectRoot', path: settings.cli_project_root || 'C:/Users/nahid/delta/ms1/Terminal_TUI/gemini_terminal_cli' });

    send({ type: 'cliOptions', noNotify: Boolean(settings.cli_no_notify), noMemory: Boolean(settings.cli_no_memory), liveTextOnly: Boolean(settings.cli_live_text_only) });

    send({ type: 'cliModels', models: loadCliModels() });

    client.on('message', async raw => {

      try {

        const message = JSON.parse(raw);

        if (message.type === 'setCliOptions') { const config = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); config.cli_no_notify = Boolean(message.noNotify); config.cli_no_memory = Boolean(message.noMemory); if (typeof message.liveTextOnly === 'boolean') config.cli_live_text_only = message.liveTextOnly; fs.writeFileSync(cfgPath, JSON.stringify(config, null, 2) + '\n', 'utf8'); send({ type: 'cliOptions', noNotify: config.cli_no_notify, noMemory: config.cli_no_memory, liveTextOnly: Boolean(config.cli_live_text_only) }); }

        else if (message.type === 'setCliProjectRoot') {

          const config = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

          if (typeof message.path !== 'string' || !path.isAbsolute(message.path)) throw new Error('Choose a valid absolute project folder.');

          config.cli_project_root = message.path;

          fs.writeFileSync(cfgPath, JSON.stringify(config, null, 2) + '\n', 'utf8');

          send({ type: 'cliProjectRoot', path: config.cli_project_root });

        }

        else if (message.type === 'setPersona') {
          activePersona = typeof message.persona === 'string' ? message.persona : 'default';
          activeSystemInstruction = resolveSystemInstruction(activePersona, message.systemInstruction);
          if (message.reconnectVoice) {
            send({ type: 'status', status: 'Switching persona…' });
            await openLiveSession(activeSystemInstruction);
          }
        }

        else if (message.type === 'audio') {
          if (session) session.sendRealtimeInput({ audio: { data: message.data, mimeType: 'audio/pcm;rate=16000' } });
        }

        else if (message.type === 'text') {
          if (!session) throw new Error('Live session is reconnecting. Please try again.');
          const attachments = Array.isArray(message.attachments) ? message.attachments : [];
          let promptText = typeof message.text === 'string' ? message.text : '';
          let sentImage = false;
          for (const att of attachments) {
            if (att?.kind === 'image' && typeof att.data === 'string' && att.data) {
              session.sendRealtimeInput({ video: { data: att.data, mimeType: att.mimeType || 'image/jpeg' } });
              sentImage = true;
            } else if (att?.kind === 'text' && typeof att.data === 'string') {
              promptText += `${promptText ? '\n\n' : ''}--- File: ${att.name || 'file.txt'} ---\n${att.data}\n--- End File ---`;
            }
          }
          const finalText = promptText.trim() || (sentImage ? 'Please analyze the attached image(s).' : '');
          if (finalText) session.sendRealtimeInput({ text: finalText });
        }

        else if (message.type === 'cancelText') {
          textRequestSeq++;
          send({ type: 'textCancelled' });
        }

        else if (message.type === 'cancelCli') {
          cliRequestSeq++;
          const child = activeCliChild;
          activeCliChild = null;
          if (child) {
            console.log(`[CLI] Cancelling PID ${child.pid}`);
            killProcessTree(child);
          }
          send({ type: 'toolStatus', status: 'done', name: 'Cancelled' });
          send({ type: 'cliCancelled' });
        }

        else if (message.type === 'textModel') {

          const myTextGen = ++textRequestSeq;

          const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

          const attachments = Array.isArray(message.attachments) ? message.attachments : [];

          const history = (Array.isArray(message.messages) ? message.messages : []).slice(-24)

            .filter(item => typeof item?.text === 'string' && ['user', 'assistant'].includes(item.role))

            .map(item => ({ role: item.role === 'assistant' ? 'model' : 'user', parts: item.text ? [{ text: item.text }] : [] }));

          if (attachments.length && history.length && history.at(-1).role === 'user') {

            const lastParts = history.at(-1).parts;

            for (const att of attachments) {

              if ((att?.kind === 'image' || att?.kind === 'binary') && typeof att.data === 'string' && att.data) {

                lastParts.push({ inlineData: { mimeType: att.mimeType || 'application/octet-stream', data: att.data } });

              } else if (att?.kind === 'text' && typeof att.data === 'string') {

                lastParts.push({ text: `\n\n--- File: ${att.name || 'file.txt'} ---\n${att.data}\n--- End File ---` });

              }

            }

            if (!lastParts.some(p => typeof p.text === 'string' && p.text.trim())) {

              lastParts.push({ text: 'Please analyze the attached file(s).' });

            }

          }

          const validHistory = history.filter(item => item.parts.length > 0);

          if (!validHistory.length || validHistory.at(-1).role !== 'user') throw new Error('A user message is required.');

          try {

            const result = await ai.models.generateContent({

              model: ['gemini-3.5-flash-lite','gemini-3.5-flash','gemini-3.1-flash-lite','gemini-3.8-flash'].includes(message.model) ? message.model : (cfg.text_model || 'gemini-3.5-flash-lite'),

              contents: validHistory,

              config: { systemInstruction: resolveSystemInstruction(message.persona || activePersona, message.systemInstruction || activeSystemInstruction) }

            });

            if (myTextGen !== textRequestSeq) return;

            send({ type: 'textReply', text: result.text || '' });

          } catch (err) {

            if (myTextGen !== textRequestSeq) return;

            throw err;

          }

        }

        else if (message.type === 'deleteCliSession') {
          if (typeof message.sessionId === 'string' && message.sessionId.trim()) {
            const target = cliSessionPathFor(message.sessionId);
            try {
              if (fs.existsSync(target)) {
                fs.unlinkSync(target);
                console.log(`[CLI] Deleted session: ${path.basename(target)}`);
              }
            } catch (err) {
              console.error(`[CLI] Failed to delete session: ${err.message}`);
            }
          }
        }

        else if (message.type === 'cliModel') {

          const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

          const availableModels = loadCliModels();

          const model = availableModels.some(item => item.id === message.model) ? message.model : (availableModels[0]?.id || 'gemini-3.5-flash-lite');

          const attachments = Array.isArray(message.attachments) ? message.attachments : [];

          const rawMessages = Array.isArray(message.messages) ? message.messages : [];

          let lastUserIdx = -1;

          for (let i = rawMessages.length - 1; i >= 0; i--) {

            if (rawMessages[i]?.role === 'user') {

              lastUserIdx = i;

              break;

            }

          }

          const rawUserText = lastUserIdx >= 0 ? (rawMessages[lastUserIdx]?.text || '') : '';

          let lastPrompt = rawUserText;

          if (attachments.length) {

            const notes = [];

            for (const att of attachments) {

              if ((att?.kind === 'image' || att?.kind === 'binary') && typeof att.data === 'string' && att.data) {

                const savedPath = saveAttachmentTemp(att);

                notes.push(`[Attached file: ${savedPath}]`);

              } else if (att?.kind === 'text' && typeof att.data === 'string') {

                if (att.data.length > 8000) {

                  const savedPath = saveAttachmentTemp(att);

                  notes.push(`[Attached file: ${savedPath}]`);

                } else {

                  notes.push(`--- File: ${att.name || 'file.txt'} ---\n${att.data}\n--- End File ---`);

                }

              }

            }

            if (notes.length) {

              lastPrompt = `${lastPrompt || 'Please inspect the attached file(s).'}\n\n${notes.join('\n\n')}`;

            }

          }

          let priorContext = '';

          if (message.resetSession && lastUserIdx > 0) {

            const prior = rawMessages

              .slice(0, lastUserIdx)

              .filter(item => typeof item?.text === 'string' && item.text.trim() && ['user', 'assistant'].includes(item.role))

              .map(item => `${item.role === 'user' ? 'User' : 'Assistant'}: ${item.text.trim()}`);

            let joined = prior.join('\n\n');

            if (joined.length > 12000) joined = joined.slice(-12000);

            if (joined) {

              priorContext = `[Previous conversation context]\n${joined}\n\n[Current user message]\n`;

            }

          }

          const conversation = priorContext + lastPrompt;

          if (!lastPrompt) throw new Error('A user message is required.');

          if (!attachments.length && /\b(system|pc|computer|device)\b.{0,30}\b(status|health|specs?|information|info)\b|\b(check|show|get)\b.{0,20}\b(system|pc|computer)\b/i.test(rawUserText)) {

            send({ type: 'toolStatus', status: 'running', name: 'Checking system status…' });

            const report = `**System status**\n\n- **Computer:** ${os.hostname()}\n- **Operating system:** ${os.type()} ${os.release()} (${os.arch()})\n- **Processors:** ${os.cpus().length}\n- **Memory:** ${(os.freemem() / 1024 ** 3).toFixed(1)} GB free of ${(os.totalmem() / 1024 ** 3).toFixed(1)} GB\n- **Uptime:** ${(os.uptime() / 3600).toFixed(1)} hours`;

            send({ type: 'toolStatus', status: 'done', name: 'System status ready' });

            send({ type: 'textReply', text: report });

            return;

          }

          if (!attachments.length && /\b(local )?time\b|\bwhat time is it\b/i.test(rawUserText)) {

            send({ type: 'toolStatus', status: 'running', name: 'Checking local time…' });

            send({ type: 'toolStatus', status: 'done', name: 'Local time ready' });

            send({ type: 'textReply', text: `Local time: ${new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'long' }).format(new Date())}` });

            return;

          }

          if (!cfg.cli_api_password) throw new Error('Gemini CLI account password is missing from local settings.');
          const script = process.env.GEMINI_CLI_SCRIPT || 'C:/Users/nahid/delta/ms1/Gemini_CLI/gemini_cli.py';
          send({ type: 'toolStatus', status: 'running', name: 'Starting Gemini CLI…' });
          const sessionKey = sanitizeSessionId(message.sessionId);
          const sessionPath = cliSessionPathFor(sessionKey);
          fs.mkdirSync(path.dirname(sessionPath), { recursive: true });
          if (message.resetSession) {
            try { if (fs.existsSync(sessionPath)) fs.unlinkSync(sessionPath); } catch {}
            cliSessionPersonas.delete(sessionKey);
          }
          const sessionExists = fs.existsSync(sessionPath);
          const sessionArgs = sessionExists ? ['--load-transcript', sessionPath] : [];
          const reqPersona = typeof message.persona === 'string' ? message.persona : 'default';
          const reqSys = resolveSystemInstruction(reqPersona, message.systemInstruction);
          const personaChanged = cliSessionPersonas.get(sessionKey) !== `${reqPersona}:${reqSys}`;
          let finalConversation = conversation;
          if ((reqPersona !== 'default' && (!sessionExists || message.resetSession || personaChanged)) || (reqPersona === 'default' && personaChanged && sessionExists)) {
            finalConversation = `[System instruction: ${reqSys}]\n\n${conversation}`;
          }
          cliSessionPersonas.set(sessionKey, `${reqPersona}:${reqSys}`);
          const pythonExe = process.env.PYTHON_EXECUTABLE || 'python';
          const useLiveTextOnly = Boolean(cfg.cli_live_text_only) && /^live:/i.test(model);
          const args = [script, ...sessionArgs, '--save-transcript', sessionPath, '--password', cfg.cli_api_password, ...(cfg.cli_no_notify ? ['--no-notify'] : []), ...(cfg.cli_no_memory ? ['--no-memory'] : []), ...(useLiveTextOnly ? ['--live-text-only'] : []), '--model', model, '--project-root', cfg.cli_project_root || 'C:/Users/nahid/delta/ms1/Terminal_TUI/gemini_terminal_cli', '--max-tool-loops', '8', '--raw-output', '-p', finalConversation];
          console.log(`[CLI DEBUG] Spawning: ${pythonExe} ${args.map(a => a.includes(' ') ? `"${a}"` : a).join(' ')}`);
          console.log(`[CLI DEBUG] Model: ${model}, Conversation: ${conversation.substring(0, 50)}...`);
          const myCliGen = ++cliRequestSeq;
          if (activeCliChild) {
            killProcessTree(activeCliChild);
            activeCliChild = null;
          }
          const child = spawn(pythonExe, args, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
          activeCliChild = child;
          let output = '', errors = '';
          child.stdout.on('data', chunk => {
            if (myCliGen !== cliRequestSeq) return;
            const text = chunk.toString();
            output += text;
            for (const line of text.split(/\r?\n/)) {
              if (/tool|running|searching|reading|writing|screenshot|command/i.test(line)) {
                send({ type: 'toolStatus', status: 'running', name: line.replace(/\x1b\[[0-9;]*m/g, '').trim().slice(0, 100) || 'Gemini CLI is working…' });
              }
            }
          });
          child.stderr.on('data', chunk => {
            if (myCliGen !== cliRequestSeq) return;
            errors += chunk.toString();
          });
          child.on('error', error => {
            if (activeCliChild === child) activeCliChild = null;
            if (myCliGen !== cliRequestSeq) return;
            console.log(`[CLI DEBUG] Error: ${error.message}`);
            send({ type: 'error', message: `Could not start Gemini CLI: ${error.message}` });
          });
          child.on('close', code => {
            if (activeCliChild === child) activeCliChild = null;
            if (myCliGen !== cliRequestSeq) return;
            console.log(`[CLI DEBUG] Exit code: ${code}`);
            console.log(`[CLI DEBUG] STDOUT (${output.length} chars): ${output.substring(0, 300)}`);
            console.log(`[CLI DEBUG] STDERR (${errors.length} chars): ${errors.substring(0, 300)}`);
            send({ type: 'toolStatus', status: 'done', name: '' });
            if (code !== 0) { send({ type: 'cliFailed', message: (errors || output).replace(/\x1b\[[0-9;]*m/g, '').trim().slice(-1200) || `Gemini CLI exited with code ${code}.` }); return; }
            const clean = output.replace(/\x1b\[[0-9;]*m/g, '').trim();
            const responses = [...clean.matchAll(/__APP_RESPONSE_BEGIN__\s*([\s\S]*?)\s*__APP_RESPONSE_END__/g)];
            send({ type: 'textReply', text: responses.at(-1)?.[1]?.trim() || clean || 'Gemini CLI finished without a text response.' });
          });

        }

      } catch (error) {

        send({ type: 'error', message: error.message || String(error) });

      }

    });

  } catch (error) {

    send({ type: 'error', message: error.message || String(error) });

  }

  client.on('close', () => {
    cliRequestSeq++;
    textRequestSeq++;
    if (activeCliChild) {
      killProcessTree(activeCliChild);
      activeCliChild = null;
    }
    try { session?.close(); } catch {}
  });

});

server.listen(18765, '127.0.0.1', () => console.log('Gemini bridge listening at 127.0.0.1:18765'));





