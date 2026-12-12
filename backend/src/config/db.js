const mongoose = require('mongoose');
const env = require('./env');
const logger = require('./logger');

let topologySupportsTransactions = false;

/**
 * Connect to MongoDB and detect whether the target cluster is a replica set.
 */
async function connectDatabase(uri = env.mongoUri) {
  require('../models');
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, {
    autoIndex: true,
    serverSelectionTimeoutMS: 10000,
  });

  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    topologySupportsTransactions = Boolean(hello && hello.setName);
  } catch (err) {
    topologySupportsTransactions = false;
  }

  logger.info('MongoDB connected', {
    dbName: mongoose.connection.name,
    replicaSetTransactions: topologySupportsTransactions,
  });

  return mongoose.connection;
}

async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

function supportsTransactions() {
  return topologySupportsTransactions;
}

/**
 * Execute a callback inside an ACID MongoDB transaction when connected to a replica set,
 * or invoke with null session when running against a standalone dev instance (services enforce
 * atomic findOneAndUpdate locks and compensating rollbacks in standalone mode).
 */
async function withDbTransaction(fn) {
  if (!topologySupportsTransactions) {
    return fn(null);
  }

  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

module.exports = {
  connectDatabase,
  disconnectDatabase,
  supportsTransactions,
  withDbTransaction,
};
