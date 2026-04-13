const axios = require('axios');

function getRubPerStar() {
  return Number(process.env.RUB_PER_STAR || 2.0);
}

function getRubPerUsdt() {
  return Number(process.env.RUB_PER_USDT || 98.0);
}

function rubToStars(rub) {
  return Math.max(1, Math.ceil(Number(rub) / getRubPerStar()));
}

function rubToUsdt(rub) {
  return Number((Number(rub) / getRubPerUsdt()).toFixed(2));
}

async function createStarsInvoiceLink({ title, description, payload, stars }) {
  const token = process.env.BOT_TOKEN;
  const url = `https://api.telegram.org/bot${token}/createInvoiceLink`;

  const body = {
    title,
    description,
    payload,
    currency: 'XTR',
    prices: [{ label: title, amount: Number(stars) }]
  };

  const { data } = await axios.post(url, body);
  if (!data.ok) {
    throw new Error(data.description || 'Telegram invoice error');
  }

  return data.result;
}

module.exports = {
  getRubPerStar,
  getRubPerUsdt,
  rubToStars,
  rubToUsdt,
  createStarsInvoiceLink
};
