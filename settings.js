import { register } from './registry.js';
import * as db from './db.js';
import { toast, shell, ask } from './ui.js';
import { dayKey } from './lib.js';
import { parseBackup, STORES, LABELS } from './backup.js';
import { getLock, setPin, clearPin, setAuto } from './lock.js';

let host;
const AUTO = [[0, 'сразу'], [60, 'через 1 минуту'], [300, 'через 5 минут'], [-1, 'только при запуске']];
async function render() {
  const l = await getLock(), last = (await db.get('settings', 'lastBackup'))?.v;
  host.innerHTML = `<a href="#today" class="back" aria-label="Назад">‹ Назад</a><h1>Настройки</h1>
  <div class="card"><div class="lab">Безопасность</div>
    <div class="srow"><div><b>Код-пароль</b><small class="mut">4 цифры при входе</small></div><button class="tgl" data-act="pin" role="switch" aria-checked="${!!l}" aria-label="Код-пароль"><i></i></button></div>
    ${l ? `<div class="srow"><div><b>Автоблокировка</b></div><select data-act="auto" aria-label="Автоблокировка">${AUTO.map(([v, n]) => `<option value="${v}" ${l.auto === v ? 'selected' : ''}>${n}</option>`).join('')}</select></div>` : ''}
    <p class="mut note">Код закрывает вход в приложение, но не шифрует данные на устройстве.</p></div>
  <div class="card"><div class="lab">Данные</div>
    <div class="srow"><div><b>Резервная копия</b><small class="mut">${last ? 'Последняя: ' + new Date(last).toLocaleDateString('ru-RU') : 'Ещё не делалась'}</small></div><button class="btn" data-act="backup">Сохранить</button></div>
    <div class="srow"><div><b>Перенести всё из копии</b><small class="mut">JSON из Dojo или Штаба, включая фото и файлы</small></div><label class="btn">JSON<input type="file" accept=".json,application/json" data-act="restore" hidden></label></div>
    <div class="srow"><div><b>Импорт финансов</b><small class="mut">Доходы и расходы из старого приложения</small></div><label class="btn">CSV<input type="file" accept=".csv,text/csv" data-act="csv" hidden></label></div></div>
  <div class="card"><div class="lab">Хранение</div><p class="mut note" style="margin:0">Данные хранятся в этом браузере на устройстве. Перед сменой адреса или устройства сохрани JSON в старой версии, затем выбери его здесь. Копия не зашифрована. Храни её в надёжном месте.</p></div>`;
}
async function importFile(file, csv) {
  let text = await file.text();
  if (csv && text.includes('\uFFFD')) text = new TextDecoder('windows-1251').decode(await file.arrayBuffer());
  const { data, stats } = parseBackup(text, csv);
  const counts = await db.importAll(data, { csv, preview: true });
  const pin = data.settings?.some(s => s.id === 'lock');
  const sections = STORES.map((s, i) => data[s]?.length
    ? `<div class="srow"><span>${LABELS[i]}</span><b>${data[s].length}</b></div>` : '').join('');
  const skipped = csv && stats.total - data.money.length;
  const check = (id, label) => `<label class="import-option"><input type="checkbox" id="${id}">${label}</label>`;
  const date = data.at && !isNaN(Date.parse(data.at)) ? new Date(data.at).toLocaleDateString('ru-RU') : '';
  if (location.hash !== '#settings') return;
  const panel = shell('Проверка импорта', `
    <div class="card"><div class="lab">${csv ? 'Финансы · CSV' : 'Копия JSON'} ${date}</div>${sections}</div>
    <div class="card"><div class="lab">Новых записей · ${counts.added}</div>
      <p class="insl">Совпадений по идентификатору · ${counts.matched}</p>
      ${skipped ? `<p class="insl danger-t">Пропущено строк · ${skipped}. Из них в другой валюте · ${stats.currency}. Проверь даты, типы и суммы.</p>` : ''}
      <p class="mut note">${csv ? 'Повторные операции пропускаются. Суммы в рублях.' : 'Текущие записи сохранятся. Категории и лимиты объединятся. Код входа учитывается отдельно.'}</p>
      ${counts.matched && !csv ? check('replace', 'Заменить совпадающие записи данными из файла') : ''}
      ${pin ? check('restore-pin', 'Восстановить код входа из копии вместо текущего') : ''}</div>
    <button class="save" data-s="apply">Импортировать</button>
    <button class="ghost" data-s="close">Отмена</button>`, async (e, root) => {
    const apply = e.target.closest('[data-s=apply]');
    if (!apply || apply.disabled) return;
    const replace = !!root.querySelector('#replace:checked');
    const pin = !!root.querySelector('#restore-pin:checked');
    if ((replace || pin) && !await ask('Применить изменения?', {
      text: [replace ? 'Совпадающие записи будут перезаписаны.' : '', pin ? 'При следующем входе понадобится код из копии.' : ''].filter(Boolean).join(' '),
      ok: 'Продолжить'
    })) return;
    apply.disabled = true;
    try {
      const result = await db.importAll(data, { csv, replace, pin });
      root.remove();
      if (location.hash === '#settings') await render();
      toast('Добавлено ' + result.added + (result.updated ? ' · обновлено ' + result.updated : ''), {
        action: () => window.shtab.go('reports'), label: 'Аналитика', ms: 6000
      });
    } catch (err) {
      apply.disabled = false;
      toast(err.name === 'QuotaExceededError' ? 'Не хватило места. Ничего не изменено.' : 'Ошибка импорта. Данные не изменены.');
    }
  });
  panel.addEventListener('input', () => { panel.dataset.dirty = ''; });
}

function pinSheet() {
  let a = '', step = 1;
  const draw = (r, msg = '') => { r.querySelector('.dyn')?.remove(); r.querySelector('.panel').insertAdjacentHTML('beforeend', `<div class="dyn"><div class="mut" role="status">${msg || (step === 1 ? 'Придумай код из 4 цифр' : 'Повтори код')}</div><input id="pn" inputmode="numeric" pattern="[0-9]*" maxlength="4" type="password" autocomplete="off" aria-label="Код" style="text-align:center;font-size:28px;letter-spacing:.5em"><button class="save" data-s="ok">${step === 1 ? 'Дальше' : 'Включить код'}</button></div>`); r.querySelector('#pn').focus(); };
  const r = shell('Код-пароль', '', async (ev, r) => {
    if (!ev.target.closest('[data-s=ok]')) return; const v = r.querySelector('#pn').value;
    if (!/^\d{4}$/.test(v)) return toast('Нужно ровно 4 цифры');
    if (step === 1) { a = v; step = 2; return draw(r); }
    if (v !== a) { step = 1; a = ''; return draw(r, 'Коды не совпали. Попробуй ещё раз'); }
    await setPin(v); r.remove(); render(); toast('Код включён');
  });
  draw(r);
}
register('settings', async el => { host = el; el.onclick = async e => {
  const b = e.target.closest('[data-act]'); if (!b || b.tagName === 'INPUT') return; const a = b.dataset.act;
  if (a === 'pin') { if (await getLock()) { if (await ask('Отключить код-пароль?', { text: 'Приложение будет открываться без кода.', ok: 'Отключить', danger: true })) { await clearPin(); render(); } } else pinSheet(); }
  if (a === 'backup') {
    const blob = new Blob([JSON.stringify(await db.exportAll())], { type: 'application/json' }), u = URL.createObjectURL(blob), l = document.createElement('a');
    l.href = u; l.download = `dojo-${dayKey(Date.now())}.json`; l.click(); setTimeout(() => URL.revokeObjectURL(u), 5000);
    await db.put('settings', { id: 'lastBackup', v: Date.now() }); render();
  }
};
el.onchange = async e => {
  const i = e.target; if (i.dataset.act === 'auto') { await setAuto(+i.value); return; }
  if (i.type !== 'file' || !i.files[0]) return;
  const file = i.files[0];
  i.value = '';
  try { await importFile(file, i.dataset.act === 'csv'); }
  catch (err) { await ask('Файл не импортирован', { text: err.message, ok: 'Понятно' }); }
}; await render(); });
