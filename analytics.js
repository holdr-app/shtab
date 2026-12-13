import { cents, dayKey, moodOf, validDay } from './lib.js';

// Время операции локальное. Для арифметики календарных дат часовой пояс не нужен.
const number = day => Date.parse(day) / 86400000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
export const addDays = (day, n) => iso((number(day) + n) * 86400000);
export const countDays = (a, b) => number(b) - number(a) + 1;
export const weekday = day => (new Date(day).getUTCDay() + 6) % 7;
export const monthStart = (key, offset = 0) => {
  const [y, m] = key.split('-').map(Number);
  return iso(Date.UTC(y, m - 1 + offset, 1));
};
const min = (a, b) => a < b ? a : b;
const max = (a, b) => a > b ? a : b;
export const mean = values => values.length ? values.reduce((s, v) => s + v, 0) / values.length : null;
export const percent = (n, d) => d ? Math.round(100 * n / d) : null;

export function period({ kind, anchor, from, to }, today = dayKey(Date.now())) {
  const k = min(anchor || today, today);
  let a, b, pa, pb;
  if (kind === 'month') {
    a = monthStart(k);
    const end = addDays(monthStart(a, 1), -1);
    b = min(end, today);
    pa = monthStart(a, -1);
    pb = addDays(a, -1);
    if (b < end) pb = min(pb, addDays(pa, countDays(a, b) - 1));
  } else if (kind === 'week') {
    a = addDays(k, -weekday(k));
    b = min(addDays(a, 6), today);
    pa = addDays(a, -7);
    pb = addDays(b, -7);
  } else {
    if (!validDay(from) || !validDay(to)) throw new Error('Укажи обе даты.');
    if (from > to) throw new Error('Дата начала позже даты окончания.');
    if (to > today) throw new Error('Выбери даты не позднее сегодняшней.');
    a = from;
    b = to;
    pa = addDays(a, -countDays(a, b));
    pb = addDays(a, -1);
  }
  return { kind, a, b, pa, pb, length: countDays(a, b), today };
}

function emptyDay(key) {
  return { key, inc: 0, exp: 0, rows: [], entries: [], tasks: [], habits: new Set(), lapses: [], mood: 0 };
}

// Храним только заполненные дни. Календарные пробелы учитываем в знаменателях и графиках.
export function indexDays({ money = [], diary = [], settings = [], tasks = [], logs = [], history = [] }) {
  const days = new Map();
  function get(k) {
    if (!days.has(k)) days.set(k, emptyDay(k));
    return days.get(k);
  }
  for (const r of money) {
    const d = get(dayKey(r.ts));
    d[r.type] += cents(r.amount);
    d.rows.push(r);
  }
  for (const e of diary) get(e.date).entries.push(e);
  for (const s of settings) if (s.id.startsWith('mood-') && s.v) get(s.id.slice(5)).mood = s.v;
  for (const t of tasks) if (t.done && t.doneAt) get(dayKey(t.doneAt)).tasks.push(t);
  for (const l of logs) get(l.date).habits.add(l.habitId);
  for (const h of history) get(dayKey(h.end)).lapses.push(h);
  for (const d of days.values()) {
    d.mood = moodOf(d.entries, d.mood);
    d.rows.sort((a, b) => b.ts - a.ts);
  }
  return [...days.values()].filter(d => validDay(d.key)).sort((a, b) => a.key.localeCompare(b.key));
}

export function totals(days) {
  const moods = days.filter(d => d.mood);
  const sum = name => days.reduce((s, d) => s + d[name], 0);
  const inc = sum('inc'), exp = sum('exp');
  return {
    inc, exp, net: inc - exp, moods, avg: mean(moods.map(d => d.mood)),
    written: days.filter(d => d.entries.length).length,
    entries: days.reduce((s, d) => s + d.entries.length, 0),
    tasks: days.reduce((s, d) => s + d.tasks.length, 0),
    operations: days.reduce((s, d) => s + d.rows.length, 0)
  };
}

export function months(days, today) {
  const byMonth = new Map();
  for (const d of days) {
    if (d.key > today) break;
    const k = monthStart(d.key);
    if (!byMonth.has(k)) byMonth.set(k, []);
    byMonth.get(k).push(d);
  }
  return [...byMonth].reverse().map(([key, group]) => ({ key, ...totals(group) }));
}

export function categories(rows, field = 'cat') {
  const groups = new Map();
  for (const r of rows) {
    const name = r[field] || (field === 'cat' ? 'Прочее' : 'Без подкатегории');
    if (!groups.has(name)) groups.set(name, { name, amount: 0, rows: [] });
    const g = groups.get(name);
    g.amount += cents(r.amount);
    g.rows.push(r);
  }
  return [...groups.values()].sort((a, b) => b.amount - a.amount);
}

export function report(index, range) {
  const between = (a, b) => index.filter(d => d.key >= a && d.key <= b);
  const days = between(range.a, range.b), prev = between(range.pa, range.pb);
  const summary = totals(days), peaks = {}, groups = {};
  const rows = days.flatMap(d => d.rows), previous = prev.flatMap(d => d.rows);
  for (const type of ['inc', 'exp']) {
    const high = days.reduce((m, d) => Math.max(m, d[type]), 0);
    peaks[type] = high ? days.filter(d => d[type] === high) : [];
    const old = new Map(categories(previous.filter(r => r.type === type)).map(g => [g.name, g.amount]));
    groups[type] = categories(rows.filter(r => r.type === type)).map(g => ({
      ...g, prev: old.get(g.name) || 0, share: percent(g.amount, summary[type])
    }));
  }
  const top = rows.filter(r => r.type === 'exp').sort((a, b) => b.amount - a.amount).slice(0, 3);
  return { ...summary, days, range, peaks, groups, top, prev: totals(prev) };
}

// Для больших интервалов объединяем столбцы, но всегда оставляем доступ к каждому дню.
export function chartBins({ days, range }) {
  const step = range.length <= 31 ? 1 : Math.ceil(range.length / 24);
  const bins = Array.from({ length: Math.ceil(range.length / step) }, (_, i) => {
    const a = addDays(range.a, step * i);
    return { a, b: min(addDays(a, step - 1), range.b), days: [], inc: 0, exp: 0 };
  });
  for (const d of days) {
    const bin = bins[Math.floor((number(d.key) - number(range.a)) / step)];
    bin.days.push(d);
    bin.inc += d.inc;
    bin.exp += d.exp;
  }
  return bins;
}

export function habitsFor(habits, index, range) {
  const rows = new Map(habits.map(h => [h.id, {
    ...h, start: h.created ? dayKey(h.created) : range.a, done: 0
  }]));
  const weekdays = Array.from({ length: 7 }, (_, i) => ({ i, done: 0, total: 0 }));
  for (const d of index) {
    for (const id of d.habits) {
      const row = rows.get(id);
      if (!row) continue;
      row.start = min(row.start, d.key);
      if (d.key < range.a || d.key > range.b) continue;
      row.done++;
      weekdays[weekday(d.key)].done++;
    }
  }
  const active = [...rows.values()].filter(r => r.start <= range.b);
  let done = 0, total = 0;
  for (const r of active) {
    const first = max(r.start, range.a);
    r.total = countDays(first, range.b);
    r.pct = percent(r.done, r.total);
    total += r.total;
    done += r.done;
    for (const w of weekdays) {
      const shift = (w.i - weekday(first) + 7) % 7;
      w.total += Math.ceil((r.total - shift) / 7);
    }
  }
  const byDay = weekdays.filter(w => w.total).sort((a, b) => a.done / a.total - b.done / b.total);
  const weak = byDay.length && byDay[0].done / byDay[0].total < byDay.at(-1).done / byDay.at(-1).total ? byDay[0] : null;
  return { rows: active.sort((a, b) => b.pct - a.pct), done, total, pct: percent(done, total), weak };
}

export function moodGroups(days, habits) {
  return [[4, 5], [3, 3], [1, 2]].map(([lo, hi]) => {
    const group = days.filter(d => d.mood >= lo && d.mood <= hi);
    let done = 0, total = 0;
    for (const d of group) for (const h of habits.rows) {
      if (h.start > d.key) continue;
      total++;
      if (d.habits.has(h.id)) done++;
    }
    const t = totals(group);
    return { label: lo === hi ? String(lo) : lo + '–' + hi, group, ...t, habits: percent(done, total) };
  });
}
