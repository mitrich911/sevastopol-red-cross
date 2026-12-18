// Отправка обращения на серверный приёмник. Без импортов, чтобы модуль можно было
// проверить в Node с подменой fetch (см. server/forms.test.mjs).

export type DeliveryFailure = 'no-endpoint' | 'http' | 'network' | 'bad-response' | 'not-delivered' | 'too-long';

export class DeliveryError extends Error {
  reason: DeliveryFailure;
  constructor(reason: DeliveryFailure, message: string) {
    super(message);
    this.name = 'DeliveryError';
    this.reason = reason;
  }
}

export type FetchLike = (url: string, init: { method: string; body: FormData }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

/**
 * Успех — только HTTP 2xx, JSON с ok === true и непустым массивом delivered.
 * Всё остальное бросает DeliveryError: обращение не подтверждено.
 */
export async function deliver(
  endpoint: string,
  payload: unknown,
  files: File[],
  fetchImpl: FetchLike,
): Promise<string[]> {
  if (!endpoint) throw new DeliveryError('no-endpoint', 'Приём обращений не настроен');
  const body = new FormData();
  body.append('payload', JSON.stringify(payload));
  files.forEach((f) => body.append('files', f, f.name));

  let res;
  try {
    res = await fetchImpl(endpoint, { method: 'POST', body });
  } catch {
    throw new DeliveryError('network', 'Нет связи с сервером');
  }
  if (!res.ok) {
    if (res.status === 413) {
      const error = await res.json().catch(() => null) as { error?: unknown } | null;
      if (error?.error === 'message_too_long') throw new DeliveryError('too-long', 'Сократите текст заявки');
    }
    throw new DeliveryError('http', `Сервер вернул ошибку ${res.status}`);
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new DeliveryError('bad-response', 'Некорректный ответ сервера');
  }
  const j = json as { ok?: unknown; delivered?: unknown } | null;
  if (!j || typeof j !== 'object' || j.ok !== true) throw new DeliveryError('not-delivered', 'Сервер не подтвердил доставку');
  if (!Array.isArray(j.delivered) || j.delivered.length === 0 || !j.delivered.every((channel: unknown) => channel === 'telegram' || channel === 'max')) throw new DeliveryError('not-delivered', 'Сервер не подтвердил корректные каналы доставки');
  return j.delivered as string[];
}
