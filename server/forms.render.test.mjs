// Поведенческие проверки трёх реальных форм: Apply (заявка), Volunteers (волонтёр),
// Contacts (обратная связь). Страницы собираются esbuild из исходников, монтируются
// в jsdom, а сеть (global fetch) подменяется заглушкой.
//
// Запуск:  npm install && npm test        (или: node --test server/forms.render.test.mjs)
// Требуется: Node 20+ (глобальные File/FormData), devDependencies из package.json —
// jsdom и esbuild, а также react, react-dom, react-router-dom, lucide-react.
// Эти проверки НЕ пропускаются: если зависимостей нет (не выполнен npm install), файл
// падает с ERR_MODULE_NOT_FOUND / ошибкой сборки, а не сообщает «успех» молча.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build, stop } from 'esbuild';
import { MessageChannel } from 'node:worker_threads';
import { JSDOM } from 'jsdom';

const root = fileURLToPath(new URL('..', import.meta.url));
const EP = 'https://forms.invalid/submit';

assert.equal(typeof File, 'function', 'нужен Node с глобальным File (20+)');
assert.equal(typeof FormData, 'function', 'нужен Node с глобальным FormData');

// --- jsdom как глобальное окружение (то, чего нет в Node, берём из jsdom) -----------------
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
const w = dom.window;
globalThis.MessageChannel = MessageChannel;
after(() => { dom.window.close(); stop(); for (const h of process._getActiveHandles()) { if (h.constructor?.name === 'MessagePort') h.unref(); } });
for (const k of Object.getOwnPropertyNames(w)) {
  if (k in globalThis) continue;
  try {
    Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: w[k] });
  } catch { /* свойство недоступно — не нужно React */ }
}
globalThis.window = w;
globalThis.document = w.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
w.scrollTo = () => {};
w.print = () => {};
w.Element.prototype.scrollIntoView = () => {};

// --- сборка страницы и монтирование -------------------------------------------------------
const bundles = new Map();
function load(page, endpoint) {
  const key = `${page}|${endpoint}`;
  if (!bundles.has(key)) {
    const entry = `
      import { createElement, act } from 'react';
      import { createRoot } from 'react-dom/client';
      import { MemoryRouter, Routes, Route } from 'react-router-dom';
      import Layout from ${JSON.stringify(`${root}src/components/Layout.tsx`)};
      import * as Mod from ${JSON.stringify(`${root}src/pages/${page === 'Privacy' ? 'Misc' : page}.tsx`)};
      const Page = Mod.default || Mod[${JSON.stringify(page)}];
      export { act };
      // Страница монтируется внутри реального общего Layout (шапка, подвал, меню), как у посетителя.
      export function mount(el) {
        const r = createRoot(el);
        const tree = createElement(MemoryRouter, null,
          createElement(Routes, null,
            createElement(Route, { element: createElement(Layout) },
              createElement(Route, { path: '*', element: createElement(Page) }))));
        act(() => r.render(tree));
        return () => act(() => r.unmount());
      }`;
    bundles.set(
      key,
      build({
        stdin: { contents: entry, resolveDir: root, loader: 'tsx', sourcefile: 'entry.tsx' },
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'browser',
        jsx: 'automatic',
        logLevel: 'silent',
        define: {
          'process.env.NODE_ENV': '"development"',
          'import.meta.env.BASE_URL': '"/"',
          'import.meta.env.VITE_FORMS_ENDPOINT': JSON.stringify(endpoint),
        },
      }).then((out) => import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`)),
    );
  }
  return bundles.get(key);
}

const $ = (s) => document.querySelector(s);
const tick = () => new Promise((r) => setTimeout(r, 0));
const submitBtn = () => $('form button[type=submit]');
const consentBox = () => $('.field--check input');

function control(labelText) {
  const label = [...document.querySelectorAll('label')].find((l) => l.htmlFor && l.textContent.includes(labelText));
  assert.ok(label, `нет поля «${labelText}»`);
  return document.getElementById(label.htmlFor);
}

function fill(el, value) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
  el.dispatchEvent(new w.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
}

const pdf = () => new File(['scan'], 'passport.pdf', { type: 'application/pdf' });
function attach(input, files) {
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  input.dispatchEvent(new w.Event('change', { bubbles: true }));
}

// --- описание форм: как заполнить и что должно сохраниться --------------------------------
const PHONE = '+7 (978) 123-45-67';

const forms = {
  Apply: {
    title: 'заявка',
    successTitle: 'Заявка принята',
    kind: 'application',
    async fill(act) {
      const step = (fn) => act(async () => { fn(); await tick(); });
      await step(() => fill(control('ФИО получателя помощи'), 'Иванова Мария Петровна'));
      await step(() => submitBtn().click());
      await step(() => $('.option input[type=checkbox]').click());
      await step(() => fill(control('Опишите ситуацию'), 'Нужна помощь с уборкой и покупками'));
      await step(() => submitBtn().click());
      await step(() => fill(control('Контактный телефон'), '89781234567'));
      await step(() => fill(control('Адрес оказания помощи'), 'г. Севастополь, ул. Тестовая, 5'));
      await step(() => submitBtn().click());
      await step(() => attach($('input[type=file]'), [pdf()]));
      await step(() => submitBtn().click());
      await step(() => consentBox().click());
    },
    keep() {
      assert.ok($('.form-step h2')?.textContent.includes('Проверьте данные'), 'форма должна остаться на шаге проверки');
      const summary = $('dl.summary').textContent;
      for (const v of ['Иванова Мария Петровна', PHONE, 'Тестовая', 'passport.pdf']) assert.ok(summary.includes(v), `потеряно «${v}»`);
      assert.equal(consentBox().checked, true, 'согласие должно сохраниться');
    },
    data: { recipient: 'Иванова Мария Петровна', phone: PHONE },
    files: ['passport.pdf'],
  },
  Volunteers: {
    title: 'волонтёр',
    successTitle: 'Спасибо, что хотите помогать!',
    kind: 'volunteer',
    async fill(act) {
      const step = (fn) => act(async () => { fn(); await tick(); });
      await step(() => fill(control('Фамилия и имя'), 'Тестов Пётр'));
      await step(() => fill(control('Возраст'), '30'));
      await step(() => fill(control('Телефон'), '89781234567'));
      await step(() => fill(control('Электронная почта'), 'petr@example.org'));
      await step(() => $('.option input[type=checkbox]').click());
      await step(() => $('.chip input').click());
      await step(() => fill(control('Расскажите о себе'), 'Есть автомобиль'));
      await step(() => consentBox().click());
    },
    keep() {
      assert.equal(control('Фамилия и имя').value, 'Тестов Пётр');
      assert.equal(control('Возраст').value, '30');
      assert.equal(control('Телефон').value, PHONE);
      assert.equal(control('Электронная почта').value, 'petr@example.org');
      assert.equal(control('Расскажите о себе').value, 'Есть автомобиль');
      assert.equal($('.option input[type=checkbox]').checked, true);
      assert.equal(consentBox().checked, true);
    },
    data: { name: 'Тестов Пётр', phone: PHONE },
    files: [],
  },
  Contacts: {
    title: 'обратная связь',
    successTitle: 'Сообщение отправлено',
    kind: 'feedback',
    async fill(act) {
      const step = (fn) => act(async () => { fn(); await tick(); });
      await step(() => fill(control('Как к вам обращаться'), 'Анна Тестова'));
      await step(() => fill(control('Телефон или e-mail'), '89781234567'));
      await step(() => fill(control('Сообщение'), 'Прошу рассказать об услугах'));
      await step(() => consentBox().click());
    },
    keep() {
      assert.equal(control('Как к вам обращаться').value, 'Анна Тестова');
      assert.equal(control('Телефон или e-mail').value, PHONE);
      assert.equal(control('Сообщение').value, 'Прошу рассказать об услугах');
      assert.equal(consentBox().checked, true);
    },
    data: { name: 'Анна Тестова', contact: PHONE },
    files: [],
  },
};

// --- подмена сети -------------------------------------------------------------------------
const reply = (status, body, { badJson = false } = {}) => async () => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => {
    if (badJson) throw new SyntaxError('Unexpected token');
    return body;
  },
});
const okReply = reply(200, { ok: true, number: 'X-1', delivered: ['telegram'] });

const refusals = {
  'HTTP 500': reply(500, { ok: true, delivered: ['telegram'] }),
  'HTTP 404': reply(404, {}),
  'HTTP 200 {"ok":false,"delivered":[]} (ошибка из отчёта)': reply(200, { ok: false, delivered: [] }),
  'ok:false при непустом delivered': reply(200, { ok: false, delivered: ['telegram'] }),
  'ok:true, delivered пуст': reply(200, { ok: true, delivered: [] }),
  'ok:true, delivered отсутствует': reply(200, { ok: true }),
  'delivered не массив': reply(200, { ok: true, delivered: 'telegram' }),
  'delivered null': reply(200, { ok: true, delivered: [null] }),
  'delivered пустая строка': reply(200, { ok: true, delivered: [''] }),
  'delivered неизвестный канал': reply(200, { ok: true, delivered: ['unknown'] }),
  'JSON null': reply(200, null),
  'некорректный JSON': reply(200, null, { badJson: true }),
  'сбой сети': async () => { throw new TypeError('Failed to fetch'); },
};

const CONFIRMED_LINKS = ['tel:112', 'tel:103', 'tel:+79781160768', 'tel:+79787811538', 'mailto:titsev@mail.ru'];

function assertNoDemoContacts() {
  const text = document.body.textContent;
  for (const demo of ['00-00-00', 'Примерная', 'redcross-sevastopol.example']) {
    assert.ok(!text.includes(demo), `демонстрационные данные «${demo}» показаны на странице`);
  }
  // Разрешены экстренные номера и контакты, подтверждённые заказчиком (src/config/site.ts).
  const demoLinks = [...document.querySelectorAll('a[href^="tel:"], a[href^="mailto:"]')]
    .map((a) => a.getAttribute('href'))
    .filter((h) => !CONFIRMED_LINKS.includes(h));
  assert.deepEqual(demoLinks, [], 'нет ссылок tel:/mailto: на демонстрационные данные');
  assert.ok($('footer'), 'страница смонтирована внутри общего Layout');
  assert.ok($('header.header'), 'страница смонтирована внутри общего Layout');
}

function assertNotConfirmed(f) {
  assert.equal($('.success'), null, 'успех не должен показываться');
  assert.ok(!document.body.textContent.includes(f.successTitle));
  const err = $('.form-error');
  assert.ok(err, 'должно быть сообщение об ошибке');
  assert.equal(err.getAttribute('role'), 'alert');
  assert.match(err.textContent, /доставка не подтверждена/);
  assert.doesNotMatch(err.textContent, /ответим|свяжется с вами в/, 'ответ не обещается');
  f.keep();
  assert.ok(!submitBtn().disabled, 'повторная отправка должна быть доступна');
  assertNoDemoContacts();
}

async function session(page, endpoint, fn) {
  const m = await load(page, endpoint);
  const el = document.createElement('div');
  document.body.append(el);
  const unmount = m.mount(el);
  const act = (cb) => m.act(cb);
  try {
    await fn(act);
  } finally {
    await act(async () => { unmount(); });
    el.remove();
    delete globalThis.fetch;
  }
}

const submit = (act) => act(async () => { submitBtn().click(); await tick(); await tick(); });

function sentPayload(call) {
  const body = call.init.body;
  return { payload: JSON.parse(body.get('payload')), files: body.getAll('files').map((f) => f.name) };
}

for (const [page, f] of Object.entries(forms)) {
  test(`${page} (${f.title}): успех только при HTTP 200, ok:true и непустом delivered`, async () => {
    const calls = [];
    globalThis.fetch = async (url, init) => { calls.push({ url, init }); return okReply(); };
    await session(page, EP, async (act) => {
      await f.fill(act);
      await submit(act);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, EP);
      const { payload, files } = sentPayload(calls[0]);
      assert.equal(payload.kind, f.kind);
      assert.match(payload.number, /^(ЗП|ВЛ|ОС)-\d{6}-\d{4}$/);
      for (const [k, v] of Object.entries(f.data)) assert.equal(payload.data[k], v);
      assert.deepEqual(files, f.files);
      assert.ok($('.success'), 'должен показаться успех');
      assert.ok($('.success').textContent.includes(f.successTitle));
      assert.equal($('.form-error'), null);
    });
  });

  for (const [name, stub] of Object.entries(refusals)) {
    test(`${page} (${f.title}): не подтверждено — ${name}`, async () => {
      globalThis.fetch = stub;
      await session(page, EP, async (act) => {
        await f.fill(act);
        await submit(act);
        assertNotConfirmed(f);
      });
    });
  }

  test(`${page} (${f.title}): не подтверждено — endpoint не задан (сеть не вызывается)`, async () => {
    let called = 0;
    globalThis.fetch = async () => { called++; return okReply(); };
    await session(page, '', async (act) => {
      await f.fill(act);
      await submit(act);
      assert.equal(called, 0, 'без endpoint запрос не отправляется');
      assertNotConfirmed(f);
    });
  });

  test(`${page} (${f.title}): после отказа значения и вложения уходят повторно и подтверждаются`, async () => {
    const calls = [];
    let first = true;
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init });
      if (first) { first = false; return reply(200, { ok: false, delivered: [] })(); }
      return okReply();
    };
    await session(page, EP, async (act) => {
      await f.fill(act);
      await submit(act);
      assertNotConfirmed(f);
      await submit(act);
      assert.equal(calls.length, 2);
      const a = sentPayload(calls[0]);
      const b = sentPayload(calls[1]);
      assert.deepEqual(b.payload.data, a.payload.data);
      assert.deepEqual(b.files, f.files);
      assert.ok($('.success'));
    });
  });
}

test('Contacts: показаны подтверждённые контакты и руководство, демо-данных и пустых карточек нет', async () => {
  await session('Contacts', EP, async () => {
    assertNoDemoContacts();
    const text = document.body.textContent;
    assert.equal($('iframe'), null, 'карта с непроверенными координатами скрыта');
    assert.equal($('.contacts__pending'), null);
    assert.ok(text.includes('ул. Павла Корчагина, д. 40'));
    assert.ok(text.includes('titsev@mail.ru'));
    assert.equal(document.querySelectorAll('.leader-card').length, 2);
    assert.ok(!text.includes('Горячая линия'), 'горячей линии нет — карточка скрыта');
    assert.ok(!text.includes('Часы работы'), 'часы не заданы — карточка скрыта');
  });
});

test('Home: на главной есть блок председателя с фото', async () => {
  await session('Home', EP, async () => {
    const block = $('.leader-feature');
    assert.ok(block, 'блок председателя на главной');
    assert.ok(block.textContent.includes('Титов Сергей Викторович'));
    assert.match(block.querySelector('img').getAttribute('src'), /leader-titov-400x500\.webp$/);
  });
});

for (const page of ['Home', 'Help', 'Privacy']) {
  test(`${page}: общее окружение не показывает демонстрационные контакты`, async () => {
    await session(page, EP, async () => {
      assertNoDemoContacts();
      assert.ok(!document.body.textContent.includes('Ул. Примерная'));
    });
  });
}

test('Layout: часы работы не заданы — в шапке их нет, телефон и адрес есть', async () => {
  await session('Apply', EP, async () => {
    assert.ok($('.header__phone'), 'телефон в шапке');
    assert.equal(document.querySelectorAll('.topbar__item').length, 1, 'в верхней полосе только адрес');
    assert.ok(!document.body.textContent.includes('09:00–18:00'));
  });
});

test('Apply: блок «Удобнее по телефону?» показывает подтверждённый номер', async () => {
  await session('Apply', EP, async () => {
    assert.ok(document.body.textContent.includes('Удобнее по телефону'));
    assertNoDemoContacts();
  });
});


test('Apply: отклонённый файл требует подтверждения перед продолжением и отправкой', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return okReply(); };
  await session('Apply', EP, async (act) => {
    const step = (fn) => act(async () => { fn(); await tick(); });
    await step(() => fill(control('ФИО получателя помощи'), 'Иванова Мария Петровна'));
    await step(() => submitBtn().click());
    await step(() => $('.option input[type=checkbox]').click());
    await step(() => fill(control('Опишите ситуацию'), 'Нужна помощь с уборкой и покупками'));
    await step(() => submitBtn().click());
    await step(() => fill(control('Контактный телефон'), '89781234567'));
    await step(() => fill(control('Адрес оказания помощи'), 'г. Севастополь, ул. Тестовая, 5'));
    await step(() => submitBtn().click());
    await step(() => attach($('input[type=file]'), [pdf(), new File(['x'], 'bad.exe', { type: 'application/octet-stream' })]));
    assert.match($('.field__error').textContent, /не добавлена/);
    await step(() => submitBtn().click());
    assert.match($('.form-step h2').textContent, /Документы/);
    assert.equal(calls.length, 0);
    await step(() => attach($('input[type=file]'), [new File(['x'], 'extra.pdf', { type: 'application/pdf' })]));
    assert.ok($('.field__error'), 'выбор другого файла не скрывает предупреждение');
    await step(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Понятно, продолжить')).click());
    await step(() => submitBtn().click());
    assert.match($('.form-step h2').textContent, /Проверьте данные/);
    assert.match($('dl.summary').textContent, /passport.pdf/);
    assert.match($('dl.summary').textContent, /extra.pdf/);
    await step(() => consentBox().click());
    await submit(act);
    assert.equal(calls.length, 1);
    assert.deepEqual(sentPayload(calls[0]).files, ['passport.pdf', 'extra.pdf']);
  });
});

for (const [page, f] of Object.entries(forms)) {
  test(`${page}: превышение длины сохраняет данные и предлагает сократить текст`, async () => {
    globalThis.fetch = async () => ({ ok: false, status: 413, json: async () => ({ ok: false, error: 'message_too_long' }) });
    await session(page, EP, async (act) => {
      await f.fill(act);
      await submit(act);
      assert.equal($('.success'), null);
      assert.match($('.form-error').textContent, /слишком длинный.*Сократите/);
      f.keep();
    });
  });
}


for (const [page, f] of Object.entries(forms)) {
  test(`${page}: после неподтверждённой доставки повтор сохраняет номер обращения`, async () => {
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) throw new Error('network');
      return okReply();
    };
    await session(page, EP, async (act) => {
      await f.fill(act);
      await submit(act);
      assertNotConfirmed(f);
      await submit(act);
      assert.equal(calls.length, 2);
      assert.equal(sentPayload(calls[0]).payload.number, sentPayload(calls[1]).payload.number);
      assert.ok($('.success'));
    });
  });
}
