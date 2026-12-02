// Samantha's ears: Whisper (base) speech recognition, fully on-device.
import { pipeline, env } from './engine/transformers.min.js';
const base = new URL('./', self.location.href).href;
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = new URL('./models/', self.location.href).pathname; // a path, not a URL: the library only reads local files from paths
env.useBrowserCache = false;
env.backends.onnx.wasm.wasmPaths = { mjs: base + 'engine/ort-wasm-simd-threaded.mjs', wasm: base + 'engine/ort-wasm-simd-threaded.wasm' };
env.backends.onnx.wasm.numThreads = 1;
let asr;
const init = () => asr || (asr = pipeline('automatic-speech-recognition', 'whisper-base', { device: 'wasm', dtype: 'q8' }));
self.onmessage = async ({ data: m }) => {
  try {
    const p = await init();
    if (m.type === 'init') return self.postMessage({ id: m.id, ok: true });
    const r = await p(m.audio, { language: 'french', task: 'transcribe' });
    self.postMessage({ id: m.id, ok: true, text: String(r.text || '').trim() });
  } catch (e) { asr = null; self.postMessage({ id: m.id, ok: false, error: String(e && e.message || e) }); }
};
