const { loadStore, mutate } = require('../db/store');
const { getUserByTgId, getUserByUsername, updateDealsCount, recalcUserRating } = require('./usersService');

function nowIso() {
  return new Date().toISOString();
}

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

function buildPromoReviewVariant(seed) {
  const author = PROMO_REVIEW_AUTHORS[Math.abs(Number(seed) * 5 + 3) % PROMO_REVIEW_AUTHORS.length];
  const text = PROMO_REVIEW_TEXTS[Math.abs(Number(seed) * 7 + 11) % PROMO_REVIEW_TEXTS.length];
  return {
    authorUsername: author.username,
    authorFirstName: author.firstName,
    text,
    rating: Math.abs(Number(seed) * 13 + 17) % 10 === 0 ? 4 : 5
  };
}

function createDeal({ creatorTgId, counterpartyUsername, role, amountRub, title, description }) {
  const creator = getUserByTgId(creatorTgId);
  if (!creator) throw new Error('Creator not found');

  const counterparty = getUserByUsername(counterpartyUsername);
  if (!counterparty) throw new Error('Пользователь не найден. Он должен хотя бы 1 раз открыть mini app.');
  if (Number(counterparty.tg_id) === Number(creatorTgId)) throw new Error('Нельзя создать сделку с самим собой');

  const amount = Number(amountRub);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Некорректная сумма сделки');

  const normalizedRole = role === 'seller' ? 'seller' : 'buyer';
  const sellerTgId = normalizedRole === 'seller' ? Number(creatorTgId) : Number(counterparty.tg_id);
  const buyerTgId = normalizedRole === 'buyer' ? Number(creatorTgId) : Number(counterparty.tg_id);

  const deal = mutate((store) => {
    const id = store.counters.dealId++;
    const item = {
      id,
      title,
      description: description || null,
      amount_rub: amount,
      escrow_amount: amount,
      escrow_held: false,
      buyer_tg_id: buyerTgId,
      seller_tg_id: sellerTgId,
      created_by_tg_id: Number(creatorTgId),
      status: 'invite',
      created_at: nowIso(),
      updated_at: nowIso()
    };
    store.deals.push(item);
    return item;
  });

  updateDealsCount(creatorTgId);
  updateDealsCount(counterparty.tg_id);
  return getDealById(deal.id, creatorTgId);
}

function attachUserFields(deal, store, viewerTgId = null) {
  const buyer = store.users.find((u) => Number(u.tg_id) === Number(deal.buyer_tg_id));
  const seller = store.users.find((u) => Number(u.tg_id) === Number(deal.seller_tg_id));
  const myReviewExists = viewerTgId
    ? store.reviews.some((r) => Number(r.deal_id) === Number(deal.id) && Number(r.author_tg_id) === Number(viewerTgId))
    : false;
  return {
    ...deal,
    buyer_username: buyer?.username || null,
    seller_username: seller?.username || null,
    buyer_first_name: buyer?.first_name || null,
    seller_first_name: seller?.first_name || null,
    my_review_exists: myReviewExists
  };
}

function getDealById(dealId, viewerTgId) {
  const store = loadStore();
  const deal = store.deals.find((d) => Number(d.id) === Number(dealId));
  if (!deal) return null;
  if (viewerTgId && Number(deal.buyer_tg_id) !== Number(viewerTgId) && Number(deal.seller_tg_id) !== Number(viewerTgId)) return null;
  return attachUserFields(deal, store, viewerTgId);
}

function listDeals(tgId, filter) {
  const store = loadStore();
  let items = store.deals.filter((d) => Number(d.buyer_tg_id) === Number(tgId) || Number(d.seller_tg_id) === Number(tgId));

  if (filter === 'active') items = items.filter((d) => d.status === 'active');
  if (filter === 'completed') items = items.filter((d) => d.status === 'completed');
  if (filter === 'cancelled') items = items.filter((d) => d.status === 'cancelled');
  if (filter === 'invitations') items = items.filter((d) => d.status === 'invite');
  if (filter === 'incoming_invites') items = items.filter((d) => d.status === 'invite' && Number(d.created_by_tg_id) !== Number(tgId));
  if (filter === 'outgoing_invites') items = items.filter((d) => d.status === 'invite' && Number(d.created_by_tg_id) === Number(tgId));

  items.sort((a, b) => Number(b.id) - Number(a.id));
  return items.map((d) => attachUserFields(d, store, tgId));
}

function updateDealStatus(dealId, tgId, nextStatus) {
  const deal = getDealById(dealId, tgId);
  if (!deal) throw new Error('Сделка не найдена');

  if (nextStatus === 'active') {
    if (deal.status !== 'invite') throw new Error('Можно принять только приглашение');
    if (Number(deal.created_by_tg_id) === Number(tgId)) throw new Error('Нельзя принять свое приглашение');

    mutate((store) => {
      const target = store.deals.find((d) => Number(d.id) === Number(dealId));
      const buyer = store.users.find((u) => Number(u.tg_id) === Number(target.buyer_tg_id));
      if (!buyer) throw new Error('Покупатель не найден');
      if (Number(buyer.balance_rub) < Number(target.amount_rub)) {
        throw new Error('Недостаточно средств у покупателя для активации сделки');
      }
      buyer.balance_rub = Number((Number(buyer.balance_rub) - Number(target.amount_rub)).toFixed(2));
      buyer.updated_at = nowIso();

      target.status = 'active';
      target.escrow_amount = Number(target.amount_rub);
      target.escrow_held = true;
      target.updated_at = nowIso();
    });

    return getDealById(dealId, tgId);
  }

  if (nextStatus === 'completed') {
    if (deal.status !== 'active') throw new Error('Завершить можно только активную сделку');
    if (Number(deal.buyer_tg_id) !== Number(tgId)) throw new Error('Только покупатель может подтвердить получение и завершить сделку');

    mutate((store) => {
      const target = store.deals.find((d) => Number(d.id) === Number(dealId));
      const seller = store.users.find((u) => Number(u.tg_id) === Number(target.seller_tg_id));
      if (!seller) throw new Error('Продавец не найден');

      if (target.escrow_held) {
        seller.balance_rub = Number((Number(seller.balance_rub) + Number(target.escrow_amount || target.amount_rub)).toFixed(2));
        seller.updated_at = nowIso();
      }

      target.escrow_held = false;
      target.status = 'completed';
      target.updated_at = nowIso();
    });

    return getDealById(dealId, tgId);
  }

  if (nextStatus === 'cancelled') {
    if (deal.status === 'completed') throw new Error('Завершенную сделку нельзя отменить');

    mutate((store) => {
      const target = store.deals.find((d) => Number(d.id) === Number(dealId));

      if (target.escrow_held) {
        const buyer = store.users.find((u) => Number(u.tg_id) === Number(target.buyer_tg_id));
        if (buyer) {
          buyer.balance_rub = Number((Number(buyer.balance_rub) + Number(target.escrow_amount || target.amount_rub)).toFixed(2));
          buyer.updated_at = nowIso();
        }
      }

      target.escrow_held = false;
      target.status = 'cancelled';
      target.updated_at = nowIso();
    });

    return getDealById(dealId, tgId);
  }

  throw new Error('Некорректный статус');
}

function listMessages(dealId, tgId) {
  const deal = getDealById(dealId, tgId);
  if (!deal) throw new Error('Нет доступа к сделке');

  const store = loadStore();
  return store.messages
    .filter((m) => Number(m.deal_id) === Number(dealId))
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map((m) => {
      const user = store.users.find((u) => Number(u.tg_id) === Number(m.sender_tg_id));
      return {
        ...m,
        text: String(m.text || ''),
        username: user?.username || null,
        first_name: user?.first_name || null,
        message_type: m.message_type || 'user',
        image_data_url: m.image_data_url || null,
        image_name: m.image_name || null
      };
    });
}

function normalizeMessagePayload(payload) {
  const text = String(payload?.text || '').trim();
  const imageDataUrl = String(payload?.imageDataUrl || '').trim();
  const imageName = String(payload?.imageName || '').trim();

  if (!text && !imageDataUrl) {
    throw new Error('Пустое сообщение');
  }

  if (!imageDataUrl) {
    return {
      text,
      imageDataUrl: null,
      imageName: null,
      messageType: 'user'
    };
  }

  if (!/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(imageDataUrl)) {
    throw new Error('Некорректный формат фото');
  }

  if (Buffer.byteLength(imageDataUrl, 'utf8') > 8 * 1024 * 1024) {
    throw new Error('Фото слишком большое');
  }

  return {
    text,
    imageDataUrl,
    imageName: imageName.slice(0, 120) || 'photo.jpg',
    messageType: 'photo'
  };
}

function sendMessage(dealId, tgId, payload) {
  const deal = getDealById(dealId, tgId);
  if (!deal) throw new Error('Нет доступа к сделке');
  if (deal.status === 'completed') throw new Error('Сделка завершена. Чат доступен только для чтения');
  const normalized = normalizeMessagePayload(payload);

  return mutate((store) => {
    const id = store.counters.messageId++;
    const item = {
      id,
      deal_id: Number(dealId),
      sender_tg_id: Number(tgId),
      text: normalized.text,
      message_type: normalized.messageType,
      image_data_url: normalized.imageDataUrl,
      image_name: normalized.imageName,
      created_at: nowIso()
    };
    store.messages.push(item);
    const user = store.users.find((u) => Number(u.tg_id) === Number(tgId));
    return {
      ...item,
      username: user?.username || null,
      first_name: user?.first_name || null,
      image_data_url: item.image_data_url || null,
      image_name: item.image_name || null
    };
  });
}

function sendSystemMessage(dealId, text) {
  const messageText = String(text || '').trim();
  if (!messageText) return null;
  return mutate((store) => {
    const id = store.counters.messageId++;
    const item = {
      id,
      deal_id: Number(dealId),
      sender_tg_id: 0,
      text: messageText,
      message_type: 'system',
      created_at: nowIso()
    };
    store.messages.push(item);
    return item;
  });
}

function createReview({ dealId, authorTgId, rating, text }) {
  const store = loadStore();
  const deal = store.deals.find((d) => Number(d.id) === Number(dealId));
  if (!deal) throw new Error('Сделка не найдена');
  if (deal.status !== 'completed') throw new Error('Оставить отзыв можно только по завершенной сделке');

  const isParticipant = Number(deal.buyer_tg_id) === Number(authorTgId) || Number(deal.seller_tg_id) === Number(authorTgId);
  if (!isParticipant) throw new Error('Нет доступа к сделке');

  const mark = Number(rating);
  if (!Number.isFinite(mark) || mark < 1 || mark > 5) throw new Error('Оценка должна быть от 1 до 5');

  const reviewText = String(text || '').trim();
  if (reviewText.length < 3) throw new Error('Отзыв слишком короткий');

  const existing = store.reviews.find((r) => Number(r.deal_id) === Number(dealId) && Number(r.author_tg_id) === Number(authorTgId));
  if (existing) throw new Error('Вы уже оставили отзыв по этой сделке');

  const targetTgId = Number(deal.buyer_tg_id) === Number(authorTgId)
    ? Number(deal.seller_tg_id)
    : Number(deal.buyer_tg_id);

  const created = mutate((next) => {
    const id = next.counters.reviewId++;
    const row = {
      id,
      deal_id: Number(dealId),
      author_tg_id: Number(authorTgId),
      target_tg_id: targetTgId,
      rating: mark,
      text: reviewText,
      created_at: nowIso()
    };
    next.reviews.push(row);
    return row;
  });

  recalcUserRating(targetTgId);
  return created;
}

function listReviewsForUser(tgId, limit = 10) {
  const store = loadStore();
  return store.reviews
    .filter((r) => Number(r.target_tg_id) === Number(tgId))
    .sort((a, b) => Number(b.id) - Number(a.id))
    .slice(0, limit)
    .map((r) => {
      const author = store.users.find((u) => Number(u.tg_id) === Number(r.author_tg_id));
      const promoFallback = Number(r.author_tg_id) === 0 ? buildPromoReviewVariant(r.id) : null;
      const genericText = String(r.text || '').trim();
      return {
        ...r,
        text: (!genericText || /^отличная сделка$/i.test(genericText)) && promoFallback
          ? promoFallback.text
          : genericText,
        author_username: author?.username || r.author_username || promoFallback?.authorUsername || null,
        author_first_name: author?.first_name || r.author_first_name || promoFallback?.authorFirstName || null
      };
    });
}

module.exports = {
  createDeal,
  listDeals,
  getDealById,
  updateDealStatus,
  listMessages,
  sendMessage,
  sendSystemMessage,
  createReview,
  listReviewsForUser
};
