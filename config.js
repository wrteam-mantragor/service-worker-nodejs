const os = require('os');
const path = require('path');

module.exports = Object.freeze({
  PORT: process.env.PORT || 3000,
  UPLOADS_DIR: path.join(__dirname, 'uploads'),
  MAX_FILE_SIZE: 10 * 1024 * 1024, // 10MB

  // Worker pool
  POOL_SIZE: Math.max(2, os.cpus().length - 1),
  POOL_TASK_TIMEOUT: 30_000,

  // Compression variants
  VARIANTS: [
    { name: 'high', quality: 80, maxWidth: 1920 },
    { name: 'medium', quality: 50, maxWidth: 1024 },
    { name: 'low', quality: 20, maxWidth: 480 },
  ],

  // Watermark
  WATERMARK_TEXT: 'Sample Watermark',
  WATERMARK_FONT_SIZE: 48,
  WATERMARK_OPACITY: 0.3,

  // Cleanup
  CLEANUP_INTERVAL_MS: 10 * 60 * 1000,  // every 10 minutes
  CLEANUP_MAX_AGE_MS: 60 * 60 * 1000,   // delete files older than 1 hour

  // Upload subdirectories
  UPLOAD_SUBDIRS: ['original', 'high', 'medium', 'low', 'watermarked'],
});
