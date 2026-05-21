module.exports = {
  server: {
    port: 8080,
    host: '0.0.0.0'
  },
  sqlitePath: './data/central.db',
  tempDir: './data/temp',
  upload: {
    chunkRetentionHours: 24
  }
};
