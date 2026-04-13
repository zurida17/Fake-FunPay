const { loadStore, mutate } = require('../db/store');

function nowIso() {
  return new Date().toISOString();
}

function upsertUser(tgUser) {
  return mutate((store) => {
    const idx = store.users.findIndex((u) => Number(u.tg_id) === Number(tgUser.id));
    if (idx === -1) {
      const user = {
        tg_id: Number(tgUser.id),
        username: tgUser.username || null,
        first_name: tgUser.first_name || tgUser.firstName || null,
        last_name: tgUser.last_name || tgUser.lastName || null,
        photo_url: tgUser.photo_url || tgUser.photoUrl || null,
        balance_rub: 0,
        rating: 0,
        reviews_count: 0,
        deals_count: 0,
        successful_deals_count: 0,
        terms_accepted_at: null,
        created_at: nowIso(),
        updated_at: nowIso()
      };
      store.users.push(user);
      return user;
    }

    const existing = store.users[idx];
    existing.username = tgUser.username || existing.username;
    existing.first_name = tgUser.first_name || tgUser.firstName || existing.first_name;
    existing.last_name = tgUser.last_name || tgUser.lastName || existing.last_name;
    existing.photo_url = tgUser.photo_url || tgUser.photoUrl || existing.photo_url || null;
    existing.updated_at = nowIso();
    return existing;
  });
}

function getUserByTgId(tgId) {
  const store = loadStore();
  return store.users.find((u) => Number(u.tg_id) === Number(tgId)) || null;
}

function getUserByUsername(username) {
  const store = loadStore();
  const target = String(username || '').replace('@', '').trim().toLowerCase();
  return store.users.find((u) => String(u.username || '').toLowerCase() === target) || null;
}

function updateBalance(tgId, delta) {
  return mutate((store) => {
    const user = store.users.find((u) => Number(u.tg_id) === Number(tgId));
    if (!user) return null;
    user.balance_rub = Number((Number(user.balance_rub) + Number(delta)).toFixed(2));
    user.updated_at = nowIso();
    return user;
  });
}

function updateDealsCount(tgId) {
  return mutate((store) => {
    const user = store.users.find((u) => Number(u.tg_id) === Number(tgId));
    if (!user) return null;
    user.deals_count = store.deals.filter((d) => Number(d.buyer_tg_id) === Number(tgId) || Number(d.seller_tg_id) === Number(tgId)).length;
    user.updated_at = nowIso();
    return user;
  });
}

function recalcUserRating(tgId) {
  return mutate((store) => {
    const user = store.users.find((u) => Number(u.tg_id) === Number(tgId));
    if (!user) return null;
    const rows = store.reviews.filter((r) => Number(r.target_tg_id) === Number(tgId));
    user.reviews_count = rows.length;
    user.rating = rows.length
      ? Number((rows.reduce((acc, r) => acc + Number(r.rating || 0), 0) / rows.length).toFixed(2))
      : 0;
    user.updated_at = nowIso();
    return user;
  });
}

function isUserBanned(tgId) {
  const store = loadStore();
  return store.bans.some((b) => Number(b.tg_id) === Number(tgId));
}

function banUserByUsername(username, adminTgId) {
  const target = getUserByUsername(username);
  if (!target) throw new Error('Пользователь не найден');
  if (isUserBanned(target.tg_id)) throw new Error('Пользователь уже заблокирован');

  return mutate((store) => {
    store.bans.push({
      tg_id: Number(target.tg_id),
      username: target.username || null,
      banned_by_tg_id: Number(adminTgId),
      created_at: nowIso()
    });
    return target;
  });
}

function unbanUserByUsername(username) {
  const target = getUserByUsername(username);
  if (!target) throw new Error('Пользователь не найден');
  if (!isUserBanned(target.tg_id)) throw new Error('Пользователь не заблокирован');

  return mutate((store) => {
    store.bans = store.bans.filter((b) => Number(b.tg_id) !== Number(target.tg_id));
    return target;
  });
}

function acceptTerms(tgId) {
  return mutate((store) => {
    const user = store.users.find((u) => Number(u.tg_id) === Number(tgId));
    if (!user) return null;
    user.terms_accepted_at = nowIso();
    user.updated_at = nowIso();
    return user;
  });
}

module.exports = {
  upsertUser,
  getUserByTgId,
  getUserByUsername,
  updateBalance,
  updateDealsCount,
  recalcUserRating,
  isUserBanned,
  banUserByUsername,
  unbanUserByUsername,
  acceptTerms
};
