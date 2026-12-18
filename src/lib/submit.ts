import { site } from '../config/site';
import { deliver } from './delivery';

export { DeliveryError } from './delivery';

export type FormKind = 'application' | 'volunteer' | 'feedback';

const prefixes: Record<FormKind, string> = {
  application: 'ЗП',
  volunteer: 'ВЛ',
  feedback: 'ОС',
};

export function makeNumber(kind: FormKind): string {
  const d = new Date();
  const date = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const rnd = Math.floor(1000 + Math.random() * 9000);
  return `${prefixes[kind]}-${date}-${rnd}`;
}

export type SubmitResult = { number: string; delivered: string[] };

/**
 * Отправляет обращение на серверный приёмник (VITE_FORMS_ENDPOINT).
 * Возвращает результат только при подтверждённой доставке; иначе бросает
 * DeliveryError — вызывающая форма сохраняет введённое и не показывает успех.
 */
export async function submitForm(
  kind: FormKind,
  data: Record<string, string | string[] | boolean>,
  files: File[] = [],
  number = makeNumber(kind),
): Promise<SubmitResult> {
  const payload = { kind, number, createdAt: new Date().toISOString(), data };

  const delivered = await deliver(site.formsEndpoint, payload, files, (url, init) => fetch(url, init));
  return { number, delivered };
}

export function formatPhone(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits[0] === '8') digits = '7' + digits.slice(1);
  if (digits[0] !== '7') digits = '7' + digits;
  digits = digits.slice(0, 11);
  const p = digits.slice(1);
  let out = '+7';
  if (p.length) out += ' (' + p.slice(0, 3);
  if (p.length >= 3) out += ')';
  if (p.length > 3) out += ' ' + p.slice(3, 6);
  if (p.length > 6) out += '-' + p.slice(6, 8);
  if (p.length > 8) out += '-' + p.slice(8, 10);
  return out;
}

export const isPhoneValid = (v: string) => v.replace(/\D/g, '').length === 11;
export const isEmailValid = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
export const isFullName = (v: string) => v.trim().split(/\s+/).filter((p) => p.length > 1).length >= 2;
