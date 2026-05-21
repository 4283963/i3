const axios = require('axios');
const zlib = require('zlib');
const crypto = require('crypto');
const { Readable } = require('stream');
const config = require('../config');

const MAX_CHUNK_SIZE = 2 * 1024 * 1024;

class ChunkedUploader {
  constructor(shipId, landServerUrl) {
    this.shipId = shipId || config.shipId;
    this.landServerUrl = landServerUrl || config.sync.landServerUrl;
    this.chunkSize = MAX_CHUNK_SIZE;
  }

  async getUploadedChunks(batchId) {
    try {
      const res = await axios.get(
        `${this.landServerUrl}/api/batch/${batchId}/chunks`,
        {
          timeout: 10000,
          headers: { 'X-Ship-ID': this.shipId }
        }
      );
      return res.data.uploadedChunks || [];
    } catch (err) {
      console.warn(`[SyncWorker] Failed to get uploaded chunks for ${batchId}:`, err.message);
      return [];
    }
  }

  async uploadSingleChunk(batchId, chunkIndex, totalChunks, chunkBuffer, chunkChecksum) {
    const formData = {
      shipId: this.shipId,
      batchId,
      chunkIndex,
      totalChunks,
      checksum: chunkChecksum,
      data: chunkBuffer.toString('base64')
    };

    const response = await axios.post(
      `${this.landServerUrl}/api/upload-chunk`,
      formData,
      {
        timeout: 45000,
        headers: {
          'Content-Type': 'application/json',
          'X-Ship-ID': this.shipId
        }
      }
    );

    return response.data;
  }

  async uploadChunkWithRetry(batchId, chunkIndex, totalChunks, chunkBuffer, maxRetries = 3) {
    const chunkChecksum = crypto.createHash('md5').update(chunkBuffer).digest('hex');

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const result = await this.uploadSingleChunk(
          batchId,
          chunkIndex,
          totalChunks,
          chunkBuffer,
          chunkChecksum
        );
        return result;
      } catch (err) {
        const delay = Math.min(1000 * Math.pow(2, attempt - 1), 10000);
        console.warn(
          `[SyncWorker] Chunk ${chunkIndex + 1}/${totalChunks} upload failed (attempt ${attempt}/${maxRetries}): ${err.message}`
        );

        if (attempt === maxRetries) {
          throw new Error(`Chunk ${chunkIndex + 1} failed after ${maxRetries} attempts: ${err.message}`);
        }

        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }

  async streamDataAsChunks(data) {
    const jsonStr = JSON.stringify(data);
    const gzipStream = zlib.createGzip({ level: zlib.constants.Z_BEST_COMPRESSION });

    return new Promise((resolve, reject) => {
      const chunks = [];
      let currentBuffer = Buffer.alloc(0);

      const readable = Readable.from(jsonStr);
      readable.pipe(gzipStream);

      gzipStream.on('data', (chunk) => {
        currentBuffer = Buffer.concat([currentBuffer, chunk]);

        while (currentBuffer.length >= this.chunkSize) {
          chunks.push(currentBuffer.slice(0, this.chunkSize));
          currentBuffer = currentBuffer.slice(this.chunkSize);
        }
      });

      gzipStream.on('end', () => {
        if (currentBuffer.length > 0) {
          chunks.push(currentBuffer);
        }
        resolve(chunks);
      });

      gzipStream.on('error', reject);
    });
  }

  async uploadBatch(batchId, data, onProgress = null) {
    console.log(`[SyncWorker] Starting streaming upload for batch ${batchId}`);

    const chunks = await this.streamDataAsChunks(data);
    const totalChunks = chunks.length;
    const totalSize = chunks.reduce((sum, c) => sum + c.length, 0);

    console.log(`[SyncWorker] Batch ${batchId}: ${totalChunks} chunks, ${(totalSize / 1024 / 1024).toFixed(2)} MB compressed`);

    const uploadedChunks = await this.getUploadedChunks(batchId);
    if (uploadedChunks.length > 0) {
      console.log(`[SyncWorker] Resuming upload: ${uploadedChunks.length}/${totalChunks} chunks already uploaded`);
    }

    const successfulChunks = new Set(uploadedChunks);
    const failedChunks = [];

    for (let i = 0; i < totalChunks; i++) {
      if (successfulChunks.has(i)) {
        console.log(`[SyncWorker] Skipping chunk ${i + 1}/${totalChunks} (already uploaded)`);
        continue;
      }

      try {
        await this.uploadChunkWithRetry(batchId, i, totalChunks, chunks[i]);
        successfulChunks.add(i);
        console.log(`[SyncWorker] Chunk ${i + 1}/${totalChunks} uploaded`);

        if (onProgress) {
          onProgress({
            batchId,
            uploaded: successfulChunks.size,
            total: totalChunks,
            percentage: ((successfulChunks.size / totalChunks) * 100).toFixed(1)
          });
        }
      } catch (err) {
        failedChunks.push({ index: i, error: err.message });
        console.error(`[SyncWorker] Chunk ${i + 1}/${totalChunks} permanently failed:`, err.message);
      }
    }

    if (failedChunks.length > 0) {
      throw new Error(
        `Failed to upload ${failedChunks.length}/${totalChunks} chunks: ` +
        failedChunks.map(f => `#${f.index + 1}(${f.error})`).join(', ')
      );
    }

    console.log(`[SyncWorker] All ${totalChunks} chunks uploaded for batch ${batchId}`);
    return { totalChunks, totalSize };
  }

  async completeBatch(batchId, recordCount, startTime, endTime) {
    const response = await axios.post(
      `${this.landServerUrl}/api/complete-batch`,
      {
        shipId: this.shipId,
        batchId,
        recordCount,
        startTime,
        endTime
      },
      {
        timeout: 30000,
        headers: { 'X-Ship-ID': this.shipId }
      }
    );

    return response.data;
  }
}

module.exports = ChunkedUploader;
