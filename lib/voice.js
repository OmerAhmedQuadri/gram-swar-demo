// The web call: microphone in, Gemini Live in the middle, voice out.
// To take calls another way, replace this file's job. lib/bot.js and the API stay the same.
import { GoogleGenAI } from '@google/genai';
import { config } from '@/gram.config.js';

export async function api(path, body) {
  const r = await fetch(`/api/${path}`, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') window.location.href = '/login';
  if (!r.ok) throw new Error(data.error ?? 'The server did not answer.');
  return data;
}

// Turns the microphone's sound into the 16 kHz audio the voice service expects.
const MIC_WORKLET = `
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.pos = 0; this.sum = 0; this.n = 0; this.out = new Int16Array(1600); this.i = 0; }
  process([input]) {
    const x = input[0];
    if (!x) return true;
    for (const s of x) {
      this.sum += s; this.n++; this.pos++;
      if (this.pos >= this.step) {
        this.pos -= this.step;
        const v = Math.max(-1, Math.min(1, this.sum / this.n));
        this.out[this.i++] = v * 32767; this.sum = 0; this.n = 0;
        if (this.i === this.out.length) { this.port.postMessage(this.out.slice().buffer); this.i = 0; }
      }
    }
    return true;
  }
}
registerProcessor('mic', Mic);`;

const toBase64 = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
function toSamples(base64) {
  const raw = atob(base64);
  const out = new Float32Array(raw.length >> 1);
  for (let i = 0; i < out.length; i++) {
    const v = raw.charCodeAt(i * 2) | (raw.charCodeAt(i * 2 + 1) << 8);
    out[i] = (v > 32767 ? v - 65536 : v) / 32768;
  }
  return out;
}

export async function startCall({ kind, ticket, language, on }) {
  let mic, ctx, session, recorder, timer, micMeter, botMeter;
  let callId, muted = false, over = false, finishing = false, sawAudio = false;
  const lines = [];
  let userLine = null, botLine = null;
  const playing = new Set();
  let playAt = 0;
  const chunks = [];

  const show = () => on.lines(lines.map((l) => ({ ...l })));

  async function end(message) {
    if (over) return;
    over = true;
    clearTimeout(timer);
    for (const s of playing) s.stop();
    try { session?.close(); } catch {}
    let recording;
    if (recorder?.state === 'recording') {
      await new Promise((done) => { recorder.onstop = done; recorder.stop(); });
      if (chunks.length) recording = new Blob(chunks, { type: recorder.mimeType });
      if (recording) { on.recording(recording); on.saved('saving'); }
    }
    mic?.getTracks().forEach((t) => t.stop());
    ctx?.close().catch(() => {});
    if (callId) await api(`calls/${callId}/end`, { transcript: lines }).catch(() => {});
    on.end(message ?? null);
    if (callId && recording) await keep(recording).then(() => on.saved('saved'), () => on.saved('failed'));
  }

  // Sends the recording to the dashboard. Tries again once, because phone internet can drop.
  async function keep(recording, tries = 2) {
    const r = await fetch(`/api/calls/${callId}/recording`, { method: 'POST', headers: { 'content-type': recording.type }, body: recording }).catch(() => null);
    if (r?.ok) return;
    if (tries < 2) throw new Error('Not saved');
    await new Promise((done) => setTimeout(done, 2000));
    await keep(recording, tries - 1);
  }

  function hear(kindOfLine, text) {
    if (!text) return;
    if (kindOfLine === 'bot') {
      if (!botLine) lines.push((botLine = { who: 'bot', text: '' }));
      botLine.text += text;
      userLine = null;
    } else {
      if (!userLine) {
        userLine = { who: 'caller', text: '' };
        // Their words can arrive just after the reply has begun. Keep the real order.
        if (botLine) lines.splice(lines.indexOf(botLine), 0, userLine);
        else lines.push(userLine);
      }
      userLine.text += text;
    }
    show();
  }

  function play(base64) {
    const samples = toSamples(base64);
    if (!samples.length) return;
    sawAudio = true;
    const buffer = ctx.createBuffer(1, samples.length, 24000);
    buffer.copyToChannel(samples, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(speaker);
    playAt = Math.max(playAt, ctx.currentTime + 0.05);
    source.start(playAt);
    playAt += buffer.duration;
    playing.add(source);
    on.speaking(true);
    source.onended = () => {
      playing.delete(source);
      if (!playing.size) on.speaking(false);
      if (!playing.size && finishing) end();
    };
  }

  function stopTalking() {
    for (const s of playing) { s.onended = null; s.stop(); }
    playing.clear();
    playAt = 0;
    botLine = null;
    on.speaking(false);
  }

  async function useTools(calls) {
    const replies = [];
    for (const c of calls) {
      let response;
      try { response = await api('bot', { call: callId, tool: c.name, args: c.args }); }
      catch { response = { status: 'error', message: 'The system is busy. Ask the caller to wait a moment, then try once more.' }; }
      if (over) return;
      on.tool(c.name, response);
      replies.push({ id: c.id, name: c.name, response });
      if (c.name === 'end_call') {
        finishing = true;
        setTimeout(() => { if (!playing.size) end(); }, 1500);
      }
    }
    session.sendToolResponse({ functionResponses: replies });
  }

  function receive(m) {
    if (over) return;
    if (m.toolCall?.functionCalls?.length) useTools(m.toolCall.functionCalls);
    const s = m.serverContent;
    if (!s) return;
    if (s.interrupted) stopTalking();
    hear('caller', s.inputTranscription?.text);
    hear('bot', s.outputTranscription?.text);
    for (const part of s.modelTurn?.parts ?? []) if (part.inlineData?.data) play(part.inlineData.data);
    if (s.turnComplete) { botLine = null; userLine = null; }
  }

  const wave = new Float32Array(1024);
  function loudness(meter) {
    if (!meter || over) return 0;
    meter.fftSize = wave.length;
    meter.getFloatTimeDomainData(wave);
    return Math.sqrt(wave.reduce((sum, v) => sum + v * v, 0) / wave.length);
  }

  let speaker;
  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch(() => {
      throw new Error('Allow the microphone for this page, then call again.');
    });
    ctx = new AudioContext();
    await ctx.resume();
    speaker = ctx.createGain();
    speaker.connect(ctx.destination);
    speaker.connect((botMeter = ctx.createAnalyser()));

    const setup = await api('voice/start', { kind, ticket, language });
    callId = setup.call;

    const ai = new GoogleGenAI({ apiKey: setup.token, httpOptions: { apiVersion: setup.apiVersion, baseUrl: setup.baseUrl } });
    let opened = false;
    session = await ai.live.connect({
      model: setup.model,
      config: setup.config,
      callbacks: {
        onopen() { opened = true; },
        onmessage: receive,
        onerror() {},
        onclose(e) {
          if (finishing) return end();
          end(sawAudio ? 'The call dropped. Call again to continue.' : `The voice service closed the call${e?.reason ? `: ${e.reason}` : '.'}`);
        },
      },
    });
    if (over || !opened) return { hangUp: () => end(), mute: () => {} };

    const url = URL.createObjectURL(new Blob([MIC_WORKLET], { type: 'text/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const source = ctx.createMediaStreamSource(mic);
    const node = new AudioWorkletNode(ctx, 'mic', { numberOfOutputs: 0 });
    node.port.onmessage = ({ data }) => {
      if (over) return;
      session.sendRealtimeInput({ audio: { data: toBase64(muted ? new ArrayBuffer(data.byteLength) : data), mimeType: 'audio/pcm;rate=16000' } });
    };
    source.connect(node);
    source.connect((micMeter = ctx.createAnalyser()));

    // Both voices together, for the dashboard and the demo video. Speech stays clear at this small size.
    const both = ctx.createMediaStreamDestination();
    source.connect(both);
    speaker.connect(both);
    recorder = new MediaRecorder(both.stream, { audioBitsPerSecond: 32_000 });
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.start(1000);

    session.sendClientContent({ turns: [{ role: 'user', parts: [{ text: 'The call has just connected. Begin now.' }] }], turnComplete: true });
    timer = setTimeout(() => end('The call reached its time limit.'), config.call.maxMinutes * 60_000);
    on.live();
  } catch (e) {
    console.error(e);
    await end(e.message || 'The call could not start.');
  }
  return {
    hangUp: () => end(),
    levels: () => ({ caller: loudness(micMeter), bot: loudness(botMeter) }),
    mute(v) { muted = v; mic?.getAudioTracks().forEach((t) => (t.enabled = !v)); },
  };
}
