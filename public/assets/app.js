const tg = window.Telegram?.WebApp;
const APP_VERSION = '2026-04-09.11';
if (tg) {
  tg.ready();
  tg.expand();
}

const state = {
  token: null,
  me: null,
  termsAcceptedAt: null,
  onboardingStep: 0,
  currentFilter: 'all',
  dealScope: 'my',
  currentWalletMode: 'topup',
  currentDealId: null,
  currentDealStatus: null,
  pollTimer: null,
  autoRefreshTimer: null,
  isRefreshing: false,
  allDeals: [],
  currentDealReviewed: false,
  reviewDealId: null,
  rates: null,
  pendingChatPhoto: null,
  imageViewer: {
    scale: 1,
    x: 0,
    y: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
    pinchDistance: 0,
    pinchScale: 1
  }
};

const $ = (s) => document.querySelector(s);
const toast = (text) => {
  const t = $('#toast');
  t.textContent = text;
  t.style.display = 'block';
  setTimeout(() => (t.style.display = 'none'), 2600);
};

function applyTheme(theme) {
  const body = document.body;
  if (theme === 'dark') body.classList.add('theme-dark');
  else body.classList.remove('theme-dark');
  updateThemeToggleIcon();
}

function updateThemeToggleIcon() {
  const btn = $('#themeToggle');
  if (!btn) return;
  btn.textContent = document.body.classList.contains('theme-dark') ? '☀' : '☾';
}

async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...(options.headers || {})
    }
  });

  const raw = await res.text();
  let data = {};
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      if (!res.ok) throw new Error(`Ошибка сервера (${res.status})`);
      throw new Error('Некорректный ответ сервера');
    }
  }

  if (!res.ok) throw new Error(data.error || `Ошибка сервера (${res.status})`);
  return data;
}

async function auth() {
  async function waitForInitData(timeoutMs = 6000, stepMs = 250) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (window.Telegram?.WebApp?.initData) return window.Telegram.WebApp.initData;
      await new Promise((resolve) => setTimeout(resolve, stepMs));
    }
    return '';
  }

  const initData = await waitForInitData();
  let data;

  if (initData) {
    data = await api('/auth/telegram', { method: 'POST', body: JSON.stringify({ initData }) });
  } else if (tg?.initDataUnsafe?.user?.id) {
    data = await api('/auth/telegram-unsafe', { method: 'POST', body: JSON.stringify({ user: tg.initDataUnsafe.user }) });
  } else {
    throw new Error('Открой Mini App из Telegram бота');
  }

  state.token = data.token;
  state.me = data.user;
}

function setTab(name) {
  document.querySelectorAll('.bottom-nav button').forEach((b) => b.classList.remove('active'));
  document.querySelector(`.bottom-nav button[data-tab="${name}"]`)?.classList.add('active');
  document.querySelectorAll('.tab').forEach((tab) => tab.classList.remove('active'));
  $(`#tab-${name}`)?.classList.add('active');
}

function formatRub(n) {
  return `${Number(n || 0).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽`;
}

function formatStars(n) {
  return `${Math.max(1, Math.ceil(Number(n || 0))).toLocaleString('ru-RU')} Stars`;
}

function formatUsdt(n) {
  return `${Number(n || 0).toFixed(2)} USDT`;
}

function statusLabel(status) {
  if (status === 'invite') return 'Приглашение';
  if (status === 'active') return 'В работе';
  if (status === 'completed') return 'Завершена';
  if (status === 'cancelled') return 'Отменена';
  if (status === 'pending') return 'Ожидает';
  if (status === 'paid') return 'Оплачено';
  if (status === 'checking') return 'Проверка';
  if (status === 'processing') return 'В процессе';
  return status;
}

function statusClass(status) {
  if (!status) return '';
  return `status-${String(status).toLowerCase()}`;
}

function fundsLine(d) {
  if (d.status === 'active' && d.escrow_held) return 'Средства: заморожены у покупателя';
  if (d.status === 'completed') return 'Средства: переведены продавцу';
  if (d.status === 'cancelled') return 'Средства: возвращены покупателю';
  return 'Средства: ожидание подтверждения';
}

function displayName(user) {
  const full = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  if (full) return full;
  return user.username ? `@${user.username}` : 'Пользователь';
}

function formatUserHandle(username) {
  return username ? `@${username}` : 'без username';
}

function avatarInitial(user) {
  return (user?.firstName || user?.username || 'U').slice(0, 1).toUpperCase();
}

function renderAvatar(node, user) {
  if (!node) return;
  const photoUrl = String(user?.photoUrl || '').trim();
  node.classList.remove('has-photo');
  node.replaceChildren();

  if (!photoUrl) {
    node.textContent = avatarInitial(user);
    return;
  }

  const img = document.createElement('img');
  img.className = 'avatar-media';
  img.alt = displayName(user);
  img.referrerPolicy = 'no-referrer';
  img.src = photoUrl;
  img.addEventListener('error', () => {
    node.classList.remove('has-photo');
    node.replaceChildren(document.createTextNode(avatarInitial(user)));
  });
  node.classList.add('has-photo');
  node.appendChild(img);
}

function renderReviewsList(root, reviews) {
  if (!root) return;
  root.innerHTML = '';
  if (!reviews?.length) {
    root.innerHTML = '<p class="hint">Пока отзывов нет</p>';
    return;
  }

  for (const row of reviews) {
    const el = document.createElement('div');
    el.className = 'review-item';
    el.innerHTML = `<small>${row.author} • ${row.rating}/5</small><div>${row.text}</div>`;
    root.appendChild(el);
  }
}

function getWalletDetailsField() {
  return document.querySelector('#walletDetails');
}

function ensureWalletDetailsField(multiline = false) {
  const wrap = $('#walletDetailsWrap');
  if (!wrap) return null;
  const current = getWalletDetailsField();
  const nextTag = multiline ? 'TEXTAREA' : 'INPUT';
  if (current && current.tagName === nextTag) return current;

  const value = current?.value || '';
  const placeholder = current?.placeholder || 'Реквизиты';
  const required = Boolean(current?.required);
  const disabled = Boolean(current?.disabled);

  wrap.innerHTML = multiline
    ? '<textarea id="walletDetails" name="details" rows="3" placeholder="Реквизиты одним сообщением"></textarea>'
    : '<input id="walletDetails" name="details" placeholder="Реквизиты" />';

  const field = getWalletDetailsField();
  field.value = value;
  field.placeholder = placeholder;
  field.required = required;
  field.disabled = disabled;
  return field;
}

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Не удалось прочитать фото'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось обработать фото'));
    img.src = src;
  });
}

async function prepareChatPhoto(file) {
  if (!file) throw new Error('Фото не выбрано');
  if (!String(file.type || '').startsWith('image/')) {
    throw new Error('Можно отправлять только изображения');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('Фото слишком большое. Максимум 12 MB');
  }

  const sourceDataUrl = await readFileAsDataUrl(file);
  try {
    const image = await loadImageElement(sourceDataUrl);
    const maxSide = 1600;
    const ratio = Math.min(1, maxSide / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * ratio));
    const height = Math.max(1, Math.round(image.height * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        dataUrl: sourceDataUrl,
        name: file.name || 'photo.jpg',
        size: file.size
      };
    }
    ctx.drawImage(image, 0, 0, width, height);
    return {
      dataUrl: canvas.toDataURL('image/jpeg', 0.86),
      name: file.name || 'photo.jpg',
      size: file.size
    };
  } catch {
    return {
      dataUrl: sourceDataUrl,
      name: file.name || 'photo.jpg',
      size: file.size
    };
  }
}

function clearPendingChatPhoto() {
  state.pendingChatPhoto = null;
  const input = $('#chatPhotoInput');
  if (input) input.value = '';
  renderChatAttachmentPreview();
  syncChatPermissions();
}

function renderChatAttachmentPreview() {
  const root = $('#chatAttachmentPreview');
  if (!root) return;
  root.innerHTML = '';
  const attachment = state.pendingChatPhoto;
  if (!attachment) {
    root.classList.add('hidden');
    return;
  }

  root.classList.remove('hidden');
  const thumb = document.createElement('img');
  thumb.className = 'chat-attachment-thumb';
  thumb.src = attachment.dataUrl;
  thumb.alt = 'Фото для отправки';

  const meta = document.createElement('div');
  meta.className = 'chat-attachment-meta';
  meta.innerHTML = `
    <div class="chat-attachment-title">Фото готово к отправке</div>
    <div class="chat-attachment-subtitle">${attachment.name} · ${formatFileSize(attachment.size)}</div>
  `;

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'btn chat-attachment-remove';
  removeBtn.textContent = 'Убрать';
  removeBtn.disabled = state.currentDealStatus === 'completed';
  removeBtn.addEventListener('click', clearPendingChatPhoto);

  root.appendChild(thumb);
  root.appendChild(meta);
  root.appendChild(removeBtn);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function updateImageViewerZoomLabel() {
  const btn = $('#imageViewerResetBtn');
  if (!btn) return;
  btn.textContent = `${Math.round(state.imageViewer.scale * 100)}%`;
}

function updateImageViewerTransform() {
  const img = $('#imageViewerImage');
  if (!img) return;
  const { scale, x, y } = state.imageViewer;
  img.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  updateImageViewerZoomLabel();
}

function resetImageViewerTransform() {
  state.imageViewer.scale = 1;
  state.imageViewer.x = 0;
  state.imageViewer.y = 0;
  state.imageViewer.dragging = false;
  state.imageViewer.pinchDistance = 0;
  state.imageViewer.pinchScale = 1;
  $('#imageViewerStage')?.classList.remove('dragging');
  updateImageViewerTransform();
}

function openImageViewer(src) {
  const overlay = $('#imageViewerOverlay');
  const img = $('#imageViewerImage');
  if (!overlay || !img) return;
  img.src = src;
  overlay.classList.remove('hidden');
  resetImageViewerTransform();
}

function closeImageViewer() {
  const overlay = $('#imageViewerOverlay');
  const img = $('#imageViewerImage');
  if (!overlay || !img) return;
  overlay.classList.add('hidden');
  img.removeAttribute('src');
  resetImageViewerTransform();
}

function zoomImageViewer(delta) {
  const nextScale = clamp(Number((state.imageViewer.scale + delta).toFixed(2)), 0.35, 4.5);
  state.imageViewer.scale = nextScale;
  if (nextScale <= 1) {
    state.imageViewer.x = 0;
    state.imageViewer.y = 0;
  }
  updateImageViewerTransform();
}

function startImageViewerDrag(x, y) {
  if (state.imageViewer.scale <= 1) return;
  state.imageViewer.dragging = true;
  state.imageViewer.lastX = x;
  state.imageViewer.lastY = y;
  $('#imageViewerStage')?.classList.add('dragging');
}

function moveImageViewerDrag(x, y) {
  if (!state.imageViewer.dragging) return;
  state.imageViewer.x += x - state.imageViewer.lastX;
  state.imageViewer.y += y - state.imageViewer.lastY;
  state.imageViewer.lastX = x;
  state.imageViewer.lastY = y;
  updateImageViewerTransform();
}

function stopImageViewerDrag() {
  state.imageViewer.dragging = false;
  $('#imageViewerStage')?.classList.remove('dragging');
}

function touchDistance(touches) {
  if (!touches || touches.length < 2) return 0;
  const [a, b] = touches;
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

function myRoleInfo(d) {
  return Number(d.seller_tg_id) === Number(state.me.id)
    ? {
        myRole: 'Продавец',
        sellerUsername: formatUserHandle(d.seller_username),
        buyerUsername: formatUserHandle(d.buyer_username)
      }
    : {
        myRole: 'Покупатель',
        sellerUsername: formatUserHandle(d.seller_username),
        buyerUsername: formatUserHandle(d.buyer_username)
      };
}

function paymentStatusLabel(item) {
  if (item.type === 'withdraw') {
    if (item.status === 'checking') return 'Проверка';
    if (item.status === 'processing') return 'В процессе';
    if (item.status === 'completed') return 'Выплачено';
    if (item.status === 'cancelled') return 'Отменена';
  }
  return statusLabel(item.status);
}

async function loadProfile() {
  const { id, username, firstName, lastName, photoUrl, balanceRub, rating, reviewsCount, dealsCount, successfulDealsCount, reviews, termsAcceptedAt } = await api('/me/profile');
  const resolvedPhotoUrl = photoUrl || tg?.initDataUnsafe?.user?.photo_url || null;
  state.me = { id, username, firstName, lastName, photoUrl: resolvedPhotoUrl };
  state.termsAcceptedAt = termsAcceptedAt || null;

  const dn = displayName(state.me);
  const uname = username ? `@${username}` : 'без username';
  renderAvatar($('#homeAvatar'), state.me);
  renderAvatar($('#profileAvatar'), state.me);
  $('#homeName').textContent = dn;
  $('#profileName').textContent = dn;
  $('#homeUsername').textContent = uname;
  $('#profileUsername').textContent = uname;
  $('#homeBalance').textContent = formatRub(balanceRub);
  const successCount = Number(successfulDealsCount ?? dealsCount ?? 0);
  $('#homeSub').textContent = `Рейтинг ${Number(rating).toFixed(2)} · успешных ${successCount}`;

  $('#profileDeals').textContent = dealsCount;
  $('#profileSuccess').textContent = successCount;
  $('#profileRating').textContent = Number(rating).toFixed(2);
  $('#profileReviews').textContent = reviewsCount;

  renderReviewsList($('#profileReviewsList'), reviews);

  syncComplianceUi();
}

async function loadDeals() {
  const scopeFilter = state.dealScope === 'invites' ? 'invitations' : state.currentFilter;
  const { items } = await api(`/deals?filter=${encodeURIComponent(scopeFilter)}`);
  state.allDeals = items || [];
  renderDeals();
}

function renderDeals() {
  const root = $('#dealsList');
  root.innerHTML = '';
  const items = [...state.allDeals];

  if (!items.length) {
    root.innerHTML = '<div class="card-surface" style="padding:14px"><p class="hint">Сделки не найдены</p></div>';
    return;
  }

  for (const d of items) {
    const roleInfo = myRoleInfo(d);
    const el = document.createElement('div');
    el.className = 'deal-item';
    el.innerHTML = `
      <h4>${String(d.id).padStart(5, '0')} · ${d.title || 'Сделка'}</h4>
      <div class="deal-meta"><span class="deal-meta-label">Ваша роль:</span> ${roleInfo.myRole}</div>
      <div class="deal-meta"><span class="deal-meta-label">Продавец:</span> ${roleInfo.sellerUsername}</div>
      <div class="deal-meta"><span class="deal-meta-label">Покупатель:</span> ${roleInfo.buyerUsername}</div>
      <div class="deal-meta"><span class="deal-meta-label">Статус:</span> <span class="status-value ${statusClass(d.status)}">${statusLabel(d.status)}</span></div>
      <div class="deal-meta"><span class="deal-meta-label">Сумма:</span> ${formatRub(d.amount_rub)}</div>
      <div class="deal-meta">${fundsLine(d)}</div>
      ${d.description ? `<div class="deal-note">${d.description}</div>` : ''}
      <div class="deal-actions" id="actions-${d.id}"></div>
    `;
    root.appendChild(el);

    const actions = el.querySelector(`#actions-${d.id}`);

    const chatBtn = document.createElement('button');
    chatBtn.className = 'action-btn btn';
    chatBtn.textContent = 'Открыть чат';
    chatBtn.onclick = () => openDealChat(d.id, d.title, d.status);
    actions.appendChild(chatBtn);

    const profileBtn = document.createElement('button');
    profileBtn.className = 'action-btn btn';
    profileBtn.textContent = 'Профиль участника';
    profileBtn.onclick = () => openCounterpartyProfile(d.id);
    actions.appendChild(profileBtn);

    if (d.status === 'completed') {
      const reviewBtn = document.createElement('button');
      reviewBtn.className = `action-btn btn ${d.my_review_exists ? '' : 'btn-primary'}`;
      reviewBtn.textContent = d.my_review_exists ? 'Ваш отзыв' : 'Написать отзыв';
      reviewBtn.disabled = Boolean(d.my_review_exists);
      reviewBtn.onclick = () => {
        if (!d.my_review_exists) openReviewModal(d.id);
      };
      actions.appendChild(reviewBtn);
    }

    if (d.status === 'invite' && Number(d.created_by_tg_id) !== Number(state.me.id)) {
      const acceptBtn = document.createElement('button');
      acceptBtn.className = 'action-btn btn btn-primary';
      acceptBtn.textContent = 'Принять';
      acceptBtn.onclick = async () => {
        try {
          await api(`/deals/${d.id}/accept`, { method: 'POST' });
          toast('Сделка принята');
          await refreshAll();
        } catch (e) {
          toast(e.message);
        }
      };
      actions.appendChild(acceptBtn);
    }

    if (d.status === 'active' && Number(d.buyer_tg_id) === Number(state.me.id)) {
      const completeBtn = document.createElement('button');
      completeBtn.className = 'action-btn btn btn-primary';
      completeBtn.textContent = 'Подтвердить получение';
      completeBtn.onclick = async () => {
        try {
          await api(`/deals/${d.id}/complete`, { method: 'POST' });
          toast('Сделка завершена');
          await refreshAll();
        } catch (e) {
          toast(e.message);
        }
      };
      actions.appendChild(completeBtn);
    }

    if (d.status !== 'completed' && d.status !== 'cancelled') {
      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'action-btn btn';
      cancelBtn.textContent = 'Отменить';
      cancelBtn.onclick = async () => {
        try {
          await api(`/deals/${d.id}/cancel`, { method: 'POST' });
          toast('Сделка отменена');
          await refreshAll();
        } catch (e) {
          toast(e.message);
        }
      };
      actions.appendChild(cancelBtn);
    }
  }
}

async function loadRates() {
  const { rates } = await api('/finance/rates');
  state.rates = rates;
  const el = $('#ratesLine');
  if (el) {
    el.textContent = `1 STAR = ${rates.rubPerStar} ₽ · 1 USDT = ${rates.rubPerUsdt} ₽ · Комиссия вывода ${rates.withdrawFeePercent}%`;
  }
  renderWalletQuote();
}

async function loadHistory() {
  const { items } = await api('/finance/history');
  const list = $('#historyList');
  list.innerHTML = '';
  if (!items?.length) {
    list.innerHTML = '<p class="hint">История операций пуста</p>';
    return;
  }

  for (const it of items) {
    const amountClass = it.type === 'withdraw' ? 'minus' : 'plus';
    const amountSign = it.type === 'withdraw' ? '-' : '+';
    const operationLabel = it.type === 'withdraw'
      ? `Вывод${it.methodLabel ? ` · ${it.methodLabel}` : ''}`
      : `Пополнение${it.assetCode ? ` · ${String(it.assetCode).toUpperCase()}` : ''}`;
    const el = document.createElement('div');
    el.className = 'history-item';
    el.innerHTML = `
      <div class="history-top">
        <span class="badge-status ${statusClass(it.status)}">${paymentStatusLabel(it)}</span>
        <span class="history-amount ${amountClass}">${amountSign} ${formatRub(it.amountRub)}</span>
      </div>
      <div>${operationLabel} · #${it.id}</div>
      <div class="hint">${new Date(it.createdAt).toLocaleString('ru-RU')}</div>
      ${it.status === 'cancelled' && it.cancelReason ? `<div class="hint">Причина отмены: ${it.cancelReason}</div>` : ''}
    `;
    list.appendChild(el);
  }
}

function setWalletMode(mode) {
  state.currentWalletMode = mode;
  $('#walletModeTopup').classList.toggle('active', mode === 'topup');
  $('#walletModeWithdraw').classList.toggle('active', mode === 'withdraw');

  const method = $('#walletMethod');
  const hint = $('#walletMethodHint');
  const details = ensureWalletDetailsField(false);
  const detailsWrap = $('#walletDetailsWrap');
  $('#cryptoBox').innerHTML = '';

  if (mode === 'topup') {
    method.innerHTML = `
      <option value="crypto">Crypto Bot</option>
      <option value="stars">Telegram Stars</option>
      <option value="card_manual">Банковская карта</option>
    `;
    details.value = '';
    details.placeholder = 'Не требуется для пополнения';
    details.disabled = true;
    details.required = false;
    if (hint) {
      hint.textContent = '';
      hint.classList.add('hidden');
    }
    if (detailsWrap) detailsWrap.classList.add('hidden');
    $('#walletSubmit').textContent = 'Пополнить';
  } else {
    method.innerHTML = `
      <option value="card">Банковская карта</option>
      <option value="sbp">СБП</option>
      <option value="stars_username">Telegram Stars (username)</option>
      <option value="usdt_trc20">USDT TRC20</option>
    `;
    details.placeholder = 'Реквизиты';
    details.disabled = false;
    details.required = true;
    if (detailsWrap) detailsWrap.classList.remove('hidden');
    $('#walletSubmit').textContent = 'Отправить заявку';
  }
  syncWalletDetailsPlaceholder();
  renderWalletQuote();
}

function syncWalletDetailsPlaceholder() {
  const method = $('#walletMethod')?.value;
  const hint = $('#walletMethodHint');
  let details = getWalletDetailsField();
  if (!details) {
    renderWalletQuote();
    return;
  }
  if (details.disabled) {
    renderWalletQuote();
    return;
  }
  details = ensureWalletDetailsField(method === 'sbp');
  if (hint) {
    hint.textContent = '';
    hint.classList.add('hidden');
  }
  if (method === 'card') details.placeholder = 'Номер карты';
  else if (method === 'sbp') {
    details.placeholder = '+79999999999, Иван Кузнецов Иванович, Т-Банк';
    if (hint) {
      hint.textContent = 'СБП: телефон (+7...), банк получателя и ФИО одним сообщением.';
      hint.classList.remove('hidden');
    }
  } else if (method === 'stars_username') details.placeholder = '@username для выплаты Stars';
  else if (method === 'usdt_trc20') details.placeholder = 'USDT TRC20 адрес кошелька';
  else details.placeholder = 'Реквизиты';
  renderWalletQuote();
}

function renderWalletQuote() {
  const box = $('#walletPreview');
  const amountInput = $('#walletAmount');
  const method = $('#walletMethod')?.value;
  const rates = state.rates;
  if (!box || !amountInput || !method) return;
  if (!rates) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  const amount = Number(amountInput.value || 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  const feePercent = Number(rates.withdrawFeePercent || 0);
  const fee = Number((amount * feePercent / 100).toFixed(2));
  const payoutRub = Number((amount - fee).toFixed(2));
  let title = '';
  let subtitle = '';

  if (state.currentWalletMode === 'topup') {
    if (method === 'stars') {
      title = `Спишется примерно ${formatStars(amount / Number(rates.rubPerStar || 1))}`;
      subtitle = `За ${formatRub(amount)} Telegram попросит оплату в Stars.`;
    } else if (method === 'crypto') {
      title = `К оплате примерно ${formatUsdt(amount / Number(rates.rubPerUsdt || 1))}`;
      subtitle = `Сумма рассчитывается по текущему курсу USDT.`;
    } else if (method === 'card_manual') {
      title = `К зачислению ${formatRub(amount)}`;
      subtitle = 'Пополнение по карте приходит без комиссии после ручной проверки.';
    }
  } else if (payoutRub > 0) {
    if (method === 'stars_username') {
      title = `К получению примерно ${formatStars(payoutRub / Number(rates.rubPerStar || 1))}`;
      subtitle = `После комиссии ${feePercent}% останется ${formatRub(payoutRub)}.`;
    } else if (method === 'usdt_trc20') {
      title = `К получению примерно ${formatUsdt(payoutRub / Number(rates.rubPerUsdt || 1))}`;
      subtitle = `После комиссии ${feePercent}% останется ${formatRub(payoutRub)}.`;
    } else {
      title = `К получению ${formatRub(payoutRub)}`;
      subtitle = `Комиссия сервиса: ${formatRub(fee)}.`;
    }
  }

  if (!title) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  box.innerHTML = `<strong>${title}</strong><span>${subtitle}</span>`;
  box.classList.remove('hidden');
}

async function openDealChat(dealId, title, status) {
  state.currentDealId = dealId;
  state.currentDealStatus = status;
  state.currentDealReviewed = false;
  clearPendingChatPhoto();
  $('#chatTitle').textContent = `Чат сделки #${dealId}: ${title || ''}`;
  $('#chatOverlay').classList.remove('hidden');
  syncChatPermissions();
  await loadMessages();

  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = setInterval(loadMessages, 4000);
}

async function loadMessages() {
  if (!state.currentDealId) return;
  const [{ items }, { deal }] = await Promise.all([
    api(`/deals/${state.currentDealId}/messages`),
    api(`/deals/${state.currentDealId}`)
  ]);
  if (deal) {
    state.currentDealStatus = deal.status;
    state.currentDealReviewed = Boolean(deal.my_review_exists);
    syncChatPermissions();
  }
  const box = $('#chatMessages');
  box.innerHTML = '';

  for (const m of items) {
    const isSystem = m.message_type === 'system' || Number(m.sender_tg_id) === 0;
    const isOwn = Number(m.sender_tg_id) === Number(state.me?.id);
    const row = document.createElement('div');
    row.className = `msg ${isSystem ? 'msg-system' : (isOwn ? 'msg-own' : 'msg-peer')}`;

    if (!isSystem) {
      const user = document.createElement('div');
      user.className = 'msg-user';
      user.textContent = m.username ? `@${m.username}` : String(m.first_name || m.sender_tg_id);
      row.appendChild(user);
    }

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    if (m.message_type === 'photo' && m.image_data_url) {
      bubble.classList.add('has-media');

      const photoBtn = document.createElement('button');
      photoBtn.type = 'button';
      photoBtn.className = 'msg-photo-button';
      photoBtn.setAttribute('aria-label', 'Открыть фото');
      photoBtn.addEventListener('click', () => openImageViewer(m.image_data_url));

      const photo = document.createElement('img');
      photo.className = 'msg-photo';
      photo.src = m.image_data_url;
      photo.alt = m.image_name || 'Фото';
      photo.loading = 'lazy';

      photoBtn.appendChild(photo);
      bubble.appendChild(photoBtn);

      if (m.text) {
        const caption = document.createElement('div');
        caption.className = 'msg-caption';
        caption.textContent = m.text;
        bubble.appendChild(caption);
      }
    } else {
      bubble.textContent = m.text;
    }

    row.appendChild(bubble);
    box.appendChild(row);
  }
  box.scrollTop = box.scrollHeight;
}

function syncChatPermissions() {
  const locked = state.currentDealStatus === 'completed';
  const input = $('#chatInput');
  const sendBtn = $('#chatSendBtn');
  const attachBtn = $('#chatAttachBtn');
  const photoInput = $('#chatPhotoInput');
  if (!input || !sendBtn || !attachBtn || !photoInput) return;
  input.disabled = locked;
  sendBtn.disabled = locked;
  attachBtn.disabled = locked;
  photoInput.disabled = locked;
  input.placeholder = locked ? 'Сделка завершена. Чат только для чтения.' : (state.pendingChatPhoto ? 'Подпись к фото' : 'Сообщение');
  renderChatAttachmentPreview();
}

function openReviewModal(dealId) {
  state.reviewDealId = Number(dealId);
  $('#reviewRating').value = '5';
  $('#reviewText').value = '';
  $('#reviewModal').classList.remove('hidden');
}

function renderParticipantProfile(profile) {
  const user = {
    username: profile.username,
    firstName: profile.firstName,
    lastName: profile.lastName,
    photoUrl: profile.photoUrl
  };
  renderAvatar($('#participantProfileAvatar'), user);
  $('#participantProfileName').textContent = displayName(user);
  $('#participantProfileUsername').textContent = formatUserHandle(profile.username);
  $('#participantProfileRole').textContent = profile.roleLabel || 'Участник сделки';
  $('#participantProfileDeals').textContent = Number(profile.dealsCount || 0);
  $('#participantProfileSuccess').textContent = Number(profile.successfulDealsCount || 0);
  $('#participantProfileRating').textContent = Number(profile.rating || 0).toFixed(2);
  $('#participantProfileReviews').textContent = Number(profile.reviewsCount || 0);
  renderReviewsList($('#participantProfileReviewsList'), profile.reviews || []);
}

async function openCounterpartyProfile(dealId = state.currentDealId) {
  if (!dealId) return toast('Сначала откройте сделку');
  try {
    const { profile } = await api(`/deals/${dealId}/counterparty-profile`);
    renderParticipantProfile(profile);
    $('#participantProfileModal').classList.remove('hidden');
  } catch (error) {
    toast(error.message);
  }
}

function syncComplianceUi() {
  const intro = $('#introModal');
  if (!intro) return;
  intro.classList.toggle('hidden', Boolean(state.termsAcceptedAt));
  if (!state.termsAcceptedAt) renderOnboardingStep();
}

function openTermsModal() {
  $('#termsModal').classList.remove('hidden');
}

function closeTermsModal() {
  $('#termsModal').classList.add('hidden');
}

function renderOnboardingStep() {
  const slides = Array.from(document.querySelectorAll('.intro-slide'));
  const dots = Array.from(document.querySelectorAll('#introProgress span'));
  const termsReadCheckbox = $('#termsReadCheckbox');
  const introActions = document.querySelector('.intro-actions');
  const prevBtn = $('#introPrevBtn');
  const nextBtn = $('#introNextBtn');
  const total = slides.length;
  const step = Math.max(0, Math.min(state.onboardingStep, total - 1));
  state.onboardingStep = step;

  slides.forEach((slide, index) => {
    const isCurrent = index === step;
    slide.classList.toggle('hidden', !isCurrent);
    slide.classList.toggle('intro-slide-active', isCurrent);
  });
  dots.forEach((dot, index) => dot.classList.toggle('active', index === step));

  $('#introStepCaption').textContent = `Шаг ${step + 1} из ${total}`;
  prevBtn.classList.toggle('hidden', step === 0);
  nextBtn.classList.toggle('hidden', step === total - 1);
  if (introActions) {
    const visibleActions = [prevBtn, nextBtn].filter((btn) => !btn.classList.contains('hidden')).length;
    introActions.classList.toggle('has-single-action', visibleActions === 1);
  }
  $('#introFinalBox').classList.toggle('hidden', step !== total - 1);
  $('#acceptTermsBtn').disabled = !(termsReadCheckbox && termsReadCheckbox.checked);
}

async function refreshAll() {
  await Promise.all([loadProfile(), loadDeals(), loadRates()]);
}

async function autoRefreshTick() {
  if (state.isRefreshing) return;
  state.isRefreshing = true;
  try {
    await refreshAll();
  } catch {
    // background errors ignored
  } finally {
    state.isRefreshing = false;
  }
}

function startAutoRefresh() {
  if (state.autoRefreshTimer) clearInterval(state.autoRefreshTimer);
  state.autoRefreshTimer = setInterval(autoRefreshTick, 5000);
}

function initEvents() {
  document.querySelectorAll('.bottom-nav button').forEach((btn) => {
    btn.addEventListener('click', () => setTab(btn.dataset.tab));
  });

  $('#themeToggle').addEventListener('click', () => {
    const dark = document.body.classList.toggle('theme-dark');
    localStorage.setItem('fp_theme', dark ? 'dark' : 'light');
    updateThemeToggleIcon();
  });

  $('#openHelpBtn').addEventListener('click', () => setTab('support'));
  $('#introPrevBtn').addEventListener('click', () => {
    state.onboardingStep -= 1;
    renderOnboardingStep();
  });
  $('#introNextBtn').addEventListener('click', () => {
    state.onboardingStep += 1;
    renderOnboardingStep();
  });
  $('#openTermsLink').addEventListener('click', (e) => {
    e.preventDefault();
    openTermsModal();
  });
  $('#openTermsFromIntroBtn').addEventListener('click', () => openTermsModal());
  $('#closeTermsBtn').addEventListener('click', () => closeTermsModal());
  $('#termsReadCheckbox').addEventListener('change', (e) => {
    $('#acceptTermsBtn').disabled = !e.target.checked;
  });
  $('#acceptTermsBtn').addEventListener('click', async () => {
    try {
      const data = await api('/me/terms/accept', { method: 'POST' });
      state.termsAcceptedAt = data.termsAcceptedAt || new Date().toISOString();
      syncComplianceUi();
      closeTermsModal();
      toast('Соглашение подтверждено');
    } catch (error) {
      toast(error.message);
    }
  });
  $('#openNewDealBtn').addEventListener('click', () => $('#newDealModal').classList.remove('hidden'));
  $('#openNewDealBtnDeals').addEventListener('click', () => $('#newDealModal').classList.remove('hidden'));
  $('#closeNewDealBtn').addEventListener('click', () => $('#newDealModal').classList.add('hidden'));

  $('#switchRoleBtn').addEventListener('click', () => {
    const role = $('#dealRole');
    role.value = role.value === 'seller' ? 'buyer' : 'seller';
  });

  $('#createDealForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api('/deals', {
        method: 'POST',
        body: JSON.stringify({
          title: f.get('title'),
          counterpartyUsername: f.get('counterpartyUsername'),
          role: f.get('role'),
          amountRub: Number(f.get('amountRub')),
          description: f.get('description')
        })
      });
      e.target.reset();
      $('#newDealModal').classList.add('hidden');
      toast('Заявка отправлена');
      await refreshAll();
    } catch (error) {
      toast(error.message);
    }
  });

  $('#dealsFilter').addEventListener('change', async (e) => {
    state.currentFilter = e.target.value;
    await loadDeals();
  });

  $('#scopeMyBtn').addEventListener('click', async () => {
    state.dealScope = 'my';
    $('#scopeMyBtn').classList.add('active');
    $('#scopeInvitesBtn').classList.remove('active');
    await loadDeals();
  });

  $('#scopeInvitesBtn').addEventListener('click', async () => {
    state.dealScope = 'invites';
    $('#scopeInvitesBtn').classList.add('active');
    $('#scopeMyBtn').classList.remove('active');
    await loadDeals();
  });

  $('#openWalletTopupBtn').addEventListener('click', () => {
    setWalletMode('topup');
    $('#walletModal').classList.remove('hidden');
  });

  $('#openWalletWithdrawBtn').addEventListener('click', () => {
    setWalletMode('withdraw');
    $('#walletModal').classList.remove('hidden');
  });

  $('#closeWalletBtn').addEventListener('click', () => $('#walletModal').classList.add('hidden'));
  $('#walletModeTopup').addEventListener('click', () => setWalletMode('topup'));
  $('#walletModeWithdraw').addEventListener('click', () => setWalletMode('withdraw'));
  $('#walletMethod').addEventListener('change', syncWalletDetailsPlaceholder);
  $('#walletAmount').addEventListener('input', renderWalletQuote);

  $('#walletForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = Number($('#walletAmount').value);
    const method = $('#walletMethod').value;
    const details = $('#walletDetails').value.trim();
    if (!amount || amount <= 0) return toast('Введите сумму');

    try {
      if (state.currentWalletMode === 'topup') {
        if (method === 'stars') {
          const data = await api('/payments/stars/link', { method: 'POST', body: JSON.stringify({ rubAmount: amount }) });
          if (tg) tg.openInvoice(data.invoiceLink);
          else window.open(data.invoiceLink, '_blank');
          return;
        }
        if (method === 'crypto') {
          const data = await api('/payments/crypto/link', { method: 'POST', body: JSON.stringify({ rubAmount: amount }) });
          $('#cryptoBox').innerHTML = `<a href="${data.payUrl}" target="_blank" class="btn btn-primary btn-link">Оплатить ${data.usdt} USDT в CryptoBot</a>`;
          toast('Счет создан');
          return;
        }
        if (method === 'card_manual') {
          const data = await api('/payments/card/instructions', { method: 'POST', body: JSON.stringify({ rubAmount: amount }) });
          toast(data.message || 'Инструкция отправлена');
          return;
        }
      }

      const data = await api('/withdrawals', {
        method: 'POST',
        body: JSON.stringify({ amountRub: amount, method, details })
      });
      toast(`${data.message} К выплате: ${data.payout} RUB`);
      e.target.reset();
      setWalletMode('withdraw');
      $('#walletModal').classList.add('hidden');
      await refreshAll();
    } catch (error) {
      toast(error.message);
    }
  });

  $('#openHistoryBtn').addEventListener('click', async () => {
    $('#historyModal').classList.remove('hidden');
    await loadHistory();
  });
  $('#closeHistoryBtn').addEventListener('click', () => $('#historyModal').classList.add('hidden'));

  $('#closeParticipantProfileBtn').addEventListener('click', () => $('#participantProfileModal').classList.add('hidden'));

  $('#chatAttachBtn').addEventListener('click', () => {
    if (!state.currentDealId || state.currentDealStatus === 'completed') return;
    $('#chatPhotoInput').click();
  });

  $('#chatPhotoInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      state.pendingChatPhoto = await prepareChatPhoto(file);
      renderChatAttachmentPreview();
      syncChatPermissions();
    } catch (error) {
      clearPendingChatPhoto();
      toast(error.message);
    }
  });

  const imageViewerOverlay = $('#imageViewerOverlay');
  const imageViewerStage = $('#imageViewerStage');
  $('#closeImageViewerBtn').addEventListener('click', closeImageViewer);
  $('#imageViewerZoomOutBtn').addEventListener('click', () => zoomImageViewer(-0.25));
  $('#imageViewerResetBtn').addEventListener('click', resetImageViewerTransform);
  $('#imageViewerZoomInBtn').addEventListener('click', () => zoomImageViewer(0.25));
  imageViewerOverlay.addEventListener('click', (e) => {
    if (e.target === imageViewerOverlay) closeImageViewer();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !imageViewerOverlay.classList.contains('hidden')) {
      closeImageViewer();
    }
  });
  imageViewerStage.addEventListener('dblclick', () => {
    if (state.imageViewer.scale > 1) resetImageViewerTransform();
    else zoomImageViewer(1);
  });
  imageViewerStage.addEventListener('wheel', (e) => {
    if (imageViewerOverlay.classList.contains('hidden')) return;
    e.preventDefault();
    zoomImageViewer(e.deltaY < 0 ? 0.18 : -0.18);
  }, { passive: false });
  imageViewerStage.addEventListener('mousedown', (e) => {
    if (imageViewerOverlay.classList.contains('hidden') || e.button !== 0) return;
    e.preventDefault();
    startImageViewerDrag(e.clientX, e.clientY);
  });
  window.addEventListener('mousemove', (e) => {
    if (imageViewerOverlay.classList.contains('hidden')) return;
    moveImageViewerDrag(e.clientX, e.clientY);
  });
  window.addEventListener('mouseup', stopImageViewerDrag);
  imageViewerStage.addEventListener('touchstart', (e) => {
    if (imageViewerOverlay.classList.contains('hidden')) return;
    if (e.touches.length >= 2) {
      state.imageViewer.pinchDistance = touchDistance(e.touches);
      state.imageViewer.pinchScale = state.imageViewer.scale;
      stopImageViewerDrag();
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;
    startImageViewerDrag(touch.clientX, touch.clientY);
  }, { passive: true });
  imageViewerStage.addEventListener('touchmove', (e) => {
    if (imageViewerOverlay.classList.contains('hidden')) return;
    if (e.touches.length >= 2) {
      const distance = touchDistance(e.touches);
      if (!state.imageViewer.pinchDistance) {
        state.imageViewer.pinchDistance = distance;
        state.imageViewer.pinchScale = state.imageViewer.scale;
        return;
      }
      const ratio = distance / state.imageViewer.pinchDistance;
      const nextScale = clamp(Number((state.imageViewer.pinchScale * ratio).toFixed(2)), 1, 4);
      state.imageViewer.scale = nextScale;
      if (nextScale === 1) {
        state.imageViewer.x = 0;
        state.imageViewer.y = 0;
      }
      updateImageViewerTransform();
      e.preventDefault();
      return;
    }
    const touch = e.touches[0];
    if (!touch || state.imageViewer.scale <= 1) return;
    e.preventDefault();
    moveImageViewerDrag(touch.clientX, touch.clientY);
  }, { passive: false });
  imageViewerStage.addEventListener('touchend', (e) => {
    if (e.touches.length >= 2) return;
    if (e.touches.length === 1) {
      const touch = e.touches[0];
      state.imageViewer.pinchDistance = 0;
      state.imageViewer.pinchScale = state.imageViewer.scale;
      startImageViewerDrag(touch.clientX, touch.clientY);
      return;
    }
    state.imageViewer.pinchDistance = 0;
    state.imageViewer.pinchScale = state.imageViewer.scale;
    stopImageViewerDrag();
  });
  imageViewerStage.addEventListener('touchcancel', () => {
    state.imageViewer.pinchDistance = 0;
    state.imageViewer.pinchScale = state.imageViewer.scale;
    stopImageViewerDrag();
  });

  $('#chatForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('#chatInput').value.trim();
    const photo = state.pendingChatPhoto;
    if ((!text && !photo) || !state.currentDealId) return;
    if (state.currentDealStatus === 'completed') return;

    try {
      $('#chatInput').disabled = true;
      $('#chatSendBtn').disabled = true;
      $('#chatAttachBtn').disabled = true;
      $('#chatPhotoInput').disabled = true;
      await api(`/deals/${state.currentDealId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          text,
          imageDataUrl: photo?.dataUrl || null,
          imageName: photo?.name || null
        })
      });
      $('#chatInput').value = '';
      clearPendingChatPhoto();
      await loadMessages();
    } catch (error) {
      toast(error.message);
    } finally {
      syncChatPermissions();
    }
  });

  $('#reviewForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.reviewDealId) return;
    try {
      await api(`/deals/${state.reviewDealId}/review`, {
        method: 'POST',
        body: JSON.stringify({ rating: Number($('#reviewRating').value), text: $('#reviewText').value.trim() })
      });
      $('#reviewText').value = '';
      $('#reviewModal').classList.add('hidden');
      toast('Отзыв отправлен');
      await refreshAll();
      state.reviewDealId = null;
    } catch (error) {
      toast(error.message);
    }
  });
  $('#closeReviewBtn').addEventListener('click', () => {
    state.reviewDealId = null;
    $('#reviewModal').classList.add('hidden');
  });

  $('#closeChatBtn').addEventListener('click', () => {
    state.currentDealId = null;
    state.currentDealStatus = null;
    state.currentDealReviewed = false;
    $('#chatOverlay').classList.add('hidden');
    clearPendingChatPhoto();
    closeImageViewer();
    if (state.pollTimer) clearInterval(state.pollTimer);
  });
}

(async function boot() {
  try {
    applyTheme(localStorage.getItem('fp_theme') || 'light');
    initEvents();
    await auth();
    await refreshAll();
    renderOnboardingStep();
    setWalletMode('topup');
    startAutoRefresh();
  } catch (error) {
    console.error(error);
    toast(error.message || 'Ошибка запуска mini app');
  }
})();

