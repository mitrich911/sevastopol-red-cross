/**
 * Приём заявок с сайта → уведомления в Telegram и/или MAX.
 * Работает как Cloudflare Worker (бесплатный тариф) или как Node-сервер (server/node-server.mjs).
 * Канал включается, когда для него заданы ключи; можно включить оба сразу.
 *
 * Telegram:
 *   TELEGRAM_BOT_TOKEN — токен бота от @BotFather
 *   TELEGRAM_CHAT_ID   — id чата/группы администраторов
 * MAX:
 *   MAX_BOT_TOKEN      — токен бота (платформа для партнёров MAX → чат-боты → Интеграция)
 *   MAX_CHAT_ID        — id группового чата администраторов, либо
 *   MAX_USER_ID        — id пользователя для личных сообщений
 *   MAX_API_URL        — адрес API, по умолчанию https://platform-api.max.ru
 * Общее:
 *   ALLOWED_ORIGIN     — адрес сайта, например https://<user>.github.io
 */

const TITLES = {
  application: '🆘 Новая заявка на помощь',
  volunteer: '🤝 Анкета волонтёра',
  feedback: '✉️ Обратная связь',
};

const LABELS = {
  forWhom: 'Кто обращается',
  recipient: 'Получатель помощи',
  recipientAge: 'Возраст',
  applicant: 'Заявитель',
  relation: 'Кем приходится',
  services: 'Услуги',
  urgency: 'Срочность',
  situation: 'Ситуация',
  phone: 'Телефон',
  address: 'Адрес',
  method: 'Способ связи',
  email: 'E-mail',
  callTime: 'Удобное время',
  name: 'Имя',
  age: 'Возраст',
  directions: 'Направления',
  time: 'Когда удобно',
  about: 'О себе',
  contact: 'Контакт',
  topic: 'Тема',
  message: 'Сообщение',
};

const MAX_FILES = 5;
const MAX_SIZE = 10 * 1024 * 1024;

const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Браузер сравнивает заголовок с Origin побуквенно, а Origin не содержит путь и завершающий слеш,
// поэтому «https://site.example/» приводим к «https://site.example». Не задано — '*' (как раньше);
// некорректное значение не превращаем в '*': заголовок не отдаётся, кросс-доменные запросы блокируются.
function allowedOrigin(value) {
  if (value == null || value === '') return '*';
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (raw === '*') return '*';
  if (!raw) return null; // строка из одних пробелов — это заданная, но пустая настройка, не «любой источник»
  // Допускается только чистый origin (схема, хост, порт) и не более одного завершающего слеша;
  // путь, параметры, фрагмент и учётные данные — ошибка настройки, их молча не отбрасываем.
  const candidate = raw.endsWith('/') ? raw.slice(0, -1) : raw;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin.toLowerCase() === candidate.toLowerCase() ? url.origin : null;
  } catch {
    return null;
  }
}

function cors(env) {
  const origin = allowedOrigin(env.ALLOWED_ORIGIN);
  return {
    ...(origin && { 'Access-Control-Allow-Origin': origin }),
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

// Обращение должно содержать хотя бы одно заполненное поле (кроме согласия), иначе слать нечего.
const isScalar = (v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
const isFilled = (v) => isScalar(v) && String(v).trim() !== '';

// Допустимы только скаляры и массивы скаляров (null — «не заполнено»); вложенные объекты — ошибка.
function validData(value) {
  return value == null || isScalar(value) || (Array.isArray(value) && value.every((v) => v == null || isScalar(v)));
}

function hasContent(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const entries = Object.entries(data);
  if (!entries.every(([, value]) => validData(value))) return false;
  return entries.some(([key, value]) => key !== 'consent' && (Array.isArray(value) ? value.some(isFilled) : isFilled(value)));
}

function validPayload(payload) {
  return (
    !!payload &&
    typeof payload === 'object' &&
    typeof payload.kind === 'string' &&
    Object.hasOwn(TITLES, payload.kind) &&
    typeof payload.number === 'string' &&
    payload.number.trim() !== '' &&
    hasContent(payload.data)
  );
}

function format(payload) {
  const lines = [`<b>${TITLES[payload.kind] || 'Обращение'}</b>`, `№ <code>${esc(payload.number)}</code>`, ''];
  for (const [key, value] of Object.entries(payload.data || {})) {
    if (key === 'consent' || value === '' || value == null) continue;
    let v = Array.isArray(value) ? value.join(', ') : value;
    if (key === 'forWhom') v = value === 'relative' ? 'родственник / представитель' : 'сам получатель';
    lines.push(`<b>${esc(LABELS[key] || key)}:</b> ${esc(v)}`);
  }
  return lines.join('\n');
}

/* ---------- Telegram ---------- */

async function tg(env, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, { method: 'POST', body });
  if (!res.ok) throw new Error(`Telegram ${method}: HTTP ${res.status}`);
  let reply;
  try { reply = await res.json(); } catch { throw new Error(`Telegram ${method}: некорректный ответ`); }
  if (!reply || reply.ok !== true) throw new Error(`Telegram ${method}: доставка не подтверждена`);
}

async function sendTelegram(env, text, number, files) {
  const msg = new FormData();
  msg.append('chat_id', env.TELEGRAM_CHAT_ID);
  msg.append('parse_mode', 'HTML');
  msg.append('text', text);
  await tg(env, 'sendMessage', msg);

  for (const file of files) {
    const doc = new FormData();
    doc.append('chat_id', env.TELEGRAM_CHAT_ID);
    doc.append('caption', `Файл к обращению № ${number}`);
    doc.append('document', file, file.name);
    await tg(env, 'sendDocument', doc);
  }
}

/* ---------- MAX ---------- */

const maxBase = (env) => (env.MAX_API_URL || 'https://platform-api.max.ru').replace(/\/$/, '');

async function maxApi(env, path, init = {}) {
  const res = await fetch(`${maxBase(env)}${path}`, {
    ...init,
    headers: { Authorization: env.MAX_BOT_TOKEN, ...(init.headers || {}) },
  });
  const body = await res.text();
  if (!res.ok) {
    const err = new Error(`MAX ${path}: ${res.status} ${body}`);
    err.notReady = body.includes('attachment.not.ready') || body.includes('not.processed');
    throw err;
  }
  return body ? JSON.parse(body) : {};
}

function maxRecipient(env) {
  return env.MAX_CHAT_ID ? `chat_id=${encodeURIComponent(env.MAX_CHAT_ID)}` : `user_id=${encodeURIComponent(env.MAX_USER_ID)}`;
}

async function maxUpload(env, file) {
  const slot = await maxApi(env, '/uploads?type=file', { method: 'POST' });
  const form = new FormData();
  form.append('data', file, file.name);
  const res = await fetch(slot.url, { method: 'POST', headers: { Authorization: env.MAX_BOT_TOKEN }, body: form });
  if (!res.ok) throw new Error(`MAX upload: ${res.status} ${await res.text()}`);
  const uploaded = await res.json().catch(() => ({}));
  const token = uploaded.token || slot.token;
  if (!token) throw new Error('MAX upload: сервер не вернул token файла');
  return token;
}

async function maxSend(env, message) {
  // Файл обрабатывается на стороне MAX не мгновенно — повторяем с увеличением паузы.
  for (let attempt = 0; ; attempt++) {
    try {
      const reply = await maxApi(env, `/messages?${maxRecipient(env)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(message),
      });
      // MAX возвращает отправленное сообщение с непустым message.body.mid.
      if (typeof reply?.message?.body?.mid !== 'string' || !reply.message.body.mid.trim()) {
        throw new Error('MAX: отправка сообщения не подтверждена');
      }
      return reply;
    } catch (e) {
      if (!e.notReady || attempt >= 4) throw e;
      await sleep(1000 * 2 ** attempt);
    }
  }
}

async function sendMax(env, text, number, files) {
  await maxSend(env, { text, format: 'html' });
  for (const file of files) {
    const token = await maxUpload(env, file);
    await maxSend(env, { text: `Файл к обращению № ${number}`, attachments: [{ type: 'file', payload: { token } }] });
  }
}

/* ---------- Приём ---------- */

function channels(env) {
  const list = [];
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) list.push(['telegram', sendTelegram]);
  if (env.MAX_BOT_TOKEN && (env.MAX_CHAT_ID || env.MAX_USER_ID)) list.push(['max', sendMax]);
  return list;
}

export default {
  async fetch(request, env) {
    const headers = cors(env);
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers });

    const targets = channels(env);
    if (!targets.length) {
      console.error('Не настроен ни один канал: задайте ключи Telegram и/или MAX');
      return Response.json({ ok: false }, { status: 503, headers });
    }

    try {
      const form = await request.formData();
      let payload;
      try {
        payload = JSON.parse(form.get('payload') || '{}');
      } catch {
        return new Response('Bad request', { status: 400, headers });
      }
      if (!validPayload(payload)) {
        return new Response('Bad request', { status: 400, headers });
      }

      const files = form.getAll('files');
      // Не подтверждаем заявку, если хотя бы одно вложение нельзя принять.
      if (files.length > MAX_FILES || files.some((f) => typeof f !== 'object' || f === null || typeof f.size !== 'number' || f.size > MAX_SIZE)) {
        return Response.json({ ok: false, error: 'invalid_files' }, { status: 400, headers });
      }
      const text = format(payload);
      // Никогда не подтверждаем обрезанное сообщение с потерянными полями.
      if (text.length > 4000) return Response.json({ ok: false, error: 'message_too_long' }, { status: 413, headers });

      const results = await Promise.allSettled(targets.map(([, send]) => send(env, text, payload.number, files)));
      const delivered = targets.filter((_, i) => results[i].status === 'fulfilled').map(([name]) => name);
      results.forEach((r, i) => r.status === 'rejected' && console.error(targets[i][0], r.reason));

      // Заявка считается принятой, если дошла хотя бы в один канал.
      if (!delivered.length) return Response.json({ ok: false }, { status: 502, headers });
      return Response.json({ ok: true, number: payload.number, delivered }, { headers });
    } catch (e) {
      console.error(e);
      return Response.json({ ok: false }, { status: 500, headers });
    }
  },
};
