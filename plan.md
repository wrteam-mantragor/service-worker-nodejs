# Expanded Worker Threads Architecture

## Context
The current project has a basic 2-worker pipeline (upload → compress). The goal is to deeply utilize Node.js `worker_threads` by adding: a worker pool, parallel compression, metadata extraction, watermarking, SSE progress tracking, and background cleanup.

## Architecture After Changes

```
Client opens SSE → Client POSTs image → Main Thread orchestrates pipeline:

  1. Upload Worker (standalone, I/O-bound) — saves original to disk
  2. Metadata Worker (via pool) — extracts image info via sharp
  3. 3x Compress Workers (via pool, parallel) — one per quality variant
  4. Watermark Worker (via pool, optional) — adds text overlay
  5. Cleanup Worker (standalone background) — deletes files older than 1hr

All pool workers are long-lived, reusable via task queue.
Progress from each step streamed to client via SSE.
```

## New File Structure

```
├── config.js                    (NEW - centralized settings)
├── lib/
│   └── WorkerPool.js            (NEW - worker pool with task queue)
├── workers/
│   ├── pool-task-runner.js      (NEW - generic pool worker script)
│   ├── upload.worker.js         (MODIFY - add progress message)
│   ├── compress.worker.js       (MODIFY - single-variant, pool-compatible export)
│   ├── metadata.worker.js       (NEW - extract image dimensions/format/colorspace)
│   ├── watermark.worker.js      (NEW - SVG text overlay via sharp composite)
│   └── cleanup.worker.js        (NEW - standalone periodic cleanup)
├── server.js                    (MODIFY - pool, SSE, async pipeline)
└── public/
    └── index.html               (MODIFY - SSE progress, metadata display, watermark toggle)
```

## Implementation Steps

### Step 1: Create `config.js`
- Centralize PORT, UPLOADS_DIR, MAX_FILE_SIZE, POOL_SIZE (`os.cpus().length - 1`), variant configs, watermark settings, cleanup intervals
- Add `watermarked` to upload subdirs list

### Step 2: Create `lib/WorkerPool.js` + `workers/pool-task-runner.js`
- **WorkerPool class**: maintains N long-lived workers, task queue, dispatches work to idle workers
  - `runTask(taskModule, data, onProgress?)` → Promise
  - `destroy()` → terminates all workers
- **pool-task-runner.js**: listens for `{ type: 'task', taskModule, data }`, requires the module, calls its exported async function, posts back `{ type: 'result' }` or `{ type: 'progress' }`
- Workers stay alive between tasks; pool replaces crashed workers automatically

### Step 3: Refactor `workers/compress.worker.js`
- Change from IIFE processing all 3 variants → export a single async function processing ONE variant
- Signature: `module.exports = async function({ filepath, filename, baseUploadsDir, variant }, reportProgress)`
- Server dispatches 3 pool tasks in parallel (one per variant = true multi-core)

### Step 4: Create `workers/metadata.worker.js`
- Uses `sharp(filepath).metadata()` to extract: width, height, format, colorspace, channels, hasAlpha
- Exports pool-compatible async function

### Step 5: Create `workers/watermark.worker.js`
- Generates SVG text overlay, composites onto image via `sharp.composite()`
- Saves to `uploads/watermarked/`
- Exports pool-compatible async function

### Step 6: Rewrite `server.js`
- Import config + WorkerPool, create pool on startup
- Spawn cleanup worker as standalone background worker
- **SSE endpoint** `GET /upload-stream?jobId=<id>`: sets up event stream, stores response in `sseClients` Map
- **POST /upload**: reads `jobId` from query, returns `{ jobId }` immediately, then runs async pipeline:
  1. Upload worker (standalone) — save original
  2. Pool task: metadata extraction
  3. Pool tasks: 3x compress (parallel via `Promise.all`)
  4. Pool task: watermark (if `?watermark=true`)
  5. Send SSE `done` event with full result JSON
- Each step sends SSE `progress` events via the `onProgress` callback
- Graceful shutdown: `pool.destroy()` + `cleanupWorker.terminate()` on SIGINT

**SSE race condition fix**: Client generates `jobId` via `crypto.randomUUID()`, opens EventSource first, then POSTs. This guarantees SSE listener is ready before work begins.

### Step 7: Update `public/index.html`
- Add watermark checkbox toggle
- Add `<div id="progressLog">` for live step-by-step progress
- Replace single fetch with: generate jobId → open EventSource → POST on SSE open
- Add metadata card (dimensions, format, colorspace) to results
- Add watermarked image card (conditional)
- Handle SSE `progress`, `done`, `error` events

### Step 8: Create `workers/cleanup.worker.js`
- Standalone worker (not pooled), spawned once at server startup
- Runs on `setInterval`, scans all upload subdirs, deletes files older than 1 hour
- Posts `{ type: 'cleaned', file }` messages back (logged by server)

## Verification
1. `npm start` → server starts, logs pool size and cleanup worker status
2. Open `http://localhost:3000`
3. Upload an image → see real-time progress steps appear
4. Verify metadata card shows correct dimensions/format
5. Verify all 4 image variants render (original, high, medium, low)
6. Check "Add watermark" → upload again → verify watermarked variant appears
7. Check `uploads/` directory has files in all subdirs including `watermarked/`
8. Wait 1+ hour (or temporarily lower cleanup age) → verify old files are cleaned up
