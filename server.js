const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const { Worker } = require('worker_threads');
const config = require('./config');
const WorkerPool = require('./lib/WorkerPool');

const app = express();

// Bootstrap upload directories
for (const dir of config.UPLOAD_SUBDIRS) {
  fs.mkdirSync(path.join(config.UPLOADS_DIR, dir), { recursive: true });
}

// Create worker pool
const pool = new WorkerPool(config.POOL_SIZE);

// Spawn cleanup worker (standalone background worker)
const cleanupWorker = new Worker(path.join(__dirname, 'workers', 'cleanup.worker.js'), {
  workerData: {
    uploadsDir: config.UPLOADS_DIR,
    maxAgeMs: config.CLEANUP_MAX_AGE_MS,
    intervalMs: config.CLEANUP_INTERVAL_MS,
    subdirs: config.UPLOAD_SUBDIRS,
  },
});
cleanupWorker.on('message', (msg) => {
  if (msg.type === 'cleaned') console.log('Cleaned:', msg.file);
});
cleanupWorker.on('error', (err) => {
  console.error('Cleanup worker error:', err);
});
console.log('Cleanup worker started');

// Multer config — memory storage so upload worker owns the disk write
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.MAX_FILE_SIZE },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed'));
    }
  },
});

// SSE client tracking
const sseClients = new Map();

function sendProgress(jobId, message) {
  const res = sseClients.get(jobId);
  if (res) {
    res.write(`event: progress\ndata: ${JSON.stringify({ message })}\n\n`);
  }
}

function sendDone(jobId, result) {
  const res = sseClients.get(jobId);
  if (res) {
    res.write(`event: done\ndata: ${JSON.stringify(result)}\n\n`);
    res.end();
    sseClients.delete(jobId);
  }
}

function sendError(jobId, error) {
  const res = sseClients.get(jobId);
  if (res) {
    res.write(`event: error\ndata: ${JSON.stringify({ error })}\n\n`);
    res.end();
    sseClients.delete(jobId);
  }
}

// Upload worker helper (standalone, not pooled — I/O-bound)
function runUploadWorker(buffer, filename) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'workers', 'upload.worker.js'), {
      workerData: {
        filename,
        uploadsDir: path.join(config.UPLOADS_DIR, 'original'),
      },
    });

    worker.on('message', (msg) => {
      if (msg.success) resolve(msg);
      else reject(new Error(msg.error));
    });
    worker.on('error', reject);
    worker.on('exit', (code) => {
      if (code !== 0) reject(new Error(`Upload worker exited with code ${code}`));
    });

    // Transfer the ArrayBuffer (zero-copy)
    const arrayBuffer = buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength
    );
    worker.postMessage(arrayBuffer, [arrayBuffer]);
  });
}

// Serve frontend
app.use(express.static(path.join(__dirname, 'public')));

// Serve uploaded images
app.use('/images', express.static(path.join(__dirname, 'uploads')));

// SSE endpoint — client connects here before uploading
app.get('/upload-stream', (req, res) => {
  const jobId = req.query.jobId;
  if (!jobId) return res.status(400).end('Missing jobId');

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write('\n'); // flush headers

  sseClients.set(jobId, res);

  req.on('close', () => {
    sseClients.delete(jobId);
  });
});

// Upload endpoint
app.post('/upload', upload.single('image'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No image file provided' });
  }

  const jobId = req.query.jobId || uuidv4();
  const enableWatermark = req.query.watermark === 'true';
  const ext = path.extname(req.file.originalname) || '.jpg';
  const filename = `${uuidv4()}${ext}`;

  // Return jobId immediately so frontend can correlate SSE
  res.json({ jobId });

  // Run pipeline asynchronously
  try {
    // Step 1: Save original via upload worker
    sendProgress(jobId, 'Uploading original file...');
    const uploadResult = await runUploadWorker(req.file.buffer, filename);

    // Step 2: Extract metadata via pool
    const metadataResult = await pool.runTask(
      path.join(__dirname, 'workers', 'metadata.worker.js'),
      { filepath: uploadResult.filepath },
      (msg) => sendProgress(jobId, msg)
    );

    // Step 3: Compress 3 variants in parallel via pool (true multi-core)
    const compressPromises = config.VARIANTS.map((variant) =>
      pool.runTask(
        path.join(__dirname, 'workers', 'compress.worker.js'),
        {
          filepath: uploadResult.filepath,
          filename,
          baseUploadsDir: config.UPLOADS_DIR,
          variant,
        },
        (msg) => sendProgress(jobId, msg)
      )
    );
    await Promise.all(compressPromises);

    // Step 4: Optional watermark via pool
    let watermarkUrl = null;
    if (enableWatermark) {
      const wmResult = await pool.runTask(
        path.join(__dirname, 'workers', 'watermark.worker.js'),
        {
          filepath: uploadResult.filepath,
          filename,
          baseUploadsDir: config.UPLOADS_DIR,
          text: config.WATERMARK_TEXT,
          fontSize: config.WATERMARK_FONT_SIZE,
          opacity: config.WATERMARK_OPACITY,
        },
        (msg) => sendProgress(jobId, msg)
      );
      watermarkUrl = wmResult.url;
    }

    // Step 5: Send final result via SSE
    sendDone(jobId, {
      id: filename,
      metadata: metadataResult,
      original: `/images/original/${filename}`,
      high: `/images/high/${filename}`,
      medium: `/images/medium/${filename}`,
      low: `/images/low/${filename}`,
      watermarked: watermarkUrl,
    });
  } catch (err) {
    console.error('Upload pipeline error:', err);
    sendError(jobId, err.message);
  }
});

// Graceful shutdown
process.on('SIGINT', () => {
  pool.destroy();
  cleanupWorker.terminate();
  process.exit(0);
});

app.listen(config.PORT, () => {
  console.log(`Server running at http://localhost:${config.PORT}`);
});
