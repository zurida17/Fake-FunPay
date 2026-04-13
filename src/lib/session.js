const jwt = require('jsonwebtoken');
const { isUserBanned } = require('../services/usersService');

function signSession(user) {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is required');
  }
  const tgId = Number(user.tg_id ?? user.id);
  if (!tgId) {
    throw new Error('Cannot sign session without tg id');
  }
  return jwt.sign(
    {
      tgId,
      username: user.username || null,
      firstName: user.first_name || user.firstName || null
    },
    secret,
    { expiresIn: '30d' }
  );
}

function authMiddleware(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (isUserBanned(payload.tgId)) {
      return res.status(403).json({ error: 'Ваш аккаунт заблокирован' });
    }
    req.user = payload;
    return next();
  } catch {
    return res.status(401).json({ error: 'Unauthorized' });
  }
}

module.exports = { signSession, authMiddleware };
