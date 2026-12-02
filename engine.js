// Samantha's on-device engine: download once, then voice (Piper) and ears (Whisper) run offline.
export const CACHE = 'samantha-assets-v1';
const abs = u => new URL(u, location.href).href;
const TYPES = { wasm: 'application/wasm', mjs: 'text/javascript', js: 'text/javascript', json: 'application/json' };
let assets = null, tts = null, stt = null, ctx = null, seq = 0, current = null, playToken = 0;
const pending = new Map();

export const engine = {
  state: 'unknown', // unknown | unsupported | missing | downloading | loading | ready | error
  error: '',
  onchange: () => {},
  set(s, e = '') { this.state = s; this.error = e; this.onchange(s); },
  get ready() { return this.state === 'ready'; },
};

async function list() {
  if (!assets) assets = await (await fetch(abs('assets.json'))).json();
  return assets;
}
export const totalMB = async () => Math.round((await list()).reduce((a, x) => a + x.n, 0) / 1e6);

export async function check() {
  if (!('caches' in self) || !('Worker' in self) || !self.WebAssembly) return engine.set('unsupported');
  try {
    const c = await caches.open(CACHE);
    for (const a of await list()) if (!(await c.match(abs(a.u)))) return engine.set('missing');
    engine.set('loading'); start();
  } catch (e) { engine.set('missing'); }
}

export async function download(onProgress) {
  engine.set('downloading');
  try {
    try { await navigator.storage?.persist?.(); } catch (e) {}
    const c = await caches.open(CACHE), all = await list();
    const total = all.reduce((a, x) => a + x.n, 0);
    let done = 0;
    for (const a of all) {
      const url = abs(a.u);
      if (await c.match(url)) { done += a.n; onProgress(done, total); continue; }
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) throw new Error('Could not download ' + a.u);
      const reader = r.body.getReader(), parts = [];
      for (;;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        parts.push(value); done += value.length; onProgress(done, total);
      }
      const ext = a.u.split('.').pop();
      await c.put(url, new Response(new Blob(parts), { headers: { 'Content-Type': TYPES[ext] || 'application/octet-stream' } }));
    }
    engine.set('loading'); start();
  } catch (e) { engine.set('missing', e.message || String(e)); throw e; }
}

function call(w, msg, transfer) {
  return new Promise((res, rej) => {
    const id = ++seq; pending.set(id, { res, rej });
    w.postMessage({ ...msg, id }, transfer || []);
  });
}
function wire(w) {
  w.onmessage = ({ data }) => { const p = pending.get(data.id); if (!p) return; pending.delete(data.id); data.ok ? p.res(data) : p.rej(new Error(data.error)); };
  w.onerror = e => { engine.set('error', e.message || 'engine crashed'); };
  return w;
}
function start() {
  if (tts) return;
  tts = wire(new Worker(abs('tts-worker.js'), { type: 'module' }));
  stt = wire(new Worker(abs('stt-worker.js'), { type: 'module' }));
  Promise.all([call(tts, { type: 'init' }), call(stt, { type: 'init' })])
    .then(() => engine.set('ready'))
    .catch(e => engine.set('error', e.message));
}

export function audio() {
  if (!ctx) { const C = self.AudioContext || self.webkitAudioContext; ctx = new C(); }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

export async function synth(text, rate = 1) { return call(tts, { type: 'synth', text, rate }); }

// Speak sentence by sentence: the next one is generated while the current one plays.
export async function speak(text, rate = 1) {
  stop();
  const token = ++playToken;
  const parts = (String(text).match(/[^.!?…]+[.!?…]*/g) || [text]).map(s => s.trim()).filter(Boolean);
  let next = synth(parts[0], rate);
  for (let i = 0; i < parts.length; i++) {
    const r = await next;
    if (token !== playToken) return;
    if (i + 1 < parts.length) next = synth(parts[i + 1], rate);
    await play(r.pcm, r.sr, token);
    if (token !== playToken) return;
  }
}
function play(pcm, sr, token) {
  return new Promise(res => {
    const c = audio(), b = c.createBuffer(1, pcm.length, sr);
    b.getChannelData(0).set(pcm);
    const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination);
    s.onended = () => { if (current === s) current = null; res(); };
    current = s; s.start();
    if (token !== playToken) { try { s.stop(); } catch (e) {} }
  });
}
export function stop() { playToken++; if (current) { try { current.stop(); } catch (e) {} current = null; } }

export async function transcribe(f32) {
  const r = await call(stt, { type: 'stt', audio: f32 }, [f32.buffer]);
  return r.text;
}

// Turn any recording into 16 kHz mono for Whisper.
export async function to16k(blob) {
  const c = audio();
  const buf = await new Promise((res, rej) => blob.arrayBuffer().then(ab => c.decodeAudioData(ab, res, rej), rej));
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(buf.duration * 16000)), 16000);
  const s = off.createBufferSource(); s.buffer = buf; s.connect(off.destination); s.start();
  const out = await off.startRendering();
  return new Float32Array(out.getChannelData(0));
}
