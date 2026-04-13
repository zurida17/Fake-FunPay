require('dotenv').config();
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { Telegraf, Markup } = require('telegraf');
const { initDb } = require('../db/init');
const {
  processStarsSuccessfulPayment
} = require('../services/paymentsService');
const { upsertUser, isUserBanned, banUserByUsername, unbanUserByUsername } = require('../services/usersService');

const token = process.env.BOT_TOKEN;
if (!token) throw new Error('BOT_TOKEN is required');

const SUPPORT_HANDLE = process.env.SUPPORT_HANDLE || '@officialfpsupportbot';
const SUPPORT_OWNER_ID = Number(process.env.SUPPORT_OWNER_ID || '1960372299');
const SUPPORT_BOT_TOKEN = process.env.SUPPORT_BOT_TOKEN || '';
const DEFAULT_ADMIN_IDS = [SUPPORT_OWNER_ID, 8100363462, 8784546716];
const MAIN_ADMIN_IDS = Array.from(new Set(
  String(process.env.MAIN_ADMIN_IDS || '')
    .split(',')
    .map((x) => Number(String(x).trim()))
    .filter((x) => Number.isFinite(x) && x > 0)
    .concat(DEFAULT_ADMIN_IDS)
));

initDb();
const mainBot = new Telegraf(token);
const supportBot = SUPPORT_BOT_TOKEN ? new Telegraf(SUPPORT_BOT_TOKEN) : null;

function isAdmin(id) {
  return MAIN_ADMIN_IDS.includes(Number(id));
}

mainBot.use(async (ctx, next) => {
  const uid = Number(ctx.from?.id || 0);
  if (!uid) return next();
  if (isAdmin(uid)) return next();
  if (isUserBanned(uid)) {
    await ctx.reply('Ваш доступ к сервису ограничен.');
    return;
  }
  return next();
});

function getMiniAppUrl() {
  return process.env.MINI_APP_URL || 'https://example.com';
}

function isPrivateChat(ctx) {
  return ctx.chat?.type === 'private';
}

function startInlineKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.webApp('Открыть !Фейк! Deals', getMiniAppUrl())],
    [Markup.button.url('Наш канал', 'https://t.me/+usygnL0GrwY4OTUy')],
    [Markup.button.url('Поддержка', `https://t.me/${String(SUPPORT_HANDLE).replace('@', '')}`)]
  ]);
}

async function claimPromoViaBridge(tgId, code) {
  const secret = process.env.BOT_BRIDGE_SECRET || '';
  const base = getMiniAppUrl();
  if (!secret || !base.startsWith('http')) throw new Error('Команда недоступна.');

  const { data } = await axios.post(
    `${base.replace(/\/+$/, '')}/api/bot/promo-claim`,
    { tgId, code },
    { headers: { 'x-bot-secret': secret, 'x-bot-token': process.env.BOT_TOKEN || '' }, timeout: 12000 }
  );

  return data;
}

async function updateWithdrawViaBridge({ paymentId, status, adminTgId, reason = '' }) {
  const secret = process.env.BOT_BRIDGE_SECRET || '';
  const base = getMiniAppUrl();
  if (!secret || !base.startsWith('http')) throw new Error('Команда недоступна.');

  const { data } = await axios.post(
    `${base.replace(/\/+$/, '')}/api/bot/withdraw-status`,
    { paymentId, status, adminTgId, reason },
    { headers: { 'x-bot-secret': secret, 'x-bot-token': process.env.BOT_TOKEN || '' }, timeout: 12000 }
  );

  return data;
}

mainBot.start(async (ctx) => {
  upsertUser(ctx.from);
  if (!isPrivateChat(ctx)) {
    await ctx.reply('В этом чате доступны только уведомления о сделках и команды /ban, /unban.');
    return;
  }
  try {
    await ctx.telegram.setChatMenuButton({ menu_button: { type: 'commands' } });
  } catch (e) {
    console.error('reset menu button failed:', e.message);
  }

  const caption = [
    '!Фейк! Deals - официальный бот безопасных сделок в Telegram.',
    '',
    'Здесь вы можете:',
    '- создавать и принимать сделки;',
    '- общаться в чате сделки;',
    '- пополнять баланс и выводить средства;',
    '- получать уведомления о каждом этапе сделки.',
    '',
    'Средства покупателя замораживаются и переводятся продавцу только после подтверждения получения товара.',
    '',
    'При первом запуске Mini App откроется пошаговое приветствие с подсказками по сделкам, чату и выводу.',
    'Перед началом работы нужно будет открыть пользовательское соглашение и подтвердить, что вы его прочитали.',
    '',
    'Запусти приложение по кнопке ниже.'
  ].join('\n');

  const coverUrl = `${getMiniAppUrl().replace(/\/+$/, '')}/assets/start_photo.jpg?v=20260408-17`;
  const localCoverPath = path.resolve(__dirname, '../../public/assets/start_photo.jpg');

  try {
    await ctx.replyWithPhoto({ source: localCoverPath }, { caption, ...startInlineKeyboard() });
  } catch (_error) {
    try {
      await ctx.replyWithPhoto(coverUrl, { caption, ...startInlineKeyboard() });
    } catch (_e2) {
      await ctx.reply(caption, startInlineKeyboard());
    }
  }
});

mainBot.command('app', async (ctx) => {
  if (!isPrivateChat(ctx)) {
    await ctx.reply('Mini App открывается только в личном чате с ботом.');
    return;
  }
  await ctx.reply('Открыть mini app:', startInlineKeyboard());
});

mainBot.command('ban', async (ctx) => {
  if (!isAdmin(ctx.from?.id)) {
    await ctx.reply('Команда доступна только администратору.');
    return;
  }
  const raw = String(ctx.message?.text || '');
  const username = raw.split(' ').slice(1).join(' ').trim().replace(/^@+/, '');
  if (!username) {
    await ctx.reply('Использование: /ban @username');
    return;
  }
  try {
    const user = banUserByUsername(username, ctx.from.id);
    await ctx.reply(`Пользователь @${user.username || username} заблокирован.`);
  } catch (error) {
    await ctx.reply(error.message || 'Не удалось выполнить бан.');
  }
});

mainBot.command('unban', async (ctx) => {
  if (!isAdmin(ctx.from?.id)) {
    await ctx.reply('Команда доступна только администратору.');
    return;
  }
  const raw = String(ctx.message?.text || '');
  const username = raw.split(' ').slice(1).join(' ').trim().replace(/^@+/, '');
  if (!username) {
    await ctx.reply('Использование: /unban @username');
    return;
  }
  try {
    const user = unbanUserByUsername(username);
    await ctx.reply(`Пользователь @${user.username || username} разблокирован.`);
  } catch (error) {
    await ctx.reply(error.message || 'Не удалось выполнить разбан.');
  }
});

mainBot.hears(/^нищий$/i, async (ctx) => {
  try {
    upsertUser(ctx.from);
    const result = await claimPromoViaBridge(ctx.from.id, 'нищий');
    await ctx.reply(`Баланс пополнен на +${Number(result.amountRub || 5000).toFixed(0)} RUB`);
  } catch (error) {
    const msg = error?.response?.data?.error || error.message || 'Команда недоступна.';
    await ctx.reply(msg);
  }
});

mainBot.action(/^wd:(\d+):(checking|processing|completed|cancelled)$/, async (ctx) => {
  if (!isAdmin(ctx.from?.id)) {
    await ctx.answerCbQuery('Недоступно', { show_alert: true });
    return;
  }

  const paymentId = Number(ctx.match[1]);
  const nextStatus = String(ctx.match[2]);

  if (nextStatus === 'cancelled') {
    setPendingWithdrawCancel(ctx.from.id, {
      paymentId,
      chatId: ctx.callbackQuery?.message?.chat?.id || 0,
      messageId: ctx.callbackQuery?.message?.message_id || 0
    });
    await ctx.answerCbQuery('Отправьте причину отмены');
    await ctx.reply(`Напишите причину отмены для заявки #${paymentId} одним сообщением.`);
    return;
  }

  try {
    const result = await updateWithdrawViaBridge({
      paymentId,
      status: nextStatus,
      adminTgId: ctx.from.id
    });
    if (!result.statusChanged) {
      await ctx.answerCbQuery('Статус уже установлен');
    } else {
      await ctx.answerCbQuery(`Статус обновлен`);
    }
    await ctx.editMessageText(
      result.adminText,
      { reply_markup: result.replyMarkup || { inline_keyboard: [] } }
    );
  } catch (error) {
    const msg = error?.response?.data?.error || error.message || 'Не удалось обновить статус';
    await ctx.answerCbQuery(msg, { show_alert: true });
  }
});

mainBot.on('pre_checkout_query', async (ctx) => {
  await ctx.answerPreCheckoutQuery(true);
});

mainBot.on('successful_payment', async (ctx) => {
  try {
    const payload = ctx.message.successful_payment.invoice_payload;
    const result = processStarsSuccessfulPayment({ payload, tgId: ctx.from.id });
    if (result.alreadyProcessed) {
      await ctx.reply('Платеж уже был зачислен ранее.');
      return;
    }
    await ctx.reply(`Пополнение выполнено: +${Number(result.creditedRub).toFixed(2)} RUB`);
  } catch (error) {
    await ctx.reply(`Платеж получен, но автозачисление не прошло: ${error.message}`);
  }
});

const supportStatePath = path.resolve(process.cwd(), 'data', 'support_state.json');
function ensureSupportState() {
  const dir = path.dirname(supportStatePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(supportStatePath)) {
    fs.writeFileSync(supportStatePath, JSON.stringify({ nextTicketId: 1, sessions: {}, ticketToUser: {} }, null, 2), 'utf8');
  }
}
function loadSupportState() {
  ensureSupportState();
  try {
    return JSON.parse(fs.readFileSync(supportStatePath, 'utf8'));
  } catch {
    return { nextTicketId: 1, sessions: {}, ticketToUser: {} };
  }
}
function saveSupportState(state) {
  ensureSupportState();
  fs.writeFileSync(supportStatePath, JSON.stringify(state, null, 2), 'utf8');
}
function withSupportState(mutator) {
  const state = loadSupportState();
  const result = mutator(state);
  saveSupportState(state);
  return result;
}
function setAwaiting(userId, topicKey, topicName) {
  withSupportState((state) => {
    state.sessions[String(userId)] = { awaiting: true, topicKey, topicName };
  });
}
function getSession(userId) {
  const state = loadSupportState();
  return state.sessions[String(userId)] || { awaiting: false, topicKey: null, topicName: null };
}
function createTicket(userId) {
  return withSupportState((state) => {
    const id = Number(state.nextTicketId || 1);
    state.nextTicketId = id + 1;
    state.ticketToUser[String(id)] = Number(userId);
    return id;
  });
}
function userByTicket(ticketId) {
  const state = loadSupportState();
  return Number(state.ticketToUser[String(ticketId)] || 0);
}

const withdrawAdminStatePath = path.resolve(process.cwd(), 'data', 'withdraw_admin_state.json');
function ensureWithdrawAdminState() {
  const dir = path.dirname(withdrawAdminStatePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(withdrawAdminStatePath)) {
    fs.writeFileSync(withdrawAdminStatePath, JSON.stringify({ pendingCancel: {} }, null, 2), 'utf8');
  }
}
function loadWithdrawAdminState() {
  ensureWithdrawAdminState();
  try {
    return JSON.parse(fs.readFileSync(withdrawAdminStatePath, 'utf8'));
  } catch {
    return { pendingCancel: {} };
  }
}
function saveWithdrawAdminState(state) {
  ensureWithdrawAdminState();
  fs.writeFileSync(withdrawAdminStatePath, JSON.stringify(state, null, 2), 'utf8');
}
function setPendingWithdrawCancel(adminId, payload) {
  const state = loadWithdrawAdminState();
  state.pendingCancel[String(adminId)] = payload;
  saveWithdrawAdminState(state);
}
function getPendingWithdrawCancel(adminId) {
  const state = loadWithdrawAdminState();
  return state.pendingCancel[String(adminId)] || null;
}
function clearPendingWithdrawCancel(adminId) {
  const state = loadWithdrawAdminState();
  delete state.pendingCancel[String(adminId)];
  saveWithdrawAdminState(state);
}

const supportText = {
  fin_topup: 'Пополнение: Stars, CryptoBot или карта. При переводе на карту отправьте чек и кодовую фразу fp-СУММА.',
  fin_withdraw: 'Вывод: карта / Stars / USDT TRC20. Комиссия 5%, обработка до 7 рабочих дней.',
  fin_missing: 'Если деньги не пришли: проверьте статус платежа, затем приложите чек или инвойс.',
  fin_bonus: 'Баланс и бонусы отображаются в профиле. По акциям начисления видны после обновления данных.',
  deal_create: 'Создание сделки: Сделки -> Новая сделка -> укажите роль, сумму, @username, описание.',
  deal_accept: 'Принятие: найдите приглашение в Сделках и нажмите Принять.',
  deal_find_user: 'Проверьте @username и то, что пользователь хотя бы раз открывал Mini App.',
  deal_money_not_active: 'Если деньги списались, но статус не активен, укажите номер сделки в обращении.',
  deal_complete: 'Только покупатель завершает сделку кнопкой Подтвердить получение.',
  deal_cancel: 'До завершения сделку можно отменить, средства вернутся покупателю.',
  deal_dispute: 'Для спора нужны доказательства из чата сделки. Приложите номер сделки и описание.',
  profile_rating: 'Рейтинг считается по отзывам после завершенных сделок.',
  profile_review: 'Отзыв оставляется в чате завершенной сделки (оценка 1-5 + текст).',
  profile_edit_review: 'Изменение отзыва недоступно, но можно отправить комментарий оператору.',
  profile_delete: 'Удаление аккаунта через оператора: без активных сделок и с нулевым балансом.',
  tech_open: 'Если Mini App не открывается: перезапустите Telegram, очистите кеш и попробуйте снова.',
  tech_white: 'Белый экран: закройте Mini App и откройте снова через /start.',
  tech_auth: 'Ошибка авторизации: запускайте Mini App только из бота.',
  tech_notify: 'Проверьте, что бот не заблокирован и уведомления Telegram включены.',
  other_privacy: 'Политика конфиденциальности: команда /privacy.',
  other_terms: 'Пользовательское соглашение: команда /terms.',
  other_complaint: 'Жалоба: укажите номер сделки, @username и приложите скриншоты из чата сделки.',
  other_misc: 'Напишите ваш вопрос в свободной форме.'
};

function supportMainKb() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('📁 Финансы', 'menu:fin')],
    [Markup.button.callback('📁 Сделки', 'menu:deal')],
    [Markup.button.callback('📁 Профиль', 'menu:profile')],
    [Markup.button.callback('📁 Технические проблемы', 'menu:tech')],
    [Markup.button.callback('📁 Другое', 'menu:other')]
  ]);
}
function subKb(cat) {
  const map = {
    fin: [['Пополнение баланса', 'fin_topup'], ['Вывод средств', 'fin_withdraw'], ['Не пришли деньги', 'fin_missing'], ['Баланс и бонусы', 'fin_bonus']],
    deal: [['Как создать сделку', 'deal_create'], ['Как принять приглашение', 'deal_accept'], ['Не могу найти пользователя', 'deal_find_user'], ['Деньги списали, но сделка не активна', 'deal_money_not_active'], ['Как завершить сделку', 'deal_complete'], ['Как отменить сделку', 'deal_cancel'], ['Спор с продавцом/покупателем', 'deal_dispute']],
    profile: [['Рейтинг и отзывы', 'profile_rating'], ['Как оставить отзыв', 'profile_review'], ['Можно изменить отзыв', 'profile_edit_review'], ['Как удалить аккаунт', 'profile_delete']],
    tech: [['Не открывается Mini App', 'tech_open'], ['Белый экран', 'tech_white'], ['Ошибка авторизации', 'tech_auth'], ['Не приходят уведомления', 'tech_notify']],
    other: [['Политика конфиденциальности', 'other_privacy'], ['Пользовательское соглашение', 'other_terms'], ['Жалоба на пользователя', 'other_complaint'], ['Другое', 'other_misc']]
  };
  const rows = (map[cat] || []).map(([label, key]) => [Markup.button.callback(`🔹 ${label}`, `topic:${key}`)]);
  rows.push([Markup.button.callback('⬅️ Назад', 'menu:root')]);
  return Markup.inlineKeyboard(rows);
}
function topicKb() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('Связаться с поддержкой', 'support:contact')],
    [Markup.button.callback('⬅️ Назад', 'menu:root')]
  ]);
}
function randMod() {
  return Math.floor(Math.random() * 100) + 1;
}
async function sendSupportReply(userId, text) {
  await supportBot.telegram.sendMessage(Number(userId), `Вам отвечает модератор #${randMod()}\n\n${text}`);
}
async function forwardToOwner(ctx, ticketId, topicName) {
  const user = ctx.from || {};
  const meta = [
    `📩 Новое обращение #${ticketId}`,
    `Тема: ${topicName || 'Без темы'}`,
    `UID: ${user.id}`,
    `Username: ${user.username ? '@' + user.username : '-'}`,
    `Имя: ${[user.first_name, user.last_name].filter(Boolean).join(' ') || '-'}`
  ].join('\n');
  await supportBot.telegram.sendMessage(SUPPORT_OWNER_ID, meta);
  try {
    await ctx.forwardMessage(SUPPORT_OWNER_ID);
  } catch {
    const text = ctx.message?.text || ctx.message?.caption || '[медиа без подписи]';
    await supportBot.telegram.sendMessage(SUPPORT_OWNER_ID, text);
  }
  await supportBot.telegram.sendMessage(SUPPORT_OWNER_ID, `Ответ: /reply ${ticketId} ваш текст`);
}

if (supportBot) {
  supportBot.start(async (ctx) => {
    await ctx.reply('🔧 Поддержка !Фейк! Deals\nВыберите категорию вопроса:', supportMainKb());
  });

  supportBot.action('menu:root', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.editMessageText('🔧 Поддержка !Фейк! Deals\nВыберите категорию вопроса:', supportMainKb());
  });

  ['fin', 'deal', 'profile', 'tech', 'other'].forEach((cat) => {
    supportBot.action(`menu:${cat}`, async (ctx) => {
      await ctx.answerCbQuery();
      await ctx.editMessageText('Выберите подкатегорию:', subKb(cat));
    });
  });

  supportBot.action(/^topic:(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const topicKey = ctx.match[1];
    const text = supportText[topicKey] || 'Опишите вопрос подробнее.';
    setAwaiting(ctx.from.id, topicKey, topicKey);
    await ctx.editMessageText(`${text}\n\n📝 Нажмите кнопку ниже, чтобы отправить обращение оператору.`, topicKb());
  });

  supportBot.action('support:contact', async (ctx) => {
    await ctx.answerCbQuery('Жду ваше сообщение');
    const session = getSession(ctx.from.id);
    setAwaiting(ctx.from.id, session.topicKey || 'manual', session.topicName || 'manual');
    await ctx.reply('Напишите сообщение или отправьте фото с описанием проблемы.');
  });

  supportBot.command('reply', async (ctx) => {
    if (Number(ctx.from.id) !== SUPPORT_OWNER_ID) return;
    const parts = String(ctx.message.text || '').split(' ');
    const ticketId = Number(parts[1]);
    const text = parts.slice(2).join(' ').trim();
    if (!ticketId || !text) {
      await ctx.reply('Использование: /reply <ticketId> <текст>');
      return;
    }
    const uid = userByTicket(ticketId);
    if (!uid) {
      await ctx.reply('Тикет не найден');
      return;
    }
    await sendSupportReply(uid, text);
    await ctx.reply(`Отправлено пользователю UID ${uid}`);
  });

  supportBot.on(['text', 'photo', 'document'], async (ctx) => {
    if (Number(ctx.from.id) === SUPPORT_OWNER_ID) return;

    const session = getSession(ctx.from.id);
    if (!session.awaiting) {
      await ctx.reply('Сначала выберите категорию обращения:', supportMainKb());
      return;
    }

    const ticketId = createTicket(ctx.from.id);
    await forwardToOwner(ctx, ticketId, session.topicName || session.topicKey);
    await ctx.reply(`Ваше обращение #${ticketId} передано оператору. Ожидайте ответ в этом чате.`);
  });
}

mainBot.on('text', async (ctx, next) => {
  const adminId = Number(ctx.from?.id || 0);
  if (!isAdmin(adminId)) return next();

  const pending = getPendingWithdrawCancel(adminId);
  if (!pending) return next();

  const reason = String(ctx.message?.text || '').trim();
  if (!reason) {
    await ctx.reply('Напишите причину отмены текстом.');
    return;
  }

  try {
    const result = await updateWithdrawViaBridge({
      paymentId: pending.paymentId,
      status: 'cancelled',
      adminTgId: adminId,
      reason
    });
    clearPendingWithdrawCancel(adminId);

    if (pending.chatId && pending.messageId) {
      await ctx.telegram.editMessageText(
        pending.chatId,
        pending.messageId,
        undefined,
        result.adminText,
        { reply_markup: result.replyMarkup || { inline_keyboard: [] } }
      );
    }

    await ctx.reply(`Заявка #${result.payment.id} отменена.`);
  } catch (error) {
    const msg = error?.response?.data?.error || error.message || 'Не удалось отменить заявку.';
    await ctx.reply(msg);
  }
});

mainBot.launch({ dropPendingUpdates: true }).then(() => console.log('Main bot polling started'));
if (supportBot) {
  supportBot.launch({ dropPendingUpdates: true }).then(() => console.log('Support bot polling started'));
}

process.once('SIGINT', () => {
  mainBot.stop('SIGINT');
  if (supportBot) supportBot.stop('SIGINT');
});
process.once('SIGTERM', () => {
  mainBot.stop('SIGTERM');
  if (supportBot) supportBot.stop('SIGTERM');
});

