const crypto = require('crypto');
const ContainerDatabase = require('./database');
const ChunkedUploader = require('./services/syncWorker');
const config = require('./config');

class SyncManager {
  constructor(db) {
    this.db = db || new ContainerDatabase();
    this.uploader = new ChunkedUploader(config.shipId, config.sync.landServerUrl);
    this.syncing = false;
    this.retryTimer = null;
  }

  generateBatchId() {
    return `${config.shipId}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  }

  async createBatch() {
    const unsyncedCount = this.db.getUnsyncedCount();
    if (unsyncedCount === 0) {
      console.log('[Sync] No unsynced data');
      return null;
    }

    const batchSize = Math.min(config.sync.batchSize, unsyncedCount);
    const data = this.db.getUnsyncedData(batchSize);

    const batchId = this.generateBatchId();
    const startTime = data[0].timestamp;
    const endTime = data[data.length - 1].timestamp;

    this.db.createSyncBatch(batchId, data.length, startTime, endTime);

    console.log(`[Sync] Created batch ${batchId} with ${data.length} records`);
    return { batchId, data, startTime, endTime };
  }

  async syncBatch(batch) {
    const { batchId, data, startTime, endTime } = batch;

    try {
      console.log(`[Sync] Processing batch ${batchId} (${data.length} records)`);

      const uploadResult = await this.uploader.uploadBatch(batchId, data, (progress) => {
        console.log(
          `[Sync] Upload progress: ${progress.percentage}% ` +
          `(${progress.uploaded}/${progress.total} chunks)`
        );
      });

      console.log(
        `[Sync] Upload complete: ${uploadResult.totalChunks} chunks, ` +
        `${(uploadResult.totalSize / 1024 / 1024).toFixed(2)} MB`
      );

      const completeResult = await this.uploader.completeBatch(
        batchId,
        data.length,
        startTime,
        endTime
      );

      console.log(`[Sync] Batch ${batchId} completion response:`, completeResult);

      if (completeResult.merged) {
        const ids = data.map(d => d.id);
        this.db.markAsSynced(ids, batchId);
        this.db.updateBatchStatus(batchId, 'synced');
        console.log(`[Sync] Batch ${batchId} merged successfully, ${completeResult.recordCount} records inserted`);
      } else {
        console.log(`[Sync] Batch ${batchId} upload complete, pending server-side merge`);
        const ids = data.map(d => d.id);
        this.db.markAsSynced(ids, batchId);
        this.db.updateBatchStatus(batchId, 'uploaded');
      }

      return true;
    } catch (err) {
      console.error(`[Sync] Batch ${batchId} failed:`, err.message);
      const retryCount = this.incrementRetry(batchId);

      if (retryCount >= config.sync.maxRetries) {
        this.db.updateBatchStatus(batchId, 'failed', retryCount);
        console.error(`[Sync] Batch ${batchId} exceeded max retries, marked as failed`);
      } else {
        this.db.updateBatchStatus(batchId, 'pending', retryCount);
      }
      throw err;
    }
  }

  incrementRetry(batchId) {
    const pending = this.db.getPendingBatches();
    const batch = pending.find(b => b.batch_id === batchId);
    return (batch ? batch.retry_count : 0) + 1;
  }

  async processPendingBatches() {
    if (this.syncing) {
      console.log('[Sync] Already syncing, skipping');
      return;
    }

    this.syncing = true;
    console.log('[Sync] Starting sync process');

    try {
      const pending = this.db.getPendingBatches();
      console.log(`[Sync] Found ${pending.length} pending batches to process`);

      for (const batchInfo of pending) {
        const batchData = this.db.getUnsyncedData(config.sync.batchSize);
        if (batchData.length > 0) {
          const batch = {
            batchId: batchInfo.batch_id,
            data: batchData,
            startTime: batchInfo.start_time,
            endTime: batchInfo.end_time
          };
          await this.syncBatch(batch);
        }
      }

      while (true) {
        const batch = await this.createBatch();
        if (!batch) break;
        await this.syncBatch(batch);
      }

      console.log('[Sync] All batches processed successfully');
    } catch (err) {
      console.error('[Sync] Process failed:', err.message);
      this.scheduleRetry();
    } finally {
      this.syncing = false;
    }
  }

  scheduleRetry() {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
    }
    console.log(`[Sync] Scheduling retry in ${config.network.retryDelay / 1000}s`);
    this.retryTimer = setTimeout(() => {
      this.processPendingBatches();
    }, config.network.retryDelay);
  }

  getStats() {
    const unsynced = this.db.getUnsyncedCount();
    const pending = this.db.getPendingBatches();
    return {
      unsyncedCount: unsynced,
      pendingBatches: pending.length,
      syncing: this.syncing,
      shipId: config.shipId
    };
  }

  stop() {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
    }
  }
}

module.exports = SyncManager;
