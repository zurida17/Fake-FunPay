const express = require('express');
const axios = require('axios');
const { loadStore } = require('../db/store');
const { validateTelegramInitData } = require('../lib/telegramAuth');
const { signSession, authMiddleware } = require('../lib/session');
const { upsertUser, getUserByTgId, isUserBanned, acceptTerms } = require('../services/usersService');
const {
  createDeal,
  listDeals,
  getDealById,
  updateDealStatus,
  listMessages,
  sendMessage,
  sendSystemMessage,
  createReview,
  listReviewsForUser
} = require('../services/dealsService');
const {
  getRates,
  createStarsTopup,
  createCryptoInvoice,
  checkCryptoInvoice,
  getPaymentById,
  createWithdrawRequest,
  updateWithdrawStatus,
  claimPromoCode,
  syncWithdrawStatuses,
  createWithdrawStatusText,
  createWithdrawNotificationText,
  createWithdrawAdminText,
  buildWithdrawAdminReplyMarkup
} = require('../services/paymentsService');

const router = express.Router();
const DEFAULT_ADMIN_NOTIFY_IDS = [Number(process.env.SUPPORT_OWNER_ID || '1960372299'), 8100363462, 8784546716];
const DEFAULT_COMPLETED_DEALS_CHAT_IDS = [-1003722614973];
const ADMIN_NOTIFY_IDS = Array.from(new Set(
  String(process.env.ADMIN_NOTIFY_IDS || '')
    .split(',')
    .map((x) => Number(String(x).trim()))
    .filter((x) => Number.isFinite(x) && x !== 0)
    .concat(DEFAULT_ADMIN_NOTIFY_IDS)
));
const COMPLETED_DEALS_CHAT_IDS = Array.from(new Set(
  String(process.env.COMPLETED_DEALS_CHAT_IDS || '')
    .split(',')
    .map((x) => Number(String(x).trim()))
    .filter((x) => Number.isFinite(x) && x !== 0)
    .concat(DEFAULT_COMPLETED_DEALS_CHAT_IDS)
));
const COMPLETED_DEAL_NOTIFY_IDS = Array.from(new Set(
  ADMIN_NOTIFY_IDS.concat(COMPLETED_DEALS_CHAT_IDS)
));

function serializeProfile(user, { roleLabel = null, includeBalance = false, reviewsLimit = 5 } = {}) {
  if (!user) return null;
  const reviews = listReviewsForUser(user.tg_id, reviewsLimit);
  return {
    id: user.tg_id,
    username: user.username,
    firstName: user.first_name,
    lastName: user.last_name,
    photoUrl: user.photo_url || null,
    balanceRub: includeBalance ? Number(user.balance_rub) : undefined,
    rating: Number(user.rating),
    reviewsCount: Number(user.reviews_count || 0),
    dealsCount: Number(user.deals_count || 0),
    successfulDealsCount: Number(user.successful_deals_count || 0),
    roleLabel,
    termsAcceptedAt: includeBalance ? (user.terms_accepted_at || null) : undefined,
    reviews: reviews.map((r) => ({
      id: r.id,
      rating: r.rating,
      text: r.text,
      author: r.author_username ? `@${r.author_username}` : (r.author_first_name || 'Пользователь'),
      createdAt: r.created_at
    }))
  };
}

function usernameOrFallback(user, fallback = '-') {
  return user ? `@${user}` : fallback;
}

function roleForUser(deal, tgId) {
  return Number(deal.seller_tg_id) === Number(tgId) ? 'Продавец' : 'Покупатель';
}

function usernameForUser(deal, tgId) {
  return Number(deal.seller_tg_id) === Number(tgId) ? deal.seller_username : deal.buyer_username;
}

function dealInviteTextForTarget(deal, inviterId, targetId) {
  const inviterRole = roleForUser(deal, inviterId);
  const targetRole = roleForUser(deal, targetId);
  const inviterUsername = Number(deal.seller_tg_id) === Number(inviterId) ? deal.seller_username : deal.buyer_username;
  return [
    `Новое приглашение в сделку #${deal.id}`,
    `Товар: ${deal.title || 'Сделка'}`,
    `Сумма: ${Number(deal.amount_rub).toFixed(2)} RUB`,
    `Ваша роль: ${targetRole}`,
    `Роль отправителя: ${inviterRole}`,
    `Отправитель: ${usernameOrFallback(inviterUsername, 'без username')}`,
    '',
    'Откройте Mini App и примите приглашение во вкладке "Сделки".'
  ].join('\n');
}

function dealSystemActorLine(deal, tgId) {
  return `${roleForUser(deal, tgId)} ${usernameOrFallback(usernameForUser(deal, tgId), 'без username')}`;
}

function adminCompletedDealText(deal, actorTgId) {
  const seller = usernameOrFallback(deal.seller_username, String(deal.seller_tg_id));
  const buyer = usernameOrFallback(deal.buyer_username, String(deal.buyer_tg_id));
  const actorRole = Number(actorTgId) === Number(deal.buyer_tg_id) ? 'Покупатель' : 'Продавец';
  const actorUsername = usernameOrFallback(usernameForUser(deal, actorTgId), String(actorTgId));
  return [
    'Сделка завершена',
    `#${deal.id} · ${deal.title || 'Сделка'}`,
    `Сумма: ${Number(deal.amount_rub).toFixed(2)} RUB`,
    `Продавец: ${seller}`,
    `Покупатель: ${buyer}`,
    `Завершил: ${actorRole} ${actorUsername}`
  ].join('\n');
}

async function sendBotMessage(chatId, text, extra = {}) {
  if (!process.env.BOT_TOKEN || !chatId || !text) return;
  try {
    await axios.post(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`, {
      chat_id: Number(chatId),
      text,
      ...extra
    });
  } catch (error) {
    console.error('notify sendMessage failed:', error?.response?.data || error.message);
  }
}

async function sendBotMessageMany(chatIds, text, extra = {}) {
  for (const chatId of chatIds) {
    await sendBotMessage(chatId, text, extra);
  }
}

function botBridgeAuthOk(req) {
  const secret = process.env.BOT_BRIDGE_SECRET || '';
  const gotSecret = String(req.headers['x-bot-secret'] || '');
  const gotBotToken = String(req.headers['x-bot-token'] || '');
  const secretOk = Boolean(secret) && gotSecret === secret;
  const tokenOk = Boolean(process.env.BOT_TOKEN) && gotBotToken === process.env.BOT_TOKEN;
  return secretOk || tokenOk;
}

router.get('/ping', (_req, res) => {
  return res.json({ ok: true, service: 'api', now: new Date().toISOString() });
});

router.post('/auth/telegram', (req, res) => {
  const { initData } = req.body;
  const result = validateTelegramInitData(initData, process.env.BOT_TOKEN);
  if (!result.ok) {
    return res.status(401).json({ error: `Auth failed: ${result.reason}` });
  }

  if (isUserBanned(result.user.id)) {
    return res.status(403).json({ error: 'Ваш аккаунт заблокирован' });
  }
  const user = upsertUser(result.user);
  const token = signSession(user);
  return res.json({ token, user });
});

router.post('/auth/telegram-unsafe', (req, res) => {
  const user = req.body?.user;
  if (!user || !user.id) {
    return res.status(400).json({ error: 'User payload required' });
  }
  if (isUserBanned(user.id)) {
    return res.status(403).json({ error: 'Ваш аккаунт заблокирован' });
  }
  const saved = upsertUser(user);
  const token = signSession(saved);
  return res.json({ token, user: saved, unsafe: true });
});

router.post('/bot/promo-claim', (req, res) => {
  if (!botBridgeAuthOk(req)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  try {
    const result = claimPromoCode({
      userTgId: Number(req.body.tgId),
      code: req.body.code
    });
    return res.status(201).json({ ok: true, amountRub: result.amountRub });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/bot/withdraw-status', async (req, res) => {
  if (!botBridgeAuthOk(req)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  try {
    const paymentId = Number(req.body.paymentId);
    const nextStatus = String(req.body.status || '').trim();
    const adminTgId = Number(req.body.adminTgId || 0);
    const reason = String(req.body.reason || '').trim();
    if (!Number.isFinite(paymentId) || paymentId <= 0) {
      return res.status(400).json({ error: 'Некорректный ID заявки' });
    }

    const before = getPaymentById(paymentId);
    if (!before || before.type !== 'withdraw') {
      return res.status(404).json({ error: 'Заявка на вывод не найдена' });
    }

    if (before.status === nextStatus) {
      const requester = getUserByTgId(before.user_tg_id);
      return res.json({
        ok: true,
        statusChanged: false,
        payment: before,
        userText: createWithdrawStatusText(before),
        adminText: createWithdrawAdminText(before, usernameOrFallback(requester?.username, String(before.user_tg_id))),
        replyMarkup: buildWithdrawAdminReplyMarkup(before.id, before.status)
      });
    }

    const result = updateWithdrawStatus({
      paymentId,
      status: nextStatus,
      adminTgId,
      reason
    });

    const requester = getUserByTgId(result.payment.user_tg_id);
    await sendBotMessage(result.payment.user_tg_id, result.userText);

    return res.json({
      ok: true,
      statusChanged: true,
      payment: result.payment,
      userText: result.userText,
      adminText: createWithdrawAdminText(result.payment, usernameOrFallback(requester?.username, String(result.payment.user_tg_id))),
      replyMarkup: buildWithdrawAdminReplyMarkup(result.payment.id, result.payment.status)
    });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.use(authMiddleware);
router.use(async (req, _res, next) => {
  try {
    await syncWithdrawStatuses(req.user.tgId);
  } catch (error) {
    console.error('sync withdraw statuses failed:', error.message);
  }
  next();
});
router.use((req, res, next) => {
  if (req.method === 'GET') return next();
  if (req.path === '/me/terms/accept') return next();
  const user = getUserByTgId(req.user.tgId);
  if (user?.terms_accepted_at) return next();
  return res.status(403).json({ error: 'Сначала подтвердите ознакомление с соглашением' });
});

router.get('/me/profile', (req, res) => {
  const user = getUserByTgId(req.user.tgId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  return res.json(serializeProfile(user, { includeBalance: true, reviewsLimit: 5 }));
});

router.post('/me/terms/accept', (req, res) => {
  const user = acceptTerms(req.user.tgId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  return res.json({ ok: true, termsAcceptedAt: user.terms_accepted_at });
});

router.get('/deals', (req, res) => {
  const deals = listDeals(req.user.tgId, req.query.filter || 'all');
  return res.json({ items: deals });
});

router.post('/deals', (req, res) => {
  try {
    const deal = createDeal({
      creatorTgId: req.user.tgId,
      counterpartyUsername: req.body.counterpartyUsername,
      role: req.body.role,
      amountRub: req.body.amountRub,
      title: req.body.title || 'Сделка',
      description: req.body.description || ''
    });

    const counterpartyId = Number(deal.buyer_tg_id) === Number(req.user.tgId)
      ? Number(deal.seller_tg_id)
      : Number(deal.buyer_tg_id);
    const inviterId = Number(req.user.tgId);
    sendBotMessage(counterpartyId, dealInviteTextForTarget(deal, inviterId, counterpartyId));
    sendBotMessage(inviterId, [
      `Вы отправили приглашение в сделку #${deal.id}`,
      `Товар: ${deal.title || 'Сделка'}`,
      `Сумма: ${Number(deal.amount_rub).toFixed(2)} RUB`,
      `Ваша роль: ${roleForUser(deal, inviterId)}`
    ].join('\n'));

    sendSystemMessage(
      deal.id,
      `Система: ${dealSystemActorLine(deal, inviterId)} создал приглашение. Сумма ${Number(deal.amount_rub).toFixed(2)} RUB.`
    );

    return res.status(201).json({ deal });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.get('/deals/:id', (req, res) => {
  const deal = getDealById(Number(req.params.id), req.user.tgId);
  if (!deal) return res.status(404).json({ error: 'Deal not found' });
  return res.json({ deal });
});

router.get('/deals/:id/counterparty-profile', (req, res) => {
  const deal = getDealById(Number(req.params.id), req.user.tgId);
  if (!deal) return res.status(404).json({ error: 'Deal not found' });

  const counterpartyTgId = Number(deal.buyer_tg_id) === Number(req.user.tgId)
    ? Number(deal.seller_tg_id)
    : Number(deal.buyer_tg_id);
  const counterparty = getUserByTgId(counterpartyTgId);
  if (!counterparty) return res.status(404).json({ error: 'User not found' });

  const roleLabel = Number(counterpartyTgId) === Number(deal.seller_tg_id) ? 'Продавец' : 'Покупатель';
  return res.json({ profile: serializeProfile(counterparty, { roleLabel, reviewsLimit: 6 }) });
});

router.post('/deals/:id/accept', (req, res) => {
  try {
    const deal = updateDealStatus(Number(req.params.id), req.user.tgId, 'active');
    sendSystemMessage(
      deal.id,
      `Система: ${dealSystemActorLine(deal, req.user.tgId)} принял приглашение. Средства покупателя заморожены.`
    );
    sendBotMessage(
      Number(deal.created_by_tg_id),
      `${dealSystemActorLine(deal, req.user.tgId)} принял приглашение в сделку #${deal.id}.`
    );
    sendBotMessage(
      Number(deal.buyer_tg_id),
      `Сделка #${deal.id} активна. Покупатель ${usernameOrFallback(deal.buyer_username)} участвует в сделке, средства заморожены.`
    );
    sendBotMessage(
      Number(deal.seller_tg_id),
      `Сделка #${deal.id} активна. Продавец ${usernameOrFallback(deal.seller_username)} ожидает подтверждение получения от покупателя.`
    );
    return res.json({ deal });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/deals/:id/complete', (req, res) => {
  try {
    const deal = updateDealStatus(Number(req.params.id), req.user.tgId, 'completed');
    sendSystemMessage(
      deal.id,
      `Система: ${dealSystemActorLine(deal, req.user.tgId)} подтвердил получение. Сделка завершена.`
    );
    sendBotMessage(
      Number(deal.seller_tg_id),
      `Покупатель ${usernameOrFallback(deal.buyer_username)} завершил сделку #${deal.id}. Средства переведены продавцу.`
    );
    sendBotMessage(
      Number(deal.buyer_tg_id),
      `Вы завершили сделку #${deal.id}. Продавец ${usernameOrFallback(deal.seller_username)} получил выплату.`
    );
    sendBotMessageMany(COMPLETED_DEAL_NOTIFY_IDS, adminCompletedDealText(deal, req.user.tgId));
    return res.json({ deal });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/deals/:id/cancel', (req, res) => {
  try {
    const deal = updateDealStatus(Number(req.params.id), req.user.tgId, 'cancelled');
    sendSystemMessage(
      deal.id,
      `Система: ${dealSystemActorLine(deal, req.user.tgId)} отменил сделку. Средства возвращены покупателю.`
    );
      const otherId = Number(deal.buyer_tg_id) === Number(req.user.tgId)
        ? Number(deal.seller_tg_id)
        : Number(deal.buyer_tg_id);
    sendBotMessage(otherId, `${dealSystemActorLine(deal, req.user.tgId)} отменил сделку #${deal.id}.`);
    return res.json({ deal });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.get('/deals/:id/messages', (req, res) => {
  try {
    const messages = listMessages(Number(req.params.id), req.user.tgId);
    return res.json({ items: messages });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/deals/:id/messages', (req, res) => {
  try {
    const text = String(req.body.text || '').trim();
    const imageDataUrl = String(req.body.imageDataUrl || '').trim();
    const imageName = String(req.body.imageName || '').trim();
    if (!text && !imageDataUrl) return res.status(400).json({ error: 'Пустое сообщение' });
    const message = sendMessage(Number(req.params.id), req.user.tgId, { text, imageDataUrl, imageName });
    const deal = getDealById(Number(req.params.id), req.user.tgId);
    if (deal) {
      const otherId = Number(deal.buyer_tg_id) === Number(req.user.tgId)
        ? Number(deal.seller_tg_id)
        : Number(deal.buyer_tg_id);
      const shortCaption = text ? text.slice(0, 140) : '';
      const notifyText = message.message_type === 'photo'
        ? `Новое фото в сделке #${deal.id} от ${usernameOrFallback(usernameForUser(deal, req.user.tgId))}${shortCaption ? `: ${shortCaption}` : '.'}`
        : `Новое сообщение в сделке #${deal.id} от ${usernameOrFallback(usernameForUser(deal, req.user.tgId))}: ${text.slice(0, 180)}`;
      sendBotMessage(
        otherId,
        notifyText
      );
    }
    return res.status(201).json({ message });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/deals/:id/review', (req, res) => {
  try {
    const review = createReview({
      dealId: Number(req.params.id),
      authorTgId: req.user.tgId,
      rating: req.body.rating,
      text: req.body.text
    });
    const deal = getDealById(Number(req.params.id), req.user.tgId);
    if (deal) {
      sendSystemMessage(
        deal.id,
        `Система: ${dealSystemActorLine(deal, req.user.tgId)} оставил отзыв ${Number(review.rating)}/5.`
      );
      const otherId = Number(deal.buyer_tg_id) === Number(req.user.tgId)
        ? Number(deal.seller_tg_id)
        : Number(deal.buyer_tg_id);
      sendBotMessage(
        otherId,
        `По сделке #${deal.id} ${usernameOrFallback(usernameForUser(deal, req.user.tgId))} оставил отзыв ${Number(review.rating)}/5.`
      );
      sendBotMessage(Number(req.user.tgId), `Вы оставили отзыв по сделке #${deal.id}: ${Number(review.rating)}/5.`);
    }
    return res.status(201).json({ review });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.get('/finance/rates', (_req, res) => {
  return res.json({ rates: getRates() });
});

router.get('/finance/history', (req, res) => {
  const store = loadStore();
  const items = (store.payments || [])
    .filter((p) => Number(p.user_tg_id) === Number(req.user.tgId))
    .sort((a, b) => Number(b.id) - Number(a.id))
    .slice(0, 100)
    .map((p) => ({
      id: p.id,
      type: p.type,
      status: p.status,
      amountRub: Number(p.amount_rub || 0),
      amountAsset: p.amount_asset || null,
      assetCode: p.asset_code || null,
      methodLabel: p.meta?.methodLabel || null,
      cancelReason: p.meta?.cancelReason || null,
      createdAt: p.created_at
    }));
  return res.json({ items });
});

router.post('/payments/stars/link', async (req, res) => {
  try {
    const result = await createStarsTopup({
      userTgId: req.user.tgId,
      rubAmount: req.body.rubAmount
    });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/payments/stars', async (req, res) => {
  try {
    const result = await createStarsTopup({
      userTgId: req.user.tgId,
      rubAmount: req.body.rubAmount
    });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/payments/crypto/link', async (req, res) => {
  try {
    const result = await createCryptoInvoice({
      userTgId: req.user.tgId,
      rubAmount: req.body.rubAmount
    });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/payments/crypto', async (req, res) => {
  try {
    const result = await createCryptoInvoice({
      userTgId: req.user.tgId,
      rubAmount: req.body.rubAmount
    });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/payments/crypto/check', async (req, res) => {
  try {
    const result = await checkCryptoInvoice({
      userTgId: req.user.tgId,
      invoiceId: Number(req.body.invoiceId)
    });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/payments/card/instructions', (req, res) => {
  try {
    const rubAmount = Number(req.body.rubAmount);
    if (!Number.isFinite(rubAmount) || rubAmount < 500) {
      return res.status(400).json({ error: 'Минимальная сумма для карты: 500 RUB' });
    }
    if (rubAmount > 50000) {
      return res.status(400).json({ error: 'Максимальная сумма для карты: 50 000 RUB в сутки' });
    }

    const text = [
      'Банковская карта (РФ, до 30 мин)',
      '',
      'Инструкция:',
      '',
      'Переведите нужную сумму на одну из наших карт:',
      '',
      'Т-Банк',
      'Номер карты: 5536 9138 2745 1290',
      'Получатель: Козловский Д.А.',
      '',
      'Сбербанк',
      'Номер карты: 4276 3800 1234 5678',
      'Получатель: Козловский Дмитрий Андреевич',
      '',
      'После перевода откройте чат с поддержкой: @officialfpsupportbot',
      '',
      'Отправьте в чат:',
      '1) Чек (скриншот или фото перевода)',
      `2) Кодовую фразу: fp-${Math.round(rubAmount)} (например, fp-1500)`,
      '',
      'В течение 30 минут после проверки чека баланс будет пополнен вручную.',
      '',
      'Комиссия: 0% (вы получаете ровно ту сумму, которую перевели)',
      'Минимальная сумма: 500 RUB',
      'Максимальная сумма: 50 000 RUB в сутки'
    ].join('\n');

    sendBotMessage(req.user.tgId, text);
    return res.status(201).json({ ok: true, message: 'Инструкция отправлена вам в Telegram-бот' });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/withdrawals', (req, res) => {
  try {
    const result = createWithdrawRequest({
      userTgId: req.user.tgId,
      method: req.body.method,
      details: req.body.details,
      amountRub: req.body.amountRub
    });
    const withdrawText = createWithdrawNotificationText(result.payment);
    sendBotMessage(req.user.tgId, withdrawText);
    sendBotMessageMany(
      ADMIN_NOTIFY_IDS,
      createWithdrawAdminText(result.payment, usernameOrFallback(req.user.username, String(req.user.tgId))),
      { reply_markup: buildWithdrawAdminReplyMarkup(result.payment.id, result.payment.status) }
    );

    return res.status(201).json({
      ok: true,
      message: 'Заявка на вывод создана. Статус: Проверка.',
      fee: result.fee,
      payout: result.payout
    });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/promo/claim', (req, res) => {
  try {
    const result = claimPromoCode({
      userTgId: req.user.tgId,
      code: req.body.code
    });
    return res.status(201).json({ ok: true, amountRub: result.amountRub });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

module.exports = router;



