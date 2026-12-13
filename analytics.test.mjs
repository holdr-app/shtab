import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { addDays, chartBins, habitsFor, indexDays, months, moodGroups, period, report } from './analytics.js';
import { dayKey, parseAmount, parseOldExport, rub } from './lib.js';
import { parseBackup, validateBackup, planImport, STORES } from './backup.js';

const at = (date, time = '12:00') => new Date(date + 'T' + time).getTime();
const today = '2026-03-13';
const range = (from, to) => period({ kind: 'custom', from, to }, today);
const op = (date, type, amount, cat, time) => ({ ts: at(date, time), type, amount, cat });
const keys = () => Object.fromEntries(STORES.map(name => [name, new Set()]));

test('незавершённый месяц и календарный месяц в високосном году', () => {
  assert.deepEqual(period({ kind: 'month' }, today), {
    a: '2026-03-01', b: today, pa: '2026-02-01', pb: '2026-02-13', length: 13, kind: 'month', today
  });
  const leap = period({ kind: 'month', anchor: '2024-02-17' }, today);
  assert.deepEqual([leap.a, leap.b, leap.pa, leap.pb, leap.length], ['2024-02-01', '2024-02-29', '2024-01-01', '2024-01-31', 29]);
  assert.equal(period({ kind: 'month' }, '2026-03-30').pb, '2026-02-28');
  assert.equal(period({ kind: 'month' }, '2026-01-01').pa, '2025-12-01');
});

test('неделя начинается в понедельник, сравнение до того же дня', () => {
  const R = period({ kind: 'week' }, '2026-01-01');
  assert.deepEqual([R.a, R.b, R.pa, R.pb], ['2025-12-29', '2026-01-01', '2025-12-22', '2025-12-25']);
  assert.equal(addDays('2026-03-08', 1), '2026-03-09');
  assert.equal(range('2026-03-07','2026-03-09').length, 3);
});

test('отклоняем неправильные, обратные и будущие даты', () => {
  for (const [a,b] of [['',today],['2026-02-29',today],[today,'2026-03-12'],[today,'2026-03-14']])
    assert.throws(() => range(a,b));
});

test('даты включительны, применяются местное время и целые копейки', () => {
  const days = indexDays({ money: [
    op('2026-03-12','inc',5,'Работа','23:59'), op(today,'inc',0.10,'Работа','00:00'),
    op(today,'inc',0.20,'Работа','23:59'), op(today,'exp',0.29,'Такси'),
    op('2026-03-14','exp',1000,'Такси','00:00')
  ] });
  const D = report(days, range(today,today));
  assert.deepEqual([D.inc,D.exp,D.net,D.prev.inc,D.operations], [30,29,1,500,3]);
  assert.equal(D.groups.inc[0].prev, 500);
  assert.equal(rub(D.net/100), '0,01 ₽');
  assert.equal(parseAmount('1 203,50'),1203.5);
  for (const n of ['10руб','Infinity','1,234','-1']) assert.equal(parseAmount(n),0);
});

test('пиковые суммы за день, равенство, источники и подкатегории', () => {
  const days = indexDays({money:[
    op('2026-03-01','inc',5,'А'), op('2026-03-01','inc',7,'Б'), op('2026-03-02','inc',12,'А'),
    op(today,'inc',11,'Б'), op('2026-03-01','exp',10,'А'), op('2026-03-01','exp',15,'А'),
    op(today,'exp',24,'Б')
  ]});
  const D = report(days,range('2026-03-01',today));
  assert.deepEqual(D.peaks.inc.map(d=>d.key),['2026-03-01','2026-03-02']);
  assert.equal(D.peaks.exp[0].exp,2500);
  assert.equal(D.top[0].amount,24);
  assert.deepEqual(D.groups.inc.map(g=>[g.name,g.amount]),[['Б',1800],['А',1700]]);
  assert.equal(D.groups.exp[0].amount,2500);
});

test('длинный период сохраняет каждую операцию, пустые дни без ложных пиков', () => {
  const index = indexDays({money:[op(today,'inc',1,'А'),op('2024-02-29','inc',4,'Б')]});
  const D = report(index,range('2024-01-01',today));
  const bins = chartBins(D);
  assert.ok(bins.length<=31);
  assert.equal(bins.reduce((s,b)=>s+b.inc,0),D.inc);
  assert.equal(bins.at(-1).b,today);
  assert.equal(D.peaks.exp.length,0);
  const empty = report([],range(today,today));
  assert.equal(empty.avg,null);
  assert.equal(empty.peaks.inc.length,0);
  assert.equal(empty.net,0);
});

test('одна оценка в день, приоритет ручной, средние без пропусков и с нулевыми тратами', () => {
  const prev = '2026-03-12';
  const days = indexDays({
    diary:[{date:today,mood:2,ts:10},{date:today,mood:1,ts:20},{date:prev,mood:4,ts:30},{date:prev,mood:2,ts:10}],
    settings:[{id:'mood-'+today,v:5}],
    money:[op(today,'exp',12,'Еда'),op('2026-03-11','exp',500,'Еда')],
    tasks:[{done:true,doneAt:at(prev)},{done:false,doneAt:at(today)}]
  });
  const D = report(days, range('2026-03-11',today));
  assert.deepEqual([D.avg,D.moods.length,D.written,D.entries,D.tasks],[4.5,2,2,4,1]);
  const [g] = moodGroups(D.days,{rows:[]});
  assert.equal(g.exp/g.group.length,600);
  assert.equal(g.habits,null);
});

test('учитываются только дни существования привычки и более ранние отметки', () => {
  const days = indexDays({logs:[{habitId:'h',date:'2026-03-11'},{habitId:'h',date:'2026-03-11'}]});
  const h = habitsFor([{id:'h',created:at(today)},{id:'n',created:at('2026-03-14')}],days,range('2026-03-01',today));
  assert.deepEqual([h.rows.length,h.total,h.done,h.pct],[1,3,1,33]);
});

test('архив пересчитывается задним числом и не включает будущие дни', () => {
  const money = [op('2026-02-10','inc',40,'А'),op(today,'exp',2,'Б'),op('2026-03-15','inc',3,'В')];
  const get = () => months(indexDays({money}),today).map(m=>m.net);
  assert.deepEqual(get(),[-200,4000]);
  money[0].amount=52;
  assert.deepEqual(get(),[-200,5200]);
});

test('экспорт в старом CSV с кавычками, одинаковыми операциями и неполными строками', () => {
  const head='Дата;Время;Тип;Счет;Категория;Подкатегория;Сумма 1;Валюта 1;Сумма 2;Валюта 2;Комментарий';
  const row='13.03.2026;23:59;Доход;Карта;Занятия;Математика;1 250,15;RUB;;;"урок; и ещё"';
  const text = [head,row,row,'ошибка',row.replace('13.03','31.02'),row.replace('RUB','USD')].join('\r\n');
  const {data,stats}=parseBackup(text,true);
  assert.equal(stats.total,5);
  assert.equal(stats.currency,1);
  assert.equal(data.money.length,2);
  assert.equal(dayKey(data.money[0].ts),today);
  assert.notEqual(data.money[0].id,data.money[1].id);
  assert.equal(data.money[0].comment,'урок; и ещё');
  assert.deepEqual(data.money,parseOldExport(text));
  const ids = keys();
  ids.money.add(data.money[0].id);
  assert.equal(planImport(data,ids,[],{csv:true}).added,1);
  ids.money.add(data.money[1].id);
  assert.equal(planImport(data,ids,[],{csv:true}).writes.settings.length,0);
});

test('копия старой версии, файлы и все 12 разделов', () => {
  const data = Object.fromEntries(STORES.map(k=>[k,[]]));
  data.app='shtab';data.v=1;
  data.diary=[{id:'d',date:today,text:'',photos:['data:image/jpeg;base64,YQ==']}];
  data.vault=[{id:'v',type:'file',file:'data:application/pdf;base64,YQ=='}];
  const restored = parseBackup(JSON.stringify(data),false).data;
  assert.deepEqual(restored,data);
  assert.equal(planImport(restored,keys(),[]).added,2);
  for (const bad of [{app:'x'}, {v:2}, {diary:null}, {money:[{id:'oops'}]}, {diary:[...data.diary,...data.diary]}, {settings:[{id:'mood-'+today,v:7}]}])
    assert.throws(()=>validateBackup({...data,...bad}));
});

test('по умолчанию сохранены местные записи и PIN, объединены лимиты и категории', () => {
  const ids = keys();
  ids.settings=new Set(['cats','limits','lock','credit']);
  const settings=[{id:'cats',v:{inc:[{n:'А',subs:['1']}],exp:[]}},{id:'limits',v:{A:10}}];
  const backup={settings:[{id:'cats',v:{inc:[{n:'А',subs:['2']}],exp:[]}},{id:'limits',v:{A:20,B:30}},{id:'lock',v:{}},{id:'credit',v:{}}]};
  const {writes} = planImport(backup,ids,settings);
  assert.equal(writes.settings.length,2);
  assert.deepEqual(writes.settings[0].v.inc[0].subs,['1','2']);
  assert.deepEqual(writes.settings[1].v,{A:10,B:30});
  assert.equal(planImport(backup,ids,settings,{replace:true}).writes.settings.length,3);
  assert.equal(planImport(backup,ids,settings,{replace:true,pin:true}).writes.settings.length,4);
});

test('автономная версия содержит все модули приложения', () => {
  const src=readFileSync(new URL('./sw.js',import.meta.url),'utf8');
  for(const [,file] of src.matchAll(/'(\.\/[^']*)'/g)) {
    assert.ok(existsSync(new URL('./'+file,import.meta.url)),file);
    if(!file.endsWith('.js')) continue;
    const mod=readFileSync(new URL('./'+file,import.meta.url),'utf8');
    for (const [,dep] of mod.matchAll(/'(\.\/[^']+\.js)'/g)) assert.ok(src.includes("'"+dep+"'"),dep);
  }
});
