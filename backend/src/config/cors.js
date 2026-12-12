const env = require('./env');
const ApiError = require('../utils/apiError');

const corsOptions = {
  origin(origin, callback) {
    // Allow non-browser server-to-server / supertest / curl requests without Origin header
    if (!origin) {
      return callback(null, true);
    }
    if (env.corsAllowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new ApiError(403, `Origin '${origin}' is not allowed by CORS policy.`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  exposedHeaders: ['Content-Disposition'],
  maxAge: 600,
};

module.exports = corsOptions;
