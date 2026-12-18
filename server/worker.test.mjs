import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker.js';

const env = { TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1' };
const realFetch = globalThis.fetch;
let calls;

beforeEach(() => {
  calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return Response.json({ ok: true, result: { message_id: 1 } });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

function post(payload, raw) {
  const form = new FormData();
  form.append('payload', raw ?? JSON.stringify(payload));
  return worker.fetch(new Request('https://x.test/', { method: 'POST', body: form }), env);
}

const rejected = [
  ['пустой data', { kind: 'feedback', number: 'A-1', data: {} }],
  ['нет data', { kind: 'feedback', number: 'A-1' }],
  ['data — массив', { kind: 'feedback', number: 'A-1', data: ['x'] }],
  ['только consent и пустые значения', { kind: 'feedback', number: 'A-1', data: { consent: true, name: '  ', services: [''], x: null } }],
  ['неизвестный kind', { kind: 'nope', number: 'A-1', data: { name: 'Иван' } }],
  ['нет number', { kind: 'feedback', data: { name: 'Иван' } }],
  ['поле data — объект', { kind: 'feedback', number: 'A-1', data: { message: {} } }],
  ['вложенный объект рядом с заполненным полем', { kind: 'feedback', number: 'A-1', data: { name: 'Иван', message: { a: 1 } } }],
  ['объект в массиве', { kind: 'feedback', number: 'A-1', data: { services: [{}] } }],
  ['kind — унаследованное свойство toString', { kind: 'toString', number: 'A-1', data: { name: 'Иван' } }],
  ['kind — __proto__', { kind: '__proto__', number: 'A-1', data: { name: 'Иван' } }],
  ['number — объект', { kind: 'feedback', number: { a: 1 }, data: { name: 'Иван' } }],
  ['number — массив', { kind: 'feedback', number: ['A-1'], data: { name: 'Иван' } }],
  ['number — пробелы', { kind: 'feedback', number: '   ', data: { name: 'Иван' } }],
  ['number — число', { kind: 'feedback', number: 5, data: { name: 'Иван' } }],
];

for (const [name, payload] of rejected) {
  test(`отклоняет без отправки: ${name}`, async () => {
    const res = await post(payload);
    assert.equal(res.status, 400);
    assert.equal(calls.length, 0, 'внешний вызов не должен выполняться');
    assert.doesNotMatch(await res.text(), /delivered|"ok":true/);
  });
}

for (const [name, raw] of [['битый JSON', '{'], ['null', 'null']]) {
  test(`отклоняет без отправки: ${name}`, async () => {
    const res = await post(null, raw);
    assert.equal(res.status, 400);
    assert.equal(calls.length, 0);
  });
}

const preflight = (allowed) =>
  worker.fetch(new Request('https://x.test/', { method: 'OPTIONS', headers: { Origin: 'https://site.example' } }), {
    ...env,
    ALLOWED_ORIGIN: allowed,
  });

for (const [name, configured, expected] of [
  ['завершающий слеш', 'https://site.example/', 'https://site.example'],
  ['пробелы вокруг значения', '  https://site.example/  ', 'https://site.example'],
  ['регистр хоста', 'https://Site.Example/', 'https://site.example'],
  ['несколько слешей — отклоняется', 'https://site.example//', null],
  ['путь — отклоняется', 'https://site.example/private', null],
  ['путь со слешем — отклоняется', 'https://site.example/private/', null],
  ['параметры — отклоняются', 'https://site.example/?a=1', null],
  ['фрагмент — отклоняется', 'https://site.example/#x', null],
  ['учётные данные — отклоняются', 'https://user:pass@site.example', null],
  ['порт по умолчанию — отклоняется', 'https://site.example:443', null],
  ['без слеша', 'https://site.example', 'https://site.example'],
  ['порт сохраняется', 'http://localhost:5173/', 'http://localhost:5173'],
  ['не задан', undefined, '*'],
  ['пустая строка', '', '*'],
  ['звёздочка', '*', '*'],
  ['только пробелы — заголовок не отдаётся', '   ', null],
  ['мусор — заголовок не отдаётся', 'не адрес', null],
  ['не http(s) — заголовок не отдаётся', 'javascript:alert(1)', null],
]) {
  test(`CORS Allow-Origin: ${name}`, async () => {
    const res = await preflight(configured);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), expected);
    assert.equal(res.headers.get('Access-Control-Allow-Methods'), 'POST, OPTIONS');
  });
}

test('валидное обращение доставляется', async () => {
  const res = await post({ kind: 'feedback', number: 'A-1', data: { name: 'Иван', consent: true } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.deepEqual(body.delivered, ['telegram']);
  assert.equal(calls.length, 1);
});


test('не отправляет заявку при лишних, больших или некорректных вложениях', async () => {
  for (const kind of ['too-many', 'too-large', 'not-file']) {
    calls.length = 0;
    const form = new FormData();
    form.append('payload', JSON.stringify({ kind: 'application', number: 'A-1', data: { name: 'Иван' } }));
    if (kind === 'too-many') for (let i = 0; i < 6; i++) form.append('files', new Blob(['x']), `file${i}.txt`);
    if (kind === 'too-large') form.append('files', new Blob([new Uint8Array(10 * 1024 * 1024 + 1)]), 'large.bin');
    if (kind === 'not-file') form.append('files', 'not-a-file');
    const res = await worker.fetch(new Request('https://x.test/', { method: 'POST', body: form }), env);
    assert.equal(res.status, 400, kind);
    assert.deepEqual(await res.json(), { ok: false, error: 'invalid_files' }, kind);
    assert.equal(calls.length, 0, kind);
  }
});

test('отправляет все допустимые вложения', async () => {
  const form = new FormData();
  form.append('payload', JSON.stringify({ kind: 'application', number: 'A-1', data: { name: 'Иван' } }));
  for (let i = 0; i < 5; i++) form.append('files', new Blob(['x']), `file${i}.txt`);
  const res = await worker.fetch(new Request('https://x.test/', { method: 'POST', body: form }), env);
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).delivered, ['telegram']);
  assert.equal(calls.length, 6);
});


test('не подтверждает Telegram при ошибочном или некорректном JSON с HTTP 200', async () => {
  for (const body of ['{"ok":false}', '{}', 'not-json']) {
    calls.length = 0;
    globalThis.fetch = async (url) => { calls.push(String(url)); return new Response(body, { status: 200 }); };
    const res = await post({ kind: 'feedback', number: 'A-1', data: { name: 'Иван' } });
    assert.equal(res.status, 502, body);
    assert.equal((await res.json()).ok, false, body);
    assert.equal(calls.length, 1, body);
  }
});

test('не подтверждает Telegram, если сообщение принято, а вложение отклонено', async () => {
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return Response.json({ ok: calls.length === 1 });
  };
  const form = new FormData();
  form.append('payload', JSON.stringify({ kind: 'application', number: 'A-1', data: { name: 'Иван' } }));
  form.append('files', new Blob(['x']), 'file.txt');
  const res = await worker.fetch(new Request('https://x.test/', { method: 'POST', body: form }), env);
  assert.equal(res.status, 502);
  assert.equal((await res.json()).ok, false);
  assert.equal(calls.length, 2);
});


test('длинный экранированный текст отклоняется целиком до отправки, включая контакты', async () => {
  const res = await post({ kind: 'application', number: 'A-1', data: { situation: '&'.repeat(2000), phone: '+79781234567', address: 'Тестовый адрес' } });
  assert.equal(res.status, 413);
  assert.deepEqual(await res.json(), { ok: false, error: 'message_too_long' });
  assert.equal(calls.length, 0);
});


test('MAX подтверждает сообщение только при наличии идентификатора в документированном ответе', async () => {
  const maxEnv = { MAX_BOT_TOKEN: 'test', MAX_USER_ID: '1' };
  const payload = { kind: 'feedback', number: 'A-1', data: { name: 'Иван' } };
  for (const [body, expected] of [[{}, 502], [{ error: 'failed' }, 502], [{ message: { body: { mid: '' } } }, 502], [{ message: { body: { mid: 'm.123' } } }, 200]]) {
    calls.length = 0;
    globalThis.fetch = async (url) => { calls.push(String(url)); return Response.json(body); };
    const form = new FormData(); form.append('payload', JSON.stringify(payload));
    const res = await worker.fetch(new Request('https://x.test/', { method: 'POST', body: form }), maxEnv);
    assert.equal(res.status, expected);
    assert.equal((await res.json()).ok, expected === 200);
    assert.equal(calls.length, 1);
  }
});
