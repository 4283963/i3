const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const ContainerDatabase = require('./database');
const DataCollector = require('./collector');
const NetworkMonitor = require('./network');
const SyncManager = require('./sync');
const config = require('./config');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const db = new ContainerDatabase();
const collector = new DataCollector();
const networkMonitor = new NetworkMonitor();
const syncManager = new SyncManager(db);

networkMonitor.onStatusChange(async (status) => {
  io.emit('network:status', status);
  if (status.online) {
    console.log('[Server] Network online, starting sync');
    syncManager.processPendingBatches();
  }
});

collector.start();
networkMonitor.start();

setInterval(() => {
  const containers = db.getAllContainersWithStatus();
  io.emit('telemetry:update', containers);
}, 2000);

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    shipId: config.shipId,
    timestamp: Date.now()
  });
});

app.get('/api/containers', (req, res) => {
  const containers = db.getAllContainersWithStatus();
  res.json(containers);
});

app.get('/api/containers/:id/telemetry', (req, res) => {
  const { id } = req.params;
  const { limit = 60, start, end } = req.query;

  let data;
  if (start && end) {
    data = db.getTelemetryRange(id, parseInt(start), parseInt(end));
  } else {
    data = db.getLatestTelemetry(id, parseInt(limit));
  }
  res.json(data);
});

app.get('/api/sync/status', (req, res) => {
  const stats = syncManager.getStats();
  const network = networkMonitor.getStatus();
  res.json({ ...stats, network });
});

app.get('/api/network/status', (req, res) => {
  res.json(networkMonitor.getStatus());
});

app.post('/api/sync/trigger', (req, res) => {
  if (networkMonitor.isOnline) {
    syncManager.processPendingBatches();
    res.json({ status: 'sync_started' });
  } else {
    res.status(400).json({ status: 'offline', message: 'Network is offline' });
  }
});

io.on('connection', (socket) => {
  console.log('[Socket] Client connected:', socket.id);

  socket.emit('network:status', networkMonitor.getStatus());
  socket.emit('telemetry:update', db.getAllContainersWithStatus());

  socket.on('disconnect', () => {
    console.log('[Socket] Client disconnected:', socket.id);
  });
});

const PORT = config.server.port;
const HOST = config.server.host;
server.listen(PORT, HOST, () => {
  console.log(`[Server] Ship monitoring service running on http://${HOST}:${PORT}`);
  console.log(`[Server] Ship ID: ${config.shipId}`);
  console.log(`[Server] Containers configured: ${config.containers.length}`);
});

process.on('SIGINT', () => {
  console.log('\n[Server] Shutting down...');
  collector.stop();
  networkMonitor.stop();
  syncManager.stop();
  server.close();
  db.close();
  process.exit(0);
});
