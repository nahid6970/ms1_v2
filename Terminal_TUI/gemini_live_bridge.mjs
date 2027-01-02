import fs from 'node:fs';
import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { GoogleGenAI, Modality } from '@google/genai';

const cfgPath = process.env.GEMINI_LIVE_CONFIG_PATH || 'C:/Users/nahid/delta/ms1/statusbar/gemini_live_config.json';

function readLiveConfig() {
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  if (!cfg.api_key) throw new Error('Gemini Live API key missing in local config.');
  return cfg;
}

const activeTurns = new Map(); // turnId -> { session, pendingBatches: Map<batchId, fn>, finish: fn }

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');

  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, version: 2, routes: ['/live', '/live-turn', '/live-tool-result', '/live-turn-stop'] }));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/live-tool-result') {
    try {
      const body = await readJsonBody(req);
      const turn = activeTurns.get(String(body.turn_id || ''));
      if (!turn) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Live turn is not active.' }));
        return;
      }
      const resolver = turn.pendingBatches.get(String(body.batch_id || ''));
      if (!resolver) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Tool batch not found.' }));
        return;
      }
      turn.pendingBatches.delete(String(body.batch_id || ''));
      resolver({
        functionResponses: Array.isArray(body.function_responses) ? body.function_responses : [],
        images: Array.isArray(body.images) ? body.images : [],
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e?.message || String(e) }));
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/live-turn-stop') {
    try {
      const body = await readJsonBody(req);
      const turn = activeTurns.get(String(body.turn_id || ''));
      if (turn) turn.finish();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e?.message || String(e) }));
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/live-turn') {
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    let body;
    try {
      body = await readJsonBody(req);
    } catch (e) {
      res.end(JSON.stringify({ type: 'error', message: `Invalid request JSON: ${e.message}` }) + '\n');
      return;
    }

    const turnId = String(body.turn_id || `lt_${Date.now()}`);
    let finished = false;
    let session = null;
    let graceTimer = null;
    const pendingBatches = new Map();
    const processedCallIds = new Set();
    const cancelledCallIds = new Set();

    const writeEvent = obj => {
      if (!finished && !res.writableEnded) {
        res.write(JSON.stringify(obj) + '\n');
      }
    };

    const finish = (errorMsg = '') => {
      if (finished) return;
      finished = true;
      if (graceTimer) { clearTimeout(graceTimer); graceTimer = null; }
      for (const resolver of pendingBatches.values()) {
        try { resolver([]); } catch {}
      }
      pendingBatches.clear();
      activeTurns.delete(turnId);
      try { session?.close(); } catch {}
      session = null;
      if (!res.writableEnded) {
        if (errorMsg) res.write(JSON.stringify({ type: 'error', message: errorMsg }) + '\n');
        else res.write(JSON.stringify({ type: 'done' }) + '\n');
        res.end();
      }
    };

    const turnState = { session: null, pendingBatches, finish };
    activeTurns.set(turnId, turnState);

    res.on('close', () => {
      if (!res.writableEnded && !finished) finish();
    });

    try {
      const cfg = readLiveConfig();
      const modelName = String(body.model || cfg.model || 'gemini-4-live').trim();
      const requestedThinking = ['LOW', 'MEDIUM', 'HIGH'].includes(String(body.thinking_level || '').toUpperCase())
        ? String(body.thinking_level).toUpperCase()
        : '';

      const rawDecls = Array.isArray(body.function_declarations) ? body.function_declarations : [];
      const textOnly = Boolean(body.text_only);
      // gemini-4-live fails to emit toolCall with NON_BLOCKING when thinkingLevel is LOW/MEDIUM/HIGH
      // (returns a spoken "system error"). Force BLOCKING + default/MINIMAL thinking when tools are enabled.
      const useThinking = requestedThinking && rawDecls.length === 0 ? requestedThinking : '';
      const functionDeclarations = rawDecls.map(decl => ({ ...decl, behavior: 'BLOCKING' }));

      const connectConfig = {
        responseModalities: [Modality.AUDIO],
        outputAudioTranscription: {},
      };
      if (body.system_instruction) {
        connectConfig.systemInstruction = { parts: [{ text: String(body.system_instruction) }] };
      }
      if (functionDeclarations.length) {
        connectConfig.tools = [{ functionDeclarations }];
      }
      if (useThinking) {
        connectConfig.thinkingConfig = { thinkingLevel: useThinking };
      }
      if (cfg.voice_name) {
        connectConfig.speechConfig = {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: String(cfg.voice_name) } },
        };
      }

      writeEvent({ type: 'status', text: `Connecting to ${modelName}…` });
      const ai = new GoogleGenAI({ apiKey: cfg.api_key, httpOptions: { apiVersion: 'v1beta' } });

      session = await ai.live.connect({
        model: modelName,
        config: connectConfig,
        callbacks: {
          onmessage: async msg => {
            if (finished) return;
            if (graceTimer) {
              clearTimeout(graceTimer);
              graceTimer = null;
            }

            if (msg.toolCallCancellation?.ids) {
              const ids = msg.toolCallCancellation.ids.map(String);
              ids.forEach(id => cancelledCallIds.add(id));
              writeEvent({ type: 'tool_cancelled', ids });
            }

            if (msg.toolCall?.functionCalls?.length) {
              const calls = [];
              for (const call of msg.toolCall.functionCalls) {
                const cid = String(call.id || `${call.name}_${Date.now()}`);
                if (processedCallIds.has(cid) || cancelledCallIds.has(cid)) continue;
                processedCallIds.add(cid);
                calls.push({
                  id: call.id,
                  name: String(call.name || ''),
                  args: (call.args && typeof call.args === 'object') ? call.args : {},
                });
              }
              if (calls.length) {
                const batchId = `tb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
                const waitResp = new Promise(resolve => pendingBatches.set(batchId, resolve));
                writeEvent({ type: 'tool_calls', batch_id: batchId, calls });
                const batchResult = await waitResp;
                const functionResponses = Array.isArray(batchResult)
                  ? batchResult
                  : (Array.isArray(batchResult?.functionResponses) ? batchResult.functionResponses : []);
                const images = Array.isArray(batchResult?.images) ? batchResult.images : [];
                if (!finished && session && functionResponses.length) {
                  try {
                    session.sendToolResponse({ functionResponses });
                    for (const img of images) {
                      if (img?.data) {
                        session.sendRealtimeInput({
                          video: {
                            data: String(img.data),
                            mimeType: String(img.mimeType || 'image/jpeg'),
                          },
                        });
                      }
                    }
                    writeEvent({ type: 'status', text: images.length ? 'Continuing with tool results + screenshot…' : 'Continuing with tool results…' });
                  } catch (err) {
                    finish(`Failed to send tool response: ${err?.message || err}`);
                  }
                }
                return;
              }
            }

            const sc = msg.serverContent;
            if (!sc) return;

            if (sc.interrupted) {
              writeEvent({ type: 'interrupted' });
            }
            if (sc.outputTranscription?.text) {
              writeEvent({ type: 'token', text: String(sc.outputTranscription.text) });
            }
            const parts = sc.modelTurn?.parts;
            if (Array.isArray(parts) && !textOnly) {
              for (const part of parts) {
                const inline = part?.inlineData;
                if (inline?.data && String(inline.mimeType || '').startsWith('audio/pcm')) {
                  writeEvent({ type: 'audio', data: inline.data });
                }
              }
            }

            if (sc.interactionStatus === 'IDLE' && pendingBatches.size === 0) {
              finish();
              return;
            }
            if (sc.turnComplete && sc.interactionStatus !== 'IN_PROGRESS' && pendingBatches.size === 0) {
              graceTimer = setTimeout(() => {
                if (!finished && pendingBatches.size === 0) finish();
              }, 500);
            }
          },
          onerror: e => {
            finish(e?.message || String(e));
          },
          onclose: e => {
            if (!finished) {
              const code = e?.code || 0;
              const reason = e?.reason ? ` (${e.reason})` : '';
              if (code && code !== 1000) finish(`Live session closed (${code}${reason})`);
              else finish();
            }
          },
        },
      });

      turnState.session = session;
      if (finished) return;

      writeEvent({ type: 'status', text: `Thinking with ${modelName}…` });
      const turns = Array.isArray(body.turns) ? body.turns : [];
      session.sendClientContent({
        turns,
        turnComplete: true,
      });
    } catch (e) {
      finish(e?.message || String(e));
    }
    return;
  }

  res.writeHead(404);
  res.end();
});

const wss = new WebSocketServer({ noServer: true });

// Existing mic dictation WebSocket (/live)
wss.on('connection', async client => {
  let session;
  const send = value => client.readyState === WebSocket.OPEN && client.send(JSON.stringify(value));
  try {
    const cfg = readLiveConfig();
    const ai = new GoogleGenAI({ apiKey: cfg.api_key, httpOptions: { apiVersion: 'v1beta' } });
    session = await ai.live.connect({
      model: cfg.model || 'gemini-4-live',
      config: { responseModalities: ['AUDIO'], inputAudioTranscription: {}, outputAudioTranscription: {} },
      callbacks: {
        onmessage: m => {
          const c = m.serverContent;
          if (c?.inputTranscription?.text) send({ type: 'transcript', role: 'user', text: c.inputTranscription.text });
          if (c?.turnComplete) send({ type: 'turnComplete' });
        },
        onerror: e => send({ type: 'error', message: e.message || String(e) }),
      },
    });
    send({ type: 'status', status: 'Connected · Ready' });
    client.on('message', raw => {
      try {
        const m = JSON.parse(raw);
        if (m.type === 'audio' && session) session.sendRealtimeInput({ audio: { data: m.data, mimeType: 'audio/pcm;rate=16000' } });
      } catch (e) {
        send({ type: 'error', message: e.message || String(e) });
      }
    });
  } catch (e) {
    send({ type: 'error', message: e.message || String(e) });
    client.close();
  }
  client.on('close', () => { try { session?.close(); } catch {} });
});

server.on('upgrade', (req, socket, head) => {
  const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
  if (pathname === '/live') {
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  } else {
    socket.destroy();
  }
});

server.listen(18766, '127.0.0.1');