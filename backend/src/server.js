const env = require('./config/env');
const logger = require('./config/logger');
const { connectDatabase, disconnectDatabase } = require('./config/db');
const createApp = require('./app');
const { startScheduledJobs, stopScheduledJobs } = require('./jobs/exchangeJobs');

let server = null;

async function startServer() {
  await connectDatabase();
  const app = createApp();
  startScheduledJobs();

  server = app.listen(env.port, () => {
    logger.info('HostelSwap MERN backend listening', {
      port: env.port,
      nodeEnv: env.nodeEnv,
    });
  });

  const gracefulShutdown = async (signal) => {
    logger.info(`Received ${signal}, shutting down gracefully...`);
    stopScheduledJobs();
    if (server) {
      server.close(async () => {
        await disconnectDatabase();
        process.exit(0);
      });
    } else {
      await disconnectDatabase();
      process.exit(0);
    }
  };

  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('[Fatal Startup Error]', err.message);
    process.exit(1);
  });
}

module.exports = { startServer };
