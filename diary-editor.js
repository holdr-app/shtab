import * as db from './db.js';
import { esc } from './lib.js';
import { shell, toast, ask } from './ui.js';
import { proofread, validPairs } from './proofread.js';

// Признак установки относится к устройству. Сама модель не входит в копию дневника.
const cacheKey = 'dojo-rupunct-1';
let worker, releaseTimer, pending = Promise.resolve();
function release() {
  worker?.terminate();
  worker = null;
  clearTimeout(releaseTimer);
}
function run(paragraphs, install = false, progress) {
  // Закрытие редактора не должно передавать результат другой записи.
  const job = pending.then(() => requestPrediction(paragraphs, install, progress));
  pending = job.catch(() => {});
  return job;
}
function requestPrediction(paragraphs, install, progress) {
  clearTimeout(releaseTimer);
  return new Promise((resolve, reject) => {
    worker ||= new Worker(new URL('./punct-worker.js', import.meta.url));
    const timer = setTimeout(() => fail('timeout'), install ? 120000 : 15000);
    function fail(reason) {
      clearTimeout(timer);
      release();
      reject(new Error(reason));
    }
    worker.onerror = () => fail('unavailable');
    worker.onmessage = ({ data }) => {
      if (data.progress) return progress?.(data.progress);
      if (data.error) return fail(data.error);
      clearTimeout(timer);
      worker.onmessage = worker.onerror = null;
      releaseTimer = setTimeout(release, 120000);
      resolve(data.result);
    };
    worker.postMessage({ paragraphs, install });
  });
}

let installing = false;
function installed() {
  try { return localStorage.getItem(cacheKey) === 'ready'; }
  catch { return false; }
}

function dictionary(pairs, save) {
  const panel = shell('Мои замены', `
    <p class="mut note">Если диктовка путает имя или фразу, укажи замену один раз. Она будет применяться к целым словам при следующей правке.</p>
    <label class="mut">Как слышит телефон<input id="heard" maxlength="80" placeholder="Например, до джо" autocapitalize="off" autocorrect="off"></label>
    <label class="mut">Как нужно писать<input id="written" maxlength="80" placeholder="Dojo" autocapitalize="off" autocorrect="off"></label>
    <button class="save" data-s="add">Добавить замену</button>
    <div class="word-list"></div>`, async (ev, sheet) => {
    const b = ev.target.closest('[data-s]');
    if (!b) return;
    if (b.dataset.s === 'add') {
      const key = heard.value.trim().replace(/\s+/g,' '), value = written.value.trim();
      if (!key || !value || key === value) return toast('Укажи два разных варианта');
      const i = pairs.findIndex(([k]) => k.toLowerCase() === key.toLowerCase());
      if (i < 0 && pairs.length >= 100) return toast('В словаре уже 100 замен');
      pairs[i < 0 ? pairs.length : i] = [key,value];
      heard.value = written.value = '';
      sheet.dataset.dirty = '';
    } else if (b.dataset.s === 'remove') {
      pairs.splice(+b.dataset.i, 1);
    } else return;
    await save();
    draw();
  });
  const heard = panel.querySelector('#heard'), written = panel.querySelector('#written');
  panel.classList.add('proof-dict');
  const draw = () => {
    panel.querySelector('.word-list').innerHTML = pairs.map(([key,value],i) =>
      `<div class="srow"><span>${esc(key)} → <b>${esc(value)}</b></span><button class="lnk" data-s="remove" data-i="${i}" aria-label="Убрать замену ${esc(key)}">Убрать</button></div>`).join('');
  };
  draw();
}

export function editor(sheet, entry) {
  const field = sheet.querySelector('#tx');
  const toolbar = sheet.querySelector('.proof-tools');
  const saveButton = sheet.querySelector('[data-s=save]');
  const initial = entry?.text || '';
  let original = typeof entry?.originalText === 'string' ? entry.originalText : '';
  let skip = initial, auto = true, pairs = [], busy = false, status = '';
  const ready = db.get('settings','proofing').then(record => {
    auto = record?.v?.auto !== false;
    pairs = validPairs(record?.v?.pairs);
    draw();
  });
  async function saveOptions() {
    await db.put('settings', { id: 'proofing', v: { auto, pairs } });
    draw();
  }
  function draw() {
    const smart = installed();
    toolbar.innerHTML = `
      <div class="proof-switch"><span>Автоправка при сохранении</span>
        <button class="tgl" data-proof="auto" role="switch" aria-checked="${auto}" aria-label="Автоправка при сохранении" ${busy ? 'disabled' : ''}><i></i></button></div>
      <div class="proof-line">
        <button class="lnk" data-proof="now" ${busy ? 'disabled' : ''}>Исправить сейчас</button>
        ${original ? '<button class="lnk" data-proof="undo">Вернуть исходный текст</button>' : ''}
        <button class="lnk" data-proof="dict">Мои замены${pairs.length ? ' · ' + pairs.length : ''}</button>
      </div>
      <div class="proof-line"><span class="mut" role="status">${esc(status || (smart ? 'Пунктуация по смыслу · на устройстве' : 'Базовая правка · на устройстве'))}</span>
      ${smart ? '' : `<button class="lnk" data-proof="install" ${installing || busy ? 'disabled' : ''}>${installing ? 'Загрузка…' : 'По смыслу · 42 МБ'}</button>`}</div>`;
    saveButton.disabled = busy;
  }
  async function install() {
    if (installing || !await ask('Пунктуация по смыслу', {
      text: 'Dojo загрузит около 42 МБ с Hugging Face и jsDelivr. Модель будет работать на устройстве без отправки записей. После загрузки нажми «Исправить сейчас» или сохрани запись с автоправкой.',
      ok: 'Загрузить'
    })) return;
    installing = true;
    try {
      status = 'Подготовка…';
      draw();
      await run([], true, count => { status = 'Загрузка · ' + count + ' из 4'; draw(); });
      localStorage.setItem(cacheKey, 'ready');
      status = 'Модель готова · на устройстве';
    } catch (e) {
      status = e.message === 'checksum' ? 'Проверка файлов не пройдена' : 'Не удалось загрузить модель. Доступна базовая правка.';
    } finally { installing = false; draw(); }
  }

  async function correct(manual) {
    await ready;
    const source = field.value;
    if (!source.trim()) {
      if (manual) toast('Сначала введи текст');
      return true;
    }
    if (!manual && (!auto || source === skip)) return true;
    if (busy) return false;
    busy = true;
    status = 'Исправляю…';
    draw();
    let result, fallback = false;
    try {
      result = await proofread(source, pairs, installed() ? run : null);
    } catch (err) {
      if (err.message === 'missing') localStorage.removeItem(cacheKey);
      result = await proofread(source, pairs);
      fallback = true;
    } finally {
      busy = false;
      status = '';
      draw();
    }
    // Не затираем новый ввод, если клавиатура успела дополнить диктовку.
    if (!sheet.isConnected || source !== field.value) {
      if (sheet.isConnected) toast('Текст изменился. Повтори правку.');
      return false;
    }
    if (result !== source) {
      original = source;
      field.value = result;
      sheet.dataset.dirty = '1';
    }
    skip = result;
    status = fallback ? 'Модель недоступна · базовая правка' : result === source ? 'Без изменений' : 'Текст исправлен';
    draw();
    if (fallback && !manual) toast('Применена базовая правка');
    return true;
  }
  field.addEventListener('input', () => {
    if (original && field.value !== skip) {
      original = '';
      draw();
    }
    if (status && !busy && !installing) { status = ''; draw(); }
  });
  toolbar.onclick = async e => {
    const b = e.target.closest('[data-proof]');
    if (!b || busy) return;
    await ready;
    switch (b.dataset.proof) {
      case 'auto': auto = !auto; await saveOptions(); break;
      case 'now': await correct(true); break;
      case 'dict': dictionary(pairs, saveOptions); break;
      case 'install': await install(); break;
      case 'undo':
        if (field.value !== skip && !await ask('Вернуть исходный текст?', { text: 'Изменения после правки будут отменены.', ok: 'Вернуть' })) return;
        skip = field.value = original;
        original = '';
        status = 'Исходный текст возвращён';
        sheet.dataset.dirty = '1';
        draw();
        break;
    }
  };
  return async () => {
    if (!await correct(false)) return null;
    const text = field.value.trim();
    return original && text && text !== original.trim() ? { text, originalText: original } : { text };
  };
}
