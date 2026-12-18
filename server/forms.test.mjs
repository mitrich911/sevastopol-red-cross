import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deliver, DeliveryError } from '../src/lib/delivery.ts';

// Запуск: `npm test` (Node 22.6+ с поддержкой .ts, как и для focusTrap.test.mjs). Зависимостей
// не требуется: fetch подменяется функцией, File/FormData — встроенные в Node.

const EP = 'https://forms.invalid/submit';
const payload = { kind: 'application', number: 'ЗП-1', data: { situation: 'x' } };
const file = () => new File(['scan'], 'passport.pdf', { type: 'application/pdf' });
const reply = (status, body, { raw = false } = {}) => async () => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => {
    if (raw) throw new SyntaxError('Unexpected token');
    return body;
  },
});

async function reason(promise) {
  try {
    await promise;
  } catch (e) {
    assert.ok(e instanceof DeliveryError, `expected DeliveryError, got ${e}`);
    return e.reason;
  }
  assert.fail('delivery must not be confirmed');
}

test('success: HTTP 200, ok:true and non-empty delivered', async () => {
  const sent = [];
  const f = async (url, init) => {
    sent.push([url, init]);
    return { ok: true, status: 200, json: async () => ({ ok: true, number: 'ЗП-1', delivered: ['telegram'] }) };
  };
  assert.deepEqual(await deliver(EP, payload, [file()], f), ['telegram']);
  assert.equal(sent[0][0], EP);
  assert.equal(sent[0][1].method, 'POST');
  assert.equal(sent[0][1].body.get('files').name, 'passport.pdf');
  assert.equal(JSON.parse(sent[0][1].body.get('payload')).number, 'ЗП-1');
});

test('the reported bug: HTTP 200 {"ok":false,"delivered":[]} is not a success', async () => {
  assert.equal(await reason(deliver(EP, payload, [], reply(200, { ok: false, delivered: [] }))), 'not-delivered');
});

const failures = {
  'no endpoint configured': [() => deliver('', payload, [], reply(200, { ok: true, delivered: ['telegram'] })), 'no-endpoint'],
  'HTTP 500': [() => deliver(EP, payload, [], reply(500, { ok: true, delivered: ['telegram'] })), 'http'],
  'HTTP 404': [() => deliver(EP, payload, [], reply(404, {})), 'http'],
  'ok:false with channels': [() => deliver(EP, payload, [], reply(200, { ok: false, delivered: ['telegram'] })), 'not-delivered'],
  'ok:"true" (string)': [() => deliver(EP, payload, [], reply(200, { ok: 'true', delivered: ['telegram'] })), 'not-delivered'],
  'empty delivered': [() => deliver(EP, payload, [], reply(200, { ok: true, delivered: [] })), 'not-delivered'],
  'delivered missing': [() => deliver(EP, payload, [], reply(200, { ok: true })), 'not-delivered'],
  'delivered not an array': [() => deliver(EP, payload, [], reply(200, { ok: true, delivered: 'telegram' })), 'not-delivered'],
  'JSON null': [() => deliver(EP, payload, [], reply(200, null)), 'not-delivered'],
  'JSON array': [() => deliver(EP, payload, [], reply(200, [])), 'not-delivered'],
  'invalid JSON': [() => deliver(EP, payload, [], reply(200, null, { raw: true })), 'bad-response'],
  'network failure': [() => deliver(EP, payload, [], async () => { throw new TypeError('Failed to fetch'); }), 'network'],
};
for (const [name, [run, expected]] of Object.entries(failures)) {
  test(`not confirmed: ${name}`, async () => {
    assert.equal(await reason(run()), expected);
  });
}

// --- Структурные проверки трёх форм ------------------------------------------------------
// Дополняют (не заменяют) поведенческие проверки с рендерингом и подменой сети
// в server/forms.render.test.mjs.
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const submitSrc = read('../src/lib/submit.ts');

test('submitForm goes through deliver() and has no fake "saved locally" success path', () => {
  assert.match(submitSrc, /await deliver\(site\.formsEndpoint, payload, files,/);
  assert.doesNotMatch(submitSrc, /localStorage|delivered:\s*false/);
});

const pages = {
  'Apply (заявка)': ['../src/pages/Apply.tsx', "submitForm('application', data, files, requestNumber)", /setResult\(\{ number: r\.number \}\)/],
  'Volunteers (волонтёр)': ['../src/pages/Volunteers.tsx', "submitForm('volunteer'", /setResult\(r\.number\)/],
  'Contacts (обратная связь)': ['../src/pages/Contacts.tsx', "submitForm('feedback'", /setResult\(r\.number\)/],
};
for (const [name, [path, call, setRes]] of Object.entries(pages)) {
  test(`${name}: success only after awaited submitForm; failure keeps input and says "не подтверждена"`, () => {
    const src = read(path);
    assert.ok(src.includes(`await ${call}`), 'must await submitForm');
    const tryAt = src.indexOf('try {', src.indexOf('setStatus(\'sending\')'));
    const catchAt = src.indexOf('} catch', tryAt);
    const awaitAt = src.indexOf(`await ${call}`);
    const setAt = src.search(setRes);
    assert.ok(tryAt < awaitAt && awaitAt < setAt && setAt < catchAt, 'setResult only after await, inside try');
    const catchBlock = src.slice(catchAt, src.indexOf('};', catchAt));
    assert.match(catchBlock, /setStatus\('error'\)/);
    assert.doesNotMatch(catchBlock, /setForm|setFiles|setConsent|setResult|setStep/, 'catch must not clear values or show success');
    assert.match(src, /status === 'error' && !tooLong && <p className="form-error" role="alert">[^<]*доставка не подтверждена/);
    assert.doesNotMatch(src.match(/status === 'error'[^\n]*/)[0], /site\.phone|ответим|свяжется с вами в/);
  });
}
