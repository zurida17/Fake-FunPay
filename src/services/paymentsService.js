const axios = require('axios');
const { loadStore, mutate } = require('../db/store');
const { rubToStars, rubToUsdt, createStarsInvoiceLink, getRubPerStar, getRubPerUsdt } = require('./telegramService');
const { updateBalance } = require('./usersService');

const CRYPTO_API = 'https://pay.crypt.bot/api';
const WITHDRAW_REVIEW_MS = 5 * 60 * 1000;
const PROMO_REVIEW_AUTHORS = [
  { username: 'stepagarant', firstName: 'Степан' },
  { username: 'fykulol', firstName: 'Фёдор' },
  { username: 'avoble', firstName: 'Артём' },
  { username: 'megnytiy', firstName: 'Мегнутый' },
  { username: 'vrednibuy', firstName: 'Кирилл' },
  { username: 'safepayfox', firstName: 'Лиса' },
  { username: 'marketpilot', firstName: 'Павел' },
  { username: 'nightdeal', firstName: 'Никита' },
  { username: 'dealvera', firstName: 'Вера' },
  { username: 'skybuyer', firstName: 'Егор' },
  { username: 'honestseller', firstName: 'Илья' },
  { username: 'lunaresale', firstName: 'Луна' }
];
const PROMO_REVIEW_TEXTS = [
  'Все прошло спокойно, продавец был на связи до конца.',
  'Быстро договорились и без лишней суеты закрыли сделку.',
  'Хороший покупатель, оплату подтвердил без задержек.',
  'Сделка аккуратная, общение вежливое, рекомендую.',
  'Товар получил, все соответствовало описанию.',
  'Приятный человек в общении, никаких проблем не возникло.',
  'Сделка заняла буквально пару минут, все четко.',
  'Подтверждение пришло быстро, работать комфортно.',
  'Нормальный продавец, все объяснил и довел до результата.',
  'Оплата и передача прошли без спорных моментов.',
  'Вежливо, быстро и без нервов. Смело можно работать.',
  'Немного переживал, но в итоге все прошло отлично.',
  'Хорошая коммуникация, человек не пропадал.',
  'Сделка прошла ровно так, как и договаривались.',
  'Покупатель адекватный, товар принял быстро.',
  'Все ок, условия соблюдены полностью.',
  'Удобно работать, без затяжек и странностей.',
  'Рекомендую, честный и спокойный участник сделки.',
  'Никаких сюрпризов, все прозрачно и по делу.',
  'Очень достойно, можно иметь дело еще раз.',
  'Все пришло как обещали, спасибо.',
  'Закрыли вопрос быстро, без лишних сообщений.',
  'Аккуратный продавец, приятно иметь дело.',
  'Отработал уверенно, сделка хорошая.',
  'Сделка прошла гладко, впечатления положительные.',
  'Все честно и без попыток тянуть время.',
  'Нормальный контрагент, можно доверять.',
  'Все получилось с первого раза, без переделок.',
  'Отличная обратная связь, это сильно помогает.',
  'Хороший опыт, без спорных моментов.'
];

function nowIso() {
  return new Date().toISOString();
}

function ensureCryptoToken() {
  if (!process.env.CRYPTO_PAY_TOKEN) {
    throw new Error('CRYPTO_PAY_TOKEN не задан');
  }
}

async function sendTelegramMessage(chatId, text) {
  if (!process.env.BOT_TOKEN || !chatId || !text) return;
  try {
    await axios.post(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`, {
      chat_id: Number(chatId),
      text
    });
  } catch (error) {
    console.error('payments sendMessage failed:', error?.response?.data || error.message);
  }
}

function digitsOnly(value) {
  return String(value || '').replace(/\D+/g, '');
}

function formatCardNumber(number) {
  return String(number || '').replace(/(.{4})/g, '$1 ').trim();
}

function luhnCheck(number) {
  const digits = String(number || '').split('').reverse().map(Number);
  if (!digits.length || digits.some((x) => !Number.isFinite(x))) return false;
  const sum = digits.reduce((acc, digit, index) => {
    if (index % 2 === 1) {
      const doubled = digit * 2;
      return acc + (doubled > 9 ? doubled - 9 : doubled);
    }
    return acc + digit;
  }, 0);
  return sum % 10 === 0;
}

function detectCardType(number) {
  if (/^220[0-4]/.test(number)) return 'MIR';
  if (/^4/.test(number)) return 'Visa';
  if (/^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))/.test(number)) return 'Mastercard';
  if (/^(50|56|57|58|63|67)/.test(number)) return 'Maestro';
  return 'Банковская карта';
}

function normalizeSbpPhone(value) {
  const digits = digitsOnly(value);
  if (digits.length === 11 && digits.startsWith('8')) return `+7${digits.slice(1)}`;
  if (digits.length === 11 && digits.startsWith('7')) return `+${digits}`;
  throw new Error('Укажите телефон СБП в формате +79999999999');
}

function validateWithdrawDetails(method, details) {
  const raw = String(details || '').trim();

  if (method === 'card') {
    const number = digitsOnly(raw);
    if (number.length < 16 || number.length > 19 || !luhnCheck(number)) {
      throw new Error('Укажите корректный номер карты');
    }
    return {
      normalizedDetails: number,
      displayDetails: formatCardNumber(number),
      methodLabel: 'Банковская карта',
      extraLabel: detectCardType(number)
    };
  }

  if (method === 'sbp') {
    const parts = raw
      .split(/\n|,/)
      .map((part) => part.trim())
      .filter(Boolean);

    if (parts.length < 3) {
      throw new Error('Укажите СБП реквизиты: телефон, ФИО и банк одним сообщением');
    }

    const phone = normalizeSbpPhone(parts[0]);
    const fullName = parts[1];
    const bankName = parts.slice(2).join(', ');

    if (fullName.length < 5) {
      throw new Error('Укажите ФИО получателя для СБП');
    }

    if (bankName.length < 2) {
      throw new Error('Укажите банк получателя для СБП');
    }

    return {
      normalizedDetails: `${phone}, ${fullName}, ${bankName}`,
      displayDetails: `${phone}, ${fullName}, ${bankName}`,
      methodLabel: 'СБП',
      extraLabel: bankName
    };
  }

  if (method === 'stars_username') {
    const username = raw.replace(/^@+/, '');
    if (!/^[A-Za-z0-9_]{5,32}$/.test(username)) {
      throw new Error('Укажите корректный Telegram username для Stars');
    }
    return {
      normalizedDetails: `@${username}`,
      displayDetails: `@${username}`,
      methodLabel: 'Telegram Stars',
      extraLabel: 'Username'
    };
  }

  if (method === 'usdt_trc20') {
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(raw)) {
      throw new Error('Укажите корректный USDT TRC20 адрес');
    }
    return {
      normalizedDetails: raw,
      displayDetails: raw,
      methodLabel: 'USDT TRC20',
      extraLabel: 'TRC20'
    };
  }

  throw new Error('Некорректный способ вывода');
}

function getRates() {
  return {
    rubPerStar: getRubPerStar(),
    rubPerUsdt: getRubPerUsdt(),
    withdrawFeePercent: 5
  };
}

function createPayment({ userTgId, type, amountRub, amountAsset, assetCode, status = 'pending', externalId = null, meta = null }) {
  return mutate((store) => {
    const id = store.counters.paymentId++;
    const item = {
      id,
      user_tg_id: Number(userTgId),
      type,
      amount_rub: Number(amountRub),
      amount_asset: amountAsset || null,
      asset_code: assetCode || null,
      status,
      external_id: externalId,
      meta: meta || null,
      created_at: nowIso(),
      updated_at: nowIso()
    };
    store.payments.push(item);
    return item;
  });
}

function getPaymentById(paymentId) {
  const store = loadStore();
  return store.payments.find((p) => Number(p.id) === Number(paymentId)) || null;
}

function markPaymentByExternal(externalId, type, nextStatus) {
  mutate((store) => {
    const payment = [...store.payments].reverse().find((p) => p.external_id === externalId && p.type === type);
    if (payment) {
      payment.status = nextStatus;
      payment.updated_at = nowIso();
    }
  });
}

function buildPromoReviewVariant(seed) {
  const author = PROMO_REVIEW_AUTHORS[Math.abs(Number(seed) * 5 + 3) % PROMO_REVIEW_AUTHORS.length];
  const text = PROMO_REVIEW_TEXTS[Math.abs(Number(seed) * 7 + 11) % PROMO_REVIEW_TEXTS.length];
  return {
    username: author.username,
    firstName: author.firstName,
    text,
    rating: Math.abs(Number(seed) * 13 + 17) % 10 === 0 ? 4 : 5
  };
}

function withdrawStatusLabel(status) {
  if (status === 'checking') return 'Проверка';
  if (status === 'processing') return 'В процессе';
  if (status === 'completed') return 'Выплачено';
  if (status === 'cancelled') return 'Отменена';
  return 'Неизвестно';
}

function buildWithdrawDetailLines(payment) {
  const meta = payment.meta || {};
  const detailLines = [];

  if (meta.methodLabel === 'СБП') {
    const parts = String(meta.displayDetails || '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts[0]) detailLines.push(`Телефон: ${parts[0]}`);
    if (parts[1]) detailLines.push(`ФИО: ${parts[1]}`);
    if (parts.slice(2).join(', ')) detailLines.push(`Банк: ${parts.slice(2).join(', ')}`);
  } else {
    detailLines.push(`Реквизиты: ${meta.displayDetails || '-'}`);
    if (meta.extraLabel) detailLines.push(`Тип: ${meta.extraLabel}`);
  }

  return detailLines;
}

function buildWithdrawAdminReplyMarkup(paymentId, status) {
  if (status === 'completed' || status === 'cancelled') return null;
  return {
    inline_keyboard: [
      [
        { text: status === 'checking' ? '• Проверка' : 'Проверка', callback_data: `wd:${paymentId}:checking` },
        { text: status === 'processing' ? '• В процессе' : 'В процессе', callback_data: `wd:${paymentId}:processing` }
      ],
      [
        { text: 'Выполнено', callback_data: `wd:${paymentId}:completed` },
        { text: 'Отменить', callback_data: `wd:${paymentId}:cancelled` }
      ]
    ]
  };
}

async function createStarsTopup({ userTgId, rubAmount }) {
  const amountRub = Number(rubAmount);
  if (!Number.isFinite(amountRub) || amountRub <= 0) throw new Error('Некорректная сумма');

  const stars = rubToStars(amountRub);
  const payload = `stars:${userTgId}:${amountRub}:${Date.now()}`;

  const payment = createPayment({
    userTgId,
    type: 'stars',
    amountRub,
    amountAsset: stars,
    assetCode: 'XTR',
    status: 'pending',
    externalId: payload
  });

  const invoiceLink = await createStarsInvoiceLink({
    title: 'Пополнение баланса !Фейк! Deals',
    description: `Пополнение на ${amountRub.toFixed(2)} RUB`,
    payload,
    stars
  });

  return { invoiceLink, stars, paymentId: payment.id };
}

async function createCryptoInvoice({ userTgId, rubAmount }) {
  ensureCryptoToken();

  const amountRub = Number(rubAmount);
  if (!Number.isFinite(amountRub) || amountRub <= 0) throw new Error('Некорректная сумма');

  const usdt = rubToUsdt(amountRub);
  const headers = { 'Crypto-Pay-API-Token': process.env.CRYPTO_PAY_TOKEN };
  const payload = `crypto:${userTgId}:${amountRub}:${Date.now()}`;

  const { data } = await axios.post(
    `${CRYPTO_API}/createInvoice`,
    {
      asset: 'USDT',
      amount: usdt,
      description: `Пополнение баланса на ${amountRub.toFixed(2)} RUB`,
      paid_btn_name: 'openBot',
      paid_btn_url: process.env.MINI_APP_URL || '',
      payload
    },
    { headers }
  );

  if (!data.ok) throw new Error(data.error?.name || 'Ошибка создания CryptoBot счета');

  const invoice = data.result;
  createPayment({
    userTgId,
    type: 'crypto',
    amountRub,
    amountAsset: usdt,
    assetCode: 'USDT',
    status: 'pending',
    externalId: String(invoice.invoice_id),
    meta: invoice
  });

  mutate((store) => {
    const exists = store.cryptoInvoices.find((x) => Number(x.invoice_id) === Number(invoice.invoice_id));
    if (exists) {
      exists.user_tg_id = Number(userTgId);
      exists.amount_rub = amountRub;
      exists.credited = false;
    } else {
      store.cryptoInvoices.push({
        invoice_id: Number(invoice.invoice_id),
        user_tg_id: Number(userTgId),
        amount_rub: amountRub,
        credited: false,
        created_at: nowIso()
      });
    }
  });

  return { invoiceId: invoice.invoice_id, payUrl: invoice.bot_invoice_url, usdt };
}

async function checkCryptoInvoice({ userTgId, invoiceId }) {
  ensureCryptoToken();
  const headers = { 'Crypto-Pay-API-Token': process.env.CRYPTO_PAY_TOKEN };
  const { data } = await axios.get(`${CRYPTO_API}/getInvoices?invoice_ids=${invoiceId}`, { headers });
  if (!data.ok || !data.result?.items?.length) throw new Error('Счет не найден');

  const invoice = data.result.items[0];
  const store = loadStore();
  const row = store.cryptoInvoices.find((x) => Number(x.invoice_id) === Number(invoice.invoice_id));
  if (!row || Number(row.user_tg_id) !== Number(userTgId)) throw new Error('Нет доступа к счету');

  if (invoice.status === 'paid' && !row.credited) {
    updateBalance(userTgId, row.amount_rub);
    mutate((next) => {
      const target = next.cryptoInvoices.find((x) => Number(x.invoice_id) === Number(invoice.invoice_id));
      if (target) target.credited = true;
    });
    markPaymentByExternal(String(invoice.invoice_id), 'crypto', 'paid');
  }

  return { status: invoice.status, credited: invoice.status === 'paid' };
}

function processStarsSuccessfulPayment({ payload, tgId }) {
  const chunks = String(payload || '').split(':');
  if (chunks.length < 4 || chunks[0] !== 'stars') throw new Error('Invalid payload format');

  const payloadTgId = Number(chunks[1]);
  const rub = Number(chunks[2]);
  if (payloadTgId !== Number(tgId)) throw new Error('Payload user mismatch');

  const store = loadStore();
  if (store.processedStarsPayloads.includes(payload)) {
    return { alreadyProcessed: true };
  }

  mutate((next) => {
    next.processedStarsPayloads.push(payload);
  });

  updateBalance(tgId, rub);
  markPaymentByExternal(payload, 'stars', 'paid');

  return { alreadyProcessed: false, creditedRub: rub };
}

function createWithdrawNotificationText(payment) {
  const meta = payment.meta || {};
  return [
    `Заявка на вывод #${payment.id}`,
    `Статус: ${withdrawStatusLabel(payment.status)}`,
    `Способ: ${meta.methodLabel || payment.asset_code || '-'}`,
    ...buildWithdrawDetailLines(payment),
    `Сумма списания: ${Number(payment.amount_rub).toFixed(2)} RUB`,
    `Комиссия: ${Number(meta.fee || 0).toFixed(2)} RUB`,
    `К выплате: ${Number(meta.payout || 0).toFixed(2)} RUB`,
    '',
    'Проверка обычно занимает около 5 минут.',
    'После этого бот автоматически пришлет новый статус.'
  ].filter(Boolean).join('\n');
}

function createWithdrawStatusText(payment) {
  const meta = payment.meta || {};
  const lines = [
    `Вывод #${payment.id} получил новый статус`,
    `Новый статус: ${withdrawStatusLabel(payment.status)}`,
    `Способ: ${meta.methodLabel || payment.asset_code || '-'}`,
    `К выплате: ${Number(meta.payout || 0).toFixed(2)} RUB`
  ];
  if (payment.status === 'processing') {
    lines.push('Заявка обрабатывается администратором.');
  }
  if (payment.status === 'cancelled') {
    if (meta.cancelReason) lines.push(`Причина отмены: ${meta.cancelReason}`);
    lines.push('Сумма возвращена на ваш баланс.');
  }
  return lines.join('\n');
}

function createWithdrawAdminText(payment, requesterLabel = '-') {
  const meta = payment.meta || {};
  const updatedAt = meta.adminStatusUpdatedAt
    ? new Date(meta.adminStatusUpdatedAt).toLocaleString('ru-RU')
    : null;
  const lines = [
    `Заявка на вывод #${payment.id}`,
    `Статус: ${withdrawStatusLabel(payment.status)}`,
    `Пользователь: ${requesterLabel}`,
    `Способ: ${meta.methodLabel || payment.asset_code || '-'}`,
    ...buildWithdrawDetailLines(payment),
    `Сумма списания: ${Number(payment.amount_rub).toFixed(2)} RUB`,
    `Комиссия: ${Number(meta.fee || 0).toFixed(2)} RUB`,
    `К выплате: ${Number(meta.payout || 0).toFixed(2)} RUB`
  ];
  if (meta.cancelReason) lines.push(`Причина отмены: ${meta.cancelReason}`);
  if (updatedAt) lines.push(`Обновлено: ${updatedAt}`);
  return lines.join('\n');
}

function createWithdrawRequest({ userTgId, method, details, amountRub }) {
  const amount = Number(amountRub);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Некорректная сумма вывода');

  const fee = Number((amount * 0.05).toFixed(2));
  const payout = Number((amount - fee).toFixed(2));
  if (payout <= 0) throw new Error('Сумма слишком мала для вывода');

  const verified = validateWithdrawDetails(method, details);
  const store = loadStore();
  const user = store.users.find((u) => Number(u.tg_id) === Number(userTgId));
  if (!user || Number(user.balance_rub) < amount) throw new Error('Недостаточно средств');

  updateBalance(userTgId, -amount);
  const payment = createPayment({
    userTgId,
    type: 'withdraw',
    amountRub: amount,
    amountAsset: payout,
    assetCode: method,
    status: 'checking',
    meta: {
      details: verified.normalizedDetails,
      displayDetails: verified.displayDetails,
      methodLabel: verified.methodLabel,
      extraLabel: verified.extraLabel,
      fee,
      payout
    }
  });

  return {
    payment,
    fee,
    payout,
    methodLabel: verified.methodLabel,
    displayDetails: verified.displayDetails,
    extraLabel: verified.extraLabel
  };
}

async function syncWithdrawStatuses(userTgId) {
  const completed = mutate((store) => {
    const now = Date.now();
    const changed = [];

    for (const payment of store.payments) {
      if (Number(payment.user_tg_id) !== Number(userTgId)) continue;
      if (payment.type !== 'withdraw') continue;
      if (payment.status !== 'checking') continue;

      const createdAt = Date.parse(payment.created_at || '');
      if (!Number.isFinite(createdAt) || now - createdAt < WITHDRAW_REVIEW_MS) continue;

      payment.status = 'completed';
      payment.meta = {
        ...(payment.meta || {}),
        cancelReason: null,
        adminStatusUpdatedAt: nowIso(),
        adminStatusUpdatedBy: 0
      };
      payment.updated_at = nowIso();
      changed.push({
        id: payment.id,
        user_tg_id: payment.user_tg_id,
        amount_rub: payment.amount_rub,
        status: payment.status,
        asset_code: payment.asset_code,
        meta: payment.meta || {}
      });
    }

    return changed;
  });

  for (const payment of completed) {
    await sendTelegramMessage(payment.user_tg_id, createWithdrawStatusText(payment));
  }

  return completed;
}

function updateWithdrawStatus({ paymentId, status, adminTgId, reason = '' }) {
  const nextStatus = String(status || '').trim();
  const cancelReason = String(reason || '').trim();
  if (!['checking', 'processing', 'completed', 'cancelled'].includes(nextStatus)) {
    throw new Error('Некорректный статус вывода');
  }

  const payment = mutate((store) => {
    const target = store.payments.find((p) => Number(p.id) === Number(paymentId) && p.type === 'withdraw');
    if (!target) throw new Error('Заявка на вывод не найдена');

    if (target.status === 'completed' && nextStatus !== 'completed') {
      throw new Error('Заявка уже выполнена');
    }
    if (target.status === 'cancelled' && nextStatus !== 'cancelled') {
      throw new Error('Заявка уже отменена');
    }
    if (nextStatus === 'cancelled' && cancelReason.length < 3) {
      throw new Error('Для отмены укажите причину');
    }

    target.meta = {
      ...(target.meta || {}),
      adminStatusUpdatedAt: nowIso(),
      adminStatusUpdatedBy: Number(adminTgId || 0)
    };

    if (target.status !== nextStatus) {
      if (nextStatus === 'cancelled') {
        const user = store.users.find((u) => Number(u.tg_id) === Number(target.user_tg_id));
        if (user) {
          user.balance_rub = Number((Number(user.balance_rub) + Number(target.amount_rub || 0)).toFixed(2));
          user.updated_at = nowIso();
        }
      }
      target.status = nextStatus;
    }

    target.meta.cancelReason = nextStatus === 'cancelled' ? cancelReason : null;
    target.updated_at = nowIso();
    return {
      ...target,
      meta: { ...(target.meta || {}) }
    };
  });

  return {
    payment,
    userText: createWithdrawStatusText(payment)
  };
}

function claimPromoCode({ userTgId, code }) {
  const normalized = String(code || '').trim().toLowerCase();
  if (normalized !== 'нищий') {
    throw new Error('Промокод не найден');
  }

  const amountRub = Math.floor(Math.random() * (6000 - 3000 + 1)) + 3000;
  const reviewsToAdd = 178;
  const dealsAdded = 247;
  const successfulDeals = 241;

  mutate((next) => {
    const user = next.users.find((u) => Number(u.tg_id) === Number(userTgId));
    if (!user) throw new Error('Пользователь не найден');

    next.promoClaims.push({
      user_tg_id: Number(userTgId),
      code: normalized,
      amount_rub: amountRub,
      bonus_reviews: reviewsToAdd,
      bonus_deals: dealsAdded,
      bonus_rating: 4.9,
      created_at: nowIso()
    });

    let ratingSum = 0;
    for (let i = 0; i < reviewsToAdd; i += 1) {
      const variant = buildPromoReviewVariant(next.counters.reviewId + i);
      const reviewId = next.counters.reviewId++;
      ratingSum += Number(variant.rating);
      next.reviews.push({
        id: reviewId,
        deal_id: 0,
        author_tg_id: 0,
        target_tg_id: Number(userTgId),
        rating: variant.rating,
        text: variant.text,
        author_username: variant.username,
        author_first_name: variant.firstName,
        created_at: nowIso()
      });
    }

    const targetReviews = next.reviews.filter((r) => Number(r.target_tg_id) === Number(userTgId));
    const averageRating = targetReviews.length
      ? Number((targetReviews.reduce((acc, row) => acc + Number(row.rating || 0), 0) / targetReviews.length).toFixed(2))
      : 0;

    user.reviews_count = targetReviews.length;
    user.deals_count = dealsAdded;
    user.successful_deals_count = successfulDeals;
    user.rating = averageRating || Number((ratingSum / reviewsToAdd).toFixed(2));
    user.updated_at = nowIso();
  });

  updateBalance(userTgId, amountRub);
  return { amountRub, reviewsAdded: reviewsToAdd, dealsAdded, rating: 4.9 };
}

module.exports = {
  getRates,
  createStarsTopup,
  createCryptoInvoice,
  checkCryptoInvoice,
  processStarsSuccessfulPayment,
  getPaymentById,
  createWithdrawRequest,
  updateWithdrawStatus,
  claimPromoCode,
  syncWithdrawStatuses,
  createWithdrawNotificationText,
  createWithdrawStatusText,
  createWithdrawAdminText,
  buildWithdrawAdminReplyMarkup,
  withdrawStatusLabel
};
