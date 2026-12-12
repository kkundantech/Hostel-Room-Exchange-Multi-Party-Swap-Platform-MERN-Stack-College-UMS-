process.env.NODE_ENV = 'test';

const mongoose = require('mongoose');
const { connectDatabase, disconnectDatabase } = require('../src/config/db');

beforeAll(async () => {
  const baseUri = process.env.MONGO_TEST_URI || 'mongodb://127.0.0.1:27017/hostel_exchange_test_suite';
  await connectDatabase(baseUri);
});

afterEach(async () => {
  if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
    const collections = await mongoose.connection.db.collections();
    for (const col of collections) {
      await col.deleteMany({});
    }
  }
});

afterAll(async () => {
  if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
    await mongoose.connection.db.dropDatabase();
  }
  await disconnectDatabase();
});
