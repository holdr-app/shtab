// Классический Worker. Из сети загружаются только четыре статических файла при установке.
// https://huggingface.co/ekhodzitsky/rupunct-small-onnx (RUPunct_small, MIT)
// https://www.npmjs.com/package/onnxruntime-web/v/1.18.0 (Microsoft, MIT)
const runtime = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/';
const model = 'https://huggingface.co/ekhodzitsky/rupunct-small-onnx/resolve/c4a35be7e4a413cdfb08427db75b621b571569c9/';
const files = [
  [runtime + 'ort.wasm.min.js', '90533a3fd7006df7f897c0d63c468996da5c8e430e39964d92ebe586c4996614'],
  [runtime + 'ort-wasm-simd.wasm', 'f533b5f21790563d7556c611c3835ac65848ee326da2689aac54ed7d9cc8c6a4'],
  [model + 'tokenizer.json', '7ca617388c2092a3a84272025c52bbf3c6db0aee225c0351186295c0b5d3ddc6'],
  [model + 'rupunct_small_int8.onnx', 'b105da023474d98aa13ba18953ae67b04b17bd0595034bc06030c17536893933']
];
let session, vocab;
async function verified(bytes, expected) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map(b => b.toString(16).padStart(2, '0')).join('') === expected;
}
async function initialize(install) {
  const cache = await caches.open('dojo-rupunct-1');
  async function asset(i) {
    const [url, digest] = files[i];
    if (install) self.postMessage({ progress: i + 1 });
    const cached = await cache.match(url);
    if (cached) {
      const bytes = await cached.arrayBuffer();
      if (await verified(bytes, digest)) return bytes;
      await cache.delete(url);
    }
    if (!install) throw new Error('missing');
    const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) throw new Error('download');
    const bytes = await res.arrayBuffer();
    if (!await verified(bytes, digest)) throw new Error('checksum');
    await cache.put(url, new Response(bytes));
    return bytes;
  }
  const js = URL.createObjectURL(new Blob([await asset(0)], { type: 'text/javascript' }));
  try { importScripts(js); } finally { URL.revokeObjectURL(js); }
  const wasm = URL.createObjectURL(new Blob([await asset(1)], { type: 'application/wasm' }));
  try {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.simd = true;
    ort.env.wasm.wasmPaths = { 'ort-wasm-simd.wasm': wasm };
    vocab = JSON.parse(new TextDecoder().decode(await asset(2))).model.vocab;
    const weights = new Uint8Array(await asset(3));
    session = await ort.InferenceSession.create(weights, { executionProviders: ['wasm'] });
  } finally { URL.revokeObjectURL(wasm); }
}

// WordPiece для слов из текста диктовки. Первой части соответствует метка всего слова.
function tokenize(word) {
  const lower = word.toLowerCase();
  if (lower.length > 100) return [vocab['[UNK]']];
  const pieces = [];
  for (const token of lower.match(/[\p{L}\p{N}]+|[^\p{L}\p{N}\s]/gu) || []) {
    let pos = 0;
    while (pos < token.length) {
      let end = token.length;
      while (end > pos) {
        const part = (pos ? '##' : '') + token.slice(pos, end);
        if (Object.hasOwn(vocab, part)) {
          pieces.push(vocab[part]);
          break;
        }
        end--;
      }
      if (end === pos || pieces.length > 32) return [vocab['[UNK]']];
      pos = end;
    }
  }
  return pieces.length ? pieces : [vocab['[UNK]']];
}

async function predict(words) {
  const tokens = words.map(tokenize);
  const labels = [];
  // Перекрывающиеся окна дают контекст по обе стороны границы длинной записи.
  while (labels.length < words.length) {
    let start = labels.length, context = 0;
    while (start && labels.length - start < 12 && context + tokens[start - 1].length <= 80) {
      context += tokens[--start].length;
    }
    const ids = [vocab['[CLS]']], positions = [];
    let end = start;
    while (end < tokens.length && ids.length + tokens[end].length < 384) {
      positions.push(ids.length);
      ids.push(...tokens[end++]);
    }
    ids.push(vocab['[SEP]']);
    const tensor = values => new ort.Tensor('int64', BigInt64Array.from(values, BigInt), [1, ids.length]);
    const result = await session.run({
      input_ids: tensor(ids),
      attention_mask: tensor(ids.map(() => 1)),
      token_type_ids: tensor(ids.map(() => 0))
    });
    const logits = result[session.outputNames[0]].data;
    const tail = end === words.length ? end : end - Math.min(12, Math.floor((end - labels.length) / 3));
    if (end <= labels.length) throw new Error('tokens');
    for (let j = labels.length; j < tail; j++) {
      const offset = positions[j - start] * 33;
      let best = 0;
      for (let l = 1; l < 33; l++) if (logits[offset + l] > logits[offset + best]) best = l;
      labels.push(best);
    }
  }
  return labels;
}
self.onmessage = async ({ data }) => {
  try {
    if (!session) await initialize(data.install);
    const result = [];
    for (const words of data.paragraphs) result.push(await predict(words));
    self.postMessage({ result });
  } catch (e) {
    self.postMessage({ error: ['missing', 'checksum', 'download'].includes(e.message) ? e.message : 'unavailable' });
  }
};
