import { validDay, dayKey, parseOldExport, DEFAULT_CATS, mergeCats } from './lib.js';

export const STORES = ['diary', 'notes', 'habits', 'habitLog', 'quits', 'quitHistory', 'tasks', 'shifts', 'money', 'categories', 'vault', 'settings'];
export const LABELS = ['Дневник', 'Заметки', 'Привычки', 'Отметки привычек', 'Серии', 'История серий', 'Задачи', 'Смены', 'Операции', 'Категории', 'Склад', 'Настройки и настроение'];
const str = x => typeof x === 'string';
const obj = x => x && typeof x === 'object' && !Array.isArray(x);
const positive = x => Number.isFinite(x) && x > 0;
const time = x => Number.isFinite(x) && validDay(dayKey(x));
const mood = x => Number.isInteger(x) && x >= 0 && x <= 5;
const photo = x => str(x) && /^data:image\/(?:jpeg|png|webp|gif);base64,[a-z0-9+/]+=*$/i.test(x);
const list = (a, test) => Array.isArray(a) && a.every(test);
const cat = c => obj(c) && str(c.n) && list(c.subs, str);
const validSettings = ({ id, v }) => {
  if (id.startsWith('mood-')) return validDay(id.slice(5)) && mood(v);
  if (id === 'cats') return obj(v) && list(v.inc, cat) && list(v.exp, cat);
  if (id === 'limits') return obj(v) && Object.values(v).every(positive);
  if (id === 'credit') return obj(v) && positive(v.total) && positive(v.pay) && Number.isFinite(v.left) && positive(v.day);
  if (id === 'shift') return obj(v) && validDay(v.anchor) && positive(v.on) && positive(v.off);
  if (id === 'lock') return obj(v) && /^[a-f0-9]{16}$/.test(v.salt) && /^[a-f0-9]{64}$/.test(v.hash) && Number.isFinite(v.auto);
  return v !== undefined;
};
const checks = {
  diary: r => validDay(r.date) && str(r.text) && (r.originalText == null || str(r.originalText))
    && (r.mood == null || mood(r.mood)) && list(r.photos ?? [], photo),
  notes: r => str(r.text) && str(r.title ?? ''),
  money: r => ['inc', 'exp'].includes(r.type) && time(r.ts) && positive(r.amount) && Number.isSafeInteger(Math.round(r.amount * 100)) && str(r.cat),
  habits: r => str(r.name) && (r.created == null || time(r.created)),
  habitLog: r => str(r.habitId) && validDay(r.date),
  tasks: r => str(r.title) && (!r.due || validDay(r.due)) && (!r.doneAt || time(r.doneAt)),
  quits: r => str(r.name) && time(r.start) && positive(r.goal),
  quitHistory: r => str(r.name) && time(r.start) && time(r.end),
  shifts: r => validDay(r.id) && ['work', 'off'].includes(r.status),
  vault: r => ['link', 'film', 'file', 'idea'].includes(r.type) && str(r.note ?? '') && str(r.title ?? '')
    && (!r.thumb || photo(r.thumb)) && (!r.file || (str(r.file) && /^data:[^"'<>\s,]*;base64,[a-z0-9+/]*=*$/i.test(r.file))),
  settings: validSettings
};

export function validateBackup(o) {
  if (!obj(o) || !['shtab', 'dojo'].includes(o.app) || o.v !== 1 || !STORES.some(s => s in o)) {
    throw new Error('Нужна резервная копия Dojo или Штаба версии 1');
  }
  for (const name of STORES) {
    if (!(name in o)) continue;
    const ids = new Set();
    if (!list(o[name], r => {
      if (!obj(r) || !str(r.id) || !r.id || ids.has(r.id)) return false;
      ids.add(r.id);
      return !checks[name] || checks[name](r);
    })) throw new Error('Ошибка в разделе «' + LABELS[STORES.indexOf(name)] + '». Данные не изменены.');
  }
  return o;
}

export function parseBackup(text, csv) {
  if (csv) {
    const stats = {};
    const money = parseOldExport(text, stats);
    if (!money.length) throw new Error('В CSV нет подходящих рублёвых операций');
    return { data: validateBackup({ app: 'shtab', v: 1, money }), stats };
  }
  let data;
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw new Error('Не удалось прочитать JSON. Проверь файл копии.'); }
  return { data: validateBackup(data) };
}

// Решение о совпадениях применяется внутри той же транзакции, что и запись.
export function planImport(data, keys, settings, { replace = false, pin = false, csv = false } = {}) {
  const local = new Map(settings.map(s => [s.id, s.v]));
  const writes = {};
  let added = 0, matched = 0, updated = 0;
  for (const name of STORES) {
    writes[name] = [];
    for (const r of data[name] || []) {
      if (name === 'settings' && r.id === 'lock' && !pin) continue;
      if (keys[name].has(r.id)) {
        matched++;
        if (name === 'settings' && r.id === 'cats') {
          const base = structuredClone(replace ? r.v : local.get('cats'));
          const extra = replace ? local.get('cats') : r.v;
          for (const type of ['inc', 'exp']) for (const c of extra[type]) {
            const found = base[type].find(x => x.n === c.n);
            if (!found) base[type].push(c);
            else found.subs = [...new Set([...found.subs, ...c.subs])];
          }
          writes.settings.push({ id: 'cats', v: base });
          continue;
        }
        if (name === 'settings' && r.id === 'limits') {
          const old = local.get('limits');
          writes.settings.push({ id: 'limits', v: replace ? { ...old, ...r.v } : { ...r.v, ...old } });
          continue;
        }
        if (csv || (!replace && !(name === 'settings' && r.id === 'lock' && pin))) continue;
        updated++;
      } else added++;
      writes[name].push(r);
    }
  }
  if (csv && writes.money.length) {
    const cats = structuredClone(local.get('cats') || DEFAULT_CATS);
    writes.settings.push({ id: 'cats', v: mergeCats(cats, writes.money) });
  }
  return { writes, added, matched, updated };
}
