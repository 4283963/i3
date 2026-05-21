const ContainerDatabase = require('./database');
const config = require('./config');

class DataCollector {
  constructor() {
    this.db = new ContainerDatabase();
    this.running = false;
  }

  simulateSensorData(containerId) {
    const baseTemp = -18;
    const baseHumidity = 50;
    const baseCurrent = 8;

    return {
      container_id: containerId,
      timestamp: Date.now(),
      temperature: +(baseTemp + (Math.random() - 0.5) * 6).toFixed(2),
      humidity: +(baseHumidity + (Math.random() - 0.5) * 20).toFixed(1),
      current: +(baseCurrent + (Math.random() - 0.5) * 4).toFixed(2)
    };
  }

  async collectOnce() {
    const results = [];
    for (const container of config.containers) {
      try {
        const data = this.simulateSensorData(container.id);
        const id = this.db.insertTelemetry(data);
        results.push({ containerId: container.id, telemetryId: id, ...data });
      } catch (err) {
        console.error(`[Collector] Error collecting from ${container.id}:`, err.message);
      }
    }
    console.log(`[Collector] Collected ${results.length} records at ${new Date().toISOString()}`);
    return results;
  }

  start() {
    if (this.running) return;
    this.running = true;

    console.log(`[Collector] Starting data collection every ${config.collectorInterval / 1000}s`);

    this.collectOnce();

    setInterval(() => {
      if (this.running) {
        this.collectOnce();
      }
    }, config.collectorInterval);
  }

  stop() {
    this.running = false;
    this.db.close();
    console.log('[Collector] Stopped');
  }
}

if (require.main === module) {
  const collector = new DataCollector();
  collector.start();

  process.on('SIGINT', () => {
    collector.stop();
    process.exit(0);
  });
}

module.exports = DataCollector;
