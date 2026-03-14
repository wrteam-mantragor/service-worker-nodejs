const { Worker } = require('worker_threads');
const path = require('path');

const TASK_RUNNER_PATH = path.join(__dirname, '..', 'workers', 'pool-task-runner.js');

class WorkerPool {
  constructor(size) {
    this.size = size;
    this.workers = [];
    this.queue = [];

    for (let i = 0; i < size; i++) {
      this._addWorker();
    }

    console.log(`WorkerPool created with ${size} workers`);
  }

  _addWorker() {
    const worker = new Worker(TASK_RUNNER_PATH);
    const slot = { worker, busy: false, currentTask: null };

    worker.on('exit', (code) => {
      // Remove dead worker
      const idx = this.workers.indexOf(slot);
      if (idx !== -1) this.workers.splice(idx, 1);

      // Reject pending task if worker crashed
      if (slot.currentTask && code !== 0) {
        slot.currentTask.reject(new Error(`Worker exited with code ${code}`));
      }

      // Replace crashed worker
      this._addWorker();
    });

    this.workers.push(slot);
  }

  runTask(taskModule, data, onProgress = null) {
    return new Promise((resolve, reject) => {
      const task = { taskModule, data, resolve, reject, onProgress };
      const idleSlot = this.workers.find((w) => !w.busy);

      if (idleSlot) {
        this._dispatch(idleSlot, task);
      } else {
        this.queue.push(task);
      }
    });
  }

  _dispatch(slot, task) {
    slot.busy = true;
    slot.currentTask = task;

    const handler = (msg) => {
      if (msg.type === 'progress' && task.onProgress) {
        task.onProgress(msg.message);
        return; // don't resolve yet
      }

      if (msg.type === 'result') {
        slot.worker.removeListener('message', handler);
        slot.busy = false;
        slot.currentTask = null;

        if (msg.success) task.resolve(msg.data);
        else task.reject(new Error(msg.error));

        // Drain queue
        if (this.queue.length > 0) {
          this._dispatch(slot, this.queue.shift());
        }
      }
    };

    slot.worker.on('message', handler);
    slot.worker.postMessage({
      type: 'task',
      taskModule: task.taskModule,
      data: task.data,
    });
  }

  destroy() {
    for (const slot of this.workers) {
      slot.worker.terminate();
    }
    this.workers = [];
    this.queue = [];
    console.log('WorkerPool destroyed');
  }
}

module.exports = WorkerPool;
