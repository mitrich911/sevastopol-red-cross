// Все контактные данные и интеграции сайта — в одном месте.
// Перед запуском замените значения на подтверждённые.

export const site = {
  name: 'Российский Красный Крест, Севастополь',
  unit: 'Патронажная служба и служба милосердия',
  city: 'Севастополь',

  // Контакты подтверждены заказчиком 18.12.2026.
  contactsConfirmed: true as boolean,

  // Основной телефон сайта — председатель отделения (по просьбе заказчика 18.12.2026).
  phone: '+7 (978) 781-15-38',
  phoneHref: 'tel:+79787811538',
  // Горячей линии нет: пустая строка — карточка не показывается.
  hotline: '',
  hotlineHref: '',
  email: 'titsev@mail.ru',
  address: 'г. Севастополь, ул. Павла Корчагина, д. 40',
  // Часы работы не предоставлены: пустой список — часы нигде не показываются.
  hours: [] as { days: string; time: string }[],

  // Руководство. photo — имя файла в public/img без размера (есть 240x300 и 400x500).
  leaders: [
    {
      name: 'Титов Сергей Викторович',
      role: 'Председатель Севастопольского отделения Российского Красного Креста',
      phone: '+7 (978) 781-15-38',
      phoneHref: 'tel:+79787811538',
      photo: 'leader-titov',
    },
    {
      name: 'Иванов Антон Александрович',
      role: 'Руководитель отдела службы милосердия Севастопольского отделения РКК',
      phone: '+7 (978) 116-07-68',
      phoneHref: 'tel:+79781160768',
      photo: 'leader-ivanov',
    },
  ],

  // Координаты для карты OpenStreetMap — тестовые. Карта скрыта, пока confirmed: false;
  // включайте только после подтверждения реальных координат.
  map: { confirmed: false as boolean, lat: 44.6166, lon: 33.5254 },

  // Ссылки на мессенджеры. Пустая строка — кнопка не показывается.
  messengers: {
    telegram: '',
    whatsapp: '',
    max: '',
    vk: '',
  },

  // Адрес серверного приёма заявок (см. server/README.md).
  formsEndpoint: (import.meta.env.VITE_FORMS_ENDPOINT as string | undefined) || '',
} as const;

export type ContactMethod = 'phone' | 'sms' | 'max' | 'telegram' | 'whatsapp' | 'email';

export const contactMethods: { value: ContactMethod; label: string }[] = [
  { value: 'phone', label: 'Звонок' },
  { value: 'sms', label: 'SMS' },
  { value: 'max', label: 'MAX' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'email', label: 'Электронная почта' },
];
