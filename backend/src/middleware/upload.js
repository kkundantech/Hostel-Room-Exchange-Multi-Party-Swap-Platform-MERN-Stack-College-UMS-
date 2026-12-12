const multer = require('multer');
const path = require('path');
const ApiError = require('../utils/apiError');

const ALLOWED_CSV_EXTENSIONS = new Set(['.csv', '.txt']);
const ALLOWED_CSV_MIMES = new Set([
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel',
  'text/plain',
  'application/octet-stream',
]);

const uploadCsv = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 2 * 1024 * 1024, // 2 MB cap
    files: 1,
  },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    if (!ALLOWED_CSV_EXTENSIONS.has(ext) || (!ALLOWED_CSV_MIMES.has(mime) && mime !== '')) {
      return cb(new ApiError(400, 'Invalid upload format. Only .csv files up to 2 MB are permitted.'));
    }
    return cb(null, true);
  },
});

module.exports = {
  uploadCsv,
};
