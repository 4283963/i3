const isDev = process.env.NODE_ENV !== 'production';
const LAND_SERVER = process.env.LAND_SERVER_URL || (isDev ? 'http://localhost:8080' : 'https://land-server.example.com');

module.exports = {
  shipId: 'SHIP-' + require('os').hostname().toUpperCase(),
  sqlitePath: './data/container.db',
  collectorInterval: parseInt(process.env.COLLECTOR_INTERVAL) || 60000,
  containers: [
    { id: 'REEFER-001', name: '冷藏箱001', location: 'BAY-01' },
    { id: 'REEFER-002', name: '冷藏箱002', location: 'BAY-01' },
    { id: 'REEFER-003', name: '冷藏箱003', location: 'BAY-02' },
    { id: 'REEFER-004', name: '冷藏箱004', location: 'BAY-02' },
    { id: 'REEFER-005', name: '冷藏箱005', location: 'BAY-03' },
    { id: 'REEFER-006', name: '冷藏箱006', location: 'BAY-03' }
  ],
  network: {
    pingUrl: LAND_SERVER + '/ping',
    pingTimeout: 5000,
    checkInterval: 10000,
    retryDelay: 30000
  },
  sync: {
    landServerUrl: LAND_SERVER,
    chunkSize: 2 * 1024 * 1024,
    batchSize: 1000,
    maxRetries: 5
  },
  server: {
    port: 3000,
    host: '0.0.0.0'
  },
  thresholds: {
    tempMin: -25,
    tempMax: 5,
    humidityMin: 30,
    humidityMax: 70,
    currentMax: 15
  }
};
