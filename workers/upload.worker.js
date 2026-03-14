const { workerData, parentPort } = require('worker_threads');
const fs = require('fs');
const path = require('path');

parentPort.on('message', async (arrayBuffer) => {
  try {
    const buffer = Buffer.from(arrayBuffer);
    const filepath = path.join(workerData.uploadsDir, workerData.filename);

    await fs.promises.writeFile(filepath, buffer);

    parentPort.postMessage({ success: true, filepath });
  } catch (err) {
    parentPort.postMessage({ success: false, error: err.message });
  }
});
