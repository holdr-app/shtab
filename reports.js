import { register } from './registry.js';
import * as db from './db.js';
import { esc, dayKey, rub, MONTHS, MONTHS_G, MOODS } from './lib.js';
import { addDays, categories, chartBins, habitsFor, indexDays, mean, months, moodGroups, monthStart, percent, period, report, weekday } from './analytics.js';
import { shell } from './ui.js';
import { workState, loadShift } from './plan.js';

const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const TABS = { overview: 'Итоги', money: 'Деньги', mood: 'Настроение', habits: 'Привычки' };
const fmt = n => rub(n / 100);
const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n));
const score = n => n ? n.toFixed(1).replace('.', ',') : '—';
const monthName = k => MONTHS[+k.slice(5, 7) - 1] + ' ' + k.slice(0, 4);
const date = (k, year = false) => +k.slice(8) + ' ' + MONTHS_G[+k.slice(5, 7) - 1] + (year ? ' ' + k.slice(0, 4) : '');
const short = k => k.slice(8) + '.' + k.slice(5, 7);
const span = (a, b) => a === b ? date(a, true) : date(a, a.slice(0, 4) !== b.slice(0, 4)) + ' – ' + date(b, true);
const pct = n => n === null ? '—' : n + '%';
const delta = (n, old) => !old ? '—' : (n > old ? '+' : '') + percent(n - old, old) + '%';
const bestMood = days => days.reduce((high, d) => Math.max(high, d.mood), 0);
const empty = text => `<div class="card mut">${text}</div>`;
const note = text => `<p class="mut note">${text}</p>`;
const card = (name, body, extra = '') => `<section class="card"><div class="lab">${name}${extra}</div>${body}</section>`;
const action = (act, label) => `<button class="lnk" data-act="${act}">${label} ›</button>`;

function header(state, R) {
  const { kind, a, b, today } = R;
  const dates = kind === 'custom' ? `<form class="date-range">
    <label class="mut">С<input type="date" name="from" required value="${a}" max="${today}" min="1000-01-01"></label>
    <label class="mut">По<input type="date" name="to" required value="${b}" max="${today}" min="1000-01-01"></label>
    <button class="btn" aria-label="Применить даты"><span>ОК</span></button>
    <span role="alert"></span></form>`
    : `<div class="mnav"><button data-act="prev" aria-label="Предыдущий период">‹</button>
      <span>${kind === 'month' ? monthName(a) : span(a, b)}</span>
      <button data-act="next" aria-label="Следующий период" ${b === today ? 'disabled' : ''}>›</button></div>`;
  return `<div class="report-top"><a class="back" href="#${state.back}">‹ ${state.back === 'money' ? 'Финансы' : 'Сегодня'}</a>${action('archive', 'По месяцам')}</div>
    <h1>Аналитика</h1>
    <div class="seg" role="tablist" aria-label="Период">${Object.entries({ week: 'Неделя', month: 'Месяц', custom: 'Свои даты' }).map(([id, name]) =>
      `<button role="tab" data-act="period" data-v="${id}" aria-selected="${kind === id}">${name}</button>`).join('')}</div>
    ${dates}
    <div class="tabs report-tabs">${Object.entries(TABS).map(([id, name]) =>
      `<button data-act="tab" data-v="${id}" aria-pressed="${state.tab === id}">${name}</button>`).join('')}</div>`;
}

function balance(D) {
  const { a, b, pa, pb } = D.range;
  const value = (type, title) => `<div><small>${title}</small><b>${fmt(D[type])}</b>
    ${D.prev.operations ? `<small>${delta(D[type], D.prev[type])}</small>` : ''}</div>`;
  return `<section class="bal report-bal">
    <div class="lab">Доходы − расходы <span>${span(a, b)}</span></div>
    <strong>${signed(D.net)}</strong>
    <div class="two">${value('inc', 'Доходы')}${value('exp', 'Расходы')}</div>
    ${D.prev.operations ? `<div class="compare">По сравнению с ${span(pa, pb)} · итог ${signed(D.prev.net)}</div>` : ''}
  </section>`;
}

function peaks(D) {
  const peak = (type, title) => {
    const list = D.peaks[type];
    if (!list.length) return '';
    return `<div class="peak"><div class="srow"><b>${title}</b><b class="${type}">${fmt(list[0][type])}</b></div>
      <div class="peak-dates">${list.map(d => `<button data-act="day" data-v="${d.key}">${date(d.key, D.range.length > 365)} · ${WD[weekday(d.key)]} ›</button>`).join('')}</div></div>`;
  };
  return D.operations ? card('Рекорды по дням', peak('inc', 'Максимум доходов') + peak('exp', 'Максимум расходов')) : '';
}

function dayList(days) {
  return `<div class="day-list">${[...days].reverse().map(d =>
    `<button class="item" data-act="day" data-v="${d.key}">
      <div><b>${date(d.key, d.key.slice(0, 4) !== dayKey(Date.now()).slice(0, 4))} · ${WD[weekday(d.key)]}</b>
      <small>${[d.mood ? MOODS[d.mood - 1] + ' · ' + d.mood + '/5' : '', d.entries.length ? 'Дневник' : '', d.habits.size ? 'Привычки' : '', d.tasks.length ? 'Задачи' : '', d.lapses.length ? 'Срыв' : ''].filter(Boolean).join(' · ')}</small></div>
      <div class="day-sums">${d.inc ? `<b class="inc">+${fmt(d.inc)}</b>` : ''}${d.exp ? `<b>−${fmt(d.exp)}</b>` : ''}</div><span aria-hidden="true">›</span>
    </button>`).join('')}</div>`;
}

function daily(D, days = D.days) {
  if (!days.length) return '';
  return card('По дням', dayList(days.slice(-7)), days.length > 7 ? action('all-days', 'Все дни · ' + days.length) : '<span class="mut">Открой день ›</span>');
}

function chart(D, mode) {
  const bins = D.bins;
  const money = mode === 'money', mood = mode === 'mood';
  const values = bins.map(x => {
    if (money) return [x.inc, x.exp];
    if (mood) return [mean(x.days.filter(d => d.mood).map(d => d.mood)) || 0];
    return [x.days.reduce((n, d) => n + d.habits.size, 0)];
  });
  const max = mood ? 5 : Math.max(1, ...values.flat());
  const title = money ? 'Движение денег' : mood ? 'Настроение' : 'Отметки привычек';
  const legend = money ? '<div class="mut legend"><span>Доходы</span><span>Расходы</span></div>' : '';
  const label = i => bins.length <= 7 && D.range.length <= 7 ? WD[weekday(bins[i].a)] : short(bins[i].a);
  const cols = bins.map((bin, i) => {
    const [v, w] = values[i];
    const hint = span(bin.a, bin.b) + ' · ' + (money ? 'Доходы ' + fmt(v) + ', расходы ' + fmt(w) : mood ? (v ? score(v) + ' из 5' : 'Нет оценки') : v);
    return `<button data-act="bin" data-v="${i}" title="${hint}" aria-label="${hint}" ${!v && !w ? 'disabled' : ''}>
      ${values[i].map(n => `<i style="height:${n ? Math.max(n / max * 100, 3) : 0}%"></i>`).join('')}
      ${bins.length <= 7 ? `<small>${label(i)}</small>` : ''}</button>`;
  }).join('');
  const axis = bins.length > 7 ? `<div class="qf"><span>${short(D.range.a)}</span><span>${short(bins[Math.floor(bins.length / 2)].a)}</span><span>${short(D.range.b)}</span></div>` : '';
  const caption = D.range.length > 31 ? 'В столбце до ' + (Math.ceil(D.range.length / 24)) + ' дн. ' : '';
  return card(title, `<div class="trend ${bins.length <= 7 ? 'labeled' : ''}">${cols}</div>${axis}` + note(caption + 'Нажми на столбец, чтобы увидеть записи.'), legend);
}

function breakdown(D, type) {
  const list = D.groups[type];
  if (!list.length) return '';
  const rows = list.map((g, i) => `<button class="catrow" data-act="category" data-type="${type}" data-v="${i}">
    <div class="l"><span>${esc(g.name)} <span class="mut">${g.share}%</span></span><b>${fmt(g.amount)} ›</b></div>
    <div class="bar"><i style="width:${Math.max(1, g.share)}%;background:var(--${type === 'inc' ? 'acc' : 'warn'})"></i></div>
    ${g.prev ? `<div class="mut note">${delta(g.amount, g.prev)} к прошлому периоду · было ${fmt(g.prev)}</div>` : ''}
    </button>`).join('');
  return card(type === 'inc' ? 'Источники дохода' : 'Расходы по категориям', rows, '<span class="mut">По датам ›</span>');
}

const rowTitle = r => esc([r.cat, r.sub].filter(Boolean).join(' · '));
const rowAmount = r => `<b class="${r.type}">${r.type === 'inc' ? '+' : '−'}${rub(r.amount)}</b>`;
function topExpenses(D) {
  return D.top.length ? card('Крупнейшие траты', D.top.map(r =>
    `<button class="item" data-act="day" data-v="${dayKey(r.ts)}"><div><b>${rowTitle(r)}</b><small>${date(dayKey(r.ts), true)}</small></div>${rowAmount(r)}</button>`).join('')) : '';
}

function categoryDetail(g, type) {
  const subs = categories(g.rows, 'sub');
  const split = g.rows.some(r => r.sub) ? card('По подкатегориям', subs.map(s =>
    `<div class="srow"><span>${esc(s.name)}</span><b>${fmt(s.amount)}</b></div>`).join('')) : '';
  const byDay = indexDays({ money: g.rows });
  return `<div class="bal report-bal">${type === 'inc' ? 'Получено' : 'Потрачено'}<strong>${fmt(g.amount)}</strong>
    ${g.share}% ${type === 'inc' ? 'доходов' : 'расходов'} · операций ${g.rows.length}</div>${split}
    ${card('По дням', dayList(byDay), '<span class="mut">Весь день ›</span>')}`;
}

function dayDetail(d, D) {
  const status = workState(d.key, D.shift.rule, D.shift.over);
  const mood = d.mood ? MOODS[d.mood - 1] + ' · ' + d.mood + '/5' : 'Без оценки';
  const active = D.H.rows.filter(h => h.start <= d.key);
  const log = active.filter(h => d.habits.has(h.id));
  const stats = [WD[weekday(d.key)], status === null ? '' : status ? 'Рабочий день' : 'Выходной', mood].filter(Boolean).join(' · ');
  const ops = d.rows.map(r => `<div class="srow"><div><b>${rowTitle(r)}</b>
    <small class="mut">${esc([new Date(r.ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }), r.account, r.comment].filter(Boolean).join(' · '))}</small></div>
    ${rowAmount(r)}</div>`).join('');
  const entries = d.entries.map(e => `<p class="insl report-text">${esc(e.text)}${e.photos?.length ? ' · Фото ' + e.photos.length : ''}</p>`).join('');
  return `<div class="mut">${stats}</div>
    ${ops ? `<section class="bal report-bal"><div>Итог дня</div><strong>${signed(d.inc - d.exp)}</strong>
      <div class="two"><div><small>Доходы</small><b>${fmt(d.inc)}</b></div>
      <div><small>Расходы</small><b>${fmt(d.exp)}</b></div></div></section>`
      + card('Операции', ops) : empty('Операций за день нет.')}
    ${entries ? card('Дневник', entries) : ''}
    ${active.length ? card('Привычки', note(log.map(h => esc(h.name)).join(' · ') || 'Нет отметок'), '<span class="mut">' + log.length + ' из ' + active.length + '</span>') : ''}
    ${d.tasks.length ? card('Сделано за день', d.tasks.map(t => `<p class="insl">${esc(t.title)}</p>`).join('')) : ''}
    ${d.lapses.length ? card('Срывы', d.lapses.map(h => `<p class="insl">${esc(h.name)}</p>`).join('')) : ''}`;
}

function links(D) {
  if (!D.moods.length) return '';
  const groups = moodGroups(D.days, D.H).filter(g => g.group.length);
  const rows = groups.map(g => {
    const n = g.group.length;
    return `<button class="mood-row" data-act="mood-days" data-v="${g.label}">
      <span><b>${g.label} из 5</b><small>${n} дн. ›</small></span><span>${fmt(g.inc / n)}</span>
      <span>${fmt(g.exp / n)}</span><span>${pct(g.habits)}</span></button>`;
  }).join('');
  return card('Настроение и финансы', `<div class="mood-row mut"><span>Оценка</span><span>Доход/д.</span><span>Траты/д.</span><span>Привычки</span></div>${rows}`
    + note('Средние за дни с оценкой. Если в такой день нет операций, в расчёт идёт 0 ₽. Последний столбец показывает долю выполненных привычек.')
    + note(groups.length < 2 || groups.some(g => g.group.length < 2) ? 'Пока мало дней для сравнения.' : 'Совпадение в записях само по себе не доказывает связь.'));
}

function insight(D) {
  const lines = [];
  if (D.groups.inc.length) {
    const g = D.groups.inc[0];
    lines.push(`Основной источник дохода — «${g.name}». Получено ${fmt(g.amount)} (${g.share}%).`);
  }
  if (D.groups.exp.length) {
    const g = D.groups.exp[0];
    lines.push(`Больше всего ушло на «${g.name}» — ${fmt(g.amount)} (${g.share}%).`);
  }
  if (D.moods.length) {
    const good = D.moods.filter(d => d.mood >= 4);
    lines.push(`Дней с оценкой 4 или 5 — ${good.length} из ${D.moods.length}.`
      + (good.length && D.operations ? ` Средние траты в такие дни — ${fmt(good.reduce((s, d) => s + d.exp, 0) / good.length)}.` : ''));
  }
  const best = D.H.rows[0];
  if (best?.done) lines.push(`«${best.name}» — ${best.done} из ${best.total} дн. (${best.pct}%).`);
  const lapses = D.days.reduce((n, d) => n + d.lapses.length, 0);
  if (lapses) lines.push(`За период отмечено срывов — ${lapses}.`);
  const current = D.quits.filter(q => dayKey(q.start) <= D.range.b).sort((a, b) => a.start - b.start)[0];
  if (current && D.range.b === D.range.today) lines.push(`Серия «Без ${current.name}» длится ${Math.floor((Date.now() - current.start) / 864e5)} дн.`);
  return lines.length ? card('Что заметно', lines.map(t => `<p class="insl">${esc(t)}</p>`).join('')) : '';
}

function overview(D) {
  const tile = (key, name, value, caption) => `<button class="card tile" data-act="${key}"><span class="lab">${name} ›</span>
      <b class="bigl">${value}</b><small class="mut">${caption}</small></button>`;
  const prev = D.avg && D.prev.avg ? ' · было ' + score(D.prev.avg) : '';
  return balance(D) + `<div class="bento report-tiles">
    ${tile('mood', 'Настроение', D.avg ? score(D.avg) + ' из 5' : '—', D.moods.length + ' дн.' + prev)}
    ${tile('habits', 'Привычки', pct(D.H.pct), D.H.done + ' из ' + D.H.total + ' отметок')}
    ${tile('written', 'Дневник', D.written + ' дн.', 'Записей · ' + D.entries)}
    ${tile('done', 'Задачи', D.tasks, 'выполнено')}</div>`
    + insight(D) + peaks(D) + (D.operations ? action('money', 'Вся финансовая аналитика') : '') + daily(D);
}

function finances(D) {
  if (!D.operations) return empty('За этот период операций нет. Выбери другие даты или добавь запись в разделе «Финансы».');
  const comparison = D.prev.operations ? card('Сравнение периодов',
    [['inc','Доходы'], ['exp','Расходы'], ['net','Итог']].map(([key, title]) =>
      `<div class="srow"><div><b>${title}</b><small class="mut">Было ${fmt(D.prev[key])}</small></div>
       <b>${signed(D[key] - D.prev[key])}</b></div>`).join('')
    + note('Изменение относительно периода ' + span(D.range.pa, D.range.pb) + '.')) : '';
  const avg = card('В среднем за день', `<div class="srow"><span>Доходы</span><b class="inc">${fmt(D.inc / D.range.length)}</b></div>
    <div class="srow"><span>Расходы</span><b>${fmt(D.exp / D.range.length)}</b></div>`, `<span class="mut">${D.range.length} календ. дн.</span>`);
  return balance(D) + chart(D, 'money') + peaks(D) + breakdown(D, 'inc') + breakdown(D, 'exp')
    + daily(D, D.days.filter(d => d.rows.length)) + avg + comparison + links(D) + topExpenses(D);
}

function mood(D) {
  if (!D.moods.length) return empty('За этот период оценок нет. Отметь настроение на экране «Сегодня» или в дневнике.');
  const high = bestMood(D.moods);
  return card('В среднем ' + score(D.avg) + ' из 5', note('Учитывается оценка на экране «Сегодня» или последняя запись дня с настроением.'),
    `<span class="mut">${D.moods.length} из ${D.range.length} дн.</span>`)
    + chart(D, 'mood') + links(D)
    + card('Лучшая оценка · ' + high + '/5', dayList(D.moods.filter(d => d.mood === high).slice(-3)), action('best', 'Все дни'))
    + daily(D, D.moods);
}

function habits(D) {
  const H = D.H;
  if (!H.rows.length) return empty('За этот период нет активных привычек.');
  const rows = H.rows.map(r => `<div class="catrow"><div class="l"><span>${esc(r.name)}</span><span><b>${r.pct}%</b> <span class="mut">${r.done} из ${r.total}</span></span></div>
    <div class="bar"><i style="width:${r.pct}%;background:var(--acc)"></i></div></div>`).join('');
  const weak = H.weak ? note(`Самая низкая доля выполнения — ${WD[H.weak.i]}, ${percent(H.weak.done, H.weak.total)}%.`) : '';
  return card('Выполнено ' + pct(H.pct), rows + weak + note('Период для каждой привычки начинается с создания или первой отметки задним числом.'))
    + (H.done ? chart(D, 'habits') : '') + links(D) + daily(D, D.days.filter(d => d.habits.size));
}
const views = { overview, money: finances, mood, habits };

async function load() {
  const [money, diary, settings, tasks, logs, history, habits, shift, quits] = await Promise.all([
    db.all('money'), db.all('diary'), db.all('settings'), db.all('tasks'), db.all('habitLog'),
    db.all('quitHistory'), db.all('habits'), loadShift(), db.all('quits')
  ]);
  return { index: indexDays({ money, diary, settings, tasks, logs, history }), habits, shift, quits };
}

register('reports', async (host, options = {}) => {
  const state = { kind: 'month', anchor: options.anchor, tab: options.tab || 'overview', back: options.back || 'today' };
  const { index, habits, shift, quits } = await load();
  if (location.hash !== '#reports') return;
  let D;
  function draw() {
    const R = period(state);
    D = report(index, R);
    D.bins = chartBins(D);
    D.H = habitsFor(habits, index, R);
    D.shift = shift;
    D.quits = quits;
    const none = !D.days.length && !D.H.rows.length && !quits.some(q => dayKey(q.start) <= R.b);
    const body = none ? `<div class="empty"><b>За эти даты нет записей</b><p>Попробуй другой период или перенеси данные из прежней версии.</p>
      <a class="btn wide" href="#settings">Импорт данных</a></div>` : views[state.tab](D);
    host.innerHTML = header(state, R) + `<div class="report-body">${body}</div>`;
    const form = host.querySelector('form');
    if (form) {
      form.oninput = () => {
        form.querySelector('[role=alert]').textContent = '';
        host.querySelector('.report-body').hidden = true;
      };
      form.onsubmit = e => {
        e.preventDefault();
        if (readRange(form)) draw();
      };
    }
  }
  function readRange(form) {
    const request = { kind: 'custom', from: form.elements.from.value, to: form.elements.to.value };
    try { period(request); }
    catch (err) { form.querySelector('[role=alert]').textContent = err.message; return false; }
    Object.assign(state, request);
    return true;
  }
  function show(title, body) {
    shell(title, `<div class="report-body">${body}</div>`, click);
  }
  function showDays(title, days) {
    show(title, days.length ? dayList(days) : empty('За эти даты нет записей.'));
  }
  function archive() {
    const rows = months(index, D.range.today).map(m => `<button class="item" data-act="month" data-v="${m.key}">
      <div><b>${monthName(m.key)}</b><small>${m.written} дн. в дневнике · настроение ${score(m.avg)}</small></div>
      <b>${m.operations ? signed(m.net) : '—'} ›</b></button>`).join('');
    show('Итоги по месяцам', rows || empty('Итоги появятся автоматически, когда добавишь записи.'));
  }
  function click(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const { act, v, type } = btn.dataset, R = D.range;
    if (act === 'archive') return archive();
    if (act === 'day') {
      const d = D.days.find(day => day.key === v);
      return show(date(v, true), dayDetail(d, D));
    }
    if (act === 'category') {
      const g = D.groups[type][v];
      return show(g.name, categoryDetail(g, type));
    }
    if (act === 'bin') {
      const bin = D.bins[v];
      if (bin.a === bin.b) return show(date(bin.a, true), dayDetail(bin.days[0], D));
      return showDays(span(bin.a, bin.b), bin.days);
    }
    if (act === 'mood-days') return showDays('Оценка ' + v + ' из 5', moodGroups(D.days, D.H).find(g => g.label === v).group);
    if (act === 'written') return showDays('Дни с записями', D.days.filter(d => d.entries.length));
    if (act === 'done') return showDays('Выполненные задачи', D.days.filter(d => d.tasks.length));
    if (act === 'best') {
      const best = bestMood(D.moods);
      return showDays('Лучшая оценка', D.moods.filter(d => d.mood === best));
    }
    if (act === 'all-days') return showDays(span(R.a, R.b), D.days.filter(d =>
      state.tab === 'money' ? d.rows.length : state.tab === 'mood' ? d.mood : state.tab === 'habits' ? d.habits.size : true));
    if (act === 'month') {
      btn.closest('.sheet').remove();
      Object.assign(state, { kind: 'month', anchor: v, tab: 'overview' });
    }
    if (act === 'tab') {
      if (state.kind === 'custom' && !readRange(host.querySelector('form'))) return;
      state.tab = v;
    }
    if (Object.hasOwn(views, act)) state.tab = act;
    if (act === 'period') Object.assign(state, { kind: v, anchor: null, from: R.a, to: R.b });
    if (act === 'prev') state.anchor = addDays(R.a, -1);
    if (act === 'next' && R.b < R.today) state.anchor = addDays(R.b, 1);
    draw();
    scrollTo(0, 0);
  }
  host.onclick = click;
  host.onchange = null;
  draw();
});
