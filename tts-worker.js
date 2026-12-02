// Samantha's voice: Piper neural TTS (fr_FR "siwis", a woman's voice from France), fully on-device.
import * as ort from './engine/ort.wasm.min.mjs';
import { createPiperPhonemize } from './engine/piper_phonemize.js';
const base = new URL('./', self.location.href).href;
let cfg, sess, dataBuf, wasmBuf, ready;
const memo = new Map();
async function get(u) { const r = await fetch(base + u); if (!r.ok) throw new Error(u + ' ' + r.status); return r; }
async function init() {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = base + 'engine/';
  cfg = await (await get('models/fr_FR-siwis-medium.onnx.json')).json();
  const [m, d, w] = await Promise.all(['models/fr_FR-siwis-medium.onnx', 'engine/piper_phonemize.data', 'engine/piper_phonemize.wasm'].map(async u => (await get(u)).arrayBuffer()));
  dataBuf = d; wasmBuf = w;
  sess = await ort.InferenceSession.create(new Uint8Array(m), { executionProviders: ['wasm'] });
}
function phonemize(text) {
  return new Promise((res, rej) => {
    let done = false;
    createPiperPhonemize({
      print: x => { if (done) return; done = true; try { res(JSON.parse(x).phoneme_ids); } catch (e) { rej(e); } },
      printErr: () => {},
      wasmBinary: wasmBuf,
      getPreloadedPackage: () => dataBuf,
      locateFile: u => base + 'engine/' + u,
    }).then(mod => {
      mod.callMain(['-l', cfg.espeak.voice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
      setTimeout(() => { if (!done) rej(new Error('no phonemes')); }, 100);
    }).catch(rej);
  });
}
async function synth(text, rate) {
  const key = rate + '|' + text;
  if (memo.has(key)) return memo.get(key).slice();
  const ids = await phonemize(text);
  const s = cfg.inference;
  const feeds = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids, x => BigInt(x)), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor('float32', Float32Array.from([s.noise_scale, s.length_scale / rate, s.noise_w]), [3]),
  };
  if (cfg.speaker_id_map && Object.keys(cfg.speaker_id_map).length) feeds.sid = new ort.Tensor('int64', BigInt64Array.from([0n]), [1]);
  const out = await sess.run(feeds);
  const pcm = new Float32Array(out.output.data);
  memo.set(key, pcm); if (memo.size > 80) memo.delete(memo.keys().next().value);
  return pcm.slice();
}
self.onmessage = async ({ data: m }) => {
  try {
    ready = ready || init();
    await ready;
    if (m.type === 'init') return self.postMessage({ id: m.id, ok: true });
    const pcm = await synth(m.text, m.rate || 1);
    self.postMessage({ id: m.id, ok: true, pcm, sr: cfg.audio.sample_rate }, [pcm.buffer]);
  } catch (e) { self.postMessage({ id: m.id, ok: false, error: String(e && e.message || e) }); }
};
