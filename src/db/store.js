const fs = require('fs');
const path = require('path');

const dataDir = path.resolve(process.env.DATA_DIR || (process.env.RAILWAY_ENVIRONMENT ? '/data' : path.join(process.cwd(), 'data')));
const dbPath = path.join(dataDir, 'store.json');

const defaultStore = {
  users: [],
  deals: [],
  messages: [],
  reviews: [],
  payments: [],
  processedStarsPayloads: [],
  cryptoInvoices: [],
  promoClaims: [],
  bans: [],
  counters: {
    dealId: 1,
    messageId: 1,
    paymentId: 1,
    reviewId: 1
  }
};

function ensureStore() {
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(dbPath)) {
    fs.writeFileSync(dbPath, JSON.stringify(defaultStore, null, 2), 'utf8');
  }
}

function loadStore() {
  ensureStore();
  const raw = fs.readFileSync(dbPath, 'utf8');
  const parsed = JSON.parse(raw || '{}');
  const store = {
    ...defaultStore,
    ...parsed,
    counters: {
      ...defaultStore.counters,
      ...(parsed.counters || {})
    }
  };
  if (!Array.isArray(store.reviews)) store.reviews = [];
  if (!Array.isArray(store.promoClaims)) store.promoClaims = [];
  if (!Array.isArray(store.processedStarsPayloads)) store.processedStarsPayloads = [];
  if (!Array.isArray(store.cryptoInvoices)) store.cryptoInvoices = [];
  if (!Array.isArray(store.bans)) store.bans = [];
  if (!Array.isArray(store.deals)) store.deals = [];
  if (!Array.isArray(store.users)) store.users = [];
  if (!Array.isArray(store.messages)) store.messages = [];
  if (!Array.isArray(store.payments)) store.payments = [];
  for (const deal of store.deals) {
    if (typeof deal.escrow_held !== 'boolean') deal.escrow_held = false;
    if (!Number.isFinite(Number(deal.escrow_amount))) deal.escrow_amount = Number(deal.amount_rub || 0);
  }
  for (const message of store.messages) {
    if (!Object.prototype.hasOwnProperty.call(message, 'text')) message.text = '';
    message.text = String(message.text || '');
    if (!Object.prototype.hasOwnProperty.call(message, 'message_type')) message.message_type = 'user';
    if (!Object.prototype.hasOwnProperty.call(message, 'image_data_url')) message.image_data_url = null;
    if (!Object.prototype.hasOwnProperty.call(message, 'image_name')) message.image_name = null;
  }
  for (const payment of store.payments) {
    if (!Object.prototype.hasOwnProperty.call(payment, 'meta')) payment.meta = null;
    if (payment.meta && !Object.prototype.hasOwnProperty.call(payment.meta, 'cancelReason')) payment.meta.cancelReason = null;
  }
  for (const review of store.reviews) {
    if (!Object.prototype.hasOwnProperty.call(review, 'author_username')) review.author_username = null;
    if (!Object.prototype.hasOwnProperty.call(review, 'author_first_name')) review.author_first_name = null;
  }
  for (const user of store.users) {
    if (!Number.isFinite(Number(user.reviews_count))) user.reviews_count = 0;
    if (!Number.isFinite(Number(user.deals_count))) user.deals_count = 0;
    if (!Number.isFinite(Number(user.successful_deals_count))) user.successful_deals_count = 0;
    if (!Number.isFinite(Number(user.balance_rub))) user.balance_rub = 0;
    if (!Number.isFinite(Number(user.rating))) user.rating = 0;
    if (!Object.prototype.hasOwnProperty.call(user, 'terms_accepted_at')) user.terms_accepted_at = null;
    if (!Object.prototype.hasOwnProperty.call(user, 'photo_url')) user.photo_url = null;
    if (Number(user.reviews_count) === 0) user.rating = 0;
  }
  return store;
}

function saveStore(store) {
  fs.writeFileSync(dbPath, JSON.stringify(store, null, 2), 'utf8');
}

function mutate(mutator) {
  const store = loadStore();
  const result = mutator(store);
  saveStore(store);
  return result;
}

module.exports = { ensureStore, loadStore, saveStore, mutate };


