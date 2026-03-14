const { workerData, parentPort } = require('worker_threads');
const fs = require('fs');
const path = require('path');

const { uploadsDir, maxAgeMs, intervalMs, subdirs } = workerData;

async function cleanup() {
  const now = Date.now();

  for (const subdir of subdirs) {
    const dir = path.join(uploadsDir, subdir);
    try {
      const files = await fs.promises.readdir(dir);
      for (const file of files) {
        const filepath = path.join(dir, file);
        const stat = await fs.promises.stat(filepath);
        if (now - stat.mtimeMs > maxAgeMs) {
          await fs.promises.unlink(filepath);
          parentPort.postMessage({ type: 'cleaned', file: filepath });
        }
      }
    } catch {
      // directory might not exist yet, ignore
    }
  }
}

// Run immediately, then on interval
cleanup();
setInterval(cleanup, intervalMs);
