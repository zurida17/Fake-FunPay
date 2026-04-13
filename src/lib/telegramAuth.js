const crypto = require('crypto');

function parseInitData(initData) {
  const params = new URLSearchParams(initData);
  const data = {};
  for (const [key, value] of params.entries()) {
    data[key] = value;
  }
  return data;
}

function validateTelegramInitData(initData, botToken) {
  if (!initData || !botToken) return { ok: false, reason: 'Missing initData or bot token' };

  const parsed = parseInitData(initData);
  const hash = parsed.hash;
  if (!hash) return { ok: false, reason: 'Missing hash' };

  const entries = Object.entries(parsed)
    .filter(([key]) => key !== 'hash')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`);

  const dataCheckString = entries.join('\n');
  const secret = crypto
    .createHmac('sha256', 'WebAppData')
    .update(botToken)
    .digest();

  const calculated = crypto
    .createHmac('sha256', secret)
    .update(dataCheckString)
    .digest('hex');

  if (calculated !== hash) {
    return { ok: false, reason: 'Invalid hash' };
  }

  const authDate = Number(parsed.auth_date || 0);
  const now = Math.floor(Date.now() / 1000);
  if (!authDate || now - authDate > 86400) {
    return { ok: false, reason: 'initData expired' };
  }

  let user = null;
  try {
    user = JSON.parse(parsed.user || '{}');
  } catch {
    return { ok: false, reason: 'Invalid user payload' };
  }

  if (!user?.id) {
    return { ok: false, reason: 'Missing user id' };
  }

  return { ok: true, user };
}

module.exports = { validateTelegramInitData };
