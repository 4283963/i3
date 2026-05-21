const axios = require('axios');
const config = require('./config');

class NetworkMonitor {
  constructor() {
    this.isOnline = false;
    this.checkInterval = null;
    this.listeners = [];
    this.lastCheck = null;
    this.consecutiveSuccesses = 0;
    this.consecutiveFailures = 0;
  }

  onStatusChange(callback) {
    this.listeners.push(callback);
  }

  notifyListeners(status) {
    this.listeners.forEach(cb => cb(status));
  }

  async checkConnectivity() {
    try {
      const start = Date.now();
      await axios.get(config.network.pingUrl, {
        timeout: config.network.pingTimeout,
        headers: { 'X-Ship-ID': config.shipId }
      });
      const latency = Date.now() - start;
      this.consecutiveSuccesses++;
      this.consecutiveFailures = 0;
      this.lastCheck = { success: true, latency, timestamp: Date.now() };

      if (!this.isOnline && this.consecutiveSuccesses >= 2) {
        this.isOnline = true;
        console.log(`[Network] Online detected, latency: ${latency}ms`);
        this.notifyListeners({ online: true, latency });
      }
      return true;
    } catch (err) {
      this.consecutiveFailures++;
      this.consecutiveSuccesses = 0;
      this.lastCheck = { success: false, error: err.message, timestamp: Date.now() };

      if (this.isOnline && this.consecutiveFailures >= 3) {
        this.isOnline = false;
        console.log(`[Network] Offline detected: ${err.message}`);
        this.notifyListeners({ online: false, error: err.message });
      }
      return false;
    }
  }

  start() {
    console.log('[Network] Starting network monitor');
    this.checkConnectivity();
    this.checkInterval = setInterval(() => {
      this.checkConnectivity();
    }, config.network.checkInterval);
  }

  stop() {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
    console.log('[Network] Monitor stopped');
  }

  getStatus() {
    return {
      online: this.isOnline,
      lastCheck: this.lastCheck,
      consecutiveSuccesses: this.consecutiveSuccesses,
      consecutiveFailures: this.consecutiveFailures
    };
  }
}

module.exports = NetworkMonitor;
