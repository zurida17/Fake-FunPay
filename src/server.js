require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const { initDb } = require('./db/init');
const apiRouter = require('./routes/api');

initDb();

const app = express();
const publicDir = path.join(process.cwd(), 'public');
app.use(cors());
app.use(express.json({ limit: '12mb' }));
app.use('/assets', express.static(path.join(publicDir, 'assets'), {
  setHeaders: (res) => {
    res.setHeader('Cache-Control', 'no-store');
  }
}));
app.use(express.static(publicDir, {
  setHeaders: (res) => {
    res.setHeader('Cache-Control', 'no-store');
  }
}));

app.get('/health', (_req, res) => {
  res.json({ ok: true, now: new Date().toISOString() });
});

app.use('/api', apiRouter);
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found' });
});

app.use((error, req, res, next) => {
  if (!req.path.startsWith('/api')) return next(error);
  console.error('API error:', error);
  if (res.headersSent) return next(error);
  return res.status(500).json({ error: 'Внутренняя ошибка сервера' });
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`Mini App server running on http://localhost:${port}`);
});
