// Чистые функции: разбор CSV из старого приложения, форматирование, даты.
const rubles = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const fractional = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const rub = n => (cents(n) % 100 ? fractional : rubles).format(n).replace(/ | /g, ' ') + ' ₽';
export const cents = n => Math.round(n * 100);
export const sumMoney = rows => rows.reduce((s, r) => s + cents(r.amount), 0) / 100;
export function parseAmount(raw) {
  const s = String(raw).replace(/\s/g, '').replace(',', '.');
  if (!/^(?:\d+\.?\d{0,2}|\.\d{1,2})$/.test(s) || !Number.isSafeInteger(cents(+s))) return 0;
  return +s;
}
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const pad = n => String(n).padStart(2, '0');
export const dayKey = ts => { const d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
export const validDay = k => typeof k === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(k)
  && Number.isFinite(Date.parse(k)) && new Date(k).toISOString().slice(0, 10) === k;
export const MOODS = ['Плохо', 'Так себе', 'Нормально', 'Хорошо', 'Отлично'];
// Одна оценка в день. Ручная отметка важнее последней записи с настроением.
export function moodOf(entries, manual) {
  if (manual >= 1 && manual <= 5) return manual;
  let latest;
  for (const e of entries) if (e.mood && (!latest || e.ts >= latest.ts)) latest = e;
  return latest?.mood || 0;
}
export const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
export const MONTHS_G = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

// Разбор CSV с разделителем «;» и кавычками. Возвращает массив строк-массивов.
export function parseCsvRows(text) {
  text = text.replace(/^﻿/, '');
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ';') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
    else cur += c;
  }
  if (q) throw new Error('В CSV не закрыты кавычки');
  row.push(cur); if (row.some(x => x !== '')) rows.push(row);
  return rows;
}

// Формат старого приложения: Дата;Время;Тип;Счет;Категория;Подкатегория;Сумма 1;Валюта 1;Сумма 2;Валюта 2;Комментарий
export function parseOldExport(text, stats = {}) {
  const rows = parseCsvRows(text);
  const head = (rows.shift() || []).map(s => s.trim());
  stats.total = rows.length;
  stats.currency = 0;
  if (head[0] !== 'Дата' || head[2] !== 'Тип' || head[6] !== 'Сумма 1') throw new Error('Не похоже на выгрузку старого приложения');
  const out = [], seen = Object.create(null);
  for (const r of rows) {
    if (r.length < 7) continue;
    const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(r[0].trim()); if (!m) continue;
    const time = r[1].trim() || '12:00';
    const t = /^(\d{1,2}):(\d{2})(?::[0-5]\d)?$/.exec(time);
    if (!t || +t[1] > 23 || +t[2] > 59 || !validDay(m[3] + '-' + pad(m[2]) + '-' + pad(m[1]))) continue;
    const currency = r[7]?.trim();
    if (currency && !/^(?:rub|rur|₽|руб(?:\.|ль|ли|лей)?|р\.?)$/i.test(currency)) { stats.currency++; continue; }
    const amount = parseAmount(r[6]);
    const type = r[2].trim() === 'Доход' ? 'inc' : r[2].trim() === 'Расход' ? 'exp' : null;
    if (!type || !isFinite(amount) || amount <= 0) continue;
    const ts = new Date(+m[3], +m[2] - 1, +m[1], +t[1], +t[2]).getTime();
    const cat = r[4].trim() || 'Прочее', sub = (r[5] || '').trim(), account = (r[3] || '').trim() || 'Карта', comment = (r[10] || '').trim();
    // стабильный id: повторный импорт не создаёт дублей
    const key = [ts, type, amount, cat, sub, account, comment].join('|'); seen[key] = (seen[key] || 0) + 1;
    out.push({ id: 'imp-' + key + '#' + seen[key], type, amount, cat, sub, account, comment, ts });
  }
  return out;
}

export const DEFAULT_CATS = {
  exp: [
    { n: 'Продукты', subs: [] }, { n: 'Еда', subs: ['Буфет', 'Шаверма', 'Доставка', 'Мак', 'KFC'] }, { n: 'Такси', subs: [] },
    { n: 'Развлечения', subs: ['Кальян', 'Футбол', 'Свидания'] }, { n: 'Подписки', subs: [] }, { n: 'Университет', subs: [] },
    { n: 'Бытовое', subs: [] }, { n: 'Спортпит', subs: [] }, { n: 'Красота', subs: [] }, { n: 'Квартира', subs: [] },
    { n: 'Рассрочка/кредит', subs: [] }, { n: 'Спорт', subs: [] }, { n: 'Одежда', subs: [] }, { n: 'Налог', subs: [] },
    { n: 'Здоровье', subs: [] }, { n: 'Транспорт', subs: [] }
  ],
  inc: [{ n: 'Репетиторство', subs: [] }, { n: 'СММ', subs: [] }, { n: 'Папа', subs: [] }, { n: 'Мама', subs: [] }]
};
// Добавляет в справочник категории и подкатегории, встреченные в записях.
export function mergeCats(cats, recs) {
  for (const r of recs) {
    const list = cats[r.type], c = list.find(x => x.n === r.cat) || (list.push({ n: r.cat, subs: [] }), list[list.length - 1]);
    if (r.sub && !c.subs.includes(r.sub)) c.subs.push(r.sub);
  }
  return cats;
}
