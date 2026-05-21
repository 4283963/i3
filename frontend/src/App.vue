<template>
  <div class="dashboard">
    <header class="header">
      <div class="header-left">
        <h1>🚢 集装箱温控监控系统</h1>
        <span class="ship-id">船号: {{ shipId }}</span>
      </div>
      <div class="header-right">
        <div class="network-status" :class="networkStatus.online ? 'online' : 'offline'">
          <span class="status-dot"></span>
          {{ networkStatus.online ? '卫星在线' : '离线模式' }}
        </div>
        <div class="sync-status">
          <span v-if="syncStatus.syncing" class="syncing">🔄 同步中...</span>
          <span v-else>待同步: {{ syncStatus.unsyncedCount }} 条</span>
        </div>
        <div class="time">{{ currentTime }}</div>
      </div>
    </header>

    <main class="main-content">
      <section class="container-grid">
        <div
          v-for="container in containers"
          :key="container.id"
          class="container-card"
          :class="{ alert: isAlert(container), selected: selectedContainer?.id === container.id }"
          @click="selectContainer(container)"
        >
          <div class="card-header">
            <span class="container-name">{{ container.name }}</span>
            <span class="container-location">{{ container.location }}</span>
          </div>
          <div class="card-body">
            <div class="metric">
              <span class="metric-label">温度</span>
              <span class="metric-value temp" :class="{ 'out-of-range': isTempAlert(container) }">
                {{ container.temperature?.toFixed(1) }}°C
              </span>
            </div>
            <div class="metric">
              <span class="metric-label">湿度</span>
              <span class="metric-value humidity" :class="{ 'out-of-range': isHumidityAlert(container) }">
                {{ container.humidity?.toFixed(0) }}%
              </span>
            </div>
            <div class="metric">
              <span class="metric-label">电流</span>
              <span class="metric-value current" :class="{ 'out-of-range': isCurrentAlert(container) }">
                {{ container.current?.toFixed(1) }}A
              </span>
            </div>
          </div>
          <div class="card-footer">
            <span class="last-seen">{{ formatTime(container.last_seen) }}</span>
          </div>
        </div>
      </section>

      <section class="detail-panel" v-if="selectedContainer">
        <div class="detail-header">
          <h2>{{ selectedContainer.name }} - 历史数据</h2>
          <button class="close-btn" @click="selectedContainer = null">×</button>
        </div>
        <div class="chart-container">
          <div class="chart-wrapper">
            <h3>温度趋势</h3>
            <Line :data="tempChartData" :options="chartOptions" />
          </div>
          <div class="chart-wrapper">
            <h3>湿度趋势</h3>
            <Line :data="humidityChartData" :options="chartOptions" />
          </div>
          <div class="chart-wrapper">
            <h3>压缩机电流</h3>
            <Line :data="currentChartData" :options="chartOptions" />
          </div>
        </div>
      </section>

      <section class="system-status">
        <h3>系统状态</h3>
        <div class="status-grid">
          <div class="status-item">
            <span class="status-label">数据采集</span>
            <span class="status-value ok">运行中</span>
          </div>
          <div class="status-item">
            <span class="status-label">本地数据库</span>
            <span class="status-value ok">正常</span>
          </div>
          <div class="status-item">
            <span class="status-label">同步队列</span>
            <span class="status-value">{{ syncStatus.pendingBatches }} 批</span>
          </div>
          <div class="status-item">
            <span class="status-label">网络延迟</span>
            <span class="status-value">{{ networkStatus.lastCheck?.latency || '--' }}ms</span>
          </div>
        </div>
      </section>
    </main>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, onUnmounted, computed } from 'vue'
import { Line } from 'vue-chartjs'
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler
} from 'chart.js'
import { io } from 'socket.io-client'

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler
)

const containers = ref([])
const selectedContainer = ref(null)
const historyData = ref([])
const shipId = ref('--')
const currentTime = ref('')
const socket = ref(null)

const networkStatus = reactive({
  online: false,
  lastCheck: null,
  consecutiveSuccesses: 0,
  consecutiveFailures: 0
})

const syncStatus = reactive({
  unsyncedCount: 0,
  pendingBatches: 0,
  syncing: false
})

const thresholds = {
  tempMin: -25,
  tempMax: 5,
  humidityMin: 30,
  humidityMax: 70,
  currentMax: 15
}

const chartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { display: false }
  },
  scales: {
    x: {
      grid: { color: 'rgba(255,255,255,0.1)' },
      ticks: { color: '#888', maxTicksLimit: 6 }
    },
    y: {
      grid: { color: 'rgba(255,255,255,0.1)' },
      ticks: { color: '#888' }
    }
  }
}

const tempChartData = computed(() => ({
  labels: historyData.value.map(d => new Date(d.timestamp).toLocaleTimeString()),
  datasets: [{
    label: '温度 (°C)',
    data: historyData.value.map(d => d.temperature),
    borderColor: '#ff6b6b',
    backgroundColor: 'rgba(255, 107, 107, 0.1)',
    fill: true,
    tension: 0.4
  }]
}))

const humidityChartData = computed(() => ({
  labels: historyData.value.map(d => new Date(d.timestamp).toLocaleTimeString()),
  datasets: [{
    label: '湿度 (%)',
    data: historyData.value.map(d => d.humidity),
    borderColor: '#4ecdc4',
    backgroundColor: 'rgba(78, 205, 196, 0.1)',
    fill: true,
    tension: 0.4
  }]
}))

const currentChartData = computed(() => ({
  labels: historyData.value.map(d => new Date(d.timestamp).toLocaleTimeString()),
  datasets: [{
    label: '电流 (A)',
    data: historyData.value.map(d => d.current),
    borderColor: '#ffe66d',
    backgroundColor: 'rgba(255, 230, 109, 0.1)',
    fill: true,
    tension: 0.4
  }]
}))

function isTempAlert(c) {
  return c.temperature < thresholds.tempMin || c.temperature > thresholds.tempMax
}

function isHumidityAlert(c) {
  return c.humidity < thresholds.humidityMin || c.humidity > thresholds.humidityMax
}

function isCurrentAlert(c) {
  return c.current > thresholds.currentMax
}

function isAlert(c) {
  return isTempAlert(c) || isHumidityAlert(c) || isCurrentAlert(c)
}

function formatTime(ts) {
  if (!ts) return '--'
  return new Date(ts).toLocaleTimeString()
}

function updateTime() {
  currentTime.value = new Date().toLocaleString('zh-CN')
}

async function selectContainer(container) {
  selectedContainer.value = container
  try {
    const res = await fetch(`/api/containers/${container.id}/telemetry?limit=60`)
    historyData.value = await res.json()
  } catch (e) {
    console.error('Failed to load history:', e)
  }
}

async function fetchInitialData() {
  try {
    const [containersRes, syncRes, networkRes, healthRes] = await Promise.all([
      fetch('/api/containers'),
      fetch('/api/sync/status'),
      fetch('/api/network/status'),
      fetch('/api/health')
    ])
    containers.value = await containersRes.json()
    const syncData = await syncRes.json()
    const networkData = await networkRes.json()
    const healthData = await healthRes.json()

    Object.assign(syncStatus, syncData)
    Object.assign(networkStatus, networkData)
    shipId.value = healthData.shipId
  } catch (e) {
    console.error('Failed to fetch initial data:', e)
  }
}

onMounted(() => {
  updateTime()
  setInterval(updateTime, 1000)

  fetchInitialData()

  socket.value = io()

  socket.value.on('telemetry:update', (data) => {
    containers.value = data
  })

  socket.value.on('network:status', (status) => {
    networkStatus.online = status.online
  })
})

onUnmounted(() => {
  if (socket.value) {
    socket.value.disconnect()
  }
})
</script>

<style scoped>
.dashboard {
  min-height: 100vh;
  background: linear-gradient(135deg, #0a0e17 0%, #1a1f2e 100%);
}

.header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 1rem 2rem;
  background: rgba(0, 0, 0, 0.3);
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

.header-left h1 {
  font-size: 1.5rem;
  margin-bottom: 0.25rem;
  background: linear-gradient(90deg, #4ecdc4, #44a3ff);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}

.ship-id {
  color: #888;
  font-size: 0.9rem;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 2rem;
}

.network-status {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem 1rem;
  border-radius: 20px;
  font-weight: 500;
}

.network-status.online {
  background: rgba(46, 213, 115, 0.2);
  color: #2ed573;
}

.network-status.offline {
  background: rgba(255, 107, 107, 0.2);
  color: #ff6b6b;
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
  animation: pulse 2s infinite;
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

.sync-status {
  color: #aaa;
}

.syncing {
  color: #44a3ff;
}

.time {
  color: #888;
  font-family: 'Courier New', monospace;
}

.main-content {
  padding: 2rem;
}

.container-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 1.5rem;
  margin-bottom: 2rem;
}

.container-card {
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
  padding: 1.5rem;
  cursor: pointer;
  transition: all 0.3s ease;
}

.container-card:hover {
  background: rgba(255, 255, 255, 0.08);
  transform: translateY(-2px);
}

.container-card.selected {
  border-color: #44a3ff;
  box-shadow: 0 0 20px rgba(68, 163, 255, 0.3);
}

.container-card.alert {
  border-color: #ff6b6b;
  animation: alertPulse 2s infinite;
}

@keyframes alertPulse {
  0%, 100% { box-shadow: 0 0 0 rgba(255, 107, 107, 0); }
  50% { box-shadow: 0 0 20px rgba(255, 107, 107, 0.4); }
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 1rem;
}

.container-name {
  font-weight: 600;
  font-size: 1.1rem;
}

.container-location {
  color: #888;
  font-size: 0.85rem;
  background: rgba(255, 255, 255, 0.1);
  padding: 0.25rem 0.5rem;
  border-radius: 4px;
}

.card-body {
  display: flex;
  justify-content: space-around;
  margin-bottom: 1rem;
}

.metric {
  text-align: center;
}

.metric-label {
  display: block;
  color: #888;
  font-size: 0.8rem;
  margin-bottom: 0.25rem;
}

.metric-value {
  font-size: 1.4rem;
  font-weight: 600;
  font-family: 'Courier New', monospace;
}

.metric-value.temp { color: #ff6b6b; }
.metric-value.humidity { color: #4ecdc4; }
.metric-value.current { color: #ffe66d; }

.metric-value.out-of-range {
  color: #ff4757;
  animation: blink 1s infinite;
}

@keyframes blink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

.card-footer {
  text-align: center;
  color: #666;
  font-size: 0.8rem;
}

.detail-panel {
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
  padding: 1.5rem;
  margin-bottom: 2rem;
}

.detail-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 1.5rem;
}

.close-btn {
  background: none;
  border: none;
  color: #888;
  font-size: 2rem;
  cursor: pointer;
  line-height: 1;
}

.close-btn:hover {
  color: #fff;
}

.chart-container {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 1.5rem;
}

.chart-wrapper {
  background: rgba(0, 0, 0, 0.3);
  border-radius: 8px;
  padding: 1rem;
  height: 250px;
}

.chart-wrapper h3 {
  font-size: 0.9rem;
  color: #888;
  margin-bottom: 0.5rem;
  font-weight: 500;
}

.system-status {
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
  padding: 1.5rem;
}

.system-status h3 {
  margin-bottom: 1rem;
  color: #aaa;
  font-size: 1rem;
}

.status-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 1rem;
}

.status-item {
  display: flex;
  justify-content: space-between;
  padding: 0.75rem 1rem;
  background: rgba(0, 0, 0, 0.2);
  border-radius: 8px;
}

.status-label {
  color: #888;
}

.status-value {
  font-weight: 500;
}

.status-value.ok {
  color: #2ed573;
}
</style>
