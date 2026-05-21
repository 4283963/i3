const express = require('express');
const cors = require('cors');
const zlib = require('zlib');
const crypto = require('crypto');
const fs = require('fs-extra');
const path = require('path');
const CentralDatabase = require('./database');
const config = require('./config');

const app = express();
app.use(cors());
app.use(express.json({ limit: '100mb' }));

const db = new CentralDatabase();

fs.ensureDirSync(config.tempDir);

const batchState = new Map();

function getBatchDir(batchId) {
  return path.join(config.tempDir, batchId);
}

function getChunkPath(batchId, chunkIndex) {
  return path.join(getBatchDir(batchId), chunkIndex.toString());
}

function loadBatchStateFromDisk() {
  try {
    const dirs = fs.readdirSync(config.tempDir);
    for (const batchId of dirs) {
      const batchDir = path.join(config.tempDir, batchId);
      const stat = fs.statSync(batchDir);
      if (!stat.isDirectory()) continue;

      try {
        const files = fs.readdirSync(batchDir);
        const received = new Set(files.map(f => parseInt(f)).filter(n => !isNaN(n)));

        const metaPath = path.join(batchDir, '_meta.json');
        if (fs.existsSync(metaPath)) {
          const meta = fs.readJsonSync(metaPath);
          batchState.set(batchId, {
            shipId: meta.shipId,
            totalChunks: meta.totalChunks,
            recordCount: meta.recordCount,
            startTime: meta.startTime,
            endTime: meta.endTime,
            received,
            status: meta.status || 'receiving',
            createdAt: meta.createdAt || Date.now()
          });
        }
      } catch (e) {
        console.warn(`[Land] Failed to load state for batch ${batchId}:`, e.message);
      }
    }
    console.log(`[Land] Loaded ${batchState.size} batch states from disk`);
  } catch (e) {
    console.error('[Land] Failed to load batch states:', e.message);
  }
}

function saveBatchMeta(batchId, state) {
  const metaPath = path.join(getBatchDir(batchId), '_meta.json');
  fs.writeJsonSync(metaPath, {
    shipId: state.shipId,
    totalChunks: state.totalChunks,
    recordCount: state.recordCount,
    startTime: state.startTime,
    endTime: state.endTime,
    status: state.status,
    createdAt: state.createdAt
  }, { spaces: 2 });
}

function verifyChecksum(data, expectedChecksum) {
  const actualChecksum = crypto.createHash('md5').update(data).digest('hex');
  return actualChecksum === expectedChecksum;
}

function decompressData(compressedBuffer) {
  return new Promise((resolve, reject) => {
    zlib.gunzip(compressedBuffer, (err, decompressed) => {
      if (err) reject(err);
      else resolve(decompressed);
    });
  });
}

function mergeBatchDataSync(batchId, state) {
  const batchDir = getBatchDir(batchId);
  const chunkFiles = fs.readdirSync(batchDir)
    .filter(f => f !== '_meta.json')
    .map(f => parseInt(f))
    .filter(n => !isNaN(n))
    .sort((a, b) => a - b);

  const buffers = [];
  for (const index of chunkFiles) {
    const chunk = fs.readFileSync(getChunkPath(batchId, index));
    buffers.push(chunk);
  }

  const compressed = Buffer.concat(buffers);
  const decompressed = zlib.gunzipSync(compressed);
  const data = JSON.parse(decompressed.toString('utf8'));

  db.insertTelemetry(state.shipId, data.map(d => ({ ...d, batch_id: batchId })));
  db.markBatchMerged(batchId);

  console.log(`[Land] Batch ${batchId} merged: ${data.length} records from ship ${state.shipId}`);
  return data.length;
}

function cleanupBatch(batchId) {
  const batchDir = getBatchDir(batchId);
  try {
    fs.removeSync(batchDir);
    batchState.delete(batchId);
    console.log(`[Land] Cleaned up batch ${batchId}`);
  } catch (e) {
    console.error(`[Land] Failed to cleanup batch ${batchId}:`, e.message);
  }
}

app.get('/ping', (req, res) => {
  const shipId = req.headers['x-ship-id'];
  if (shipId) {
    db.upsertShip(shipId);
  }
  res.json({ status: 'pong', timestamp: Date.now() });
});

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: Date.now(),
    activeBatches: batchState.size
  });
});

app.get('/api/batch/:batchId/chunks', (req, res) => {
  const { batchId } = req.params;
  const state = batchState.get(batchId);

  if (!state) {
    return res.json({
      batchId,
      exists: false,
      uploadedChunks: []
    });
  }

  res.json({
    batchId,
    exists: true,
    shipId: state.shipId,
    totalChunks: state.totalChunks,
    uploadedChunks: Array.from(state.received).sort((a, b) => a - b),
    status: state.status
  });
});

app.post('/api/upload-chunk', async (req, res) => {
  try {
    const { shipId, batchId, chunkIndex, totalChunks, checksum, data } = req.body;

    if (chunkIndex >= totalChunks) {
      return res.status(400).json({
        status: 'error',
        message: `Invalid chunk index ${chunkIndex}, total chunks: ${totalChunks}`
      });
    }

    const chunkData = Buffer.from(data, 'base64');

    if (!verifyChecksum(chunkData, checksum)) {
      return res.status(400).json({
        status: 'error',
        message: 'Checksum mismatch'
      });
    }

    const batchDir = getBatchDir(batchId);
    await fs.ensureDir(batchDir);

    const chunkPath = getChunkPath(batchId, chunkIndex);
    await fs.writeFile(chunkPath, chunkData);

    let state = batchState.get(batchId);
    if (!state) {
      state = {
        shipId,
        totalChunks,
        recordCount: 0,
        startTime: 0,
        endTime: 0,
        received: new Set(),
        status: 'receiving',
        createdAt: Date.now()
      };
      batchState.set(batchId, state);
    }

    state.received.add(chunkIndex);
    state.totalChunks = totalChunks;

    saveBatchMeta(batchId, state);

    const receivedCount = state.received.size;
    const isComplete = receivedCount === totalChunks;

    console.log(
      `[Land] Received chunk ${chunkIndex + 1}/${totalChunks} ` +
      `for batch ${batchId} from ${shipId} ` +
      `(${receivedCount}/${totalChunks} total, ${isComplete ? 'COMPLETE' : 'incomplete'})`
    );

    res.json({
      status: 'ok',
      received: receivedCount,
      total: totalChunks,
      complete: isComplete
    });
  } catch (err) {
    console.error('[Land] Upload chunk error:', err);
    res.status(500).json({ status: 'error', message: err.message });
  }
});

app.post('/api/complete-batch', async (req, res) => {
  try {
    const { shipId, batchId, recordCount, startTime, endTime } = req.body;

    db.upsertShip(shipId);
    db.createBatch(batchId, shipId, recordCount, startTime, endTime);

    const state = batchState.get(batchId);
    if (!state) {
      return res.status(404).json({
        status: 'error',
        message: `Batch ${batchId} not found`
      });
    }

    state.shipId = shipId;
    state.recordCount = recordCount;
    state.startTime = startTime;
    state.endTime = endTime;

    const isComplete = state.received.size === state.totalChunks;

    if (!isComplete) {
      state.status = 'incomplete';
      saveBatchMeta(batchId, state);
      console.log(
        `[Land] Batch ${batchId} marked complete but chunks missing: ` +
        `${state.received.size}/${state.totalChunks}`
      );
      return res.json({
        status: 'ok',
        merged: false,
        complete: false,
        received: state.received.size,
        total: state.totalChunks,
        message: 'Chunks incomplete, awaiting remaining chunks'
      });
    }

    state.status = 'merging';
    saveBatchMeta(batchId, state);

    console.log(`[Land] Starting merge for batch ${batchId}...`);

    try {
      const mergedCount = mergeBatchDataSync(batchId, state);

      state.status = 'merged';
      saveBatchMeta(batchId, state);

      setTimeout(() => cleanupBatch(batchId), 5000);

      res.json({
        status: 'ok',
        merged: true,
        complete: true,
        recordCount: mergedCount
      });
    } catch (mergeErr) {
      state.status = 'merge_failed';
      saveBatchMeta(batchId, state);
      console.error('[Land] Merge failed:', mergeErr);
      res.json({
        status: 'ok',
        merged: false,
        complete: true,
        error: mergeErr.message
      });
    }
  } catch (err) {
    console.error('[Land] Complete batch error:', err);
    res.status(500).json({ status: 'error', message: err.message });
  }
});

app.get('/api/batch/:batchId/merge', async (req, res) => {
  const { batchId } = req.params;
  const state = batchState.get(batchId);

  if (!state) {
    return res.status(404).json({
      status: 'error',
      message: `Batch ${batchId} not found`
    });
  }

  if (state.received.size !== state.totalChunks) {
    return res.status(400).json({
      status: 'error',
      message: `Batch incomplete: ${state.received.size}/${state.totalChunks} chunks`
    });
  }

  try {
    const mergedCount = mergeBatchDataSync(batchId, state);
    state.status = 'merged';
    saveBatchMeta(batchId, state);
    setTimeout(() => cleanupBatch(batchId), 5000);

    res.json({
      status: 'ok',
      merged: true,
      recordCount: mergedCount
    });
  } catch (err) {
    console.error('[Land] Manual merge failed:', err);
    res.status(500).json({
      status: 'error',
      message: err.message
    });
  }
});

app.delete('/api/batch/:batchId', (req, res) => {
  const { batchId } = req.params;
  cleanupBatch(batchId);
  res.json({ status: 'ok', batchId, deleted: true });
});

app.get('/api/batches', (req, res) => {
  const batches = [];
  for (const [batchId, state] of batchState.entries()) {
    batches.push({
      batchId,
      shipId: state.shipId,
      totalChunks: state.totalChunks,
      receivedChunks: state.received.size,
      complete: state.received.size === state.totalChunks,
      status: state.status,
      recordCount: state.recordCount,
      createdAt: state.createdAt
    });
  }
  res.json(batches.sort((a, b) => b.createdAt - a.createdAt));
});

app.get('/api/ships', (req, res) => {
  res.json(db.getShips());
});

app.get('/api/ships/:shipId/containers', (req, res) => {
  const containers = db.getShipContainers(req.params.shipId);
  res.json(containers);
});

app.get('/api/containers/:id/telemetry', (req, res) => {
  const { id } = req.params;
  const { limit = 100, start, end } = req.query;

  let data;
  if (start && end) {
    data = db.getTelemetry(id, parseInt(start), parseInt(end));
  } else {
    data = db.getLatestTelemetry(id, parseInt(limit));
  }
  res.json(data);
});

app.get('/api/batches/stats', (req, res) => {
  const dbStats = db.getBatchStats();

  const activeStats = {
    receiving: 0,
    incomplete: 0,
    merging: 0,
    merged: 0,
    merge_failed: 0
  };

  for (const state of batchState.values()) {
    activeStats[state.status] = (activeStats[state.status] || 0) + 1;
  }

  res.json({
    database: dbStats,
    activeBatches: activeStats,
    totalActive: batchState.size
  });
});

loadBatchStateFromDisk();

const PORT = config.server.port;
const HOST = config.server.host;
app.listen(PORT, HOST, () => {
  console.log(`[Land] Central server running on http://${HOST}:${PORT}`);
  console.log(`[Land] Temp directory: ${config.tempDir}`);
});

process.on('SIGINT', () => {
  console.log('\n[Land] Shutting down...');
  db.close();
  process.exit(0);
});
