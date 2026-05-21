const Database = require('better-sqlite3');
const path = require('path');
const config = require('./config');

class ContainerDatabase {
  constructor() {
    const dbPath = path.resolve(config.sqlitePath);
    this.db = new Database(dbPath);
    this.init();
  }

  init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS telemetry (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        container_id TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        temperature REAL NOT NULL,
        humidity REAL NOT NULL,
        current REAL NOT NULL,
        synced INTEGER DEFAULT 0,
        sync_batch_id TEXT,
        created_at INTEGER DEFAULT (strftime('%s', 'now'))
      );
      CREATE INDEX IF NOT EXISTS idx_telemetry_container ON telemetry(container_id);
      CREATE INDEX IF NOT EXISTS idx_telemetry_timestamp ON telemetry(timestamp);
      CREATE INDEX IF NOT EXISTS idx_telemetry_synced ON telemetry(synced);
      CREATE INDEX IF NOT EXISTS idx_telemetry_sync_batch ON telemetry(sync_batch_id);

      CREATE TABLE IF NOT EXISTS sync_batches (
        batch_id TEXT PRIMARY KEY,
        record_count INTEGER NOT NULL,
        start_time INTEGER NOT NULL,
        end_time INTEGER NOT NULL,
        status TEXT DEFAULT 'pending',
        retry_count INTEGER DEFAULT 0,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        synced_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_sync_batches_status ON sync_batches(status);

      CREATE TABLE IF NOT EXISTS containers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        location TEXT,
        last_telemetry_id INTEGER,
        status TEXT DEFAULT 'online',
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER DEFAULT (strftime('%s', 'now'))
      );
    `);

    const insertContainer = this.db.prepare(
      'INSERT OR IGNORE INTO containers (id, name, location) VALUES (?, ?, ?)'
    );
    const tx = this.db.transaction((containers) => {
      for (const c of containers) {
        insertContainer.run(c.id, c.name, c.location);
      }
    });
    tx(config.containers);
  }

  insertTelemetry(data) {
    const stmt = this.db.prepare(
      'INSERT INTO telemetry (container_id, timestamp, temperature, humidity, current) VALUES (?, ?, ?, ?, ?)'
    );
    const result = stmt.run(
      data.container_id,
      data.timestamp,
      data.temperature,
      data.humidity,
      data.current
    );

    this.db.prepare(
      'UPDATE containers SET last_telemetry_id = ?, updated_at = strftime(\'%s\', \'now\') WHERE id = ?'
    ).run(result.lastInsertRowid, data.container_id);

    return result.lastInsertRowid;
  }

  getUnsyncedCount() {
    return this.db.prepare('SELECT COUNT(*) as count FROM telemetry WHERE synced = 0').get().count;
  }

  getUnsyncedData(limit = 1000) {
    return this.db.prepare(
      'SELECT id, container_id, timestamp, temperature, humidity, current FROM telemetry WHERE synced = 0 ORDER BY timestamp ASC LIMIT ?'
    ).all(limit);
  }

  markAsSynced(ids, batchId) {
    const stmt = this.db.prepare(
      'UPDATE telemetry SET synced = 1, sync_batch_id = ? WHERE id = ?'
    );
    const tx = this.db.transaction((ids) => {
      for (const id of ids) {
        stmt.run(batchId, id);
      }
    });
    tx(ids);
  }

  createSyncBatch(batchId, recordCount, startTime, endTime) {
    this.db.prepare(
      'INSERT INTO sync_batches (batch_id, record_count, start_time, end_time, status) VALUES (?, ?, ?, ?, \'pending\')'
    ).run(batchId, recordCount, startTime, endTime);
  }

  updateBatchStatus(batchId, status, retryCount = null) {
    if (retryCount !== null) {
      this.db.prepare(
        'UPDATE sync_batches SET status = ?, retry_count = ?, synced_at = strftime(\'%s\', \'now\') WHERE batch_id = ?'
      ).run(status, retryCount, batchId);
    } else {
      this.db.prepare(
        'UPDATE sync_batches SET status = ?, synced_at = strftime(\'%s\', \'now\') WHERE batch_id = ?'
      ).run(status, batchId);
    }
  }

  getPendingBatches() {
    return this.db.prepare(
      'SELECT * FROM sync_batches WHERE status IN (\'pending\', \'failed\') ORDER BY created_at ASC'
    ).all();
  }

  getLatestTelemetry(containerId, limit = 60) {
    return this.db.prepare(
      'SELECT timestamp, temperature, humidity, current FROM telemetry WHERE container_id = ? ORDER BY timestamp DESC LIMIT ?'
    ).all(containerId, limit);
  }

  getAllContainersWithStatus() {
    return this.db.prepare(`
      SELECT c.id, c.name, c.location, c.status,
             t.temperature, t.humidity, t.current, t.timestamp as last_seen
      FROM containers c
      LEFT JOIN telemetry t ON c.last_telemetry_id = t.id
      ORDER BY c.id
    `).all();
  }

  getTelemetryRange(containerId, startTime, endTime) {
    return this.db.prepare(
      'SELECT timestamp, temperature, humidity, current FROM telemetry WHERE container_id = ? AND timestamp >= ? AND timestamp <= ? ORDER BY timestamp ASC'
    ).all(containerId, startTime, endTime);
  }

  close() {
    this.db.close();
  }
}

module.exports = ContainerDatabase;
