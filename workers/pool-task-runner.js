const { parentPort } = require('worker_threads');

parentPort.on('message', async (msg) => {
  if (msg.type === 'task') {
    try {
      const taskFn = require(msg.taskModule);
      const result = await taskFn(msg.data, (progressMsg) => {
        parentPort.postMessage({ type: 'progress', message: progressMsg });
      });
      parentPort.postMessage({ type: 'result', success: true, data: result });
    } catch (err) {
      parentPort.postMessage({ type: 'result', success: false, error: err.message });
    }
  }
});
