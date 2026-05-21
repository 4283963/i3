const Database = require('better-sqlite3');
const path = require('path');
const config = require('./config');

class CentralDatabase {
  constructor() {
    const dbPath = path.resolve(config.sqlitePath);
    this.db = new Database(dbPath);
    this.init();
  }

  init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ships (
        id TEXT PRIMARY KEY,
        name TEXT,
        last_seen INTEGER,
        status TEXT DEFAULT 'offline',
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER DEFAULT (strftime('%s', 'now'))
      );

      CREATE TABLE IF NOT EXISTS containers (
        id TEXT PRIMARY KEY,
        ship_id TEXT NOT NULL,
        name TEXT,
        location TEXT,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        FOREIGN KEY (ship_id) REFERENCES ships(id)
      );
      CREATE INDEX IF NOT EXISTS idx_containers_ship ON containers(ship_id);

      CREATE TABLE IF NOT EXISTS telemetry (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ship_id TEXT NOT NULL,
        container_id TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        temperature REAL NOT NULL,
        humidity REAL NOT NULL,
        current REAL NOT NULL,
        batch_id TEXT,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        UNIQUE(container_id, timestamp)
      );
      CREATE INDEX IF NOT EXISTS idx_telemetry_ship ON telemetry(ship_id);
      CREATE INDEX IF NOT EXISTS idx_telemetry_container ON telemetry(container_id);
      CREATE INDEX IF NOT EXISTS idx_telemetry_timestamp ON telemetry(timestamp);
      CREATE INDEX IF NOT EXISTS idx_telemetry_batch ON telemetry(batch_id);

      CREATE TABLE IF NOT EXISTS sync_batches (
        batch_id TEXT PRIMARY KEY,
        ship_id TEXT NOT NULL,
        record_count INTEGER NOT NULL,
        start_time INTEGER NOT NULL,
        end_time INTEGER NOT NULL,
        status TEXT DEFAULT 'receiving',
        received_at INTEGER,
        merged_at INTEGER,
        created_at INTEGER DEFAULT (strftime('%s', 'now'))
      );
      CREATE INDEX IF NOT EXISTS idx_batches_ship ON sync_batches(ship_id);
      CREATE INDEX IF NOT EXISTS idx_batches_status ON sync_batches(status);
    `);
  }

  upsertShip(shipId, name = null) {
    const now = Date.now();
    const existing = this.db.prepare('SELECT id FROM ships WHERE id = ?').get(shipId);

    if (existing) {
      this.db.prepare(
        'UPDATE ships SET last_seen = ?, status = \'online\', updated_at = strftime(\'%s\', \'now\') WHERE id = ?'
      ).run(now, shipId);
    } else {
      this.db.prepare(
        'INSERT INTO ships (id, name, last_seen, status) VALUES (?, ?, ?, \'online\')'
      ).run(shipId, name || shipId, now);
    }
  }

  upsertContainer(containerId, shipId, name, location) {
    const existing = this.db.prepare('SELECT id FROM containers WHERE id = ?').get(containerId);
    if (existing) {
      this.db.prepare(
        'UPDATE containers SET name = ?, location = ? WHERE id = ?'
      ).run(name, location, containerId);
    } else {
      this.db.prepare(
        'INSERT INTO containers (id, ship_id, name, location) VALUES (?, ?, ?, ?)'
      ).run(containerId, shipId, name, location);
    }
  }

  insertTelemetry(shipId, data) {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO telemetry
      (ship_id, container_id, timestamp, temperature, humidity, current, batch_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const tx = this.db.transaction((records) => {
      for (const d of records) {
        stmt.run(
          shipId,
          d.container_id,
          d.timestamp,
          d.temperature,
          d.humidity,
          d.current,
          d.batch_id || null
        );
      }
    });

    tx(data);
  }

  createBatch(batchId, shipId, recordCount, startTime, endTime) {
    this.db.prepare(`
      INSERT OR REPLACE INTO sync_batches
      (batch_id, ship_id, record_count, start_time, end_time, status, received_at)
      VALUES (?, ?, ?, ?, ?, 'completed', strftime('%s', 'now'))
    `).run(batchId, shipId, recordCount, startTime, endTime);
  }

  markBatchMerged(batchId) {
    this.db.prepare(
      'UPDATE sync_batches SET status = \'merged\', merged_at = strftime(\'%s\', \'now\') WHERE batch_id = ?'
    ).run(batchId);
  }

  getShips() {
    return this.db.prepare('SELECT * FROM ships ORDER BY last_seen DESC').all();
  }

  getShipContainers(shipId) {
    return this.db.prepare('SELECT * FROM containers WHERE ship_id = ? ORDER BY id').all(shipId);
  }

  getTelemetry(containerId, startTime, endTime) {
    return this.db.prepare(`
      SELECT timestamp, temperature, humidity, current
      FROM telemetry
      WHERE container_id = ? AND timestamp >= ? AND timestamp <= ?
      ORDER BY timestamp ASC
    `).all(containerId, startTime, endTime);
  }

  getLatestTelemetry(containerId, limit = 100) {
    return this.db.prepare(`
      SELECT timestamp, temperature, humidity, current
      FROM telemetry
      WHERE container_id = ?
      ORDER BY timestamp DESC
      LIMIT ?
    `).all(containerId, limit);
  }

  getBatchStats() {
    return this.db.prepare(`
      SELECT status, COUNT(*) as count, SUM(record_count) as total_records
      FROM sync_batches
      GROUP BY status
    `).all();
  }

  close() {
    this.db.close();
  }
}

module.exports = CentralDatabase;
