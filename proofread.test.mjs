import test from 'node:test';
import assert from 'node:assert/strict';
import { proofread, validPairs } from './proofread.js';
import { validateBackup } from './backup.js';

test('исправление частых ошибок, базовые запятые и разделение предложений', async () => {
  const result = await proofread('севодня я понял что всё будет хорошо потом я пошол домой');
  assert.equal(result,'Сегодня я понял, что всё будет хорошо. Потом я пошёл домой.');
  assert.equal(await proofread('я незнаю почему но мне стало лучше'),'Я не знаю, почему, но мне стало лучше.');
  assert.equal(await proofread('я рад потомучто всё получилось'),'Я рад, потому что всё получилось.');
  assert.equal(await proofread('почему мне так весело'),'Почему мне так весело?');
});

test('без изменений в отдельных ссылках, списках, пустых строках и коде',async () => {
  const sample = 'https://example.org/путь?a=1\n\n- молоко\n2. купить хлеб\nlet x = 1;\n🙂';
  assert.equal(await proofread(sample),sample);
  assert.equal(await proofread(''),'');
});

test('даты, суммы, адреса и пробелы в числах сохранены',async () => {
  const text = 'в 18:30 я потратил 1 200,50 ₽ на продукты\nчек от 17.12.2026\nписьмо от sample@example.org и @ник\nссылка https://example.com/abc?q=5';
  const corrected = await proofread(text);
  for (const fragment of ['18:30','1 200,50 ₽','17.12.2026','sample@example.org','@ник','https://example.com/abc?q=5']) {
    assert.ok(corrected.includes(fragment),fragment);
  }
  assert.equal(corrected.split('\n').length,4);
});

test('готовая пунктуация, заглавные буквы и абзацы сохраняются',async () => {
  const text = 'Сегодня был отличный день!\n\nА ты как?\nЯ работал в ООО «Ромашка».';
  assert.equal(await proofread(text),text);
  assert.equal(await proofread('я рад. всё получилось!'),'Я рад. Всё получилось!');
  assert.equal(await proofread('Я знаю, что всё получится.'),'Я знаю, что всё получится.');
});

test('замены ограничены границами слова, длинные выражения приоритетны',async () => {
  const pairs=[['до','перед'],['до джо','Dojo'],['мир','город'],['с++','C++'],['0','ноль']];
  assert.equal(await proofread('открыл до джо и мирный город увидел мир', pairs),'Открыл Dojo и мирный город увидел город.');
  assert.equal(await proofread('занятие по с++ и ещё 10 минут',pairs),'Занятие по C++ и ещё 10 минут.');
  assert.equal(await proofread('письмо на мир@example.ru', pairs),'Письмо на мир@example.ru');
  assert.equal(validPairs([[null,'а'],['','б'],['x'.repeat(90),'а']]).length,0);
});

test('словарь не исправляет имена внутри длинных слов и не делает цепочки замен', async () => {
  assert.equal(await proofread('пришла аня а маня ушла', [['аня','Анна'],['Анна','Мария']]),'Пришла Анна, а маня ушла.');
  assert.equal(await proofread('выдал роботу задачу'),'Выдал роботу задачу.');
});

test('метки RUPunct добавляют пунктуацию, но не удаляют слова и ручные знаки', async () => {
  const sample = 'сегодня я был в москве потом я поехал домой';
  const corrected = await proofread(sample,[],async input => {
    assert.deepEqual(input,[sample.split(' ')]);
    return [[30,31,31,31,0,30,31,31,1]];
  });
  assert.equal(corrected, 'Сегодня я был в Москве. Потом я поехал домой.');
  assert.equal(await proofread('как дела?',[],async()=>[[30,1]]),'Как дела?');
  assert.equal(await proofread('да, потом я приеду',[],async()=>[[0,30,31,1]]),'Да, потом я приеду.');
});

test('сохраняем исходник вместе с записью при переносе', () => {
  const r={id:'a',text:'Отлично!',originalText:'отлично',date:'2026-12-13'};
  const data={app:'shtab',v:1,diary:[r],settings:[{id:'proofing',v:{auto:true,pairs:[['а','б']]}}]};
  assert.deepEqual(validateBackup(JSON.parse(JSON.stringify(data))),data);
  r.originalText={};
  assert.throws(()=>validateBackup(data));
});
