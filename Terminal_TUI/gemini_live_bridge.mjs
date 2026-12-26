import fs from 'node:fs';
import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { GoogleGenAI } from '@google/genai';

const cfgPath = process.env.GEMINI_LIVE_CONFIG_PATH || 'C:/Users/nahid/delta/ms1/statusbar/gemini_live_config.json';
const server = http.createServer((req, res) => { res.writeHead(404); res.end(); });
const wss = new WebSocketServer({ server, path: '/live' });

wss.on('connection', async client => {
  let session;
  const send = value => client.readyState === WebSocket.OPEN && client.send(JSON.stringify(value));
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (!cfg.api_key) throw new Error('Gemini Live API key missing in local config.');
    const ai = new GoogleGenAI({ apiKey: cfg.api_key, httpOptions: { apiVersion: 'v1beta' } });
    session = await ai.live.connect({
      model: cfg.model || 'gemini-4-live',
      config: { responseModalities: ['AUDIO'], inputAudioTranscription: {}, outputAudioTranscription: {} },
      callbacks: { onmessage: m => {
        const c = m.serverContent;
        if (c?.inputTranscription?.text) send({ type: 'transcript', role: 'user', text: c.inputTranscription.text });
        if (c?.turnComplete) send({ type: 'turnComplete' });
      }, onerror: e => send({ type: 'error', message: e.message || String(e) }) },
    });
    send({ type: 'status', status: 'Connected · Ready' });
    client.on('message', raw => {
      try { const m = JSON.parse(raw); if (m.type === 'audio' && session) session.sendRealtimeInput({ audio: { data: m.data, mimeType: 'audio/pcm;rate=16000' } }); }
      catch (e) { send({ type: 'error', message: e.message || String(e) }); }
    });
  } catch (e) { send({ type: 'error', message: e.message || String(e) }); client.close(); }
  client.on('close', () => { try { session?.close(); } catch {} });
});
server.listen(18766, '127.0.0.1');
