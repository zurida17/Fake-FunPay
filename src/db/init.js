const { ensureStore } = require('./store');

function initDb() {
  ensureStore();
}

module.exports = { initDb };

if (require.main === module) {
  initDb();
  console.log('Store initialized');
}
