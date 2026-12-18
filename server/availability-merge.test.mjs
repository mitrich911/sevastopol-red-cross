import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { faqOverrides, mapVisible, repliesPromised } from '../src/lib/availability.ts';

const source = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
test('неподтверждённая карта скрыта независимо от координат', () => {
  assert.equal(mapVisible({confirmed:false,lat:44.6,lon:33.5}), false);
  assert.equal(mapVisible({confirmed:true,lat:44.6,lon:33.5}), true);
  assert.equal(mapVisible({confirmed:true,lat:95,lon:33.5}), false);
  assert.match(source('src/pages/Contacts.tsx'), /mapVisible\(site\.map\)/);
});
test('при неподключённой форме нет обещаний о сроках и консультации', () => {
  const r={contactsConfirmed:false,formsEndpoint:''};
  assert.equal(repliesPromised(r), false);
  const f=faqOverrides(r);
  assert.match(f['Нужно ли сразу прикладывать документы?'], /будут уточнены/);
  assert.doesNotMatch(f['Как быстро со мной свяжутся?'], /рабочего дня/);
  assert.match(source('src/pages/Help.tsx'), /site\.formsEndpoint\.trim\(\) !== ''/);
});
test('готовые настройки сохраняют обычные ответы', () => {
  const r={contactsConfirmed:true,formsEndpoint:'https://example.test/submit'};
  assert.equal(repliesPromised(r), true);
  assert.deepEqual(faqOverrides(r), {});
});
