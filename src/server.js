const config = require('./config');
const { createDb } = require('./db');
const createApp = require('./app');

const db = createDb(config.dbPath);
const app = createApp(db, config);

if (!process.env.VERCEL) {
  const server = app.listen(config.port, () => {
    console.log(`Invoice API running at http://localhost:${config.port} (${config.env})`);
  });

  // Close the server and database cleanly on Ctrl+C or when the host stops the app.
  function shutdown() {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = app;
